"""Tests del TUI headless G8 Etapa 2 (backend/tui/).

Dos niveles, ambos sin terminal real ni red real (regla de tests del repo):
- funciones puras (sparklines, filas de tabla, líneas de vitales/historial);
- la app de Textual con app.run_test()/Pilot y un cliente fake que devuelve
  los mismos shapes que la API (verificados contra los endpoints reales).
La integración con la app ASGI real se prueba en modo vacío (health + tablas
sin filas) — el launch/stop/bench reales con binarios ya están cubiertos por
test_cli.py/test_launcher.py contra los mismos endpoints.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

# El TUI tiene su propia dependencia opcional (requirements-tui.txt). En CI,
# que instala requirements-dev.lock.txt sin textual, el módulo se salta entero
# por diseño: el binario empaquetado del TUI está pospuesto.
pytest.importorskip("textual", reason="dependencia opcional del TUI (requirements-tui.txt)")

import httpx
from textual.widgets import DataTable, Input, ListView, Static

import tui.__main__ as tui_main
import tui.app as tui_app
from cli.client import BackendUnreachable, SuiteClient
from tui import format as fmt
from tui.app import BenchScreen, LaunchDialog, ProcessDetailScreen, SuiteTUI
from tui.sparkline import BLOCKS, fmt_num, sparkline

PROJECT_ROOT = Path(__file__).resolve().parents[1]

FAKE_PROCESS = {
    "process_id": "proc-12345678-90ab",
    "model_id": "model-1",
    "model_name": "Test Model 7B",
    "backend": "llama_server",
    "state": "running",
    "pid": 4242,
    "host": "127.0.0.1",
    "port": 8080,
    "started_at": "2026-12-07T00:00:00+00:00",
    "launch_config": {},
    "command": ["llama-server", "--model", "m.gguf"],
    "load_stats": {"gpu_layers": 32, "total_layers": 32},
}

FAKE_MODEL = {
    "id": "model-1",
    "name": "Test Model 7B",
    "model_kind": "llm",
    "size_gb": 4.2,
    "compatible_backends": ["llama_server"],
}


class FakeClient:
    """SuiteClient de mentira con los shapes reales de la API. Registra las
    llamadas para verificar qué endpoint tocó cada pantalla."""

    def __init__(self, **overrides) -> None:
        self.base_url = "http://testserver"
        self.calls: list[tuple[str, str]] = []
        self.data = {
            "get": {
                "/api/health": {"status": "ok", "version": "0.20.0-test"},
                "/api/launcher/backend-info": {"build": "b13019"},
                "/api/launcher/status": [dict(FAKE_PROCESS)],
                "/api/models": [dict(FAKE_MODEL)],
                "/api/chat/endpoints": [
                    {"name": "local", "url": "http://127.0.0.1:8080", "status": "ok"},
                ],
                "/api/benchmark/sets": [
                    {"id": "base", "name": "Base", "prompt_count": 5},
                ],
                "/api/benchmark/history": [],
                "/api/metrics/query": {"enabled": True, "series": {
                    "llm.tg_tps": [
                        {"t": 1, "avg": 1.0, "min": 1.0, "max": 1.0},
                        {"t": 2, "avg": 9.0, "min": 9.0, "max": 9.0},
                    ],
                }},
            },
            "get_text": {"/api/launcher/logs/proc-12345678-90ab/file": "load ok\nslot 0 prompt"},
            "post": {},
        }
        for key, value in overrides.items():
            self.data[key] = value

    async def get(self, path, params=None, timeout=None):
        self.calls.append(("GET", path))
        return self.data["get"][path.split("?")[0]]

    async def get_text(self, path, timeout=None):
        self.calls.append(("GET", path))
        return self.data["get_text"][path.split("?")[0]]

    async def post(self, path, json_body=None):
        self.calls.append(("POST", path))
        # default: un run completo y terminado (mismo shape que el backend)
        return self.data["post"].get(
            path,
            {"run_id": "r-1", "status": "completed", "results": [], "summary": {}},
        )


def _tui(fake: FakeClient | None = None) -> SuiteTUI:
    app = SuiteTUI(SuiteClient("http://testserver"), "http://testserver")
    app._client = fake or FakeClient()
    return app


# --------------------------------------------------------------------------
# empaquetado y códigos de salida (§2/§3 heredados del CLI)
# --------------------------------------------------------------------------


def test_tui_runs_as_module_from_repo_root():
    res = subprocess.run(
        [sys.executable, "-m", "backend.tui", "--help"],
        cwd=str(PROJECT_ROOT), capture_output=True, text=True, timeout=120,
    )
    assert res.returncode == 0
    assert "--base-url" in res.stdout


def test_preflight_unreachable_exit3(monkeypatch, capsys):
    monkeypatch.setattr(
        tui_main, "_client", lambda args: SuiteClient("http://127.0.0.1:1")
    )
    assert tui_main.main([]) == 3
    assert "NO ACCESIBLE" in capsys.readouterr().err


def test_resolve_base_url_es_compartido_con_el_cli():
    # El TUI no redefine la resolución: reusa la función del CLI (diseño §2).
    from cli.client import resolve_base_url
    assert tui_main.resolve_base_url is resolve_base_url


# --------------------------------------------------------------------------
# sparklines y formato (puro)
# --------------------------------------------------------------------------


def test_sparkline_vacia_y_plana():
    assert sparkline([]) == ""
    assert sparkline([None, "x"]) == ""
    assert sparkline([5, 5, 5]) == BLOCKS[1] * 3


def test_sparkline_monotona_y_recorte():
    rising = sparkline([0, 1, 2, 3])
    assert rising[0] == BLOCKS[0] and rising[-1] == BLOCKS[-1]
    cut = sparkline(list(range(1000)), width=30)
    assert len(cut) == 30
    # el muestreo equidistante conserva primer y último punto
    assert cut[0] == BLOCKS[0] and cut[-1] == BLOCKS[-1]


def test_fmt_num():
    assert fmt_num(None) == "-"
    assert fmt_num("x") == "-"
    assert fmt_num(1234, "t/s") == "1.2k t/s"
    assert fmt_num(12.0) == "12"


def test_process_row_y_model_row():
    row = fmt.process_row(FAKE_PROCESS)
    assert row[0] == "proc-123"
    assert row[1] == "running"
    assert "Test Model 7B" in row[2]
    assert row[3] == "127.0.0.1:8080"
    assert "32/32 capas" in row[4]
    mrow = fmt.model_row(FAKE_MODEL)
    assert mrow[1] == "llm"
    assert mrow[2] == "4.20 GB"
    assert mrow[3] == "si"


def test_process_row_sin_load_stats():
    row = fmt.process_row({**FAKE_PROCESS, "load_stats": None, "started_at": None})
    assert row[4].endswith("-")


def test_vitals_lines():
    lines = fmt.vitals_lines({"enabled": True, "series": {
        "llm.tg_tps": [{"avg": 1.0}, {"avg": 9.0}],
    }})
    tg = next(line for line in lines if line.startswith("tg"))
    assert "9" in tg and any(b in tg for b in BLOCKS)
    assert any("sin datos" in line for line in lines)  # el resto de las series
    assert fmt.vitals_lines({"enabled": False, "series": {}})[0].startswith("métricas")


def test_bench_history_lines():
    assert fmt.bench_history_lines([])[0] == "sin runs de benchmark guardados"
    entries = [
        {"run_id": f"r-{i}", "started_at": f"2026-12-0{i}", "status": "completed",
         "summary": {"avg_tps": 10.0 + i}}
        for i in range(3)
    ]
    lines = fmt.bench_history_lines(entries)
    assert lines[0].startswith("3 runs") and any(b in lines[0] for b in BLOCKS)
    assert lines[-1].startswith("r-0")  # history viene newest-first: invierte


# --------------------------------------------------------------------------
# app S1 con Textual (run_test/Pilot, sin terminal real)
# --------------------------------------------------------------------------


async def test_dashboard_rendera_procesos_y_modelos():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        status = app.query_one("#status", Static).render().plain
        assert "backend OK" in status
        assert "b13019" in status  # runtime del backend-info
        ptable = app.query_one("#process-table", DataTable)
        mtable = app.query_one("#model-table", DataTable)
        assert ptable.row_count == 1
        assert mtable.row_count == 1
        assert app._processes[0]["process_id"] == FAKE_PROCESS["process_id"]


async def test_q_sale_y_r_refresca():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("r")
        await pilot.pause()
        assert app._client.calls.count(("GET", "/api/launcher/status")) >= 2
        await pilot.press("q")


async def test_stop_sin_seleccion_no_lanza_nada():
    fake = FakeClient(**{"get": {"/api/launcher/status": [], "/api/models": [],
                                "/api/health": {"status": "ok", "version": "t"},
                                "/api/launcher/backend-info": {}}})
    app = _tui(fake)
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("s")
        await pilot.pause()
        assert not any(call[0] == "POST" for call in fake.calls)
        await pilot.press("q")


async def test_launch_dialog_espeja_suite_launch():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("l")
        await pilot.pause()
        dialog = app.screen
        assert isinstance(dialog, LaunchDialog)
        dialog.query_one(ListView).focus()
        await pilot.press("enter")  # confirma el modelo resaltado
        await pilot.pause()
        posts = [c for c in app._client.calls if c[0] == "POST"]
        assert posts == [("POST", "/api/launcher/launch")]
        await pilot.press("q")


async def test_launch_dialog_esc_cancela():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("l")
        await pilot.pause()
        await pilot.press("escape")
        await pilot.pause()
        assert not isinstance(app.screen, LaunchDialog)
        assert not any(c[0] == "POST" for c in app._client.calls)
        await pilot.press("q")


async def test_detalle_enter_abre_s2_y_esc_vuelve():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        app.query_one("#process-table", DataTable).focus()
        await pilot.press("enter")  # DataTable.RowSelected -> detalle
        await pilot.pause()
        detail = app.screen
        assert isinstance(detail, ProcessDetailScreen)
        vitals = detail.query_one("#detail-vitals", Static).render().plain
        assert "tg" in vitals and any(b in vitals for b in BLOCKS)
        assert "load ok" in detail.query_one("#detail-logs", Static).render().plain
        await pilot.press("escape")
        await pilot.pause()
        assert len(app.screen_stack) == 1  # de vuelta al dashboard
        await pilot.press("q")


async def test_bench_abre_s3_con_endpoints_y_sets():
    app = _tui()
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("b")
        await pilot.pause()
        bench = app.screen
        assert isinstance(bench, BenchScreen)
        endpoints = bench.query_one("#endpoint-list", ListView)
        sets = bench.query_one("#set-list", ListView)
        assert len(endpoints.children) == 1
        assert len(sets.children) == 1
        await pilot.press("escape")
        await pilot.pause()
        await pilot.press("q")


async def test_bench_run_usa_endpointsexistentes_y_cierra():
    fake = FakeClient(**{"post": {
        "/api/benchmark/run": {"run_id": "r-9", "status": "completed",
                              "summary": {"total_prompts": 1},
                              "results": [{"prompt_title": "p1",
                                           "metrics": {"tps": 12.5, "ttft_ms": 100,
                                                       "tokens_generated": 20}}]},
    }})
    app = _tui(fake)
    async with app.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        await pilot.press("b")
        await pilot.pause()
        bench = app.screen
        bench.query_one("#endpoint-list", ListView).index = 0
        bench.query_one("#set-list", ListView).index = 0
        await pilot.pause()
        bench.query_one("#run-bench").press()
        await pilot.pause()
        posts = [c[1] for c in fake.calls if c[0] == "POST"]
        assert posts == ["/api/benchmark/run"]
        table = bench.query_one("#bench-results", DataTable)
        assert table.row_count == 1
        await pilot.press("escape")
        await pilot.pause()
        await pilot.press("q")


# --------------------------------------------------------------------------
# integración mínima con la app ASGI real (sin binarios, sin GPU)
# --------------------------------------------------------------------------


async def test_dashboard_con_app_asgi_real_vacio(app):
    tui = SuiteTUI(
        SuiteClient("http://testserver", transport=httpx.ASGITransport(app=app)),
        "http://testserver",
    )
    async with tui.run_test(size=(140, 40)) as pilot:
        await pilot.pause()
        # sin runtime instalado en el fixture: backend-info responde 400 y el
        # panel debe seguir mostrando el inventario, no vaciarse
        status = tui.query_one("#status", Static).render().plain
        assert "backend OK" in status
        assert "sin datos" in status
        # inventory vacío: tablas presentes, cero filas (el estado vacío se
        # pinta igual que el CLI, sin inventar ceros)
        assert tui.query_one("#process-table", DataTable).row_count == 0
        assert tui.query_one("#model-table", DataTable).row_count == 0
        await pilot.press("q")
