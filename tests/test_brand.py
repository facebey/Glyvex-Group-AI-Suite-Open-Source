"""Tests de brand.py — branding white-label del licenciado (BR-1, Nivel A)."""

import base64
import json

import brand as brand_module

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 20
WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 "
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 20
NOT_IMAGE = b"MZ\x90\x00no soy imagen"


def _write_brand(**fields):
    brand_module.BRAND_DIR.mkdir(parents=True, exist_ok=True)
    (brand_module.BRAND_DIR / "brand.json").write_text(
        json.dumps(fields, ensure_ascii=False), encoding="utf-8"
    )


def _valid(**over):
    data = {"format": "glyvex-brand", "version": 1, "name": "Clínica Norte",
            "theme": "carbon"}
    data.update(over)
    return data


# --------------------------------------------------------------------------
# Puros (sin app)
# --------------------------------------------------------------------------


async def test_parse_valid_minimo():
    brand, errors = brand_module.parse_brand(json.dumps(_valid()).encode())
    assert errors == []
    assert brand["name"] == "Clínica Norte"
    assert brand["theme"] == "carbon"
    assert brand["logo"] is False
    assert "tagline" not in brand


async def test_parse_acepta_builtin_y_externo_y_tagline():
    for theme in ("dark", "Mi Tema_1"):
        brand, errors = brand_module.parse_brand(
            json.dumps(_valid(theme=theme, tagline="Salud cerca tuyo")).encode()
        )
        assert errors == []
        assert brand["theme"] == theme
        assert brand["tagline"] == "Salud cerca tuyo"


async def test_parse_rechaza_formato_y_version():
    for over in ({"format": "otro"}, {"version": 2}):
        brand, errors = brand_module.parse_brand(
            json.dumps(_valid(**over)).encode()
        )
        assert brand is None
        assert errors


async def test_parse_name_obligatorio_y_limpio():
    brand, _ = brand_module.parse_brand(json.dumps(_valid(name="  ")).encode())
    assert brand is None
    brand, _ = brand_module.parse_brand(json.dumps(_valid(name=None)).encode())
    assert brand is None
    brand, _ = brand_module.parse_brand(
        json.dumps(_valid(name="A" * 49)).encode()
    )
    assert brand is None
    # multiline / controles -> rechazado (es texto de título de ventana)
    brand, _ = brand_module.parse_brand(
        json.dumps(_valid(name="dos\nlíneas")).encode()
    )
    assert brand is None
    # recorte aceptado
    brand, _ = brand_module.parse_brand(
        json.dumps(_valid(name="  Clínica  ")).encode()
    )
    assert brand["name"] == "Clínica"


async def test_parse_theme_rechaza_nombres_raros():
    for theme in ("", "mal/tema", "../escape", "x" * 65, " inicio"):
        brand, errors = brand_module.parse_brand(
            json.dumps(_valid(theme=theme)).encode()
        )
        assert brand is None, theme


async def test_parse_json_invalido():
    brand, errors = brand_module.parse_brand(b"{no json")
    assert brand is None and errors
    brand, errors = brand_module.parse_brand(b"[1,2]")
    assert brand is None and errors
    brand, errors = brand_module.parse_brand(b"\xff\xfe")
    assert brand is None and errors


async def test_parse_bytes_excesivos():
    big = json.dumps(_valid(tagline="x" * 200)).encode() + b" " * (
        brand_module.MAX_BRAND_JSON_BYTES
    )
    brand, errors = brand_module.parse_brand(big)
    assert brand is None and errors


async def test_parse_logo_valido_y_warnings_no_invalidan():
    brand_module.BRAND_DIR.mkdir(parents=True, exist_ok=True)
    (brand_module.BRAND_DIR / "logo.png").write_bytes(PNG)
    brand, errors = brand_module.parse_brand(
        json.dumps(_valid(logo="logo.png")).encode()
    )
    assert errors == []
    assert brand["logo"] is True
    assert brand["_logo_file"] == "logo.png"


async def test_parse_logo_roto_es_warning_no_error():
    # declarado pero ausente, o no-raster: la marca sigue presente sin logo
    for logo in ("falta.png",):
        brand, errors = brand_module.parse_brand(
            json.dumps(_valid(logo=logo)).encode()
        )
        assert errors == []
        assert brand["logo"] is False
        assert brand["warnings"]

    brand_module.BRAND_DIR.mkdir(parents=True, exist_ok=True)
    (brand_module.BRAND_DIR / "logo.png").write_bytes(NOT_IMAGE)
    brand, _ = brand_module.parse_brand(json.dumps(_valid(logo="logo.png")).encode())
    assert brand["logo"] is False

    # nombre de archivo inválido (paths): warning, no error
    brand, _ = brand_module.parse_brand(
        json.dumps(_valid(logo="../escape.png")).encode()
    )
    assert brand["logo"] is False and brand["warnings"]

    # sobre el límite de bytes: warning
    (brand_module.BRAND_DIR / "logo.png").write_bytes(
        PNG + b"\x00" * brand_module.MAX_LOGO_BYTES
    )
    brand, _ = brand_module.parse_brand(json.dumps(_valid(logo="logo.png")).encode())
    assert brand["logo"] is False


async def test_detect_image_kind_webp_exige_riff_webp():
    assert brand_module.detect_image_kind(PNG) == ".png"
    assert brand_module.detect_image_kind(WEBP) == ".webp"
    assert brand_module.detect_image_kind(b"RIFFxxxxNOPEVP8 ") is None
    assert brand_module.detect_image_kind(NOT_IMAGE) is None


# --------------------------------------------------------------------------
# Endpoints GET (fixture client, con BRAND_DIR aislada en tmp_path)
# --------------------------------------------------------------------------


async def test_get_sin_marca_responde_200_present_false(client):
    r = await client.get("/api/brand")
    assert r.status_code == 200
    assert r.json() == {"present": False}


async def test_get_con_marca(client):
    _write_brand(**_valid(tagline="Salud cerca tuyo"))
    r = await client.get("/api/brand")
    assert r.status_code == 200
    body = r.json()
    assert body["present"] is True
    assert body["name"] == "Clínica Norte"
    assert body["theme"] == "carbon"
    assert body["tagline"] == "Salud cerca tuyo"
    assert body["logo"] is False
    # la respuesta pública no filtra campos internos
    assert "_logo_file" not in body


async def test_get_json_invalido_no_rompe(client):
    brand_module.BRAND_DIR.mkdir(parents=True, exist_ok=True)
    (brand_module.BRAND_DIR / "brand.json").write_text("{roto", encoding="utf-8")
    r = await client.get("/api/brand")
    assert r.status_code == 200
    body = r.json()
    assert body["present"] is False
    assert body["errors"]


async def test_get_logo_endpoints(client):
    # sin marca -> 404
    r = await client.get("/api/brand/logo")
    assert r.status_code == 404

    # marca válida con logo -> binario con media-type
    _write_brand(**_valid(logo="logo.png"))
    brand_module.BRAND_DIR.mkdir(parents=True, exist_ok=True)
    (brand_module.BRAND_DIR / "logo.png").write_bytes(PNG)
    r = await client.get("/api/brand/logo")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"
    assert r.content.startswith(b"\x89PNG")

    # logo declarado pero archivo ausente -> 404
    _write_brand(**_valid(logo="falta.png"))
    r = await client.get("/api/brand/logo")
    assert r.status_code == 404

    # marca inválida -> 404 aunque el logo exista
    _write_brand(**_valid(name="", logo="logo.png"))
    r = await client.get("/api/brand/logo")
    assert r.status_code == 404


# --------------------------------------------------------------------------
# Escritura POST/DELETE (BR-1 Etapa 2)
# --------------------------------------------------------------------------


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


async def test_post_crea_marca_con_logo(client):
    r = await client.post(
        "/api/brand",
        json={
            "name": "Clínica Norte",
            "theme": "carbon",
            "tagline": "Salud cerca tuyo",
            "logo": {"name": "logo.png", "data": _b64(PNG)},
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["present"] is True
    assert body["name"] == "Clínica Norte"
    assert body["logo"] is True

    # el archivo escrito es un brand.json válido por su propia puerta
    saved = json.loads(
        (brand_module.BRAND_DIR / "brand.json").read_text(encoding="utf-8")
    )
    assert saved["format"] == "glyvex-brand"
    assert saved["logo"] == "logo.png"
    assert (brand_module.BRAND_DIR / "logo.png").read_bytes() == PNG

    # y queda servible por el GET de siempre
    r = await client.get("/api/brand/logo")
    assert r.status_code == 200
    assert r.content == PNG


async def test_post_sin_logo_y_tagline_nulo(client):
    r = await client.post(
        "/api/brand",
        json={"name": "Taller Sur", "theme": "dark", "tagline": None},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["present"] is True
    assert body["logo"] is False
    assert "tagline" not in body
    saved = json.loads(
        (brand_module.BRAND_DIR / "brand.json").read_text(encoding="utf-8")
    )
    assert "tagline" not in saved


async def test_post_validacion_422_en_identidad(client):
    for bad in (
        {"name": "", "theme": "carbon"},
        {"name": "   ", "theme": "carbon"},
        {"name": "A" * 49, "theme": "carbon"},
        {"name": "dos\nlíneas", "theme": "carbon"},
        {"name": "Ok", "theme": ""},
        {"name": "Ok", "theme": "mal/tema"},
        {"name": "Ok", "theme": "carbon", "tagline": "x" * 121},
    ):
        r = await client.post("/api/brand", json=bad)
        assert r.status_code == 422, bad
        assert r.json()["detail"]
    # nada quedó escrito
    assert not (brand_module.BRAND_DIR / "brand.json").is_file()


async def test_post_logo_invalido_es_422(client):
    for logo in (
        {"name": "logo.gif", "data": _b64(PNG)},          # extensión no soportada
        {"name": "../escape.png", "data": _b64(PNG)},     # nombre con paths
        {"name": "logo.png", "data": "no es base64 !"},   # base64 inválido
        {"name": "logo.png", "data": _b64(NOT_IMAGE)},    # no es PNG real
        {"name": "logo.webp", "data": _b64(PNG)},         # magia no coherente
        {"name": "logo.png", "data": ""},                 # vacío
        {
            "name": "logo.png",
            "data": _b64(PNG + b"\x00" * brand_module.MAX_LOGO_BYTES),
        },  # sobre el límite
    ):
        r = await client.post(
            "/api/brand",
            json={"name": "Clínica Norte", "theme": "carbon", "logo": logo},
        )
        assert r.status_code == 422, logo
    assert not (brand_module.BRAND_DIR / "brand.json").is_file()


async def test_post_jpeg_con_ext_jpeg_aceptado(client):
    # .jpg y .jpeg comparten magic bytes: la puerta es la extensión declarada
    r = await client.post(
        "/api/brand",
        json={
            "name": "Clínica",
            "theme": "dark",
            "logo": {"name": "logo.jpeg", "data": _b64(JPEG)},
        },
    )
    assert r.status_code == 200
    assert r.json()["logo"] is True
    r = await client.get("/api/brand/logo")
    assert r.headers["content-type"] == "image/jpeg"


async def test_post_logo_tres_estados(client):
    # 1) presente -> reemplaza
    r = await client.post(
        "/api/brand",
        json={
            "name": "Clínica",
            "theme": "dark",
            "logo": {"name": "logo.png", "data": _b64(PNG)},
        },
    )
    assert r.status_code == 200

    # 2) campo ausente -> conserva (editar nombre/tagline no exige resubir)
    r = await client.post(
        "/api/brand",
        json={"name": "Clínica Nueva", "theme": "dark", "tagline": "nuevo"},
    )
    assert r.status_code == 200
    assert r.json()["logo"] is True
    assert (brand_module.BRAND_DIR / "logo.png").read_bytes() == PNG

    # 3) null explícito -> lo quita y borra el archivo
    r = await client.post(
        "/api/brand",
        json={"name": "Clínica Nueva", "theme": "dark", "logo": None},
    )
    assert r.status_code == 200
    assert r.json()["logo"] is False
    assert not (brand_module.BRAND_DIR / "logo.png").exists()
    saved = json.loads(
        (brand_module.BRAND_DIR / "brand.json").read_text(encoding="utf-8")
    )
    assert "logo" not in saved


async def test_post_reemplazo_de_logo_borra_el_viejo(client):
    for name, data in (("logo.png", PNG), ("otro.jpg", JPEG)):
        r = await client.post(
            "/api/brand",
            json={
                "name": "Clínica",
                "theme": "dark",
                "logo": {"name": name, "data": _b64(data)},
            },
        )
        assert r.status_code == 200
    assert not (brand_module.BRAND_DIR / "logo.png").exists()
    assert (brand_module.BRAND_DIR / "otro.jpg").read_bytes() == JPEG


async def test_delete_quita_marca_y_logo_idempotente(client):
    r = await client.post(
        "/api/brand",
        json={
            "name": "Clínica",
            "theme": "dark",
            "logo": {"name": "logo.png", "data": _b64(PNG)},
        },
    )
    assert r.status_code == 200

    r = await client.delete("/api/brand")
    assert r.status_code == 200
    assert r.json() == {"present": False}
    assert not (brand_module.BRAND_DIR / "brand.json").exists()
    assert not (brand_module.BRAND_DIR / "logo.png").exists()

    # borrar sin marca: igual 200 present:false
    r = await client.delete("/api/brand")
    assert r.status_code == 200
    assert r.json() == {"present": False}
