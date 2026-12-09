"""Filas y líneas de texto del TUI (G8 Etapa 2).

Puras: reciben los datos ya traídos por la pantalla y NUNCA tocan la red
(mismo patrón que cli/render.py en la Etapa 1). Los nombres de columnas van
aquí, no en los widgets, para que los tests verifiquen la tabla sin Textual.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from .sparkline import fmt_num, sparkline

# Series LLM que dibuja la pantalla de detalle (S2). Son las mismas que consume
# ServerVitalsStrip en la GUI: el TUI no inventa métricas (design §3).
VITAL_SERIES: list[tuple[str, str, str]] = [
    ("llm.tg_tps", "tg", "t/s"),
    ("llm.pp_tps", "pp", "t/s"),
    ("llm.ctx_used", "ctx", "tok"),
    ("llm.ctx_pct", "ctx%", "%"),
    ("llm.requests_processing", "req", ""),
    ("llm.cache_hit_pct", "cache", "%"),
]


def fmt_size(gb: Any) -> str:
    return f"{gb:.2f} GB" if isinstance(gb, (int, float)) else "-"


def _uptime(started_at: str | None) -> str:
    if not started_at:
        return "-"
    try:
        started = datetime.fromisoformat(started_at)
        if started.tzinfo is None:
            started = started.replace(tzinfo=timezone.utc)
        delta = (datetime.now(timezone.utc) - started).total_seconds()
    except ValueError:
        return "-"
    if delta < 0:
        return "-"
    minutes = int(delta // 60)
    if minutes < 60:
        return f"{minutes}m"
    return f"{minutes // 60}h{minutes % 60:02d}"


def status_line(base_url: str, health: dict, backend_info: Any) -> str:
    """Una línea de estado tipo doctor (S1 header). backend_info puede None:
    se reporta tal cual, igual que render.doctor_text en la CLI."""
    version = health.get("version", "?")
    parts = [f"backend OK {base_url} · Suite v{version}"]
    if isinstance(backend_info, dict):
        build = backend_info.get("build")
        if build:
            parts.append(f"runtime {build}")
    else:
        parts.append("runtime: sin datos")
    return "  ".join(parts)


def process_row(p: dict) -> tuple[str, ...]:
    load = p.get("load_stats") or {}
    gpu_layers = load.get("gpu_layers")
    total_layers = load.get("total_layers")
    carga = f"{gpu_layers}/{total_layers} capas" if gpu_layers is not None else "-"
    return (
        (p.get("process_id") or "")[:8],
        str(p.get("state", "?")),
        p.get("model_name") or p.get("model_id") or "?",
        f"{p.get('host')}:{p.get('port')}",
        f"up {_uptime(p.get('started_at'))} · {carga}",
    )


def model_row(m: dict) -> tuple[str, ...]:
    return (
        (m.get("id") or "")[:24],
        str(m.get("model_kind", "?")),
        fmt_size(m.get("size_gb")),
        "si" if m.get("compatible_backends") else "no",
        m.get("name") or "",
    )


def vitals_lines(query_response: dict, width: int = 40) -> list[str]:
    """Convierte la respuesta de /api/metrics/query en una línea por serie:
    último valor + sparkline del rango. enabled=False (store apagado) o serie
    vacía se reportan explícitamente — nunca se finge un cero."""
    if not query_response.get("enabled"):
        return ["métricas: el backend no tiene el store de histórico activo"]
    series = query_response.get("series") or {}
    lines: list[str] = []
    for key, label, unit in VITAL_SERIES:
        points = series.get(key) or []
        values = [p.get("avg") for p in points if isinstance(p, dict)]
        if not values:
            lines.append(f"{label:<6} sin datos")
            continue
        lines.append(
            f"{label:<6} {fmt_num(values[-1], unit):>10}  {sparkline(values, width)}"
        )
    return lines


def bench_history_lines(entries: list[dict], width: int = 40) -> list[str]:
    """Historial de runs con sparkline del avg_tps en orden temporal (history
    devuelve lo más nuevo primero; para una tendencia se invierte)."""
    if not entries:
        return ["sin runs de benchmark guardados"]
    ordered = list(reversed(entries))
    tps = [
        (e.get("summary") or {}).get("avg_tps")
        for e in ordered
        if isinstance((e.get("summary") or {}).get("avg_tps"), (int, float))
    ]
    n = len(ordered)
    header = f"{n} runs" + (f" · avg_tps {sparkline(tps, width)}" if tps else "")
    lines = [header]
    for e in ordered[-10:]:
        summary = e.get("summary") or {}
        t = f"  avg={summary['avg_tps']:.1f} t/s" if summary.get("avg_tps") else ""
        lines.append(f"{(e.get('run_id') or '')[:8]}  {e.get('started_at')}  {e.get('status')}{t}")
    return lines
