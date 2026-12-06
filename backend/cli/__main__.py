"""CLI headless de la Suite — G8 Etapa 1 (Files/Docs/design/g8-cli-headless.md).

Uso: `python -m backend.cli <comando>` desde la raíz del repo (el CLI es un
cliente HTTP más: no importa el backend). Exit codes (§3): 0 OK, 2 petición
fallida (error de la API —se imprime su detail— o argumento faltante), 3
backend inaccesible (sugiere `suite doctor`); argparse también usa 2 para
errores de sintaxis del comando.

Etapa 1: superficie mínima contra endpoints existentes. Etapa 2 (TUI Textual)
no está acá. Chat conversacional, edición de config y monitoreo fino quedan
fuera de alcance por diseño.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import shlex
import sys
import uuid
from typing import Any

from .client import (
    ApiError,
    BackendUnreachable,
    CliError,
    SuiteClient,
    resolve_base_url,
)
from . import render

POLL_INTERVAL_S = 1.0


def _configure_streams() -> None:
    """Robustez de codepage en Windows (bug hallado en el smoke 0.18.0).

    Al pipar o redirigir stdout/stderr, Python usa la codepage ANSI del
    sistema (p. ej. cp1252) y el primer carácter no Latin-1 de los datos —
    descripciones chinas de la metadata GGUF, nombres de modelo CJK— hace
    explotar un UnicodeEncodeError que mata el comando. La consola
    interactiva real no pasa por ese codec (la API de consola de Windows es
    Unicode), así que forzar UTF-8 solo mejora el pipe (bytes limpios para
    archivos y scripts; la visualización depende de la codepage del terminal,
    igual que con cualquier programa) y errors='replace' garantiza que ningún
    carácter raro rompe nunca la CLI. Idempotente: se llama en main() y en
    run()."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, OSError, ValueError):
            pass


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------

def _api_key_from_env(name: str | None) -> str:
    if not name:
        return ""
    value = os.environ.get(name, "")
    if not value:
        raise CliError(f"La variable de entorno {name} no está definida.")
    return value


def _add_common(sub: argparse.ArgumentParser) -> None:
    # §1: todos los comandos aceptan --json; §2: la resolución de base_url.
    sub.add_argument("--base-url", help="URL del backend (default: ver docs CLI)")
    sub.add_argument("--json", action="store_true", help="salida JSON cruda para scripts")


def _client(args: argparse.Namespace) -> SuiteClient:
    return SuiteClient(resolve_base_url(args.base_url))


async def _pick_endpoint(client: SuiteClient, explicit: str | None, api_key: str) -> tuple[str, str]:
    """Resuelve (endpoint, api_key) para bench: --endpoint explícito gana; si no,
    el único endpoint adoptado/corriendo (misma fuente que el front)."""
    if explicit:
        return explicit, api_key
    endpoints = await client.get("/api/chat/endpoints")
    usable = [e for e in endpoints if e.get("status") == "ok"]
    if len(usable) == 1:
        e = usable[0]
        return e["url"], api_key or e.get("api_key") or ""
    if not usable:
        raise CliError(
            "No hay servidores disponibles para bench. Lanza un modelo "
            "(suite launch) o usa --endpoint URL."
        )
    names = ", ".join(e.get("name", e.get("url", "?")) for e in usable)
    raise CliError(f"Hay varios servidores activos ({names}): indica --endpoint URL.")


# --------------------------------------------------------------------------
# comandos (§1: mapeo 1:1 a endpoints existentes)
# --------------------------------------------------------------------------

async def cmd_doctor(client: SuiteClient, args: argparse.Namespace) -> int:
    try:
        health = await client.get("/api/health")
    except BackendUnreachable as exc:
        if args.json:
            render.output_json({"backend": client.base_url, "error": str(exc)})
        else:
            print(f"backend: NO ACCESIBLE en {client.base_url}")
            print(str(exc))
        return 3
    backend_info = None
    hardware = None
    try:
        backend_info = await client.get("/api/launcher/backend-info")
    except CliError:
        pass
    try:
        hardware = await client.get("/api/hardware")
    except CliError:
        pass
    if args.json:
        render.output_json({"health": health, "backend_info": backend_info, "hardware": hardware})
    else:
        render.doctor_text(client.base_url, health, backend_info, hardware)
    return 0


async def cmd_models_list(client: SuiteClient, args: argparse.Namespace) -> int:
    models = await client.get("/api/models")
    # Filtro client-side: el endpoint no ofrece filtro por kind (cero endpoints
    # nuevos por diseño). Se aplica ANTES de la salida, texto o --json.
    if args.kind:
        models = [m for m in models if m.get("model_kind") == args.kind]
    if args.json:
        render.output_json(models)
    else:
        render.models_list(models, args.kind)
    return 0


async def cmd_models_scan(client: SuiteClient, args: argparse.Namespace) -> int:
    # --dir pasa al body model_dirs del propio endpoint (mismo que usa la UI
    # para escanear carpetas aún no guardadas en config). Sin --dir: los
    # model_dirs de la configuración.
    body = {"model_dirs": list(args.dirs)} if args.dirs else None
    events = [ev async for ev in client.stream_sse("POST", "/api/models/scan", json_body=body)]
    if args.json:
        render.output_json(events)
    else:
        render.models_scan_summary(events)
    return 0


def _launch_payload(args: argparse.Namespace) -> dict[str, Any]:
    cfg: dict[str, Any] = {"model_id": args.model_id, "backend": args.backend}
    if args.ctx is not None:
        cfg["n_ctx"] = args.ctx
    if args.spec is not None:
        cfg["spec_type"] = args.spec
    if args.draft is not None:
        cfg["draft_model"] = args.draft
    if args.template is not None:
        cfg["template_name"] = args.template
    if args.gpu is not None:
        cfg["n_gpu_layers"] = args.gpu
    if args.backend == "external":
        if not args.host:
            raise CliError("Con --backend external falta --host HOST (o URL con --port).")
        cfg["host"] = args.host
        if args.port is not None:
            cfg["port"] = args.port
        key = _api_key_from_env(args.api_key_env)
        if key:
            cfg["api_key"] = key
    if args.extra_args:
        # EXP-1: el canal experimental. Se divide como un shell para poder
        # escribir los flags entre comillas; la validación fina (long-flags,
        # reserved, tope) la hace el backend con su 422 -> exit 2 del CLI.
        # posix=False a propósito: en POSIX la barra invertida es escape y se
        # traga las rutas de Windows (C:\LLM\... -> C:LLM...). Con posix=False
        # las rutas quedan intactas y solo hay que despojar las comillas que
        # el propio shlex conserva alrededor de los tokens citados.
        tokens = [
            t[1:-1] if len(t) >= 2 and t[0] == '"' and t[-1] == '"' else t
            for t in shlex.split(args.extra_args, posix=False)
        ]
        if not tokens:
            raise CliError("--extra-args: el string no contiene ningún flag.")
        cfg["extra_args"] = tokens
    return cfg


async def cmd_launch(client: SuiteClient, args: argparse.Namespace) -> int:
    cfg = _launch_payload(args)
    if args.dry_run:
        preview = await client.post("/api/launcher/preview-command", cfg)
        if args.json:
            render.output_json(preview)
        else:
            render.preview_text(preview)
        return 0
    info = await client.post("/api/launcher/launch", cfg)
    if args.json:
        render.output_json(info)
    else:
        render.process_brief(info)
    return 0


async def cmd_status(client: SuiteClient, args: argparse.Namespace) -> int:
    if args.process_id:
        info = await client.get(f"/api/launcher/status/{args.process_id}")
        if args.json:
            render.output_json(info)
        else:
            render.process_brief(info)
    else:
        processes = await client.get("/api/launcher/status")
        if args.json:
            render.output_json(processes)
        else:
            render.status_list(processes)
    return 0


async def cmd_stop(client: SuiteClient, args: argparse.Namespace) -> int:
    ids = list(args.process_ids)
    if args.all:
        ids += [p["process_id"] for p in await client.get("/api/launcher/status")]
    if not ids:
        raise CliError("Indica un process_id o usa --all.")
    results = [await client.post(f"/api/launcher/stop/{pid}") for pid in ids]
    if args.json:
        render.output_json(results)
    else:
        for r in results:
            render.process_brief(r)
    return 0


async def cmd_logs(client: SuiteClient, args: argparse.Namespace) -> int:
    rotation = 0
    if args.file:
        listing = await client.get(f"/api/launcher/logs/{args.process_id}/files")
        match = next((f for f in listing.get("files", []) if f.get("name") == args.file), None)
        if match is None:
            raise ApiError(404, f"El archivo {args.file} no existe entre los logs del proceso.")
        rotation = int(match.get("rotation", 0))

    if args.follow:
        # §1: polling incremental sobre el archivo (la API ya lo sirve completo;
        # no hace falta SSE). Ctrl+C termina.
        file_path = f"/api/launcher/logs/{args.process_id}/file"
        if rotation:
            file_path += f"?rotation={rotation}"
        seen = 0
        while True:
            text = await client.get_text(file_path)
            if len(text) < seen:  # rotación: el archivo nuevo empieza de cero
                seen = 0
            chunk = text[seen:]
            seen = len(text)
            if chunk:
                sys.stdout.write(chunk)
                sys.stdout.flush()
            await asyncio.sleep(POLL_INTERVAL_S)

    if args.file:
        text = await client.get_text(f"/api/launcher/logs/{args.process_id}/file?rotation={rotation}")
        lines = text.splitlines()
        if args.tail:
            lines = lines[-args.tail:]
        render.logs_lines(lines)
        return 0
    data = await client.get(f"/api/launcher/logs/{args.process_id}")
    lines = data.get("lines", [])
    if args.tail:
        lines = lines[-args.tail:]
    if args.json:
        render.output_json({"lines": lines})
    else:
        render.logs_lines(lines)
    return 0


async def cmd_endpoints_list(client: SuiteClient, args: argparse.Namespace) -> int:
    endpoints = await client.get("/api/chat/endpoints")
    if args.json:
        render.output_json(endpoints)
    else:
        render.endpoints_list(endpoints)
    return 0


async def cmd_bench_run(client: SuiteClient, args: argparse.Namespace) -> int:
    sets = list(args.set or [])
    ephemeral_id = None
    if args.prompt:
        # El backend exige sets: list[str] en BenchmarkConfig; --prompt se
        # implementa creando un set efímero de un solo prompt (cero endpoints
        # nuevos). El id cli-* queda visible en el run para borrarlo a mano.
        ephemeral_id = f"cli-{uuid.uuid4().hex[:8]}"
        await client.post("/api/benchmark/sets", {
            "id": ephemeral_id,
            "name": f"CLI {ephemeral_id}",
            "description": "Prompt único creado por suite bench run --prompt",
            "prompts": [{
                "id": f"{ephemeral_id}-1",
                "title": "CLI prompt",
                "prompt": args.prompt,
                "category": "cli",
            }],
        })
        sets.append(ephemeral_id)
    if not sets:
        raise CliError("bench run necesita --set ID (repetible) o --prompt \"...\".")

    endpoint, api_key = await _pick_endpoint(
        client, args.endpoint, _api_key_from_env(args.api_key_env)
    )
    cfg: dict[str, Any] = {"endpoint": endpoint, "api_key": api_key, "sets": sets}
    if args.model:
        cfg["model_name"] = args.model
    run = await client.post("/api/benchmark/run", cfg)
    run_id = run["run_id"]
    while run.get("status") == "running":
        if not args.json:
            print(f"  ... {len(run.get('results', []))} resultados parciales", flush=True)
        await asyncio.sleep(POLL_INTERVAL_S)
        run = await client.get(f"/api/benchmark/run/{run_id}", timeout=None)

    if args.json:
        render.output_json(run)
    else:
        render.bench_summary(run)
        results = run.get("results") or await client.get(f"/api/benchmark/run/{run_id}/results")
        if results:
            render.bench_results(results)
    return 0 if run.get("status") == "completed" else 2


async def cmd_bench_history(client: SuiteClient, args: argparse.Namespace) -> int:
    entries = await client.get("/api/benchmark/history")
    if args.json:
        render.output_json(entries)
    else:
        render.history_list(entries)
    return 0


async def cmd_bench_show(client: SuiteClient, args: argparse.Namespace) -> int:
    run = await client.get(f"/api/benchmark/run/{args.run_id}")
    results = await client.get(f"/api/benchmark/run/{args.run_id}/results")
    if args.json:
        render.output_json({"run": run, "results": results})
    else:
        render.bench_summary(run)
        if results:
            render.bench_results(results)
    return 0


async def cmd_bench_report(client: SuiteClient, args: argparse.Namespace) -> int:
    html = await client.get_text(f"/api/benchmark/history/{args.run_id}/report")
    out = args.output or f"bench-{args.run_id}.html"
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    if args.json:
        render.output_json({"saved": out, "run_id": args.run_id, "bytes": len(html.encode("utf-8"))})
    else:
        print(f"Reporte guardado en {out}")
    return 0


# --------------------------------------------------------------------------
# parser
# --------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="suite",
        description="Glyvex-AI-Suite headless CLI (Etapa 1): cliente de la API local.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("doctor", help="diagnóstico: backend, runtime y hardware")
    _add_common(p)
    p.set_defaults(func=cmd_doctor)

    models = sub.add_parser("models", help="inventario de modelos")
    msub = models.add_subparsers(dest="models_command", required=True)
    p = msub.add_parser("list", help="listar modelos locales")
    p.add_argument("--kind", choices=["llm", "image", "audio", "unknown"],
                   help="filtro client-side por clase de modelo")
    _add_common(p)
    p.set_defaults(func=cmd_models_list)
    p = msub.add_parser("scan", help="reescanear los directorios de modelos")
    p.add_argument("--dir", action="append", dest="dirs", metavar="DIR",
                   help="escanear este directorio en vez de los de la config (repetible)")
    _add_common(p)
    p.set_defaults(func=cmd_models_scan)

    p = sub.add_parser("launch", help="lanzar un modelo (o previsualizar el comando)")
    p.add_argument("model_id")
    p.add_argument("--ctx", type=int, help="n_ctx")
    p.add_argument("--spec", choices=["none", "draft-mtp", "draft-dflash",
                                     "draft-simple", "draft-eagle3",
                                     "ngram-simple", "ngram-mod"],
                   help="modo de especulación")
    p.add_argument("--draft", help="ruta del .gguf draft (modos draft)")
    p.add_argument("--template", help="nombre de una plantilla de hardware guardada")
    p.add_argument("--gpu", type=int, help="n_gpu_layers")
    p.add_argument("--backend", choices=["llama_server", "external"], default="llama_server")
    p.add_argument("--host", help="host del servidor externo (con --backend external)")
    p.add_argument("--port", type=int, help="puerto del servidor externo")
    p.add_argument("--api-key-env", help="variable de entorno con la api-key")
    p.add_argument("--extra-args", metavar="FLAGS",
                   help="canal experimental (EXP-1): long-flags extras entre "
                        "comillas, p. ej. \"--flag-nuevo-on --otro-flag valor\"")
    p.add_argument("--dry-run", action="store_true",
                   help="previsualiza el comando sin lanzar (preview-command)")
    _add_common(p)
    p.set_defaults(func=cmd_launch)

    p = sub.add_parser("status", help="estado de los procesos de lanzamiento")
    p.add_argument("process_id", nargs="?")
    _add_common(p)
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("stop", help="detener procesos")
    p.add_argument("process_ids", nargs="*")
    p.add_argument("--all", action="store_true")
    _add_common(p)
    p.set_defaults(func=cmd_stop)

    p = sub.add_parser("logs", help="logs de un proceso")
    p.add_argument("process_id")
    p.add_argument("--follow", action="store_true", help="polling incremental (Ctrl+C para salir)")
    p.add_argument("--file", help="archivo de log concreto (ver /logs/{id}/files)")
    p.add_argument("--tail", type=int, help="solo las N últimas líneas")
    _add_common(p)
    p.set_defaults(func=cmd_logs)

    endpoints = sub.add_parser("endpoints", help="servidores adoptados")
    esub = endpoints.add_subparsers(dest="endpoints_command", required=True)
    p = esub.add_parser("list", help="listar endpoints (solo lectura)")
    _add_common(p)
    p.set_defaults(func=cmd_endpoints_list)

    bench = sub.add_parser("bench", help="benchmark contra un servidor activo")
    bsub = bench.add_subparsers(dest="bench_command", required=True)
    p = bsub.add_parser("run", help="correr un benchmark y esperar el resultado")
    p.add_argument("--set", action="append", help="id de prompt set (repetible)")
    p.add_argument("--prompt", help="prompt único ad-hoc (crea un set efímero)")
    p.add_argument("--endpoint", help="URL del servidor a medir (default: el único activo)")
    p.add_argument("--model", help="nombre del modelo en el endpoint")
    p.add_argument("--api-key-env", help="variable de entorno con la api-key")
    _add_common(p)
    p.set_defaults(func=cmd_bench_run)
    p = bsub.add_parser("history", help="listar runs guardados")
    _add_common(p)
    p.set_defaults(func=cmd_bench_history)
    p = bsub.add_parser("show", help="detalle de un run")
    p.add_argument("run_id")
    _add_common(p)
    p.set_defaults(func=cmd_bench_show)
    p = bsub.add_parser("report", help="guardar el HTML del reporte")
    p.add_argument("run_id")
    p.add_argument("-o", "--output", help="archivo de salida (default bench-<run_id>.html)")
    _add_common(p)
    p.set_defaults(func=cmd_bench_report)

    return parser


async def run(args: argparse.Namespace) -> int:
    _configure_streams()
    client = _client(args)
    return await args.func(client, args)


def main(argv: list[str] | None = None) -> int:
    # Antes de parsear: argparse también escribe (usage/errores) y puede
    # ecoar texto no-ASCII del usuario; main() cubre además el print del
    # except, cuyo detail de la API puede traer caracteres fuera de codepage.
    _configure_streams()
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return asyncio.run(run(args))
    except (CliError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return getattr(exc, "exit_code", 1)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
