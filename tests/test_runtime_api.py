"""
test_runtime_api.py — RT-3: API /api/runtime (status, download SSE, reset).

Cubre la capa API sin red real ni GPU: la plataforma se fuerza con
monkeypatch (como los tests de cascada de RT-2 en test_launcher.py) y la
descarga se simula reemplazando runtime._download_file con una que escribe
un zip real (para que el extract de download_runtime corra de verdad). Los
tests de red real contra un fake server y sha256 inválido son de RT-7.
"""

from __future__ import annotations

import asyncio
import io
import json
import zipfile

import runtime as runtime_module
import runtime_api as runtime_api_module
from helpers import drain_sse


def _force_windows(monkeypatch):
    # runtime.py y runtime_api.py comparten el módulo stdlib platform, así
    # que parchear system afecta a ambos (mismo patrón que test_launcher.py).
    monkeypatch.setattr(runtime_module.platform, "system", lambda: "Windows")


def _force_unsupported(monkeypatch):
    # RT-14: Linux x64 quedó soportado; una plataforma fuera de v1 es
    # Windows x64 + Linux x64 → se simula con Darwin.
    monkeypatch.setattr(runtime_module.platform, "system", lambda: "Darwin")


def _fake_base_source() -> list[dict]:
    # sha256 cualquiera: _download_file va mockeado, no se verifica.
    return [
        {"id": "test", "files": [{"url": "http://fake/test.zip", "sha256": "a" * 64}]},
    ]


def _zip_bytes() -> bytes:
    # Con folder raíz como el archive propio: _extract_zip solo strippea la
    # raíz cuando TODAS las entradas comparten UNA única carpeta; un zip con
    # un solo archivo plano haría strip del propio binario y quedaría vacío.
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(f"llama.cpp/{runtime_module.BINARY_NAME}", b"FAKE-EXE")
    return buf.getvalue()


def _parse_sse(events: list[str]) -> list[dict]:
    return [json.loads(line.split("data:", 1)[1]) for line in events]


async def _post_download_stream(client) -> list[dict]:
    async with client.stream("POST", "/api/runtime/download") as res:
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("text/event-stream")
        events = await drain_sse(res)
    return _parse_sse(events)


# --------------------------------------------------------------------------
# GET /api/runtime/status
# --------------------------------------------------------------------------


async def test_status_missing_on_windows(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "_gpu_via_pynvml", lambda: None)
    monkeypatch.setattr(runtime_module, "_gpu_via_video_controller", lambda: None)

    res = await client.get("/api/runtime/status")
    assert res.status_code == 200
    data = res.json()
    assert data["pin"] == runtime_module.RUNTIME_PIN
    assert data["state"] == "missing"
    assert data["build"] is None
    assert data["gpu"] == "cpu"
    assert data["platform"] == "Windows"


async def test_status_unsupported_on_unsupported_platform(client, monkeypatch):
    _force_unsupported(monkeypatch)

    res = await client.get("/api/runtime/status")
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "unsupported"
    assert data["platform"] == "Darwin"


async def test_status_ready_when_binary_present(client, monkeypatch):
    _force_windows(monkeypatch)
    d = runtime_module.runtime_dir()
    d.mkdir(parents=True, exist_ok=True)
    (d / runtime_module.BINARY_NAME).touch()
    (d / runtime_module.META_FILENAME).write_text(
        json.dumps({"pin": "b11827", "state": "ready", "build": "b11827", "source": "official"}),
        encoding="utf-8",
    )

    res = await client.get("/api/runtime/status")
    data = res.json()
    assert data["state"] == "ready"
    assert data["build"] == "b11827"
    assert data["source"] == "official"
    assert data["size_mb"] == 0.0


async def test_status_outdated_exposes_previous_builds(client, monkeypatch):
    # RT-12: con una build anterior en disco y el pin actual ausente, /status
    # reporta "outdated" y expone previous_builds para el UI de rollback.
    # (RT-13) Las entradas incluyen flavor/date para poder listarlas en la UI.
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "_gpu_via_pynvml", lambda: None)
    monkeypatch.setattr(runtime_module, "_gpu_via_video_controller", lambda: None)
    old = runtime_module.runtime_dir().parent / "llama.cpp-b11146"
    old.mkdir(parents=True, exist_ok=True)
    (old / runtime_module.BINARY_NAME).write_bytes(b"OLD")

    res = await client.get("/api/runtime/status")
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "outdated"
    assert data["previous_builds"] == [
        {"pin": "b11146", "size_mb": 0.0, "flavor": None, "date": None}
    ]


# --------------------------------------------------------------------------
# detect_gpu — cascada pynvml → video controller → "cpu"
# --------------------------------------------------------------------------


def test_detect_gpu_prefers_pynvml(monkeypatch):
    monkeypatch.setattr(runtime_module, "_gpu_via_pynvml", lambda: "NVIDIA GeForce RTX 3060")
    monkeypatch.setattr(runtime_module, "_gpu_via_video_controller", lambda: "Intel UHD")
    assert runtime_module.detect_gpu() == "NVIDIA GeForce RTX 3060"


def test_detect_gpu_falls_back_to_video_controller(monkeypatch):
    monkeypatch.setattr(runtime_module, "_gpu_via_pynvml", lambda: None)
    monkeypatch.setattr(
        runtime_module, "_gpu_via_video_controller", lambda: "Intel(R) UHD Graphics"
    )
    assert runtime_module.detect_gpu() == "Intel(R) UHD Graphics"


def test_detect_gpu_cpu_when_nothing(monkeypatch):
    monkeypatch.setattr(runtime_module, "_gpu_via_pynvml", lambda: None)
    monkeypatch.setattr(runtime_module, "_gpu_via_video_controller", lambda: None)
    assert runtime_module.detect_gpu() == "cpu"


# --------------------------------------------------------------------------
# POST /api/runtime/download
# --------------------------------------------------------------------------


async def test_download_rejects_unsupported_platform(client, monkeypatch):
    _force_unsupported(monkeypatch)

    res = await client.post("/api/runtime/download")
    assert res.status_code == 400
    assert "Windows x64 y Linux x64" in res.json()["detail"]


async def test_download_conflict_when_already_downloading(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "_downloading", True)

    res = await client.post("/api/runtime/download")
    assert res.status_code == 409


async def test_download_no_verifiable_source(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(
        runtime_module, "BASE_SOURCES",
        [{"id": "glyvex", "files": [{"url": "http://fake/y.zip", "sha256": ""}]}],
    )

    res = await client.post("/api/runtime/download")
    assert res.status_code == 400
    assert "sha256" in res.json()["detail"]


async def test_download_sse_success(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    monkeypatch.setattr(runtime_module, "detect_gpu", lambda: "cpu")

    async def fake_download(spec, dest, on_progress, index, total):
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(_zip_bytes())
        on_progress(50.0, f"Descargando {dest.name}")
        on_progress(100.0, f"Verificado {dest.name}")

    monkeypatch.setattr(runtime_module, "_download_file", fake_download)

    parsed = await _post_download_stream(client)

    types = [e["type"] for e in parsed]
    assert types.count("progress") >= 2
    assert types[-1] == "done"
    assert parsed[-1]["status"]["state"] == "ready"
    assert runtime_module.runtime_status()["state"] == "ready"


async def test_download_sse_error_leaves_error_status(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    monkeypatch.setattr(runtime_module, "detect_gpu", lambda: "cpu")

    async def broken_download(spec, dest, on_progress, index, total):
        raise RuntimeError("red caída (simulada)")

    monkeypatch.setattr(runtime_module, "_download_file", broken_download)

    parsed = await _post_download_stream(client)

    assert parsed[-1]["type"] == "error"
    assert "red caída" in parsed[-1]["message"]
    assert runtime_module.runtime_status()["state"] == "error"


async def test_download_keep_previous_query_param(client, monkeypatch):
    # RT-12: POST /download?keep_previous=true conserva la build anterior en
    # disco (rollback); el binario del build viejo queda intacto.
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    monkeypatch.setattr(runtime_module, "detect_gpu", lambda: "cpu")
    old = runtime_module.runtime_dir().parent / "llama.cpp-b11146"
    old.mkdir(parents=True, exist_ok=True)
    (old / runtime_module.BINARY_NAME).write_bytes(b"OLD")

    async def fake_download(spec, dest, on_progress, index, total):
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(_zip_bytes())
        on_progress(100.0, f"Verificado {dest.name}")

    monkeypatch.setattr(runtime_module, "_download_file", fake_download)

    async with client.stream("POST", "/api/runtime/download?keep_previous=true") as res:
        assert res.status_code == 200
        await drain_sse(res)

    assert runtime_module.runtime_status()["state"] == "ready"
    assert old.exists()
    assert (old / runtime_module.BINARY_NAME).read_bytes() == b"OLD"


# --------------------------------------------------------------------------
# POST /api/runtime/reset
# --------------------------------------------------------------------------


async def test_reset_noop_when_missing(client, monkeypatch):
    _force_windows(monkeypatch)

    res = await client.post("/api/runtime/reset")
    assert res.status_code == 200
    data = res.json()
    assert data["reset"] is False
    assert data["status"]["state"] == "missing"
    # El frontend setea este status directo en su estado: sin platform la
    # UI mostraría "plataforma no soportada" en vez de la pantalla de
    # descarga.
    assert data["status"]["platform"] == "Windows"


async def test_reset_removes_runtime_dir(client, monkeypatch):
    _force_windows(monkeypatch)
    d = runtime_module.runtime_dir()
    d.mkdir(parents=True, exist_ok=True)
    (d / runtime_module.BINARY_NAME).touch()

    res = await client.post("/api/runtime/reset")
    data = res.json()
    assert data["reset"] is True
    assert data["status"]["state"] == "missing"
    assert not d.exists()


# --------------------------------------------------------------------------
# POST /api/runtime/pin — (RT-13) rollback a una build ya instalada
# --------------------------------------------------------------------------


def _install_build(pin: str) -> "Path":
    d = runtime_module.runtime_dir().parent / f"llama.cpp-{pin}"
    d.mkdir(parents=True, exist_ok=True)
    (d / runtime_module.BINARY_NAME).write_bytes(b"OLD")
    return d


async def test_pin_uses_installed_build(client, monkeypatch):
    # El rollback NO descarga: apunta a una build que ya está en disco. La
    # respuesta trae el status nuevo (mismo shape que /reset) y queda
    # persistido — un GET siguiente lo re-expone.
    _force_windows(monkeypatch)
    old = _install_build("b11146")

    res = await client.post("/api/runtime/pin", json={"pin": "b11146"})
    assert res.status_code == 200
    st = res.json()["status"]
    assert st["active_pin"] == "b11146"
    assert st["pin"] == runtime_module.RUNTIME_PIN
    assert st["platform"] == "Windows"
    assert runtime_module.resolve_binary() == str(old / runtime_module.BINARY_NAME)

    res2 = await client.get("/api/runtime/status")
    assert res2.json()["active_pin"] == "b11146"


async def test_pin_rejects_uninstalled_build(client, monkeypatch):
    _force_windows(monkeypatch)

    res = await client.post("/api/runtime/pin", json={"pin": "b99999"})
    assert res.status_code == 422
    assert "No hay una build instalada" in res.json()["detail"]


async def test_pin_rejects_bad_format(client, monkeypatch):
    _force_windows(monkeypatch)

    res = await client.post("/api/runtime/pin", json={"pin": "../evil"})
    assert res.status_code == 422
    assert "Formato de pin" in res.json()["detail"]


async def test_pin_null_vuelve_al_oficial(client, monkeypatch):
    _force_windows(monkeypatch)
    _install_build("b11146")
    await client.post("/api/runtime/pin", json={"pin": "b11146"})

    res = await client.post("/api/runtime/pin", json={"pin": None})
    assert res.status_code == 200
    st = res.json()["status"]
    assert st["active_pin"] == runtime_module.RUNTIME_PIN
    assert st["pin_override"] is None


async def test_pin_conflict_while_downloading(client, monkeypatch):
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "_downloading", True)

    res = await client.post("/api/runtime/pin", json={"pin": "b11146"})
    assert res.status_code == 409


# --------------------------------------------------------------------------
# RT-10 B2: selección de aceleración para familias con más de una ruta
# --------------------------------------------------------------------------


async def test_status_advertises_accel_choices_for_amd(client, monkeypatch):
    # La UI pinta el selector con estos dos campos: rutas seleccionables para
    # la familia/plataforma actual y la selección guardada (None = default).
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "detect_gpu_family", lambda: "amd")

    res = await client.get("/api/runtime/status")
    data = res.json()
    assert data["accel_choices"] == ["vulkan", "rocm"]
    assert data["accel_choice"] is None


async def test_status_reports_saved_accel_choice(client, monkeypatch):
    # La elección guardada (POST /api/config) se re-expone en /status para que
    # el selector no pierda estado al recargar. Un valor inválido (el parche
    # no se valida, MON-2) cuenta como "sin elección".
    await client.post("/api/config", json={"runtime": {"accel": "rocm"}})
    try:
        res = await client.get("/api/runtime/status")
        assert res.json()["accel_choice"] == "rocm"

        await client.post("/api/config", json={"runtime": {"accel": "directx"}})
        res = await client.get("/api/runtime/status")
        assert res.json()["accel_choice"] is None
    finally:
        await client.post("/api/config/reset")


async def test_download_rejects_unknown_accel(client, monkeypatch):
    _force_windows(monkeypatch)

    res = await client.post("/api/runtime/download?accel=directx")
    assert res.status_code == 400
    assert "vulkan o rocm" in res.json()["detail"]


async def test_download_accel_query_reaches_selection(client, monkeypatch):
    # ?accel=rocm fluye hasta download_runtime(accel_choice=...): la descarga
    # real elegiría el paquete ROCm; acá se verifica el cableado de la capa API.
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    captured: dict = {}

    async def fake_download(on_progress=None, keep_previous=False, accel_choice=None):
        captured["accel_choice"] = accel_choice
        return runtime_module.runtime_status()

    monkeypatch.setattr(runtime_module, "download_runtime", fake_download)

    async with client.stream("POST", "/api/runtime/download?accel=rocm") as res:
        assert res.status_code == 200
        events = await drain_sse(res)
    parsed = _parse_sse(events)
    assert captured["accel_choice"] == "rocm"
    assert parsed[-1]["type"] == "done"


async def test_download_falls_back_to_saved_accel_choice(client, monkeypatch):
    # Sin ?accel= manda la selección guardada: la UI de Config guarda la
    # elección y reinstala sin parámetros, y esa elección es la que aplica.
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    captured: dict = {}

    async def fake_download(on_progress=None, keep_previous=False, accel_choice=None):
        captured["accel_choice"] = accel_choice
        return runtime_module.runtime_status()

    monkeypatch.setattr(runtime_module, "download_runtime", fake_download)
    await client.post("/api/config", json={"runtime": {"accel": "vulkan"}})
    try:
        parsed = await _post_download_stream(client)
        assert captured["accel_choice"] == "vulkan"
        assert parsed[-1]["type"] == "done"
    finally:
        await client.post("/api/config/reset")


async def test_download_sse_cancela_el_task_si_el_cliente_corta(monkeypatch):
    """SEC2-09: si el cliente abandona el stream, el task de descarga debe
    cancelarse. Sin el finally del generador la descarga queda corriendo en
    background sin nadie que la observe (tarea zombie)."""
    _force_windows(monkeypatch)
    monkeypatch.setattr(runtime_module, "BASE_SOURCES", _fake_base_source())
    monkeypatch.setattr(runtime_module, "detect_gpu", lambda: "cpu")

    cancelled = asyncio.Event()

    async def fake_download(on_progress=None, keep_previous=False, accel_choice=None):
        on_progress(10.0, "bajando")
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            cancelled.set()
            raise

    monkeypatch.setattr(runtime_module, "download_runtime", fake_download)

    # Se ejercita el generador del endpoint directamente: es lo que Starlette
    # cierra (GeneratorExit) cuando el cliente corta la conexion.
    response = await runtime_api_module.download()
    stream = response.body_iterator
    first = await stream.__anext__()
    assert '"type": "progress"' in first

    await stream.aclose()
    for _ in range(5):
        await asyncio.sleep(0)

    assert cancelled.is_set(), "el task de descarga quedo zombie al cortar el stream"
