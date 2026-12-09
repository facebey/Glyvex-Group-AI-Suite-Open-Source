"""Tests de themes.py — temas externos desde archivos (TH-2)."""

import json
import os

import themes as themes_module


def _make_theme(name, css="--color-glyvex-accent: #ff00aa;\n", extra=None):
    d = themes_module.THEMES_DIR / name
    d.mkdir(parents=True, exist_ok=True)
    if css is not None:
        (d / "theme.css").write_text(css, encoding="utf-8")
    for fname, content in (extra or {}).items():
        p = d / fname
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
    return d


# --------------------------------------------------------------------------
# Puros (sin app)
# --------------------------------------------------------------------------


async def test_swatch_prefers_accent():
    css = ":root { --color-glyvex-bg: #101010; --color-glyvex-accent: #123456; }"
    assert themes_module.swatch_from_css(css) == "#123456"


async def test_swatch_falls_back_to_bg():
    css = ":root { --color-glyvex-bg: #f0f0f0; }"
    assert themes_module.swatch_from_css(css) == "#f0f0f0"


async def test_swatch_rejects_var_and_garbage():
    css = ":root { --color-glyvex-accent: var(--x); --color-glyvex-bg: not a color }"
    assert themes_module.swatch_from_css(css) == themes_module.DEFAULT_SWATCH


async def test_swatch_no_tokens():
    assert themes_module.swatch_from_css("body { color: red }") == themes_module.DEFAULT_SWATCH


async def test_theme_name_re():
    rx = themes_module.THEME_NAME_RE
    assert rx.match("Mi Tema")
    assert rx.match("my-theme.v2")
    assert rx.match("a")
    assert not rx.match("")
    assert not rx.match(" leading")
    assert not rx.match(".hidden")
    assert not rx.match("con/slash")
    assert not rx.match("x" * 65)


# --------------------------------------------------------------------------
# Listado (sobre THEMES_DIR redirigido por _isolated_state)
# --------------------------------------------------------------------------


async def test_list_empty_when_no_dir():
    assert themes_module.list_themes() == []


async def test_list_ignores_loose_files_and_cssless_folders():
    themes_module.THEMES_DIR.mkdir(parents=True, exist_ok=True)
    (themes_module.THEMES_DIR / "suelta.css").write_text("a{color:red}", encoding="utf-8")
    (themes_module.THEMES_DIR / "sin-css").mkdir()
    (themes_module.THEMES_DIR / "sin-css" / "leeme.txt").write_text("no soy tema", encoding="utf-8")
    assert themes_module.list_themes() == []


async def test_list_detects_theme_and_parses_swatch():
    _make_theme("Mi Tema")
    found = themes_module.list_themes()
    assert [t["name"] for t in found] == ["Mi Tema"]
    t = found[0]
    assert t["files"] == ["theme.css"]
    assert t["swatch"] == "#ff00aa"
    assert isinstance(t["mtime"], int) and t["mtime"] > 0


async def test_list_multiple_css_alphabetical_and_hidden_skipped():
    d = _make_theme("multi", css=None)
    (d / "b.css").write_text(":root { --color-glyvex-bg: #222; }", encoding="utf-8")
    (d / "a.css").write_text(":root { --color-glyvex-accent: #abcabc; }", encoding="utf-8")
    hidden = themes_module.THEMES_DIR / ".oculto"
    hidden.mkdir()
    (hidden / "theme.css").write_text("a{}", encoding="utf-8")
    found = themes_module.list_themes()
    assert [t["name"] for t in found] == ["multi"]
    assert found[0]["files"] == ["a.css", "b.css"]
    # El swatch sale del primer CSS en orden de carga (a.css).
    assert found[0]["swatch"] == "#abcabc"


async def test_mtime_tracks_texture_edits():
    d = _make_theme("tex", extra={"fondo.png": b"\x89PNG"})
    m1 = themes_module.list_themes()[0]["mtime"]
    (d / "fondo.png").write_bytes(b"\x89PNG\x02")
    os.utime(d / "fondo.png", (2_000_000_000, 2_000_000_000))
    m2 = themes_module.list_themes()[0]["mtime"]
    assert m2 == 2_000_000_000 > m1


# --------------------------------------------------------------------------
# API (contra la app; el endpoint lee THEMES_DIR en cada request)
# --------------------------------------------------------------------------


async def test_api_list_empty(client):
    res = await client.get("/api/themes")
    assert res.status_code == 200
    assert res.json() == {"themes": []}


async def test_api_serve_css(client):
    _make_theme("Mi Tema", css=":root { --color-glyvex-accent: #123456; }\n")
    res = await client.get("/api/themes/Mi%20Tema/theme.css")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/css")
    assert res.headers["cache-control"] == "no-cache"
    assert "--color-glyvex-accent" in res.text


async def test_api_serve_texture(client):
    png = b"\x89PNG\r\n\x1a\n"
    _make_theme("tex", extra={"sub/fondo.png": png})
    res = await client.get("/api/themes/tex/sub/fondo.png")
    assert res.status_code == 200
    assert res.content == png
    assert res.headers["content-type"] == "image/png"


async def test_api_404s(client):
    _make_theme("ok")
    for path in (
        "/api/themes/ausente/theme.css",        # carpeta inexistente
        "/api/themes/ok/falta.css",              # archivo inexistente
        "/api/themes/a%2fb/theme.css",           # slash en el nombre
        "/api/themes/..%2fconfig.json",          # traversal en el nombre
        "/api/themes/ok/..%2f..%2fconfig.json",  # traversal en el archivo
        "/api/themes/ok/",                       # sin archivo
    ):
        res = await client.get(path)
        assert res.status_code == 404, path


# --------------------------------------------------------------------------
# POST /api/themes — guardar desde el Estudio de temas (TH-3 Etapa 1)
# --------------------------------------------------------------------------

_OK_CSS = (
    "/* Tema de prueba */\n:root {\n  color-scheme: dark;\n"
    "  --color-glyvex-accent: #123456;\n  --color-glyvex-bg: #010101;\n}\n"
)


async def test_post_creates_theme_and_returns_card(client):
    res = await client.post("/api/themes", json={"name": "Mi Tema", "css": _OK_CSS})
    assert res.status_code == 201
    card = res.json()
    assert card["name"] == "Mi Tema"
    assert card["files"] == ["theme.css"]
    assert card["swatch"] == "#123456"
    assert isinstance(card["mtime"], int) and card["mtime"] > 0
    # Aparece en el listado y se sirve como cualquier tema externo (TH-2).
    listed = (await client.get("/api/themes")).json()["themes"]
    assert [t["name"] for t in listed] == ["Mi Tema"]
    served = await client.get("/api/themes/Mi%20Tema/theme.css")
    assert served.status_code == 200
    assert served.headers["cache-control"] == "no-cache"
    assert "color-scheme: dark" in served.text


async def test_post_rejects_bad_names(client):
    # El backend recorta espacios primero (" Mi Tema " es un nombre válido
    # tras el recorte); acá van solo los que siguen siendo inválidos.
    for name in ("", "con/slash", ".oculto", "..punto", "x" * 65):
        res = await client.post("/api/themes", json={"name": name, "css": _OK_CSS})
        assert res.status_code == 422, name


async def test_post_rejects_builtin_names_case_insensitive(client):
    for name in ("dark", "Dark", "MATRIX", "Metallic"):
        res = await client.post("/api/themes", json={"name": name, "css": _OK_CSS})
        assert res.status_code == 422, name


async def test_post_requires_color_scheme(client):
    css = ":root { --color-glyvex-bg: #010101; }"
    res = await client.post("/api/themes", json={"name": "sin-scheme", "css": css})
    assert res.status_code == 422
    assert "color-scheme" in res.json()["detail"]


async def test_post_rejects_remote_urls(client):
    for css in (
        _OK_CSS + "body { background: url(https://x.io/f.png); }",
        _OK_CSS + "@import url('http://x.io/a.css');",
    ):
        res = await client.post("/api/themes", json={"name": "remoto", "css": css})
        assert res.status_code == 422, css[-40:]
    assert themes_module.list_themes() == []  # no quedó media escritura


async def test_post_rejects_empty_and_oversize(client):
    res = await client.post("/api/themes", json={"name": "vacio", "css": "   \n"})
    assert res.status_code == 422
    big = _OK_CSS + ("/* relleno */" * 20000)  # >128 KB
    res = await client.post("/api/themes", json={"name": "grande", "css": big})
    assert res.status_code == 413


async def test_post_conflict_and_overwrite(client):
    d = _make_theme("repetido", extra={"texturas/fondo.png": b"\x89PNG"})
    res = await client.post("/api/themes", json={"name": "repetido", "css": _OK_CSS})
    assert res.status_code == 409
    # overwrite reemplaza SOLO theme.css y preserva lo demás de la carpeta.
    res = await client.post(
        "/api/themes",
        json={"name": "repetido", "css": _OK_CSS.replace("#123456", "#abcdef"),
              "overwrite": True},
    )
    assert res.status_code == 201
    assert res.json()["swatch"] == "#abcdef"
    assert (d / "texturas/fondo.png").read_bytes() == b"\x89PNG"
    served = await client.get("/api/themes/repetido/theme.css")
    assert "#abcdef" in served.text


async def test_post_requires_fields(client):
    res = await client.post("/api/themes", json={"name": "sin-css"})
    assert res.status_code == 422


# --------------------------------------------------------------------------
# POST /api/themes con texturas (TH-3 Etapa 2a)
# --------------------------------------------------------------------------

_PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24
_JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 24
_WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8


def _b64(raw: bytes) -> str:
    import base64
    return base64.b64encode(raw).decode()


async def test_post_with_texture(client):
    css = _OK_CSS + '.gx-app { background-image: url("./foto.png"); }\n'
    res = await client.post(
        "/api/themes",
        json={"name": "con-textura", "css": css,
              "assets": [{"name": "foto.png", "data": _b64(_PNG)}]},
    )
    assert res.status_code == 201
    # La textura queda en la carpeta y se sirve como cualquier archivo del
    # tema; la url("./foto.png") del CSS resuelve contra esa ruta (TH-2).
    served = await client.get("/api/themes/con-textura/foto.png")
    assert served.status_code == 200
    assert served.content == _PNG
    assert served.headers["content-type"] == "image/png"


async def test_post_accepts_jpeg_and_webp(client):
    for i, (ext, raw) in enumerate((("jpg", _JPEG), ("webp", _WEBP))):
        res = await client.post(
            "/api/themes",
            json={"name": f"img-{i}", "css": _OK_CSS,
                  "assets": [{"name": f"t.{ext}", "data": _b64(raw)}]},
        )
        assert res.status_code == 201, ext


async def test_post_rejects_bad_textures(client):
    cases = [
        ("foto.gif", _b64(_PNG)),                          # extensión no admitida
        (".png", _b64(_PNG)),                              # nombre vacío/oculto
        ("sub/foto.png", _b64(_PNG)),                      # subcarpeta no admitida
        ("foto.png", "no es base64 !!"),                   # base64 inválido
        ("foto.png", ""),                                   # vacío
        ("foto.png", _b64(b"esto no es un png")),          # magic mismatch
        ("foto.jpg", _b64(_PNG)),                          # jpeg con bytes png
        ("foto.webp", _b64(b"RIFF\x10\x00\x00\x00XXXX")), # RIFF sin WEBP
        ("foto.png", _b64(b"x" * (2 * 1024 * 1024 + 1))), # >2 MB
    ]
    for fname, data in cases:
        res = await client.post(
            "/api/themes",
            json={"name": "tex-mala", "css": _OK_CSS,
                  "assets": [{"name": fname, "data": data}]},
        )
        assert res.status_code == 422, fname
    assert themes_module.list_themes() == []  # ninguna escritura parcial


async def test_post_limits_asset_count(client):
    many = [{"name": f"t{i}.png", "data": _b64(_PNG)} for i in range(5)]
    res = await client.post(
        "/api/themes", json={"name": "muchas", "css": _OK_CSS, "assets": many},
    )
    assert res.status_code == 422


async def test_post_overwrite_replaces_named_texture_and_keeps_others(client):
    d = _make_theme("rep-tex", extra={"extra/mesa.png": b"extra",
                                      "texture-old.png": b"vieja"})
    res = await client.post(
        "/api/themes",
        json={"name": "rep-tex", "css": _OK_CSS, "overwrite": True,
              "assets": [{"name": "texture-old.png", "data": _b64(_PNG)}]},
    )
    assert res.status_code == 201
    assert (d / "texture-old.png").read_bytes() == _PNG       # reemplazada
    assert (d / "extra/mesa.png").read_bytes() == b"extra"    # preservada


# --------------------------------------------------------------------------
# POST /api/themes con receta del estudio (TH-3 Etapa 2c)
# --------------------------------------------------------------------------


def _recipe(**over):
    """Receta mínima válida, espejo de buildRecipe en themeStudio.js."""
    base = {
        "studioVersion": 1,
        "mode": "dark",
        "accent": "#123456",
        "tint": 40,
        "overrides": {"ok": "#22ff88"},
        "texture": None,
    }
    base.update(over)
    return base


async def test_post_with_recipe_writes_theme_json(client):
    res = await client.post(
        "/api/themes", json={"name": "con-receta", "css": _OK_CSS, "recipe": _recipe()},
    )
    assert res.status_code == 201
    assert res.json()["hasRecipe"] is True
    d = themes_module.THEMES_DIR / "con-receta"
    saved = json.loads((d / "theme.json").read_text(encoding="utf-8"))
    assert saved["accent"] == "#123456"
    assert saved["overrides"] == {"ok": "#22ff88"}
    # theme.json se sirve como cualquier archivo del tema: es la vía que usan
    # "Abrir" y "Exportar" en la galería.
    served = await client.get("/api/themes/con-receta/theme.json")
    assert served.status_code == 200
    assert json.loads(served.text)["studioVersion"] == 1


async def test_post_without_recipe_keeps_2b_behavior(client):
    res = await client.post("/api/themes", json={"name": "solo-css", "css": _OK_CSS})
    assert res.status_code == 201
    assert res.json()["hasRecipe"] is False
    assert not (themes_module.THEMES_DIR / "solo-css/theme.json").exists()


async def test_post_overwrite_updates_and_preserves_recipe(client):
    await client.post(
        "/api/themes", json={"name": "rep-recipe", "css": _OK_CSS, "recipe": _recipe(tint=40)},
    )
    d = themes_module.THEMES_DIR / "rep-recipe"
    res = await client.post(
        "/api/themes",
        json={"name": "rep-recipe", "css": _OK_CSS, "overwrite": True, "recipe": _recipe(tint=80)},
    )
    assert res.status_code == 201
    assert json.loads((d / "theme.json").read_text(encoding="utf-8"))["tint"] == 80
    # Sin recipe en el body la existente se deja intacta (re-guardar un tema
    # abierto "a mano" no rompe su receta).
    res = await client.post(
        "/api/themes", json={"name": "rep-recipe", "css": _OK_CSS, "overwrite": True},
    )
    assert res.status_code == 201
    assert json.loads((d / "theme.json").read_text(encoding="utf-8"))["tint"] == 80
    assert list(d.glob("theme.json")) == [d / "theme.json"]  # un solo sidecar


async def test_post_rejects_invalid_recipes(client):
    bad = [
        _recipe(studioVersion=2),
        _recipe(mode="neon"),
        _recipe(accent="rojito"),
        _recipe(accent="#12345"),
        _recipe(tint=120),
        _recipe(tint="40"),
        _recipe(tint=True),
        _recipe(overrides={"invento": "#222222"}),
        _recipe(overrides={"ok": "rojito"}),
        _recipe(overrides="no"),
        _recipe(texture="no"),
        _recipe(texture={"file": "foto.exe", "preset": False, "app": True, "scale": "tile"}),
        _recipe(texture={"file": "foto.png", "preset": "no", "app": True, "scale": "tile"}),
        _recipe(texture={"file": "foto.png", "preset": False, "app": False, "cards": False, "scale": "tile"}),
        _recipe(texture={"file": "foto.png", "preset": False, "app": True, "scale": "zoom"}),
        # preset que no es una de las built-in / upload sin su asset enviado
        _recipe(texture={"file": "texture-unknown.png", "preset": True, "app": True, "scale": "tile"}),
        _recipe(texture={"file": "foto.png", "preset": False, "app": True, "scale": "tile"}),
        {"studioVersion": 1},
    ]
    for r in bad:
        res = await client.post(
            "/api/themes", json={"name": "mala-receta", "css": _OK_CSS, "recipe": r},
        )
        assert res.status_code == 422, str(r)[:80]
    # Receta >64 KB
    huge = _recipe()
    huge["padding"] = "x" * 70000
    res = await client.post(
        "/api/themes", json={"name": "receta-grande", "css": _OK_CSS, "recipe": huge},
    )
    assert res.status_code == 422
    assert "Receta demasiado grande" in res.json()["detail"]
    assert themes_module.list_themes() == []  # ninguna escritura parcial


async def test_post_accepts_recipes_with_textures(client):
    # Preset built-in: válida sin enviar el asset (la app la conoce).
    res = await client.post(
        "/api/themes",
        json={
            "name": "receta-preset",
            "css": _OK_CSS,
            "recipe": _recipe(texture={
                "file": "texture-weave.png", "preset": True,
                "app": True, "cards": False, "scale": "cover",
            }),
        },
    )
    assert res.status_code == 201
    # Textura subida: la receta debeReferenciar un asset efectivamente enviado.
    css = _OK_CSS + '.gx-app { background-image: url("./foto.png"); }\n'
    res = await client.post(
        "/api/themes",
        json={
            "name": "receta-upload",
            "css": css,
            "assets": [{"name": "foto.png", "data": _b64(_PNG)}],
            "recipe": _recipe(texture={
                "file": "foto.png", "preset": False,
                "app": True, "cards": True, "scale": "tile",
            }),
        },
    )
    assert res.status_code == 201
    assert (themes_module.THEMES_DIR / "receta-upload/foto.png").read_bytes() == _PNG


async def test_list_exposes_has_recipe_flag(client):
    _make_theme("manual")  # tema hecho a mano: sin receta
    await client.post(
        "/api/themes", json={"name": "con-receta", "css": _OK_CSS, "recipe": _recipe()},
    )
    listed = (await client.get("/api/themes")).json()["themes"]
    flags = {t["name"]: t["hasRecipe"] for t in listed}
    assert flags == {"manual": False, "con-receta": True}


# --------------------------------------------------------------------------
# DELETE — borrar temas de la galería (TH-3 Etapa 2d)
# --------------------------------------------------------------------------


async def test_delete_removes_the_whole_theme_folder(client):
    res = await client.post(
        "/api/themes",
        json={
            "name": "a-borrar",
            "css": _OK_CSS,
            "assets": [{"name": "foto.png", "data": _b64(_PNG)}],
            "recipe": _recipe(),
        },
    )
    assert res.status_code == 201
    d = themes_module.THEMES_DIR / "a-borrar"
    assert d.is_dir()

    res = await client.delete("/api/themes/a-borrar")
    assert res.status_code == 200
    assert res.json() == {"deleted": "a-borrar"}

    # Un tema es su carpeta: no queda nada (CSS, recipe ni texturas).
    assert not d.exists()
    listed = (await client.get("/api/themes")).json()["themes"]
    assert [t["name"] for t in listed] == []
    served = await client.get("/api/themes/a-borrar/theme.css")
    assert served.status_code == 404


async def test_delete_rejects_bad_and_builtin_names(client):
    # Un nombre vacío no llega ni a la ruta (el segmento {name} exige 1+ chars):
    # los que sí llegan a la puerta son los inválidos de THEME_NAME_RE.
    for name in (".oculto", "..punto", "x" * 65, "dark", "Dark", "MATRIX"):
        res = await client.delete(f"/api/themes/{name}")
        assert res.status_code == 422, name


async def test_delete_404_when_theme_missing(client):
    res = await client.delete("/api/themes/no-existe")
    assert res.status_code == 404
