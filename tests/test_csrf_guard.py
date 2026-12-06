"""Tests del guard de Origin para requests state-changing de /api (SEC2-01).

Cualquier web que el usuario tenga abierta podía disparar un form POST
cross-origin simple (sin preflight; el ataque no necesita leer la respuesta)
a la API local de puerto fijo y gatillar resets destructivos como
/api/config/reset o /api/runtime/reset. El guard rechaza POST/PUT/PATCH/DELETE
bajo /api cuyo header `Origin` no sea confiable: la lista CORS, un host
loopback/Tauri en cualquier puerto (dev de Vite con changeOrigin, webview de
Tauri en 127.0.0.1:<puerto>) o el propio Host del request. Los clientes sin
`Origin` (curl, glyvex-provisions, la suite) y los métodos seguros siguen
iguales que antes.
"""

import pytest

EVIL = "https://evil.example"


async def test_post_sin_origin_pasa(client):
    # Cliente no-navegador: sin Origin el reset entra (estado aislado en tmp).
    res = await client.post("/api/config/reset")
    assert res.status_code == 200


async def test_post_origin_evil_bloqueado_con_detail(client):
    res = await client.post("/api/config/reset", headers={"Origin": EVIL})
    assert res.status_code == 403
    assert "detail" in res.json()


async def test_origin_null_bloqueado(client):
    # iframes sandbox / data: URLs mandan "null": no es un origen fingible.
    res = await client.post("/api/config/reset", headers={"Origin": "null"})
    assert res.status_code == 403


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
async def test_todos_los_state_changing_bloqueados_con_origin_evil(client, method):
    # El guard corta antes del endpoint: la ruta no necesita existir.
    res = await getattr(client, method)("/api/chat/conversations/xyz",
                                        headers={"Origin": EVIL})
    assert res.status_code == 403


@pytest.mark.parametrize("origin", [
    "http://localhost:5173",   # default de GLYVEX_CORS_ORIGINS
    "http://127.0.0.1:5173",   # dev server de Vite (cambia el Host: changeOrigin)
    "http://tauri.localhost",  # webview Tauri en plataformas donde aplica
    "tauri://localhost",       # asset protocol de Tauri
    "http://testserver",       # mismo Host que el request (base_url del cliente)
])
async def test_origins_confiables_pasan(client, origin):
    res = await client.post("/api/config/reset", headers={"Origin": origin})
    assert res.status_code == 200


async def test_lista_cors_custom_del_env_pasa(monkeypatch, client):
    monkeypatch.setenv("GLYVEX_CORS_ORIGINS", "http://mi-app.local")
    res = await client.post("/api/config/reset",
                            headers={"Origin": "http://mi-app.local"})
    assert res.status_code == 200


async def test_get_con_origin_evil_no_bloquea(client):
    res = await client.get("/api/config", headers={"Origin": EVIL})
    assert res.status_code == 200


async def test_endpoints_citados_en_la_auditoria_bloqueados(client):
    for path in ("/api/runtime/reset", "/api/stt/runtime/reset"):
        res = await client.post(path, headers={"Origin": EVIL})
        assert res.status_code == 403, path


async def test_rutas_fuera_de_api_no_toca_el_guard(client):
    # /gx-version.json no es /api: el guard ni lo mira. El status lo pone el
    # router (405 si la SPA está montada, 404 si no) — nunca el 403 del guard.
    res = await client.post("/gx-version.json", headers={"Origin": EVIL})
    assert res.status_code != 403


async def test_preflight_options_lo_resuelve_cors(client):
    # OPTIONS no es state-changing: el guard lo deja pasar y CORSMiddleware
    # responde el preflight (nunca el 403 JSON del guard).
    res = await client.options("/api/config/reset", headers={
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
    })
    assert res.status_code != 403