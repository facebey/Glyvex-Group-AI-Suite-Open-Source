// G5 v1: la alineación del par es lógica pura sin red → toda la cubierta va acá.
import { describe, expect, it } from "vitest";
import { alignPairResults, pairStats, resultKey } from "./pairAlign.js";

const res = (setId, promptId, extra = {}) => ({
  set_id: setId,
  prompt_id: promptId,
  prompt_title: `${setId}/${promptId}`,
  response: `resp-${setId}-${promptId}`,
  metrics: { tps: 10, ttft_ms: 100, tokens_generated: 5 },
  ...extra,
});

describe("alignPairResults (G5)", () => {
  it("empareja por (set_id, prompt_id) y conserva el orden de A", () => {
    const a = [res("s1", "p2"), res("s1", "p1"), res("s2", "p1")];
    const b = [res("s2", "p1"), res("s1", "p1"), res("s1", "p2")];
    const rows = alignPairResults(a, b);
    expect(rows.map((r) => r.key)).toEqual(["s1::p2", "s1::p1", "s2::p1"]);
    // Cada fila quedó emparejada por key, no por posición del array.
    for (const row of rows) expect(resultKey(row.a)).toBe(resultKey(row.b));
  });

  it("los prompts que solo existen en B se agregan al final, nunca se ocultan", () => {
    const rows = alignPairResults([res("s1", "p1")], [res("s1", "p1"), res("s1", "pX")]);
    expect(rows.map((r) => r.key)).toEqual(["s1::p1", "s1::pX"]);
    expect(rows[1].a).toBeNull();
    expect(rows[1].b).not.toBeNull();
  });

  it("con repetitions>1 empareja por posición dentro del grupo", () => {
    const a = [res("s1", "p1", { metrics: { tps: 1 } }), res("s1", "p1", { metrics: { tps: 2 } })];
    const b = [res("s1", "p1", { metrics: { tps: 3 } }), res("s1", "p1", { metrics: { tps: 4 } })];
    const rows = alignPairResults(a, b);
    expect(rows.map((r) => r.key)).toEqual(["s1::p1#0", "s1::p1#1"]);
    expect(rows[0].a.metrics.tps).toBe(1);
    expect(rows[0].b.metrics.tps).toBe(3);
    expect(rows[1].a.metrics.tps).toBe(2);
    expect(rows[1].b.metrics.tps).toBe(4);
  });

  it("un lado con error conserva la fila con su error y el texto del otro", () => {
    const rows = alignPairResults(
      [res("s1", "p1")],
      [res("s1", "p1", { response: undefined, error: "timeout" })],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].a.response).toBeTruthy();
    expect(rows[0].b.error).toBe("timeout");
  });

  it("maneja lados vacíos sin romper (run A sin results o B fallido entero)", () => {
    expect(alignPairResults([], [])).toEqual([]);
    const onlyA = alignPairResults([res("s1", "p1")], []);
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0].b).toBeNull();
  });

  it("tolera arguments undefined (runs sin results cargados)", () => {
    expect(alignPairResults(undefined, undefined)).toEqual([]);
    expect(alignPairResults(undefined, [res("s1", "p1")])).toHaveLength(1);
  });

  it("usa prompt_id como título fallback cuando prompt_title falta", () => {
    const rows = alignPairResults([{ set_id: "s1", prompt_id: "p1" }], []);
    expect(rows[0].title).toBe("p1");
  });
});

describe("pairStats (G5)", () => {
  it("cuenta alineados, solo-A, solo-B y errores por lado", () => {
    const rows = alignPairResults(
      [res("s1", "p1"), res("s1", "p2"), res("s1", "p3", { error: "boom" })],
      [res("s1", "p1"), res("s1", "p2", { error: "timeout" }), res("s1", "p4")],
    );
    expect(pairStats(rows)).toEqual({ aligned: 2, onlyA: 1, onlyB: 1, errorsA: 1, errorsB: 1 });
  });

  it("filas vacías dan cero", () => {
    expect(pairStats([])).toEqual({ aligned: 0, onlyA: 0, onlyB: 0, errorsA: 0, errorsB: 0 });
  });
});
