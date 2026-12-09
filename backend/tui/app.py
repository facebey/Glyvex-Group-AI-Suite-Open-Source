"""Pantallas del TUI headless (G8 Etapa 2, diseño g8-tui-stage2.md §3).

S1 dashboard (procesos + modelos), S2 detalle de proceso (vitals con
sparklines + tail de log), S3 bench (endpoint + set + progreso + historial).
Todo lo mostrado viene de la API local ya existente vía el SuiteClient del
CLI: cero endpoints nuevos, cero estado local (polling GET, §4).
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

from textual import work
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.screen import ModalScreen, Screen
from textual.widgets import (
    Button,
    DataTable,
    Footer,
    Input,
    Label,
    ListItem,
    ListView,
    Static,
)

try:  # modo tests/producción plana (backend/ en sys.path, como el resto del repo)
    from cli.client import CliError, SuiteClient
except ImportError:  # modo `python -m backend.tui` desde la raíz del repo
    from backend.cli.client import CliError, SuiteClient

from . import format as fmt
from .format import fmt_size
from .sparkline import fmt_num

# §4: polling GET cada pocos segundos; sin push nuevo por diseño.
POLL_SECONDS = 4.0
DETAIL_POLL_SECONDS = 3.0
LOG_TAIL_LINES = 40
SPARK_WIDTH = 40

# Los bindings son letras sueltas a propósito: DataTable/ListView solo consumen
# flechas y enter, así que no hay conflicto con el foco de las tablas. Enter sí
# lo consume la tabla enfocada: ahí el detalle llega por DataTable.RowSelected.
_CSS = """
Vertical#process-panel { width: 3fr; }
Vertical#model-panel { width: 2fr; }
Static#status { height: 1; }
Static.panel-title { height: 1; text-style: bold; }
"""


def _error_text(exc: Exception) -> str:
    return f"backend: ERROR — {exc}"


class LaunchDialog(ModalScreen[dict[str, Any] | None]):
    """Selector de modelo + flags mínimos, espejo de `suite launch` (§3).
    Solo llama_server local: external requiere host/api-key y no es el caso
    de uso SSH/headless de esta etapa (se sigue lanzando por CLI/GUI)."""

    DEFAULT_CSS = """
    LaunchDialog { align: center middle; }
    LaunchDialog > Vertical { width: 90; height: auto; border: thick $primary; padding: 1 2; }
    LaunchDialog ListView { height: 12; }
    """

    BINDINGS = [Binding("escape", "cancel", "Cancelar")]

    def __init__(self, models: list[dict]) -> None:
        super().__init__()
        self._models = [m for m in models if m.get("compatible_backends")]

    def compose(self) -> ComposeResult:
        with Vertical():
            yield Label("Lanzar modelo (Enter confirma · Esc cancela)")
            items = [
                ListItem(
                    Label(
                        f"{m.get('name') or m.get('id')}  [{m.get('model_kind')}] "
                        f"{fmt_size(m.get('size_gb'))}"
                    )
                )
                for m in self._models
            ]
            yield ListView(*items)
            yield Input(placeholder="n_ctx opcional (Enter en el campo aplica)")

    def action_cancel(self) -> None:
        self.dismiss(None)

    def on_list_view_selected(self, event: ListView.Selected) -> None:
        index = event.list_view.index
        if index is None or not (0 <= index < len(self._models)):
            self.dismiss(None)
            return
        model = self._models[index]
        cfg: dict[str, Any] = {
            "model_id": model.get("id"),
            "backend": "llama_server",
        }
        ctx_text = self.query_one(Input).value.strip()
        if ctx_text:
            try:
                cfg["n_ctx"] = int(ctx_text)
            except ValueError:
                self.notify("n_ctx debe ser un entero.", severity="warning")
                return
        self.dismiss(cfg)


class ProcessDetailScreen(Screen):
    """S2: info del proceso + vitales LLM con sparklines + tail del log."""

    BINDINGS = [Binding("escape", "pop", "Volver")]

    def __init__(self, client: SuiteClient, process: dict) -> None:
        super().__init__()
        self._client = client
        self._process = process

    def compose(self) -> ComposeResult:
        yield Static("", id="detail-info")
        yield Static("", id="detail-vitals")
        yield Static("", id="detail-logs")

    async def on_mount(self) -> None:
        self._render_info()
        await self._refresh_detail()
        self.set_interval(DETAIL_POLL_SECONDS, self._refresh_detail)

    def action_pop(self) -> None:
        self.app.pop_screen()

    def _render_info(self) -> None:
        p = self._process
        lines = [
            f"proceso {p.get('process_id')}  estado={p.get('state')}  "
            f"backend={p.get('backend')}  {p.get('host')}:{p.get('port')}",
            f"modelo: {p.get('model_name') or p.get('model_id')}",
        ]
        command = p.get("command") or []
        if command:
            lines.append("comando: " + " ".join(command))
        for field in ("warning", "deprecation", "error_message"):
            if p.get(field):
                lines.append(f"aviso: {p[field]}")
        self.query_one("#detail-info", Static).update("\n".join(lines))

    async def _refresh_detail(self) -> None:
        pid = self._process.get("process_id")
        try:
            query = await self._client.get(
                "/api/metrics/query",
                params={
                    "process_id": pid,
                    "key": [key for key, _, _ in fmt.VITAL_SERIES],
                },
            )
            self.query_one("#detail-vitals", Static).update(
                "vitals\n" + "\n".join(fmt.vitals_lines(query, SPARK_WIDTH))
            )
        except CliError as exc:
            self.query_one("#detail-vitals", Static).update(_error_text(exc))
        try:
            text = await self._client.get_text(f"/api/launcher/logs/{pid}/file")
            lines = text.splitlines()[-LOG_TAIL_LINES:]
            self.query_one("#detail-logs", Static).update(
                "log (tail)\n" + ("\n".join(lines) if lines else "(sin salida todavía)")
            )
        except CliError as exc:
            self.query_one("#detail-logs", Static).update(_error_text(exc))


class BenchScreen(Screen):
    """S3: endpoint + sets existentes, progreso en vivo, tabla de resultados y
    sparklines del historial. Los reportes HTML siguen pidiéndose por CLI/API."""

    CSS = """
    #bench-left { width: 1fr; }
    #bench-right { width: 2fr; }
    #bench-results { height: 1fr; }
    """

    BINDINGS = [Binding("escape", "pop", "Volver")]

    def __init__(self, client: SuiteClient) -> None:
        super().__init__()
        self._client = client
        self._endpoints: list[dict] = []
        self._sets: list[dict] = []
        # OJO: no llamarlo _running: Screen ya usa ese nombre internamente.
        self._bench_running = False

    def compose(self) -> ComposeResult:
        with Horizontal(id="bench-cols"):
            with Vertical(id="bench-left"):
                yield Label("Endpoint (bench objetivo)")
                yield ListView(id="endpoint-list")
                yield Label("Prompt set")
                yield ListView(id="set-list")
                yield Input(placeholder="prompt ad-hoc (opcional)", id="prompt-input")
                yield Button("Correr", id="run-bench")
                yield Static("", id="bench-progress")
            with Vertical(id="bench-right"):
                yield Static("Resultado", classes="panel-title")
                yield DataTable(id="bench-results")
                yield Static("", id="bench-history")

    async def on_mount(self) -> None:
        self.query_one("#bench-results", DataTable).add_columns(
            "prompt", "t/s", "ttft ms", "tokens", "error"
        )
        await self._load_inputs()
        await self._load_history()

    def action_pop(self) -> None:
        self.app.pop_screen()

    async def _load_inputs(self) -> None:
        try:
            self._endpoints = await self._client.get("/api/chat/endpoints")
            self._sets = await self._client.get("/api/benchmark/sets")
        except CliError as exc:
            self.query_one("#bench-progress", Static).update(_error_text(exc))
            return
        endpoints = self.query_one("#endpoint-list", ListView)
        endpoints.clear()
        for e in self._endpoints:
            endpoints.append(
                ListItem(Label(f"{e.get('url')}  [{e.get('status')}]"))
            )
        sets = self.query_one("#set-list", ListView)
        sets.clear()
        for s in self._sets:
            sets.append(ListItem(Label(f"{s.get('id')}  ({s.get('prompt_count')} prompts)")))

    async def _load_history(self) -> None:
        try:
            entries = await self._client.get("/api/benchmark/history")
        except CliError as exc:
            self.query_one("#bench-history", Static).update(_error_text(exc))
            return
        self.query_one("#bench-history", Static).update(
            "historial\n" + "\n".join(fmt.bench_history_lines(entries, SPARK_WIDTH))
        )

    async def on_button_pressed(self, event: Button.Pressed) -> None:
        if event.button.id != "run-bench":
            return
        if self._bench_running:
            self.notify("Ya hay un run en curso.", severity="warning")
            return
        endpoint_index = self.query_one("#endpoint-list", ListView).index
        if endpoint_index is None or not (0 <= endpoint_index < len(self._endpoints)):
            self.notify("Selecciona un endpoint.", severity="warning")
            return
        cfg: dict[str, Any] = {
            "endpoint": self._endpoints[endpoint_index].get("url"),
            "api_key": "",
            "sets": [],
        }
        sets_index = self.query_one("#set-list", ListView).index
        if sets_index is not None and 0 <= sets_index < len(self._sets):
            cfg["sets"].append(self._sets[sets_index].get("id"))
        prompt = self.query_one("#prompt-input", Input).value.strip()
        if prompt:
            # Espejo del set efímero `cli-*` de la CLI: el backend exige sets
            # no vacío; el id tui-* queda visible en el run.
            ephemeral_id = f"tui-{uuid.uuid4().hex[:8]}"
            await self._client.post(
                "/api/benchmark/sets",
                {
                    "id": ephemeral_id,
                    "name": f"TUI {ephemeral_id}",
                    "description": "Prompt único creado desde el TUI",
                    "prompts": [{
                        "id": f"{ephemeral_id}-1",
                        "title": "TUI prompt",
                        "prompt": prompt,
                        "category": "tui",
                    }],
                },
            )
            cfg["sets"].append(ephemeral_id)
        if not cfg["sets"]:
            self.notify("Selecciona un set o escribe un prompt.", severity="warning")
            return
        self._run_bench(cfg)

    @work(exclusive=True)
    async def _run_bench(self, cfg: dict[str, Any]) -> None:
        self._bench_running = True
        progress = self.query_one("#bench-progress", Static)
        try:
            try:
                run = await self._client.post("/api/benchmark/run", cfg)
                while run.get("status") == "running":
                    progress.update(
                        f"run {run.get('run_id')}: "
                        f"{len(run.get('results') or [])} resultados parciales…"
                    )
                    await asyncio.sleep(1.0)
                    run = await self._client.get(
                        f"/api/benchmark/run/{run.get('run_id')}", timeout=None
                    )
                if run.get("error"):
                    progress.update(f"run {run.get('run_id')}: error — {run['error']}")
                else:
                    summary = run.get("summary") or {}
                    progress.update(
                        f"run {run.get('run_id')}: {run.get('status')} "
                        f"prompts={summary.get('total_prompts', 0)} "
                        f"avg={summary.get('avg_tps', 0)} t/s"
                    )
            except CliError as exc:
                progress.update(_error_text(exc))
                return
            results = run.get("results") or await self._client.get(
                f"/api/benchmark/run/{run.get('run_id')}/results"
            )
            table = self.query_one("#bench-results", DataTable)
            table.clear()
            for r in results:
                m = r.get("metrics") or {}
                table.add_row(
                    (r.get("prompt_title") or r.get("prompt_id") or "")[:40],
                    fmt_num(m.get("tps"), "t/s"),
                    f"{m.get('ttft_ms', 0):.0f}",
                    str(m.get("tokens_generated", 0)),
                    r.get("error") or "",
                )
            await self._load_history()
        finally:
            self._bench_running = False


class SuiteTUI(App[None]):
    """Panel vivo S1 (estilo btop): procesos con estado + inventario de
    modelos, con las mismas reglas del CLI: cliente HTTP más, cero endpoints
    nuevos, misma resolución de base_url y códigos de error (§2/§3)."""

    TITLE = "Glyvex-AI-Suite"

    CSS = _CSS

    BINDINGS = [
        Binding("q", "quit", "Salir"),
        Binding("r", "refresh", "Refrescar"),
        Binding("l", "open_launch", "Lanzar"),
        Binding("s", "stop_selected", "Stop"),
        Binding("A", "stop_all", "Stop todo"),
        Binding("enter", "show_detail", "Detalle"),
        Binding("b", "open_bench", "Bench"),
    ]

    def __init__(self, client: SuiteClient, base_url: str, health: dict | None = None) -> None:
        super().__init__()
        self._client = client
        self._base_url = base_url
        self._health = health or {}
        self._processes: list[dict] = []
        self._models: list[dict] = []

    def compose(self) -> ComposeResult:
        yield Static("", id="status")
        with Horizontal():
            with Vertical(id="process-panel"):
                yield Static(
                    "Procesos (l lanzar · s stop · A todos · Enter detalle)",
                    id="process-title",
                    classes="panel-title",
                )
                yield DataTable(id="process-table", cursor_type="row")
            with Vertical(id="model-panel"):
                yield Static("Modelos", id="model-title", classes="panel-title")
                yield DataTable(id="model-table")
        yield Footer()

    async def on_mount(self) -> None:
        self.query_one("#process-table", DataTable).add_columns(
            "id", "estado", "modelo", "endpoint", "carga"
        )
        self.query_one("#model-table", DataTable).add_columns(
            "id", "kind", "tamaño", "lanzable", "nombre"
        )
        if self._health:
            self.query_one("#status", Static).update(
                fmt.status_line(self._base_url, self._health, None)
            )
        await self._refresh_data()
        self.set_interval(POLL_SECONDS, self._refresh_data)

    async def _refresh_data(self) -> None:
        try:
            self._health = await self._client.get("/api/health")
            self._processes = await self._client.get("/api/launcher/status")
            self._models = await self._client.get("/api/models")
        except CliError as exc:
            self.query_one("#status", Static).update(_error_text(exc))
            return
        try:
            backend_info = await self._client.get("/api/launcher/backend-info")
        except CliError:
            # La línea de runtime no debe vaciar el panel: status_line la
            # reporta "sin datos" igual que render.doctor_text en la CLI.
            backend_info = None
        self.query_one("#status", Static).update(
            fmt.status_line(self._base_url, self._health, backend_info)
        )
        table = self.query_one("#process-table", DataTable)
        table.clear()
        for p in self._processes:
            table.add_row(*fmt.process_row(p))
        table = self.query_one("#model-table", DataTable)
        table.clear()
        for m in self._models:
            table.add_row(*fmt.model_row(m))

    async def action_refresh(self) -> None:
        await self._refresh_data()

    def _selected_process(self) -> dict | None:
        table = self.query_one("#process-table", DataTable)
        row = table.cursor_row
        if 0 <= row < len(self._processes):
            return self._processes[row]
        return None

    def on_data_table_row_selected(self, event: DataTable.RowSelected) -> None:
        # Con la tabla de procesos enfocada, Enter lo consume DataTable y no
        # llega el binding: el detalle entra por este mensaje.
        if event.data_table.id == "process-table":
            self.action_show_detail()

    def action_open_launch(self) -> None:
        self.push_screen(LaunchDialog(self._models), self._on_launch_result)

    def _on_launch_result(self, cfg: dict[str, Any] | None) -> None:
        if not cfg:
            return
        self._do_launch(cfg)

    @work(exclusive=True)
    async def _do_launch(self, cfg: dict[str, Any]) -> None:
        try:
            info = await self._client.post("/api/launcher/launch", cfg)
            self.notify(f"lanzado {info.get('process_id')} ({info.get('state')})")
        except CliError as exc:
            self.notify(str(exc), severity="error")
        await self._refresh_data()

    def action_stop_selected(self) -> None:
        process = self._selected_process()
        if not process:
            self.notify("No hay proceso seleccionado.", severity="warning")
            return
        self._do_stop([process.get("process_id")])

    def action_stop_all(self) -> None:
        ids = [p.get("process_id") for p in self._processes]
        if not ids:
            self.notify("No hay procesos que detener.", severity="warning")
            return
        self._do_stop(ids)

    @work(exclusive=True)
    async def _do_stop(self, ids: list[str]) -> None:
        try:
            for pid in ids:
                await self._client.post(f"/api/launcher/stop/{pid}")
            self.notify(f"detenido: {', '.join(str(i)[:8] for i in ids)}")
        except CliError as exc:
            self.notify(str(exc), severity="error")
        await self._refresh_data()

    def action_show_detail(self) -> None:
        process = self._selected_process()
        if not process:
            self.notify("Selecciona un proceso en la tabla.", severity="warning")
            return
        self.push_screen(ProcessDetailScreen(self._client, process))

    def action_open_bench(self) -> None:
        self.push_screen(BenchScreen(self._client))
