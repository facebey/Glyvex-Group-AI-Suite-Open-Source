// frontend/src/lib/detectEngines.test.js
// G3 0.18.0 auto-detección: interpretación de /api/launcher/detected-engines.
// Se prueba la lógica pura (card vs. aviso vs. nada); el fetch real se prueba
// con fetch mockeado para verificar el contrato del endpoint.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DETECTABLE_ENGINES,
  fetchDetectedEngines,
  resolveDetectionCards,
  splitBaseUrl,
} from "./detectEngines";

const DETECTED = [
  { engine: "ollama", base_url: "http://127.0.0.1:11434", responding: true, model_count: 12 },
  { engine: "lm_studio", base_url: "http://127.0.0.1:1234", responding: false, model_count: 0 },
];

describe("splitBaseUrl", () => {
  it("extrae host y puerto de las URLs de los presets", () => {
    expect(splitBaseUrl("http://127.0.0.1:11434")).toEqual({ host: "127.0.0.1", port: 11434 });
  });

  it("URLs sin puerto o malformadas devuelven null (sin card)", () => {
    expect(splitBaseUrl("http://127.0.0.1")).toBeNull();
    expect(splitBaseUrl("no-scheme://x")).toBeNull();
    expect(splitBaseUrl("")).toBeNull();
    expect(splitBaseUrl(undefined)).toBeNull();
  });
});

describe("resolveDetectionCards", () => {
  it("con permiso del módulo: card de adopción (kind connect) con host/puerto prellenables", () => {
    const cards = resolveDetectionCards(DETECTED, true);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      kind: "connect",
      engine: "ollama",
      label: DETECTABLE_ENGINES.ollama,
      host: "127.0.0.1",
      port: 11434,
      modelCount: 12,
    });
  });

  it("sin permiso del módulo: solo aviso suave (kind notice), nunca opt-in automático", () => {
    const cards = resolveDetectionCards(DETECTED, false);
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe("notice");
  });

  it("los no-responding y los engines desconocidos jamás generan card", () => {
    expect(resolveDetectionCards([{ engine: "ollama", base_url: "http://127.0.0.1:1", responding: false }], true)).toEqual([]);
    expect(
      resolveDetectionCards(
        [{ engine: "strata", base_url: "http://192.168.50.55:8320", responding: true }],
        true
      )
    ).toEqual([]);
  });

  it("entrada vacía o malformada = cero cards (la detección nunca rompe el Launcher)", () => {
    expect(resolveDetectionCards([], true)).toEqual([]);
    expect(resolveDetectionCards(null, true)).toEqual([]);
    expect(resolveDetectionCards(undefined, true)).toEqual([]);
    expect(resolveDetectionCards([null, { engine: "ollama" }], true)).toEqual([]);
  });

  it("un servidor tokenizado (responding sin listado) sigue recibiendo card: modelCount 0", () => {
    const cards = resolveDetectionCards(
      [{ engine: "ollama", base_url: "http://127.0.0.1:11434", responding: true, model_count: 0 }],
      true
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].modelCount).toBe(0);
  });
});

describe("fetchDetectedEngines", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lee el endpoint y pasa la lista cruda tal cual", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => DETECTED });
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchDetectedEngines();
    expect(fetchMock).toHaveBeenCalledWith("/api/launcher/detected-engines");
    expect(data).toBe(DETECTED);
  });

  it("cualquier fallo (HTTP, red o payload raro) = sin detección, cero UI", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: 500, json: async () => [] }));
    expect(await fetchDetectedEngines()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await fetchDetectedEngines()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => null }));
    expect(await fetchDetectedEngines()).toEqual([]);
  });
});
