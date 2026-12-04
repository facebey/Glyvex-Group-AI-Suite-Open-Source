// frontend/src/lib/detectEngines.js
// G3 0.18.0 auto-detección (Files/Docs/design/g3-connected-engines.md §2):
// interpretación de GET /api/launcher/detected-engines para el Launcher. Es
// pasiva por diseño: detectar NUNCA registra nada — el click «Conectar» solo
// prellena la tarjeta External y dispara el flujo YA existente de /v1/models.
// Card de adopción vs. aviso suave depende del permiso de red del módulo
// (misma semántica que networkModules.js; con permiso OFF el opt-in nunca se
// enciende solo). Sin listener respondiendo: cero UI.

/** engine id -> etiqueta humana (coherente con ENGINE_PRESETS de Launcher.jsx). */
export const DETECTABLE_ENGINES = {
  ollama: "Ollama",
  lm_studio: "LM Studio",
};

/** "http://127.0.0.1:11434" -> { host, port } para prellenar la tarjeta External. */
export function splitBaseUrl(url) {
  const m = /^https?:\/\/([^:/]+):(\d+)/.exec(url || "");
  return m ? { host: m[1], port: Number(m[2]) } : null;
}

/**
 * Convierte la respuesta cruda del endpoint en lo que el Launcher debe renderizar.
 * kind "connect"  → hay permiso del módulo: card con acción de adopción.
 * kind "notice"   → hay servidor pero el permiso está OFF: solo aviso suave.
 * Los no-responding y los engines desconocidos nunca generan card.
 */
export function resolveDetectionCards(detected, allowed) {
  if (!Array.isArray(detected)) return [];
  const cards = [];
  for (const e of detected) {
    if (!e || !e.responding) continue;
    const label = DETECTABLE_ENGINES[e.engine];
    const target = splitBaseUrl(e.base_url);
    if (!label || !target) continue;
    cards.push({
      kind: allowed ? "connect" : "notice",
      engine: e.engine,
      label,
      host: target.host,
      port: target.port,
      modelCount: Number(e.model_count) || 0,
    });
  }
  return cards;
}

/** Lectura única del endpoint. Cualquier fallo = sin detección (cero UI). */
export async function fetchDetectedEngines() {
  try {
    const res = await fetch("/api/launcher/detected-engines");
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
