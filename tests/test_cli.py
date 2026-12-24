"""Tests del CLI headless G8 Etapa 1 (backend/cli/, paquete plano `cli`).

El CLI es un cliente HTTP fino: se prueba inyectando un SuiteClient con
httpx.ASGITransport sobre la app real (cero TCP, mismo aislamiento que la
fixture `client`) y la red real SOLO para mock_llama_server en bench. Se
verifica contra el diseño (Files/Docs/design/g8-cli-headless.md):
- §2 resolución de base_url (--base-url > GLYVEX_CLI_BASE_URL > host/puerto > default)
- §3 exit codes: 0 OK / 2 petición fallida (API 4xx o argumento faltante) / 3 backend inaccesible
- --json parseable en stdout y sin llamadas de red cuando no hacen falta
- set efímero `cli-*` para bench run --prompt
- empaquetado: `python -m backend.cli` arranca desde la raíz del repo, y el
  entry del binario empaquetado (`backend/glyvex_cli.py` + glyvex-cli.spec)
  arranca desde backend/ — ambos sin tocar la lógica de los comandos
"""

from __future__ import annotations

import io
import json
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

import benchmark as benchmark_module
import cli.__main__ as cli_main
import config as config_module
import hardware_api as hardware_api_module
import hardware_detection as hardware_detection_module
from cli import render
from cli.client import SuiteClient, resolve_base_url

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def _parse(argv: list[str]):
    return cli_main.build_parser().parse_args(argv)


async def _run(app, argv: list[str]) -> int:
    """Ejecuta un comando del CLI contra la app real vía ASGITransport, con el
    MISMO mapeo excepción→exit code que hace main() en la CLI real."""
    args = _parse(argv)
    client = SuiteClient("http://testserver", transport=httpx.ASGITransport(app=app))
    try:
        return await args.func(client, args)
    except cli_main.CliError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return exc.exit_code


def _patch_client_to_app(monkeypatch, app):
    # main() construye su propio cliente; para verificar el MAPEO DE EXIT CODES
    # end-to-end lo redirigimos a la app de test sin tocar la lógica de main.
    monkeypatch.setattr(
        cli_main, "_client",
        lambda args: SuiteClient("http://testserver", transport=httpx.ASGITransport(app=app)),
    )


# --------------------------------------------------------------------------
# empaquetado y resolución de base_url (§2/§3)
# --------------------------------------------------------------------------


def test_cli_runs_as_module_from_repo_root():
    """`python -m backend.cli` desde la raíz: el empaquetado sin binario nuevo.
    backend/ no tiene __init__.py (paquete de namespace) — esto lo verifica."""
    res = subprocess.run(
        [sys.executable, "-m", "backend.cli", "--help"],
        cwd=str(PROJECT_ROOT), capture_output=True, text=True, timeout=120,
    )
    assert res.returncode == 0
    for cmd in ("doctor", "models", "launch", "status", "stop", "logs", "endpoints", "bench"):
        assert cmd in res.stdout


def test_cli_binary_entry_runs_from_backend_dir():
    """Entry del binario empaquetado (glyvex-cli.spec compila este wrapper):
    funciona con backend/ como raíz, donde el paquete `cli` es top-level y sus
    imports relativos resuelven — exactamente lo que hace PyInstaller. Verifica
    la misma superficie de comandos que la entrada de módulo."""
    res = subprocess.run(
        [sys.executable, "glyvex_cli.py", "--help"],
        cwd=str(PROJECT_ROOT / "backend"), capture_output=True, text=True, timeout=120,
    )
    assert res.returncode == 0
    for cmd in ("doctor", "models", "launch", "status", "stop", "logs", "endpoints", "bench"):
        assert cmd in res.stdout


def test_cli_binary_declared_in_spec_and_tauri_resources():
    """El binario solo viaja al instalador si el spec y los resources de Tauri
    lo declaran: asserts tripwire contra renames de ruta o de resource."""
    spec = (PROJECT_ROOT / "backend" / "glyvex-cli.spec").read_text(encoding="utf-8")
    assert 'name="glyvex-cli"' in spec
    assert "console=True" in spec  # CLI de terminal: NO console=False como el sidecar
    for conf in ("tauri.conf.json", "tauri.update-local-full.conf.json"):
        path = PROJECT_ROOT / "src-tauri" / conf
        if not path.exists():
            continue  # el conf -full es gitignored (se genera en machines de build)
        data = json.loads(path.read_text(encoding="utf-8"))
        assert "resources/glyvex-cli" in data["bundle"]["resources"], conf


def test_resolve_base_url_priority(monkeypatch):
    for var in ("GLYVEX_CLI_BASE_URL", "GLYVEX_HOST", "GLYVEX_PORT"):
        monkeypatch.delenv(var, raising=False)
    assert resolve_base_url(None) == "http://127.0.0.1:7981"
    monkeypatch.setenv("GLYVEX_PORT", "8123")
    assert resolve_base_url(None) == "http://127.0.0.1:8123"
    monkeypatch.setenv("GLYVEX_HOST", "192.168.50.55")
    assert resolve_base_url(None) == "http://192.168.50.55:8123"
    monkeypatch.setenv("GLYVEX_CLI_BASE_URL", "http://example.test:9999/")
    assert resolve_base_url(None) == "http://example.test:9999"
    assert resolve_base_url("http://explicit.test:1/") == "http://explicit.test:1"


def test_usage_error_exit2(capsys):
    """Sintaxis inválida del comando: argparse sale con 2 (mismo código que
    una petición fallida, como documenta el docstring del CLI)."""
    with pytest.raises(SystemExit) as excinfo:
        cli_main.main(["bench"])
    assert excinfo.value.code == 2
    assert "required" in capsys.readouterr().err


def test_doctor_unreachable_exit3(monkeypatch, capsys):
    """Nada escuchando en el puerto: 3 y sugerencia de verificar la Suite."""
    monkeypatch.setattr(cli_main, "_client", lambda args: SuiteClient("http://127.0.0.1:1"))
    assert cli_main.main(["doctor"]) == 3
    out = capsys.readouterr().out
    assert "NO ACCESIBLE" in out


# --------------------------------------------------------------------------
# doctor (§1: salud + runtime + hardware, tres lecturas)
# --------------------------------------------------------------------------


def _fake_snapshot() -> hardware_detection_module.HardwareSnapshot:
    return hardware_detection_module.HardwareSnapshot(
        detected_at="2026-12-04T00:00:00+00:00",
        cpu=hardware_detection_module.CpuInfo(
            model="Test CPU 1600", physical_cores=8, logical_cores=16,
        ),
        ram=hardware_detection_module.RamInfo(total_mb=32768),
        gpus=[hardware_detection_module.GpuInfo(
            index=0, name="Test GPU", vendor="nvidia", vram_total_mb=8192,
        )],
        gpu_family="nvidia",
    )


async def test_doctor_ok(app, monkeypatch, capsys):
    # La detección real de hardware sondea WMI/nvidia-smi: se sustituye por un
    # snapshot fabricado (el resto del flujo —health y backend-info— es real).
    monkeypatch.setattr(
        hardware_api_module.hardware_detection, "detect_hardware",
        lambda refresh=False: _fake_snapshot(),
    )
    code = await _run(app, ["doctor"])
    assert code == 0
    out = capsys.readouterr().out
    assert "backend: OK" in out
    assert "Test CPU 1600" in out
    assert "Test GPU" in out and "8.0 GB VRAM" in out
    # Sin binario configurado en el entorno de test, backend-info falla y el
    # CLI lo reporta como dato faltante (no rompe ni oculta el resto).
    assert "runtime: sin datos" in out


async def test_doctor_json_parseable(app, monkeypatch, capsys):
    monkeypatch.setattr(
        hardware_api_module.hardware_detection, "detect_hardware",
        lambda refresh=False: _fake_snapshot(),
    )
    assert await _run(app, ["doctor", "--json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["health"]["status"] == "ok"
    assert data["hardware"]["cpu"]["model"] == "Test CPU 1600"


def test_doctor_text_hardware_degradado_no_rompe(capsys):
    # R-2 (re-check SEC-2): cpu sin vendor / vendor no-string de una sonda
    # degradada no deben reventar `suite doctor`.
    render.doctor_text("http://127.0.0.1:7981", {"version": "0.18.0"}, None,
                       {"cpu": {"model": ""}, "gpus": [], "ram": {}})
    assert "CPU ?" in capsys.readouterr().out
    render.doctor_text("http://127.0.0.1:7981", {"version": "0.18.0"}, None,
                       {"cpu": {"vendor": 123}, "gpus": [], "ram": {}})
    assert "CPU 123" in capsys.readouterr().out


# --------------------------------------------------------------------------
# models (§1: scan SSE + list, con filtro --kind client-side)
# --------------------------------------------------------------------------


async def test_models_list_empty_and_scan(app, sample_model_dir, capsys):
    assert await _run(app, ["models", "list"]) == 0
    assert "No hay modelos" in capsys.readouterr().out

    assert await _run(app, ["models", "scan", "--dir", str(sample_model_dir)]) == 0
    assert "scan completo" in capsys.readouterr().out

    assert await _run(app, ["models", "list", "--json"]) == 0
    models = json.loads(capsys.readouterr().out)
    assert len(models) == 3  # la fixture crea 3 GGUF

    assert await _run(app, ["models", "list", "--kind", "image", "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == []


# --------------------------------------------------------------------------
# launch (--dry-run → preview-command; errores → exit 2)
# --------------------------------------------------------------------------


async def test_launch_dry_run_uses_preview_command(app, sample_model_dir, probeable_binary, capsys):
    config_module.config.set("backends.llama_server.binary_path", probeable_binary)
    assert await _run(app, ["models", "scan", "--dir", str(sample_model_dir)]) == 0
    capsys.readouterr()
    assert await _run(app, ["models", "list", "--json"]) == 0
    model_id = json.loads(capsys.readouterr().out)[0]["id"]

    assert await _run(app, ["launch", model_id, "--ctx", "4096", "--dry-run", "--json"]) == 0
    preview = json.loads(capsys.readouterr().out)
    assert "--model" in preview["command"]
    assert "--ctx-size" in preview["command"] and "4096" in preview["command"]

    # Sin --dry-run y sin binario: la API responde 400 runtime_missing → exit 2.
    config_module.config.set("backends.llama_server.binary_path", "")
    assert await _run(app, ["launch", model_id]) == 2


async def test_launch_external_requires_host(app, capsys):
    args = _parse(["launch", "cualquiera", "--backend", "external"])
    with pytest.raises(cli_main.CliError):
        cli_main._launch_payload(args)


# --------------------------------------------------------------------------
# launch --extra-args (EXP-1, canal experimental §2 del diseño exp-1)
# --------------------------------------------------------------------------


def test_launch_extra_args_llega_al_payload():
    args = _parse([
        "launch", "m", "--extra-args", "--flag-nuevo-on --otro-flag valor",
    ])
    cfg = cli_main._launch_payload(args)
    assert cfg["extra_args"] == ["--flag-nuevo-on", "--otro-flag", "valor"]
    # Sin la flag, el payload no menciona el campo (compatibilidad con la API).
    assert "extra_args" not in cli_main._launch_payload(_parse(["launch", "m"]))


def test_launch_extra_args_string_vacio_es_error_de_cliente():
    args = _parse(["launch", "m", "--extra-args", "   "])
    with pytest.raises(cli_main.CliError):
        cli_main._launch_payload(args)


def test_launch_extra_args_rutas_windows_con_barras():
    # shlex en modo POSIX trata la barra invertida como escape y se traga las
    # rutas de Windows (C:\LLM\... -> C:LLM...); el split va con posix=False
    # y las comillas de un token citado se despojan sin tocar el contenido.
    args = _parse([
        "launch", "m", "--extra-args",
        '--ple C:\\LLM\\gguf\\Qwen4-35B-A3B-GGUF\\engram\\tabla.gguf_file '
        '--override-tensor "C:\\LLM\\ruta con espacio\\otro.gguf"',
    ])
    cfg = cli_main._launch_payload(args)
    assert cfg["extra_args"] == [
        "--ple",
        r"C:\LLM\gguf\Qwen4-35B-A3B-GGUF\engram\tabla.gguf_file",
        "--override-tensor",
        r"C:\LLM\ruta con espacio\otro.gguf",
    ]


async def test_launch_dry_run_extra_args_en_el_preview(
    app, sample_model_dir, probeable_binary, capsys
):
    # End-to-end por la misma ruta --dry-run → preview-command que usa el
    # usuario: el extra conocido viaja al final del comando y pisea al flag del
    # builder (primera ocurrencia = el --ctx 4096 pedido por flag).
    config_module.config.set("backends.llama_server.binary_path", probeable_binary)
    assert await _run(app, ["models", "scan", "--dir", str(sample_model_dir)]) == 0
    capsys.readouterr()
    assert await _run(app, ["models", "list", "--json"]) == 0
    model_id = json.loads(capsys.readouterr().out)[0]["id"]

    assert await _run(app, [
        "launch", model_id, "--ctx", "4096", "--dry-run", "--json",
        "--extra-args", "--ctx-size 8192",
    ]) == 0
    preview = json.loads(capsys.readouterr().out)
    assert preview["command"][-2:] == ["--ctx-size", "8192"]
    assert preview["command"][preview["command"].index("--ctx-size") + 1] == "4096"


async def test_launch_extra_args_invalido_sale_con_exit2(app, capsys):
    # La validación fina es del backend (422 del validator de LaunchConfig);
    # el CLI la reporta como petición fallida → exit 2 con el detail.
    assert await _run(app, [
        "launch", "cualquiera", "--extra-args", "-ngl 20",
    ]) == 2
    assert "422" in capsys.readouterr().err


# --------------------------------------------------------------------------
# status / stop / endpoints / logs (§1: lectura y control de procesos)
# --------------------------------------------------------------------------


async def test_status_empty_and_endpoints_lists_candidates(app, capsys):
    assert await _run(app, ["status"]) == 0
    assert "No hay procesos de lanzamiento." in capsys.readouterr().out
    # /api/chat/endpoints incluye el candidato default de Chat aunque nadie
    # haya lanzado: el CLI lo muestra con su estado real (error), no lo esconde.
    assert await _run(app, ["endpoints", "list"]) == 0
    out = capsys.readouterr().out
    assert "http://127.0.0.1:8080" in out and "error" in out
    assert await _run(app, ["endpoints", "list", "--json"]) == 0
    assert isinstance(json.loads(capsys.readouterr().out), list)


def test_status_unknown_process_exit2(app, monkeypatch, capsys):
    _patch_client_to_app(monkeypatch, app)
    assert cli_main.main(["status", "proc-inexistente"]) == 2
    assert "HTTP 404" in capsys.readouterr().err


def test_stop_without_ids_exit2(app, monkeypatch, capsys):
    _patch_client_to_app(monkeypatch, app)
    assert cli_main.main(["stop"]) == 2
    assert "--all" in capsys.readouterr().err


def test_logs_unknown_file_exit2(app, monkeypatch, capsys):
    _patch_client_to_app(monkeypatch, app)
    assert cli_main.main(["logs", "proc-x", "--file", "no-existe.log"]) == 2
    assert "HTTP 404" in capsys.readouterr().err


# --------------------------------------------------------------------------
# bench (§1: run --prompt con set efímero, history/show/report)
# --------------------------------------------------------------------------


async def test_bench_full_flow(app, mock_llama_server, tmp_path, monkeypatch, capsys):
    # El set efímero que crea el CLI NO debe tocar backend/prompts/ real ni
    # quedar en la memoria compartida para el resto de la sesión de tests.
    store = benchmark_module.prompt_sets
    before = set(store._sets)
    monkeypatch.setattr(store, "directory", tmp_path / "prompts")
    monkeypatch.setattr(store, "_loaded", True)
    try:
        assert await _run(app, [
            "bench", "run", "--prompt", "Decime hola",
            "--endpoint", mock_llama_server, "--model", "test-model", "--json",
        ]) == 0
        run = json.loads(capsys.readouterr().out)
        assert run["status"] == "completed"
        ephemeral = run["config"]["sets"][0]
        assert ephemeral.startswith("cli-")
        assert run["summary"]["total_prompts"] == 1
        run_id = run["run_id"]

        # Reutilizar el set creado (verifica también la vía --set) en modo texto.
        assert await _run(app, [
            "bench", "run", "--set", ephemeral,
            "--endpoint", mock_llama_server, "--model", "test-model",
        ]) == 0
        out = capsys.readouterr().out
        assert "estado=completed" in out

        assert await _run(app, ["bench", "history", "--json"]) == 0
        history = json.loads(capsys.readouterr().out)
        assert any(h["run_id"] == run_id for h in history)

        assert await _run(app, ["bench", "show", run_id, "--json"]) == 0
        detail = json.loads(capsys.readouterr().out)
        assert detail["run"]["run_id"] == run_id
        assert detail["results"][0]["prompt_text"] == "Decime hola"

        report = tmp_path / "report.html"
        assert await _run(app, ["bench", "report", run_id, "-o", str(report)]) == 0
        assert "test-model" in report.read_text(encoding="utf-8")

        assert await _run(app, ["bench", "show", "run-inexistente"]) == 2
        assert "HTTP 404" in capsys.readouterr().err
    finally:
        for key in set(store._sets) - before:
            store._sets.pop(key, None)


def test_bench_run_requires_set_or_prompt(app, monkeypatch, capsys):
    _patch_client_to_app(monkeypatch, app)
    assert cli_main.main(["bench", "run", "--endpoint", "http://127.0.0.1:18080"]) == 2
    assert "--set" in capsys.readouterr().err


# --------------------------------------------------------------------------
# robustez de codepage (bug hallado en el smoke en vivo 0.18.0)
# --------------------------------------------------------------------------


async def test_cli_no_rompe_con_salida_no_ascii_con_codepage_ansi(
    app, tmp_path, monkeypatch
):
    # Al pipar/redirigir en Windows, Python envuelve stdout con la codepage
    # ANSI (aquí se reproduce con cp1252) y un modelo cuyo nombre trae CJK
    # hacía explotar UnicodeEncodeError en 'models list --json' (descubierto
    # con descripciones chinas de la metadata GGUF contra Testing 22222).
    # run() debe reconfigurar los streams a UTF-8 ANTES de imprimir.
    model_dir = tmp_path / "models"
    model_dir.mkdir()
    (model_dir / "模型-测试-Q4_K_M.gguf").touch()
    assert await _run(app, ["models", "scan", "--dir", str(model_dir)]) == 0

    monkeypatch.setattr(
        cli_main, "_client",
        lambda args: SuiteClient("http://testserver", transport=httpx.ASGITransport(app=app)),
    )
    buf = io.BytesIO()
    wrapped = io.TextIOWrapper(buf, encoding="cp1252")
    monkeypatch.setattr(sys, "stdout", wrapped)

    assert await cli_main.run(_parse(["models", "list", "--json"])) == 0
    wrapped.flush()
    data = buf.getvalue()

    # Sin UnicodeEncodeError: el payload salió como bytes UTF-8 legibles y
    # el JSON sigue siendo parseable para los scripts.
    text = data.decode("utf-8")
    assert "模型-测试-Q4_K_M" in text
    assert any("模型" in m["id"] or "模型" in m.get("path", "")
               for m in json.loads(text))
