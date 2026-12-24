"""
runtime.py — Runtime de inferencia (llama.cpp) gestionado por la suite.

La suite trae su propia build PROBADa de llama.cpp (pin): el usuario no
instala nada de inferencia. El binario NO vive en el repo (no bloat de git,
procedencia verificable): la app lo descarga bajo demanda a
<DATA_DIR>/runtime/llama.cpp-<pin>/ — layout plano, exe + DLLs en la misma
carpeta, porque llama-server.exe busca sus DLLs en su propio directorio.

Política "solo versiones probadas": cada fuente declara URL + sha256; una
fuente sin sha256 se saltea (no verificable = no existe para nosotros).
El download es explícito (botón), chunked, con verificación sha256 y
extract con strip de folder raíz si el zip la tiene. Nunca es automático.

RT-10 fase A (v0.6.0): el runtime se empaqueta en 2 niveles — motor BASE
(CPU, corre en cualquier hardware x64) + aceleración por familia
de GPU (nvidia en fase A; vulkan/rocm entran en fase B). El download va en
2 etapas: 1º base, 2º la aceleración de la familia detectada. Sin
aceleración (familia sin paquete, download fallido) el runtime queda
"degradado" a CPU: operativo, nunca un error. Un fallo del motor base
SÍ es error.

v1: Windows x64 + Linux x64 (RT-14). Otras plataformas → state
"unsupported"; el modo experto (binary_path) sigue funcionando igual.
En Linux los archives son .tar.gz (los de Windows, .zip) y el binario
lleva el bit executable (se garantiza al extraer).

La API REST (/api/runtime) vive en runtime_api.py; este módulo es el núcleo
que la alimenta (estado, descarga, reset, detección de GPU).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import platform
import re
import shutil
import tarfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import httpx

from paths import DATA_DIR

logger = logging.getLogger("glyvex.runtime")

# Imports opcionales: pynvml puede no estar instalado y winreg solo existe en
# Windows. Nada de esto debe crashear el módulo (mismo patrón que metrics.py).
try:
    import pynvml
except ImportError:
    pynvml = None  # type: ignore[assignment]

try:
    import winreg
except ImportError:
    winreg = None

RUNTIME_PIN = "b13019"
META_FILENAME = ".runtime-meta.json"
BINARY_NAME = "llama-server.exe" if platform.system() == "Windows" else "llama-server"


def platform_supported() -> bool:
    """¿Hay runtime gestionado para esta máquina? v1: Windows x64 + Linux x64
    (RT-14). El modo experto (binary_path) no depende de esto."""
    if platform.system() not in ("Windows", "Linux"):
        return False
    return platform.machine() in ("AMD64", "x86_64", "x64")


def _platform_key() -> str:
    return "win" if platform.system() == "Windows" else "linux"


def _platform_files(files: list[dict]) -> list[dict]:
    """Archivos de una fuente para la plataforma actual. El catálogo es
    compartido: cada archivo declara "platforms" (sin la clave = win,
    compatibilidad con fixtures/tests antiguos)."""
    key = _platform_key()
    return [f for f in files if key in f.get("platforms", ["win"])]

# Split de RT-10 en 2 niveles: motor base (CPU) siempre, y aceleración de la
# familia detectada encima cuando existe paquete verificable. La fuente es la
# build oficial de la release ggml-org/llama.cpp del pin (b13019, línea
# v1.1.1; las releases v1.x no publican binarios propios, el pipeline sigue
# apuntando al nightly bNNNNN), descargada y verificada en la máquina de
# desarrollo. Bump histórico b11827 -> b12359: creció la superficie de flags
# de 335 a 342 long-flags (1 removido: defrag-thold; +8: moe-cache-cpu-share,
# ple, shard, models-memory-margin, media-allow-private-urls,
# allow-unauthenticated-tools, tts-lang, tts-voice), verificado contra el
# --help real de los binarios (Fase A, 2026-11-13).
# Bump b12359 -> b13019 (2026-12-05): motivo funcional = la arquitectura
# qwen4 (Qwen4-35B-A3B) entró en el core en b12969 (#33626) y los fixes MTP
# qwen4exp landed en b13004 (#33702) y b13005 (#33778, mejora la aceptación
# del draft en Qwen4-35B-A3B con draft-mtp). Cero removals/renames de flags
# en el rango (verado release a release, análisis en
# Files/Docs/design/runtime-bump-b12359-b13019-analisis.md); el parser de la
# Suite ya estaba verado contra el --help real de la línea b13001 (343/344).
# b13006 aporta un fix Vulkan OOB (rms_norm_mul_rope) y b13007 few-row MMQ
# F8_E4M3 para Ampere/Ada. Target elegido el 2026-12-05 tras comparar la
# cascada publicada ese día: b13017 optimiza el vision encoder Vulkan en AMD
# RDNA3/4 (#33800 — la ruta RX 7600 + mmproj visión del QA); b13018 (SVE ARM)
# y b13019 (inline-asm Itanium) no nos afectan. Cero cambios de flags en toda
# la cascada y los tamaños de assets son idénticos a b13016. La línea v1.1.1
# no cambió el formato de --version: el probe sigue extrayendo el build con el
# mismo parseo.

# Nivel 1: motor base (CPU). Corre en cualquier hardware x64 (Windows y
# Linux); la aceleración, cuando existe para la familia, se extrae encima.
BASE_SOURCES: list[dict] = [
    {
        "id": "official",
        "description": "Build oficial ggml-org/llama.cpp b13019 (CPU)",
        "files": [
            {
                "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                       "b13019/llama-b13019-bin-win-cpu-x64.zip",
                "sha256": "f28f04c9b7f127ac0ab0c2cb2cc0fc602fc8bd395a3876192c81bacc98fbc6f4",
                "platforms": ["win"],
            },
            {
                # Builds "ubuntu" target glibc vieja → compatibles con
                # versiones nuevas (probado contra Ubuntu 26.04, RT-14).
                "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                       "b13019/llama-b13019-bin-ubuntu-x64.tar.gz",
                "sha256": "f9f088c9ec75e5a6efbd601edaabba8007d047ceba416d02200c9d02c5812c16",
                "platforms": ["linux"],
            },
        ],
    },
]

# Nivel 2: aceleración por familia de GPU, en orden de preferencia.
# Fase A: "nvidia" (aprobada). "vulkan" (todas las AMD) entró en fase B con la
# build b11827 VALIDADA en hardware real por el protocolo
# PRUEBA-VULKAN-AMD-b11827.md (política dura: solo versiones probadas). El
# bump b11827 -> b12359 re-pinea esas mismas rutas sin regresiones en el gate
# de flags ni en los comandos emitidos (Fase A, 2026-11-13); el re-benchmark
# AMD (amd-test-kit, RX 7600) queda en cola para este ciclo. "rocm" (RDNA2/3,
# B2): ambas rutas AMD conviven y el
# usuario elige cuál instala (config.runtime.accel → ?accel= en el download);
# sin elección manda el orden de esta lista: Vulkan primero por cubrir toda la
# familia. El orden definitivo sale de la comparativa t/s de la Parte 2 del
# protocolo. Familia ausente → runtime degradado a CPU, no error.
# AMD en Linux (b12359): por primera vez existen paquetes oficiales
# (ubuntu-vulkan / ubuntu-rocm) y el catálogo los declara; la detección de
# familia AMD en Linux es nueva (_gpu_via_sys_pci) y la validación en hardware
# real sigue pendiente → NO se anuncia AMD-Linux en docs hasta probarla.
ACCEL_SOURCES: dict[str, list[dict]] = {
    "nvidia": [
        {
            # Windows, CUDA 12.4: soporta Maxwell (sm_50)→Hopper (sm_90) e
            # incluye Pascal (sm_61, p. ej. 1080 Ti), que CUDA 13.x TIRÓ.
            # Selección (RT-15 + RT-15B): 12.x para cc < 7.5 (innegociable)
            # y para 7.5 ≤ cc < 10 cuando el driver instalado no llega al gate
            # de CUDA 13 (bundle autocontenido, el usuario no instala toolkit).
            "id": "official-cuda-12.4",
            "description": "Build oficial ggml-org/llama.cpp b13019 (CUDA 12.4 + cuDART, Windows)",
            "cuda_major": 12,
            # (RT-16) Flavor legible que se guarda en la meta y se muestra en
            # el badge: NUNCA se deriva del id (los ids no son estables entre
            # pins — "official" fue CUDA 12.4 en b11349 y es 13.5 aquí).
            "flavor": "cuda-12.4",
            "files": [
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-win-cuda-12.4-x64.zip",
                    "sha256": "65305a0144c80d64c6333ae7fb356a9fe8e9a8b3d7daba08073ea82150239a78",
                    "platforms": ["win"],
                },
                {
                    # El paquete cuDART de Windows es el mismo asset sin tag en
                    # toda la línea v1.x (sha idéntico al pineado en b12359).
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/cudart-llama-bin-win-cuda-12.4-x64.zip",
                    "sha256": "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6",
                    "platforms": ["win"],
                },
            ],
        },
        {
            # Linux, CUDA 12.8: máxima compatibilidad — corre con driver
            # NVIDIA >=570 (p. ej. 580.x). CUDA 13.5 exige driver >=590
            # (gate RT-15B: _CUDA13_DRIVER_GATE), así que en equipos con
            # driver 580 la GPU jamás se inicializaría con 13.5. La split
            # R580/R590 (12.8 | 13.5) es la misma que en Windows (12.4 | 13.5).
            "id": "official-cuda-12.8",
            "description": "Build oficial ggml-org/llama.cpp b13019 (CUDA 12.8 + cuDART, Linux)",
            "cuda_major": 12,
            "flavor": "cuda-12.8",
            "files": [
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-ubuntu-cuda-12.8-x64.tar.gz",
                    "sha256": "290c150edfddbebb24fee5d830cbcd828e505cd74921bd46226a7e7c68830cf9",
                    "platforms": ["linux"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/cudart-llama-b13019-bin-ubuntu-cuda-12.8-x64.tar.gz",
                    "sha256": "10a4946cb45eb2fbd1ca16bcb091cc7107b95b24a9bd2a0084b277fe05df9ac8",
                    "platforms": ["linux"],
                },
            ],
        },
        {
            # CUDA 13.5: Blackwell (sm_100/120/121, cc major >= 10) siempre;
            # Turing→Hopper (7.5 ≤ cc < 10) solo si el driver instalado llega
            # al gate _CUDA13_DRIVER_GATE (RT-15B); o elección explícita.
            # TIRÓ Maxwell/Pascal/Volta (13.5 compila de 75 hasta 120a/121a;
            # cero Pascal), por eso NUNCA es default para cc < 7.5 (RT-15).
            "id": "official",
            "description": "Build oficial ggml-org/llama.cpp b13019 (CUDA 13.5 + cuDART)",
            "cuda_major": 13,
            "flavor": "cuda-13.5",
            "files": [
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                           "b13019/llama-b13019-bin-win-cuda-13.5-x64.zip",
                    "sha256": "18cc9e58f912cc0fe21f2524b5585ffb9666d04904289b5e4c4cc6929c2d1d9e",
                    "platforms": ["win"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                           "b13019/cudart-llama-bin-win-cuda-13.5-x64.zip",
                    "sha256": "c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba",
                    "platforms": ["win"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                           "b13019/llama-b13019-bin-ubuntu-cuda-13.5-x64.tar.gz",
                    "sha256": "a9056dde4f79168beb8f41c891ea01d4414c4483444dfe95c27690d59e50572c",
                    "platforms": ["linux"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                           "b13019/cudart-llama-b13019-bin-ubuntu-cuda-13.5-x64.tar.gz",
                    "sha256": "93f3ff5bf61a6c7a9e40e607c23625bf308bb7ca99c8c3fdfa4ae5f6f08b376a",
                    "platforms": ["linux"],
                },
            ],
        },
    ],
    "amd": [
        {
            # (RT-10 B1) Vulkan cubre a TODA AMD (GCN→RDNA3) con una sola
            # ruta cross-brand: no hace falta distinguir RDNA2/3 (eso solo
            # importa para ROCm, fase B2). Validado en hardware real en
            # Windows (b11827); en b12359 se re-pinea sin regresiones en el
            # gate. Linux entra con los paquetes ubuntu-vulkan publicados por
            # upstream en b12359: catálogo declarado, validación en hardware
            # pendiente (no anunciar en docs hasta probarla).
            # Tag "accel" (B2): permite la elección explícita del usuario
            # (config.runtime.accel). Las familias sin tag no tienen selector.
            "id": "official-vulkan",
            "accel": "vulkan",
            "flavor": "vulkan",
            "description": "Build oficial ggml-org/llama.cpp b13019 (Vulkan)",
            "files": [
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-win-vulkan-x64.zip",
                    "sha256": "3acafdd9467e7f0e5bac41274ea1da85245a3e5535c728d406988f75d3f2daef",
                    "platforms": ["win"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-ubuntu-vulkan-x64.tar.gz",
                    "sha256": "6608880bec3d7405e69e3e4836568dde659ffc8b9f78b2445c13f3a97a1ce045",
                    "platforms": ["linux"],
                },
            ],
        },
        {
            # (RT-10 B2) ROCm 10.0: kernels oficiales para RDNA2/RDNA3
            # (gfx1030/1035/1100/1101/1102 y, según la matriz §9 del análisis,
            # también gfx1010-12 RDNA1, gfx1150-53 y gfx1200-1201 RDNA4 en el
            # asset b12359) — más t/s que Vulkan en esas GPUs, pero NO cubre
            # GCN. Por eso vive DETRÁS de Vulkan en la lista:
            # sin elección la familia AMD sigue con la ruta universal; la
            # elección ROCm la hace el usuario (selector de Config → Runtime)
            # y la comparativa de la Parte 2 decide si ROCm pasa a default.
            # El paquete b12359 además trae gfx1010-12 (RDNA1), gfx1150-53 y
            # gfx1200-1201 (RDNA4). Linux: mismo criterio que Vulkan —
            # catálogo declarado, validación en hardware pendiente.
            "id": "official-rocm-10.0",
            "accel": "rocm",
            "flavor": "rocm",
            "description": "Build oficial ggml-org/llama.cpp b13019 (ROCm 10.0)",
            "files": [
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-win-rocm-10.0-x64.zip",
                    "sha256": "43578ab50b77aec4a4ff9eb26e3ba519d1406edaa18fde562574ec10c4664995",
                    "platforms": ["win"],
                },
                {
                    "url": "https://github.com/ggml-org/llama.cpp/releases/download/"
                            "b13019/llama-b13019-bin-ubuntu-rocm-10.0-x64.tar.gz",
                    "sha256": "878f21bd5b4273f277d7249089b42e96236d2804089437d50281ae9b759544de",
                    "platforms": ["linux"],
                },
            ],
        },
    ],
}

# Estado transitorio del proceso (no persiste: si la app muere a mitad de
# descarga, el próximo runtime_status() dice "missing" o "error" según meta).
_downloading = False


def _managed_dir(pin: str) -> Path:
    return DATA_DIR / "runtime" / f"llama.cpp-{pin}"


def official_runtime_dir() -> Path:
    """Dir del pin oficial (hardcodeado por release vía RUNTIME_PIN). Es SIEMPRE
    el destino del download: un rollback redirige qué build se USA, nunca qué
    build se instala (RT-13)."""
    return _managed_dir(RUNTIME_PIN)


# Formato de pin: 'b' + dígitos. El valor viene de config.json (POST /api/config
# acepta patches abiertos) y se arma en un nombre de directorio: sin este guard
# un "../.." o un "b1/../../x" podría escapar de runtime/.
_PIN_RE = re.compile(r"b\d{4,7}")


def get_pin_override() -> str:
    """(RT-13) Pin de rollback configurado (runtime.pin_override). '' si no hay
    override o el valor no tiene formato de pin. Que el override sea "válido de
    uso" es otra cosa: active_pin() exige además su binario en disco."""
    try:
        from config import get_runtime_pin_override
        raw = (get_runtime_pin_override() or "").strip()
    except Exception:
        # Sin config legible no hay override: el runtime debe funcionar igual.
        return ""
    if not raw or raw == RUNTIME_PIN or not _PIN_RE.fullmatch(raw):
        return ""
    return raw


def _build_ready(d: Path) -> bool:
    """Una build gestionada está usable: la dir existe con el binario de la
    plataforma (los probes/flags del launcher ya protegen compatibilidades)."""
    try:
        return (d / BINARY_NAME).is_file()
    except OSError:
        return False


def active_pin() -> str:
    """Pin realmente en vigor en esta instancia (RT-13): el override configurado
    si su binario está en disco; si no, el oficial. Es una desviación explícita
    y visible — el pin oficial de la app NUNCA cambia por un rollback; status lo
    reporta junto al oficial (official_pin/active_pin) y la UI lo pinta."""
    override = get_pin_override()
    if override and _build_ready(_managed_dir(override)):
        return override
    return RUNTIME_PIN


def runtime_dir() -> Path:
    """Dir de la build gestionada ACTIVA (pin oficial o rollback vigente). El
    download instala en official_runtime_dir(); resolve_binary(), el status y la
    UI usan esta."""
    return _managed_dir(active_pin())


def _orphaned_runtime_dirs() -> list[Path]:
    """Builds gestionadas bajo runtime/ (llama.cpp-*) que NO son la del pin
    oficial ni la activa (RT-13): ninguna de las dos puede quedar huérfana. La
    limpieza tras un download aplica la política de retención
    (runtime.keep_previous_builds — ver download_runtime). No toca stt/tts ni
    los temporales de descarga (.download-*)."""
    root = DATA_DIR / "runtime"
    if not root.exists():
        return []
    keep = {official_runtime_dir().name, runtime_dir().name}
    return [
        p for p in root.iterdir()
        if p.is_dir() and p.name.startswith("llama.cpp-") and p.name not in keep
    ]


def _select_base_source() -> dict | None:
    """Primera fuente base verificable para la plataforma actual
    (sin archivos de la plataforma o sin sha256 = inexistente)."""
    for source in BASE_SOURCES:
        files = _platform_files(source["files"])
        if files and all(f.get("sha256") for f in files):
            return source
    return None


def _max_gpu_compute_capability() -> tuple[int, int] | None:
    """Mayor (major, minor) de compute capability entre TODAS las GPUs NVIDIA
    vía NVML. None si NVML no está disponible (sin pynvml, sin driver, GPU
    ausente o error). El bundle debe correr en todas las GPUs, así que el
    límite lo marca la más nueva (Blackwell → CUDA 13)."""
    if pynvml is None:
        return None
    try:
        pynvml.nvmlInit()
        count = pynvml.nvmlDeviceGetCount()
        if count == 0:
            return None
        maxcc: tuple[int, int] | None = None
        for i in range(count):
            handle = pynvml.nvmlDeviceGetHandleByIndex(i)
            cc = pynvml.nvmlDeviceGetCudaComputeCapability(handle)
            if maxcc is None or cc > maxcc:
                maxcc = cc
        return maxcc
    except Exception:
        return None


def _system_driver_major() -> int | None:
    """(RT-15B) Major del driver NVIDIA instalado vía NVML ('621.14' → 621,
    '590.44.01' → 590). None si NVML no está disponible o la versión no se
    puede leer. Solo se consulta cuando la arquitectura es elegible para
    CUDA 13 pero no obligada (7.5 ≤ cc < 10)."""
    if pynvml is None:
        return None
    try:
        pynvml.nvmlInit()
        major = int(str(pynvml.nvmlSystemGetDriverVersion()).split(".", 1)[0])
        return major if major > 0 else None
    except Exception:
        return None


# Gate de driver para bajar CUDA 13.x (RT-15B). Docs NVIDIA: CUDA 13.x
# requiere driver r580+ (minor version compatibility); el build upstream
# 13.5 pinnado aquí se validó en Linux solo con r590+ (ver ACCEL_SOURCES),
# así que el gate usa el valor conservativo que satisface ambos. Ajustable
# tras confirmación en vivo (QA del ítem). Split R580/R590 intacta en b13019:
# driver < 590 baja a CUDA 12.8 (Linux) / 12.4 (Windows).
_CUDA13_DRIVER_GATE = 590


def _required_cuda_major() -> int:
    """Mayor de CUDA del bundle según arquitectura + driver instalado
    (RT-15 extendido por RT-15B):
    - Blackwell (cc major >= 10): 13 siempre — CUDA 12.x no la compila.
    - Maxwell/Pascal/Volta (cc < 7.5): 12 siempre — CUDA 13.x los tiró.
    - Turing→Hopper (7.5 ≤ cc < 10): ambas rutas corren; se prefiere 13 si
      el driver instalado llega al gate, si no 12.
    - Sin NVML (no se detecta arch ni driver) → 12: safe default intacto,
      cubre el caso Pascal muy común y solo falla en Blackwell (raro)."""
    cc = _max_gpu_compute_capability()
    if cc is None:
        return 12
    if cc[0] >= 10:
        return 13
    if cc < (7, 5):
        return 12
    drv = _system_driver_major()
    if drv is not None and drv >= _CUDA13_DRIVER_GATE:
        return 13
    return 12


def _cuda_note() -> str | None:
    """(RT-15) Compute capability de la GPU cuando su arquitectura NO la
    soporta CUDA 13.x (Maxwell/Pascal/Volta, cc < 7.5): la UI lo usa para el
    aviso "se usó CUDA 12.x porque 13.x no soporta esta GPU". None en caso
    contrario (Turing+/Hopper/Blackwell sí corren en 13.x; sin NVML no hay
    dato y no hay qué asustar)."""
    cc = _max_gpu_compute_capability()
    if cc is None or cc >= (7, 5):
        return None
    return f"{cc[0]}.{cc[1]}"


def _source_verifiable(source: dict) -> bool:
    """Fuente con archivos para la plataforma actual y sha256 en el catálogo."""
    files = _platform_files(source["files"])
    return bool(files) and all(f.get("sha256") for f in files)


def _select_accel_source(family: str, accel_choice: str | None = None) -> dict | None:
    """Fuente de aceleración verificable para la familia + plataforma, elegida
    por el mayor de CUDA que requiere la arquitectura de la GPU + su driver
    (RT-15/RT-15B). None si no hay paquete → runtime degradado a CPU (no error).

    accel_choice (RT-10 B2): elección explícita del usuario para familias con
    más de una ruta ("vulkan"/"rocm"). Con elección solo cuentan las fuentes
    con ese tag y NO hay fallback a otra ruta: si lo elegido no está disponible
    para esta familia/plataforma el runtime se degrada a CPU y download_runtime
    deja el motivo en accel_error (elegir ROCm en una GPU sin kernels debe
    verse como degradado, no como una sorpresa con Vulkan).
    Sin elección: el orden de la lista define el default.

    Dos pasadas (sin elección): 1º fuentes del mayor requerido (o sin tag
    cuda_major, para fixtures); 2º fallback a cualquier fuente verificable
    (catálogo legado).
    """
    sources = ACCEL_SOURCES.get(family, [])
    required = _required_cuda_major()

    if accel_choice:
        for source in sources:
            if source.get("accel") == accel_choice and _source_verifiable(source):
                return source
        return None

    for source in sources:
        if source.get("cuda_major") not in (required, None):
            continue
        if _source_verifiable(source):
            return source
    for source in sources:
        if _source_verifiable(source):
            return source
    return None


def accel_choices(family: str) -> list[str]:
    """(RT-10 B2) Tags de aceleración verificables para la familia en la
    plataforma actual — familias con rutas seleccionables por el usuario (AMD:
    vulkan/rocm). Lista vacía cuando el runtime ofrece una sola ruta o ninguna
    (NVIDIA se decide por cuda_major, no por elección del usuario). La UI pinta
    el selector solo con más de una opción."""
    return [
        s["accel"] for s in ACCEL_SOURCES.get(family, [])
        if s.get("accel") and _source_verifiable(s)
    ]


def _accel_flavor_from_catalog(source_id: str | None) -> str | None:
    """(RT-16) Flavor declarado por el catálogo para un id de fuente
    ('official-cuda-12.4' → 'cuda-12.4', 'official' → 'cuda-13.5'). None si el
    id no está en el catálogo (meta de un pin viejo: no hay qué mostrar).
    Se busca por id en el catálogo, NO se parsea del id: los ids no son
    estables entre pins."""
    if not source_id:
        return None
    for sources in ACCEL_SOURCES.values():
        for s in sources:
            if s.get("id") == source_id:
                return s.get("flavor")
    return None


def _read_meta(target: Path | None = None) -> dict | None:
    """Meta de una build gestionada: la ACTIVA por defecto; con `target` se lee
    la de otra dir (p. ej. la oficial mientras hay un rollback vigente, RT-13)."""
    path = (target if target is not None else runtime_dir()) / META_FILENAME
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def _dir_size_mb(path: Path) -> float | None:
    if not path.exists():
        return None
    total = sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
    return round(total / (1024 * 1024), 1)


def _previous_builds() -> list[dict]:
    """Builds gestionadas disponibles para seleccionar (RT-13), con su pin,
    tamaño, flavor y fecha (meta): la base del estado "outdated" (RT-12) y del
    selector de rollback de la UI. Incluye los huérfanos y —cuando hay un
    rollback vigente— también la build OFICIAL instalada: 'volver a la oficial'
    es una opción más del mismo selector (su disponibilidad además se sinaliza
    por separado vía official_state). Ordenadas de más nueva a más vieja: la
    candidate natural para revertir es la anterior al pin actual."""
    entries = []
    for p in _orphaned_runtime_dirs():
        meta = None
        try:
            meta_path = p / META_FILENAME
            if meta_path.exists():
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            meta = None
        meta = meta or {}
        entries.append({
            "pin": p.name.removeprefix("llama.cpp-"),
            "size_mb": _dir_size_mb(p),
            # Flavor para el badge de la lista: manda el escrito al instalar;
            # metas viejas se derivan del catálogo; sin dato → None (sin badge).
            "flavor": meta.get("accel_flavor") or _accel_flavor_from_catalog(
                meta.get("accel_source")),
            "date": meta.get("date"),
        })
    if active_pin() != RUNTIME_PIN and _build_ready(official_runtime_dir()):
        meta = _read_meta(official_runtime_dir()) or {}
        entries.append({
            "pin": RUNTIME_PIN,
            "size_mb": _dir_size_mb(official_runtime_dir()),
            "flavor": meta.get("accel_flavor") or _accel_flavor_from_catalog(
                meta.get("accel_source")),
            "date": meta.get("date"),
        })
    entries.sort(key=lambda e: e["date"] or "", reverse=True)
    return entries


def runtime_status() -> dict:
    """Estado del runtime gestionado ACTIVO (para GET /api/runtime/status y UI).
    (RT-13) `pin`/`official_pin` = el pin oficial de la release; `active_pin` =
    el que realmente corre (distinto solo con un rollback vigente); la build en
    uso se identifica además por `build`. `official_state` informa si la build
    oficial está instalable cuando hay rollback (la UI ofrece 'volver a la
    oficial' o descargar)."""
    active = active_pin()
    override = active if active != RUNTIME_PIN else None
    status = {
        "pin": RUNTIME_PIN,
        "official_pin": RUNTIME_PIN,
        "active_pin": active,
        "pin_override": override,
        "rollback": override is not None,
        "official_state": None,
        "state": "missing",
        "binary_path": None,
        "build": None,
        "size_mb": None,
        "source": None,
        "accel": None,
        "accel_source": None,
        "accel_flavor": None,
        "accel_error": None,
        "cuda_note": None,
        "error": None,
        "previous_builds": [],
    }
    if not platform_supported():
        status["state"] = "unsupported"
        return status
    if _downloading:
        status["state"] = "downloading"
        return status
    d = runtime_dir()
    meta = _read_meta()
    binary = d / BINARY_NAME
    if binary.exists():
        status["state"] = "ready"
        status["binary_path"] = str(binary)
        status["build"] = (meta or {}).get("build", active)
        status["source"] = (meta or {}).get("source")
        status["accel"] = (meta or {}).get("accel")
        # Qué fuente de aceleración quedó instalada (B2): la UI la usa para el
        # selector de rutas AMD y para mostrar la backend activa.
        status["accel_source"] = (meta or {}).get("accel_source")
        # (RT-16) Flavor instalado para el badge ("cuda-13.4"/"vulkan"/"cpu"):
        # manda el valor escrito al instalar; metas legacy (sin el campo) se
        # derivan del catálogo por accel_source. None → la UI pinta el badge
        # sin sufijo (runtime legado o modo experto).
        status["accel_flavor"] = (meta or {}).get(
            "accel_flavor") or _accel_flavor_from_catalog((meta or {}).get("accel_source"))
        status["accel_error"] = (meta or {}).get("accel_error")
        status["cuda_note"] = (meta or {}).get("cuda_note")
        status["size_mb"] = _dir_size_mb(d)
        # (RT-13) Con la build activa lista, el inventario del resto de builds
        # en disco SIEMPRE se expone: es el selector de rollback de la UI.
        status["previous_builds"] = _previous_builds()
        if override is not None:
            od = official_runtime_dir()
            if _build_ready(od):
                status["official_state"] = "ready"
            else:
                ometa = _read_meta(od)
                status["official_state"] = (
                    "error" if ometa and ometa.get("state") == "error" else "missing"
                )
    elif meta and meta.get("state") == "error":
        status["state"] = "error"
        status["error"] = meta.get("error")
    else:
        # El pin actual no está descargado: si queda una build gestionada
        # anterior en disco, el estado pasa de "missing" genérico a "outdated"
        # (RT-12) y la UI ofrece Actualizar / Reinstalar / Desinstalar.
        status["previous_builds"] = _previous_builds()
        if status["previous_builds"]:
            status["state"] = "outdated"
    return status


# Clase del registro donde Windows lista los video controllers.
_VIDEO_CONTROLLER_CLASS_KEY = (
    r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
)


def _gpu_via_pynvml() -> str | None:
    """Nombre de la GPU NVIDIA vía pynvml, o None si no está disponible.

    No llama a nvmlShutdown: el ciclo de vida de NVML lo maneja el collector
    de metrics.py; si NVML aún no está inicializado, las llamadas fallan y se
    cae al fallback de video controller.
    """
    if pynvml is None:
        return None
    try:
        try:
            pynvml.nvmlInit()
        except Exception:
            return None
        if pynvml.nvmlDeviceGetCount() == 0:
            return None
        handle = pynvml.nvmlDeviceGetHandleByIndex(0)
        name = pynvml.nvmlDeviceGetName(handle)
        return name.decode("utf-8") if isinstance(name, bytes) else str(name)
    except Exception:
        return None


def _gpu_via_video_controller() -> str | None:
    """Nombre del video controller desde el registro de Windows (rápido, sin
    subprocess). Si hay más de uno, gana el NVIDIA (el que corre CUDA)."""
    if winreg is None or platform.system() != "Windows":
        return None
    names: list[str] = []
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _VIDEO_CONTROLLER_CLASS_KEY) as key:
            index = 0
            while True:
                try:
                    subkey_name = winreg.EnumKey(key, index)
                except OSError:
                    break
                index += 1
                try:
                    subkey = winreg.OpenKey(key, subkey_name)
                    try:
                        value, _ = winreg.QueryValueEx(subkey, "DriverDesc")
                        names.append(str(value))
                    finally:
                        winreg.CloseKey(subkey)
                except OSError:
                    continue
    except OSError:
        return None
    nvidia = next((n for n in names if "nvidia" in n.lower()), None)
    return nvidia or (names[0] if names else None)


# Raíz sysfs para detectar GPUs por PCI en Linux (b12359): lectura directa de
# vendor/class de cada dispositivo, sin subprocess ni dependencias nuevas. Solo
# se usa como último fallback antes de degradar a CPU.
_SYS_PCI_ROOT = "/sys/bus/pci/devices"
# Vendors PCI conocidos → nombre legible para el mapeo de detect_gpu_family.
_PCI_VENDOR_NAMES = {"0x1002": "AMD", "0x8086": "Intel", "0x10de": "NVIDIA"}
# Clase PCI 0x03xx: controladores de display (VGA/3D/otro).
_DISPLAY_CLASS_PREFIX = "0x03"


def _gpu_via_sys_pci() -> str | None:
    """Nombre de la GPU vía sysfs PCI en Linux, o None si no hay dispositivos
    de display reconocibles. Con NVIDIA presente, pynvml ya respondió antes."""
    if platform.system() != "Linux":
        return None
    try:
        devices = sorted(os.listdir(_SYS_PCI_ROOT))
    except OSError:
        return None
    found: list[str] = []
    for dev in devices:
        dev_path = os.path.join(_SYS_PCI_ROOT, dev)
        try:
            with open(os.path.join(dev_path, "class"), encoding="ascii") as f:
                cls = f.read().strip().lower()
            if not cls.startswith(_DISPLAY_CLASS_PREFIX):
                continue
            with open(os.path.join(dev_path, "vendor"), encoding="ascii") as f:
                vendor = f.read().strip().lower()
        except OSError:
            continue
        name = _PCI_VENDOR_NAMES.get(vendor)
        if name:
            found.append(name)
    return found[0] if found else None


def detect_gpu() -> str:
    """Cascada de detección de GPU: pynvml → video controller de Windows →
    sysfs PCI en Linux → "cpu".

    Granularidad (verificación RT-10, fase A): en Windows distingue nvidia/amd/
    intel/cpu por el nombre del video controller. En Linux, con NVIDIA responde
    pynvml; si NVML no responde, sysfs PCI distingue AMD/Intel para habilitar
    las rutas ubuntu-vulkan/rocm del bump b12359 (pendiente de validación en
    hardware real: no anunciar en docs hasta probarla). Multi-GPU devuelve el
    index 0, suficiente para la oferta del runtime (MON-1 cubre el detalle por
    GPU).
    """
    return _gpu_via_pynvml() or _gpu_via_video_controller() or _gpu_via_sys_pci() or "cpu"


def detect_gpu_family() -> str:
    """Familia para el gate del runtime: nvidia | amd | intel | cpu.

    Granularidad a propósito: nvidia y amd cambian la oferta (CUDA en
    NVIDIA; Vulkan/ROCm en AMD). Distinguir AMD RDNA2/3 (ROCm) de AMD antigua
    (solo Vulkan) no se hace aquí: sin elección, la lista de ACCEL_SOURCES da
    Vulkan por cubrir toda la familia.
    """
    name = (detect_gpu() or "").lower()
    if "nvidia" in name:
        return "nvidia"
    if "amd" in name or "radeon" in name:
        return "amd"
    if "intel" in name or "iris" in name or "arc" in name:
        return "intel"
    return "cpu"


def resolve_binary(expert_path: str | None = None) -> str | None:
    """Cascada de resolución del binario de inferencia.

    1. binary_path del modo experto (gana siempre, como hoy).
    2. Runtime gestionado ACTIVO — pin oficial o rollback vigente (RT-13) — si
       el binario está en su lugar.
    3. None → el llamador decide (400 con code runtime_missing, ver RT-2).
    """
    if expert_path:
        return expert_path
    if not platform_supported():
        return None
    binary = runtime_dir() / BINARY_NAME
    return str(binary) if binary.exists() else None


def reset_runtime() -> bool:
    """Borra el runtime gestionado ACTIVO (reinstala = reset + download). Con un
    rollback vigente borra la build en uso; el override queda huérfano y
    active_pin() degrada al oficial hasta que el usuario elija otra vez (RT-13)."""
    d = runtime_dir()
    if not d.exists():
        return False
    shutil.rmtree(d)
    return True


def set_runtime_pin(pin: str | None) -> dict:
    """(RT-13) Aplica o limpia el pin de rollback (runtime.pin_override). El
    rollback NO descarga: solo puede apuntar a una build ya instalada en disco.
    None o '' (o el propio pin oficial) = volver al oficial. Lanza ValueError
    con el motivo (la API lo traduce a 422). Persiste en config y devuelve el
    nuevo status; el save() async lo llama la capa API."""
    raw = (pin or "").strip()
    from config import config as app_config
    if not raw or raw == RUNTIME_PIN:
        app_config.set("runtime.pin_override", "")
        logger.info("rollback de runtime limpiado: se usa el oficial %s", RUNTIME_PIN)
        return runtime_status()
    if not _PIN_RE.fullmatch(raw):
        raise ValueError("Formato de pin inválido (se espera algo como 'b13019')")
    if not _build_ready(_managed_dir(raw)):
        raise ValueError(
            f"No hay una build instalada para {raw}: el rollback solo puede "
            "apuntar a una build ya descargada"
        )
    app_config.set("runtime.pin_override", raw)
    logger.info("rollback de runtime: se usa %s (oficial %s)", raw, RUNTIME_PIN)
    return runtime_status()


def _extract_zip(zip_path: Path, target: Path) -> None:
    """Extrae un zip a target; si todas las entradas comparten UNA folder
    raíz, la descarta (el archive propio trae root; los upstream son planos)."""
    with zipfile.ZipFile(zip_path) as zf:
        names = [n for n in zf.namelist() if not n.endswith("/")]
        # Solo cuentan prefijos de carpeta REALES y se aplica el strip solo
        # si TODAS las entradas empiezan con esa carpeta: un zip de un único
        # archivo plano (paquetes de aceleración mínimos) tiene un solo nombre
        # en tops y el heurístico original lo trataba como root, tragándose el
        # archivo entero.
        tops = {n.split("/", 1)[0] for n in names if "/" in n}
        prefix = ""
        if len(tops) == 1:
            cand = next(iter(tops)) + "/"
            if all(n.startswith(cand) for n in names):
                prefix = cand
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = (
                info.filename[len(prefix):]
                if prefix and info.filename.startswith(prefix)
                else info.filename
            )
            if not rel:
                continue
            dest = (target / rel).resolve()
            # is_relative_to y no startswith de strings: un hermano cuyo nombre
            # empiece con el del target (out-evil vs out) pasaría el startswith
            # y escaparía del destino.
            if not dest.is_relative_to(target.resolve()):
                raise RuntimeError(f"Entrada de zip fuera del destino: {info.filename}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)


def _extract_archive(archive: Path, target: Path) -> None:
    if archive.suffix == ".zip":
        _extract_zip(archive, target)
    else:
        _extract_targz(archive, target)


def _extract_targz(archive: Path, target: Path) -> None:
    """Extrae un .tar.gz a target; si todos los archivos comparten UNA folder
    raíz, la descarta (misma política que el zip). Conserva el bit executable
    de los entries (el binario llama-server lo trae puesto) y recrea los
    symlinks: los tarballs oficiales empaquetan los SONAME como symlinks
    (libllama-common.so.0 -> .so.0.5.0) y saltárselos rompe el loader
    dinámico con "cannot open shared object file" (RT-14)."""
    with tarfile.open(archive, "r:gz") as tf:
        members = [m for m in tf.getmembers() if m.isfile() or m.issym()]
        # Mismo criterio que el zip: prefijos de carpeta reales, strip solo si
        # todas las entradas comparten esa carpeta (un tar de un solo archivo
        # plano no es una root).
        tops = {m.name.split("/", 1)[0] for m in members if "/" in m.name}
        prefix = ""
        if len(tops) == 1:
            cand = next(iter(tops)) + "/"
            if all(m.name.startswith(cand) for m in members):
                prefix = cand
        for m in members:
            rel = (
                m.name[len(prefix):]
                if prefix and m.name.startswith(prefix)
                else m.name
            )
            if not rel:
                continue
            dest = (target / rel).resolve()
            if not dest.is_relative_to(target.resolve()):
                raise RuntimeError(f"Entrada de tarball fuera del destino: {m.name}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            if m.issym():
                ln = m.linkname
                if ln.startswith("/") or ".." in ln.split("/"):
                    raise RuntimeError(f"Symlink de tarball fuera del destino: {m.name}")
                # El nombre puede existir ya si dos tars se fusionan en el mismo
                # target (base ubuntu-x64 + aceleración, Linux): os.symlink puro
                # lanza FileExistsError (Errno 17) y toda la etapa de aceleración
                # se degrada a CPU aunque el resultado en disco sea válido
                # (hallazgo LIN-1 WSL 2026-12-11). Semántica de reemplazo, la
                # misma que tar/GNU tar: la entrada posterior gana.
                link = target / rel
                if link.is_symlink() or link.exists():
                    link.unlink()
                os.symlink(ln, link)
                continue
            src = tf.extractfile(m)
            if src is None:
                continue
            with src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)
            if m.mode & 0o111:
                dest.chmod(0o755)


def _write_and_hash(fh, hasher, chunk: bytes) -> int:
    """Escribe un chunk en disco y lo hashea (1 MB de IO + sha256 de CPU). Es un
    helper sync que el llamador async dispara con asyncio.to_thread: el sha256
    streaming de un paquete de ~700 MB bloqueaba el event loop durante cientos
    de ms por chunk (UI/SSE congelados). Patrón ya usado en metrics.py / stt.py."""
    fh.write(chunk)
    hasher.update(chunk)
    return len(chunk)


async def _download_file(spec: dict, dest: Path, on_progress, index: int, total: int) -> None:
    """Descarga un archivo con sha256 incremental; borra el parcial si falla.
    El write+hash de cada chunk va a un worker (ver _write_and_hash)."""
    url = spec["url"]
    expected = spec["sha256"].lower()
    share = 1.0 / total
    base = (index - 1) * share
    hasher = hashlib.sha256()
    downloaded = 0
    total_bytes = 0
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=15.0), follow_redirects=True
        ) as client:
            async with client.stream("GET", url) as resp:
                resp.raise_for_status()
                total_bytes = int(resp.headers.get("content-length") or 0)
                with open(dest, "wb") as fh:
                    async for chunk in resp.aiter_bytes(1024 * 1024):
                        downloaded += await asyncio.to_thread(
                            _write_and_hash, fh, hasher, chunk
                        )
                        if total_bytes:
                            on_progress(
                                (base + share * downloaded / total_bytes) * 100,
                                f"Descargando {dest.name}",
                            )
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    if hasher.hexdigest() != expected:
        dest.unlink(missing_ok=True)
        raise RuntimeError(
            f"sha256 inválido para {dest.name}: esperado {expected}, "
            f"obtenido {hasher.hexdigest()}"
        )
    on_progress((base + share) * 100, f"Verificado {dest.name}")


async def _download_stage(
    files: list[dict], work: Path, on_progress, pct_lo: float, pct_hi: float
) -> None:
    """Descarga todos los archivos de una etapa, escalando el progreso
    global entre pct_lo y pct_hi (cada archivo ocupa su slot dentro de la etapa)."""
    span = pct_hi - pct_lo
    for i, spec in enumerate(files, 1):
        await _download_file(
            spec,
            work / Path(spec["url"]).name,
            lambda pct, detail: on_progress(pct_lo + span * pct / 100, detail),
            i,
            len(files),
        )


def _write_meta(meta: dict, target: Path | None = None) -> None:
    """Meta de una build gestionada: la ACTIVA por defecto; el download pasa su
    target (la dir oficial) para que el error/éxito de una descarga quede en la
    build que descargó, no en un rollback activo que no participó (RT-13)."""
    d = target if target is not None else runtime_dir()
    d.mkdir(parents=True, exist_ok=True)
    (d / META_FILENAME).write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
    )


def can_download() -> bool:
    """¿Se puede descargar el runtime? (plataforma soportada — Windows x64 o
    Linux x64 — + fuente BASE verificable; la aceleración es opcional y se
    decide por familia en el download)."""
    return platform_supported() and _select_base_source() is not None


async def download_runtime(
    on_progress=None,
    keep_previous: bool = False,
    accel_choice: str | None = None,
) -> dict:
    """Descarga y verifica el runtime del pin activo en 2 etapas (acto explícito).

    keep_previous=False (default) borra las builds gestionadas anteriores
    (llama.cpp-*) al terminar: un bump de pin no deja la dir vieja huérfana
    (~700 MB duplicados). keep_previous=True las conserva (base del rollback,
    feature empresarial — ver PENDIENTES).

    1. Motor BASE (0-50 %): siempre. Un fallo aquí ES error.
    2. Aceleración de la familia detectada (50-100 %): solo si existe
       paquete verificable para la familia. Con accel_choice ("vulkan"/"rocm",
       RT-10 B2) se fuerza esa ruta; None deja el orden del catálogo. Un fallo
       aquí NO rompe el runtime: queda degradado a CPU (meta con accel_error) y
       la descarga termina en "ready".

    on_progress(pct: float 0-100, detail: str) — opcional.
    """
    global _downloading
    if not platform_supported():
        raise RuntimeError(
            "El runtime gestionado soporta Windows x64 y Linux x64 (v1)"
        )
    if _downloading:
        raise RuntimeError("Ya hay una descarga de runtime en curso")
    base = _select_base_source()
    if base is None:
        raise RuntimeError("No hay fuente de runtime base con sha256 verificable")
    # detect_gpu() puede spawear nvidia-smi / leer sysfs: fuera del loop.
    family = await asyncio.to_thread(detect_gpu_family)
    accel = _select_accel_source(family, accel_choice)
    if on_progress is None:
        on_progress = lambda pct, detail: None  # noqa: E731

    work = DATA_DIR / "runtime" / f".download-{RUNTIME_PIN}"
    _downloading = True
    try:
        if work.exists():
            # rmtree/extract/_dir_size_mb son trabajo de disco que corre dentro
            # de esta corutina: todos van a un worker (asyncio.to_thread) para
            # no bloquear el event loop mientras la UI espera el SSE.
            await asyncio.to_thread(shutil.rmtree, work)
        work.mkdir(parents=True, exist_ok=True)
        # Etapa 1: motor base.
        base_files = _platform_files(base["files"])
        await _download_stage(base_files, work, on_progress, 0.0, 50.0)
        # (RT-13) El download SIEMPRE construye la build OFICIAL, aunque haya
        # un rollback vigente: el rollback redirige qué build se usa, no qué
        # build se instala. La meta de éxito/error va en esa dir.
        target = official_runtime_dir()
        if target.exists():
            await asyncio.to_thread(shutil.rmtree, target)
        target.mkdir(parents=True, exist_ok=True)
        on_progress(50, "Extrayendo motor base")
        for archive in sorted(work.glob("*.zip")) + sorted(work.glob("*.tar.gz")):
            await asyncio.to_thread(_extract_archive, archive, target)
            archive.unlink()
        if not (target / BINARY_NAME).exists():
            raise RuntimeError(f"El binario {BINARY_NAME} no está en el archive base")
        # En Linux el tarball lo trae; se garantiza igual (no hace daño en
        # Windows, donde solo afecta el flag de solo-lectura).
        (target / BINARY_NAME).chmod(0o755)
        # Etapa 2: aceleración (degradación elegante, nunca un error).
        accel_id = None
        accel_error = None
        if accel is None and accel_choice:
            # Una elección sin paquete verificable para esta familia/plataforma:
            # se degrada a CPU PERO se deja el motivo en la meta — la UI lo
            # muestra en vez de cambiar a otra ruta sin avisar.
            accel_error = (
                f"No hay paquete verificado para la aceleración elegida ({accel_choice})"
            )
            logger.warning(
                "aceleración %s no disponible para %s; runtime degradado a CPU",
                accel_choice, family,
            )
        if accel is not None:
            try:
                await _download_stage(_platform_files(accel["files"]), work, on_progress, 50.0, 100.0)
                on_progress(100, "Extrayendo aceleración GPU")
                for archive in sorted(work.glob("*.zip")) + sorted(work.glob("*.tar.gz")):
                    await asyncio.to_thread(_extract_archive, archive, target)
                    archive.unlink()
                accel_id = accel["id"]
            except BaseException as exc:
                # La cancelación cooperativa NO es un fallo de aceleración:
                # re-lanzar para no dejar la task viva contra su cancelación.
                if isinstance(exc, asyncio.CancelledError):
                    raise
                accel_error = str(exc)
                logger.warning(
                    "aceleración %s no instalada; runtime degradado a CPU: %s",
                    family, exc,
                )
        _write_meta({
            "pin": RUNTIME_PIN,
            "state": "ready",
            "build": RUNTIME_PIN,
            "source": base["id"],
            "accel": family if accel_id else None,
            "accel_source": accel_id,
            # (RT-16) Flavor estable para el badge: "cpu" si el runtime quedó
            # degradado; None si la fuente fake no lo declara (fixtures).
            "accel_flavor": "cpu" if not accel_id else accel.get("flavor"),
            "accel_error": accel_error,
            "cuda_note": _cuda_note() if accel_id else None,
            "date": datetime.now(timezone.utc).isoformat(),
            "size_mb": await asyncio.to_thread(_dir_size_mb, target),
            "files": [Path(s["url"]).name for s in base_files]
                     + ([Path(s["url"]).name for s in _platform_files(accel["files"])]
                        if accel else []),
        }, target)
        await asyncio.to_thread(shutil.rmtree, work, ignore_errors=True)
        # (RT-13) Retención de builds anteriores. keep_previous=True (param de
        # RT-12, Fase A de un bump) conserva TODAS. Por defecto se aplica
        # runtime.keep_previous_builds (default 1): sobrevive la build anterior
        # MÁS RECIENTE como baseline del rollback; lo que pase el cap se borra
        # (comportamiento legado con cap 0). Nunca se toca la dir oficial ni la
        # activa: no son huérfanas (ver _orphaned_runtime_dirs).
        if not keep_previous:
            from config import get_runtime_keep_previous_builds
            keep_n = get_runtime_keep_previous_builds()
            orphans = _orphaned_runtime_dirs()
            orphans.sort(
                key=lambda p: (_read_meta(p) or {}).get("date") or "",
                reverse=True,
            )
            for orphan in orphans[keep_n:]:
                logger.info(
                    "build anterior %s descartada por retención (keep_previous_builds=%d)",
                    orphan.name, keep_n,
                )
                await asyncio.to_thread(shutil.rmtree, orphan, ignore_errors=True)
        logger.info(
            "runtime %s listo desde %s (accel: %s)",
            RUNTIME_PIN, base["id"], accel_id or "none",
        )
        # Limpiar la bandera ANTES de leer el status: un `return runtime_status()`
        # dentro del try evalúa el argumento antes de que el finally corra, y así
        # reportaría "downloading" en vez de "ready". El finally queda como red.
        _downloading = False
        return await asyncio.to_thread(runtime_status)
    except BaseException as exc:
        await asyncio.to_thread(shutil.rmtree, work, ignore_errors=True)
        # La meta de error va en la dir OFICIAL: es lo que se intentó instalar.
        # Si hay un rollback activo, su build no se contamina (RT-13).
        _write_meta({
            "pin": RUNTIME_PIN,
            "state": "error",
            "error": str(exc),
            "source": base["id"],
            "date": datetime.now(timezone.utc).isoformat(),
        }, official_runtime_dir())
        logger.error("descarga de runtime falló: %s", exc)
        raise
    finally:
        _downloading = False
