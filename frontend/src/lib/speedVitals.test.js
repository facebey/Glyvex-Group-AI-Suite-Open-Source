// frontend/src/lib/speedVitals.test.js
// LM-1: cascada decode/prefill del chip de velocidad y el armado del tooltip
// con los agregados del run. t() fake: registra clave + params tal cual.
import { describe, expect, it } from "vitest";

import { speedDisplay } from "./speedVitals";

// t() espejo de i18next para pruebas: devuelve clave|params serializados.
const fakeT = () => {
  const calls = [];
  const t = (key, opts) => {
    calls.push({ key, opts });
    return opts ? `${key}|${JSON.stringify(opts)}` : key;
  };
  return { t, calls };
};

const iso = (offsetSec = 0) => new Date(Date.now() + offsetSec * 1000).toISOString();

describe("speedDisplay — decode", () => {
  it("con generación en curso muestra la tasa actual como live", () => {
    const { t } = fakeT();
    const snaps = [{ tg_tps: 82.4, pp_tps: 1900.5 }];
    const out = speedDisplay(snaps, t);
    expect(out.decode).toEqual({ value: 82.4, live: true });
    expect(out.title).toBe("vitals.tgCurrent");
  });

  it("ocioso: cae al último valor informado por el backend (tg_tps_last)", () => {
    const { t } = fakeT();
    const snaps = [{ tg_tps: null, tg_tps_last: 70.1, tg_tps_last_at: iso(-120) }];
    const out = speedDisplay(snaps, t);
    expect(out.decode).toEqual({ value: 70.1, live: false });
    expect(out.title.startsWith("vitals.tgStale")).toBe(true);
    expect(out.title).toContain("vitals.agoMin");
  });

  it("sin _last del backend usa el último valor del buffer, sin inventar", () => {
    const { t } = fakeT();
    const snaps = [{ tg_tps: 55.0 }, { tg_tps: null }];
    const out = speedDisplay(snaps, t);
    expect(out.decode.value).toBe(55.0);
    expect(out.decode.live).toBe(false);
  });

  it("sin ningún dato: null y tooltip tgNoneYet (ni 0 ni invento)", () => {
    const { t } = fakeT();
    const out = speedDisplay([], t);
    expect(out.decode).toEqual({ value: null, live: false });
    expect(out.title).toBe("vitals.tgNoneYet");
  });
});

describe("speedDisplay — prefill", () => {
  it("mismo patrón: tasa actual live, si no pp_tps_last, si null sin dato", () => {
    const { t } = fakeT();
    const live = speedDisplay([{ pp_tps: 1948.6 }], t);
    expect(live.prefill).toEqual({ value: 1948.6, live: true });

    const stale = speedDisplay([{ pp_tps: null, pp_tps_last: 1200.0 }], t);
    expect(stale.prefill).toEqual({ value: 1200.0, live: false });

    const buffer = speedDisplay([{ pp_tps: 900.0 }, { pp_tps: null }], t);
    expect(buffer.prefill.value).toBe(900.0);

    const none = speedDisplay([{ tg_tps: 10.0 }], t);
    expect(none.prefill).toEqual({ value: null, live: false });
  });

  it("decode con datos y prefill sin datos: el chip queda con prefill null (renderiza «—»)", () => {
    const { t } = fakeT();
    const out = speedDisplay([{ tg_tps: 40.0 }], t);
    expect(out.decode.value).toBe(40.0);
    expect(out.prefill.value).toBe(null);
  });
});

describe("speedDisplay — tooltip con agregados del run", () => {
  it("agrega una línea por tasa solo con run_count >= 1 y valores presentes", () => {
    const { t } = fakeT();
    const snaps = [
      {
        tg_tps: 100.0,
        pp_tps: 2000.0,
        tg_tps_run_count: 8,
        tg_tps_run_avg: 107.75,
        tg_tps_run_min: 72.8,
        tg_tps_run_max: 148.3,
        pp_tps_run_count: 8,
        pp_tps_run_avg: 1948.55,
        pp_tps_run_min: 58.0,
        pp_tps_run_max: 2559.4,
      },
    ];
    const out = speedDisplay(snaps, t);
    expect(out.title).toContain("vitals.runSummary");
    const decodeLine = out.title.match(/vitals\.runSummary\|({[^}]*"label":"vitals\.decodeLabel[^}]*)}/);
    expect(decodeLine).not.toBeNull();
    const params = JSON.parse(decodeLine[1] + "}");
    expect(params.avg).toBe("107.8");
    expect(params.min).toBe("72.8");
    expect(params.max).toBe("148.3");
    expect(params.n).toBe(8);
    // Dos líneas: decode y prefill.
    const occurrences = out.title.match(/vitals\.runSummary/g) || [];
    expect(occurrences.length).toBe(2);
  });

  it("sin campos de run (o count 0) el título no lleva líneas de run", () => {
    const { t } = fakeT();
    const out = speedDisplay([{ tg_tps: 10.0, tg_tps_run_count: 0 }], t);
    expect(out.title).toBe("vitals.tgCurrent");
  });

  it("los valores del run se formatean a un decimal", () => {
    const { t, calls } = fakeT();
    speedDisplay(
      [
        {
          tg_tps: 10.0,
          tg_tps_run_count: 2,
          tg_tps_run_avg: 12.345,
          tg_tps_run_min: 1,
          tg_tps_run_max: 23.6789,
        },
      ],
      t,
    );
    const line = calls.find((c) => c.key === "vitals.runSummary");
    expect(line.opts.avg).toBe("12.3");
    expect(line.opts.max).toBe("23.7");
    // El label se pide vía t() con su propia clave (paridad i18n).
    expect(line.opts.label).toBe("vitals.decodeLabel");
  });
});
