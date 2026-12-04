// G3 rodaja 1: un endpoint registrado por el Launcher (external o lanzado con
// --api-key) trae su api_key en /api/chat/endpoints. Benchmark no tiene campo
// de key visible para endpoints de la lista: sin prellenar, la corrida sale
// 401 en todos los prompts. Misma regla que Chat.handleEndpointChange.
export function knownEndpointApiKey(endpoints, url) {
  if (!Array.isArray(endpoints) || !url) return "";
  const known = endpoints.find((e) => e && e.url === url);
  return known?.api_key || "";
}
