import { describe, expect, it } from "vitest";

import {
  ALL_DISPLAY_KEYS,
  DISPLAY_CATALOG,
  PRESETS,
  PRESET_LABELS,
  detectPreset,
} from "./metricsDisplay.js";
import es from "../locales/es.json";
import en from "../locales/en.json";

// Contrato con el backend: PRESETS.default tiene que coincidir con
// DEFAULT_HIDDEN_METRICS de backend/config.py. La lista esperada vive acá como
// fixture (igual que tests/test_config.py la fija del lado del backend); si
// alguien cambia una y no la otra, este test es el que avisa.
const BACKEND_DEFAULT_HIDDEN = ["monitor.gpu.power_clocks", "monitor.cpu.freq"];

// Lo que la plantilla "minimal" deja visible (MINIMAL_VISIBLE en
// metricsDisplay.js). Fixture a propósito: documenta la intención de la
// plantilla, no una derivación mecánica de la implementación.
const MINIMAL_VISIBLE = [
  "monitor.alerts", "monitor.gpu.vram", "monitor.gpu.temp", "monitor.llm.live",
  "chat.tps", "chat.context", "launcher.tg", "launcher.ctx",
];

function flatten(obj, prefix = "") {
  const out = new Map();
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object") {
      for (const [k, v] of flatten(value, path)) out.set(k, v);
    } else {
      out.set(path, value);
    }
  }
  return out;
}

const localeFlats = { es: flatten(es), en: flatten(en) };

describe("contrato PRESETS.default ↔ backend/config.py", () => {
  it("PRESETS.default es exactamente DEFAULT_HIDDEN_METRICS del backend", () => {
    expect(PRESETS.default).toEqual(BACKEND_DEFAULT_HIDDEN);
  });
});

describe("DISPLAY_CATALOG consistente", () => {
  it("todas las claves del catálogo son strings no vacíos y sin duplicados", () => {
    const keys = DISPLAY_CATALOG.flatMap((g) => g.items.map((i) => i.key));
    expect(keys.every((k) => typeof k === "string" && k.trim() !== "")).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ALL_DISPLAY_KEYS).toEqual(keys);
  });

  it("cada grupo tiene page y items no vacíos", () => {
    for (const group of DISPLAY_CATALOG) {
      expect(typeof group.page).toBe("string");
      expect(group.items.length).toBeGreaterThan(0);
    }
  });

  it("labelKey/hintKey de cada ítem existen en es.json y en.json", () => {
    const missing = [];
    for (const [lang, flat] of Object.entries(localeFlats)) {
      for (const group of DISPLAY_CATALOG) {
        for (const item of group.items) {
          if (!flat.has(item.labelKey)) missing.push(`${lang}:${item.labelKey}`);
          if (item.hintKey && !flat.has(item.hintKey)) missing.push(`${lang}:${item.hintKey}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("PRESET_LABELS cubre las cuatro plantillas y sus claves existen en ambos idiomas", () => {
    expect(Object.keys(PRESET_LABELS).sort()).toEqual(["custom", "default", "full", "minimal"]);
    const missing = [];
    for (const [lang, flat] of Object.entries(localeFlats)) {
      for (const labelKey of Object.values(PRESET_LABELS)) {
        if (!flat.has(labelKey)) missing.push(`${lang}:${labelKey}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("PRESETS interna", () => {
  it("default y minimal solo usan claves del catálogo actual", () => {
    const catalog = new Set(ALL_DISPLAY_KEYS);
    const outside = [...PRESETS.default, ...PRESETS.minimal].filter((k) => !catalog.has(k));
    expect(outside).toEqual([]);
  });

  it("full no oculta nada y default oculta exactamente las dos métricas densas", () => {
    expect(PRESETS.full).toEqual([]);
    expect(PRESETS.default).toEqual(BACKEND_DEFAULT_HIDDEN);
  });

  it("minimal deja visibles exactamente las métricas de MINIMAL_VISIBLE (partición)", () => {
    const minimalHidden = new Set(PRESETS.minimal);
    const overlap = MINIMAL_VISIBLE.filter((k) => minimalHidden.has(k));
    expect(overlap).toEqual([]); // ninguna visible queda también oculta
    const allAccounted = ALL_DISPLAY_KEYS.filter(
      (k) => !minimalHidden.has(k) && !MINIMAL_VISIBLE.includes(k)
    );
    expect(allAccounted).toEqual([]); // toda clave del catálogo cae en un lado de la partición
  });
});

describe("detectPreset (rutas de decisión)", () => {
  it("lista exacta de cada plantilla → esa plantilla", () => {
    expect(detectPreset(PRESETS.default)).toBe("default");
    expect(detectPreset(PRESETS.minimal)).toBe("minimal");
    expect(detectPreset(PRESETS.full)).toBe("full"); // [] = nada oculto
  });

  it("ocultos vacío o nulo → full (nada oculto)", () => {
    expect(detectPreset([])).toBe("full");
    expect(detectPreset(null)).toBe("full");
    expect(detectPreset(undefined)).toBe("full");
  });

  it("el orden de la lista no importa (se compara como conjunto)", () => {
    expect(detectPreset([...PRESETS.default].reverse())).toBe("default");
    expect(detectPreset([...PRESETS.minimal].reverse())).toBe("minimal");
  });

  it("una clave vieja ya fuera del catálogo no rompe la detección", () => {
    expect(detectPreset([...PRESETS.default, "monitor.gpu.fantasma"])).toBe("default");
    expect(detectPreset(["metric.que.ya.no.existe"])).toBe("full"); // filtrada → queda vacío
  });

  it("subconjuntos o mezclas de claves reales no son ninguna plantilla → custom", () => {
    expect(detectPreset(["monitor.gpu.power_clocks"])).toBe("custom"); // falta cpu.freq
    expect(detectPreset([...PRESETS.default, "monitor.ram"])).toBe("custom"); // una extra real
    expect(detectPreset([...PRESETS.default, "monitor.ram", "metric.fantasma"])).toBe("custom"); // extra real + vieja filtrada
  });

  it("duplicados colapsan al conjunto → sigue siendo la plantilla", () => {
    expect(detectPreset([...PRESETS.default, "monitor.cpu.freq"])).toBe("default");
  });
});
