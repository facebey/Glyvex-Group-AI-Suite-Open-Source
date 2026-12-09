"""Entrada del TUI headless — G8 Etapa 2 (backend/tui/).

Uso: `python -m backend.tui` desde la raíz del repo (o `python -m tui` con
backend/ en el path). Mismos códigos que el CLI (§3 de su diseño): 0 OK, 2
petición fallida, 3 backend inaccesible. Antes de abrir la app se hace un
preflight /api/health (doctor liviano): sin backend no tiene sentido pintarse.

Requiere la dependencia opcional `textual` (requirements-tui.txt, §5 del
diseño de la Etapa 2). No forma parte del bundle empaquetado.
"""

from __future__ import annotations

import argparse
import asyncio
import sys

try:  # modo tests/producción plana (backend/ en sys.path, como el resto del repo)
    from cli.client import (
        BackendUnreachable,
        CliError,
        SuiteClient,
        resolve_base_url,
    )
except ImportError:  # modo `python -m backend.tui` desde la raíz del repo
    from backend.cli.client import (
        BackendUnreachable,
        CliError,
        SuiteClient,
        resolve_base_url,
    )

from .app import SuiteTUI


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="suite-tui",
        description=(
            "Glyvex-AI-Suite TUI headless (G8 Etapa 2): panel vivo contra la "
            "API local. q salir · r refrescar · l lanzar · s stop · b bench."
        ),
    )
    parser.add_argument(
        "--base-url",
        help="URL del backend (mismo orden que el CLI: env GLYVEX_CLI_BASE_URL / "
        "GLYVEX_HOST / GLYVEX_PORT antes que el default 127.0.0.1:7981)",
    )
    return parser


def _client(args: argparse.Namespace) -> SuiteClient:
    return SuiteClient(resolve_base_url(args.base_url))


async def _preflight(client: SuiteClient) -> dict:
    """Doctor liviano: confirma que la API responde y trae la versión para la
    barra de estado inicial. Si el backend está caído, BackendUnreachable -> 3."""
    return await client.get("/api/health")


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    client = _client(args)
    base_url = client.base_url
    try:
        health = asyncio.run(_preflight(client))
    except BackendUnreachable as exc:
        print(f"backend NO ACCESIBLE en {base_url}: {exc}", file=sys.stderr)
        return 3
    except (CliError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return getattr(exc, "exit_code", 1)
    SuiteTUI(client, base_url, health=health).run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
