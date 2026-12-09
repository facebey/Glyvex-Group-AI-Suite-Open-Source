/* Branding white-label del licenciado (BR-1, Nivel A).

   Fuente de verdad: GET /api/brand (backend/brand.py valida el brand.json de
   DATA_DIR). Este módulo agrega una CACHE en localStorage ("glyvex-brand")
   para que el arranque no espere el fetch: la UI y el splash pintan con la
   marca cacheada de la corrida anterior y se corrigen cuando llega el GET.

   Origen de la cache: localStorage está aislado por origen (ver main.jsx).
   Cada origen cachea lo suyo: la app (origen del backend) y el splash
   (origen del bundle) escriben su propia copia al hacer fetchBrand — así el
   splash puede mostrar la marca desde el primer frame en las corridas
   siguientes sin fetch cross-origin en el camino crítico.

   El logo viaja como data URL en la cache (≤ MAX_LOGO_CACHE_BYTES): un
   "http://127.0.0.1:<puerto>/..." cacheado caducaría con la escalera de
   puertos, y los <img> del splash están bajo CSP img-src 'self' data: blob:.
   Sin cache o por encima del techo, brandLogoSrc cae a la URL relativa
   (válida solo desde el origen de la app, donde vive AboutModal). */

import { isExternalThemeName, THEMES } from "./theme.js";

export const DEFAULT_BRAND_NAME = "GlyvexAI Suite";

const BRAND_CACHE_KEY = "glyvex-brand";

/* Techo del data URL cacheado (bytes de imagen, no de base64): 1 MB deja
   espacio cómodo dentro del cupo típico de localStorage y cubre de sobra un
   logo razonable; por encima se sirve por URL relativa nomás. */
export const MAX_LOGO_CACHE_BYTES = 1024 * 1024;

function storage() {
  // En node (tests) no existe localStorage: sin storage la cache simplemente
  // no participa y todo pasa por el fetch.
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getCachedBrand() {
  const store = storage();
  if (!store) return null;
  let raw;
  try {
    raw = store.getItem(BRAND_CACHE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data.name !== "string" || !data.name.trim()) return null;
  return {
    name: data.name,
    theme: typeof data.theme === "string" ? data.theme : null,
    tagline: typeof data.tagline === "string" && data.tagline.trim() ? data.tagline : null,
    hasLogo: data.hasLogo === true,
    logoDataUrl:
      typeof data.logoDataUrl === "string" && data.logoDataUrl.startsWith("data:image/")
        ? data.logoDataUrl
        : null,
  };
}

function writeCachedBrand(brand) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(BRAND_CACHE_KEY, JSON.stringify(brand));
  } catch {
    // Cupo de storage lleno: la UI sigue con la identidad default.
  }
}

export function clearBrandCache() {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(BRAND_CACHE_KEY);
  } catch {
    /* nada que limpiar */
  }
}

/* Nombre activo SIN fetch (para render synchronous e interpolaciones i18n). */
export function getBrandName() {
  return getCachedBrand()?.name || DEFAULT_BRAND_NAME;
}

function bytesToDataUrl(bytes, media) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${media};base64,${btoa(binary)}`;
}

/** Lee /api/brand desde `baseUrl` (vacío = mismo origen) y refresca la cache.
 *  Devuelve la marca o null (sin marca o JSON inválido → cache limpiada:
 *  borrar el brand.json debe notarse en la siguiente corrida). */
export async function fetchBrand(baseUrl = "") {
  const res = await fetch(`${baseUrl}/api/brand`, { cache: "no-store" });
  if (!res.ok) throw new Error(`brand: HTTP ${res.status}`);
  const data = await res.json();
  if (!data || data.present !== true || typeof data.name !== "string" || !data.name.trim()) {
    clearBrandCache();
    return null;
  }
  const brand = {
    name: data.name.trim(),
    theme: typeof data.theme === "string" ? data.theme : null,
    tagline: typeof data.tagline === "string" && data.tagline.trim() ? data.tagline.trim() : null,
    hasLogo: data.logo === true,
    logoDataUrl: null,
  };
  if (brand.hasLogo) {
    try {
      const logoRes = await fetch(`${baseUrl}/api/brand/logo`, { cache: "no-store" });
      if (logoRes.ok) {
        const blob = await logoRes.blob();
        if (blob.size > 0 && blob.size <= MAX_LOGO_CACHE_BYTES) {
          const media = String(logoRes.headers.get("content-type") || "image/png");
          brand.logoDataUrl = bytesToDataUrl(new Uint8Array(await blob.arrayBuffer()), media);
        }
      }
    } catch {
      // Logo opcional: sin data URL la UI puede servir la URL relativa.
    }
  }
  writeCachedBrand(brand);
  return brand;
}

/* Alta para la app: el fetch nunca debe romper el arranque. Con red o backend
   fuera, devuelve la cache de la última corrida (identidad rancia mejor que
   identidad saltarina). */
export async function loadBrand() {
  try {
    return await fetchBrand("");
  } catch {
    return getCachedBrand();
  }
}

/** src para <img>: data URL cacheado primero (funciona en cualquier origen);
 *  si no hay, URL relativa (sobre el origen de la app). null = sin logo. */
export function brandLogoSrc(brand) {
  if (!brand || !brand.hasLogo) return null;
  return brand.logoDataUrl || "/api/brand/logo";
}

/* Título de ventana con la marca: document.title siempre; bajo Tauri además
   getCurrentWindow().setTitle() (permiso core:window:allow-set-title en los
   capabilities). Fuera de Tauri o sin permiso: document.title alcanza y el
   IPC se ignora en silencio. */
export async function setAppWindowTitle(title) {
  try {
    if (document.title !== title) document.title = title;
  } catch {
    /* sin document (node): no-op */
  }
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  } catch {
    /* sin permiso o sin ventana: document.title ya aplicó */
  }
}

/* --------------------------------------------------------------------------
   BR-1 Etapa 2: escritura desde Config → Marca + export/import compartible.

   postBrand/deleteBrand son la puerta de la UI; tras un POST válido se refresca
   la cache del origen con fetchBrand para que el splash y el About salgan con
   la marca nueva sin reiniciar. BRAND_CHANGED_EVENT avisa al App abierto que
   vuelva a cargar la marca (espejo de THEME_CHANGED_EVENT).
   -------------------------------------------------------------------------- */

export const BRAND_CHANGED_EVENT = "glyvex-brand-changed";

/* El archivo .glyvexbrand.json ESPEJA la marca completa (logo embebido en
   base64) para llevarla a otra máquina — mismo patrón .glyvextheme.json. No
   es brand.json: ese vive en data/brand/ con el logo al lado; este viaja. */
export const BRAND_EXPORT_FORMAT = "glyvex-brand-export";
export const BRAND_EXPORT_VERSION = 1;

/* Techo de upload del logo: el mismo del backend (MAX_LOGO_BYTES). */
export const MAX_LOGO_UPLOAD_BYTES = 2 * 1024 * 1024;

const LOGO_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}\.(png|jpe?g|webp)$/i;

/* Espejo de sanitizeTextureFileName: nombre seguro para el archivo en brand/. */
export function sanitizeLogoFileName(name, mime) {
  const extFromMime = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[mime];
  if (!extFromMime) return null;
  let base = String(name ?? "")
    .toLowerCase()
    .replace(/\.(png|jpe?g|webp)$/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-_.]+$/, "");
  if (!base) base = "logo";
  base = base.slice(0, 55);
  return `${base}.${extFromMime}`;
}

function isSingleLinePrintable(value) {
  // Espejo de _is_single_line_printable del backend (brand.py).
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

export function buildBrandExport(brand) {
  const out = {
    format: BRAND_EXPORT_FORMAT,
    formatVersion: BRAND_EXPORT_VERSION,
    name: brand.name,
    theme: brand.theme,
  };
  if (brand.tagline) out.tagline = brand.tagline;
  if (brand.logo) out.logo = { name: brand.logo.name, data: brand.logo.data };
  return JSON.stringify(out, null, 2);
}

/** Parse + validación de un .glyvexbrand.json importado (door de confianza:
 *  lo escribió un usuario en otra máquina; la validación dura la hace el POST
 *  al guardar, como en parseStudioExport). Acepta también un brand.json plano
 *  (format "glyvex-brand"): los campos son los mismos y el logo no viaja. */
export function parseBrandExport(text) {
  let data;
  try {
    data = JSON.parse(String(text));
  } catch {
    return { ok: false, errors: ["json"] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["json"] };
  }
  const errors = [];
  const isPlainBrand = data.format === "glyvex-brand" && data.version === 1;
  if (!isPlainBrand && (data.format !== BRAND_EXPORT_FORMAT || data.formatVersion !== BRAND_EXPORT_VERSION)) {
    errors.push("format");
  }

  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name || name.length > 48 || !isSingleLinePrintable(name)) errors.push("name");

  const theme = typeof data.theme === "string" ? data.theme : "";
  if (!THEMES.includes(theme) && !isExternalThemeName(theme)) errors.push("theme");

  const tagline = data.tagline;
  if (tagline !== undefined && tagline !== null) {
    if (typeof tagline !== "string" || tagline.length > 120 || !isSingleLinePrintable(tagline)) {
      errors.push("tagline");
    }
  }

  let logo = null;
  if (data.logo !== undefined && data.logo !== null) {
    if (typeof data.logo === "string") {
      // brand.json plano: "logo" es solo el nombre del archivo en data/brand/;
      // el contenido no viaja, la marca se importa sin logo.
    } else {
      const fname = typeof data.logo?.name === "string" ? data.logo.name.trim() : "";
      const b64 = typeof data.logo?.data === "string" ? data.logo.data.replace(/\s+/g, "") : "";
      if (!fname || !LOGO_FILE_RE.test(fname)) {
        errors.push("logoName");
      } else if (!b64) {
        logo = null;
      } else {
        let bytes = null;
        try {
          bytes = atob(b64);
        } catch {
          errors.push("logoData");
        }
        if (bytes !== null && (bytes.length === 0 || bytes.length > MAX_LOGO_UPLOAD_BYTES)) {
          errors.push("logoTooBig");
        }
        if (bytes !== null && bytes.length > 0 && bytes.length <= MAX_LOGO_UPLOAD_BYTES) {
          logo = { name: fname, data: b64 };
        }
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    brand: {
      name,
      theme,
      tagline: typeof tagline === "string" && tagline.trim() ? tagline.trim() : null,
      logo,
    },
  };
}

/** Guarda la marca (POST /api/brand). payload = { name, theme, tagline|null,
 *  logo: {name, data(base64)}|null }. Devuelve {ok, detail?} y refresca la
 *  cache del origen en caso ok. */
export async function postBrand(payload) {
  const res = await fetch("/api/brand", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = String((await res.json()).detail || "");
    } catch {
      /* sin body: se propaga solo el status */
    }
    return { ok: false, status: res.status, detail };
  }
  const data = await res.json();
  if (data && data.present === true) {
    await fetchBrand("");
  } else {
    clearBrandCache();
  }
  return { ok: true, present: data?.present === true };
}

export async function deleteBrand() {
  const res = await fetch("/api/brand", { method: "DELETE" });
  if (!res.ok) return { ok: false, status: res.status };
  clearBrandCache();
  return { ok: true };
}
