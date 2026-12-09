/**
 * Tests del generador del Estudio de temas (TH-3 Etapa 1).
 * Todo puro: matemática de color WCAG contra valores conocidos, paleta
 * determinista, CSS exportado completo y contra el contrato.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  EDITABLE_GROUPS,
  EDITABLE_TOKENS,
  GENERATED_TOKENS,
  MAX_EXPORT_ASSETS,
  MAX_RECIPE_BYTES,
  MAX_TEXTURE_BYTES,
  STUDIO_RECIPE_VERSION,
  buildRecipe,
  buildStudioExport,
  buildThemeCss,
  canSave,
  contrastRatio,
  evaluateContrasts,
  generatePalette,
  hexToRgb,
  normalizeHex,
  parseStudioExport,
  relativeLuminance,
  sanitizeTextureFileName,
  validateRecipe,
} from "./themeStudio.js";

describe("color básico", () => {
  it("normaliza hex de 3 y 6 y rechaza basura", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("#123456")).toBe("#123456");
    expect(normalizeHex("rojito")).toBe(null);
    expect(normalizeHex("#12345")).toBe(null);
    expect(normalizeHex(undefined)).toBe(null);
  });

  it("luminancia relativa WCAG (valores de la especicación)", () => {
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 4);
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 4);
    expect(relativeLuminance("#808080")).toBeCloseTo(0.2159, 3);
  });

  it("contrastRatio: negro/blanco 21, gris AA clásico ~4.54, mismo color 1", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 1);
    expect(contrastRatio("#123456", "#123456")).toBe(1);
  });
});

describe("generatePalette", () => {
  const picks = { mode: "dark", accent: "#0d9488", tint: 40 };

  it("es determinista: misma entrada, misma paleta", () => {
    expect(generatePalette(picks)).toEqual(generatePalette(picks));
  });

  it("declara el token set completo", () => {
    const { tokens } = generatePalette(picks);
    for (const token of GENERATED_TOKENS) {
      expect(tokens[token], token).toBeTruthy();
    }
  });

  it("respeta el acento elegido tal cual", () => {
    const { tokens } = generatePalette({ mode: "light", accent: "#FF00AA", tint: 0 });
    expect(tokens.accent).toBe("#ff00aa");
  });

  it("el tinte inclina los neutros hacia el matiz del acento", () => {
    const sinTinte = generatePalette({ mode: "dark", accent: "#ff0000", tint: 0 });
    const conTinte = generatePalette({ mode: "dark", accent: "#ff0000", tint: 100 });
    // Con tinte alto la card debe tener más croma que con tinte 0.
    const chroma = (hex) => {
      const { r, g, b } = { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      return max === 0 ? 0 : (max - min) / max;
    };
    expect(chroma(conTinte.tokens.card)).toBeGreaterThan(chroma(sinTinte.tokens.card));
  });

  it.each([
    ["dark teal", { mode: "dark", accent: "#0d9488", tint: 0 }],
    ["dark rojo tint100", { mode: "dark", accent: "#ff0000", tint: 100 }],
    ["light acento claro", { mode: "light", accent: "#f5f5dc", tint: 30 }],
    ["light acento negro", { mode: "light", accent: "#000000", tint: 0 }],
    ["dark acento blanco", { mode: "dark", accent: "#ffffff", tint: 50 }],
  ])("garantía del generador: texto legible en %s", (_label, p) => {
    const palette = generatePalette(p);
    const evals = evaluateContrasts(palette);
    for (const e of evals.filter((x) => x.core)) {
      expect(e.ratio, `${e.id} en ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(e.required);
    }
    // El texto sobre card busca 7:1 (AAA), no solo 4.5.
    const textCard = evals.find((x) => x.id === "text-card");
    expect(textCard.ratio).toBeGreaterThanOrEqual(7);
    expect(canSave(evals)).toBe(true);
  });

  it("los functional por modo salen fijos y correctos", () => {
    const dark = generatePalette({ mode: "dark", accent: "#0d9488", tint: 0 });
    const light = generatePalette({ mode: "light", accent: "#0d9488", tint: 0 });
    expect(dark.tokens.ok).toBe("#34d399");
    expect(light.tokens.ok).toBe("#14532d");
    expect(dark.tokens["load-crit"]).toBe("#ef4444");
    expect(light.tokens["load-crit"]).toBe("#b91c1c");
  });
});

describe("evaluateContrasts / canSave", () => {
  it("los pares core bloquean; los secondary no", () => {
    const palette = {
      mode: "dark",
      tokens: {
        text: "#777777", bg: "#000000", card: "#777777", "card-hi": "#777777",
        muted: "#777777", accent: "#777777",
      },
    };
    const evals = evaluateContrasts(palette);
    expect(evals.find((e) => e.id === "text-card").ok).toBe(false);
    expect(evals.find((e) => e.id === "accent-card").ok).toBe(false);
    expect(canSave(evals)).toBe(false); // un core bajo bloquea

    const paletteOk = {
      mode: "dark",
      tokens: {
        text: "#ffffff", bg: "#000000", card: "#111111", "card-hi": "#151515",
        muted: "#94a3b8", accent: "#0d9488",
      },
    };
    // accent teal sobre card clara de light: ratio bajo → aviso, no bloqueo.
    const evalsOk = evaluateContrasts(paletteOk);
    expect(evalsOk.every((e) => !e.core || e.ok)).toBe(true);
    expect(canSave(evalsOk)).toBe(true);
  });
});

describe("buildThemeCss (contrato TH-2)", () => {
  const picks = { mode: "light", accent: "#7c3aed", tint: 25 };
  const css = buildThemeCss(picks, "Mi Tema");

  it("declara color-scheme según el modo (contrato SEL-CS)", () => {
    expect(css).toContain("color-scheme: light");
    expect(buildThemeCss({ mode: "dark", accent: "#123456", tint: 0 }, "x")).toContain("color-scheme: dark");
  });

  it("declara el token set completo bajo :root", () => {
    expect(css).toContain(":root {");
    for (const token of GENERATED_TOKENS) {
      expect(css, token).toContain(`--color-glyvex-${token}:`);
    }
  });

  it("no genera URLs remotas (el backend las rechazaría)", () => {
    expect(css).not.toMatch(/url\(/);
    expect(css).not.toMatch(/@import/);
  });

  it("incluye comentario de cabecera con el nombre y el modo", () => {
    expect(css.startsWith("/*")).toBe(true);
    expect(css).toContain("Mi Tema");
    expect(css).toContain("modo light");
  });

  it("el espejo del token set vive en index.css: si la Suite agrega un token, este test lo reclama", () => {
    const cssSrc = readFileSync(path.join(__dirname, "..", "index.css"), "utf-8");
    const themeBlock = cssSrc.slice(
      cssSrc.indexOf("@theme {"),
      cssSrc.indexOf("}", cssSrc.indexOf("--color-glyvex-load-none")),
    );
    const declared = [...themeBlock.matchAll(/--color-glyvex-([a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    expect(declared.length).toBeGreaterThan(30); // guarda contra un parse vacío
    for (const token of declared) {
      expect(GENERATED_TOKENS, `token ${token} no cubierto por el estudio`).toContain(token);
    }
  });
});

describe("Etapa 2a — overrides de colores editables", () => {
  const base = { mode: "dark", accent: "#0d9488", tint: 40 };

  it("sin overrides la paleta es idéntica a la de Etapa 1", () => {
    expect(generatePalette({ ...base, overrides: {} })).toEqual(generatePalette(base));
    expect(generatePalette({ ...base, overrides: { bg: "no-es-hex" } })).toEqual(generatePalette(base));
  });

  it("aplica el override y deja intactos los tokens no relacionados", () => {
    const plain = generatePalette(base);
    const withOv = generatePalette({ ...base, overrides: { "card-hi": "#102030" } });
    expect(withOv.tokens["card-hi"]).toBe("#102030");
    expect(withOv.tokens.bg).toBe(plain.tokens.bg);
    expect(withOv.tokens.card).toBe(plain.tokens.card);
    expect(withOv.tokens.accent).toBe(plain.tokens.accent);
  });

  it("bg-2 se re-deriva entre el bg y la card elegidos", () => {
    const { tokens } = generatePalette({ ...base, overrides: { bg: "#000000", card: "#202020" } });
    expect(tokens["bg-2"]).toBe("#101010");
  });

  it("border-hi sigue la dirección de luminancia del modo con un border propio", () => {
    const dark = generatePalette({ ...base, overrides: { border: "#010101" } });
    expect(relativeLuminance(dark.tokens["border-hi"])).toBeGreaterThan(
      relativeLuminance(dark.tokens.border),
    );
    const light = generatePalette({ mode: "light", accent: "#0d9488", tint: 40, overrides: { border: "#ffffff" } });
    expect(relativeLuminance(light.tokens["border-hi"])).toBeLessThan(
      relativeLuminance(light.tokens.border),
    );
  });

  it("text/muted overrides propagan a bg-text/bg-muted y teñen los veils de light", () => {
    const withOv = generatePalette({
      mode: "light",
      accent: "#0d9488",
      tint: 10,
      overrides: { text: "#202020", muted: "#505050" },
    });
    expect(withOv.tokens["bg-text"]).toBe("#202020");
    expect(withOv.tokens["bg-muted"]).toBe("#505050");
    // Los veils light se tiñen con el texto FINAL (el elegido por el usuario).
    expect(withOv.tokens.veil).toContain("32 32 32");
    // muted-2 queda entre el muted elegido y la card (más apagado hacia ella).
    const rMuted2 = hexToRgb(withOv.tokens["muted-2"]).r;
    expect(rMuted2).toBeGreaterThan(0x50);
    expect(rMuted2).toBeLessThan(hexToRgb(withOv.tokens.card).r);
  });

  it("un override ilegible activa el bloqueo de Guardar por par core", () => {
    const plain = generatePalette(base);
    expect(canSave(evaluateContrasts(plain))).toBe(true);
    const broken = generatePalette({ ...base, overrides: { text: "#202020" } });
    const evals = evaluateContrasts(broken);
    expect(evals.find((e) => e.id === "text-card").ok).toBe(false);
    expect(canSave(evals)).toBe(false);
  });

  it("los overrides entran en el CSS exportado", () => {
    const css = buildThemeCss({ ...base, overrides: { bg: "#010203" } }, "ov");
    expect(css).toContain("--color-glyvex-bg: #010203;");
  });
});

describe("Etapa 2a — texturas", () => {
  const tex = {
    file: "foto-oka.png",
    previewUrl: "data:image/png;base64,AAAA",
    app: true,
    cards: false,
    scale: "tile",
  };
  const picksWith = (over) => ({ mode: "dark", accent: "#0d9488", tint: 0, texture: { ...tex, ...over } });

  it("sanitizeTextureFileName: nombres seguros y extensión según el mime", () => {
    expect(sanitizeTextureFileName("Mi Foto.JPG", "image/jpeg")).toBe("mi-foto.jpg");
    expect(sanitizeTextureFileName("ok@2.webp", "image/webp")).toBe("ok-2.webp");
    expect(sanitizeTextureFileName("!!!", "image/png")).toBe("texture.png");
    expect(sanitizeTextureFileName("x.png", "image/svg+xml")).toBe(null);
  });

  it("destino fondo: reglas .gx-app con referencia local en el CSS guardado", () => {
    const css = buildThemeCss(picksWith({}), "con-textura");
    expect(css).toContain('.gx-app {');
    expect(css).toContain('url("./foto-oka.png")');
    expect(css).toContain("background-attachment: fixed");
    expect(css).toContain("background-size: 512px 512px");
    expect(css).not.toContain(".bg-glyvex-card {");
    expect(css).not.toContain(tex.previewUrl);
    // Sigue siendo un CSS válido del contrato (color-scheme intacto).
    expect(css).toContain("color-scheme: dark");
  });

  it("destino cards: solo reglas .bg-glyvex-card", () => {
    const css = buildThemeCss(picksWith({ app: false, cards: true }), "t");
    expect(css).toContain(".bg-glyvex-card {");
    expect(css).toContain("background-size: 64px 64px");
    expect(css).not.toContain(".gx-app {");
  });

  it("escala cover: sin repeat y con size cover", () => {
    const css = buildThemeCss(picksWith({ app: false, cards: true, scale: "cover" }), "t");
    expect(css).toContain("background-size: cover; background-repeat: no-repeat;");
    expect(css).not.toContain("64px 64px");
  });

  it("preview usa la imagen en memoria, nunca la ruta relativa", () => {
    const css = buildThemeCss(picksWith({ app: true, cards: true }), "t", { preview: true });
    expect(css).toContain('url("data:image/png;base64,AAAA")');
    expect(css).not.toContain("./foto-oka.png");
  });

  it("sin destino elegido no se emite ninguna regla de textura", () => {
    const css = buildThemeCss(picksWith({ app: false, cards: false }), "t");
    expect(css).not.toMatch(/url\(/);
  });
});

describe("Etapa 2b — overrides de estado y gráficas", () => {
  const base = { mode: "dark", accent: "#0d9488", tint: 40 };

  it("los grupos editables cubren superficies + estado + gráficas sin huecos", () => {
    expect(EDITABLE_GROUPS.map((g) => g.id)).toEqual(["surfaces", "status", "charts"]);
    expect(EDITABLE_TOKENS).toEqual(EDITABLE_GROUPS.flatMap((g) => g.tokens));
    expect(EDITABLE_TOKENS).toHaveLength(14);
    for (const token of EDITABLE_TOKENS) {
      expect(GENERATED_TOKENS, token).toContain(token);
    }
  });

  it("override de estado cambia ok/warn/crit y las barras de carga lo espejan", () => {
    const withOv = generatePalette({
      ...base,
      overrides: { ok: "#11ee11", warn: "#eeee11", crit: "#ee1111" },
    });
    expect(withOv.tokens.ok).toBe("#11ee11");
    expect(withOv.tokens.warn).toBe("#eeee11");
    expect(withOv.tokens.crit).toBe("#ee1111");
    expect(withOv.tokens["load-ok"]).toBe("#11ee11");
    expect(withOv.tokens["load-warn"]).toBe("#eeee11");
    expect(withOv.tokens["load-crit"]).toBe("#ee1111");
    // load-none y el resto de los funcionales no se tocan.
    const plain = generatePalette(base);
    expect(withOv.tokens["load-none"]).toBe(plain.tokens["load-none"]);
    expect(withOv.tokens.cyan).toBe(plain.tokens.cyan);
    expect(withOv.tokens.orange).toBe(plain.tokens.orange);
  });

  it("sin override de estado, load-* conservan su paleta built-in", () => {
    const dark = generatePalette({ ...base, overrides: { bg: "#010203" } });
    expect(dark.tokens["load-ok"]).toBe("#22c55e");
    const light = generatePalette({ mode: "light", accent: "#0d9488", tint: 0 });
    expect(light.tokens["load-ok"]).toBe("#166534");
    expect(light.tokens["load-crit"]).toBe("#b91c1c");
  });

  it("override de gráficas cambia solo chart-1..5 (axis/tick/grid/tip intactos)", () => {
    const plain = generatePalette(base);
    const withOv = generatePalette({
      ...base,
      overrides: { "chart-1": "#ff0000", "chart-3": "#00ff00", "chart-5": "#0000ff" },
    });
    expect(withOv.tokens["chart-1"]).toBe("#ff0000");
    expect(withOv.tokens["chart-3"]).toBe("#00ff00");
    expect(withOv.tokens["chart-5"]).toBe("#0000ff");
    expect(withOv.tokens["chart-2"]).toBe(plain.tokens["chart-2"]);
    expect(withOv.tokens["chart-4"]).toBe(plain.tokens["chart-4"]);
    expect(withOv.tokens["chart-axis"]).toBe(plain.tokens["chart-axis"]);
    expect(withOv.tokens["chart-grid"]).toBe(plain.tokens["chart-grid"]);
    expect(withOv.tokens["chart-tip-bg"]).toBe(plain.tokens["chart-tip-bg"]);
  });

  it("los overrides de estado/gráficas entran en el CSS exportado", () => {
    const css = buildThemeCss(
      { ...base, overrides: { ok: "#11ee11", "chart-3": "#123456" } },
      "ov2b",
    );
    expect(css).toContain("--color-glyvex-ok: #11ee11;");
    expect(css).toContain("--color-glyvex-load-ok: #11ee11;");
    expect(css).toContain("--color-glyvex-chart-3: #123456;");
  });

  it("un par de estado/gráficas bajo el umbral es informativo: no bloquea canSave", () => {
    // ok casi igual que la card y chart-1 casi negro sobre card oscura.
    const plain = generatePalette(base);
    const card = plain.tokens.card;
    const broken = generatePalette({ ...base, overrides: { ok: card, "chart-1": "#0f0f0f" } });
    const evals = evaluateContrasts(broken);
    const okPair = evals.find((e) => e.id === "ok-card");
    expect(okPair.ok).toBe(false);
    expect(okPair.core).toBe(false);
    const chartPair = evals.find((e) => e.id === "chart1-card");
    expect(chartPair.ok).toBe(false);
    expect(chartPair.core).toBe(false);
    // Los pares core de texto no se tocaron: Guardar sigue habilitado.
    expect(evals.filter((e) => e.core).every((e) => e.ok)).toBe(true);
    expect(canSave(evals)).toBe(true);
  });
});

describe("Etapa 2a — wiring de labels de la página", () => {
  // Los presets de textura se rotulan con t(`themeStudio.textures.${labelKey}`).
  // Un labelKey que ya lleve el prefijo (p. ej. "textures.presetX") produce
  // claves dobles y la UI muestra la key cruda (bug verado en Testing).
  it("los labelKeys de TEXTURE_PRESETS resuelven en los dos idiomas", () => {
    const jsx = readFileSync(path.join(__dirname, "..", "pages", "ThemeStudio.jsx"), "utf-8");
    const labelKeys = [...jsx.matchAll(/labelKey:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(labelKeys.length).toBeGreaterThanOrEqual(4);
    const locales = ["en", "es"].map((lng) =>
      JSON.parse(readFileSync(path.join(__dirname, "..", "locales", `${lng}.json`), "utf-8")),
    );
    for (const key of labelKeys) {
      expect(key, "labelKeys deben ser cortos: el prefijo ya está en el template").not.toContain(".");
      for (const l10n of locales) {
        expect(l10n.themeStudio?.textures?.[key], `falta themeStudio.textures.${key}`).toBeTruthy();
      }
    }
  });
});

describe("Etapa 2b — wiring i18n de tokens editables y pares nuevos", () => {
  it("nombres de color, grupos y pares de contraste existen en ES y EN, simétricos", () => {
    const src = readFileSync(path.join(__dirname, "themeStudio.js"), "utf-8");
    const pairKeys = [...src.matchAll(/labelKey:\s*"pairs\.([A-Za-z0-9]+)"/g)].map((m) => m[1]);
    expect(pairKeys.length).toBeGreaterThanOrEqual(14);
    const tokens = EDITABLE_GROUPS.flatMap((g) => g.tokens);
    const groupIds = EDITABLE_GROUPS.map((g) => g.id);
    const locales = ["en", "es"].map((lng) =>
      JSON.parse(readFileSync(path.join(__dirname, "..", "locales", `${lng}.json`), "utf-8")),
    );
    for (const l10n of locales) {
      const ts = l10n.themeStudio || {};
      for (const key of pairKeys) {
        expect(ts.pairs?.[key], `falta themeStudio.pairs.${key}`).toBeTruthy();
      }
      for (const token of tokens) {
        expect(ts.colorNames?.[token], `falta themeStudio.colorNames.${token}`).toBeTruthy();
      }
      for (const id of groupIds) {
        expect(ts.advancedGroups?.[id], `falta themeStudio.advancedGroups.${id}`).toBeTruthy();
      }
      for (const key of [
        "galleryTitle", "galleryHint", "galleryEmpty", "galleryApply", "galleryOpen",
        "galleryExport", "galleryActive", "galleryApplied", "galleryNoRecipe",
        "galleryOpenFailed", "importTheme",
        "galleryDelete", "galleryDeleteAsk", "galleryDeleteConfirm",
        "galleryDeleteCancel", "galleryDeleteFailed", "galleryDeleted",
      ]) {
        expect(ts[key], `falta themeStudio.${key}`).toBeTruthy();
      }
    }
    const [en, es] = locales;
    for (const section of ["pairs", "colorNames", "advancedGroups", "importErrors"]) {
      expect(
        Object.keys(en.themeStudio[section]).sort(),
        `los keys de themeStudio.${section} no son simétricos ES/EN`,
      ).toEqual(Object.keys(es.themeStudio[section]).sort());
    }
  });
});

describe("recipe y export/import (Etapa 2c)", () => {
  const b64 = (s) => Buffer.from(s).toString("base64");

  const wizardPicks = {
    mode: "dark",
    accent: "#0d9488",
    tint: 40,
    overrides: { ok: "#22ff88" },
    texture: {
      source: "upload",
      file: "my-texture.png",
      previewUrl: "data:image/png;base64,AAAA",
      app: true,
      cards: false,
      scale: "cover",
    },
  };

  it("fija los límites del contrato", () => {
    expect(STUDIO_RECIPE_VERSION).toBe(1);
    expect(MAX_RECIPE_BYTES).toBe(64 * 1024);
    expect(MAX_EXPORT_ASSETS).toBe(4);
  });

  it("buildRecipe normaliza y recorta el estado del wizard", () => {
    const r = buildRecipe({
      mode: "x",
      accent: "#0D94",
      tint: 250,
      overrides: { ok: "#22FF88", "no-sabe": "#ffffff", bg: "basura" },
      texture: wizardPicks.texture,
    });
    expect(r.studioVersion).toBe(STUDIO_RECIPE_VERSION);
    expect(r.mode).toBe("dark");
    expect(r.accent).toBe("#0d9488");
    expect(r.tint).toBe(100);
    expect(r.overrides).toEqual({ ok: "#22ff88" });
    expect(r.texture.file).toBe("my-texture.png");
    expect(r.texture.preset).toBe(false);
    expect(r.texture.app).toBe(true);
    expect(r.texture.cards).toBe(false);
    expect(r.texture.scale).toBe("cover");
  });

  it("buildRecipe sin textura devuelve null; una preset se marca como preset", () => {
    expect(buildRecipe({ ...wizardPicks, texture: null }).texture).toBe(null);
    const preset = buildRecipe({
      ...wizardPicks,
      texture: {
        source: "preset",
        file: "texture-weave.png",
        app: true,
        cards: true,
        scale: "rarisima",
      },
    });
    expect(preset.texture).toEqual({
      file: "texture-weave.png",
      preset: true,
      app: true,
      cards: true,
      scale: "tile",
    });
  });

  it("validateRecipe acepta lo que produce buildRecipe", () => {
    const recipe = buildRecipe(wizardPicks);
    const res = validateRecipe(recipe);
    expect(res.ok).toBe(true);
    expect(res.recipe).toEqual(recipe);
  });

  it("validateRecipe rechaza recetas rotas con su código", () => {
    const good = buildRecipe(wizardPicks);
    const cases = [
      [null, ["recipe"]],
      [[1, 2], ["recipe"]],
      [{ ...good, studioVersion: 2 }, ["version"]],
      [{ ...good, mode: "neon" }, ["mode"]],
      [{ ...good, accent: "rojito" }, ["accent"]],
      [{ ...good, tint: -5 }, ["tint"]],
      [{ ...good, overrides: { invento: "#222222" } }, ["overrideKey"]],
      [{ ...good, overrides: { ok: "no-es-color" } }, ["overrideValue"]],
      [{ ...good, texture: "string" }, ["texture"]],
      [{ ...good, texture: { file: "textura.exe", preset: false, app: true, scale: "tile" } }, ["textureFile"]],
      [{ ...good, texture: { file: "ok.png", preset: "sí", app: true, scale: "tile" } }, ["texture"]],
      [{ ...good, texture: { file: "ok.png", preset: false, app: false, cards: false, scale: "tile" } }, ["textureTargets"]],
      [{ ...good, texture: { file: "ok.png", preset: false, app: true, scale: "grande" } }, ["sizing"]],
    ];
    for (const [value, codes] of cases) {
      const res = validateRecipe(value);
      expect(res.ok, JSON.stringify(value)).toBe(false);
      expect(res.errors, JSON.stringify(value)).toEqual(codes);
    }
  });

  it("buildStudioExport + parseStudioExport: round-trip completo", () => {
    const recipe = buildRecipe(wizardPicks);
    const assets = [{ name: "my-texture.png", data: b64("bytes de textura simulada") }];
    const text = buildStudioExport("Mi Tema", recipe, assets);
    const doc = JSON.parse(text);
    expect(doc.format).toBe("glyvex-theme");
    expect(doc.formatVersion).toBe(1);
    const res = parseStudioExport(text);
    expect(res.ok).toBe(true);
    expect(res.name).toBe("Mi Tema");
    expect(res.recipe).toEqual(recipe);
    expect(res.assets).toEqual(assets);
  });

  it("parseStudioExport rechaza archivos corruptos con su código", () => {
    const recipe = buildRecipe(wizardPicks);
    const asset = { name: "my-texture.png", data: b64("x") };
    const wrap = (over) =>
      JSON.stringify({ format: "glyvex-theme", formatVersion: 1, name: "t", recipe, assets: [asset], ...over });
    const codes = (text) => {
      const res = parseStudioExport(text);
      expect(res.ok, text.slice(0, 120)).toBe(false);
      return res.errors;
    };
    expect(codes("no es json")).toEqual(["json"]);
    expect(codes(wrap({ format: "otro-formato" }))).toContain("format");
    expect(codes(wrap({ formatVersion: 2 }))).toContain("format");
    expect(codes(wrap({ name: "con/slash" }))).toContain("name");
    expect(codes(wrap({ name: "x".repeat(65) }))).toContain("name");
    expect(codes(wrap({ recipe: { ...recipe, accent: "rojito" } }))).toContain("accent");
    expect(codes(wrap({ assets: [asset, asset, asset, asset, asset] }))).toContain("assetCount");
    expect(codes(wrap({ assets: [{ name: "x.exe", data: b64("x") }] }))).toContain("assetName");
    expect(codes(wrap({ assets: [{ name: "my texture.png", data: b64("x") }] }))).toContain("assetName");
    expect(codes(wrap({ assets: [{ name: "my-texture.png", data: "no base64 !!!" }] }))).toContain("assetData");
    expect(
      codes(wrap({ assets: [{ name: "my-texture.png", data: b64("x".repeat(MAX_TEXTURE_BYTES + 1)) }] })),
    ).toContain("assetTooBig");
    // La receta pide una textura subida que el archivo no trae.
    expect(codes(wrap({ assets: [] }))).toContain("missingAsset");
    // Una receta preset no necesita assets: viaja liviana.
    const presetDoc = buildStudioExport(
      "t",
      buildRecipe({ ...wizardPicks, texture: { ...wizardPicks.texture, source: "preset", file: "texture-weave.png" } }),
      [],
    );
    expect(parseStudioExport(presetDoc).ok).toBe(true);
  });
});
