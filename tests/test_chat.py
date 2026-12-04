"""Tests de chat.py — proxy de streaming, separación de <think>, métricas, endpoints."""

import json

import chat as chat_module
from helpers import drain_sse
from mock_llm_server import set_models_auth, set_props


def _parse_events(raw_lines: list[str]) -> list[dict]:
    """Convierte líneas 'data: {...}' en dicts, ignorando el '[DONE]' final."""
    events = []
    for line in raw_lines:
        payload = line[len("data:"):].strip()
        if payload == "[DONE]":
            continue
        events.append(json.loads(payload))
    return events


async def test_stream_tokens(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "hola"}],
        "model": "test-model",
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        assert res.status_code == 200
        raw = await drain_sse(res)

    events = _parse_events(raw)
    token_events = [e for e in events if e["type"] == "token"]
    assert token_events  # al menos un token
    full_text = "".join(e["content"] for e in token_events)
    assert full_text == "Hola mundo"


async def test_metrics_event_present(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "hola"}],
        "model": "test-model",
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    metrics_events = [e for e in events if e["type"] == "metrics"]
    assert metrics_events
    assert "tps" in metrics_events[0]
    assert "ttft_ms" in metrics_events[0]


async def test_done_event_present(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "hola"}],
        "model": "test-model",
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    done_events = [e for e in events if e["type"] == "done"]
    assert len(done_events) == 1
    assert done_events[0]["finish_reason"] == "stop"
    assert done_events[0]["total_tokens"] == 2  # "Hola" + " mundo"
    assert raw[-1] == "data: [DONE]"


async def test_preserve_thinking_split(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "__THINKING_TEST__ hola"}],
        "model": "test-model",
        "preserve_thinking": True,
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    thinking_text = "".join(e["content"] for e in events if e["type"] == "thinking_token")
    token_text = "".join(e["content"] for e in events if e["type"] == "token")

    assert thinking_text == "razonando paso a paso"
    assert token_text == "respuesta final"


async def test_no_think_tag_in_response(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "__THINKING_TEST__ hola"}],
        "model": "test-model",
        "preserve_thinking": True,
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    for e in events:
        if e["type"] == "token":
            assert "<think>" not in e["content"]
            assert "</think>" not in e["content"]


async def test_abort_stops_stream(client, mock_llama_server):
    # Equivalente backend de "AbortController": abrimos el stream, leemos un
    # solo chunk y cerramos la conexión antes del [DONE]. El objetivo es que
    # el servidor no cuelgue ni deje el generador colgado — lo verificamos
    # haciendo una segunda request normal inmediatamente después.
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "hola"}],
        "model": "test-model",
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        async for _ in res.aiter_lines():
            break  # cortamos apenas llega la primera línea

    # Si el generador anterior hubiera quedado colgado o el server roto, esta
    # segunda call fallaría o se colgaría.
    async with client.stream("POST", "/api/chat/completions", json=payload) as res2:
        raw = await drain_sse(res2)
    assert any('"type": "done"' in line or '"type":"done"' in line for line in raw)


async def test_endpoints_list(client):
    res = await client.get("/api/chat/endpoints")
    assert res.status_code == 200
    data = res.json()
    assert isinstance(data, list)
    assert len(data) >= 1
    assert "url" in data[0] and "status" in data[0]


async def test_endpoints_includes_external_with_api_key(client, mock_llama_server):
    # G3 rodaja 1: un servidor external adoptado aparece como endpoint con su
    # key propagada, y _ping la envia: sin la key, un /v1/models protegido daría
    # 401 y el endpoint saldría marcado "error" aunque funcione.
    launch = await client.post(
        "/api/launcher/launch",
        json={
            "model_id": "test-model",
            "backend": "external",
            "host": "127.0.0.1",
            "port": 18080,
            "api_key": "sekret-key",
        },
    )
    assert launch.status_code == 200
    process_id = launch.json()["process_id"]
    set_models_auth("sekret-key")
    try:
        res = await client.get("/api/chat/endpoints")
        assert res.status_code == 200
        entry = next(e for e in res.json() if e["url"] == mock_llama_server)
        assert entry["status"] == "ok"
        assert entry["api_key"] == "sekret-key"
        assert "external" in entry["name"]
    finally:
        await client.post(f"/api/launcher/stop/{process_id}")
        set_models_auth(None)


async def test_endpoint_models_proxy(client, mock_llama_server):
    # E4: el navegador no puede llamar /v1/models directo al endpoint (CORS);
    # el backend hace el fetch por él.
    res = await client.get(f"/api/chat/endpoint-models?url={mock_llama_server}")
    assert res.status_code == 200
    data = res.json()
    assert data["models"] == ["test-model"]


async def test_endpoint_models_forwards_api_key(client, mock_llama_server):
    # CHAT-3: endpoints protegidos (llama-server con --api-key) devuelven 401
    # en /v1/models sin el Bearer; el proxy debe reenviar la key que el
    # usuario cargó en la barra lateral, igual que _stream_chat.
    set_models_auth("sekret-key")
    try:
        res = await client.get(f"/api/chat/endpoint-models?url={mock_llama_server}")
        assert res.status_code == 502  # 401 upstream -> 502 al cliente

        res = await client.get(
            f"/api/chat/endpoint-models?url={mock_llama_server}&api_key=sekret-key"
        )
        assert res.status_code == 200
        assert res.json()["models"] == ["test-model"]

        res = await client.get(
            f"/api/chat/endpoint-models?url={mock_llama_server}&api_key=otra-key"
        )
        assert res.status_code == 502
    finally:
        set_models_auth(None)


async def test_endpoint_models_bad_scheme(client):
    res = await client.get("/api/chat/endpoint-models?url=ftp://127.0.0.1:1")
    assert res.status_code == 400


async def test_endpoint_models_unreachable(client):
    # Puerto cerrado en loopback: connection refused inmediato, sin red real.
    res = await client.get("/api/chat/endpoint-models?url=http://127.0.0.1:1")
    assert res.status_code == 502


async def test_capabilities_con_api_key_ve_props(client, mock_llama_server):
    # CHAT-API-CAPS: un server lanzado con --api-key (o el engine Strata, que
    # la exige siempre) responde 401 a /props y /v1/models sin Bearer. Antes
    # el probe no mandaba la key NUNCA, así que contra endpoints protegidos
    # caía siempre a la heurística por nombre y marcaba mal vision/reasoning
    # ("No soporta Thinking" en un Qwen3.8 que sí lo soporta).
    chat_module._caps_cache.clear()
    set_models_auth("sekret-key")
    set_props(
        {
            "modalities": {"vision": True},
            "chat_template_caps": {"supports_tools": True},
            "default_generation_settings": {"n_ctx": 131072},
            "model_alias": "test-model",
        }
    )
    try:
        res = await client.get(
            f"/api/chat/capabilities?endpoint={mock_llama_server}&api_key=sekret-key"
        )
        assert res.status_code == 200
        data = res.json()
        assert data["source"] == "props"
        assert data["vision"] is True
        assert data["tools"] is True
        assert data["context_size"] == 131072

        # Sin la key el upstream da 401: el probe no debe reportar props.
        chat_module._caps_cache.clear()
        res = await client.get(f"/api/chat/capabilities?endpoint={mock_llama_server}")
        assert res.status_code == 200
        data = res.json()
        assert data["source"] != "props"
        assert data["context_size"] == 0
    finally:
        set_models_auth(None)
        set_props(None)
        chat_module._caps_cache.clear()


async def test_estimate_con_api_key_obtiene_contexto_de_props(client, mock_llama_server):
    # El /estimate llama probe_capabilities por su cuenta: con endpoint
    # protegido también necesita el Bearer o el contexto reportado es 0.
    chat_module._caps_cache.clear()
    set_models_auth("sekret-key")
    set_props({"default_generation_settings": {"n_ctx": 131072}})
    try:
        res = await client.post(
            "/api/chat/estimate",
            json={
                "endpoint": mock_llama_server,
                "api_key": "sekret-key",
                "messages": [{"role": "user", "content": "hola"}],
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["context_size"] == 131072
    finally:
        set_models_auth(None)
        set_props(None)
        chat_module._caps_cache.clear()


def test_reasoning_effort_desde_template_cuando_el_caps_no_lo_menciona():
    # Engines propios (Strata) publican chat_template_caps SIN este flag
    # aunque su plantilla lee reasoning_effort: manda el template, como tools.
    props = {
        "chat_template_caps": {"supports_tools": True},
        "chat_template": "{% if reasoning_effort %}xhigh{% endif %}",
    }
    assert chat_module._template_supports_reasoning_effort(props) is True


def test_reasoning_effort_false_explito_no_se_sobrescribe():
    # La negative explícita de llama.cpp (Gemma 4 reporta false) gana sobre
    # la búsqueda en el template.
    props = {
        "chat_template_caps": {"supports_reasoning_effort": False},
        "chat_template": "reasoning_effort",
    }
    assert chat_module._template_supports_reasoning_effort(props) is False


async def test_reasoning_content_llega_como_thinking(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "__REASONING_TEST__ hola"}],
        "model": "test-model",
        "preserve_thinking": True,
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    thinking = "".join(e["content"] for e in events if e["type"] == "thinking_token")
    answer = "".join(e["content"] for e in events if e["type"] == "token")
    assert thinking == "pensando un poco"
    assert answer == "listo"


async def test_metricas_con_razonamiento_usan_timings(client, mock_llama_server):
    """Regresión: con reasoning_content, t/s daba miles y TTFT incluía el razonamiento."""
    payload = {
        "endpoint": mock_llama_server,
        "messages": [{"role": "user", "content": "__REASONING_TEST__ hola"}],
        "model": "test-model",
    }
    async with client.stream("POST", "/api/chat/completions", json=payload) as res:
        raw = await drain_sse(res)

    events = _parse_events(raw)
    done = next(e for e in events if e["type"] == "done")
    assert done["metrics_source"] == "timings"
    assert done["tps"] == 50.0                 # 4 tokens / 80 ms
    assert done["pp_tps"] == 400.0             # 12 tokens / 30 ms
    assert done["tokens_total"] == 4
    assert done["total_tokens"] == 4           # nombre viejo, compatibilidad
    assert done["context_tokens"] == 16
    # TTFT es el primer token de razonamiento; la respuesta llega después.
    assert done["ttft_ms"] < done["ttft_answer_ms"]

    # Hay métricas en vivo mientras razona, no solo cuando llega content.
    live = [e for e in events if e["type"] == "metrics"]
    assert len(live) >= 3


async def test_estimate_con_contexto_medido(client, mock_llama_server):
    payload = {
        "endpoint": mock_llama_server,
        "messages": [],
        "system_prompt": "sos un asistente",
        "base_tokens": 1500,
    }
    res = await client.post("/api/chat/estimate", json=payload)
    assert res.status_code == 200
    data = res.json()
    assert data["source"] == "measured"
    assert data["base_tokens"] == 1500
    assert data["tokens"] == 1500              # sin re-contar el system prompt
    # Sin /props en el mock no hay n_ctx conocido: headroom 0 y fits True —
    # sin contexto medido no se puede afirmar un desborde.
    assert data["context_size"] == 0
    assert data["headroom"] == 0
    assert data["fits"] is True


async def test_estimate_headroom_prompt_con_n_props(client, mock_llama_server):
    """CHAT-CTX-W: el desborde lo define SOLO el prompt vs n_ctx (semántica de
    llama-server, tools/server/server-context.cpp). max_tokens ya no participa:
    la generación se autolimita al hueco. Con n_ctx 32768 y un prompt de 1500
    el envío cabe holgado aunque el cliente mande el max_tokens gigante que
    guardaban las versiones viejas de la UI (131072 == n_ctx de Qwen3.8)."""
    chat_module._caps_cache.clear()
    set_props({"n_ctx": 32768, "model_alias": "test-model"})
    try:
        payload = {
            "endpoint": mock_llama_server,
            "messages": [],
            "system_prompt": "sos un asistente",
            "base_tokens": 1500,
        }
        res = await client.post("/api/chat/estimate", json=payload)
        assert res.status_code == 200
        data = res.json()
        assert data["context_size"] == 32768
        assert data["tokens"] == 1500
        assert data["headroom"] == 32768 - 1500
        assert data["fits"] is True

        # Guard de regresión: un max_tokens heredado de localStorage viejo no
        # debe alterar la estimación (el campo salió de EstimateRequest y
        # Pydantic lo ignora).
        res2 = await client.post("/api/chat/estimate", json={**payload, "max_tokens": 131072})
        assert res2.json() == data
    finally:
        set_props(None)
        chat_module._caps_cache.clear()


async def test_estimate_desborde_real_prompt_vs_n_props(client, mock_llama_server):
    """El aviso suena solo cuando el prompt NO entra en la ventana: ahí sí
    llama-server rechaza el envío (prompt >= n_ctx)."""
    chat_module._caps_cache.clear()
    set_props({"n_ctx": 32768, "model_alias": "test-model"})
    try:
        payload = {
            "endpoint": mock_llama_server,
            "messages": [],
            "base_tokens": 40000,  # historial medido que ya pasó la ventana
        }
        res = await client.post("/api/chat/estimate", json=payload)
        assert res.status_code == 200
        data = res.json()
        assert data["context_size"] == 32768
        assert data["headroom"] == 32768 - 40000
        assert data["fits"] is False

        # Justo al límite todavía cabe: headroom 0 no es desborde.
        res2 = await client.post(
            "/api/chat/estimate",
            json={"endpoint": mock_llama_server, "messages": [], "base_tokens": 32768},
        )
        data2 = res2.json()
        assert data2["headroom"] == 0
        assert data2["fits"] is True
    finally:
        set_props(None)
        chat_module._caps_cache.clear()
