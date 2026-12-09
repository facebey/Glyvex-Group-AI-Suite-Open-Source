import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BRAND_CHANGED_EVENT,
  BRAND_EXPORT_FORMAT,
  BRAND_EXPORT_VERSION,
  DEFAULT_BRAND_NAME,
  MAX_LOGO_CACHE_BYTES,
  MAX_LOGO_UPLOAD_BYTES,
  brandLogoSrc,
  buildBrandExport,
  clearBrandCache,
  deleteBrand,
  fetchBrand,
  getCachedBrand,
  getBrandName,
  loadBrand,
  parseBrandExport,
  postBrand,
  sanitizeLogoFileName,
} from "./brand.js";

/* Vitest corre en entorno node: localStorage se stubea con un Map simple
   (mismo contrato get/set/remove que usa la lib). Sin stub, la lib debe
   funcionar igual (la cache simplemente no participa). */
function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

let storage;

beforeEach(() => {
  storage = makeStorage();
  vi.stubGlobal("localStorage", storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function json(data, ok = true) {
  return new Response(JSON.stringify(data), {
    status: ok ? 200 : 500,
    headers: { "content-type": "application/json" },
  });
}

const VALID_BRAND = {
  present: true,
  name: "Clínica Norte",
  theme: "Mi Tema",
  logo: false,
  tagline: "Salud cerca tuyo",
};

describe("getCachedBrand", () => {
  it("sin storage o sin cache → null", () => {
    expect(getCachedBrand()).toBe(null);
    storage.setItem("glyvex-brand", "");
    expect(getCachedBrand()).toBe(null);
  });

  it("JSON inválido o sin name → null", () => {
    storage.setItem("glyvex-brand", "{roto");
    expect(getCachedBrand()).toBe(null);
    storage.setItem("glyvex-brand", JSON.stringify({ theme: "x" }));
    expect(getCachedBrand()).toBe(null);
  });

  it("normaliza los campos", () => {
    storage.setItem(
      "glyvex-brand",
      JSON.stringify({ name: " ACME ", theme: 42, tagline: "  ", hasLogo: "si", logoDataUrl: "http://x" })
    );
    const b = getCachedBrand();
    expect(b.name).toBe(" ACME ");
    expect(b.theme).toBe(null);
    expect(b.tagline).toBe(null);
    expect(b.hasLogo).toBe(false);
    expect(b.logoDataUrl).toBe(null);
  });

  it("acepta solo data URLs de imagen", () => {
    storage.setItem(
      "glyvex-brand",
      JSON.stringify({ name: "ACME", hasLogo: true, logoDataUrl: "data:image/png;base64,AAAA" })
    );
    expect(getCachedBrand().logoDataUrl).toBe("data:image/png;base64,AAAA");
  });
});

describe("getBrandName", () => {
  it("default Glyvex sin marca", () => {
    expect(getBrandName()).toBe(DEFAULT_BRAND_NAME);
  });

  it("devuelve el nombre cacheado", () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Clínica Norte" }));
    expect(getBrandName()).toBe("Clínica Norte");
  });
});

describe("fetchBrand", () => {
  it("sin marca → null y cache limpiada (borrar brand.json se nota)", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Vieja" }));
    vi.stubGlobal("fetch", vi.fn(async () => json({ present: false })));
    await expect(fetchBrand()).resolves.toBe(null);
    expect(getCachedBrand()).toBe(null);
  });

  it("nombre inválido en la respuesta → null y cache limpiada", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Vieja" }));
    vi.stubGlobal("fetch", vi.fn(async () => json({ present: true, name: "  " })));
    await expect(fetchBrand()).resolves.toBe(null);
    expect(getCachedBrand()).toBe(null);
  });

  it("marca válida → brand + cache escrita", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(VALID_BRAND)));
    const b = await fetchBrand();
    expect(b.name).toBe("Clínica Norte");
    expect(b.theme).toBe("Mi Tema");
    expect(b.tagline).toBe("Salud cerca tuyo");
    expect(b.hasLogo).toBe(false);
    expect(getCachedBrand().name).toBe("Clínica Norte");
  });

  it("baseUrl: pide al origen indicado (splash cross-origin)", async () => {
    const fetchMock = vi.fn(async () => json(VALID_BRAND));
    vi.stubGlobal("fetch", fetchMock);
    await fetchBrand("http://127.0.0.1:7981");
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:7981/api/brand");
  });

  it("logo pequeño → data URL cacheado", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) =>
        String(url).endsWith("/api/brand")
          ? json({ ...VALID_BRAND, logo: true })
          : new Response(png, { headers: { "content-type": "image/png" } })
      )
    );
    const b = await fetchBrand();
    expect(b.hasLogo).toBe(true);
    expect(b.logoDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    // round-trip: el base64 reproduce los bytes exactos
    const decoded = Uint8Array.from(atob(b.logoDataUrl.split(",")[1]), (c) => c.charCodeAt(0));
    expect(Array.from(decoded)).toEqual(Array.from(png));
    expect(getCachedBrand().logoDataUrl).toBe(b.logoDataUrl);
  });

  it("logo sobre el techo → sin data URL, la marca sigue presente", async () => {
    const big = new Uint8Array(MAX_LOGO_CACHE_BYTES + 1);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) =>
        String(url).endsWith("/api/brand")
          ? json({ ...VALID_BRAND, logo: true })
          : new Response(big, { headers: { "content-type": "image/png" } })
      )
    );
    const b = await fetchBrand();
    expect(b.hasLogo).toBe(true);
    expect(b.logoDataUrl).toBe(null);
  });

  it("HTTP 5xx → fetchBrand lanza (loadBrand conserva la cache)", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Rancia" }));
    vi.stubGlobal("fetch", vi.fn(async () => json({}, false)));
    await expect(fetchBrand()).rejects.toThrow(/HTTP 500/);
    await expect(loadBrand()).resolves.toMatchObject({ name: "Rancia" });
  });

  it("fetch de logo roto no invalida la marca", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) =>
        String(url).endsWith("/api/brand")
          ? json({ ...VALID_BRAND, logo: true })
          : Promise.reject(new Error("network"))
      )
    );
    const b = await fetchBrand();
    expect(b.name).toBe("Clínica Norte");
    expect(b.logoDataUrl).toBe(null);
  });
});

describe("brandLogoSrc", () => {
  it("sin marca o sin logo → null", () => {
    expect(brandLogoSrc(null)).toBe(null);
    expect(brandLogoSrc({ hasLogo: false })).toBe(null);
  });

  it("data URL primero; si no, URL relativa (origen de la app)", () => {
    expect(brandLogoSrc({ hasLogo: true, logoDataUrl: "data:image/png;base64,AA" })).toBe(
      "data:image/png;base64,AA"
    );
    expect(brandLogoSrc({ hasLogo: true, logoDataUrl: null })).toBe("/api/brand/logo");
  });
});

describe("sin storage (entorno sin localStorage)", () => {
  it("la lib sigue funcionando y getBrandName da el default", async () => {
    vi.unstubAllGlobals(); // quita el stub de localStorage
    expect(getCachedBrand()).toBe(null);
    expect(getBrandName()).toBe(DEFAULT_BRAND_NAME);
    clearBrandCache(); // no lanza
    vi.stubGlobal("fetch", vi.fn(async () => json(VALID_BRAND)));
    await expect(fetchBrand()).resolves.toMatchObject({ name: "Clínica Norte" });
  });
});

describe("sanitizeLogoFileName", () => {
  it("normaliza a nombre seguro con la extensión del MIME", () => {
    expect(sanitizeLogoFileName("Mi Logo Final!.png", "image/png")).toBe("mi-logo-final.png");
    expect(sanitizeLogoFileName("LOGO.JPG", "image/jpeg")).toBe("logo.jpg");
    expect(sanitizeLogoFileName("logo.webp", "image/webp")).toBe("logo.webp");
    // extensión declarada vs MIME manda el MIME (el backend valida magia después)
    expect(sanitizeLogoFileName("logo.gif", "image/png")).toBe("logo.gif.png");
    expect(sanitizeLogoFileName("sin nombre", "image/gif")).toBe(null);
    expect(sanitizeLogoFileName("!!!", "image/png")).toBe("logo.png");
    expect(sanitizeLogoFileName("x".repeat(80), "image/png")).toBe(
      `${"x".repeat(55)}.png`
    );
  });
});

describe("export/import .glyvexbrand.json", () => {
  const LOGO_B64 = btoa("\x89PNG\r\n\x1a\nlogo");

  it("build → parse round-trip con logo y tagline", () => {
    const text = buildBrandExport({
      name: "Clínica Norte",
      theme: "Mi Tema",
      tagline: "Salud cerca tuyo",
      logo: { name: "logo.png", data: LOGO_B64 },
    });
    const parsed = parseBrandExport(text);
    expect(parsed.ok).toBe(true);
    expect(parsed.brand).toEqual({
      name: "Clínica Norte",
      theme: "Mi Tema",
      tagline: "Salud cerca tuyo",
      logo: { name: "logo.png", data: LOGO_B64 },
    });
  });

  it("build omite tagline/logo nulos y declara el formato", () => {
    const obj = JSON.parse(
      buildBrandExport({ name: "ACME", theme: "dark", tagline: null, logo: null })
    );
    expect(obj.format).toBe(BRAND_EXPORT_FORMAT);
    expect(obj.formatVersion).toBe(BRAND_EXPORT_VERSION);
    expect("tagline" in obj).toBe(false);
    expect("logo" in obj).toBe(false);
  });

  it("acepta un brand.json plano (format glyvex-brand): el logo no viaja", () => {
    const parsed = parseBrandExport(
      JSON.stringify({
        format: "glyvex-brand",
        version: 1,
        name: "Taller Sur",
        theme: "carbon",
        logo: "logo.png", // string del archivo en data/brand/
      })
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.brand.logo).toBe(null);
  });

  it("rechaza formato, json roto y campos inválidos", () => {
    expect(parseBrandExport("{roto").ok).toBe(false);
    expect(parseBrandExport("[1]").ok).toBe(false);
    expect(
      parseBrandExport(JSON.stringify({ format: "otro", formatVersion: 1, name: "A", theme: "dark" })).errors
    ).toContain("format");
    expect(
      parseBrandExport(JSON.stringify({ name: "", theme: "dark" })).errors
    ).toContain("name");
    expect(
      parseBrandExport(JSON.stringify({ name: "A".repeat(49), theme: "dark" })).errors
    ).toContain("name");
    expect(
      parseBrandExport(JSON.stringify({ name: "dos\nlíneas", theme: "dark" })).errors
    ).toContain("name");
    expect(
      parseBrandExport(JSON.stringify({ name: "Ok", theme: "mal/tema" })).errors
    ).toContain("theme");
    expect(
      parseBrandExport(JSON.stringify({ name: "Ok", theme: "carbon", tagline: "x".repeat(121) })).errors
    ).toContain("tagline");
  });

  it("validaciones del logo embebido", () => {
    const base = { format: BRAND_EXPORT_FORMAT, formatVersion: BRAND_EXPORT_VERSION, name: "Ok", theme: "dark" };
    expect(
      parseBrandExport(JSON.stringify({ ...base, logo: { name: "../escape.png", data: LOGO_B64 } })).errors
    ).toContain("logoName");
    expect(
      parseBrandExport(JSON.stringify({ ...base, logo: { name: "logo.gif", data: LOGO_B64 } })).errors
    ).toContain("logoName");
    expect(
      parseBrandExport(JSON.stringify({ ...base, logo: { name: "logo.png", data: "!!! no b64" } })).errors
    ).toContain("logoData");
    // base64 decodificado a >2 MB (la puerta mide bytes decodificados)
    const big = "A".repeat(MAX_LOGO_UPLOAD_BYTES * 2);
    expect(
      parseBrandExport(JSON.stringify({ ...base, logo: { name: "logo.png", data: big } })).errors
    ).toContain("logoTooBig");
    // nombre válido con data vacío: se descarta el logo, la marca importa igual
    const parsed = parseBrandExport(JSON.stringify({ ...base, logo: { name: "logo.png", data: "" } }));
    expect(parsed.ok).toBe(true);
    expect(parsed.brand.logo).toBe(null);
  });
});

describe("postBrand / deleteBrand", () => {
  it("POST válido → ok y cache refrescada", async () => {
    const fetchMock = vi.fn(async (url, opts) =>
      String(url) === "/api/brand" && opts?.method === "POST"
        ? json({ present: true, name: "Clínica Nueva", theme: "dark", logo: false })
        : json({ ...VALID_BRAND, name: "Clínica Nueva" })
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await postBrand({ name: "Clínica Nueva", theme: "dark", tagline: null });
    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(getCachedBrand().name).toBe("Clínica Nueva");
  });

  it("POST 422 → propaga detail y no toca la cache", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Rancia" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: "name es obligatorio" }), { status: 422 })
      )
    );
    const res = await postBrand({ name: "", theme: "dark" });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(422);
    expect(res.detail).toBe("name es obligatorio");
    expect(getCachedBrand().name).toBe("Rancia");
  });

  it("POST sin marca en la respuesta (present:false) → cache limpiada", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Rancia" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, opts) =>
        opts?.method === "POST" ? json({ present: false }) : json({ present: false })
      )
    );
    const res = await postBrand({ name: "X", theme: "dark" });
    expect(res.ok).toBe(true);
    expect(res.present).toBe(false);
    expect(getCachedBrand()).toBe(null);
  });

  it("DELETE ok → cache limpiada", async () => {
    storage.setItem("glyvex-brand", JSON.stringify({ name: "Rancia" }));
    const fetchMock = vi.fn(async (url, opts) => {
      expect(opts?.method).toBe("DELETE");
      return json({ present: false });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await deleteBrand();
    expect(res.ok).toBe(true);
    expect(getCachedBrand()).toBe(null);
  });

  it("DELETE 5xx → ok:false", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, false)));
    const res = await deleteBrand();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(500);
  });
});
