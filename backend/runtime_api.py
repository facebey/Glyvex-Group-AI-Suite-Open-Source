"""
runtime_api.py — API del runtime gestionado (RT-3).

GET  /api/runtime/status   — estado del runtime + GPU detectada y su familia
                              (RT-10). La UI la usa para ofrecer el download
                              (base + aceleración por familia) y mostrar la
                              estimación de tamaño (RT-4).
POST /api/runtime/download — descarga con progreso por SSE (mismo patrón que
                              chat/benchmark). La lógica real vive en runtime.py;
                              acá solo se puentea on_progress al stream.
                              ?keep_previous=true conserva la build anterior
                              (rollback, RT-12).
                              ?accel=vulkan|rocm elige la ruta de aceleración
                              (RT-10 B2); sin param manda la selección
                              guardada en config.runtime.accel.
POST /api/runtime/reset    — borra el runtime gestionado (reinstalar =
                             reset + download).
POST /api/runtime/pin      — (RT-13) rollback de runtime: {"pin": "bXXXX"} usa
                             una build YA instalada en lugar del pin oficial;
                             {"pin": null} vuelve al oficial. No descarga nada:
                             pin inexistente o sin build = 422. Status nuevo en
                             la respuesta.
"""

from __future__ import annotations

import asyncio
import json
import logging
import platform

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

import runtime
from config import config as app_config, get_runtime_accel_choice

logger = logging.getLogger("glyvex.runtime_api")

router = APIRouter()


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


@router.get("/status")
async def status() -> dict:
    # runtime_status() camina el árbol del runtime (rglob+stat) y detect_gpu()
    # puede spawear nvidia-smi: todo eso va a un worker (asyncio.to_thread)
    # para no bloquear el event loop de la API (patrón de metrics.py).
    status = await asyncio.to_thread(runtime.runtime_status)
    family = await asyncio.to_thread(runtime.detect_gpu_family)
    return {
        **status,
        "gpu": await asyncio.to_thread(runtime.detect_gpu),
        "gpu_family": family,
        # (RT-10 B2) rutas seleccionables para esta familia/plataforma + selección
        # guardada: la UI pinta el selector solo si hay más de una opción.
        "accel_choices": runtime.accel_choices(family),
        "accel_choice": get_runtime_accel_choice(),
        "platform": platform.system(),
    }


@router.post("/download")
async def download(
    keep_previous: bool = False,
    accel: str | None = None,
) -> StreamingResponse:
    # (RT-10 B2) ?accel= explícito gana sobre la selección guardada; con
    # ninguno de los dos, None → default del catálogo (Vulkan primero en AMD).
    if accel not in (None, "vulkan", "rocm"):
        raise HTTPException(status_code=400, detail="accel debe ser vulkan o rocm")
    accel_choice = accel if accel is not None else get_runtime_accel_choice()
    if not runtime.platform_supported():
        raise HTTPException(
            status_code=400,
            detail="El runtime gestionado soporta Windows x64 y Linux x64 (v1)",
        )
    if (await asyncio.to_thread(runtime.runtime_status))["state"] == "downloading":
        raise HTTPException(status_code=409, detail="Ya hay una descarga de runtime en curso")
    if not runtime.can_download():
        raise HTTPException(
            status_code=400, detail="No hay fuente de runtime base con sha256 verificable"
        )

    # on_progress se invoca desde download_runtime (mismo event loop), así que
    # put_nowait es seguro; el stream termina en el evento "done"/"error".
    queue: asyncio.Queue[dict] = asyncio.Queue()

    def on_progress(pct: float, detail: str) -> None:
        queue.put_nowait({"type": "progress", "pct": round(pct, 1), "detail": detail})

    async def runner() -> None:
        try:
            result = await runtime.download_runtime(
                on_progress, keep_previous=keep_previous, accel_choice=accel_choice
            )
            queue.put_nowait({"type": "done", "status": result})
        except Exception as exc:
            # El error se serializa al cliente por SSE; la meta queda con
            # state "error" y el próximo /status lo muestra.
            queue.put_nowait({"type": "error", "message": str(exc)})

    task = asyncio.create_task(runner())

    async def event_stream():
        try:
            while True:
                event = await queue.get()
                yield _sse(event)
                if event["type"] in ("done", "error"):
                    break
            await task
        finally:
            # SEC2-09: si el cliente corta la conexión, el generador muere acá y
            # nadie espera el task: sin este cancel queda una tarea zombie que
            # sigue descargando en background sin nadie que la observe.
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/reset")
async def reset() -> dict:
    # reset_runtime borra el árbol del runtime (rmtree de ~700 MB): worker.
    was_reset = await asyncio.to_thread(runtime.reset_runtime)
    logger.info("runtime reseteado: %s", was_reset)
    # El frontend setea este status directo en el estado de runtime; sin
    # `platform` la UI cree que no está en Windows y muestra el aviso
    # "Windows-only" en vez de la pantalla de descarga.
    return {
        "reset": was_reset,
        "status": {
            **(await asyncio.to_thread(runtime.runtime_status)),
            "platform": platform.system(),
        },
    }


class PinRequest(BaseModel):
    pin: str | None = None


@router.post("/pin")
async def set_pin(body: PinRequest) -> dict:
    # (RT-13) Rollback a una build ya instalada ({"pin": "bXXXX"}) o vuelta al
    # pin oficial ({"pin": null}). El guard de validez (formato + build en
    # disco) vive en runtime.set_runtime_pin: acá solo el 422 y el save.
    if (await asyncio.to_thread(runtime.runtime_status))["state"] == "downloading":
        raise HTTPException(status_code=409, detail="Ya hay una descarga de runtime en curso")
    try:
        # set_runtime_pin valida la build en disco y compone el status nuevo
        # (rglob+stat): worker igual que /status y /reset.
        status = await asyncio.to_thread(runtime.set_runtime_pin, body.pin)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    await app_config.save()
    return {"status": {**status, "platform": platform.system()}}
