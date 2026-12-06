"""Salida de texto simple del CLI (G8 Etapa 1).

Texto plano legible, sin tablas bonitas ni colores: eso es la Etapa 2 (TUI).
Con --json cada comando imprime la respuesta cruda de la API, parseable por
scripts. Estas funciones son puras: reciben los datos ya traídos por el comando
y NUNCA tocan la red.
"""

from __future__ import annotations

import json
from typing import Any


def output_json(data: Any) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def _fmt_size(gb: float | None) -> str:
    return f"{gb:.2f} GB" if isinstance(gb, (int, float)) else "-"


def doctor_text(base_url: str, health: dict, backend_info: Any, hardware: Any) -> None:
    """Diagnóstico rápido (§1): backend accesible + runtime pinneado + hardware.
    backend_info/hardware pueden ser None (el endpoint falló) y se reporta tal cual."""
    print(f"backend: OK en {base_url} (Suite v{health.get('version', '?')})")
    if isinstance(backend_info, dict):
        build = backend_info.get("build") or "?"
        probed = "probe OK" if backend_info.get("probed") else "probe FALLÓ (no se filtran flags)"
        print(f"runtime: {build} ({probed})")
        print(f"  binario: {backend_info.get('path', '?')}")
    else:
        print("runtime: sin datos (backend-info no disponible)")
    if isinstance(hardware, dict):
        cpu = hardware.get("cpu") or {}
        gpus = hardware.get("gpus") or []
        ram = hardware.get("ram") or {}
        # str(): un vendor no-string de una sonda degradada no debe reventar doctor.
        vendor = str(cpu.get("vendor") or "").title()
        cpu_name = cpu.get("model") or ("CPU " + vendor if vendor else "CPU ?")
        print(f"hardware: {cpu_name}"
              + (f" ({cpu.get('physical_cores')}c/{cpu.get('logical_cores', '?')}t)"
                 if cpu.get("logical_cores") else ""))
        if ram.get("total_mb"):
            print(f"  RAM: {ram['total_mb'] / 1024:.0f} GB")
        for g in gpus:
            vram = g.get("vram_total_mb")
            print(f"  GPU: {g.get('name', 'GPU ?')} [{g.get('vendor', '?')}]"
                  + (f" ({vram / 1024:.1f} GB VRAM)" if vram else ""))
        if hardware.get("degraded"):
            print(f"  sondas sin datos: {', '.join(hardware['degraded'])}")
    else:
        print("hardware: sin datos (no disponible)")


def models_list(models: list[dict], kind_filter: str | None) -> None:
    # El filtro ya lo aplicó el comando; kind_filter solo ajusta el mensaje.
    rows = list(models)
    if not rows:
        print("No hay modelos en el inventario (correc primero: suite models scan).")
        return
    print(f"{'ID':<34} {'KIND':<8} {'SIZE':>9}  {'LANZABLE':<9} NOMBRE")
    for m in rows:
        lanzable = "si" if m.get("compatible_backends") else "no"
        print(
            f"{m.get('id', '')[:34]:<34} {m.get('model_kind', '?'):<8} "
            f"{_fmt_size(m.get('size_gb')):>9}  {lanzable:<9} {m.get('name', '')}"
        )


def models_scan_summary(events: list[dict]) -> None:
    for ev in events:
        if ev.get("status") == "scanning":
            print(f"escaneando {ev.get('dir')}: +{ev.get('found', 0)} "
                  f"(acumulado {ev.get('total_so_far', 0)})")
    last = events[-1] if events else {}
    if last.get("status") == "complete":
        print(f"scan completo: total={last.get('total')} nuevos={last.get('new')} "
              f"removidos={last.get('removed')} ({last.get('duration_s')} s)")
    else:
        print("scan interrumpido: el backend no envío el evento complete.")


def process_brief(p: dict) -> None:
    line = (
        f"{p.get('process_id')}  {p.get('state')}  {p.get('backend')}  "
        f"{p.get('model_name') or p.get('model_id')}  {p.get('host')}:{p.get('port')}"
    )
    if p.get("pid"):
        line += f"  pid={p['pid']}"
    print(line)
    for field in ("warning", "deprecation", "error_message"):
        if p.get(field):
            print(f"  aviso: {p[field]}")


def status_list(processes: list[dict]) -> None:
    if not processes:
        print("No hay procesos de lanzamiento.")
        return
    for p in processes:
        process_brief(p)


def preview_text(preview: dict) -> None:
    cmd = preview.get("command") or []
    print(" ".join(cmd) if cmd else "(sin comando local: servidor externo)")
    dropped = preview.get("dropped") or []
    if dropped:
        print(f"flags descartados por esta build: {', '.join(dropped)}")
    if preview.get("build"):
        print(f"build: {preview['build']} (probe {'OK' if preview.get('probed') else 'sin probe'})")


def endpoints_list(endpoints: list[dict]) -> None:
    if not endpoints:
        print("No hay servidores adoptados (Launcher → Servidor externo).")
        return
    for e in endpoints:
        state = "OK" if e.get("status") == "ok" else "error"
        origin = e.get("backend") or "?"
        public = "  [fuera de tu red]" if e.get("public") else ""
        print(f"{e.get('name')}  {e.get('url')}  {state}  backend={origin}{public}")


def logs_lines(lines: list[str]) -> None:
    for line in lines:
        print(line)


def bench_summary(run: dict) -> None:
    summary = run.get("summary") or {}
    print(f"run {run.get('run_id')}  estado={run.get('status')}")
    cfg = run.get("config") or {}
    print(f"  endpoint={cfg.get('endpoint')}  model={cfg.get('model_name') or '-'}  "
          f"sets={','.join(cfg.get('sets', []))}")
    if run.get("error"):
        print(f"  error: {run['error']}")
    if summary:
        print(f"  prompts={summary.get('total_prompts')} ok={summary.get('completed')} "
              f"errors={summary.get('errors')}")
        print(f"  avg {summary.get('avg_tps', 0):.1f} t/s  ttft {summary.get('avg_ttft_ms', 0):.0f} ms  "
              f"duración {summary.get('total_duration_s', 0):.1f} s")


def bench_results(results: list[dict]) -> None:
    print(f"{'PROMPT':<42} {'T/S':>7} {'TTFT_MS':>8} {'TOKENS':>7} ERR")
    for r in results:
        metrics = r.get("metrics") or {}
        err = r.get("error") or ""
        title = (r.get("prompt_title") or r.get("prompt_id") or "")[:42]
        print(
            f"{title:<42} {metrics.get('tps', 0):>7.1f} {metrics.get('ttft_ms', 0):>8.0f} "
            f"{metrics.get('tokens_generated', 0):>7} {err}"
        )


def history_list(entries: list[dict]) -> None:
    if not entries:
        print("No hay runs de benchmark guardados.")
        return
    for h in entries:
        summary = h.get("summary") or {}
        tps = f"  avg={summary.get('avg_tps'):.1f} t/s" if summary.get("avg_tps") else ""
        print(f"{h.get('run_id')}  {h.get('started_at')}  {h.get('status')}{tps}")
