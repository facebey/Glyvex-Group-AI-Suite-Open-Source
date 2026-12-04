"""Cliente HTTP del CLI (G8 Etapa 1).

Solo httpx: el CLI no importa nada del backend — habla con la API local como
cualquier otro cliente. Dos excepciones propias mapean los exit codes del
diseño (§3): ApiError -> 2 (la API respondió un error: se imprime su detail),
BackendUnreachable -> 3 (no hay backend accesible: se sugiere `suite doctor`).

Async por coherencia con el resto de la suite: los tests inyectan un
httpx.ASGITransport con la app real (cero red), igual que la fixture `client`.
"""

from __future__ import annotations

import json
import os
from typing import Any, AsyncIterator

import httpx

# §2 del diseño: default el mismo puerto que documentan QUICKSTART y la
# distribución; el backend respeta GLYVEX_PORT/GLYVEX_HOST.
DEFAULT_PORT = 7981
ENV_BASE_URL = "GLYVEX_CLI_BASE_URL"
ENV_PORT = "GLYVEX_PORT"
ENV_HOST = "GLYVEX_HOST"
ENV_API_KEY = "GLYVEX_API_KEY"  # documentado, aún sin uso en la API local

# El run del benchmark espera al modelo local: sin límite de lectura, como el
# fetch del frontend. El resto de las llamadas usa un timeout corto.
SHORT_TIMEOUT_S = 10.0


class CliError(Exception):
    """Error de petición del lado del cliente (faltan datos, endpoint ambiguo).
    Comparte el exit code 2 con ApiError: la petición no pudo completarse;
    el 1 queda libre para fallos internos inesperados del propio CLI."""

    exit_code = 2


class BackendUnreachable(CliError):
    """El backend no respondió (no está corriendo, puerto equivocado...)."""

    exit_code = 3


class ApiError(CliError):
    """La API respondió 4xx/5xx: se muestra su `detail` tal cual."""

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(f"HTTP {status}: {detail}")
        self.status = status
        self.detail = detail
        self.exit_code = 2


def resolve_base_url(explicit: str | None) -> str:
    """Orden de resolución del diseño (§2): --base-url > GLYVEX_CLI_BASE_URL >
    GLYVEX_HOST/GLYVEX_PORT + default > default 7981."""
    if explicit:
        return explicit.rstrip("/")
    env_url = os.environ.get(ENV_BASE_URL)
    if env_url:
        return env_url.rstrip("/")
    host = os.environ.get(ENV_HOST) or "127.0.0.1"
    port = os.environ.get(ENV_PORT) or str(DEFAULT_PORT)
    return f"http://{host}:{port}"


class SuiteClient:
    def __init__(
        self, base_url: str, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self.base_url = base_url
        # transport != None es el modo tests/empotrado: la app ASGI directa,
        # sin TCP. La CLI normal lo deja en None (conexión HTTP real).
        self._transport = transport

    def _client(self) -> httpx.AsyncClient:
        if self._transport is not None:
            return httpx.AsyncClient(transport=self._transport, base_url=self.base_url)
        return httpx.AsyncClient(base_url=self.base_url)

    async def _request(
        self, method: str, path: str, *, json_body: Any = None,
        params: dict[str, Any] | None = None, timeout: float | None = SHORT_TIMEOUT_S,
    ) -> httpx.Response:
        try:
            async with self._client() as client:
                res = await client.request(
                    method, path, json=json_body, params=params, timeout=timeout
                )
        except httpx.HTTPError as exc:
            raise BackendUnreachable(
                f"No se pudo conectar a {self.base_url} ({exc.__class__.__name__}). "
                "¿La Suite está corriendo? Verifica con: suite doctor"
            ) from exc
        if res.status_code >= 400:
            raise ApiError(res.status_code, _error_detail(res))
        return res

    async def get(
        self, path: str, params: dict[str, Any] | None = None,
        timeout: float | None = SHORT_TIMEOUT_S,
    ) -> Any:
        return (await self._request("GET", path, params=params, timeout=timeout)).json()

    async def get_text(self, path: str, timeout: float | None = SHORT_TIMEOUT_S) -> str:
        return (await self._request("GET", path, timeout=timeout)).text

    async def post(self, path: str, json_body: Any = None) -> Any:
        return (await self._request("POST", path, json_body=json_body)).json()

    async def stream_sse(
        self, method: str, path: str, *, json_body: Any = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """Itera los `data:` de un stream SSE (POST /api/models/scan,
        POST /api/benchmark/run si el backend decidiera streamear)."""
        try:
            async with self._client() as client:
                async with client.stream(
                    method, path, json=json_body, timeout=None
                ) as res:
                    if res.status_code >= 400:
                        await res.aread()
                        raise ApiError(res.status_code, _error_detail(res))
                    async for line in res.aiter_lines():
                        if line.startswith("data:"):
                            try:
                                payload = json.loads(line[5:].strip())
                            except json.JSONDecodeError:
                                continue
                            if isinstance(payload, dict):
                                yield payload
        except httpx.HTTPError as exc:
            raise BackendUnreachable(
                f"Conexión interrumpida con {self.base_url}: {exc.__class__.__name__}"
            ) from exc


def _error_detail(res: httpx.Response) -> str:
    """El `detail` de FastAPI si lo hay; si no, un resumen legible del cuerpo."""
    try:
        data = res.json()
    except (ValueError, json.JSONDecodeError):
        return res.text[:200] or f"HTTP {res.status_code}"
    if isinstance(data, dict) and isinstance(data.get("detail"), str):
        return data["detail"]
    return json.dumps(data, ensure_ascii=False)[:200]
