// frontend/src/lib/speedVitals.js
// Display del chip de velocidad de la tira de vitales (LM-1): decode (tg) y
// prefill (pp) conviven en el mismo chip con prefijos explícitos. La misma
// cascada que venía haciendo tgDisplay: la tasa actual si hay generación; si
// no, la última medida por el backend (tg_tps_last / pp_tps_last); si no, la
// última del buffer. Sin dato devuelve null: nunca se inventa un número.
// El detalle min/max/promedio del run va en el tooltip (title).

function fmt(v) {
  return Number(v).toFixed(1);
}

function pickSpeed(snaps, liveKey, lastKey) {
  const last = snaps[snaps.length - 1] || null;
  if (last?.[liveKey] != null) return { value: last[liveKey], live: true };
  const fromBackend = last?.[lastKey] ?? null;
  const fromBuffer = [...snaps].reverse().find((s) => s[liveKey] != null)?.[liveKey] ?? null;
  const value = fromBackend ?? fromBuffer;
  return { value, live: false };
}

// Antigüedad de la última medición, con el mismo parseo tolerante que hacía la
// tira: timestamps con nanosegundos extra no deben romper el Date.parse.
function agoSuffix(snaps, t) {
  const last = snaps[snaps.length - 1] || null;
  const at = last?.tg_tps_last_at ? Date.parse(String(last.tg_tps_last_at).replace(/(\.\d{3})\d+/, "$1")) : NaN;
  const seconds = Number.isNaN(at) ? null : Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds == null) return "";
  return seconds < 60
    ? t("vitals.agoS", { n: seconds })
    : seconds < 3600
      ? t("vitals.agoMin", { n: Math.round(seconds / 60) })
      : t("vitals.agoH", { n: Math.round(seconds / 3600) });
}

// Una línea del tooltip por tasa, solo con agregados del run presentes.
function runLine(t, labelKey, snap, prefix) {
  if (!snap) return "";
  const count = snap[`${prefix}_count`];
  const avg = snap[`${prefix}_avg`];
  const min = snap[`${prefix}_min`];
  const max = snap[`${prefix}_max`];
  if (!(count >= 1) || avg == null || min == null || max == null) return "";
  return t("vitals.runSummary", {
    label: t(labelKey),
    avg: fmt(avg),
    min: fmt(min),
    max: fmt(max),
    n: count,
  });
}

export function speedDisplay(snaps, t) {
  const last = snaps[snaps.length - 1] || null;
  const decode = pickSpeed(snaps, "tg_tps", "tg_tps_last");
  const prefill = pickSpeed(snaps, "pp_tps", "pp_tps_last");

  let title;
  if (decode.live) title = t("vitals.tgCurrent");
  else if (decode.value == null) title = t("vitals.tgNoneYet");
  else title = t("vitals.tgStale", { ago: agoSuffix(snaps, t) });

  title += runLine(t, "vitals.decodeLabel", last, "tg_tps_run");
  title += runLine(t, "vitals.prefillLabel", last, "pp_tps_run");

  return { decode, prefill, title };
}
