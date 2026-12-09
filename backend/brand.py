"""
brand.py — Branding white-label del licenciado (BR-1, Nivel A).

Una marca es <DATA_DIR>/brand/brand.json (formato "glyvex-brand" v1) con el
nombre del licenciado, el tema con el que se presenta (built-in o externo de
M9) y un logo opcional (raster, mismos contratos de asset que las texturas
de temas). La marca es puramente cosmética: el lado de modelos del backend
nunca lee brand.json — solo el router /brand lo expone y lo escribe (GET/
POST/DELETE para la UI de Config; el resto del backend no lo consume).

Regla de fallback (espejo del dark de los temas): un brand.json mal formado
nunca rompe la app; el GET responde present:false y el frontend mantiene la
identidad Glyvex por default. La ausencia de marca es un estado NORMAL, por
eso el GET responde 200 en todos los casos (con errores informativos cuando
el archivo existe pero es inválido).

Sin re-derivación de colores propia: la paleta del cliente se crea en el
Theme Studio (M9) y brand.json solo referencia el tema por nombre. La
existencia de la carpeta del tema no se comprueba acá: el guard de temas
del frontend ya cae a dark si el nombre no existe.
"""

from __future__ import annotations

import base64
import binascii
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from paths import DATA_DIR
from themes import ASSET_EXT_MAGIC, THEME_ASSET_NAME_RE, THEME_NAME_RE

# Archivo único activo por instancia (multi-marca queda fuera de la Etapa 1).
# BRAND_DIR se lee SIEMPRE a nivel de módulo dentro de las funciones: conftest
# la redirige a tmp_path (patrón documentado en paths.py).
BRAND_DIR = DATA_DIR / "brand"

BRAND_FORMAT = "glyvex-brand"
BRAND_VERSION = 1

# brand.json es config chica escrita a mano o por la UI futura: 16 KB es un
# techo amplio para un nombre, un tema y un tagline.
MAX_BRAND_JSON_BYTES = 16 * 1024
BRAND_NAME_MAX = 48
BRAND_TAGLINE_MAX = 120

# Mismo límite de texturas (themes.py): el logo viaja por IPC/blob en el splash.
MAX_LOGO_BYTES = 2 * 1024 * 1024

_MAGIC_MEDIA = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

router = APIRouter()


def _brand_file() -> Path:
    return BRAND_DIR / "brand.json"


def _is_single_line_printable(value: str) -> bool:
    """Sin caracteres de control: una sola línea legible, con espacios y tabs."""
    return all(ch.isprintable() or ch in " \t" for ch in value)


def detect_image_kind(data: bytes) -> str | None:
    """Extensión válida según magic bytes (espejo de la puerta de texturas)."""
    for ext, magics in ASSET_EXT_MAGIC.items():
        if data.startswith(magics):
            if ext == ".webp" and data[8:12] != b"WEBP":
                continue
            return ext
    return None


def parse_brand(raw: bytes) -> tuple[dict[str, Any] | None, list[str]]:
    """Valida el contenido de brand.json. Devuelve (brand|None, errores).

    El logo se valida contra el disco acá: si está declarado pero el archivo
    falta o no es raster válido se DESCARTA con un warning y la marca sigue
    presente sin logo (un typo en el logo no debe borrar la identidad del
    licenciado — a diferencia del name/theme, que son la identidad misma).
    """
    errors: list[str] = []
    if len(raw) > MAX_BRAND_JSON_BYTES:
        return None, [f"brand.json supera los {MAX_BRAND_JSON_BYTES} bytes"]
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, ["brand.json no es JSON válido (UTF-8)"]
    if not isinstance(data, dict):
        return None, ["brand.json debe ser un objeto JSON"]
    if data.get("format") != BRAND_FORMAT:
        errors.append(f"format debe ser \"{BRAND_FORMAT}\"")
    if data.get("version") != BRAND_VERSION:
        errors.append(f"version debe ser {BRAND_VERSION}")

    name = data.get("name")
    if not isinstance(name, str) or not name.strip():
        errors.append("name es obligatorio y debe ser una cadena no vacía")
    elif len(name.strip()) > BRAND_NAME_MAX:
        errors.append(f"name supera los {BRAND_NAME_MAX} caracteres")
    elif not _is_single_line_printable(name.strip()):
        errors.append("name solo admite una línea imprimible")

    theme = data.get("theme")
    if not isinstance(theme, str) or not THEME_NAME_RE.fullmatch(theme):
        errors.append("theme es obligatorio y debe ser un nombre de tema válido")

    tagline = data.get("tagline")
    if tagline is not None:
        if not isinstance(tagline, str) or len(tagline) > BRAND_TAGLINE_MAX:
            errors.append(f"tagline admite como máximo {BRAND_TAGLINE_MAX} caracteres")
        elif not _is_single_line_printable(tagline):
            errors.append("tagline solo admite una línea imprimible")

    if errors:
        return None, errors

    warnings: list[str] = []
    logo = data.get("logo")
    logo_ok = False
    logo_media: str | None = None
    if logo is not None:
        if not isinstance(logo, str) or not THEME_ASSET_NAME_RE.fullmatch(logo):
            warnings.append("logo ignorado: nombre de archivo inválido")
        else:
            logo_path = BRAND_DIR / logo
            try:
                logo_bytes = logo_path.read_bytes()
            except OSError:
                logo_bytes = None
            if logo_bytes is None:
                warnings.append("logo ignorado: el archivo no existe en brand/")
            elif len(logo_bytes) > MAX_LOGO_BYTES:
                warnings.append(
                    f"logo ignorado: supera {MAX_LOGO_BYTES} bytes"
                )
            else:
                kind = detect_image_kind(logo_bytes)
                if kind is None:
                    warnings.append("logo ignorado: no es PNG/JPG/WebP válido")
                else:
                    logo_ok = True
                    logo_media = _MAGIC_MEDIA[kind]

    brand: dict[str, Any] = {
        "name": name.strip(),
        "theme": theme,
        "logo": logo_ok,
        # Uso interno del GET /logo; la respuesta pública lo omite.
        "_logo_file": logo if logo_ok else None,
    }
    if isinstance(tagline, str) and tagline.strip():
        brand["tagline"] = tagline.strip()
    if warnings:
        brand["warnings"] = warnings
    return brand, []


@router.get("")
def get_brand() -> dict[str, Any]:
    path = _brand_file()
    if not path.is_file():
        return {"present": False}
    try:
        raw = path.read_bytes()
    except OSError:
        return {"present": False, "errors": ["brand.json no se pudo leer"]}
    brand, errors = parse_brand(raw)
    if brand is None:
        return {"present": False, "errors": errors}
    public = {k: v for k, v in brand.items() if not k.startswith("_")}
    return {"present": True, **public}


@router.get("/logo")
def get_brand_logo():
    """Sirve el logo SOLO si la marca es válida y el logo pasó la validación."""
    path = _brand_file()
    if not path.is_file():
        return JSONResponse(status_code=404, content={"detail": "no hay marca"})
    try:
        brand, _ = parse_brand(path.read_bytes())
    except OSError:
        brand = None
    if brand is None or not brand["logo"] or not brand["_logo_file"]:
        return JSONResponse(status_code=404, content={"detail": "no hay logo válido"})
    logo_path = BRAND_DIR / brand["_logo_file"]
    try:
        kind = detect_image_kind(logo_path.read_bytes())
    except OSError:
        kind = None
    if kind is None:
        return JSONResponse(status_code=404, content={"detail": "no hay logo válido"})
    return FileResponse(logo_path, media_type=_MAGIC_MEDIA[kind])


# --------------------------------------------------------------------------
# Escritura (BR-1 Etapa 2): POST/DELETE desde la UI Config → Marca.
# La validación reusa parse_brand para name/theme/tagline (una sola puerta,
# la misma del archivo escrito a mano) y la del logo sigue el contrato de
# _validate_assets de themes.py: base64 + magic bytes coherentes con la
# extensión + ≤2 MB, pero acá un logo inválido es 422 y no un warning: quien
# sube un archivo desde la UI espera un error, no una marca silenciosamente
# sin logo.
# --------------------------------------------------------------------------


class BrandLogoIn(BaseModel):
    name: str
    data: str  # base64 crudo (sin prefijo data URL), espejo de ThemeAsset


class BrandIn(BaseModel):
    name: str
    theme: str
    tagline: str | None = None
    logo: BrandLogoIn | None = None


@router.post("")
def save_brand(body: BrandIn) -> Any:
    candidate: dict[str, Any] = {
        "format": BRAND_FORMAT,
        "version": BRAND_VERSION,
        "name": body.name,
        "theme": body.theme,
    }
    if body.tagline is not None:
        candidate["tagline"] = body.tagline
    # Una imagen no es una marca incompleta: sin name/theme válidos no se
    # escribe nada. parse_brand valida los campos y responde sus errores.
    _, errors = parse_brand(json.dumps(candidate, ensure_ascii=False).encode("utf-8"))
    if errors:
        return JSONResponse({"detail": "; ".join(errors)}, status_code=422)

    logo_name: str | None = None
    logo_bytes: bytes | None = None
    if body.logo is not None:
        name = body.logo.name.strip()
        lowered = name.lower()
        dot = lowered.rfind(".")
        ext = lowered[dot:] if dot > 0 else ""
        if not THEME_ASSET_NAME_RE.fullmatch(name) or ext not in ASSET_EXT_MAGIC:
            return JSONResponse(
                {"detail": "Nombre de logo inválido (solo .png, .jpg, .jpeg o .webp)"},
                status_code=422,
            )
        try:
            raw = base64.b64decode(body.logo.data, validate=True)
        except (binascii.Error, ValueError):
            return JSONResponse({"detail": "Logo con datos inválidos"}, status_code=422)
        if not raw or len(raw) > MAX_LOGO_BYTES:
            return JSONResponse(
                {"detail": f"Logo demasiado grande (máximo {MAX_LOGO_BYTES} bytes)"},
                status_code=422,
            )
        # Magia contra la extensión declarada, igual que _validate_assets: no
        # se usa detect_image_kind acá porque .jpg/.jpeg comparten magic bytes
        # y un "logo.jpeg" legítimo saldría rechazado por nombre.
        if not raw.startswith(ASSET_EXT_MAGIC[ext]):
            return JSONResponse(
                {"detail": "El logo no es una imagen válida para su extensión"},
                status_code=422,
            )
        if ext == ".webp" and raw[8:12] != b"WEBP":
            return JSONResponse(
                {"detail": "El logo no es una imagen válida para su extensión"},
                status_code=422,
            )
        logo_name, logo_bytes = name, raw

    # Reemplazo completo: la UI es la dueña del archivo. Se lee el logo viejo
    # para borrarlo si cambia o desaparece (sin eso cada guardado dejaría un
    # huérfano en brand/).
    old_logo: str | None = None
    if _brand_file().is_file():
        try:
            prev, _ = parse_brand(_brand_file().read_bytes())
            if prev is not None:
                old_logo = prev["_logo_file"]
        except OSError:
            pass

    # Tres estados del logo (contracto del POST, espejado por la UI):
    #   logo presente   → reemplaza;
    #   logo null       → lo quita;
    #   campo ausente   → conserva el existente (editar solo el nombre o el
    #   tagline no debe exigir resubir la imagen).
    payload = dict(candidate)
    if body.logo is not None:
        payload["logo"] = logo_name
    elif "logo" not in body.model_fields_set and old_logo:
        payload["logo"] = old_logo

    BRAND_DIR.mkdir(parents=True, exist_ok=True)
    _brand_file().write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    if logo_bytes is not None:
        assert logo_name is not None
        (BRAND_DIR / logo_name).write_bytes(logo_bytes)
    if old_logo and old_logo != payload.get("logo"):
        try:
            (BRAND_DIR / old_logo).unlink(missing_ok=True)
        except OSError:
            pass

    # Respuesta = la vista GET: la UI refresca su estado con el mismo shape.
    return get_brand()


@router.delete("")
def delete_brand() -> dict[str, Any]:
    """Quita la marca: borra brand.json y los archivos de su carpeta (el
    logo). BRAND_DIR es de uso exclusivo de la marca; idempotente: borrar
    sin marca responde lo mismo que un GET sin marca."""
    if BRAND_DIR.is_dir():
        try:
            for path in BRAND_DIR.iterdir():
                if path.is_file():
                    path.unlink(missing_ok=True)
        except OSError:
            pass
    return {"present": False}
