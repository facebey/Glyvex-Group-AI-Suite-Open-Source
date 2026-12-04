"""Tests de GET /api/launcher/detected-engines (G3 0.18.0 auto-detección).

El endpoint debe: (1) detectar motores que responden /v1/models con 200 y contar
sus modelos; (2) detectar servidores tokenizados (401/403) como presentes pero
sin listado; (3) tratar el silencio como no-detección sin reintentar ni reventar;
(4) ser de solo lectura: no lanza procesos ni escribe config. Los presets se
parchean al mock: nunca se probea un Ollama/LM Studio real desde los tests.
"""

import socket

import pytest

import launcher as launcher_module
from mock_llm_server import set_models_auth

DETECT_URL = "/api/launcher/detected-engines"


def _unused_loopback_url() -> str:
    """Puerto loopback recién liberado: la conexión se rechaza al instante."""
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return f"http://127.0.0.1:{port}"


def _patch_presets(monkeypatch, entries):
    monkeypatch.setattr(launcher_module, "DETECTED_ENGINE_PRESETS", entries)


async def _get(client):
    res = await client.get(DETECT_URL)
    assert res.status_code == 200
    return res.json()


async def test_detects_engine_and_counts_models(client, mock_llama_server, monkeypatch):
    set_models_auth(None)
    _patch_presets(monkeypatch, [{"engine": "ollama", "base_url": mock_llama_server}])
    data = await _get(client)
    assert len(data) == 1
    item = data[0]
    assert item["engine"] == "ollama"
    assert item["base_url"] == mock_llama_server
    assert item["responding"] is True
    assert item["model_count"] == 1  # el mock lista exactamente test-model


async def test_tokenized_engine_detects_presence_without_listing(
    client, mock_llama_server, monkeypatch
):
    # llama-server con --api-key: /v1/models responde 401 sin key. Se detecta
    # la presencia, no el listado (el conteo aparece al conectar con la key).
    set_models_auth("secret-token")
    try:
        _patch_presets(monkeypatch, [{"engine": "ollama", "base_url": mock_llama_server}])
        data = await _get(client)
    finally:
        set_models_auth(None)
    assert data[0]["responding"] is True
    assert data[0]["model_count"] == 0


async def test_silent_port_is_not_reported_as_detected(client, monkeypatch):
    _patch_presets(monkeypatch, [{"engine": "lm_studio", "base_url": _unused_loopback_url()}])
    data = await _get(client)
    assert data[0]["responding"] is False
    assert data[0]["model_count"] == 0


async def test_mixed_presets_keep_order_and_shape(client, mock_llama_server, monkeypatch):
    # Uno vivo + uno muerto: se devuelve la lista completa de presets, en orden,
    # para que el frontend filtre por responding sin perder forma estable.
    set_models_auth(None)
    _patch_presets(
        monkeypatch,
        [
            {"engine": "ollama", "base_url": mock_llama_server},
            {"engine": "lm_studio", "base_url": _unused_loopback_url()},
        ],
    )
    data = await _get(client)
    assert [d["engine"] for d in data] == ["ollama", "lm_studio"]
    assert [d["responding"] for d in data] == [True, False]


async def test_detection_has_no_side_effects(client, mock_llama_server, monkeypatch):
    # Detectar NUNCA lanza ni registra: el guardrail de la vía external.
    set_models_auth(None)
    _patch_presets(monkeypatch, [{"engine": "ollama", "base_url": mock_llama_server}])
    await _get(client)
    status = await client.get("/api/launcher/status")
    assert status.status_code == 200
    assert status.json() == []
