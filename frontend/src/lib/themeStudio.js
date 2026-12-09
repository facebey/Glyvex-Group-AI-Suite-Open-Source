/**
 * themeStudio.js — generador de temas del Estudio (TH-3 Etapa 1).
 *
 * Puro: sin React, sin red, sin DOM. Recibe los 3 picks del wizard
 * ({ mode, accent, tint }) y produce la paleta completa de tokens, la
 * evaluación de contraste WCAG y el CSS final al formato TH-2 (:root +
 * color-scheme obligatorio + token set completo). El backend solo valida y
 * escribe; toda la inteligencia está acá y es testeable con vitest.
 *
 * Regla de diseño: los colores neutros se derivan del matiz del acento con
 * saturidad baja escalada por el tinte, y las luminancias de texto se BUSCAN
 * para garantizar contraste (7:1 texto, 4.5:1 secundarios) — un tema generado
 * nunca puede bloquear el guardado por su propio texto. El acento se respeta
 * tal cual lo eligió el usuario y solo se avisa si tiene baja legibilidad.
 *
 * Etapa 2a: los neutros editables (picks.overrides) se aplican SOBRE lo
 * generado y los tokens dependientes se re-derivan para que la paleta siga
 * siendo coherente; el contraste de lo elegido lo mide evaluateContrasts y
 * canSave bloquea si un par core baja del umbral. Las texturas (picks.texture)
 * se exportan como reglas .gx-app / .bg-glyvex-card con url("./archivo")
 * relativo — el backend sirve esos archivos desde la carpeta del tema (TH-2).
 */

export const MODES = ["light", "dark"];

// Token set que el generador declara SIEMPRE. Espejo de los tokens core de
// index.css: si la Suite agrega un token nuevo y el estudio no lo cubre,
// themeStudio.test.js lo reclama.
export const GENERATED_TOKENS = [
  "bg", "bg-2", "card", "card-hi", "border", "border-hi",
  "text", "muted", "muted-2", "accent",
  "cyan", "sky", "violet", "orange",
  "veil", "veil-faint", "veil-strong", "veil-badge", "border-soft",
  "veil-box", "veil-disabled", "surface-code",
  "ok", "warn", "crit",
  "bg-text", "bg-muted",
  "chart-1", "chart-2", "chart-3", "chart-4", "chart-5",
  "chart-axis", "chart-tick", "chart-grid", "chart-tip-bg", "chart-tip-bd",
  "load-ok", "load-warn", "load-crit", "load-none",
];

// Tokens que el usuario puede editar por encima de la paleta generada,
// agrupados como se muestran en la UI (Etapa 2a: superficies; Etapa 2b:
// estado y series de gráficas). El acento NO está aquí: es el "Color base"
// del wizard y ya se respeta tal cual. bg-2, border-hi, bg-text, bg-muted,
// muted-2 y load-* no se editan: se re-derivan o espejan de los editables.
export const EDITABLE_GROUPS = [
  { id: "surfaces", tokens: ["bg", "card", "card-hi", "border", "text", "muted"] },
  { id: "status", tokens: ["ok", "warn", "crit"] },
  { id: "charts", tokens: ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] },
];
export const EDITABLE_TOKENS = EDITABLE_GROUPS.flatMap((g) => g.tokens);

// Texturas (Etapa 2a): el archivo se escribe en la carpeta del tema y el CSS
// lo referencia con url("./archivo"). Mismos límites que valida el backend.
export const TEXTURE_SCALES = ["tile", "cover"];
export const TEXTURE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
export const MAX_TEXTURE_BYTES = 2 * 1024 * 1024;

// Paletas funcionales FIJAS por modo (semánticas: ok/warn/crit, series de
// gráficas, load bars). Son exactamente los hexes medidos y aprobados de los
// temas internos dark/light: re-paletizar su significación en Etapa 1 era
// abrir un frente de legibilidad sin necesidad.
const FUNCTIONAL = {
  dark: {
    cyan: "#06b6d4", sky: "#0ea5e9", violet: "#7c3aed", orange: "#f97316",
    ok: "#34d399", warn: "#fbbf24", crit: "#f87171",
    chart1: "#3b82f6", chart2: "#06b6d4", chart3: "#f59e0b",
    chart4: "#22c55e", chart5: "#7c3aed",
    chartAxis: "#5b6472", chartTick: "#9ca3af",
    chartGrid: "rgb(255 255 255 / 0.08)",
    chartTipBg: "#1a1a1a", chartTipBd: "rgb(255 255 255 / 0.10)",
    loadOk: "#22c55e", loadWarn: "#f59e0b", loadCrit: "#ef4444", loadNone: "#9ca3af",
  },
  light: {
    cyan: "#0f4f63", sky: "#1e40af", violet: "#5b21b6", orange: "#8a3411",
    ok: "#14532d", warn: "#78420d", crit: "#991b1b",
    chart1: "#1d4ed8", chart2: "#0e7490", chart3: "#9a4406",
    chart4: "#166534", chart5: "#5b21b6",
    chartAxis: "#444c50", chartTick: "#414a4e",
    chartGrid: "rgb(27 32 34 / 0.12)",
    chartTipBg: "#22262a", chartTipBd: "rgb(255 255 255 / 0.14)",
    loadOk: "#166534", loadWarn: "#9a4406", loadCrit: "#b91c1c", loadNone: "#5b6469",
  },
};

// ---------------------------------------------------------------------------
// Color (sRGB + HSL + WCAG 2.x)
// ---------------------------------------------------------------------------

export function normalizeHex(hex) {
  if (typeof hex !== "string") return null;
  let h = hex.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(h) && !/^#[0-9a-f]{3}$/.test(h)) return null;
  if (h.length === 4) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
  return h;
}

export function hexToRgb(hex) {
  const h = normalizeHex(hex);
  if (!h) return null;
  return {
    r: parseInt(h.slice(1, 3), 16),
    g: parseInt(h.slice(3, 5), 16),
    b: parseInt(h.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const to = (v) => Math.max(0, Math.min(255, Math.round(v)))
    .toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** h,s,l en [0,1]. */
export function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(h + 1 / 3) * 255),
    g: Math.round(hue2rgb(h) * 255),
    b: Math.round(hue2rgb(h - 1 / 3) * 255),
  };
}

export function hslToHex(h, s, l) {
  return rgbToHex(hslToRgb(((h % 1) + 1) % 1, s, l));
}

export function hexToHsl(hex) {
  const { r, g, b } = hexToRgb(hex) || { r: 0, g: 0, b: 0 };
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }
  return { h, s, l };
}

/** Luminancia relativa WCAG 2.x. */
export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const lin = (c8) => {
    const c = c8 / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

/** Ratio de contraste WCAG (1..21), redondeado a 2 decimales. */
export function contrastRatio(hexA, hexB) {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Mezcla lineal dos hex: t=0 devuelve a, t=1 devuelve b. */
export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return null;
  const f = Math.max(0, Math.min(1, t));
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * f,
    g: ca.g + (cb.g - ca.g) * f,
    b: ca.b + (cb.b - ca.b) * f,
  });
}

// ---------------------------------------------------------------------------
// Generador de paleta
// ---------------------------------------------------------------------------

// Luminancias base de las superficies neutras por modo (calibradas sobre los
// temas internos dark/light, que ya están medidos en la app real).
const SURFACES = {
  dark: { bg: 0.02, bg2: 0.045, card: 0.065, cardHi: 0.095, border: 0.13, borderHi: 0.19 },
  light: { bg: 0.79, bg2: 0.755, card: 0.84, cardHi: 0.875, border: 0.73, borderHi: 0.64 },
};

// Búsquedas de luminancia para texto: dirección "hacia más contraste".
const TEXT_SEARCH = {
  dark: { from: 0.60, to: 0.98, step: 0.01 },
  light: { from: 0.40, to: 0.04, step: -0.01 },
};

function searchTextColor(mode, h, s, onHex, target) {
  const w = TEXT_SEARCH[mode];
  for (let l = w.from; w.step > 0 ? l <= w.to : l >= w.to; l += w.step) {
    const hex = hslToHex(h, s, l);
    if (contrastRatio(hex, onHex) >= target) return hex;
  }
  return null;
}

/**
 * generatePalette({ mode, accent, tint }) -> { mode, tokens }
 * tint: 0..100 → cuánto se inclinan los neutros hacia el matiz del acento.
 */
export function generatePalette(picks) {
  const mode = MODES.includes(picks.mode) ? picks.mode : "dark";
  const accent = normalizeHex(picks.accent) || "#0d9488";
  const tint = Math.max(0, Math.min(100, Number(picks.tint) || 0));
  const tintF = tint / 100;

  const { h: accentHue } = hexToHsl(accent);
  // Con tinte 0 los neutros quedan casi grises (croma mínimo); a 100 heredan
  // el matiz del acento con saturidad contenida — nunca dominan la UI.
  const neutralHue = accentHue;
  const neutralSat = mode === "dark" ? 0.02 + 0.10 * tintF : 0.03 + 0.14 * tintF;

  const S = SURFACES[mode];
  const surf = (l) => hslToHex(neutralHue, neutralSat, l);
  const tokens = {
    bg: surf(S.bg),
    "bg-2": surf(S.bg2),
    card: surf(S.card),
    "card-hi": surf(S.cardHi),
    border: surf(S.border),
    "border-hi": surf(S.borderHi),
    accent,
  };

  // Texto: búsqueda garantizada sobre la surface principal (card).
  const text = searchTextColor(mode, neutralHue, neutralSat * 0.25, tokens.card, 7)
    || (mode === "dark" ? "#e8edf5" : "#1b2022");
  const muted = searchTextColor(mode, neutralHue, neutralSat + 0.08, tokens.card, 4.5)
    || (mode === "dark" ? "#94a3b8" : "#3b4448");
  const muted2 = searchTextColor(mode, neutralHue, neutralSat + 0.05, tokens.card, 3.0)
    || (mode === "dark" ? "#5b6472" : "#5b6469");
  tokens.text = text;
  tokens.muted = muted;
  tokens["muted-2"] = muted2;
  tokens["bg-text"] = text;
  tokens["bg-muted"] = muted;

  // Etapa 2a — colores editables: se aplican sobre lo generado y se re-deriva
  // lo dependiente (bg-2 entre fondo y card; border-hi empujado hacia el
  // border-hi generado, que ya tiene la dirección de luminancia correcta del
  // modo; muted-2 apagado hacia la card). El usuario elige; la red de
  // seguridad es evaluateContrasts/canSave, no este generador.
  const overrides = picks.overrides || {};
  const ov = {};
  const generatedBorderHi = tokens["border-hi"];
  for (const token of EDITABLE_TOKENS) {
    const v = overrides[token] === undefined ? null : normalizeHex(overrides[token]);
    if (v) {
      ov[token] = v;
      tokens[token] = v;
    }
  }
  if (ov.bg || ov.card) tokens["bg-2"] = mixHex(tokens.bg, tokens.card, 0.5);
  if (ov.border) tokens["border-hi"] = mixHex(tokens.border, generatedBorderHi, 0.4);
  if (ov.text) tokens["bg-text"] = ov.text;
  if (ov.muted) {
    tokens["bg-muted"] = ov.muted;
    tokens["muted-2"] = mixHex(ov.muted, tokens.card, 0.45);
  }

  // Overlays: en dark son blancos/negros translúcidos (como el tema interno);
  // en light se tiñen con la tinta del propio texto (los blancos sobre neutro
  // medio eran ilegibles — mismo motivo que la re-paleta light de 2026-11).
  const F = FUNCTIONAL[mode];
  if (mode === "dark") {
    tokens.veil = "rgb(255 255 255 / 0.05)";
    tokens["veil-faint"] = "rgb(255 255 255 / 0.02)";
    tokens["veil-strong"] = "rgb(255 255 255 / 0.10)";
    tokens["veil-badge"] = "rgb(255 255 255 / 0.30)";
    tokens["border-soft"] = "rgb(255 255 255 / 0.10)";
    tokens["veil-box"] = "rgb(0 0 0 / 0.20)";
    tokens["veil-disabled"] = "rgb(0 0 0 / 0.30)";
    tokens["surface-code"] = "rgb(0 0 0 / 0.40)";
  } else {
    const t = hexToRgb(tokens.text);
    const soft = (a) => `rgb(${t.r} ${t.g} ${t.b} / ${a})`;
    tokens.veil = soft(0.05);
    tokens["veil-faint"] = soft(0.03);
    tokens["veil-strong"] = soft(0.09);
    tokens["veil-badge"] = soft(0.12);
    tokens["border-soft"] = soft(0.14);
    tokens["veil-box"] = soft(0.06);
    tokens["veil-disabled"] = soft(0.10);
    tokens["surface-code"] = hslToHex(neutralHue, neutralSat + 0.04, S.card - 0.05);
  }

  // Funcionales: la paleta medida por modo sigue siendo el default; ok/warn/
  // crit y chart-1..5 pueden sobrescribirse (Etapa 2b). load-ok/warn/crit
  // espejan el semáforo elegido (una sola semántica en toda la app); sin
  // override mantienen su paleta built-in. chart-axis/tick/grid/tip y
  // load-none son neutrales estructurales y no se editan.
  tokens.ok = ov.ok || F.ok;
  tokens.warn = ov.warn || F.warn;
  tokens.crit = ov.crit || F.crit;
  tokens.cyan = F.cyan; tokens.sky = F.sky; tokens.violet = F.violet; tokens.orange = F.orange;
  for (const n of [1, 2, 3, 4, 5]) {
    tokens[`chart-${n}`] = ov[`chart-${n}`] || F[`chart${n}`];
  }
  tokens["chart-axis"] = F.chartAxis; tokens["chart-tick"] = F.chartTick;
  tokens["chart-grid"] = F.chartGrid;
  tokens["chart-tip-bg"] = F.chartTipBg; tokens["chart-tip-bd"] = F.chartTipBd;
  tokens["load-ok"] = ov.ok || F.loadOk; tokens["load-warn"] = ov.warn || F.loadWarn;
  tokens["load-crit"] = ov.crit || F.loadCrit; tokens["load-none"] = F.loadNone;

  return { mode, tokens };
}

// ---------------------------------------------------------------------------
// Evaluación de contraste (los badges de la pantalla)
// ---------------------------------------------------------------------------

// core: bloquean el guardado si bajan del umbral (por construcción del
// generador nunca deberían; es la red de seguridad). secondary: aviso.
// always: se muestran siempre en el panel. Etapa 2b: estado y gráficas son
// informativos (colores semánticos, no texto) y el panel solo los muestra si
// falla el umbral o el usuario tocó ese color — con la paleta built-in el
// panel se ve igual que en Etapa 2a.
const CONTRAST_PAIRS = [
  { id: "text-bg", fg: "text", bg: "bg", required: 4.5, core: true, always: true, labelKey: "pairs.textBg" },
  { id: "text-card", fg: "text", bg: "card", required: 4.5, core: true, always: true, labelKey: "pairs.textCard" },
  { id: "text-card-hi", fg: "text", bg: "card-hi", required: 4.5, core: true, always: true, labelKey: "pairs.textCardHi" },
  { id: "muted-card", fg: "muted", bg: "card", required: 4.5, core: false, always: true, labelKey: "pairs.mutedCard" },
  { id: "accent-card", fg: "accent", bg: "card", required: 3.0, core: false, always: true, labelKey: "pairs.accentCard" },
  { id: "accent-card-hi", fg: "accent", bg: "card-hi", required: 3.0, core: false, always: true, labelKey: "pairs.accentCardHi" },
  { id: "ok-card", fg: "ok", bg: "card", required: 3.0, core: false, always: false, labelKey: "pairs.okCard" },
  { id: "warn-card", fg: "warn", bg: "card", required: 3.0, core: false, always: false, labelKey: "pairs.warnCard" },
  { id: "crit-card", fg: "crit", bg: "card", required: 3.0, core: false, always: false, labelKey: "pairs.critCard" },
  { id: "chart1-card", fg: "chart-1", bg: "card", required: 1.5, core: false, always: false, labelKey: "pairs.chart1Card" },
  { id: "chart2-card", fg: "chart-2", bg: "card", required: 1.5, core: false, always: false, labelKey: "pairs.chart2Card" },
  { id: "chart3-card", fg: "chart-3", bg: "card", required: 1.5, core: false, always: false, labelKey: "pairs.chart3Card" },
  { id: "chart4-card", fg: "chart-4", bg: "card", required: 1.5, core: false, always: false, labelKey: "pairs.chart4Card" },
  { id: "chart5-card", fg: "chart-5", bg: "card", required: 1.5, core: false, always: false, labelKey: "pairs.chart5Card" },
];

export function evaluateContrasts(palette) {
  const t = palette.tokens;
  return CONTRAST_PAIRS.map((p) => {
    const ratio = contrastRatio(t[p.fg], t[p.bg]);
    return { ...p, ratio, ok: ratio >= p.required };
  });
}

/** Solo los pares core pueden bloquear el guardado. */
export function canSave(evaluations) {
  return evaluations.every((e) => !e.core || e.ok);
}

// ---------------------------------------------------------------------------
// Texturas (Etapa 2a)
// ---------------------------------------------------------------------------

/** Nombre seguro del archivo de textura dentro de la carpeta del tema. */
export function sanitizeTextureFileName(name, mime) {
  const extFromMime = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[mime];
  if (!extFromMime) return null;
  let base = String(name ?? "")
    .toLowerCase()
    .replace(/\.(png|jpe?g|webp)$/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "");
  if (!base) base = "texture";
  base = base.slice(0, 55);
  return `${base}.${extFromMime}`;
}

function textureRules(tex, ref) {
  const rules = [];
  const scale = TEXTURE_SCALES.includes(tex.scale) ? tex.scale : "tile";
  if (tex.app) {
    rules.push(".gx-app {");
    rules.push("  background-color: var(--color-glyvex-bg);");
    rules.push(`  background-image: url("${ref}");`);
    if (scale === "cover") {
      rules.push("  background-size: cover; background-repeat: no-repeat;");
      rules.push("  background-position: center;");
    } else {
      rules.push("  background-size: 512px 512px; background-repeat: repeat;");
    }
    rules.push("  background-attachment: fixed;");
    rules.push("}");
  }
  if (tex.cards) {
    if (rules.length) rules.push("");
    rules.push(".bg-glyvex-card {");
    rules.push(`  background-image: url("${ref}");`);
    if (scale === "cover") {
      rules.push("  background-size: cover; background-repeat: no-repeat;");
      rules.push("  background-position: center;");
    } else {
      rules.push("  background-size: 64px 64px; background-repeat: repeat;");
    }
    rules.push("}");
  }
  return rules;
}

// ---------------------------------------------------------------------------
// Export CSS (formato TH-2)
// ---------------------------------------------------------------------------

export function buildThemeCss(picks, name, opts = {}) {
  const { mode, tokens } = generatePalette(picks);
  const safeName = String(name ?? "").replace(/[*"/\\]/g, "").slice(0, 64);
  const lines = [
    `/* Tema "${safeName}" — generado por el Estudio de temas de Glyvex AI Suite`,
    `   modo ${mode} · base ${tokens.accent} · tinte ${picks.tint ?? 0} */`,
    ":root {",
    `  color-scheme: ${mode};`,
    ...GENERATED_TOKENS.map((token) => `  --color-glyvex-${token}: ${tokens[token]};`),
    "}",
    "",
  ];
  // preview:true usa la imagen en memoria (data URL o URL del bundler), que es
  // lo único que puede resolver el <style> del preview; el CSS guardado
    // referencia el archivo local escrito junto al theme.css (100% local).
  const tex = picks.texture;
  if (tex && tex.file && (tex.app || tex.cards)) {
    const ref = opts.preview ? tex.previewUrl : `./${tex.file}`;
    if (ref) {
      lines.push(`/* Textura: ${[tex.app ? "fondo" : null, tex.cards ? "cards" : null].filter(Boolean).join(" + ")} */`);
      lines.push(...textureRules(tex, ref));
      lines.push("");
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Recipe y export/import JSON (Etapa 2c)
// ---------------------------------------------------------------------------

/* El recipe es la "receta" del wizard: lo único que reproduce el tema desde el
 * estudio. Se guarda como theme.json junto al theme.css y viaja dentro del
 * export <name>.glyvextheme.json junto con los bytes de la textura subida
 * (las presets NO se embeben: la app las tiene built-in y las resuelve por
 * nombre de archivo). validateRecipe espeja lo que exige el backend
 * (backend/themes.py) — cambiar uno sin el otro rompe tests. */

export const STUDIO_RECIPE_VERSION = 1;
export const EXPORT_FORMAT = "glyvex-theme";
export const EXPORT_FORMAT_VERSION = 1;
export const MAX_RECIPE_BYTES = 64 * 1024;
export const MAX_EXPORT_ASSETS = 4;

// Archivos de las texturas built-in del estudio (espejo de TEXTURE_PRESETS en
// ThemeStudio.jsx y de RECIPE_TEXTURE_PRESETS en backend/themes.py).
export const TEXTURE_PRESET_FILES = new Set([
  "texture-carbon-bg.jpg",
  "texture-metal-plates.jpg",
  "texture-brushed.png",
  "texture-weave.png",
]);

const TEXTURE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function assetExt(name) {
  const dot = String(name ?? "").toLowerCase().lastIndexOf(".");
  return dot > 0 ? String(name).toLowerCase().slice(dot + 1) : "";
}

/** Recipe normalizado desde el estado del wizard; solo hex válidos. */
export function buildRecipe(picks) {
  const mode = MODES.includes(picks.mode) ? picks.mode : "dark";
  const accent = normalizeHex(picks.accent) || "#0d9488";
  const tint = Math.max(0, Math.min(100, Number(picks.tint) || 0));
  const overrides = {};
  for (const token of EDITABLE_TOKENS) {
    const v = normalizeHex((picks.overrides || {})[token]);
    if (v) overrides[token] = v;
  }
  let texture = null;
  const tex = picks.texture;
  if (tex && tex.file && (tex.app || tex.cards)) {
    texture = {
      file: tex.file,
      preset: tex.source === "preset",
      app: Boolean(tex.app),
      cards: Boolean(tex.cards),
      scale: TEXTURE_SCALES.includes(tex.scale) ? tex.scale : "tile",
    };
  }
  return { studioVersion: STUDIO_RECIPE_VERSION, mode, accent, tint, overrides, texture };
}

/** Validación compartida import/open y espejo de la puerta del backend.
 *  Devuelve { ok, recipe } o { ok: false, errors: [codes] } (sin traducir). */
export function validateRecipe(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["recipe"] };
  }
  if (value.studioVersion !== STUDIO_RECIPE_VERSION) errors.push("version");
  const mode = MODES.includes(value.mode) ? value.mode : null;
  if (!mode) errors.push("mode");
  const accent = normalizeHex(value.accent);
  if (!accent) errors.push("accent");
  const tint = Number(value.tint);
  const tintOk = Number.isFinite(tint) && tint >= 0 && tint <= 100;
  if (!tintOk) errors.push("tint");

  const overrides = {};
  const rawOv = value.overrides ?? {};
  if (typeof rawOv !== "object" || rawOv === null || Array.isArray(rawOv)) {
    errors.push("overrides");
  } else {
    for (const [token, raw] of Object.entries(rawOv)) {
      if (!EDITABLE_TOKENS.includes(token)) {
        errors.push("overrideKey");
        continue;
      }
      const hex = normalizeHex(raw);
      if (!hex) {
        errors.push("overrideValue");
        continue;
      }
      overrides[token] = hex;
    }
  }

  let texture = null;
  const rawTex = value.texture;
  if (rawTex !== null && rawTex !== undefined) {
    if (typeof rawTex !== "object" || Array.isArray(rawTex)) {
      errors.push("texture");
    } else {
      const file = typeof rawTex.file === "string" ? rawTex.file : "";
      const extOk = TEXTURE_EXTENSIONS.has(assetExt(file));
      if (!file || !TEXTURE_FILE_RE.test(file) || !extOk) {
        errors.push("textureFile");
      }
      const scale = TEXTURE_SCALES.includes(rawTex.scale) ? rawTex.scale : null;
      if (!scale) errors.push("sizing");
      if (typeof rawTex.preset !== "boolean") errors.push("texture");
      if (!rawTex.app && !rawTex.cards) errors.push("textureTargets");
      if (file && scale) {
        texture = {
          file,
          preset: Boolean(rawTex.preset),
          app: Boolean(rawTex.app),
          cards: Boolean(rawTex.cards),
          scale,
        };
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    recipe: { studioVersion: STUDIO_RECIPE_VERSION, mode, accent, tint: Math.round(tint), overrides, texture },
  };
}

/** String JSON listo para descargar como <name>.glyvextheme.json. */
export function buildStudioExport(name, recipe, assets = []) {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      name,
      recipe,
      assets,
    },
    null,
    2,
  );
}

/** Parse + validación de un export importado (door de confianza: la guardó
 *  un usuario, no nuestro POST). Los assets se validan en tamaño/nombre; los
 *  magic bytes los verifica el backend al volver a guardar, como en 2a. */
export function parseStudioExport(text) {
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
  if (data.format !== EXPORT_FORMAT || data.formatVersion !== EXPORT_FORMAT_VERSION) {
    errors.push("format");
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name || name.length > 64 || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) errors.push("name");

  const recipeRes = validateRecipe(data.recipe);
  if (!recipeRes.ok) errors.push(...recipeRes.errors);

  const rawAssets = data.assets ?? [];
  const assets = [];
  if (!Array.isArray(rawAssets) || rawAssets.length > MAX_EXPORT_ASSETS) {
    errors.push("assetCount");
  } else {
    for (const asset of rawAssets) {
      const fname = typeof asset?.name === "string" ? asset.name.trim() : "";
      const b64 = typeof asset?.data === "string" ? asset.data.replace(/\s+/g, "") : "";
      if (!fname || !TEXTURE_FILE_RE.test(fname) || !TEXTURE_EXTENSIONS.has(assetExt(fname))) {
        errors.push("assetName");
        continue;
      }
      let bytes = null;
      try {
        bytes = atob(b64);
      } catch {
        errors.push("assetData");
        continue;
      }
      if (bytes.length === 0 || bytes.length > MAX_TEXTURE_BYTES) {
        errors.push("assetTooBig");
        continue;
      }
      assets.push({ name: fname, data: b64 });
    }
  }
  if (recipeRes.ok && recipeRes.recipe.texture && !recipeRes.recipe.texture.preset) {
    const wanted = recipeRes.recipe.texture.file;
    if (!assets.some((a) => a.name === wanted)) errors.push("missingAsset");
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, name, recipe: recipeRes.recipe, assets };
}
