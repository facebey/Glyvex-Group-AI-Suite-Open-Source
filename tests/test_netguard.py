"""
G3 guard de red local (netguard.py): la Suite por defecto solo conecta
servidores de tu red. Unitarios de resolución + toggles módulo por módulo
(maestro + chat/benchmark/launcher) + wiring en las cuatro superficies
(launcher external, chat, endpoint-models, benchmark).

Sin red real: los nombres se mockean con getaddrinfo y los rechazos se verifican
con IPs públicas LITERALES (el guard las descarta antes de tocar el socket).
"""

import socket
from contextlib import contextmanager

import pytest

import netguard
from config import config
from mock_llm_server import set_models_auth

_NETWORK_KEYS = (
    "allow_external_endpoints",
    "allow_external_chat",
    "allow_external_benchmark",
    "allow_external_launcher",
)


@pytest.fixture(autouse=True)
def _clear_resolve_cache():
    """La caché TTL de netguard es módulo-global: se limpia entre tests para
    que un mock de getaddrinfo de un test no contamine al siguiente."""
    netguard._resolve_cache.clear()
    yield
    netguard._resolve_cache.clear()


@contextmanager
def _network_flags(**flags):
    """Sets the Config network toggles for a test and restores the defaults."""
    for key in _NETWORK_KEYS:
        config.set(f"network.{key}", bool(flags.get(key, False)))
    try:
        yield
    finally:
        for key in _NETWORK_KEYS:
            config.set(f"network.{key}", False)

# --------------------------------------------------------------------------
# Unitarios: IP literal y resolución de nombres
# --------------------------------------------------------------------------


def test_ip_literals_locales():
    for host in [
        "127.0.0.1",
        "::1",
        "10.1.2.3",
        "172.20.0.9",
        "192.168.50.55",
        "169.254.1.1",
        "100.64.1.2",  # CGNAT shared (túneles tipo Tailscale)
        "fc00::1234",  # ULA
        "fe80::1",  # link-local
    ]:
        assert netguard.host_is_local(host), host


def test_ip_literals_publicas():
    for host in ["8.8.8.8", "1.1.1.1", "34.10.2.1", "2001:4860:4860::8888"]:
        assert not netguard.host_is_local(host), host


def test_host_vacio_no_es_local():
    assert not netguard.host_is_local("")


def test_nombre_resuelto_solo_a_privadas_es_local(monkeypatch):
    monkeypatch.setattr(
        netguard.socket,
        "getaddrinfo",
        lambda *a, **k: [(2, 1, 6, "", ("192.168.50.55", 0))],
    )
    assert netguard.host_is_local("strata.lan")


def test_nombre_resuelto_mixed_se_rechaza_rebinding_style(monkeypatch):
    # Un nombre que a la vez da una privada y una pública es la firma del DNS
    # rebinding: se rechaza entero, no se "elige" la privada.
    monkeypatch.setattr(
        netguard.socket,
        "getaddrinfo",
        lambda *a, **k: [
            (2, 1, 6, "", ("192.168.50.55", 0)),
            (2, 1, 6, "", ("34.10.2.1", 0)),
        ],
    )
    assert not netguard.host_is_local("raro.example.com")


def test_nombre_que_no_resuelve_se_rechaza(monkeypatch):
    def boom(*a, **k):
        raise socket.gaierror

    monkeypatch.setattr(netguard.socket, "getaddrinfo", boom)
    assert not netguard.host_is_local("noexiste.invalid")
    # Un fallo de resolución NO se cachea: la próxima llamada reintenta.
    calls = 0

    def ok(*a, **k):
        nonlocal calls
        calls += 1
        return [(2, 1, 6, "", ("192.168.1.5", 0))]

    monkeypatch.setattr(netguard.socket, "getaddrinfo", ok)
    assert netguard.host_is_local("noexiste.invalid")
    assert calls == 1


def test_resolucion_de_nombre_se_cachea_con_ttl(monkeypatch):
    # /estimate y el proxy validan por request: el mismo host no puede pagar
    # un getaddrinfo cada vez. Dos llamadas seguidas → una resolución.
    calls = 0

    def resolve(*a, **k):
        nonlocal calls
        calls += 1
        return [(2, 1, 6, "", ("192.168.50.55", 0))]

    monkeypatch.setattr(netguard.socket, "getaddrinfo", resolve)
    assert netguard.host_is_local("strata.lan")
    assert netguard.host_is_local("strata.lan")
    assert calls == 1


def test_cache_expirada_vuelve_a_resolver(monkeypatch):
    # Anti-rebinding: el cacheo tiene ventana acotada (TTL). Con el TTL ya
    # vencido, la siguiente llamada re-resuelve (no queda IP pinneada).
    calls = 0

    def resolve(*a, **k):
        nonlocal calls
        calls += 1
        return [(2, 1, 6, "", ("192.168.50.55", 0))]

    monkeypatch.setattr(netguard.socket, "getaddrinfo", resolve)
    monkeypatch.setattr(netguard, "_RESOLVE_TTL_S", -1.0)
    assert netguard.host_is_local("strata.lan")
    assert netguard.host_is_local("strata.lan")
    assert calls == 2


def test_toggles_por_modulo():
    # Decisión 2026-12-03: el permiso externo es maestro + sub-toggle del módulo.
    # Maestro OFF con todos los sub-toggles ON: nada externo pasa en ningún módulo.
    with _network_flags(
        allow_external_chat=True, allow_external_benchmark=True, allow_external_launcher=True
    ):
        assert not netguard.url_allowed("http://8.8.8.8:8080", "chat")
        assert not netguard.url_allowed("http://8.8.8.8:8080", "benchmark")
        assert not netguard.host_port_allowed("8.8.8.8", 8080, "launcher")
    # Maestro ON con solo Chat ON: externo habilitado solo en Chat.
    with _network_flags(allow_external_endpoints=True, allow_external_chat=True):
        assert netguard.url_allowed("http://8.8.8.8:8080", "chat")
        assert not netguard.url_allowed("http://8.8.8.8:8080", "benchmark")
        assert not netguard.host_port_allowed("8.8.8.8", 8080, "launcher")
    # Maestro ON con solo Launcher ON: idem, espejado en host:port.
    with _network_flags(allow_external_endpoints=True, allow_external_launcher=True):
        assert netguard.host_port_allowed("8.8.8.8", 8080, "launcher")
        assert not netguard.url_allowed("http://8.8.8.8:8080", "chat")
    # Con todo OFF vuelve el rechazo total (no queda permiso residual).
    assert not netguard.url_allowed("http://8.8.8.8:8080", "chat")


def test_lo_local_nunca_lo_gatea_un_sub_toggle():
    # Los sub-toggles solo aflojan hosts NO locales: un endpoint local pasa en
    # cualquier módulo con cualquier combinación de toggles (regresión del guard).
    with _network_flags(allow_external_endpoints=True, allow_external_chat=True):
        assert netguard.url_allowed("http://192.168.50.55:8080", "chat")
        assert netguard.url_allowed("http://192.168.50.55:8080", "benchmark")
        assert netguard.host_port_allowed("192.168.50.55", 8080, "launcher")
    assert netguard.url_allowed("http://127.0.0.1:18080", "chat")
    assert netguard.host_port_allowed("127.0.0.1", 18080, "launcher")


def test_marca_publica_es_del_modo_maestro():
    # El marcado "red pública" es informativo: lo define el maestro (un host no
    # local se marca aunque el sub-toggle del módulo esté OFF: igual se rechaza).
    with _network_flags(allow_external_endpoints=True):
        assert netguard.is_public_when_enabled("http://8.8.8.8:8080")
        assert not netguard.is_public_when_enabled("http://192.168.50.55:8080")
    with _network_flags(allow_external_chat=True):
        assert not netguard.is_public_when_enabled("http://8.8.8.8:8080")


def test_rejection_text_mentiona_el_modulo():
    # El mensaje debe decir qué toggle habilitar, no solo la sección general.
    for module, label in [
        ("chat", "Chat"),
        ("benchmark", "Benchmark"),
        ("launcher", "servidores externos"),
    ]:
        text = netguard.rejection_text("http://8.8.8.8:8080", module)
        assert "red local" in text, module
        assert label in text, module


def test_toggle_permite_endpoint_publico():
    # El escape hatch completo: maestro + sub-toggle del módulo (Config → Red).
    with _network_flags(allow_external_endpoints=True, allow_external_chat=True):
        assert netguard.url_allowed("http://8.8.8.8:8080", "chat")
        # Y con el permiso activo el endpoint público se marca para la UI.
        assert netguard.is_public_when_enabled("http://8.8.8.8:8080")
        assert not netguard.is_public_when_enabled("http://192.168.50.55:8080")
    assert not netguard.url_allowed("http://8.8.8.8:8080", "chat")
    assert not netguard.is_public_when_enabled("http://8.8.8.8:8080")


def test_url_no_http_no_es_permitida():
    assert not netguard.url_allowed("ftp://127.0.0.1:21", "chat")
    assert not netguard.url_allowed("127.0.0.1:8080", "chat")


# --------------------------------------------------------------------------
# Wiring: las cuatro superficies del backend pasan por el guard
# --------------------------------------------------------------------------


async def test_launcher_external_rechaza_host_publico(client):
    # IP literal pública: el rechazo ocurre ANTES de intentar conectar.
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "", "backend": "external", "host": "8.8.8.8", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "error"
    assert "red local" in data["error_message"]


async def test_launcher_external_local_sigue_funcionando(client, mock_llama_server):
    # Regresión del guard: 127.0.0.1 y RFC1918 pasan igual que antes.
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "", "backend": "external", "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "running"
    await client.post(f"/api/launcher/stop/{data['process_id']}")


async def test_launcher_external_con_api_key_y_guard_pasa(client, mock_llama_server):
    set_models_auth("sekret-key")
    try:
        res = await client.post(
            "/api/launcher/launch",
            json={
                "model_id": "test-model",
                "backend": "external",
                "host": "127.0.0.1",
                "port": 18080,
                "api_key": "sekret-key",
            },
        )
        assert res.status_code == 200
        assert res.json()["state"] == "running"
        await client.post(f"/api/launcher/stop/{res.json()['process_id']}")
    finally:
        set_models_auth(None)


async def test_chat_completions_rechaza_endpoint_publico_por_sse(client):
    # El chat reporta el rechazo como evento SSE de error (mismo canal que un
    # server caído), sin abrir conexión.
    res = await client.post(
        "/api/chat/completions",
        json={
            "endpoint": "http://8.8.8.8:8080",
            "messages": [{"role": "user", "content": "hola"}],
        },
    )
    assert res.status_code == 200
    assert '"type": "error"' in res.text
    assert "red local" in res.text


async def test_chat_endpoint_models_rechaza_publico_con_422(client):
    res = await client.get("/api/chat/endpoint-models", params={"url": "http://8.8.8.8:8080"})
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]


async def test_chat_capabilities_no_toca_endpoint_publico(client):
    # Honesto: sin conexión, reachable=False.
    res = await client.get("/api/chat/capabilities", params={"endpoint": "http://8.8.8.8:8080"})
    assert res.status_code == 200
    assert res.json()["reachable"] is False


async def test_estimate_con_endpoint_no_local_422(client):
    # /estimate sondea el endpoint (/tokenize): un endpoint público se rechaza
    # con el mismo 422 y texto que /chat y /endpoint-models, sin abrir conexión.
    res = await client.post(
        "/api/chat/estimate",
        json={
            "endpoint": "http://8.8.8.8:8080",
            "messages": [{"role": "user", "content": "hola"}],
        },
    )
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]


async def test_estimate_con_endpoint_local_sigue_funcionando(client, mock_llama_server):
    # Regresión del guard (mismo criterio que test_launcher_external_local):
    # 127.0.0.1 pasa igual que antes y la medición funciona.
    res = await client.post(
        "/api/chat/estimate",
        json={
            "endpoint": mock_llama_server,
            "messages": [{"role": "user", "content": "hola"}],
        },
    )
    assert res.status_code == 200
    assert res.json()["tokens"] > 0


async def test_benchmark_run_rechaza_endpoint_publico_con_422(client):
    res = await client.post(
        "/api/benchmark/run",
        json={
            "endpoint": "http://8.8.8.8:8080",
            "model_name": "x",
            "sets": ["no-existe"],
        },
    )
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]


async def test_benchmark_judge_rechaza_endpoint_publico_con_422(client):
    # El endpoint del juez es también una conexión del backend.
    res = await client.post(
        "/api/benchmark/run/de-ad-hoc/judge",
        json={"endpoint": "https://34.10.2.1", "model": "juez", "api_key": ""},
    )
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]


# --------------------------------------------------------------------------
# Wiring rodaja (a): maestro ON sin el sub-toggle del módulo = rechazo igual
# --------------------------------------------------------------------------


async def test_launcher_external_maestro_sin_modulo_rechaza(client):
    with _network_flags(allow_external_endpoints=True):
        res = await client.post(
            "/api/launcher/launch",
            json={"model_id": "", "backend": "external", "host": "8.8.8.8", "port": 18080},
        )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "error"
    assert "red local" in data["error_message"]
    assert "servidores externos" in data["error_message"]


async def test_launcher_external_con_modulo_adoptada_local(client, mock_llama_server):
    # Con el permiso completo la adopción local sigue igual (regresión).
    with _network_flags(allow_external_endpoints=True, allow_external_launcher=True):
        res = await client.post(
            "/api/launcher/launch",
            json={"model_id": "", "backend": "external", "host": "127.0.0.1", "port": 18080},
        )
    assert res.status_code == 200
    data = res.json()
    assert data["state"] == "running"
    await client.post(f"/api/launcher/stop/{data['process_id']}")


async def test_chat_completions_maestro_sin_modulo_rechaza_por_sse(client):
    with _network_flags(allow_external_endpoints=True):
        res = await client.post(
            "/api/chat/completions",
            json={
                "endpoint": "http://8.8.8.8:8080",
                "messages": [{"role": "user", "content": "hola"}],
            },
        )
    assert res.status_code == 200
    assert '"type": "error"' in res.text
    assert "red local" in res.text
    assert "Chat" in res.text


async def test_chat_endpoint_models_maestro_sin_modulo_422(client):
    with _network_flags(allow_external_endpoints=True):
        res = await client.get("/api/chat/endpoint-models", params={"url": "http://8.8.8.8:8080"})
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]


async def test_chat_endpoint_models_local_funciona_con_permiso_completo(client, mock_llama_server):
    # Positivo: el modo avanzado activo no toca los endpoints locales.
    with _network_flags(allow_external_endpoints=True, allow_external_chat=True):
        res = await client.get("/api/chat/endpoint-models", params={"url": "http://127.0.0.1:18080"})
    assert res.status_code == 200


async def test_benchmark_run_maestro_sin_modulo_rechaza_con_422(client):
    with _network_flags(allow_external_endpoints=True):
        res = await client.post(
            "/api/benchmark/run",
            json={
                "endpoint": "http://8.8.8.8:8080",
                "model_name": "x",
                "sets": ["no-existe"],
            },
        )
    assert res.status_code == 422
    assert "red local" in res.json()["detail"]
    assert "Benchmark" in res.json()["detail"]
