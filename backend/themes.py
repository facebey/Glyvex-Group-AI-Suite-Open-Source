"""
themes.py — Temas externos: carga desde archivos (TH-2).

Un tema es una carpeta en <DATA_DIR>/themes/<nombre>/ con al menos un
archivo .css (las texturas van en la misma carpeta y se refieren con
url() relativo desde el CSS). Las carpetas se detectan en cada request
de listado: sin reinstalar, sin tocar código, sin reiniciar.

Contrato del CSS (mismo token set que los temas internos de index.css):
variables --color-glyvex-* (por defecto sobre :root), declaración obligatoria
de color-scheme, y, opcionalmente, los hooks de terminación (.gx-app,
.gx-shell, ...). El frontend inyecta un <link> al CSS solo mientras su tema
está activo, así un tema externo jamás interfiere con los demás.

POST /api/themes (TH-3, Estudio de temas) es el único camino de escritura:
valida el contrato en la puerta y escribe data/themes/<name>/theme.css junto
con las texturas del estudio (imágenes locales validadas, TH-3 Etapa 2a).
"""

from __future__ import annotations

import base64
import binascii
import json
import mimetypes
import re
import shutil
from typing import Any

from fastapi import APIRouter
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from paths import DATA_DIR

# Nombre de carpeta = nombre del tema: empieza con alfanumérico, luego
# alfanuméricos, espacios, guiones y puntos (máx. 64). Es el mismo
# contrato que valida el frontend (lib/theme.js) y, sobre todo, acota
# qué puede aparecer en la URL del endpoint de archivos.
THEME_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _\-.]{0,63}$")

THEMES_DIR = DATA_DIR / "themes"

# Espejo de los temas built-in del frontend (THEMES en lib/theme.js): un tema
# guardado con uno de estos nombres quedaría SOMBRADO por el built-in (el
# frontend no lo trataría como externo — el gotcha del fix eb19e77), así que
# el estudio no puede crearlos. La comparación es case-insensitive: en Windows
# dos carpetas "Dark"/"dark" serían la misma carpeta.
BUILTIN_THEME_NAMES = {"dark", "light", "carbon", "metallic", "matrix"}

# Un CSS generado por el estudio ronda los 3 KB; 128 KB es un techo amplio para
# temas escritos a mano sin convertir la carpeta en un depósito.
MAX_CSS_BYTES = 128 * 1024

# Texturas del Estudio (TH-3 Etapa 2a): se escriben junto al theme.css y el
# CSS las referencia con url("./archivo"). Solo imágenes raster locales — el
# SVG se deja fuera a propósito (un SVG servido como archivo puede llevar
# script propio). Nombres y tamaños acotados; el frontend valida lo mismo
# antes de subir.
MAX_ASSET_BYTES = 2 * 1024 * 1024
MAX_ASSETS_PER_THEME = 4
ASSET_EXT_MAGIC = {
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".webp": (b"RIFF",),  # + RIFF..WEBP en el offset 8, verificado abajo
}
THEME_ASSET_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,63}$")

# Parte del contrato desde SEL-CS: sin color-scheme, Windows pinta los popups
# nativos (selects, date pickers) con los colores del SO.
_COLOR_SCHEME_RE = re.compile(r"color-scheme\s*:", re.IGNORECASE)

# Regla 100% local: un tema no puede llamar a la nube (url(http...) o
# @import http...). Se rechaza en la puerta para que el estudio no exporte
# CSS con dependencias remotas.
_REMOTE_URL_RE = re.compile(
    r"""url\(\s*['"]?https?:|@import\s+['"]?https?:""", re.IGNORECASE
)

DEFAULT_SWATCH = "#64748b"

# El swatch es el primer color reconocible que el tema define para la
# app: el acento (la identidad del tema) y, si no, el fondo.
_SWATCH_PATTERNS = (
    re.compile(r"--color-glyvex-accent\s*:\s*([^;]+);"),
    re.compile(r"--color-glyvex-bg\s*:\s*([^;]+);"),
)


def _looks_like_color(value: str) -> bool:
    v = value.lower().strip()
    return (
        v.startswith("#")
        or v.startswith("rgb")
        or v.startswith("hsl")
        or v.startswith("hwb")
        or v.startswith("lab")
        or v.startswith("lch")
        or v.startswith("oklab")
        or v.startswith("oklch")
        or v in ("transparent", "inherit", "currentcolor")
    )


def swatch_from_css(css: str) -> str:
    """Color de muestra para el selector: acento, luego fondo, luego gris
    neutro. Solo acepta valores que se parecen a colores CSS (un
    `var(...)` o un valor roto no ensucia el selector)."""
    for pattern in _SWATCH_PATTERNS:
        m = pattern.search(css)
        if not m:
            continue
        value = m.group(1).strip().strip("'\"")
        if _looks_like_color(value):
            return value
    return DEFAULT_SWATCH


def list_themes() -> list[dict[str, Any]]:
    """Todas las carpetas de <DATA_DIR>/themes con ≥1 archivo .css.

    `files` viene en orden alfabético = orden en que el frontend los
    carga; `mtime` (máximo de todos los archivos de la carpeta) sirve de
    cache-buster en el <link>.
    """
    if not THEMES_DIR.is_dir():
        return []
    found: list[dict[str, Any]] = []
    for folder in sorted(THEMES_DIR.iterdir(), key=lambda p: p.name.lower()):
        if not folder.is_dir() or folder.name.startswith("."):
            continue
        try:
            css_files = sorted(
                (
                    p
                    for p in folder.iterdir()
                    if p.is_file() and p.suffix.lower() == ".css"
                ),
                key=lambda p: p.name.lower(),
            )
            if not css_files:
                continue
            try:
                head = css_files[0].read_text(encoding="utf-8", errors="replace")
                swatch = swatch_from_css(head[:65536])
            except OSError:
                swatch = DEFAULT_SWATCH
            mtimes = [p.stat().st_mtime for p in folder.rglob("*") if p.is_file()]
            mtimes.append(folder.stat().st_mtime)
            found.append(
                {
                    "name": folder.name,
                    "files": [p.name for p in css_files],
                    "swatch": swatch,
                    "mtime": int(max(mtimes)),
                    # Etapa 2c: solo los temas con receta del estudio pueden
                    # abrirse/exportarse desde la galería.
                    "hasRecipe": (folder / "theme.json").is_file(),
                }
            )
        except OSError:
            # La carpeta desapareció a mitad de escaneo: se ignora.
            continue
    return found


# --------------------------------------------------------------------------
# Router: /api/themes (se registra en main.py con prefix "/themes")
# --------------------------------------------------------------------------

router = APIRouter()


@router.get("")
async def get_themes() -> dict[str, Any]:
    """Listado de temas externos. Sin caché a propósito: es un escaneo
    local barato y el usuario muta las carpetas con la app corriendo."""
    return {"themes": list_themes()}


@router.get("/{name}/{file_path:path}")
async def get_theme_file(name: str, file_path: str) -> Any:
    """Sirve el CSS y las texturas de un tema. Las url() relativas del CSS
    resuelven contra esta URL, así las texturas pueden vivir en
    subcarpetas de la carpeta del tema.

    no-cache: contenido del usuario que muta en caliente; el <link> ya
    fuerza la recarga con ?v=<mtime>."""
    if not THEME_NAME_RE.match(name):
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    theme_dir = (THEMES_DIR / name).resolve()
    try:
        theme_dir.relative_to(THEMES_DIR.resolve())
    except ValueError:
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    if not theme_dir.is_dir():
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    target = (theme_dir / file_path).resolve()
    try:
        target.relative_to(theme_dir)
    except ValueError:
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    if not target.is_file():
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    if target.suffix.lower() == ".css":
        media = "text/css; charset=utf-8"
    else:
        media = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(
        target, media_type=media, headers={"Cache-Control": "no-cache"}
    )


# --------------------------------------------------------------------------
# POST /api/themes — guardar un tema generado por el Estudio (TH-3 Etapa 1).
# Es el único camino de escritura: el estudio valida y compone el CSS en el
# frontend; acá se valida la puerta (nombre, contrato, tamaño, localía) y se
# escribe data/themes/<name>/theme.css. Después todo sigue como en TH-2.
# --------------------------------------------------------------------------


class ThemeAsset(BaseModel):
    name: str
    data: str  # base64 plano (sin data: URL)


class ThemeCreate(BaseModel):
    name: str
    css: str
    overwrite: bool = False
    assets: list[ThemeAsset] = []
    recipe: dict | None = None  # Etapa 2c: receta del Estudio (theme.json)


# Recipe (TH-3 Etapa 2c): espejo de validateRecipe en themeStudio.js. Es la
# receta del wizard; sin ella un tema guardado no se puede reabrir ni
# exportar. Validamos la puerta: la confianza es el generador, no el body.
RECIPE_VERSION = 1
RECIPE_MAX_BYTES = 64 * 1024
RECIPE_OVERRIDE_TOKENS = {
    "bg", "card", "card-hi", "border", "text", "muted",
    "ok", "warn", "crit",
    "chart-1", "chart-2", "chart-3", "chart-4", "chart-5",
}
RECIPE_TEXTURE_PRESETS = {
    "texture-carbon-bg.jpg", "texture-metal-plates.jpg",
    "texture-brushed.png", "texture-weave.png",
}
RECIPE_TEXTURE_SCALES = {"tile", "cover"}
# El estudio solo produce hex normalizado (#rrggbb, normalizeHex en
# themeStudio.js); la receta no admite otras formas de color CSS.
RECIPE_HEX_RE = re.compile(r"#[0-9a-fA-F]{6}$")


def _validate_recipe(recipe: dict, asset_names: set[str]) -> JSONResponse | None:
    """422 si la receta no es la que produce el estudio. None si OK."""
    def bad(detail: str) -> JSONResponse:
        return JSONResponse({"detail": detail}, status_code=422)

    if recipe.get("studioVersion") != RECIPE_VERSION:
        return bad("Versión de receta del estudio no soportada")
    if recipe.get("mode") not in {"light", "dark"}:
        return bad("Modo de receta inválido")
    if not isinstance(recipe.get("accent"), str) or not RECIPE_HEX_RE.match(recipe["accent"]):
        return bad("Color base de receta inválido")
    tint = recipe.get("tint")
    if isinstance(tint, bool) or not isinstance(tint, int) or not 0 <= tint <= 100:
        return bad("Tinte de receta inválido")
    overrides = recipe.get("overrides", {})
    if not isinstance(overrides, dict):
        return bad("Overrides de receta inválidos")
    for token, value in overrides.items():
        if token not in RECIPE_OVERRIDE_TOKENS:
            return bad(f"Override desconocido en la receta ({token})")
        if not isinstance(value, str) or not RECIPE_HEX_RE.match(value):
            return bad(f"Override con color inválido ({token})")
    texture = recipe.get("texture")
    if texture is not None:
        if not isinstance(texture, dict):
            return bad("Textura de receta inválida")
        fname = str(texture.get("file", ""))
        ext = fname.lower()[fname.lower().rfind("."):] if "." in fname.lower() else ""
        if not THEME_ASSET_NAME_RE.match(fname) or ext not in ASSET_EXT_MAGIC:
            return bad("Archivo de textura desconocido en la receta")
        if not isinstance(texture.get("preset"), bool):
            return bad("Receta de textura sin indicador preset")
        if texture.get("preset") and fname not in RECIPE_TEXTURE_PRESETS:
            return bad("La receta referencia una textura preset inexistente")
        if not texture.get("preset") and fname not in asset_names:
            return bad("La receta referencia una textura que no fue enviada")
        if texture.get("scale") not in RECIPE_TEXTURE_SCALES:
            return bad("Escala de textura inválida en la receta")
        if not texture.get("app") and not texture.get("cards"):
            return bad("La textura de la receta no tiene destino")
    try:
        size = len(json.dumps(recipe, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError):
        return bad("La receta no es JSON serializable")
    if size > RECIPE_MAX_BYTES:
        return bad("Receta demasiado grande (máximo 64 KB)")
    return None


def _validate_assets(assets: list[ThemeAsset]) -> tuple[dict[str, bytes], JSONResponse | None]:
    """Valida las texturas del Estudio y devuelve {nombre: bytes} o el error."""
    if len(assets) > MAX_ASSETS_PER_THEME:
        return {}, JSONResponse(
            {"detail": f"Demasiadas texturas (máximo {MAX_ASSETS_PER_THEME})"},
            status_code=422,
        )
    out: dict[str, bytes] = {}
    for asset in assets:
        name = asset.name.strip()
        ext = None
        dot = name.lower().rfind(".")
        if dot > 0:
            ext = name[dot:].lower()
        if not THEME_ASSET_NAME_RE.match(name) or ext not in ASSET_EXT_MAGIC:
            return {}, JSONResponse(
                {"detail": "Nombre de textura inválido (solo .png, .jpg, .jpeg o .webp)"},
                status_code=422,
            )
        try:
            raw = base64.b64decode(asset.data, validate=True)
        except (binascii.Error, ValueError):
            return {}, JSONResponse({"detail": "Textura con datos inválidos"}, status_code=422)
        if not raw or len(raw) > MAX_ASSET_BYTES:
            return {}, JSONResponse(
                {"detail": "Textura demasiado grande (máximo 2 MB)"}, status_code=422,
            )
        magic = ASSET_EXT_MAGIC[ext]
        ok = any(raw.startswith(m) for m in magic)
        if ok and ext == ".webp" and raw[8:12] != b"WEBP":
            ok = False
        if not ok:
            return {}, JSONResponse(
                {"detail": "La textura no es una imagen válida para su extensión"},
                status_code=422,
            )
        out[name] = raw
    return out, None


@router.post("")
async def create_theme(body: ThemeCreate) -> Any:
    name = body.name.strip()
    if not THEME_NAME_RE.match(name):
        return JSONResponse(
            {"detail": "Nombre de tema inválido (alfanumérico inicia, "
                       "solo letras, números, espacios, guiones y puntos)"},
            status_code=422,
        )
    if name.lower() in BUILTIN_THEME_NAMES:
        return JSONResponse(
            {"detail": "Ese nombre pertenece a un tema incorporado"},
            status_code=422,
        )
    css = body.css
    if not css.strip():
        return JSONResponse({"detail": "CSS vacío"}, status_code=422)
    if len(css.encode("utf-8")) > MAX_CSS_BYTES:
        return JSONResponse({"detail": "CSS demasiado grande"}, status_code=413)
    if not _COLOR_SCHEME_RE.search(css):
        return JSONResponse(
            {"detail": "El CSS debe declarar color-scheme (contrato de temas)"},
            status_code=422,
        )
    if _REMOTE_URL_RE.search(css):
        return JSONResponse(
            {"detail": "El CSS no puede referenciar URLs remotas (100% local)"},
            status_code=422,
        )

    theme_assets, assets_error = _validate_assets(body.assets)
    if assets_error is not None:
        return assets_error

    if body.recipe is not None:
        recipe_error = _validate_recipe(body.recipe, set(theme_assets))
        if recipe_error is not None:
            return recipe_error

    theme_dir = THEMES_DIR / name
    if theme_dir.is_dir() and not body.overwrite:
        return JSONResponse(
            {"detail": "Ya existe un tema con ese nombre"}, status_code=409
        )
    try:
        theme_dir.mkdir(parents=True, exist_ok=True)
        (theme_dir / "theme.css").write_text(css, encoding="utf-8")
        # La receta del estudio acompaña al CSS: es lo que permite reabrir y
        # exportar el tema. Se reemplaza junto al CSS; sin recipe en el body
        # se deja intacta la que haya (comportamiento 2b intacto).
        if body.recipe is not None:
            (theme_dir / "theme.json").write_text(
                json.dumps(body.recipe, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        # Las texturas reemplazan solo los archivos con el mismo nombre: las
        # demás pertenencias de la carpeta (p. ej. texturas añadidas a mano)
        # se preservan, igual que con el CSS.
        for fname, raw in theme_assets.items():
            (theme_dir / fname).write_bytes(raw)
    except OSError as exc:
        return JSONResponse({"detail": f"No se pudo escribir: {exc}"}, status_code=500)

    # La ficha de la creación es la misma del listado: el frontend la aplica
    # sin segundo fetch (syncThemeLinks consume exactamente esa forma).
    entry = next((t for t in list_themes() if t["name"] == name), None)
    if entry is None:
        return JSONResponse({"detail": "Tema creado pero no detectado"}, status_code=500)
    return JSONResponse(entry, status_code=201)


@router.delete("/{name}")
async def delete_theme(name: str) -> Any:
    """Borrar un tema externo (TH-3 Etapa 2d).

    Un tema es su carpeta: se elimina entera (CSS + recipe + texturas), nunca
    se deja media carpeta huérfana. Los built-ins no viven acá y los nombres
    se validan con la misma puerta que el POST.
    """
    if not THEME_NAME_RE.match(name):
        return JSONResponse({"detail": "Nombre de tema inválido"}, status_code=422)
    if name.lower() in BUILTIN_THEME_NAMES:
        return JSONResponse(
            {"detail": "Los temas incorporados no se pueden borrar"},
            status_code=422,
        )
    theme_dir = THEMES_DIR / name
    if not theme_dir.is_dir():
        return JSONResponse({"detail": "Tema no encontrado"}, status_code=404)
    try:
        shutil.rmtree(theme_dir)
    except OSError as exc:
        return JSONResponse({"detail": f"No se pudo borrar: {exc}"}, status_code=500)
    return {"deleted": name}
