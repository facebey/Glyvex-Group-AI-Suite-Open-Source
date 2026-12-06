"""Tests de launcher.py — construcción de comandos, templates en SQLite, ciclo de vida de procesos."""

import asyncio
from pathlib import Path

import pytest
from pydantic import ValidationError

import launcher as launcher_module
import config as config_module
import runtime as runtime_module
from fastapi import HTTPException
from helpers import scan_and_wait, wait_until, write_gguf
from mock_llm_server import EXIT_CALLS, reset_exit_calls, set_models_auth

# --------------------------------------------------------------------------
# Construcción de comandos (funciones puras, sin red ni subprocess)
# --------------------------------------------------------------------------


def test_build_command_all_params():
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        backend="llama_server",
        n_ctx=32768,
        n_batch=1024,
        n_ubatch=512,
        n_gpu_layers=-1,
        n_cpu_moe=8,
        moe_cache_mib=4096,
        gpu_mode="gpu_only",
        cache_type_k="q8_0",
        cache_type_v="q8_0",
        flash_attn=True,
        load_mode="mlock",
        mtp_draft_model="/models/draft.gguf",
        n_draft=6,
        n_draft_min=2,
        p_draft_min=0.75,
        mmproj_path="/models/mmproj.gguf",
        lora_path="/models/lora.gguf",
        lora_scale=0.8,
        host="0.0.0.0",
        port=9090,
        n_threads=8,
        n_parallel=2,
        api_key="secret",
        log_file="data/logs/test.log",
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert cmd[0] == "/opt/llama-server"
    assert "--model" in cmd and cmd[cmd.index("--model") + 1] == "/models/model.gguf"
    assert "--ctx-size" in cmd and cmd[cmd.index("--ctx-size") + 1] == "32768"
    assert "--flash-attn" in cmd
    assert "--n-cpu-moe" in cmd and cmd[cmd.index("--n-cpu-moe") + 1] == "8"
    assert "--moe-cache-mib" in cmd and cmd[cmd.index("--moe-cache-mib") + 1] == "4096"
    # use_mlock/use_mmap ya no existen: se unifican en --load-mode (b11146).
    assert "--load-mode" in cmd and cmd[cmd.index("--load-mode") + 1] == "mlock"
    assert "--spec-type" in cmd and cmd[cmd.index("--spec-type") + 1] == "draft-mtp"
    assert "--spec-draft-model" in cmd and cmd[cmd.index("--spec-draft-model") + 1] == "/models/draft.gguf"
    assert "--spec-draft-n-max" in cmd and cmd[cmd.index("--spec-draft-n-max") + 1] == "6"
    assert "--spec-draft-n-min" in cmd and cmd[cmd.index("--spec-draft-n-min") + 1] == "2"
    assert "--spec-draft-p-min" in cmd and cmd[cmd.index("--spec-draft-p-min") + 1] == "0.75"
    assert "--mmproj" in cmd and cmd[cmd.index("--mmproj") + 1] == "/models/mmproj.gguf"
    assert "--lora" in cmd and cmd[cmd.index("--lora") + 1] == "/models/lora.gguf"
    assert "--lora-scale" in cmd and cmd[cmd.index("--lora-scale") + 1] == "0.8"
    assert "--api-key" in cmd and cmd[cmd.index("--api-key") + 1] == "secret"
    # El launcher es el único que escribe el log (_pump_output): llama-server
    # no recibe --log-file, así no hay líneas duplicadas.
    assert "--log-file" not in cmd


def test_moe_cache_mib_zero_not_emitted():
    # 0 = sin caché de expertos en GPU: el builder no emite --moe-cache-mib
    # (igual que n_cpu_moe=0 no emite --n-cpu-moe). El motor de A2 tampoco lo
    # emite jamás: es un ajuste fino que el usuario añade sobre un draft hybrid.
    cfg = launcher_module.LaunchConfig(model_id="m", n_cpu_moe=10)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")
    assert "--n-cpu-moe" in cmd
    assert "--moe-cache-mib" not in cmd


def test_lora_scaled_feature_detect_b11146():
    # b11146+ (v0.5.0) removió --lora-scale: la escala va en --lora-scaled
    # PATH:SCALE. Con el probe (feature-detect) se usa el flag nuevo; sin
    # probe (o build vieja) se conserva el par clásico.
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        backend="llama_server",
        lora_path="/models/lora.gguf",
        lora_scale=0.8,
    )
    cmd_new = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/model.gguf",
        supported_flags={"--lora-scaled"},
    )
    assert "--lora-scaled" in cmd_new
    assert cmd_new[cmd_new.index("--lora-scaled") + 1] == "/models/lora.gguf:0.8"
    assert "--lora-scale" not in cmd_new

    cmd_old = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/model.gguf",
        supported_flags={"--lora", "--lora-scale"},
    )
    assert "--lora" in cmd_old and cmd_old[cmd_old.index("--lora") + 1] == "/models/lora.gguf"
    assert "--lora-scale" in cmd_old and cmd_old[cmd_old.index("--lora-scale") + 1] == "0.8"

    cmd_sin_probe = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/model.gguf",
    )
    assert "--lora-scale" in cmd_sin_probe
    assert "--lora-scaled" not in cmd_sin_probe


def test_idle_repetidos_se_colapsan():
    lines = [
        "slot print_timing: id 0 | task 5 | eval time = 258.52 ms / 6 tokens",
        "0.10.000.001 I srv update_slots: all slots are idle",
        "0.11.000.002 I srv update_slots: all slots are idle",
        "0.12.000.003 I srv update_slots: all slots are idle",
        "slot launch_slot_: id 0 | task 6 | processing task",
        "0.20.000.004 I srv update_slots: all slots are idle",
    ]
    previous = False
    forwarded = []
    for line in lines:
        forward, previous = launcher_module.should_forward_log_line(line, previous)
        if forward:
            forwarded.append(line)
    # Queda un idle por cada fin de actividad; los repetidos del poller no.
    assert forwarded == [lines[0], lines[1], lines[4], lines[5]]


def test_rotacion_de_log_por_tamano(tmp_path, monkeypatch):
    # keep=1 = comportamiento histórico de la rotación (el .1 se pisa): L8 lo
    # conserva como opción configurable (logs.rotate_keep = 1).
    monkeypatch.setattr(launcher_module, "LOG_ROTATE_MAX_BYTES", 100)
    log = tmp_path / "proc.log"
    log.write_text("x" * 150)

    assert launcher_module.rotate_log_with_retention(log, 1) is True
    assert not log.exists()
    backup = tmp_path / "proc.log.1"
    assert backup.read_text() == "x" * 150

    log.write_text("ok")
    assert launcher_module.rotate_log_with_retention(log, 1) is False

    # Segunda rotación con keep=1: se pisa la backup anterior.
    log.write_text("y" * 150)
    assert launcher_module.rotate_log_with_retention(log, 1) is True
    assert backup.read_text() == "y" * 150


def test_rotacion_con_retencion_desplaza_y_descarta(tmp_path, monkeypatch):
    """L8: con keep=N cada rotación desplaza las anteriores (.1→.2→…) y solo
    se descarta la más vieja: una sesión larga conserva su historial."""
    monkeypatch.setattr(launcher_module, "LOG_ROTATE_MAX_BYTES", 100)
    log = tmp_path / "proc.log"
    for tag in "abcd":
        log.write_text(tag * 150)
        assert launcher_module.rotate_log_with_retention(log, 3) is True

    # Cuatro rotaciones con keep=3: .1=d, .2=c, .3=b; 'a' (la .4) fue descartada.
    assert not log.exists()
    assert (tmp_path / "proc.log.1").read_text() == "d" * 150
    assert (tmp_path / "proc.log.2").read_text() == "c" * 150
    assert (tmp_path / "proc.log.3").read_text() == "b" * 150
    assert not (tmp_path / "proc.log.4").exists()


def test_rotate_keep_desde_config_con_clamp(monkeypatch):
    class FakeCfg:
        def __init__(self, value):
            self._value = value

        def get(self, key, default=None):
            return self._value

    # 0 no tiene sentido (borraría toda historia al rotar): se clamp a 1.
    for value, expected in ((5, 5), (1, 1), (0, 1), (99, 10), ("x", 3), (None, 3)):
        monkeypatch.setattr(launcher_module, "config", FakeCfg(value))
        assert launcher_module.log_rotate_keep() == expected


L8_RUN_LINES = (
    "l8 fake load: build = 11827",
    "l8 fake load: offloaded 3/3 layers to GPU device 0",
    "l8 tail line L8-TAIL-MARKER",
)


async def test_log_file_endpoints_read_disk_not_ring(
    client, sample_model_dir, make_probeable_binary, mock_llama_server, monkeypatch
):
    """L8: /logs/{id}/file y /logs/{id}/files leen el log COMPLETO desde
    disco (acotado por la rotación), no el ring en memoria: lo agregado al
    archivo aparece en /file y no en /logs."""
    monkeypatch.setattr(launcher_module, "HEALTH_CHECK_INTERVAL_S", 0.05)

    log_path = launcher_module.DATA_DIR / "logs" / "l8-test.log"
    log_path.unlink(missing_ok=True)
    try:
        binary = make_probeable_binary(
            # help mínimo PERO con los CRITICAL_FLAGS (--model/--host/--port/
            # --ctx-size): el resto de flags del comando serán descartados por
            # el filtro del probe, comportamiento esperado.
            [
                "--model PATH ruta del modelo GGUF",
                "--host HOST escuchar en HOST",
                "--port PORT escuchar en PORT",
                "--ctx-size N size of the prompt context",
            ],
            run_lines=L8_RUN_LINES,
        )
        await client.post(
            "/api/config",
            json={
                "model_dirs": [str(sample_model_dir)],
                "backends": {"llama_server": {"binary_path": binary, "default_port": 8080, "enabled": True}},
            },
        )
        await scan_and_wait(client)
        model_id = (await client.get("/api/models")).json()[0]["id"]

        launched = (
            await client.post(
                "/api/launcher/launch",
                json={
                    "model_id": model_id,
                    "backend": "llama_server",
                    "host": "127.0.0.1",
                    "port": 18080,
                    "log_file": "logs/l8-test.log",
                },
            )
        ).json()
        process_id = launched["process_id"]

        async def is_running():
            s = (await client.get(f"/api/launcher/status/{process_id}")).json()
            return s["state"] == "running"

        assert await wait_until(is_running, timeout=15.0)
        # Stop primero: _pump_output hace flush/close al terminar el proceso,
        # y recién ahí el log del buffer del pump llega completo al disco.
        await client.post(f"/api/launcher/stop/{process_id}")

        async def file_flushed():
            try:
                return "L8-TAIL-MARKER" in log_path.read_text(encoding="utf-8")
            except OSError:
                return False

        assert await wait_until(file_flushed, timeout=15.0)

        # El listado muestra solo lo que existe: el corriente, sin rotaciones.
        listed = (await client.get(f"/api/launcher/logs/{process_id}/files")).json()
        assert [f["rotation"] for f in listed["files"]] == [0]
        assert listed["files"][0]["name"] == "l8-test.log"
        assert listed["files"][0]["size_bytes"] == log_path.stat().st_size
        assert listed["files"][0]["size_bytes"] > 0

        # El archivo completo, idéntico a lo que hay en disco (se lee con
        # newline="": el pump escribe en modo texto de Windows y el disco
        # tiene \r\n; sin eso la lectura normalizaría y la comparación miente).
        # Path.open(newline="") en lugar de read_text(newline=""): el kwarg de
        # read_text existe solo desde 3.13 y la matriz CI testea 3.11/3.12.
        res = await client.get(f"/api/launcher/logs/{process_id}/file")
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("text/plain")
        # Sin download: sin Content-Disposition -> el navegador lo muestra inline.
        assert "content-disposition" not in res.headers
        with log_path.open("r", encoding="utf-8", newline="") as f:
            disk_text = f.read()
        assert res.text == disk_text
        assert "L8-TAIL-MARKER" in res.text

        # Prueba de que la fuente es el archivo y no el ring: una línea escrita
        # directo en disco aparece en /file y NO en /logs (el ring).
        with open(log_path, "a", encoding="utf-8") as fh:
            fh.write("L8-DISCO-ONLY\n")
        body = (await client.get(f"/api/launcher/logs/{process_id}/file")).text
        assert "L8-DISCO-ONLY" in body
        ring = (await client.get(f"/api/launcher/logs/{process_id}")).json()
        assert not any("L8-DISCO-ONLY" in line for line in ring["lines"])

        # download=1 fuerza la descarga con el nombre del archivo.
        att = await client.get(f"/api/launcher/logs/{process_id}/file?download=1")
        disp = att.headers.get("content-disposition", "")
        assert "attachment" in disp and "l8-test.log" in disp

        # Errores: rotación inexistente 404, fuera de rango 400, proceso
        # desconocido 404 (la validación de ruta sigue siendo resolve_log_path).
        assert (await client.get(f"/api/launcher/logs/{process_id}/file?rotation=1")).status_code == 404
        assert (await client.get(f"/api/launcher/logs/{process_id}/file?rotation=99")).status_code == 400
        assert (await client.get("/api/launcher/logs/no-existe/file")).status_code == 404
    finally:
        log_path.unlink(missing_ok=True)


def test_build_command_metrics_flag():
    cfg = launcher_module.LaunchConfig(model_id="m", backend="llama_server")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")
    assert cmd.count("--metrics") == 1

    # Defensivo: si algún día se reutiliza con otro backend, no se agrega.
    cfg_ollama = launcher_module.LaunchConfig(model_id="m", backend="ollama")
    cmd_ollama = launcher_module.build_llama_server_command(cfg_ollama, "/opt/x", "/models/model.gguf")
    assert "--metrics" not in cmd_ollama


def test_build_command_no_optional():
    cfg = launcher_module.LaunchConfig(model_id="m", backend="llama_server")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--spec-type" not in cmd
    assert "--spec-draft-model" not in cmd
    assert "--spec-draft-n-max" not in cmd
    assert "--spec-draft-n-min" not in cmd
    assert "--spec-draft-p-min" not in cmd
    assert "--mmproj" not in cmd
    assert "--lora" not in cmd
    assert "--lora-scale" not in cmd
    # load_mode=auto por default -> no se envía el flag (los viejos
    # --mlock/--no-mmap ya no existen en la build).
    assert "--load-mode" not in cmd
    assert "--api-key" not in cmd  # api_key="" por default


def test_build_command_with_mtp():
    cfg = launcher_module.LaunchConfig(model_id="m", mtp_draft_model="/models/draft.gguf", n_draft=8)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--spec-type" in cmd
    assert cmd[cmd.index("--spec-type") + 1] == "draft-mtp"
    assert "--spec-draft-model" in cmd
    assert cmd[cmd.index("--spec-draft-model") + 1] == "/models/draft.gguf"
    assert "--spec-draft-n-max" in cmd
    assert cmd[cmd.index("--spec-draft-n-max") + 1] == "8"
    # Pisos no configurados (None) -> no se emiten: la build usa sus defaults.
    assert "--spec-draft-n-min" not in cmd
    assert "--spec-draft-p-min" not in cmd


def test_build_command_with_mtp_spec_floors():
    """Pisos de la especulación (b11349): solo se emiten si el usuario los fija."""
    cfg = launcher_module.LaunchConfig(
        model_id="m", mtp_embedded=True,
        n_draft_min=2, p_draft_min=0.75,
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--spec-draft-n-min" in cmd and cmd[cmd.index("--spec-draft-n-min") + 1] == "2"
    assert "--spec-draft-p-min" in cmd and cmd[cmd.index("--spec-draft-p-min") + 1] == "0.75"


def test_build_command_with_mtp_embedded():
    """MTP embebido en el propio .gguf: activa spec pero sin archivo de draft."""
    cfg = launcher_module.LaunchConfig(model_id="m", mtp_embedded=True, n_draft=4)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--spec-type" in cmd and cmd[cmd.index("--spec-type") + 1] == "draft-mtp"
    assert "--spec-draft-model" not in cmd
    assert "--spec-draft-n-max" in cmd and cmd[cmd.index("--spec-draft-n-max") + 1] == "4"


def test_build_command_with_mtp_embedded_draft_cache():
    """Los cache types del draft son flags propios (--spec-draft-type-k/-v)."""
    cfg = launcher_module.LaunchConfig(
        model_id="m", mtp_embedded=True,
        cache_type_k_draft="q8_0", cache_type_v_draft="q8_0",
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--spec-draft-type-k" in cmd and cmd[cmd.index("--spec-draft-type-k") + 1] == "q8_0"
    assert "--spec-draft-type-v" in cmd and cmd[cmd.index("--spec-draft-type-v") + 1] == "q8_0"


def test_build_command_with_mmproj():
    cfg = launcher_module.LaunchConfig(model_id="m", mmproj_path="/models/mmproj.gguf")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/model.gguf")

    assert "--mmproj" in cmd
    assert cmd[cmd.index("--mmproj") + 1] == "/models/mmproj.gguf"


def test_build_command_advanced_params():
    """Los parámetros avanzados se incluyen correctamente en el comando."""
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        rope_freq_base=10000.0,
        rope_scaling_type="yarn",
        yarn_ext_factor=1.0,
        numa=True,
        no_kv_offload=True,
        cache_reuse=64,
        grp_attn_n=4,
        grp_attn_w=256,
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")

    assert "--rope-freq-base" in cmd
    assert "--rope-scaling" in cmd and cmd[cmd.index("--rope-scaling") + 1] == "yarn"
    assert "--yarn-ext-factor" in cmd
    assert "--numa" in cmd
    assert "--no-kv-offload" in cmd
    assert "--cache-reuse" in cmd and cmd[cmd.index("--cache-reuse") + 1] == "64"
    assert "--grp-attn-n" in cmd and cmd[cmd.index("--grp-attn-n") + 1] == "4"
    assert "--grp-attn-w" in cmd and cmd[cmd.index("--grp-attn-w") + 1] == "256"


def test_build_command_advanced_params_defaults():
    """Con valores default, los flags avanzados NO aparecen en el comando."""
    cfg = launcher_module.LaunchConfig(model_id="m")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")

    assert "--rope-freq-base" not in cmd
    assert "--rope-scaling" not in cmd
    assert "--yarn-ext-factor" not in cmd
    assert "--numa" not in cmd
    assert "--no-kv-offload" not in cmd
    assert "--cache-reuse" not in cmd
    assert "--defrag-thold" not in cmd
    assert "--grp-attn-n" not in cmd
    assert "--grp-attn-w" not in cmd


# --------------------------------------------------------------------------
# C3: validación de log_file contra path traversal
#
# cfg.log_file es donde _pump_output guarda la salida del proceso (llama-server
# ya no recibe --log-file), así que resolve_log_path() se llama en start()
# antes de lanzar. Válido => path resuelto dentro de BASE_DIR;
# vacío => fallback LOGS_DIR/<process_id>.log; traversal => 400.
# --------------------------------------------------------------------------


def test_resolve_log_path_relative_inside():
    # El prefijo "data/" del default histórico se reinterpreta contra el
    # DATA_DIR de la instancia, que es lo que se mueve con GLYVEX_DATA_DIR.
    p = launcher_module.resolve_log_path("data/logs/llama-server.log", "abc")
    assert p == (launcher_module.DATA_DIR / "logs" / "llama-server.log").resolve()


def test_resolve_log_path_relative_to_data_dir():
    """Sin el prefijo "data/", la ruta cuelga igual del DATA_DIR."""
    p = launcher_module.resolve_log_path("logs/otro.log", "abc")
    assert p == (launcher_module.DATA_DIR / "logs" / "otro.log").resolve()


def test_resolve_log_path_empty_falls_back():
    assert launcher_module.resolve_log_path("", "abc") == launcher_module.LOGS_DIR / "abc.log"


@pytest.mark.parametrize(
    "evil",
    [
        "../../outside.log",
        "data/../../outside.log",
        "/tmp/outside.log",  # absoluto fuera del proyecto (raíz en el disco actual)
    ],
)
def test_resolve_log_path_traversal_rejected(evil):
    with pytest.raises(launcher_module.HTTPException) as exc_info:
        launcher_module.resolve_log_path(evil, "abc")
    assert exc_info.value.status_code == 400
    assert "log_file" in exc_info.value.detail


async def test_launch_log_file_traversal_rejected(client, sample_model_dir):
    """POST /api/launcher/launch con log_file fuera de DATA_DIR -> 400, sin proceso."""
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/launch",
        json={
            "model_id": model_id,
            "backend": "llama_server",
            "host": "127.0.0.1",
            "port": 39998,
            "log_file": "../../outside.log",
        },
    )
    assert res.status_code == 400
    assert "log_file" in res.json()["detail"]
    # Ni un proceso quedó registrado ni se escribió nada fuera de DATA_DIR
    assert (await client.get("/api/launcher/status")).json() == []
    assert not (launcher_module.DATA_DIR.parent / "outside.log").exists()


# --------------------------------------------------------------------------
# Templates (ahora persistidos en SQLite — tabla hw_templates)
# --------------------------------------------------------------------------


async def test_templates_loaded(client):
    res = await client.get("/api/launcher/templates")
    assert res.status_code == 200
    data = res.json()
    assert len(data) == 7
    names = {t["name"] for t in data}
    assert "RTX 3090 — Máximo rendimiento" in names
    assert "CPU only — 64GB RAM" in names
    assert "RTX 3090 24GB — Híbrido 128K" in names
    assert "CPU only — multi-socket (NUMA)" in names


async def test_save_custom_template(client):
    payload = {"name": "Mi template", "builtin": False, "params": {"n_ctx": 4096}}
    res = await client.post("/api/launcher/templates", json=payload)
    assert res.status_code == 200

    listed = (await client.get("/api/launcher/templates")).json()
    assert any(t["name"] == "Mi template" for t in listed)
    assert len(listed) == 8  # 7 default + 1 custom


async def test_delete_custom_template(client):
    await client.post(
        "/api/launcher/templates",
        json={"name": "Temporal", "builtin": False, "params": {}},
    )

    res = await client.delete("/api/launcher/templates/Temporal")
    assert res.status_code == 200

    listed = (await client.get("/api/launcher/templates")).json()
    assert all(t["name"] != "Temporal" for t in listed)
    assert len(listed) == 7


async def test_templates_in_db(client):
    """Los templates se guardan y leen desde SQLite."""
    res = await client.post(
        "/api/launcher/templates",
        json={"name": "DB Test Template", "builtin": False, "params": {"n_ctx": 8192}},
    )
    assert res.status_code == 200

    # El listado sale de la DB, no de un dict en memoria ni del JSON
    listed = (await client.get("/api/launcher/templates")).json()
    assert any(t["name"] == "DB Test Template" for t in listed)

    from database import db_get_template

    stored = await db_get_template("DB Test Template")
    assert stored is not None
    assert stored["params"]["n_ctx"] == 8192
    assert stored["builtin"] is False


# F5: snapshot P1.5 en templates — params es dict libre, el payload del
# frontend viaja completo (toggles por grupo + auto_mode) y roundtrippa.
async def test_template_snapshot_toggle_state_roundtrip(client):
    snapshot = {
        "n_ctx": 8192,
        "auto_mode": False,
        "toggles": {"n_ctx": True, "n_batch": False, "n_ubatch": True, "fit": False},
    }
    res = await client.post(
        "/api/launcher/templates",
        json={"name": "P1.5 Snapshot", "builtin": False, "params": snapshot},
    )
    assert res.status_code == 200

    listed = (await client.get("/api/launcher/templates")).json()
    tpl = next(t for t in listed if t["name"] == "P1.5 Snapshot")
    assert tpl["params"]["auto_mode"] is False
    assert tpl["params"]["toggles"] == {
        "n_ctx": True, "n_batch": False, "n_ubatch": True, "fit": False,
    }


async def test_cannot_delete_builtin_template(client):
    """Los templates builtin no se pueden eliminar."""
    from database import db_upsert_template

    await db_upsert_template("Builtin Test", builtin=True, params={"n_ctx": 4096})

    res = await client.delete("/api/launcher/templates/Builtin Test")
    assert res.status_code == 403

    listed = (await client.get("/api/launcher/templates")).json()
    assert any(t["name"] == "Builtin Test" for t in listed)


async def test_cannot_overwrite_builtin_template(client):
    """Guardar con el nombre de un builtin queda bloqueado: la UI prellena
    ese nombre al elegir el template, y sin la guarda se lo pisaría."""
    res = await client.post(
        "/api/launcher/templates",
        json={"name": "CPU only — 64GB RAM", "builtin": False, "params": {"n_ctx": 4096}},
    )
    assert res.status_code == 409

    listed = (await client.get("/api/launcher/templates")).json()
    tpl = next(t for t in listed if t["name"] == "CPU only — 64GB RAM")
    assert tpl["builtin"] is True


async def test_delete_custom_template_from_db(client):
    """Borrar un template custom lo elimina de la DB."""
    from database import db_get_template

    await client.post(
        "/api/launcher/templates",
        json={"name": "Para Borrar", "builtin": False, "params": {}},
    )
    res = await client.delete("/api/launcher/templates/Para Borrar")
    assert res.status_code == 200

    listed = (await client.get("/api/launcher/templates")).json()
    assert all(t["name"] != "Para Borrar" for t in listed)
    assert await db_get_template("Para Borrar") is None


async def test_delete_unknown_template_404(client):
    res = await client.delete("/api/launcher/templates/No Existe")
    assert res.status_code == 404


async def test_builtin_templates_listed_first(client):
    """El orden del listado es: builtin primero, después alfabético."""
    await client.post(
        "/api/launcher/templates",
        json={"name": "AAA custom", "builtin": False, "params": {}},
    )
    listed = (await client.get("/api/launcher/templates")).json()
    assert listed[-1]["name"] == "AAA custom"
    assert all(t["builtin"] for t in listed[:-1])


# --------------------------------------------------------------------------
# Ciclo de vida de procesos
#
# Para launch/stop usamos backend="lm_studio": no dispara un subprocess real
# (según el diseño de M2, LM Studio solo hace un health check contra
# host/puerto), así que apuntándolo a mock_llama_server podemos probar
# launch/status/stop de punta a punta sin necesitar un binario real.
#
# Para status starting->running y logs sí necesitamos un subprocess real
# (fake_llama_binary), porque esos dos casos son específicos del flujo
# llama_server/ollama (estado inicial "starting" + captura de stdout).
# --------------------------------------------------------------------------


async def test_launch_returns_process_id(client, sample_model_dir, mock_llama_server):
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": model_id, "backend": "lm_studio", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert "process_id" in data and data["process_id"]
    assert data["state"] == "running"  # mock_llama_server responde 200 en /health


# Réplica del payload que arma el frontend (DEFAULT_LAUNCH_CONFIG de
# Launcher.jsx + la normalización "" -> null en handleLaunch). Si el backend
# y el frontend divergen en tipos (p. ej. CacheType | None vs ""), esto explota
# con 422 en vez de a media de usar la app.
FRONTEND_LAUNCH_PAYLOAD = {
    "backend": "llama_server",
    "n_ctx": 65536,
    "n_batch": 2048,
    "n_ubatch": 512,
    "n_gpu_layers": -1,
    "n_cpu_moe": 0,
    "moe_cache_mib": 0,
    "gpu_mode": "gpu_only",
    "cache_type_k": "q8_0",
    "cache_type_v": "q8_0",
    "flash_attn": True,
    "load_mode": "auto",
    "spec_type": "none",
    "draft_model": None,
    "mtp_embedded": False,
    "n_draft": 5,
    "n_draft_min": None,
    "p_draft_min": None,
    "cache_type_k_draft": "q8_0",
    "cache_type_v_draft": "q8_0",
    "ngram_size_n": None,
    "ngram_size_m": None,
    "ngram_min_hits": None,
    "ngram_n_min": None,
    "ngram_n_max": None,
    "ngram_n_match": None,
    "mmproj_path": None,
    "lora_path": None,
    "lora_scale": 1.0,
    "thinking_enabled": False,
    "budget_tokens": 8192,
    "sampling_preset": "instruct",
    "temperature": 0.7,
    "top_p": 0.80,
    "top_k": 20,
    "min_p": 0.0,
    "presence_penalty": 0.3,
    "repeat_penalty": 1.1,
    "rope_freq_base": 0,
    "rope_scaling_type": "none",
    "yarn_ext_factor": -1,
    "numa": False,
    "no_kv_offload": False,
    "cache_reuse": 0,
    "grp_attn_n": 1,
    "grp_attn_w": 512,
    "jinja": True,
    "reasoning_effort": "none",
    "ctx_checkpoints": 8,
    "checkpoint_min_step": 16384,
    "cache_ram_mib": 8192,
    "fit_target_mib": 0,
    "fit": True,
    "auto_mode": False,
    "no_reasoning_preserve": False,
    "kv_unified": False,
    "kv_unified_per_slot": 0,
    "sleep_idle_seconds": 0,
    "warmup": True,
    "lazy_mode": "auto",
    "reasoning_budget": -1,
    "chat_template_text": None,
    "host": "127.0.0.1",
    "port": 18080,
    "n_threads": -1,
    "n_parallel": 1,
    "api_key": "",
    "log_file": "data/logs/llama-server.log",
}


async def test_launch_accepts_frontend_payload(client, sample_model_dir, mock_llama_server):
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/launch",
        json={**FRONTEND_LAUNCH_PAYLOAD, "model_id": model_id, "backend": "lm_studio"},
    )
    assert res.status_code == 200, f"422: el payload del frontend ya no valida ({res.json()})"
    data = res.json()
    assert data["state"] == "running"

    await client.post(f"/api/launcher/stop/{data['process_id']}")


# --------------------------------------------------------------------------
# G3 rodaja (c) variante B: aviso de deprecación de los backends gestionados
# ollama/lm_studio. El camino sigue funcionando este ciclo pero TODO lanzamiento
# con ellos trae ProcessInfo.deprecation; la vía external (la que sobrevive al
# descarte en 0.22.0) y llama_server NUNCA deben traerlo.
# --------------------------------------------------------------------------


async def test_deprecated_notice_on_lm_studio_launch(client, sample_model_dir, mock_llama_server):
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": model_id, "backend": "lm_studio", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    dep = data["deprecation"]
    assert dep is not None and "deprecado" in dep
    # El aviso debe guiar: dice qué motor sigue siendo compatible y por qué vía.
    assert "Ollama" in dep or "LM Studio" in dep
    assert "external" in dep

    # El aviso queda en el estado del proceso (no solo en la respuesta del launch).
    status = (await client.get(f"/api/launcher/status/{data['process_id']}")).json()
    assert status["deprecation"] == dep

    await client.post(f"/api/launcher/stop/{data['process_id']}")


async def test_deprecated_notice_on_ollama_launch(client, sample_model_dir, probeable_binary):
    # ollama sí dispara subprocess: se usa el binario fake como binario ollama
    # (build_ollama_command arma <binary> run <modelo>). El aviso sale ya en el
    # lanzamiento, en estado "starting".
    await client.post(
        "/api/config",
        json={
            "model_dirs": [str(sample_model_dir)],
            "backends": {
                "ollama": {"binary_path": str(probeable_binary), "default_port": 11434, "enabled": True},
            },
        },
    )
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": model_id, "backend": "ollama", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["deprecation"] is not None and "Ollama" in data["deprecation"]

    await client.post(f"/api/launcher/stop/{data['process_id']}")


async def test_surviving_paths_have_no_deprecation(client, mock_llama_server):
    # external (la vía que reemplaza a los gestionados en 0.22.0) no puede traer
    # aviso: si algún día lo trae, el guard de red/adoptar quedó manchado.
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "", "backend": "external", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "running"
    assert data["deprecation"] is None

    await client.post(f"/api/launcher/stop/{data['process_id']}")


# --------------------------------------------------------------------------
# G3 rodaja 1: backend "external" (adoptar un servidor OpenAI-compatible)
#
# Mismo patrón que lm_studio: sin subprocess, apuntando a mock_llama_server.
# La diferencia de fondo: el modelo NO está en el inventario — se resuelve
# desde /v1/models del servidor remoto, con Bearer opcional (nodo Strata).
# --------------------------------------------------------------------------


async def test_external_launch_adopts_mock_server(client, mock_llama_server):
    # Sin sample_model_dir a propósito: un servidor externo no usa el inventario.
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "", "backend": "external", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "running"
    assert data["backend"] == "external"
    # No administramos el proceso: sin pid y sin comando propio.
    assert data["pid"] is None and data["command"] is None
    # El modelo se resolvió desde /v1/models del servidor, no del inventario.
    assert data["model_id"] == "test-model"
    assert data["model_name"] == "test-model"

    status = (await client.get("/api/launcher/status")).json()
    assert any(p["process_id"] == data["process_id"] and p["state"] == "running" for p in status)

    stopped = (await client.post(f"/api/launcher/stop/{data['process_id']}")).json()
    assert stopped["state"] == "stopped"
    assert stopped["pid"] is None


async def test_external_launch_con_api_key(client, mock_llama_server):
    # El mock soporta /v1/models protegido: mismo flujo que un nodo Strata con key.
    set_models_auth("sekret-key")
    try:
        res = await client.post(
            "/api/launcher/launch",
            json={
                "model_id": "test-model",
                "backend": "external",
                "host": "127.0.0.1",
                "port": 18080,
                "api_key": "sekret-key",
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["state"] == "running"
        assert data["model_id"] == "test-model"
        await client.post(f"/api/launcher/stop/{data['process_id']}")
    finally:
        set_models_auth(None)


async def test_external_launch_api_key_invalida(client, mock_llama_server):
    # 401/403 en /v1/models -> estado error con mensaje accionable (no un launch
    # que "parece" funcionar y muere recién al chatear).
    set_models_auth("sekret-key")
    try:
        res = await client.post(
            "/api/launcher/launch",
            json={
                "model_id": "test-model",
                "backend": "external",
                "host": "127.0.0.1",
                "port": 18080,
                "api_key": "equivocada",
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["state"] == "error"
        assert "API key" in data["error_message"]
    finally:
        set_models_auth(None)


async def test_external_launch_server_abajo(client):
    # Puerto cerrado en loopback: connection refused inmediato, sin red real.
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "", "backend": "external", "host": "127.0.0.1", "port": 1},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "error"
    assert data["error_message"]


async def test_external_modelo_no_listado_adopta_con_aviso(client, mock_llama_server):
    # Honestitud: si el servidor no lista el modelo pedido, se adopta igual pero
    # la UI recibe el warning (algunos servidores no exponen todos sus modelos).
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "otro-modelo", "backend": "external", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "running"
    assert data["warning"] and "no listó" in data["warning"]


async def test_preview_command_externo_vacio(client):
    # Un servidor externo no tiene comando local que previsualizar; el preview
    # responde vacío en vez de 404 por el modelo (no está en el inventario).
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": "cualquiera", "backend": "external", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    assert res.json()["command"] == []


async def test_stop_process(client, sample_model_dir, mock_llama_server):
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    launched = (
        await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "lm_studio", "host": "127.0.0.1", "port": 18080},
        )
    ).json()

    res = await client.post(f"/api/launcher/stop/{launched['process_id']}")
    assert res.status_code == 200
    assert res.json()["state"] == "stopped"


async def test_stop_llama_server_calls_exit(client, sample_model_dir, mock_llama_server, fake_llama_binary, monkeypatch):
    # E6: stop() pide primero el shutdown ordenado (POST /exit, que hace el
    # unload) antes del terminate(), que en Windows es un kill inmediato.
    monkeypatch.setattr(launcher_module, "STOP_GRACE_PERIOD_S", 0.3)
    reset_exit_calls()
    await client.post(
        "/api/config",
        json={
            "model_dirs": [str(sample_model_dir)],
            "backends": {"llama_server": {"binary_path": fake_llama_binary, "default_port": 8080, "enabled": True}},
        },
    )
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    launched = (
        await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 18080},
        )
    ).json()

    res = await client.post(f"/api/launcher/stop/{launched['process_id']}")
    assert res.status_code == 200
    # stop() regresa antes de que _watch_exit marque "stopped" (transición
    # asíncrona); se espera por polling, igual que el frontend.
    async def is_stopped():
        status = (await client.get(f"/api/launcher/status/{launched['process_id']}")).json()
        return status["state"] == "stopped"

    assert await wait_until(is_stopped, timeout=5.0)
    assert len(EXIT_CALLS) == 1
    assert ":18080" in EXIT_CALLS[0]


async def test_status_starting_to_running(client, sample_model_dir, mock_llama_server, fake_llama_binary):
    await client.post(
        "/api/config",
        json={
            "model_dirs": [str(sample_model_dir)],
            "backends": {"llama_server": {"binary_path": fake_llama_binary, "default_port": 8080, "enabled": True}},
        },
    )
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    # host/port apuntan al mock (que sí responde /health); el subprocess real
    # (fake_llama_binary) es independiente de ese puerto, solo aporta el PID
    # y el estado "starting" inicial que el health check después promueve.
    launched = (
        await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 18080},
        )
    ).json()
    process_id = launched["process_id"]

    async def is_running():
        status = (await client.get(f"/api/launcher/status/{process_id}")).json()
        return status["state"] == "running"

    assert await wait_until(is_running, timeout=5.0)

    await client.post(f"/api/launcher/stop/{process_id}")


async def test_health_slow_load_degrades_to_extended_polling(
    client, sample_model_dir, probeable_binary, monkeypatch
):
    # F-e12 (SEC-1.e): al agotar el timeout inicial sin ver 200, NO marcar
    # "error" definitivo (un 70B en CPU tarda >30s en servir): degradar a un
    # intervalo extendido hasta el tope extendido, y solo entonces "error".
    monkeypatch.setattr(launcher_module, "HEALTH_CHECK_INTERVAL_S", 0.02)
    monkeypatch.setattr(launcher_module, "HEALTH_CHECK_TIMEOUT_TOTAL_S", 0.1)
    monkeypatch.setattr(launcher_module, "HEALTH_CHECK_INTERVAL_EXTENDED_S", 0.05)
    monkeypatch.setattr(launcher_module, "HEALTH_CHECK_TIMEOUT_EXTENDED_S", 0.6)

    # Timing determinista: en esta máquina un connect a puerto cerrado tarda
    # los 2s de ConnectTimeout de httpx, lo que estiraría el test sin
    # aportar nada al fix que se prueba (la degradación de intervalos).
    async def fast_fail_health(host: str, port: int) -> bool:
        return False

    monkeypatch.setattr(launcher_module.manager, "health_check", fast_fail_health)

    # probeable_binary responde --help/--version: sin el probe, launch se
    # colgaría 15s (timeout del probe) en un fake_llama_binary que busy-loops.
    await client.post(
        "/api/config",
        json={
            "model_dirs": [str(sample_model_dir)],
            "backends": {"llama_server": {"binary_path": probeable_binary, "default_port": 8080, "enabled": True}},
        },
    )
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    # Puerto sin nada escuchando: el health nunca llega a 200.
    launched = (
        await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 39998},
        )
    ).json()
    process_id = launched["process_id"]

    # A mitad de la ventana degradada el código viejo ya devolvía "error";
    # debe mantener "starting".
    await asyncio.sleep(0.3)
    status = (await client.get(f"/api/launcher/status/{process_id}")).json()
    assert status["state"] == "starting"

    async def is_error():
        s = (await client.get(f"/api/launcher/status/{process_id}")).json()
        return s["state"] == "error"

    assert await wait_until(is_error, timeout=5.0)

    logs = (await client.get(f"/api/launcher/logs/{process_id}")).json()
    assert any("carga lenta" in line for line in logs["lines"])

    await client.post(f"/api/launcher/stop/{process_id}")


async def test_logs_not_empty(client, sample_model_dir, fake_llama_binary):
    await client.post(
        "/api/config",
        json={
            "model_dirs": [str(sample_model_dir)],
            "backends": {"llama_server": {"binary_path": fake_llama_binary, "default_port": 8080, "enabled": True}},
        },
    )
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]

    launched = (
        await client.post(
            "/api/launcher/launch",
            # Puerto arbitrario sin nada escuchando: no nos importa el health
            # check acá, solo que el subprocess escriba stdout.
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 39999},
        )
    ).json()
    process_id = launched["process_id"]
    assert launched["warning"] is None  # puerto libre: sin aviso de pre-vuelo

    async def has_logs():
        logs = (await client.get(f"/api/launcher/logs/{process_id}")).json()
        return len(logs["lines"]) > 0

    assert await wait_until(has_logs, timeout=3.0)

    await client.post(f"/api/launcher/stop/{process_id}")


# --------------------------------------------------------------------------
# Pre-vuelo: aviso cuando el puerto ya está ocupado por algo que esta
# instancia no lanzó (trampa del huérfano: otra instancia o --reload)
# --------------------------------------------------------------------------


async def test_launch_warns_when_port_held_by_foreign_llama_server(
    client, sample_model_dir, fake_llama_binary
):
    """Server que responde /props (llama.cpp) en el puerto de destino: el
    launch no se bloquea, pero el proceso nace con el aviso específico."""
    import uvicorn
    from starlette.applications import Starlette
    from starlette.responses import JSONResponse
    from starlette.routing import Route

    async def _props(request):
        return JSONResponse({"total_slots": 1})

    app = Starlette(routes=[Route("/props", _props)])
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=39998, log_level="critical")
    )
    task = asyncio.create_task(server.serve())
    for _ in range(200):
        if server.started:
            break
        await asyncio.sleep(0.01)
    try:
        await client.post(
            "/api/config",
            json={
                "model_dirs": [str(sample_model_dir)],
                "backends": {"llama_server": {"binary_path": fake_llama_binary, "default_port": 8080, "enabled": True}},
            },
        )
        await scan_and_wait(client)
        model_id = (await client.get("/api/models")).json()[0]["id"]

        res = await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 39998},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["warning"]
        assert "llama-server" in data["warning"]
        assert "39998" in data["warning"]

        await client.post(f"/api/launcher/stop/{data['process_id']}")
    finally:
        server.should_exit = True
        await task


async def test_launch_warns_when_port_held_by_unknown_listener(
    client, sample_model_dir, fake_llama_binary
):
    """Puerto ocupado por algo que no habla llama.cpp ni Ollama (solo TCP):
    aviso genérico, sin falsos positivos de 'llama-server'."""
    async def _accept(reader, writer):
        writer.close()
        await writer.wait_closed()

    server = await asyncio.start_server(_accept, host="127.0.0.1", port=39997)
    try:
        await client.post(
            "/api/config",
            json={
                "model_dirs": [str(sample_model_dir)],
                "backends": {"llama_server": {"binary_path": fake_llama_binary, "default_port": 8080, "enabled": True}},
            },
        )
        await scan_and_wait(client)
        model_id = (await client.get("/api/models")).json()[0]["id"]

        res = await client.post(
            "/api/launcher/launch",
            json={"model_id": model_id, "backend": "llama_server", "host": "127.0.0.1", "port": 39997},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["warning"]
        assert "llama-server" not in data["warning"]

        await client.post(f"/api/launcher/stop/{data['process_id']}")
    finally:
        server.close()
        await server.wait_closed()


# --------------------------------------------------------------------------
# Build 11003: filter_command / mask_command (funciones puras)
#
# El probe de capacidades (abajo) detecta qué long-flags soporta el binario
# configurado; filter_command descarta los que no conoce (con su valor) para
# que una build vieja no muera con "unknown argument", y mask_command
# enmascara la api-key antes de exponer el argv por la API o el log.
# --------------------------------------------------------------------------


def test_filter_command_drops_unknown_flag_with_value():
    cmd = [
        "bin", "--model", "m.gguf",
        "--ctx-checkpoints", "8",
        "--flash-attn", "on", "--metrics",
    ]
    supported = {"--model", "--flash-attn", "--metrics"}
    out, dropped = launcher_module.filter_command(cmd, supported)
    assert out == ["bin", "--model", "m.gguf", "--flash-attn", "on", "--metrics"]
    assert dropped == ["--ctx-checkpoints"]


def test_filter_command_boolean_flag_dropped_alone():
    # Un flag de BOOLEAN_FLAGS, al descartarse, NO puede comerse el token
    # siguiente aunque no empiece con "--". --no-reasoning-preserve es un
    # booleano real de la build; lo seguimos de un valor posicional (4096)
    # para que sea el check de BOOLEAN_FLAGS lo que lo salve, no el hecho de
    # que el siguiente token sea otro flag.
    cmd = ["bin", "--no-reasoning-preserve", "4096", "--ctx-size", "8192"]
    out, dropped = launcher_module.filter_command(cmd, {"--ctx-size"})
    assert out == ["bin", "4096", "--ctx-size", "8192"]
    assert dropped == ["--no-reasoning-preserve"]


def test_filter_command_trailing_unknown_flag():
    # Flag desconocido al final, sin token siguiente: sin IndexError.
    out, dropped = launcher_module.filter_command(["bin", "--fit-target"], {"--model"})
    assert out == ["bin"]
    assert dropped == ["--fit-target"]


def test_filter_command_dropped_flag_consumes_negative_value():
    # El valor "-1" no empieza con "--": se toma como valor del flag
    # descartado y no queda huérfano en el comando.
    cmd = ["bin", "--defrag-thold", "-1", "--metrics"]
    out, dropped = launcher_module.filter_command(cmd, {"--metrics"})
    assert out == ["bin", "--metrics"]
    assert dropped == ["--defrag-thold"]


def test_filter_command_empty_supported_noop():
    # Sin probe (supported vacío) no se toca nada: el error, si lo hay, lo
    # da el propio llama-server en su log.
    cmd = ["bin", "--ctx-checkpoints", "8", "--model", "m.gguf"]
    out, dropped = launcher_module.filter_command(cmd, set())
    assert out == cmd
    assert dropped == []


def test_filter_command_binary_never_filtered():
    out, _ = launcher_module.filter_command(["/opt/llama-server", "--ctx-checkpoints", "8"], set())
    assert out[0] == "/opt/llama-server"


def test_mask_command_masks_api_key():
    cmd = ["bin", "--api-key", "sekret123", "--model", "m.gguf"]
    out = launcher_module.mask_command(cmd)
    assert out == ["bin", "--api-key", "********", "--model", "m.gguf"]
    # La lista original no se modifica: el comando real sigue intacto.
    assert cmd == ["bin", "--api-key", "sekret123", "--model", "m.gguf"]


def test_mask_command_without_secret_noop():
    cmd = ["bin", "--model", "m.gguf", "--metrics"]
    assert launcher_module.mask_command(cmd) == cmd


# --------------------------------------------------------------------------
# Build 11003: probe_binary (capacidades del binario)
#
# probe_binary corre `--help` y `--version` una vez por build (cache por
# mtime+size del archivo) y devuelve los long-flags soportados. Si el probe
# falla, probed=False y NADIE filtra nada.
# --------------------------------------------------------------------------


def test_parse_flag_help_llama_gen_docs_format():
    help_text = (
        "general options:\n"
        "  -h, --help                            show this help message and exit\n"
        "  -m, --model PATH                      model path (default: none)\n"
        "      --host 127.0.0.1                  IP address to listen (default: 127.0.0.1)\n"
        "      --no-reasoning-preserve\n"
        "context & memory:\n"
        "      --ctx-size 4096                   size of the context window (default: 4096)\n"
        "      --fit on                          auto-fit context and KV cache to VRAM\n"
    )
    m = launcher_module._parse_flag_help(help_text)
    # Los aliases apuntan a la misma ayuda; los paréntesis quedan en el texto.
    assert m["--help"] == "show this help message and exit"
    assert m["--model"] == "model path (default: none)"
    assert m["--host"] == "IP address to listen (default: 127.0.0.1)"
    assert m["--ctx-size"] == "size of the context window (default: 4096)"
    assert m["--fit"] == "auto-fit context and KV cache to VRAM"
    # Opción sin descripción -> "" (el flag SÍ está soportado).
    assert m["--no-reasoning-preserve"] == ""
    # Los headers de sección no crean claves.
    assert "general" not in m and "context" not in m


def test_parse_flag_help_alias_corto_con_salto_ancho():
    # llama-gen-docs REAL deja el salto de columnas ENTRE el alias corto y el
    # long flag (`-lzm,  --lazy-mode MODE  desc`). Un split ingenuo corta ahí
    # y pierde el long flag: en el --help real de b13001 se perdían 65 de 344,
    # incluidos --ctx-size, --spec-type y --lazy-mode (flagHelp vacío en la UI).
    help_text = (
        "model loading:\n"
        "  -lzm,  --lazy-mode MODE                 on-demand reading of certain\n"
        "  tensors, for example per-layer embeddings\n"
        "  -ot,   --override-tensor <tensor name pattern>=<buffer type>,...\n"
        "  -c,    --ctx-size N                      set the size of the prompt context\n"
        "  --spec-type TYPE                         speculative decoding draft type\n"
    )
    m = launcher_module._parse_flag_help(help_text)
    assert m["--lazy-mode"] == "on-demand reading of certain"
    # Spec con metavariable y sin descripción: la clave existe con "" (el flag
    # está soportado, simplemente el --help no trae texto).
    assert m["--override-tensor"] == ""
    assert m["--ctx-size"] == "set the size of the prompt context"
    assert m["--spec-type"] == "speculative decoding draft type"


async def test_probe_binary_parses_help_and_version(probeable_binary):
    info = await launcher_module.probe_binary(probeable_binary)
    assert info.probed is True
    assert info.path == probeable_binary
    assert info.build == "b11827"
    assert "b11827" in info.version_line
    # Los flags salen ordenados y sin repetidos.
    assert info.flags == sorted(set(info.flags))
    assert "--model" in info.flags
    assert "--ctx-size" in info.flags
    # Los flags nuevos de memoria NO están en el --help de esta "build".
    assert "--ctx-checkpoints" not in info.flags
    assert "--cache-ram" not in info.flags
    # P1.5: flag_help trae la ayuda oficial de cada flag ("", si no la trae).
    assert info.flag_help["--model"] == "ruta del modelo GGUF"
    assert info.flag_help["--ctx-size"] == "tamano de la ventana de contexto"
    assert info.flag_help["--fit"] == "auto-fit contexto y KV cache en VRAM"
    assert info.flag_help["--jinja"] == ""
    assert set(info.flag_help) == set(info.flags)


async def test_probe_binary_uses_cache(probeable_binary):
    info1 = await launcher_module.probe_binary(probeable_binary)
    info2 = await launcher_module.probe_binary(probeable_binary)
    assert info1 is info2
    assert len(launcher_module._BINARY_CACHE) == 1


async def test_probe_binary_reprobes_when_binary_changes(probeable_binary):
    """El auto-update reemplaza el binario EN LA MISMA RUTA: cambia size/mtime
    y la cache debe invalidarse, sino filtraría contra la build vieja."""
    first = await launcher_module.probe_binary(probeable_binary)
    assert first.probed
    with open(probeable_binary, "ab") as f:
        f.write(b"\n")  # simula reemplazo del archivo
    second = await launcher_module.probe_binary(probeable_binary)
    assert second.probed
    assert len(launcher_module._BINARY_CACHE) == 2


async def test_probe_binary_missing_binary_fails_gracefully(tmp_path):
    info = await launcher_module.probe_binary(str(tmp_path / "no-existe.exe"))
    assert info.probed is False
    assert info.flags == []
    # Set vacío = "sin probe": el filtrado no toca nada.
    assert await launcher_module.probe_supported_flags(str(tmp_path / "no-existe.exe")) == set()


async def test_probe_binary_version_not_on_first_line(make_probeable_binary):
    """Las builds >= b11146 imprimen primero un log de inicialización
    (sin número de build); el número está en la segunda línea de --version."""
    binary = make_probeable_binary(
        ["--model PATH  ruta del modelo GGUF"],
        (
            "0.00.001.456 I srv  llama_server: initializing ...",
            "llama-server version: 0.5.0-dev build 11146 commit 7fe450e19",
            "built with Clang 20.1.8 for Windows x86_64",
        ),
    )
    info = await launcher_module.probe_binary(binary)
    assert info.probed is True
    assert info.build == "b11146"
    assert "11146" in info.version_line


async def test_probe_binary_no_build_number(make_probeable_binary):
    binary = make_probeable_binary(
        ["--model PATH  ruta del modelo GGUF"],
        ("llama-server: version desconocida",),
    )
    info = await launcher_module.probe_binary(binary)
    assert info.probed is True
    assert info.build is None
    assert info.version_line == "llama-server: version desconocida"


async def test_run_capture_kills_hanging_binary(fake_llama_binary, tmp_path):
    """Un binario que nunca cierra stdout (busy-loop) no puede dejar un proceso
    huérfano al expirar el timeout del capture. Sin el kill, cada probe contra
    un binario colgado deja un cmd.exe consumiendo un core entero (fue la causa
    de los zombies entre corridas de tests y de las mediciones de CPU
    contaminadas)."""
    import psutil  # noqa: PLC0415 — solo este test necesita escanear procesos

    out = await launcher_module._run_capture(fake_llama_binary, "--help", timeout=2.0)
    assert out is None

    # El kill + wait del capture ya confirmó el cierre; el margen es solo para
    # que la tabla de procesos del SO refleje la salida antes del escaneo.
    await asyncio.sleep(0.5)
    # Se busca por el nombre del directorio tmp del test (único por test): los
    # hijos de este test lo llevan en su cmdline y ningún proceso ajeno puede
    # coincidir. (No la ruta completa: cmd.exe la reporta con rutas cortas 8.3.)
    needle = tmp_path.name.lower()
    leftovers = [
        p.info["pid"]
        for p in psutil.process_iter(["pid", "cmdline"])
        if any(needle in arg.lower() for arg in p.info["cmdline"] or [])
    ]
    assert leftovers == []


# --------------------------------------------------------------------------
# Build 11003: validaciones de LaunchConfig (FA_QUANTS + rangos nuevos)
# --------------------------------------------------------------------------


@pytest.mark.parametrize("k,v", [("q4_0", "q8_0"), ("f16", "q4_0"), ("q8_0", "f16")])
def test_fa_kv_whitelist_rejects_asymmetric(k, v):
    with pytest.raises(ValidationError) as exc_info:
        launcher_module.LaunchConfig(model_id="m", flash_attn=True, cache_type_k=k, cache_type_v=v)
    assert "simétrico" in str(exc_info.value)


@pytest.mark.parametrize("k,v", sorted(launcher_module.FA_KV_WHITELIST))
def test_fa_kv_whitelist_allows_symmetric(k, v):
    cfg = launcher_module.LaunchConfig(model_id="m", flash_attn=True, cache_type_k=k, cache_type_v=v)
    assert (cfg.cache_type_k, cfg.cache_type_v) == (k, v)


def test_fa_kv_whitelist_draft_mixed_rejected():
    # None = f16 (default de llama-server): el par q8_0/f16 queda afuera del
    # whitelist, igual que los del modelo principal.
    with pytest.raises(ValidationError):
        launcher_module.LaunchConfig(
            model_id="m", mtp_embedded=True,
            cache_type_k_draft="q8_0", cache_type_v_draft=None,
        )


def test_fa_kv_whitelist_draft_defaults_ok():
    cfg = launcher_module.LaunchConfig(model_id="m", mtp_embedded=True)
    assert (cfg.cache_type_k_draft, cfg.cache_type_v_draft) == ("q8_0", "q8_0")


def test_fa_kv_whitelist_off_allows_asymmetric():
    cfg = launcher_module.LaunchConfig(
        model_id="m", flash_attn=False, cache_type_k="q4_0", cache_type_v="q8_0",
    )
    assert (cfg.cache_type_k, cfg.cache_type_v) == ("q4_0", "q8_0")


def test_legacy_cache_types_migrated_in_silence():
    # Templates/configs guardados con tipos fuera del schema no rompen el
    # lanzamiento: se migran con warning en vez de 422.
        # Ambos lados k/v llevan el tipo legacy: si uno quedara en el
        # default (q8_0) y el otro migrara a q4_0, el par quedaría
        # asimétrico y el validador de FA lo rechazaria.
        cfg = launcher_module.LaunchConfig(
            model_id="m", cache_type_k="q4_1", cache_type_v="q4_1",
            cache_type_v_draft="q5_0",
        )
        assert cfg.cache_type_k == "q4_0"
        assert cfg.cache_type_v == "q4_0"
        assert cfg.cache_type_v_draft == "q8_0"


@pytest.mark.parametrize(
    "field,bad",
    [
        ("ctx_checkpoints", -1),
        ("checkpoint_min_step", 256),
        ("cache_ram_mib", -1),
        ("fit_target_mib", -1),
        ("budget_tokens", -2),
    ],
)
def test_new_memory_field_ranges_rejected(field, bad):
    with pytest.raises(ValidationError):
        launcher_module.LaunchConfig(model_id="m", **{field: bad})


def test_new_memory_field_defaults_valid():
    cfg = launcher_module.LaunchConfig(model_id="m")
    assert cfg.ctx_checkpoints == 8
    assert cfg.checkpoint_min_step == 16384
    assert cfg.cache_ram_mib == 8192
    assert cfg.fit_target_mib == 0
    assert cfg.kv_unified is False
    assert cfg.no_reasoning_preserve is False
    assert cfg.n_batch == 2048


# --------------------------------------------------------------------------
# Build 11003: build_llama_server_command con los flags nuevos
# --------------------------------------------------------------------------


def test_build_command_memory_flags_explicit():
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        ctx_checkpoints=4,
        checkpoint_min_step=8192,
        cache_ram_mib=4096,
        fit_target_mib=2048,
        kv_unified=True,
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd[cmd.index("--ctx-checkpoints") + 1] == "4"
    assert cmd[cmd.index("--checkpoint-min-step") + 1] == "8192"
    assert cmd[cmd.index("--cache-ram") + 1] == "4096"
    assert cmd[cmd.index("--fit-target") + 1] == "2048"
    assert "--kv-unified" in cmd


def test_build_command_memory_flags_defaults():
    cfg = launcher_module.LaunchConfig(model_id="m")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    # Van siempre: son los grandes consumidores de VRAM/RAM que la UI acota.
    assert cmd[cmd.index("--ctx-checkpoints") + 1] == "8"
    assert cmd[cmd.index("--checkpoint-min-step") + 1] == "16384"
    assert cmd[cmd.index("--cache-ram") + 1] == "8192"
    # Off por default.
    assert "--fit-target" not in cmd
    assert "--kv-unified" not in cmd


def test_build_command_threads_and_numa_mode():
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    # n_threads=-1 (auto) no se pasa explícitamente.
    assert "--threads" not in cmd
    assert "--numa" not in cmd

    cfg = launcher_module.LaunchConfig(model_id="m", n_threads=4, numa=True)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd[cmd.index("--threads") + 1] == "4"
    # La build 11003 exige el modo de --numa.
    assert cmd[cmd.index("--numa") + 1] == "distribute"


def test_build_command_vram_multi_modelo_explicit():
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        warmup=False,
        sleep_idle_seconds=300,
        kv_unified_per_slot=65536,
        lazy_mode="on",
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert "--no-warmup" in cmd
    assert cmd[cmd.index("--sleep-idle-seconds") + 1] == "300"
    assert cmd[cmd.index("--kv-unified-per-slot") + 1] == "65536"
    assert cmd[cmd.index("--lazy-mode") + 1] == "on"


def test_build_command_vram_multi_modelo_defaults():
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    # Defaults del binario: warmup on, sin sleep/per-slot/lazy (auto).
    # Solo se envía lo que difiere, así ninguno aparece.
    assert "--no-warmup" not in cmd
    assert "--warmup" not in cmd
    assert "--sleep-idle-seconds" not in cmd
    assert "--kv-unified-per-slot" not in cmd
    assert "--lazy-mode" not in cmd


def test_build_command_thinking_flag_full():
    cfg = launcher_module.LaunchConfig(
        model_id="m", thinking_enabled=True, budget_tokens=4096, reasoning_effort="medium",
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    # reasoning_effort va por el flag nativo --reasoning-effort (b11146), ya no
    # por chat_template_kwargs: el flag es la versión server-level del mismo.
    assert cmd[cmd.index("--reasoning-effort") + 1] == "medium"
    # thinking_enabled va por el flag nativo --reasoning: el kwarg
    # enable_thinking en --chat-template-kwargs quedó deprecado en llama.cpp.
    assert cmd[cmd.index("--reasoning") + 1] == "on"
    # budget_tokens → --reasoning-budget nativo (reasoning_budget=-1).
    assert cmd[cmd.index("--reasoning-budget") + 1] == "4096"
    assert "--chat-template-kwargs" not in cmd


def test_build_command_reasoning_budget_precedence():
    # reasoning_budget explícito tiene prioridad sobre budget_tokens:
    # --reasoning-budget se emite una sola vez, con el valor explícito.
    cfg = launcher_module.LaunchConfig(
        model_id="m", thinking_enabled=True, budget_tokens=8192, reasoning_budget=4096)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd.count("--reasoning-budget") == 1
    assert cmd[cmd.index("--reasoning-budget") + 1] == "4096"


def test_build_command_reasoning_effort_none_not_sent():
    # 'none' (default) no emite el flag: mantiene el default del template.
    cfg = launcher_module.LaunchConfig(model_id="m")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert "--reasoning-effort" not in cmd
    assert "--reasoning-budget" not in cmd


def test_build_command_reasoning_budget_native():
    cfg = launcher_module.LaunchConfig(model_id="m", reasoning_budget=4096)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd[cmd.index("--reasoning-budget") + 1] == "4096"
    # -1 (default) no se envía.
    cmd_default = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert "--reasoning-budget" not in cmd_default


def test_build_command_thinking_flag_defaults():
    cfg = launcher_module.LaunchConfig(model_id="m")
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    # --reasoning va siempre (con --jinja) para que el template tenga el valor
    # explícito: off por default, on con thinking_enabled.
    assert cmd[cmd.index("--reasoning") + 1] == "off"
    assert "--chat-template-kwargs" not in cmd


def test_build_command_thinking_budget_negative_not_sent():
    cfg = launcher_module.LaunchConfig(model_id="m", thinking_enabled=True, budget_tokens=-1)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd[cmd.index("--reasoning") + 1] == "on"
    assert "--reasoning-budget" not in cmd


def test_build_command_thinking_without_jinja_not_sent():
    cfg = launcher_module.LaunchConfig(model_id="m", thinking_enabled=True, jinja=False)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert "--reasoning" not in cmd
    assert "--jinja" not in cmd


def test_build_command_no_reasoning_preserve():
    cfg = launcher_module.LaunchConfig(model_id="m", no_reasoning_preserve=True)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert "--no-reasoning-preserve" in cmd

    cmd_default = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert "--no-reasoning-preserve" not in cmd_default


# --------------------------------------------------------------------------
# P1.5: toggles por flag — OFF (None) = el builder no emite el flag
# --------------------------------------------------------------------------


TOGGLE_FIELDS = (
    "n_ctx", "n_batch", "n_ubatch", "cache_type_k", "cache_type_v",
    "rope_scaling_type", "rope_freq_base", "yarn_ext_factor",
    "cache_reuse", "grp_attn_n", "grp_attn_w",
    "cache_ram_mib", "fit", "fit_target_mib",
    "checkpoint_min_step", "ctx_checkpoints", "n_parallel", "n_threads",
)


def _toggled_flag_value(cmd: list[str], flag: str) -> str | None:
    if flag not in cmd:
        return None
    return cmd[cmd.index(flag) + 1]


def _all_toggles_off_config(**overrides) -> "launcher_module.LaunchConfig":
    base = {field: None for field in TOGGLE_FIELDS}
    base.update(overrides)
    return launcher_module.LaunchConfig(model_id="m", **base)


def test_all_toggles_off_emits_none_of_the_toggled_flags():
    cmd = launcher_module.build_llama_server_command(
        _all_toggles_off_config(), "/opt/llama-server", "/models/m.gguf")
    for flag in ("--ctx-size", "--batch-size", "--ubatch-size",
                 "--cache-type-k", "--cache-type-v",
                 "--rope-scaling", "--rope-freq-base", "--yarn-ext-factor",
                 "--cache-reuse", "--grp-attn-n", "--grp-attn-w",
                 "--cache-ram", "--fit", "--fit-target", "--checkpoint-min-step",
                 "--ctx-checkpoints", "--parallel", "--threads", "--host"):
        assert flag not in cmd, f"{flag} no debe emitirse con su toggle OFF"
    # Inquebrantable: --model y --port siempre van.
    assert "--model" in cmd and "--port" in cmd


@pytest.mark.parametrize("overrides,flag", [
    ({"n_ctx": 4096}, "--ctx-size"),
    ({"n_batch": 1024}, "--batch-size"),
    ({"n_ubatch": 1024}, "--ubatch-size"),
    ({"cache_type_k": "f16", "cache_type_v": "f16"}, "--cache-type-k"),
    ({"mmproj_path": "/models/mm.gguf"}, "--mmproj"),
    ({"rope_scaling_type": "yarn", "rope_freq_base": 10000.0, "yarn_ext_factor": 460.8},
     "--rope-scaling"),
    ({"cache_reuse": 128}, "--cache-reuse"),
    ({"grp_attn_n": 2, "grp_attn_w": 1024}, "--grp-attn-n"),
    ({"cache_ram_mib": 4096}, "--cache-ram"),
    ({"fit": True}, "--fit"),
    ({"fit_target_mib": 2048}, "--fit-target"),
    ({"checkpoint_min_step": 8192}, "--checkpoint-min-step"),
    ({"ctx_checkpoints": 4}, "--ctx-checkpoints"),
    ({"n_parallel": 2}, "--parallel"),
    ({"n_threads": 8}, "--threads"),
    ({"host": "0.0.0.0"}, "--host"),
])
def test_toggle_on_sends_flag(overrides, flag):
    cmd = launcher_module.build_llama_server_command(
        _all_toggles_off_config(**overrides), "/opt/llama-server", "/models/m.gguf")
    assert flag in cmd


@pytest.mark.parametrize("field,flag", [
    ("n_ctx", "--ctx-size"),
    ("n_batch", "--batch-size"),
    ("n_ubatch", "--ubatch-size"),
    ("cache_type_k", "--cache-type-k"),
    ("cache_type_v", "--cache-type-v"),
    ("ctx_checkpoints", "--ctx-checkpoints"),
    ("checkpoint_min_step", "--checkpoint-min-step"),
    ("cache_ram_mib", "--cache-ram"),
    ("n_parallel", "--parallel"),
])
def test_toggle_roundtrip_default_sends_none_omits(field, flag):
    cmd_on = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert flag in cmd_on
    cmd_off = launcher_module.build_llama_server_command(
        _all_toggles_off_config(**{field: None}), "/opt/llama-server", "/models/m.gguf")
    assert flag not in cmd_off


def test_fit_toggle_on_off_none():
    # Default (fit=True) -> --fit on.
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert _toggled_flag_value(cmd, "--fit") == "on"
    # Toggle OFF -> --fit off EXPLÍCITO. El default de la build es 'on', así
    # que dejar el flag ausente NO apagaría fit (era el bug).
    cmd_off = launcher_module.build_llama_server_command(
        _all_toggles_off_config(fit=False), "/opt/llama-server", "/models/m.gguf")
    assert _toggled_flag_value(cmd_off, "--fit") == "off"
    # fit=None (modo manual) -> no se emite el flag (default de la build).
    cmd_none = launcher_module.build_llama_server_command(
        _all_toggles_off_config(fit=None), "/opt/llama-server", "/models/m.gguf")
    assert "--fit" not in cmd_none


def test_rope_group_off_sends_nothing_even_with_values():
    cfg = _all_toggles_off_config(
        rope_scaling_type=None, rope_freq_base=10000.0, yarn_ext_factor=460.8)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    for flag in ("--rope-scaling", "--rope-freq-base", "--yarn-ext-factor"):
        assert flag not in cmd


def test_host_default_not_sent_custom_sent():
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert "--host" not in cmd
    cmd2 = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m", host="0.0.0.0"),
        "/opt/llama-server", "/models/m.gguf")
    assert _toggled_flag_value(cmd2, "--host") == "0.0.0.0"


# F4: modo automático — comando estricto -m + --port (defaults de build).


def test_auto_mode_strict_command():
    cfg = launcher_module.LaunchConfig(model_id="m", auto_mode=True)
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert cmd == [
        "/opt/llama-server",
        "--model", "/models/m.gguf",
        "--port", "8080",
        "--verbosity", "4",
        "--metrics",
    ]


def test_auto_mode_ignores_every_tuning_field():
    # Con todo explícito, auto_mode gana: ni un flag de tuning en el argv.
    cfg = _all_toggles_off_config(
        auto_mode=True, n_ctx=None, n_batch=None,
        n_ubatch=1024, n_gpu_layers=33, cache_type_k=None, cache_type_v=None,
        flash_attn=True, temperature=1.3, top_p=0.5, jinja=False,
        reasoning_effort="high", reasoning_budget=4096,
        mtp_embedded=True, n_draft=8,
        mmproj_path="/models/mm.gguf", lora_path="/models/lora.gguf",
        warmup=False, sleep_idle_seconds=60,
    )
    cmd = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    tuning_flags = (
        "--ctx-size", "--batch-size", "--ubatch-size", "--n-gpu-layers",
        "--cache-type-k", "--cache-type-v", "--flash-attn", "--temp", "--top-p",
        "--jinja", "--no-jinja", "--reasoning", "--reasoning-effort",
        "--reasoning-budget",
        "--spec-type", "--mmproj", "--lora", "--no-warmup", "--sleep-idle-seconds",
        "--ctx-checkpoints", "--checkpoint-min-step", "--cache-ram", "--fit",
        "--fit-target", "--parallel", "--threads", "--chat-template-kwargs",
    )
    for flag in tuning_flags:
        assert flag not in cmd, f"{flag} no debe emitirse en modo automático"
    assert cmd[1:3] == ["--model", "/models/m.gguf"]
    assert "--port" in cmd and "--metrics" in cmd and "--verbosity" in cmd


def test_auto_mode_sends_host_only_when_not_default():
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m", auto_mode=True),
        "/opt/llama-server", "/models/m.gguf")
    assert "--host" not in cmd
    cmd2 = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m", auto_mode=True, host="0.0.0.0"),
        "/opt/llama-server", "/models/m.gguf")
    assert _toggled_flag_value(cmd2, "--host") == "0.0.0.0"


# --------------------------------------------------------------------------
# Build 11003: endpoints /preview-command y /backend-info
#
# El binario probeable simula una build que NO trae los flags nuevos de
# memoria: el probe los detecta como no soportados y el filtrado/preview los
# reporta en `dropped` para que la UI lo avise antes de lanzar.
# --------------------------------------------------------------------------


async def _first_model_id(client, sample_model_dir) -> str:
    await client.post("/api/config", json={"model_dirs": [str(sample_model_dir)]})
    await scan_and_wait(client)
    return (await client.get("/api/models")).json()[0]["id"]


async def _configure_llama_binary(client, binary_path):
    await client.post(
        "/api/config",
        json={
            "backends": {
                "llama_server": {
                    "binary_path": binary_path,
                    "default_port": 8080,
                    "enabled": True,
                }
            }
        },
    )


async def test_backend_info_requires_binary(client):
    res = await client.get("/api/launcher/backend-info")
    assert res.status_code == 400
    assert "runtime_missing" in res.json()["detail"]


async def test_backend_info_returns_probe(client, probeable_binary):
    await _configure_llama_binary(client, probeable_binary)
    res = await client.get("/api/launcher/backend-info")
    assert res.status_code == 200
    data = res.json()
    assert data["probed"] is True
    assert data["build"] == "b11827"
    assert "--model" in data["flags"]
    assert "--ctx-checkpoints" not in data["flags"]
    # P1.5: el mapa de ayuda oficial viaja en la respuesta para los tooltips.
    assert data["flag_help"]["--ctx-size"] == "tamano de la ventana de contexto"


async def test_preview_command_unknown_model(client, probeable_binary):
    await _configure_llama_binary(client, probeable_binary)
    res = await client.post("/api/launcher/preview-command", json={"model_id": "no-existe"})
    assert res.status_code == 404


async def test_preview_command_requires_binary(client, sample_model_dir):
    model_id = await _first_model_id(client, sample_model_dir)
    res = await client.post("/api/launcher/preview-command", json={"model_id": model_id})
    assert res.status_code == 400
    assert "runtime_missing" in res.json()["detail"]


# --------------------------------------------------------------------------
# RT-2: cascada de resolución del binario (modo experto → runtime gestionado)
#
# _require_llama_binary() es la única fuente; la usan start(), preview-command
# y backend-info. Sin auto-download: si no hay ninguno, 400 con code
# runtime_missing para que la UI ofrezca descargarlo.
# --------------------------------------------------------------------------


def _force_windows(monkeypatch):
    # resolve_binary solo inspecciona el runtime gestionado en Windows; se
    # fuerza la plataforma para que esa rama sea determinística en cualquier
    # OS de test (sin GPU ni binarios reales).
    monkeypatch.setattr(runtime_module.platform, "system", lambda: "Windows")


def test_cascade_expert_binary_wins_over_runtime(monkeypatch):
    _force_windows(monkeypatch)
    runtime_bin = runtime_module.runtime_dir() / runtime_module.BINARY_NAME
    runtime_bin.parent.mkdir(parents=True, exist_ok=True)
    runtime_bin.touch()
    config_module.config.set("backends.llama_server.binary_path", "/custom/expert.bin")
    assert launcher_module._require_llama_binary() == "/custom/expert.bin"


def test_cascade_falls_back_to_managed_runtime(monkeypatch):
    _force_windows(monkeypatch)
    runtime_bin = runtime_module.runtime_dir() / runtime_module.BINARY_NAME
    runtime_bin.parent.mkdir(parents=True, exist_ok=True)
    runtime_bin.touch()
    config_module.config.set("backends.llama_server.binary_path", "")
    assert launcher_module._require_llama_binary() == str(runtime_bin)


def test_cascade_missing_raises_runtime_missing(monkeypatch):
    _force_windows(monkeypatch)
    config_module.config.set("backends.llama_server.binary_path", "")
    with pytest.raises(HTTPException) as exc:
        launcher_module._require_llama_binary()
    assert exc.value.status_code == 400
    assert "runtime_missing" in exc.value.detail


async def test_preview_command_masks_key_and_reports_dropped(client, sample_model_dir, probeable_binary):
    model_id = await _first_model_id(client, sample_model_dir)
    await _configure_llama_binary(client, probeable_binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "api_key": "sekret123", "n_parallel": 2},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["probed"] is True
    assert data["build"] == "b11827"
    cmd = data["command"]
    # La api-key nunca sale en claro por la API.
    assert "--api-key" in cmd
    assert cmd[cmd.index("--api-key") + 1] == "********"
    assert "sekret123" not in cmd
    # Los flags nuevos no están en la "build" fake: el filtrado los descarta
    # y el preview los reporta para que la UI lo avise.
    assert set(data["dropped"]) == {"--ctx-checkpoints", "--checkpoint-min-step", "--cache-ram"}
    assert "--ctx-checkpoints" not in cmd
    assert "--model" in cmd


async def test_preview_command_lm_studio_empty(client, sample_model_dir):
    model_id = await _first_model_id(client, sample_model_dir)
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "backend": "lm_studio"},
    )
    assert res.status_code == 200
    assert res.json()["command"] == []


async def test_preview_command_ollama(client, sample_model_dir):
    model_id = await _first_model_id(client, sample_model_dir)
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "backend": "ollama"},
    )
    assert res.status_code == 200
    data = res.json()
    # Sin probe: el comando de ollama tal cual (binario + "run" + modelo).
    assert len(data["command"]) == 3
    assert data["command"][1] == "run"
    assert data["dropped"] == []
    assert data["probed"] is False


async def test_launch_with_probe_filters_flags_and_masks_command(client, sample_model_dir, probeable_binary):
    """E2E: el launch real filtra contra el probe y expone el argv (mascarado)
    en `command`, para que la UI muestre qué se ejecutó de verdad."""
    model_id = await _first_model_id(client, sample_model_dir)
    await _configure_llama_binary(client, probeable_binary)

    launched = (
        await client.post(
            "/api/launcher/launch",
            json={
                "model_id": model_id,
                "api_key": "sekret123",
                "port": 39997,
                # MoE offload + su caché GPU: los dos flags son modernos y la
                # "build" del fixture no los conoce -> el probe debe descartarlos.
                "n_cpu_moe": 8,
                "moe_cache_mib": 2048,
            },
        )
    ).json()
    process_id = launched["process_id"]
    assert launched["state"] == "starting"

    cmd = launched["command"]
    assert cmd, "el proceso debe exponer su argv (ya filtrado y enmascarado)"
    assert cmd[0] == probeable_binary
    # api-key enmascarada.
    assert cmd[cmd.index("--api-key") + 1] == "********"
    assert "sekret123" not in cmd
    # Flags nuevos descartados por el probe de la "build" vieja.
    assert "--ctx-checkpoints" not in cmd
    assert "--checkpoint-min-step" not in cmd
    assert "--cache-ram" not in cmd
    # MoE moderno (--n-cpu-moe desde b11272, --moe-cache-mib desde b11827):
    # pedidos explícitamente en el payload, la build del fixture no los conoce.
    assert "--n-cpu-moe" not in cmd
    assert "--moe-cache-mib" not in cmd
    # Clásicos intactos.
    assert "--model" in cmd
    assert "--metrics" in cmd

    res = await client.post(f"/api/launcher/stop/{process_id}")
    assert res.status_code == 200


async def test_launch_rejects_binary_missing_critical_flag(client, sample_model_dir, make_probeable_binary):
    """Si la build no conoce un flag crítico (--model/--host/--port/--ctx-size)
    es un llama.cpp incompatible: 400 claro en vez de comando mutilado."""
    model_id = await _first_model_id(client, sample_model_dir)
    bad_binary = make_probeable_binary([
        "--model PATH",
        "--host 127.0.0.1",
        "--ctx-size 4096",
        # Le falta --port.
    ])
    await _configure_llama_binary(client, bad_binary)

    res = await client.post("/api/launcher/launch", json={"model_id": model_id})
    assert res.status_code == 400
    assert "críticos" in res.json()["detail"]
    assert "--port" in res.json()["detail"]
    # No quedó ningún proceso registrado.
    assert (await client.get("/api/launcher/status")).json() == []


# --------------------------------------------------------------------------
# thinking-aware: el builder solo envía --reasoning si el chat_template del
# modelo lee enable_thinking (detectado del header GGUF).
# --------------------------------------------------------------------------


def test_build_command_thinking_flag_gate():
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        backend="llama_server",
        jinja=True,
        thinking_enabled=True,
        budget_tokens=4096,
    )
    with_flag = launcher_module.build_llama_server_command(cfg, "/opt/llama-server", "/models/m.gguf")
    assert "--reasoning" in with_flag

    without_flag = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/m.gguf", enable_thinking_supported=False
    )
    assert "--reasoning" not in without_flag
    assert "--reasoning-budget" not in without_flag


async def test_preview_command_skips_reasoning_for_plain_template(client, probeable_binary, tmp_path):
    model_dir = tmp_path / "m"
    model_dir.mkdir()
    write_gguf(model_dir / "Plain-8B-Q4_K_M.gguf", "llama", "{{ messages | join(' ') }}")
    await client.post("/api/config", json={"model_dirs": [str(model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]
    await _configure_llama_binary(client, probeable_binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "thinking_enabled": True, "budget_tokens": 4096},
    )
    assert res.status_code == 200
    cmd = res.json()["command"]
    assert "--reasoning" not in cmd


async def test_preview_command_sends_reasoning_for_thinking_template(client, probeable_binary, tmp_path):
    model_dir = tmp_path / "m"
    model_dir.mkdir()
    write_gguf(model_dir / "Thinker-8B-Q4_K_M.gguf", "qwen3", "{% if enable_thinking %}<|think|>{% endif %}")
    await client.post("/api/config", json={"model_dirs": [str(model_dir)]})
    await scan_and_wait(client)
    model_id = (await client.get("/api/models")).json()[0]["id"]
    await _configure_llama_binary(client, probeable_binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "thinking_enabled": True, "budget_tokens": 4096},
    )
    assert res.status_code == 200
    cmd = res.json()["command"]
    assert cmd[cmd.index("--reasoning") + 1] == "on"
    assert cmd[cmd.index("--reasoning-budget") + 1] == "4096"


# --------------------------------------------------------------------------
# chat template override (CHAT-TPL-FLAG): --chat-template-file / --chat-template
# justo después de --jinja, materializado bajo data/, con fallback inline y
# degradación silenciosa en builds que no conocen ninguno de los dos flags.
# --------------------------------------------------------------------------

TPL_TEXT = "{% for message in messages %}{{ '<|im_start|>' + message['role'] }}{% endfor %}"


def test_build_command_no_chat_template_by_default():
    # Sin override: el modelo usa su template embebido, ningún flag sale.
    cmd = launcher_module.build_llama_server_command(
        launcher_module.LaunchConfig(model_id="m"), "/opt/llama-server", "/models/m.gguf")
    assert "--chat-template" not in cmd
    assert "--chat-template-file" not in cmd


def test_build_command_chat_template_file_goes_right_after_jinja():
    cfg = launcher_module.LaunchConfig(model_id="m", chat_template_text=TPL_TEXT)
    cmd = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/m.gguf", chat_template_path="/data/chat_templates/abc.jinja")
    # El --help del binario: los templates no-built-in solo se aceptan "unless
    # --jinja is set before this flag" -> la adyacencia es parte del contrato.
    assert cmd[cmd.index("--jinja") + 1] == "--chat-template-file"
    assert cmd[cmd.index("--chat-template-file") + 1] == "/data/chat_templates/abc.jinja"
    assert "--chat-template" not in cmd


def test_build_command_chat_template_inline_fallback_for_builds_without_file_flag():
    cfg = launcher_module.LaunchConfig(model_id="m", chat_template_text=TPL_TEXT)
    cmd = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/m.gguf",
        chat_template_path="/data/chat_templates/abc.jinja",
        supported_flags={"--chat-template"},
    )
    assert cmd[cmd.index("--jinja") + 1] == "--chat-template"
    assert cmd[cmd.index("--chat-template") + 1] == TPL_TEXT
    assert "--chat-template-file" not in cmd


def test_build_command_chat_template_skipped_when_binary_knows_neither_flag():
    # Build vieja sin ninguno: no se emite nada (en vez de mandar un flag que
    # el server rechazaría y dejar el chat sin template alguno).
    cfg = launcher_module.LaunchConfig(model_id="m", chat_template_text=TPL_TEXT)
    cmd = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/m.gguf",
        chat_template_path="/data/chat_templates/abc.jinja",
        supported_flags={"--model", "--chat-template-kwargs"},
    )
    assert "--chat-template" not in cmd
    assert "--chat-template-file" not in cmd


def test_build_command_chat_template_applies_in_auto_mode():
    # El override es una elección explícita del usuario, no tuning: ignorarlo
    # en modo automático sería silencioso. Va con --jinja explícito y antes.
    cfg = launcher_module.LaunchConfig(model_id="m", auto_mode=True, chat_template_text=TPL_TEXT)
    cmd = launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/m.gguf", chat_template_path="/data/chat_templates/abc.jinja")
    assert cmd[cmd.index("--jinja") + 1] == "--chat-template-file"
    # Ningún otro flag de tuning se filtró por el override.
    assert "--ctx-size" not in cmd
    assert "--reasoning" not in cmd


def test_chat_template_validation_blank_rejected():
    with pytest.raises(ValidationError, match="chat_template_text está vacío"):
        launcher_module.LaunchConfig(model_id="m", chat_template_text="   ")
    # La forma correcta de "no usar override" es null, no "".
    assert launcher_module.LaunchConfig(model_id="m", chat_template_text=None).chat_template_text is None


def test_chat_template_validation_requires_jinja():
    with pytest.raises(ValidationError, match="jinja=true"):
        launcher_module.LaunchConfig(model_id="m", jinja=False, chat_template_text=TPL_TEXT)


def test_chat_template_validation_max_chars():
    too_long = "x" * (launcher_module.CHAT_TEMPLATE_MAX_CHARS + 1)
    with pytest.raises(ValidationError, match="excede"):
        launcher_module.LaunchConfig(model_id="m", chat_template_text=too_long)


def test_materialize_chat_template_is_content_addressed_under_data_dir():
    # Mismo texto -> mismo archivo (no se acumulan copias en cada lanzamiento);
    # texto distinto -> archivo distinto. Siempre cuelga del DATA_DIR actual.
    first = launcher_module.materialize_chat_template(TPL_TEXT)
    again = launcher_module.materialize_chat_template(TPL_TEXT)
    other = launcher_module.materialize_chat_template(TPL_TEXT + "!")
    assert first == again
    assert first != other
    path = Path(first)
    assert path.is_relative_to(launcher_module.DATA_DIR.resolve())
    assert path.parent.name == launcher_module.CHAT_TEMPLATES_DIRNAME
    assert path.suffix == ".jinja"
    assert path.read_text(encoding="utf-8") == TPL_TEXT


def test_resolve_chat_template_path_none_without_override():
    cfg = launcher_module.LaunchConfig(model_id="m")
    assert launcher_module.resolve_chat_template_path(cfg) is None


async def test_preview_command_chat_template_materializes_file_and_orders_after_jinja(
    client, sample_model_dir, make_probeable_binary
):
    model_id = await _first_model_id(client, sample_model_dir)
    binary = make_probeable_binary([
        "--model PATH",
        "--host 127.0.0.1",
        "--port 8080",
        "--ctx-size 4096",
        "--jinja",
        "--chat-template-file PATH",
    ])
    await _configure_llama_binary(client, binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "chat_template_text": TPL_TEXT},
    )
    assert res.status_code == 200
    data = res.json()
    cmd = data["command"]
    assert cmd[cmd.index("--jinja") + 1] == "--chat-template-file"
    tpl_path = Path(cmd[cmd.index("--chat-template-file") + 1])
    assert tpl_path.is_relative_to(launcher_module.DATA_DIR.resolve())
    assert tpl_path.read_text(encoding="utf-8") == TPL_TEXT
    # Preview y launch comparten el mismo archivo: no hay nada descartado.
    assert "--chat-template-file" not in data["dropped"]


async def test_preview_command_chat_template_inline_when_build_lacks_file_flag(
    client, sample_model_dir, make_probeable_binary
):
    model_id = await _first_model_id(client, sample_model_dir)
    binary = make_probeable_binary([
        "--model PATH",
        "--host 127.0.0.1",
        "--port 8080",
        "--ctx-size 4096",
        "--jinja",
        "--chat-template STRING",
    ])
    await _configure_llama_binary(client, binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "chat_template_text": TPL_TEXT},
    )
    assert res.status_code == 200
    cmd = res.json()["command"]
    assert cmd[cmd.index("--jinja") + 1] == "--chat-template"
    assert cmd[cmd.index("--chat-template") + 1] == TPL_TEXT
    assert "--chat-template-file" not in cmd


async def test_preview_command_chat_template_absent_on_build_without_the_flags(
    client, sample_model_dir, probeable_binary
):
    # b11827 del fixture no conoce ninguno de los dos: el builder no los emite
    # y el chat del modelo sigue funcionando con su template embebido.
    model_id = await _first_model_id(client, sample_model_dir)
    await _configure_llama_binary(client, probeable_binary)

    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "chat_template_text": TPL_TEXT},
    )
    assert res.status_code == 200
    data = res.json()
    assert "--chat-template" not in data["command"]
    assert "--chat-template-file" not in data["command"]
    assert "--chat-template" not in data["dropped"]
    assert "--chat-template-file" not in data["dropped"]


async def test_preview_command_chat_template_rejects_blank_text(client, sample_model_dir):
    model_id = await _first_model_id(client, sample_model_dir)
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "chat_template_text": "  "},
    )
    assert res.status_code == 422


async def test_preview_command_chat_template_requires_jinja_enabled(client, sample_model_dir):
    model_id = await _first_model_id(client, sample_model_dir)
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": model_id, "chat_template_text": TPL_TEXT, "jinja": False},
    )
    assert res.status_code == 422
    # El body es LaunchConfig: el ValueError del validador llega como 422 de
    # FastAPI (detail = lista de errores pydantic).
    assert any("jinja" in str(item) for item in res.json()["detail"])
