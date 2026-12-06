"""Tests de SEC2-05/SEC2-06: CSP y cabeceras de seguridad en el serve estático,
coherencia con la CSP declarada en tauri.conf.json y permisos de capabilities.

Tres capas del mismo hallazgo, un solo sitio de verdad:
- el backend es quien sirve el documento en TODOS los modos (bundle y navegador),
  así que la CSP efectiva es la de backend/csp.py;
- tauri.conf.json declara la misma política para el documento de la shell;
- capabilities/ deja de conceder los sets amplios (updater:default, dialog:default)
  y pasa a los permisos exactos que consume el frontend (SEC2-21).
"""

import json
import re
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

import csp as csp_module
import main as main_module

SRC_TAURI = Path(__file__).resolve().parent.parent / "src-tauri"


@pytest.fixture
def dist(tmp_path):
    d = tmp_path / "dist"
    (d / "assets").mkdir(parents=True)
    (d / "fonts").mkdir()
    (d / "index.html").write_text("<doctype html><title>INDEX</title>", encoding="utf-8")
    (d / "assets" / "index-Du8mS_7q.js").write_text("console.log('x')", encoding="utf-8")
    (d / "fonts" / "glyvex-sans-wght.woff2").write_bytes(b"\0\1\2woff2")
    return d


@pytest.fixture
async def dist_client(dist):
    app = FastAPI()
    main_module.mount_frontend(app, dist)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as ac:
        yield ac


def _policy_directives(policy: str) -> dict[str, set[str]]:
    """CSP -> {directive: set(fuentes)} para comparar sin depender del orden."""
    out = {}
    for part in policy.split(";"):
        part = part.strip()
        if not part:
            continue
        name, *sources = part.split()
        out[name] = set(sources)
    return out


async def test_index_lleva_csp_y_headers_de_seguridad(dist_client):
    # El documento es el único lugar donde la CSP tiene efecto: index.html (y
    # cualquier ruta SPA que cae en él) debe servirla junto con nosniff/DENY.
    r = await dist_client.get("/launcher")
    assert r.status_code == 200
    assert r.headers["content-security-policy"] == csp_module.CSP_POLICY
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"


async def test_csp_permite_lo_que_la_ui_usa_y_bloca_remotos(dist_client):
    r = await dist_client.get("/")
    directives = _policy_directives(r.headers["content-security-policy"])
    # Scripts del bundle + el inline anti-flash de index.html.
    assert directives["script-src"] == {"'self'", "'unsafe-inline'"}
    # Fetch y WebSocket al propio origen: la escalera de puertos completa y ws:.
    assert directives["connect-src"] == {"'self'"} | {
        f"{scheme}://127.0.0.1:{port}"
        for scheme in ("http", "ws")
        for port in range(7981, 7991)
    }
    # Previews de imagen/audio en cliente (blob:) y SVG inline en CSS (data:).
    assert directives["img-src"] == {"'self'", "data:", "blob:"}
    assert directives["media-src"] == {"'self'", "blob:"}
    # Nada de orígenes remotos: la app es 100% local.
    remote = {
        s
        for sources in directives.values()
        for s in sources
        if re.match(r"^(https?|ws|wss)://", s) and "127.0.0.1" not in s
    }
    assert remote == set()
    assert directives["object-src"] == {"'none'"}
    assert directives["frame-ancestors"] == {"'none'"}


async def test_recursos_del_bundle_sin_csp_con_nosniff(dist_client):
    # Los chunks y las fuentes no son documentos: llevan nosniff, no CSP.
    r = await dist_client.get("/assets/index-Du8mS_7q.js")
    assert r.status_code == 200
    assert "content-security-policy" not in r.headers
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    # Caché intacta: las cabeceras nuevas no pueden tocar el contrato existente.
    assert r.headers["cache-control"] == main_module._CACHE_IMMUTABLE

    r = await dist_client.get("/fonts/glyvex-sans-wght.woff2")
    assert r.status_code == 200
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == main_module._CACHE_REVALIDATE


def test_csp_de_tauri_conf_es_la_misma_politica():
    # La CSP declarada en la shell debe ser idéntica a la que sirve el backend:
    # si alguna vez la webview carga el documento desde el origen del bundle, la
    # política que aplica es esta y no otra.
    conf = json.loads((SRC_TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
    declared = conf["app"]["security"]["csp"]
    assert declared == csp_module.CSP_POLICY


def test_capabilities_solo_usan_permisos_conocidos():
    # SEC2-06/SEC2-21: las capabilities deben referir permisos que existen en
    # los manifests del build (plugins) o en los permission sets propios
    # (permissions/*.toml). Un typo aquí rompe el build de Tauri en CI.
    acl_path = SRC_TAURI / "gen" / "schemas" / "acl-manifests.json"
    if not acl_path.exists():
        # gen/schemas lo genera el build de Tauri y no está versionado: el job
        # backend de CI no construye la shell, así que este guard solo aplica con
        # un build local. El gate duro de los typos sigue siendo el build real de
        # Tauri (workflows NSIS/AppImage). Fix CI post-9716719: sin este guard el
        # job backend reventaba con FileNotFoundError.
        pytest.skip("acl-manifests.json no generado (requiere un build de Tauri)")
    manifests = json.loads(acl_path.read_text(encoding="utf-8"))
    known = {"core:default"}
    for plugin, manifest in manifests.items():
        for name in manifest.get("permissions", {}):
            known.add(f"{plugin}:{name}")
        for name in manifest.get("permission_sets", {}):
            known.add(f"{plugin}:{name}")
    for toml_path in (SRC_TAURI / "permissions").glob("*.toml"):
        for identifier in re.findall(
            r'identifier\s*=\s*"([^"]+)"', toml_path.read_text(encoding="utf-8")
        ):
            known.add(identifier)

    caps = {}
    for cap_path in sorted((SRC_TAURI / "capabilities").glob("*.json")):
        cap = json.loads(cap_path.read_text(encoding="utf-8"))
        caps[cap["identifier"]] = cap
        unknown = [p for p in cap["permissions"] if p not in known]
        assert not unknown, f"{cap_path.name}: permisos desconocidos {unknown}"

    # Split por origen (SEC2-06): default = orígenes locales de la shell,
    # backend = la escalera del backend, que es donde corre la UI en producción.
    assert set(caps) == {"default", "backend"}
    granted_local = set(caps["default"]["permissions"])
    granted_backend = set(caps["backend"]["permissions"])
    assert caps["default"].get("remote") is None
    assert caps["default"]["local"] is True

    # Ningún origen conserva los sets amplios que concedía el archivo único:
    # updater deja de ser :default (SEC2-21) y dialog queda solo en allow-open.
    for granted in (granted_local, granted_backend):
        assert "updater:default" not in granted
        assert "dialog:default" not in granted
        assert {"updater:allow-check", "updater:allow-download-and-install"} <= granted
        assert "dialog:allow-open" in granted
        assert "shell:allow-open" in granted and "process:allow-restart" in granted
        assert {"sidecar-control", "ui-lang", "core:default"} <= granted

    # Ambos orígenes tienen exactamente la misma capacidad funcional: el split no
    # amplió la superficie de ninguno, solo la dejó declarada por origen.
    assert granted_local == granted_backend

    # Los orígenes remotos con permisos de sistema siguen acotados a la escalera
    # de puertos del sidecar, sin wildcards.
    urls = caps["backend"]["remote"]["urls"]
    assert urls == [f"http://127.0.0.1:{port}" for port in range(7981, 7991)]
