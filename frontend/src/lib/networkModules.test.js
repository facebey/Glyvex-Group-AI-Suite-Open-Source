// frontend/src/lib/networkModules.test.js
// G3 rodaja (b): espejo frontend de netguard.module_allowed y el filtrado de
// endpoints adoptados para la UI de Chat/Benchmark.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadOnce,
  networkPermissions,
  resetNetworkModulesCache,
  visibleEndpoints,
} from "./networkModules";

describe("networkPermissions", () => {
  it("con el maestro OFF, ningún módulo permite externos aunque sus sub-toggles estén ON", () => {
    const cfg = {
      network: {
        allow_external_endpoints: false,
        allow_external_chat: true,
        allow_external_benchmark: true,
        allow_external_launcher: true,
      },
    };
    expect(networkPermissions(cfg)).toEqual({ chat: false, benchmark: false, launcher: false });
  });

  it("maestro ON habilita solo los módulos con su sub-toggle ON", () => {
    const cfg = {
      network: {
        allow_external_endpoints: true,
        allow_external_chat: true,
        allow_external_benchmark: false,
        allow_external_launcher: true,
      },
    };
    expect(networkPermissions(cfg)).toEqual({ chat: true, benchmark: false, launcher: true });
  });

  it("config sin sección network o incompleta queda toda OFF (default seguro)", () => {
    expect(networkPermissions({})).toEqual({ chat: false, benchmark: false, launcher: false });
    expect(networkPermissions(undefined)).toEqual({ chat: false, benchmark: false, launcher: false });
    expect(networkPermissions({ network: { allow_external_chat: true } })).toEqual({
      chat: false,
      benchmark: false,
      launcher: false,
    });
  });

  it("config completa ON habilita los tres módulos", () => {
    const cfg = {
      network: {
        allow_external_endpoints: true,
        allow_external_chat: true,
        allow_external_benchmark: true,
        allow_external_launcher: true,
      },
    };
    expect(networkPermissions(cfg)).toEqual({ chat: true, benchmark: true, launcher: true });
  });
});

describe("visibleEndpoints", () => {
  const endpoints = [
    { url: "http://127.0.0.1:8080", name: "Local llama-server", backend: "llama_server" },
    { url: "http://127.0.0.1:11434", name: "Ollama (ollama)", backend: "ollama" },
    { url: "http://192.168.50.55:8080", name: "strata (external)", backend: "external", public: false },
    { url: "https://mi-server.example/v1", name: "vps (external)", backend: "external", public: true },
  ];

  it("con el módulo no permitido oculta solo los servidores adoptados (external)", () => {
    const urls = visibleEndpoints(endpoints, false).map((e) => e.url);
    expect(urls).toEqual(["http://127.0.0.1:8080", "http://127.0.0.1:11434"]);
  });

  it("con el módulo permitido la lista pasa completa (los engines gestionados nunca se filtran)", () => {
    expect(visibleEndpoints(endpoints, true)).toHaveLength(4);
  });

  it("tolera listas vacías o no arrays sin explotar", () => {
    expect(visibleEndpoints([], false)).toEqual([]);
    expect(visibleEndpoints(undefined, true)).toEqual([]);
    expect(visibleEndpoints(null, false)).toEqual([]);
  });
});

// Regression (QA Testing 2026-12-03): loadOnce() alimenta setPerms en
// useNetworkModules. Si resolvía undefined (publish() sin return), las páginas
// Chat/Launcher/Benchmark explotaban con "Cannot read properties of undefined
// (reading 'launcher')" al primer render tras un F5, y el errorElement lo
// disfrazaba de "Updating the application…".
describe("loadOnce (la resolución que consume useNetworkModules)", () => {
  beforeEach(() => resetNetworkModulesCache());
  afterEach(() => vi.unstubAllGlobals());

  it("resuelve con el objeto de permisos, nunca undefined", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          network: { allow_external_endpoints: true, allow_external_chat: true },
        }),
      })),
    );
    await expect(loadOnce()).resolves.toEqual({
      chat: true,
      benchmark: false,
      launcher: false,
    });
  });

  it("con /api/config caído resuelve todo OFF (default seguro), nunca undefined", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await expect(loadOnce()).resolves.toEqual({
      chat: false,
      benchmark: false,
      launcher: false,
    });
  });

  it("responde una sola vez: la segunda llamada sirve del cache sin re-fetch", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ network: { allow_external_endpoints: true } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const first = await loadOnce();
    const second = await loadOnce();
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
