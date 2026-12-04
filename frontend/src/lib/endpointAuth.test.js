import { describe, expect, it } from "vitest";

import { knownEndpointApiKey } from "./endpointAuth";

describe("knownEndpointApiKey", () => {
  const endpoints = [
    { url: "http://127.0.0.1:8080", backend: "llama_server", status: "ok" },
    { url: "http://192.168.50.55:8080", backend: "external", status: "ok", api_key: "sekret" },
    { url: "http://127.0.0.1:1234", backend: "lm_studio", status: "ok", api_key: "" },
  ];

  it("devuelve la key del endpoint conocido que la trae", () => {
    expect(knownEndpointApiKey(endpoints, "http://192.168.50.55:8080")).toBe("sekret");
  });

  it("devuelve vacio para endpoints sin key", () => {
    expect(knownEndpointApiKey(endpoints, "http://127.0.0.1:8080")).toBe("");
    expect(knownEndpointApiKey(endpoints, "http://127.0.0.1:1234")).toBe("");
  });

  it("devuelve vacio para URLs no listadas (endpoint manual)", () => {
    expect(knownEndpointApiKey(endpoints, "http://otro.host:9999")).toBe("");
  });

  it("tolera entradas vacias o mal formadas sin explotar", () => {
    expect(knownEndpointApiKey([], "http://x")).toBe("");
    expect(knownEndpointApiKey(undefined, "http://x")).toBe("");
    expect(knownEndpointApiKey(endpoints, "")).toBe("");
    expect(knownEndpointApiKey([null, undefined], "http://x")).toBe("");
  });
});
