// frontend/src/lib/networkModules.js
// G3 rodaja (b): espejo en el navegador de netguard.module_allowed — un módulo
// permite servidores externos solo con el maestro (network.allow_external_endpoints)
// ON y su sub-toggle ON. Las páginas usan useNetworkModules() para NO mostrar la
// UI externa (adopción en Launcher, endpoints adoptados en Chat/Benchmark)
// mientras el permiso del módulo esté deshabilitado. Lo local nunca se filtra:
// los engines gestionados por la Suite pasan siempre.
import { useEffect, useState } from "react";
import { CONFIG_SAVED_EVENT } from "./metricsDisplay.js";

/** Interpretación pura de la config guardada (misma semántica que el backend). */
export function networkPermissions(cfg) {
  const net = cfg?.network ?? {};
  const master = Boolean(net.allow_external_endpoints);
  return {
    chat: master && Boolean(net.allow_external_chat),
    benchmark: master && Boolean(net.allow_external_benchmark),
    launcher: master && Boolean(net.allow_external_launcher),
  };
}

/**
 * Lista de /api/chat/endpoints filtrada para la UI: con el módulo no permitido
 * se ocultan los servidores ADOPTADOS (backend "external"); los gestionados
 * (llama_server, ollama, lm_studio) y el default local quedan siempre visibles.
 */
export function visibleEndpoints(endpoints, allowed) {
  if (!Array.isArray(endpoints)) return [];
  return allowed ? endpoints : endpoints.filter((e) => e.backend !== "external");
}

const OFF = { chat: false, benchmark: false, launcher: false };

let cached = null;
let loading = null;
const listeners = new Set();

function publish(cfg) {
  cached = networkPermissions(cfg);
  listeners.forEach((fn) => fn(cached));
  // Devuelve los permisos: loadOnce() alimenta setPerms en useNetworkModules y
  // un resolve undefined (el default de una función sin return) borraba el estado
  // inicial OFF y las páginas explotaban en netPerms.launcher al primer render.
  return cached;
}

// Exportado para tests: es la promesa que alimenta setPerms en el hook.
export function loadOnce() {
  if (cached) return Promise.resolve(cached);
  if (!loading) {
    loading = fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => publish(cfg ?? {}))
      .catch(() => publish({}))
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

if (typeof window !== "undefined") {
  // Config.jsx lo dispara al guardar: las páginas abiertas ocultan o muestran
  // la UI externa al instante, sin recargar.
  window.addEventListener(CONFIG_SAVED_EVENT, (event) => publish(event.detail));
}

/** Para tests: olvida lo cargado. */
export function resetNetworkModulesCache() {
  cached = null;
  loading = null;
}

/**
 * Permisos de módulo para las páginas. Antes de leer la config real todo queda
 * OFF (mostrar por defecto) y la UI aparece solo si el usuario lo habilitó —
 * mismo patrón que useDisplay en metricsDisplay.js.
 */
export function useNetworkModules() {
  const [perms, setPerms] = useState(cached || OFF);
  useEffect(() => {
    listeners.add(setPerms);
    loadOnce().then(setPerms);
    return () => {
      listeners.delete(setPerms);
    };
  }, []);
  return perms;
}
