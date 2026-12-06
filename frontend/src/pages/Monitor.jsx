import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Cpu, MemoryStick, Gauge, History, RefreshCw, Server } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip } from "recharts";
import { useTranslation } from "react-i18next";
import { useLlmStream } from "../hooks/useLlmStream.js";
import { useDisplay } from "../lib/metricsDisplay.js";
import { useToast } from "../components/ToastNotification.jsx";
import CollapsiblePanel from "../components/ui/CollapsiblePanel.jsx";
import SessionCostPanel from "../components/SessionCostPanel.jsx";
import ServerConsumptionPanel from "../components/ServerConsumptionPanel.jsx";

const GPU_KEYS = ["monitor.gpu.vram", "monitor.gpu.util", "monitor.gpu.temp", "monitor.gpu.power_clocks", "monitor.gpu.power_limit", "monitor.gpu.fan", "monitor.gpu.chart"];
const CPU_KEYS = ["monitor.cpu.total", "monitor.cpu.cores", "monitor.cpu.freq", "monitor.cpu.chart"];
const LLM_KEYS_DISPLAY = ["monitor.llm.live", "monitor.llm.live_charts", "monitor.llm.history"];

const SPARKLINE_POINTS = 60;

/**
 * Punto del buffer de sparklines: CPU/RAM una sola vez, y util/VRAM por GPU
 * (keys g{index}_util / g{index}_vram) para poder graficar cada tarjeta con
 * su propio mini-gráfico.
 */
function snapToSparkPoint(snap, tIndex) {
  const point = {
    t: tIndex,
    cpu: snap.cpu?.percent_total ?? null,
    ram: snap.ram?.percent ?? null,
  };
  for (const g of snap.gpu || []) {
    point[`g${g.index}_util`] = g.gpu_utilization ?? null;
    point[`g${g.index}_vram`] = g.vram_percent ?? null;
  }
  return point;
}

// -- Histórico (GET /api/metrics/query) --------------------------------------
//
// Series con avg/min/max por ventana; la resolución (5s/1min/1h) la elige el
// backend según el rango pedido (ver metrics_store.choose_tier). El rango
// elegido acá decide cuántos segundos de "start" pedir.
const RANGES = [
  { id: "1h", seconds: 3600 },
  { id: "24h", seconds: 24 * 3600 },
  { id: "7d", seconds: 7 * 86400 },
  { id: "30d", seconds: 30 * 86400 },
];

const TIER_LABELS = { raw: "monitor.history.tierRaw", "1m": "monitor.history.tier1m", "1h": "monitor.history.tier1h" };

function rangeLabel(t, rangeId) {
  return t(`monitor.history.range.${rangeId}`);
}

function tierLabel(t, tier) {
  const key = TIER_LABELS[tier];
  return key ? t(key) : tier;
}

// Series y colores de cada gráfico de histórico. Los colores repiten la
// paleta que ya usa Sparkline para GPU/VRAM/CPU/RAM, así el histórico se
// lee como una continuación de los gráficos en vivo, no algo aparte.
const TEMP_LEGEND = [
  { key: "gpu.0.temp_c", name: "GPU 0", color: "var(--color-glyvex-chart-1)" },
  { key: "gpu.1.temp_c", name: "GPU 1", color: "var(--color-glyvex-chart-4)" },
  { key: "cpu.temp_c", name: "CPU", color: "var(--color-glyvex-chart-3)" },
];
const LOAD_LEGEND = [
  { key: "gpu.0.util_pct", name: "GPU 0", color: "var(--color-glyvex-chart-1)" },
  { key: "gpu.1.util_pct", name: "GPU 1", color: "var(--color-glyvex-chart-4)" },
  { key: "gpu.0.vram_pct", name: "VRAM 0", color: "var(--color-glyvex-chart-2)" },
  { key: "gpu.1.vram_pct", name: "VRAM 1", color: "var(--color-glyvex-chart-5)" },
  { key: "cpu.total_pct", name: "CPU", color: "var(--color-glyvex-chart-3)" },
];
const RAM_LEGEND = [{ key: "ram.pct", name: "RAM", color: "var(--color-glyvex-chart-2)" }];

// -- LLM Server (series scope="llm" de metrics.db, por process_id) -----------
const LLM_KEYS = [
  "llm.tg_tps", "llm.throughput_tps", "llm.ctx_pct", "llm.ctx_peak",
  "llm.requests_processing", "llm.requests_deferred",
  "llm.cache_hit_pct_total", "llm.spec_accept_pct_total",
];
const LLM_SPEED_LEGEND = [
  { key: "llm.tg_tps", nameKey: "monitor.llm.legend.generation", color: "var(--color-glyvex-chart-4)" },
  { key: "llm.throughput_tps", name: "Throughput", color: "var(--color-glyvex-chart-5)" },
];
const LLM_CTX_PCT_LEGEND = [{ key: "llm.ctx_pct", nameKey: "monitor.llm.legend.contextUsed", color: "var(--color-glyvex-chart-2)" }];
const LLM_CTX_PEAK_LEGEND = [{ key: "llm.ctx_peak", nameKey: "monitor.llm.legend.contextPeak", color: "var(--color-glyvex-chart-2)" }];
const LLM_QUEUE_LEGEND = [
  { key: "llm.requests_processing", nameKey: "monitor.llm.legend.inProgress", color: "var(--color-glyvex-chart-1)" },
  { key: "llm.requests_deferred", nameKey: "monitor.llm.legend.waiting", color: "var(--color-glyvex-chart-3)" },
];
// Totales desde el arranque (no tasas de intervalo): la línea sube hasta
// estabilizarse, lo que muestra cuánto se aprovecha la caché / la especulación.
const LLM_CACHE_LEGEND = [
  { key: "llm.cache_hit_pct_total", nameKey: "monitor.llm.legend.cacheHit", color: "var(--color-glyvex-chart-2)" },
  { key: "llm.spec_accept_pct_total", nameKey: "monitor.llm.legend.mtpAccept", color: "var(--color-glyvex-chart-3)" },
];

function translateLegend(legend, t) {
  return legend.map((l) => (l.nameKey ? { ...l, name: t(l.nameKey) } : l));
}
// En vivo: WS /api/llm-metrics/{id}/stream (1 s mientras hay un cliente).
const LLM_LIVE_WINDOW_S = 300;
const LLM_LIVE_BUFFER = 330; // algo más que 5 min a 1 s

/**
 * Velocidad a mostrar: la actual si está generando; si no, la última que
 * midió el backend (tg_tps_last, sin importar cuánto hace). Devuelve también
 * el tooltip con la antigüedad.
 */
function tgDisplay(snaps, t) {
  const last = snaps[snaps.length - 1] || null;
  if (last?.tg_tps != null) return { value: last.tg_tps, live: true, title: t("vitals.tgCurrent") };
  const fromBackend = last?.tg_tps_last ?? null;
  const fromBuffer = [...snaps].reverse().find((s) => s.tg_tps != null)?.tg_tps ?? null;
  const value = fromBackend ?? fromBuffer;
  if (value == null) return { value: null, live: false, title: t("vitals.tgNoneYet") };
  const at = last?.tg_tps_last_at ? Date.parse(String(last.tg_tps_last_at).replace(/(\.\d{3})\d+/, "$1")) : NaN;
  const seconds = Number.isNaN(at) ? null : Math.max(0, Math.round((Date.now() - at) / 1000));
  const ago = seconds == null ? "" : seconds < 60 ? t("vitals.agoS", { n: seconds }) : seconds < 3600 ? t("vitals.agoMin", { n: Math.round(seconds / 60) }) : t("vitals.agoH", { n: Math.round(seconds / 3600) });
  return { value, live: false, title: t("vitals.tgStale", { ago }) };
}

function contextTitle(snap, t) {
  if (!snap || snap.ctx_used == null) {
    return t("vitals.ctxNoExpose");
  }
  if (snap.ctx_source === "kv_cache") return t("vitals.ctxKvCache");
  if (snap.slots_busy === 0) {
    return t("vitals.ctxLastConv");
  }
  return t("vitals.ctxCurrentSeq");
}

function formatDateShort(ts) {
  if (!ts) return "";
  return new Date(ts * 1000).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatAxisTime(ts, rangeSeconds) {
  const d = new Date(ts * 1000);
  if (rangeSeconds > 36 * 3600) return d.toLocaleDateString([], { day: "2-digit", month: "2-digit" });
  if (rangeSeconds <= 600) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatTooltipTime(ts) {
  return new Date(ts * 1000).toLocaleString([], {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

/**
 * Junta varias series de /api/metrics/query (mismo tier: se pidieron juntas)
 * en filas por timestamp, con avg/min/max de cada una bajo su propio prefijo,
 * así el tooltip puede mostrar el rango sin que las líneas se dupliquen.
 */
function mergeSeries(seriesMap, keys) {
  const rows = new Map();
  for (const key of keys) {
    for (const point of seriesMap[key] || []) {
      const row = rows.get(point.t) || { t: point.t };
      row[`${key}__avg`] = point.avg;
      row[`${key}__min`] = point.min;
      row[`${key}__max`] = point.max;
      rows.set(point.t, row);
    }
  }
  return Array.from(rows.values()).sort((a, b) => a.t - b.t);
}

// -- Datos en vivo del LLM --------------------------------------------------

function snapTimestamp(snap) {
  // El backend manda ISO con microsegundos; Date.parse no garantiza aceptar
  // más de 3 decimales, así que se recortan.
  const iso = String(snap?.timestamp || "").replace(/(\.\d{3})\d+/, "$1");
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

/** Mismas series y cálculos que flatten_llm_snapshot en llm_metrics.py. */
function snapValues(snap) {
  return {
    "llm.tg_tps": snap.tg_tps,
    "llm.throughput_tps": snap.throughput_tps,
    "llm.ctx_pct": snap.ctx_usage_ratio != null ? snap.ctx_usage_ratio * 100 : null,
    "llm.ctx_peak": snap.ctx_peak,
    "llm.requests_processing": snap.requests_processing,
    "llm.requests_deferred": snap.requests_deferred,
    "llm.cache_hit_pct_total": snap.cache_hit_pct_total,
    "llm.spec_accept_pct_total": snap.spec_accept_pct_total,
  };
}

/**
 * Snapshots del WS al mismo formato que /api/metrics/query, para dibujarlos
 * con HistoryChart. Un null no genera punto (hueco, no cero).
 */
function liveSnapsToSeries(snaps, sinceTs = null) {
  const series = {};
  for (const snap of snaps) {
    const t = snapTimestamp(snap);
    if (t == null || (sinceTs != null && t < sinceTs)) continue;
    for (const [key, value] of Object.entries(snapValues(snap))) {
      if (value == null) continue;
      (series[key] ||= []).push({ t, avg: value, min: value, max: value });
    }
  }
  return series;
}

/** Agrupa puntos en intervalos alineados al reloj, igual que metrics_store.query. */
function bucketize(points, bucketS) {
  const buckets = new Map();
  for (const p of points) {
    const t = Math.floor(p.t / bucketS) * bucketS;
    const acc = buckets.get(t);
    if (!acc) buckets.set(t, { t, sum: p.avg, n: 1, min: p.min, max: p.max });
    else {
      acc.sum += p.avg;
      acc.n += 1;
      acc.min = Math.min(acc.min, p.min);
      acc.max = Math.max(acc.max, p.max);
    }
  }
  return [...buckets.values()]
    .sort((a, b) => a.t - b.t)
    .map((a) => ({ t: a.t, avg: a.sum / a.n, min: a.min, max: a.max }));
}

/**
 * Completa el histórico con los datos en vivo, agrupados con la misma
 * resolución para que el tramo final no cambie de nivel de detalle.
 *
 * - Un intervalo que el buffer en vivo cubre desde su inicio se REEMPLAZA:
 *   es más nuevo que el guardado. Si el intervalo ya cerró, ese promedio es
 *   completo; si es el bucket abierto (el actual) es parcial, y aun así es el
 *   mejor valor disponible (trade-off aceptado). Es lo que hace que el borde
 *   derecho se mueva cada segundo en 1 h y 24 h (intervalos de 10 s y 145 s,
 *   más cortos que los ~5 min del buffer).
 * - Un intervalo que el buffer cubre a medias solo se usa si el histórico no
 *   lo tiene (proceso recién lanzado, o intervalo que empezó después de la
 *   última consulta). En 7 y 30 días los intervalos son más largos que el
 *   buffer: ahí se conserva el guardado y solo se agregan los nuevos.
 */
function appendLiveTail(historySeries, liveSeries, resolutionS) {
  if (!resolutionS) return historySeries;
  const out = { ...historySeries };
  for (const [key, livePoints] of Object.entries(liveSeries)) {
    if (!livePoints.length) continue;
    const hist = historySeries[key] || [];
    const lastHistT = hist.length ? hist[hist.length - 1].t : -Infinity;
    const firstLiveT = livePoints[0].t;
    const coveredFrom = Math.ceil(firstLiveT / resolutionS) * resolutionS;
    const live = bucketize(livePoints, resolutionS).filter((p) => p.t >= coveredFrom || p.t > lastHistT);
    if (!live.length) continue;
    const firstLiveBucket = live[0].t;
    out[key] = [...hist.filter((p) => p.t < firstLiveBucket), ...live];
  }
  return out;
}

/** Junta el buffer inicial (/history) con lo que ya llegó por WS, sin repetir. */
function mergeLiveSnaps(prev, incoming) {
  const byTs = new Map();
  for (const snap of [...prev, ...incoming]) byTs.set(snap.timestamp, snap);
  return [...byTs.values()]
    .sort((a, b) => (snapTimestamp(a) ?? 0) - (snapTimestamp(b) ?? 0))
    .slice(-LLM_LIVE_BUFFER);
}

/** Tooltip que muestra "avg (min–max)" por serie, no solo el promedio. */
function HistoryTooltip({ active, payload, label, legend, unit }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div
      className="gx-tip rounded-md border px-2.5 py-1.5 text-xs"
      style={{ background: "var(--color-glyvex-chart-tip-bg)", borderColor: "var(--color-glyvex-chart-tip-bd)" }}
    >
      <p className="text-slate-400 mb-1">{formatTooltipTime(label)}</p>
      {legend.map((l) => {
        const avg = row[`${l.key}__avg`];
        if (avg == null) return null;
        const min = row[`${l.key}__min`];
        const max = row[`${l.key}__max`];
        const showRange = min != null && max != null && max - min > 0.05;
        return (
          <p key={l.key} style={{ color: l.color }}>
            {l.name}: {avg.toFixed(1)}{unit}
            {showRange && <span className="text-slate-400"> ({min.toFixed(1)}–{max.toFixed(1)})</span>}
          </p>
        );
      })}
    </div>
  );
}

/**
 * Gráfico de histórico: una o más series contra el tiempo real (no los
 * últimos N puntos como Sparkline). Eje Y automático salvo que se fije
 * `domain` (para porcentajes, [0,100]). `legend` es [{key, name, color}],
 * en el mismo orden en que las series se pidieron a /api/metrics/query.
 */
function HistoryChart({
  series, legend, unit = "", domain, rangeSeconds, height = 180,
  emptyText,
  // false en vivo: un rato sin generar se ve como hueco, no como una recta.
  connectGaps = true,
}) {
  const { t } = useTranslation();
  const keys = useMemo(() => legend.map((l) => l.key), [legend]);
  const data = useMemo(() => mergeSeries(series, keys), [series, keys]);
  const hasData = data.length > 0;

  return (
    <div className="gx-chart" style={{ height }}>
      {hasData && <ChartLegend legend={legend} />}
      {!hasData ? (
        <div className="h-full flex items-center justify-center text-xs text-glyvex-muted">
          {emptyText || t("monitor.history.noData")}
        </div>
      ) : (
        <div style={{ height: "calc(100% - 24px)" }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <XAxis
              dataKey="t"
              tickFormatter={(t) => formatAxisTime(t, rangeSeconds)}
              stroke="var(--color-glyvex-chart-axis)"
              fontSize={11}
              minTickGap={40}
            />
            <YAxis domain={domain || ["auto", "auto"]} stroke="var(--color-glyvex-chart-axis)" fontSize={11} width={36} />
            <Tooltip content={<HistoryTooltip legend={legend} unit={unit} />} />
            {legend.map((l) => (
              <Line
                key={l.key}
                type="monotone"
                dataKey={`${l.key}__avg`}
                name={l.name}
                stroke={l.color}
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
                connectNulls={connectGaps}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

/** Leyenda manual (bolita + nombre): recharts <Legend/> no vale la pena para 2-3 series. */
function ChartLegend({ legend }) {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-glyvex-muted mb-1">
      {legend.map((l) => (
        <span key={l.key} className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: l.color }} />
          {l.name}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------

function wsUrlFor(path) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${path}`;
}

// Píldora de temperatura: texto + fondo + borde en el color de estado para
// que se note sobre el panel (en light los -400 crudos se perdían).
function tempBadgeClasses(temp) {
  if (temp == null) return "text-glyvex-bg-muted bg-glyvex-veil border-glyvex-border-soft";
  if (temp < 70) return "text-glyvex-ok bg-glyvex-ok/10 border-glyvex-ok/30";
  if (temp <= 85) return "text-glyvex-warn bg-glyvex-warn/10 border-glyvex-warn/30";
  return "text-glyvex-crit bg-glyvex-crit/10 border-glyvex-crit/30";
}

function pctBarColor(pct) {
  if (pct == null) return "var(--color-glyvex-load-none)";
  if (pct < 50) return "var(--color-glyvex-load-ok)";
  if (pct <= 80) return "var(--color-glyvex-load-warn)";
  return "var(--color-glyvex-load-crit)";
}

function ProgressBar({ value, max, color }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="gx-bar w-full bg-glyvex-veil-disabled rounded-full h-2.5 overflow-hidden">
      <div
        className="gx-bar-fill h-2.5 rounded-full transition-all"
        style={{ width: `${pct}%`, backgroundColor: color || "var(--color-glyvex-chart-1)", color: color || "var(--color-glyvex-chart-1)" }}
      />
    </div>
  );
}

function Sparkline({ data, dataKeys, colors, height = 80, domain = [0, 100] }) {
  return (
    <div className="gx-chart">
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data}>
        <XAxis dataKey="t" hide />
        <YAxis hide domain={domain} />
        <Tooltip
          contentStyle={{ background: "var(--color-glyvex-chart-tip-bg)", border: "1px solid var(--color-glyvex-chart-tip-bd)", fontSize: 11 }}
          labelFormatter={() => ""}
        />
        {dataKeys.map((key, i) => (
          <Line key={key} type="monotone" dataKey={key} stroke={colors[i]} strokeWidth={2} dot={false} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
    </div>
  );
}

function CoreHeatmap({ cores }) {
  const cells = useMemo(() => {
    const cols = Math.min(8, cores.length) || 1;
    const size = 22;
    const gap = 4;
    return cores.map((pct, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const color = pct < 50 ? "var(--color-glyvex-load-ok)" : pct <= 80 ? "var(--color-glyvex-load-warn)" : "var(--color-glyvex-load-crit)";
      return (
        <rect
          key={i}
          x={col * (size + gap)}
          y={row * (size + gap)}
          width={size}
          height={size}
          rx={3}
          fill={color}
          opacity={0.85}
          className="gx-core"
        >
          <title>{`core ${i}: ${pct.toFixed(0)}%`}</title>
        </rect>
      );
    });
  }, [cores]);

  const cols = Math.min(8, cores.length) || 1;
  const rows = Math.ceil(cores.length / cols);
  const size = 22;
  const gap = 4;

  return (
    <svg width={cols * (size + gap) - gap} height={rows * (size + gap) - gap}>
      {cells}
    </svg>
  );
}

// ---------------------------------------------------------------------------

// Refresco automático del histórico mientras la sección está a la vista.
// 30s alcanza: el rango más corto (1h) igual se sirve en ventanas de 5s.
const HISTORY_REFRESH_MS = 30_000;

/**
 * Control de límite de potencia (TDP) de UNA GPU. El estado vive por índice
 * para que cada tarjeta de un sistema multi-GPU gestione su propio límite:
 * el rango lo pone NVML (mín/máx reales) y si el backend no va con
 * privilegios el botón de Aplicar queda bloqueado con una pista.
 */
function GpuTdpControl({ index }) {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [enabled, setEnabled] = useState(false);
  const [info, setInfo] = useState(null);
  const [value, setValue] = useState(null);
  const [busy, setBusy] = useState(false);

  const gpu = useMemo(
    () => (info?.gpus || []).find((g) => g.index === index) || null,
    [info, index]
  );

  const load = () =>
    fetch("/api/metrics/gpu/power-limit")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setInfo(data);
        if (!data.available) return;
        const g = (data.gpus || []).find((x) => x.index === index);
        if (g && g.current_w != null) setValue(g.current_w);
        // Si la GPU tiene un límite distinto al de fábrica, el control está
        // activo: restaurar el toggle desde el estado real (sobrevive refresh).
        if (g && g.current_w != null && g.default_w != null && g.current_w !== g.default_w) {
          setEnabled(true);
        }
      })
      .catch(() => {});

  useEffect(() => {
    load();
  }, [index]);

  // Al activar el control, re-sincroniza con el valor real actual.
  useEffect(() => {
    if (enabled && gpu?.current_w != null) setValue(gpu.current_w);
  }, [enabled, gpu?.current_w]);

  const canApply =
    enabled && Boolean(gpu?.supported) && Boolean(info?.privileged) && !busy && value != null;

  const apply = async (payload, successKey, successVars) => {
    setBusy(true);
    try {
      const res = await fetch("/api/metrics/gpu/power-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        addToast(t(successKey, successVars || {}), "success");
        load();
      } else {
        addToast(t("monitor.gpu.tdp.applyError", { error: data?.error || "?" }), "error");
      }
    } catch {
      addToast(t("monitor.gpu.tdp.loadError"), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gx-recess rounded-lg border border-glyvex-border-soft bg-glyvex-veil-faint p-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-glyvex-muted uppercase tracking-wide">
          {t("monitor.gpu.tdp.title")}
        </span>
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          className={`text-[11px] px-2.5 py-1 rounded-full border transition-colors ${
            enabled
              ? "bg-glyvex-accent/20 text-glyvex-accent border-glyvex-accent/40"
              : "bg-glyvex-veil text-glyvex-muted border-glyvex-border-soft hover:bg-glyvex-veil-strong"
          }`}
        >
          {enabled ? t("monitor.gpu.tdp.on") : t("monitor.gpu.tdp.off")}
        </button>
      </div>

      {enabled && (
        info === null ? (
          <p className="text-xs text-glyvex-muted">{t("monitor.gpu.tdp.loading")}</p>
        ) : !info.available ? (
          <p className="text-xs text-glyvex-muted">{info.error || t("monitor.gpu.tdp.notSupported")}</p>
        ) : !gpu || !gpu.supported ? (
          <p className="text-xs text-glyvex-muted">{t("monitor.gpu.tdp.notSupported")}</p>
        ) : (
          <div className="space-y-2">
            <div className="flex items-end justify-between text-[11px] text-glyvex-muted">
              <span>{t("monitor.gpu.tdp.min")} {gpu.min_w}W</span>
              <span className="text-lg font-semibold text-glyvex-text leading-none">{Math.round(value ?? 0)}W</span>
              <span>{gpu.max_w}W {t("monitor.gpu.tdp.max")}</span>
            </div>
            <input
              type="range"
              min={gpu.min_w}
              max={gpu.max_w}
              step={5}
              value={value ?? gpu.min_w}
              onChange={(e) => setValue(Number(e.target.value))}
              disabled={!info.privileged || busy}
              className="gx-range w-full accent-glyvex-accent"
              style={{
                "--gx-pct": `${(((value ?? gpu.min_w) - gpu.min_w) / Math.max(1, gpu.max_w - gpu.min_w)) * 100}%`,
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => apply({ index, default: true }, "monitor.gpu.tdp.resetSuccess")}
                disabled={!info.privileged || busy || gpu.default_w == null}
                className="text-[11px] px-2.5 py-1 rounded-md border border-glyvex-border-soft bg-glyvex-veil text-glyvex-muted hover:bg-glyvex-veil-strong disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {t("monitor.gpu.tdp.reset")}
                {gpu.default_w != null ? ` (${gpu.default_w}W)` : ""}
              </button>
              <button
                type="button"
                onClick={() => apply({ index, watts: value }, "monitor.gpu.tdp.applySuccess", { watts: Math.round(value) })}
                disabled={!canApply}
                className="text-[11px] px-3 py-1 rounded-md bg-glyvex-accent text-white font-medium hover:bg-glyvex-accent/85 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {busy ? t("monitor.gpu.tdp.applying") : t("monitor.gpu.tdp.apply")}
              </button>
            </div>
            {!info.privileged && (
              <p className="text-[11px] text-amber-400/90">
                {info.privilege_hint === "root"
                  ? t("monitor.gpu.tdp.needsRoot")
                  : t("monitor.gpu.tdp.needsAdmin")}
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
}

// Curvas de fábrica del editor (MON-3): (°C → %) pensados para una 3090 —
// el driver clamplea el mínimo de todos modos; son puntos de partida.
const FAN_CURVE_PRESETS = {
  silent: [[45, 30], [65, 50], [80, 70]],
  balanced: [[40, 30], [60, 50], [75, 80], [85, 100]],
  aggressive: [[35, 40], [55, 70], [70, 90], [80, 100]],
};
const FAN_CURVE_MAX_POINTS = 6;

function GpuFanControl({ index, fanPct }) {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [value, setValue] = useState(fanPct);
  const [busy, setBusy] = useState(false);
  // Curva de temperatura leída del backend: null hasta que responde;
  // auto_available dice si la vía NvAPI existe (sin ella no hay Auto/curva).
  const [curve, setCurve] = useState(null);
  const [autoAvailable, setAutoAvailable] = useState(false);
  const [curveBusy, setCurveBusy] = useState(false);

  // El slider sigue el fan real del snapshot live: tras aplicar un valor
  // fijo se actualiza, y con la curva automática el usuario ve dónde está
  // el fan ahora. Mientras aplica, no se pisa (la verificación tarda ~1 s).
  useEffect(() => {
    if (fanPct != null && !busy) setValue(fanPct);
  }, [fanPct, busy]);

  useEffect(() => {
    // La probe puede correr con el backend aún levantando (arranque tras un
    // update): backoff limitado mientras el panel esté montado, como el WS de
    // métricas. Un 4xx es respuesta final (la función no existe en ese
    // backend); errores de conexión y 5xx se reintentan.
    let alive = true;
    let retryTimer = null;
    let attempt = 0;
    const MAX_ATTEMPTS = 6; // 1s, 2s, 4s, 8s, 15s, 15s
    function load() {
      fetch(`/api/metrics/gpu/fan-curve?index=${index}`)
        .then((r) => {
          if (r.status >= 500) throw new Error(`fan_curve_${r.status}`);
          return r.json();
        })
        .then((d) => {
          if (!alive || !d) return;
          setAutoAvailable(Boolean(d.auto_available));
          setCurve({
            enabled: Boolean(d.enabled),
            points: (d.points || []).map((p) => ({ temp_c: p.temp_c, pct: p.pct })),
          });
        })
        .catch(() => {
          if (!alive || attempt >= MAX_ATTEMPTS) return;
          retryTimer = setTimeout(load, Math.min(1000 * 2 ** attempt, 15000));
          attempt += 1;
        });
    }
    load();
    return () => {
      alive = false;
      clearTimeout(retryTimer);
    };
  }, [index]);

  const apply = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/metrics/gpu/fan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index, percent: value }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        addToast(t("monitor.gpu.fan.applySuccess", { pct: value }), "success");
      } else if (data?.error === "fan_no_change") {
        addToast(t("monitor.gpu.fan.noChange"), "error");
      } else if (data?.error === "fan_no_privilege" || data?.error?.includes("NO_PERMISSION")) {
        addToast(
          data?.privilege_hint === "root"
            ? t("monitor.gpu.fan.needsRoot")
            : t("monitor.gpu.fan.needsAdmin"),
          "error"
        );
      } else if (data?.error === "fan_not_supported" || data?.error?.includes("NOT_SUPPORTED")) {
        addToast(t("monitor.gpu.fan.notSupported"), "error");
      } else {
        addToast(t("monitor.gpu.fan.applyError", { error: data?.error || "?" }), "error");
      }
    } catch {
      addToast(t("monitor.gpu.fan.loadError"), "error");
    } finally {
      setBusy(false);
    }
  };

  // MON-3: el fan vuelve al control automático del driver. Si había un
  // baseline capturado por la app, el backend lo descarta: auto es lo que
  // el usuario pidió explícitamente.
  const setAuto = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/metrics/gpu/fan/auto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        addToast(t("monitor.gpu.fan.autoSuccess"), "success");
      } else if (data?.error === "fan_auto_unsupported") {
        addToast(t("monitor.gpu.fan.autoUnsupported"), "error");
      } else if (data?.error === "fan_no_privilege") {
        addToast(
          data?.privilege_hint === "root"
            ? t("monitor.gpu.fan.needsRoot")
            : t("monitor.gpu.fan.needsAdmin"),
          "error"
        );
      } else {
        addToast(t("monitor.gpu.fan.autoError", { error: data?.error || "?" }), "error");
      }
    } catch {
      addToast(t("monitor.gpu.fan.loadError"), "error");
    } finally {
      setBusy(false);
    }
  };

  // La curva se persiste solo al guardar (o al activar el checkbox): los
  // presets y la edición tocan el estado local antes de viajar al backend.
  const saveCurve = async (enabled) => {
    if (!curve) return;
    setCurveBusy(true);
    try {
      const res = await fetch("/api/metrics/gpu/fan-curve", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          index,
          enabled,
          points: curve.points.map((p) => ({
            temp_c: Number(p.temp_c),
            pct: Number(p.pct),
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        setCurve({ enabled: data.enabled, points: data.points });
        addToast(t("monitor.gpu.fan.curve.saved"), "success");
      } else if (data?.error === "fan_auto_unsupported") {
        addToast(t("monitor.gpu.fan.autoUnsupported"), "error");
      } else if (typeof data?.error === "string" && data.error.startsWith("fan_curve_")) {
        addToast(t("monitor.gpu.fan.curve.invalid"), "error");
      } else {
        addToast(t("monitor.gpu.fan.applyError", { error: data?.error || "?" }), "error");
      }
    } catch {
      addToast(t("monitor.gpu.fan.loadError"), "error");
    } finally {
      setCurveBusy(false);
    }
  };

  const loadPreset = (key) => {
    setCurve((c) => ({
      ...c,
      points: FAN_CURVE_PRESETS[key].map(([temp_c, pct]) => ({ temp_c, pct })),
    }));
  };

  const updatePoint = (i, field, raw) => {
    setCurve((c) => ({
      ...c,
      points: c.points.map((p, j) => (j === i ? { ...p, [field]: raw } : p)),
    }));
  };

  const addPoint = () => {
    setCurve((c) => {
      if (!c || c.points.length >= FAN_CURVE_MAX_POINTS) return c;
      const last = c.points[c.points.length - 1];
      return {
        ...c,
        points: [
          ...c.points,
          {
            temp_c: last ? Math.min(105, Number(last.temp_c) + 10) : 45,
            pct: last ? Number(last.pct) : 30,
          },
        ],
      };
    });
  };

  const removePoint = (i) => {
    setCurve((c) => (c.points.length <= 1 ? c : { ...c, points: c.points.filter((_, j) => j !== i) }));
  };

  const pct = value ?? 0;
  return (
    <div className="gx-recess rounded-lg border border-glyvex-border-soft bg-glyvex-veil-faint p-3 space-y-3">
      <span className="block text-xs font-medium text-glyvex-muted uppercase tracking-wide">
        {t("monitor.gpu.fan.title")}
      </span>
      <div className="space-y-2">
        <div className="flex items-end justify-between text-[11px] text-glyvex-muted">
          <span>0%</span>
          <span className="text-lg font-semibold text-glyvex-text leading-none">{pct}%</span>
          <span>100%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={pct}
          onChange={(e) => setValue(Number(e.target.value))}
          disabled={busy}
          className="gx-range w-full accent-glyvex-accent"
          style={{ "--gx-pct": `${pct}%` }}
        />
        <div className="flex justify-end gap-2">
          {autoAvailable && (
            <button
              type="button"
              onClick={setAuto}
              disabled={busy}
              className="text-[11px] px-2.5 py-1 rounded-md border border-glyvex-border-soft bg-glyvex-veil text-glyvex-muted hover:bg-glyvex-veil-strong disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t("monitor.gpu.fan.auto")}
            </button>
          )}
          <button
            type="button"
            onClick={apply}
            disabled={busy}
            className="text-[11px] px-3 py-1 rounded-md bg-glyvex-accent text-white font-medium hover:bg-glyvex-accent/85 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? t("monitor.gpu.fan.applying") : t("monitor.gpu.fan.apply")}
          </button>
        </div>
      </div>

      {!autoAvailable && (
        <p className="text-[10px] text-glyvex-muted">{t("monitor.gpu.fan.curve.unavailable")}</p>
      )}

      {autoAvailable && curve && (
        <div className="border-t border-glyvex-border-soft pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-glyvex-muted uppercase tracking-wide">
              {t("monitor.gpu.fan.curve.title")}
            </span>
            <label className="flex items-center gap-1.5 text-[11px] text-glyvex-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={curve.enabled}
                onChange={(e) => saveCurve(e.target.checked)}
                disabled={curveBusy}
                className="accent-glyvex-accent"
              />
              {t("monitor.gpu.fan.curve.enabled")}
            </label>
          </div>
          <p className="text-[10px] text-glyvex-muted">{t("monitor.gpu.fan.curve.hint")}</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.keys(FAN_CURVE_PRESETS).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => loadPreset(key)}
                className="text-[10px] px-2 py-0.5 rounded border border-glyvex-border-soft bg-glyvex-veil text-glyvex-muted hover:bg-glyvex-veil-strong"
              >
                {t(`monitor.gpu.fan.curve.presets.${key}`)}
              </button>
            ))}
          </div>
          <div className="space-y-1">
            {curve.points.map((p, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={20}
                  max={105}
                  value={p.temp_c}
                  onChange={(e) => updatePoint(i, "temp_c", e.target.value)}
                  className="w-16 text-[11px] px-1.5 py-0.5 rounded border border-glyvex-border-soft bg-glyvex-veil text-glyvex-text"
                />
                <span className="text-[10px] text-glyvex-muted">°C →</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={p.pct}
                  onChange={(e) => updatePoint(i, "pct", e.target.value)}
                  className="w-14 text-[11px] px-1.5 py-0.5 rounded border border-glyvex-border-soft bg-glyvex-veil text-glyvex-text"
                />
                <span className="text-[10px] text-glyvex-muted">%</span>
                <button
                  type="button"
                  onClick={() => removePoint(i)}
                  disabled={curve.points.length <= 1}
                  aria-label={t("monitor.gpu.fan.curve.remove")}
                  className="text-[10px] px-1.5 py-0.5 rounded border border-glyvex-border-soft text-glyvex-muted hover:bg-glyvex-veil-strong disabled:opacity-40"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={addPoint}
              disabled={curve.points.length >= FAN_CURVE_MAX_POINTS}
              className="text-[10px] px-2 py-0.5 rounded border border-glyvex-border-soft bg-glyvex-veil text-glyvex-muted hover:bg-glyvex-veil-strong disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t("monitor.gpu.fan.curve.add")}
            </button>
            <button
              type="button"
              onClick={() => saveCurve(curve.enabled)}
              disabled={curveBusy}
              className="text-[11px] px-3 py-1 rounded-md bg-glyvex-accent text-white font-medium hover:bg-glyvex-accent/85 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t("monitor.gpu.fan.curve.save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Monitor() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [snapshot, setSnapshot] = useState(null);
  const [history, setHistory] = useState([]);
  // B3: veredictos de "fuga creciente" (backend/leak_detect.py) que llegan
  // con cada snapshot del WS; el fetch inicial los trae de /leak-alert.
  const [leakAlerts, setLeakAlerts] = useState([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);

  // -- Histórico persistente (data/metrics.db vía MetricsService) -----------
  const [range, setRange] = useState("24h");
  const [historyEnabled, setHistoryEnabled] = useState(true);
  const [historySeries, setHistorySeries] = useState({});
  const [historyTier, setHistoryTier] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(null);

  const historyKeys = useMemo(
    () => [
      "gpu.0.temp_c", "gpu.1.temp_c", "cpu.temp_c",
      "gpu.0.util_pct", "gpu.0.vram_pct", "gpu.1.util_pct", "gpu.1.vram_pct",
      "cpu.total_pct", "ram.pct",
    ],
    []
  );

  // La leyenda solo muestra las series que tienen datos: en una máquina de
  // una sola GPU no debe aparecer "GPU 1" con su color y su línea fantasma.
  const tempLegend = useMemo(
    () => TEMP_LEGEND.filter((l) => (historySeries[l.key] || []).length > 0),
    [historySeries]
  );
  const loadLegend = useMemo(
    () => LOAD_LEGEND.filter((l) => (historySeries[l.key] || []).length > 0),
    [historySeries]
  );

  const fetchHistory = useMemo(
    () => async (signal) => {
      const rangeSeconds = RANGES.find((r) => r.id === range)?.seconds ?? 3600;
      const params = new URLSearchParams({ max_points: "600" });
      historyKeys.forEach((k) => params.append("key", k));
      params.set("start", String(Math.floor(Date.now() / 1000) - rangeSeconds));
      try {
        const res = await fetch(`/api/metrics/query?${params}`, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setHistoryEnabled(data.enabled !== false);
        setHistorySeries(data.series || {});
        setHistoryTier(data.tier || null);
        setHistoryError(null);
      } catch (err) {
        if (err.name !== "AbortError") setHistoryError(t("monitor.history.loadError"));
      } finally {
        setHistoryLoading(false);
      }
    },
    [range, historyKeys, t]
  );

  useEffect(() => {
    const controller = new AbortController();
    setHistoryLoading(true);
    fetchHistory(controller.signal);
    const id = setInterval(() => fetchHistory(controller.signal), HISTORY_REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [fetchHistory]);

  const rangeSeconds = RANGES.find((r) => r.id === range)?.seconds ?? 3600;

  // -- Visibilidad (Config > Métricas visibles) ------------------------------
  const { isVisible: show, anyVisible, ready: displayReady } = useDisplay();
  const llmSectionVisible = anyVisible(LLM_KEYS_DISPLAY);

  // -- LLM Server -------------------------------------------------------------
  const [llmProcesses, setLlmProcesses] = useState({ live: [], stored: [] });
  const [llmSelected, setLlmSelected] = useState(null);
  const [llmSeries, setLlmSeries] = useState({});
  const [llmTier, setLlmTier] = useState(null);
  const [llmResolution, setLlmResolution] = useState(null);
  const [llmLive, setLlmLive] = useState([]);

  // Opciones del selector: los que corren ahora primero, después el histórico.
  const llmOptions = useMemo(() => {
    const byId = new Map();
    for (const p of llmProcesses.live) byId.set(p.process_id, { ...p, live: true });
    for (const p of llmProcesses.stored) {
      const prev = byId.get(p.process_id);
      byId.set(p.process_id, { ...p, ...(prev || {}), first_ts: p.first_ts, last_ts: p.last_ts, live: Boolean(prev) });
    }
    return Array.from(byId.values());
  }, [llmProcesses]);

  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      fetch("/api/llm-metrics/processes", { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : { live: [], stored: [] }))
        .then((data) => setLlmProcesses({ live: data.live || [], stored: data.stored || [] }))
        .catch(() => {});
    load();
    const id = setInterval(load, HISTORY_REFRESH_MS);
    return () => { controller.abort(); clearInterval(id); };
  }, []);

  // Selección por defecto: el primero en vivo; si no hay, el más reciente
  // guardado. Si la lista vuelve vacía de paso (p. ej. un fetch falla), no se
  // pisa la selección actual: se conserva hasta que la lista vuelva.
  useEffect(() => {
    if (!llmOptions.length) return;
    if (llmSelected && llmOptions.some((o) => o.process_id === llmSelected)) return;
    setLlmSelected(llmOptions[0]?.process_id ?? null);
  }, [llmOptions, llmSelected]);

  const llmSelectedOption = llmOptions.find((o) => o.process_id === llmSelected) || null;

  useEffect(() => {
    if (!llmSelected) { setLlmSeries({}); return undefined; }
    const controller = new AbortController();
    const load = async () => {
      const params = new URLSearchParams({ max_points: "600", process_id: llmSelected });
      LLM_KEYS.forEach((k) => params.append("key", k));
      params.set("start", String(Math.floor(Date.now() / 1000) - rangeSeconds));
      try {
        const res = await fetch(`/api/metrics/query?${params}`, { signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        setLlmSeries(data.series || {});
        setLlmTier(data.tier || null);
        setLlmResolution(data.resolution_s || null);
      } catch { /* abortado o sin backend: se reintenta en el próximo ciclo */ }
    };
    load();
    const id = setInterval(load, HISTORY_REFRESH_MS);
    return () => { controller.abort(); clearInterval(id); };
  }, [llmSelected, rangeSeconds]);

  // En vivo: useLlmStream (buffer inicial por /history + WS con reconexión,
  // compartido con la tira del Launcher). Tener un cliente conectado hace
  // que el poller pase de 5 s a 1 s mientras el Monitor está abierto.
  // Se espera displayReady y que la sección sea visible: con la plantilla
  // provisoria, un proceso oculto alcanzaría a abrir el WebSocket un instante.
  const { connected: llmStreamConnected } = useLlmStream({
    processId: llmSelected,
    active: Boolean(llmSelectedOption?.live) && displayReady && llmSectionVisible,
    onHistory: (data) => setLlmLive((prev) => mergeLiveSnaps(data, prev)),
    onSnap: (snap) => {
      if (!snap.timestamp) return;
      setLlmLive((prev) => mergeLiveSnaps(prev, [snap]));
    },
  });

  useEffect(() => {
    setLlmLive([]);
  }, [llmSelected]);

  const llmLast = llmLive[llmLive.length - 1] || null;
  const llmTg = tgDisplay(llmLive, t);
  const llmSpeedLegend = useMemo(() => translateLegend(LLM_SPEED_LEGEND, t), [t]);
  const llmCtxPctLegend = useMemo(() => translateLegend(LLM_CTX_PCT_LEGEND, t), [t]);
  const llmCtxPeakLegend = useMemo(() => translateLegend(LLM_CTX_PEAK_LEGEND, t), [t]);
  const llmQueueLegend = useMemo(() => translateLegend(LLM_QUEUE_LEGEND, t), [t]);
  const llmCacheLegend = useMemo(() => translateLegend(LLM_CACHE_LEGEND, t), [t]);

  // Últimos 5 minutos, medidos desde el último dato (no desde el reloj del navegador).
  const llmLiveWindow = useMemo(() => {
    const lastTs = snapTimestamp(llmLive[llmLive.length - 1]);
    return lastTs == null ? {} : liveSnapsToSeries(llmLive, lastTs - LLM_LIVE_WINDOW_S);
  }, [llmLive]);

  // Histórico + cola en vivo: el extremo derecho llega hasta ahora.
  const llmSeriesWithTail = useMemo(
    () => appendLiveTail(llmSeries, liveSnapsToSeries(llmLive), llmResolution),
    [llmSeries, llmLive, llmResolution]
  );

  const llmHasCtxPct =
    (llmSeriesWithTail["llm.ctx_pct"] || []).length > 0 || (llmLiveWindow["llm.ctx_pct"] || []).length > 0;
  const llmCtxPct = llmLast?.ctx_usage_ratio != null
    ? llmLast.ctx_usage_ratio * 100
    : llmLast?.ctx_peak != null && llmLast?.ctx_total
      ? (llmLast.ctx_peak / llmLast.ctx_total) * 100
      : null;

  useEffect(() => {
    let cancelled = false;

    fetch("/api/metrics/history")
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const points = data.slice(-SPARKLINE_POINTS).map((snap, i) => snapToSparkPoint(snap, i));
        setHistory(points);
        if (data.length > 0) setSnapshot(data[data.length - 1]);
      })
      .catch(() => {});

    // B3: backfill de la alerta de fuga; el flujo vivo llega con el WS.
    fetch("/api/metrics/leak-alert")
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data.alerts)) setLeakAlerts(data.alerts);
      })
      .catch(() => {});

    // Sin reconexión, un reinicio del backend deja las métricas congeladas
    // hasta recargar la página: backoff 1→15 s como el WS de progreso del
    // benchmark.
    let retryTimer = null;
    let attempts = 0;
    let watchdogTimer = null;
    // Watchdog: tras un relaunch el WS puede quedar abierto pero en silencio
    // (el backend aún no emite snapshots) sin disparar onclose, así que la
    // reconexión por backoff nunca arranca. Sin datos en WATCHDOG_MS cerramos
    // para forzar la reconexión (evita tener que apretar F5).
    const WATCHDOG_MS = 10000;
    function armWatchdog(ws) {
      clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => ws.close(), WATCHDOG_MS);
    }
    function connect() {
      if (cancelled) return;
      const ws = new WebSocket(wsUrlFor("/api/metrics/stream"));
      wsRef.current = ws;
      ws.onopen = () => { attempts = 0; setConnected(true); armWatchdog(ws); };
      ws.onclose = () => {
        setConnected(false);
        clearTimeout(watchdogTimer);
        if (cancelled || wsRef.current !== ws) return;
        const delay = Math.min(1000 * 2 ** attempts, 15000);
        attempts += 1;
        retryTimer = setTimeout(connect, delay);
      };
      ws.onmessage = (event) => {
        let snap;
        try { snap = JSON.parse(event.data); } catch { return; }
        armWatchdog(ws);
        setSnapshot(snap);
        // B3: el payload trae el veredicto de fuga actual junto al snapshot.
        setLeakAlerts(Array.isArray(snap.leak) ? snap.leak : []);
        setHistory((prev) => {
          const next = [...prev, snapToSparkPoint(snap, prev.length)];
          return next.length > SPARKLINE_POINTS ? next.slice(next.length - SPARKLINE_POINTS) : next;
        });
      };
    }
    connect();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      clearTimeout(watchdogTimer);
      wsRef.current?.close();
    };
  }, []);

  const gpus = snapshot?.gpu ?? [];
  const cpu = snapshot?.cpu ?? null;
  const ram = snapshot?.ram ?? null;
  const processes = snapshot?.processes ?? [];

  // Alertas de GPU y VRAM (85°C / 95%): gana el peor caso — basta con que una
  // de las tarjetas se pase de umbral para disparar, y la razón indica cuál.
  const hotGpu = gpus.reduce(
    (worst, g) =>
      g.temperature_c != null && (worst?.temperature_c == null || g.temperature_c > worst.temperature_c)
        ? g : worst,
    null
  );
  const fullVramGpu = gpus.reduce(
    (worst, g) =>
      g.vram_percent != null && (worst?.vram_percent == null || g.vram_percent > worst.vram_percent)
        ? g : worst,
    null
  );
  const gpuTempAlert = Boolean(hotGpu && hotGpu.temperature_c != null && hotGpu.temperature_c > 85);
  const vramAlert = Boolean(fullVramGpu && fullVramGpu.vram_percent != null && fullVramGpu.vram_percent > 95);
  const anyAlert = gpuTempAlert || vramAlert;
  // El badge dice qué lo disparó: un "ALERTA" a secas no le dice al usuario
  // si tiene que mirar la temperatura o la VRAM.
  const alertReasons = [
    gpuTempAlert && t("monitor.alerts.reasonTemp", { gpu: hotGpu.index, temp: hotGpu.temperature_c }),
    vramAlert && t("monitor.alerts.reasonVram", { gpu: fullVramGpu.index, pct: Math.round(fullVramGpu.vram_percent) }),
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Monitor</h1>
        <span className={`text-xs px-2 py-1 rounded-full border ${connected ? "text-glyvex-ok border-emerald-500/30 bg-emerald-500/10" : "text-glyvex-bg-muted border-glyvex-border-soft"}`}>
          {connected ? t("monitor.header.live") : t("monitor.header.disconnected")}
        </span>
      </div>

      {/* Barra de alertas */}
      {show("monitor.alerts") && (
      <div className="flex flex-wrap items-center gap-2">
        {/* Un chip por GPU: temp + VRAM libre de cada tarjeta (el color marca
            la temp de esa GPU). Con 1 GPU queda igual que antes, sin índice. */}
        {gpus.map((g) => (
          <span key={g.index} className={`flex items-center gap-1.5 text-sm px-3 py-1 rounded-full border font-medium ${tempBadgeClasses(g.temperature_c)}`}>
            {gpus.length > 1 && (
              <span className="text-xs font-normal">{t("monitor.gpu.index", { index: g.index })}</span>
            )}
            {t("monitor.alerts.gpuTemp")} {g.temperature_c != null ? `${g.temperature_c}°C` : "—"}
            <span className="text-xs font-normal opacity-80">
              {t("monitor.alerts.freeVram")} {(g.vram_free_mb / 1024).toFixed(1)} GB
            </span>
          </span>
        ))}
        {anyAlert && (
          <span
            className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-red-500/15 text-glyvex-crit border border-red-500/30 font-medium"
            title={t("monitor.alerts.thresholds")}
          >
            <AlertTriangle size={12} /> {t("monitor.alerts.alert")}: {alertReasons.join(" · ")}
          </span>
        )}
        {/* B3: pista ámbar por "fuga creciente": la VRAM sube sostenida con la
            GPU en reposo. No es la alerta roja de >95% (nivel): es la tendencia. */}
        {leakAlerts.map((a) => (
          <span
            key={`leak-${a.gpu_index}`}
            className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 font-medium"
            title={t("monitor.alerts.leakDetail", {
              slope: a.slope_mb_per_min,
              growth: Math.round(a.growth_mb),
              window: Math.max(1, Math.round(a.span_s / 60)),
              level: Math.round(a.vram_percent),
            })}
          >
            <AlertTriangle size={12} /> {t("monitor.alerts.leak")}{gpus.length > 1 ? ` ${t("monitor.gpu.index", { index: a.gpu_index })}` : ""}: +{a.slope_mb_per_min} MB/min
          </span>
        ))}
      </div>
      )}

      {/* Card GPU */}
      {anyVisible(GPU_KEYS) && (
      <CollapsiblePanel icon={Gauge} title="GPU" storageKey="monitor_panel_gpu">
        {!gpus.length ? (
          // El backend manda el motivo en español; se muestra el texto
          // traducido y el detalle técnico queda en el tooltip.
          <p className="text-sm text-glyvex-muted" title={snapshot?.gpu_error || undefined}>
            {t("monitor.gpu.notDetected")}
          </p>
        ) : (
          // Una tarjeta por GPU: en sistemas multi-GPU cada una muestra sus
          // propios sensores, su TDP y su sparkline.
          <div className="space-y-5">
            {gpus.map((g) => (
            <div key={g.index} className={`space-y-4 ${gpus.length > 1 ? "rounded-lg border border-glyvex-border-soft p-3" : ""}`}>
            <div className="flex items-center justify-between">
              <p className="text-sm text-glyvex-text">
                {g.name}
                {gpus.length > 1 && (
                  <span className="text-glyvex-muted"> · {t("monitor.gpu.index", { index: g.index })}</span>
                )}
              </p>
              {show("monitor.gpu.temp") && (
                <span className={`text-sm font-semibold px-2.5 py-1 rounded-full border ${tempBadgeClasses(g.temperature_c)}`}>
                  {g.temperature_c != null ? `${g.temperature_c}°C` : "—"}
                </span>
              )}
            </div>

            {show("monitor.gpu.vram") && (
            <div>
              <div className="flex justify-between text-xs text-glyvex-muted mb-1">
                <span>VRAM</span>
                <span>{(g.vram_used_mb / 1024).toFixed(1)} GB / {(g.vram_total_mb / 1024).toFixed(1)} GB ({g.vram_percent}%)</span>
              </div>
              <ProgressBar value={g.vram_used_mb} max={g.vram_total_mb} color={pctBarColor(g.vram_percent)} />
            </div>
            )}

            {show("monitor.gpu.util") && (
            <div>
              <div className="flex justify-between text-xs text-glyvex-muted mb-1">
                <span>{t("monitor.gpu.util")}</span>
                <span>{g.gpu_utilization ?? "—"}%</span>
              </div>
              <ProgressBar value={g.gpu_utilization ?? 0} max={100} color={pctBarColor(g.gpu_utilization)} />
            </div>
            )}

            {show("monitor.gpu.power_clocks") && (
            <div className="flex flex-wrap gap-4 text-xs text-glyvex-muted">
              <span>{t("monitor.gpu.power")}: {g.power_draw_w ?? "—"}W / {g.power_limit_w ?? "—"}W</span>
              <span>{t("monitor.gpu.clockGraphics")}: {g.clock_graphics_mhz ?? "—"} MHz</span>
              <span>{t("monitor.gpu.clockMemory")}: {g.clock_memory_mhz ?? "—"} MHz</span>
            </div>
            )}

            {show("monitor.gpu.power_limit") && <GpuTdpControl index={g.index} />}

            {show("monitor.gpu.fan") && g.fan_speed_pct != null && (
              <GpuFanControl index={g.index} fanPct={g.fan_speed_pct} />
            )}

            {show("monitor.gpu.chart") && (
            <div>
              <p className="text-xs text-glyvex-muted mb-1">{t("monitor.gpu.last60s")}</p>
              <Sparkline
                data={history}
                dataKeys={[`g${g.index}_util`, `g${g.index}_vram`]}
                colors={["var(--color-glyvex-chart-1)", "var(--color-glyvex-chart-2)"]}
                height={100}
              />
            </div>
            )}
            </div>
            ))}
          </div>
        )}
      </CollapsiblePanel>
      )}

      {(anyVisible(CPU_KEYS) || show("monitor.ram")) && (
      <div className={`grid grid-cols-1 gap-4 ${anyVisible(CPU_KEYS) && show("monitor.ram") ? "md:grid-cols-2" : ""}`}>
        {/* Card CPU */}
        {anyVisible(CPU_KEYS) && (
        <CollapsiblePanel icon={Cpu} title="CPU" storageKey="monitor_panel_cpu">
          {!cpu ? (
            <p className="text-sm text-glyvex-muted">{snapshot?.cpu_error || t("monitor.cpu.psutilUnavailable")}</p>
          ) : (
            <>
              {(show("monitor.cpu.total") || show("monitor.cpu.freq")) && (
                <div className="flex justify-between text-sm">
                  <span>{show("monitor.cpu.total") && <>{t("monitor.cpu.totalUtil")} <b>{cpu.percent_total.toFixed(1)}%</b></>}</span>
                  <span className="text-glyvex-muted">
                    {show("monitor.cpu.freq") && cpu.frequency_mhz ? `${cpu.frequency_mhz} MHz` : ""}
                  </span>
                </div>
              )}
              {show("monitor.cpu.cores") && (
                <div>
                  <p className="text-xs text-glyvex-muted mb-2">Cores ({cpu.percent_per_core.length})</p>
                  <div className="gx-raised">
                    <CoreHeatmap cores={cpu.percent_per_core} />
                  </div>
                </div>
              )}
              {show("monitor.cpu.chart") && (
                <div>
                  <p className="text-xs text-glyvex-muted mb-1">{t("monitor.cpu.last60s")}</p>
                  <Sparkline data={history} dataKeys={["cpu"]} colors={["var(--color-glyvex-chart-1)"]} height={80} />
                </div>
              )}
            </>
          )}
        </CollapsiblePanel>
        )}

        {/* Card RAM */}
        {show("monitor.ram") && (
        <CollapsiblePanel icon={MemoryStick} title="RAM" storageKey="monitor_panel_ram">
          {!ram ? (
            <p className="text-sm text-glyvex-muted">{t("monitor.ram.unavailable")}</p>
          ) : (
            <>
              <div>
                <div className="flex justify-between text-xs text-glyvex-muted mb-1">
                  <span>RAM</span>
                  <span>{ram.used_gb} GB / {ram.total_gb} GB ({ram.percent}%)</span>
                </div>
                <ProgressBar value={ram.used_gb} max={ram.total_gb} color={pctBarColor(ram.percent)} />
              </div>
              <p className="text-xs text-glyvex-muted">Swap: {ram.swap_used_gb} GB / {ram.swap_total_gb} GB</p>
              <div>
                <p className="text-xs text-glyvex-muted mb-1">{t("monitor.ram.last60s")}</p>
                <Sparkline data={history} dataKeys={["ram"]} colors={["var(--color-glyvex-chart-2)"]} height={80} />
              </div>
            </>
          )}
        </CollapsiblePanel>
        )}
      </div>
      )}

      {/* Histórico */}
      {show("monitor.history") && (
      <CollapsiblePanel
        icon={History}
        title={t("monitor.history.title")}
        storageKey="monitor_panel_history"
        headerRight={
          <>
            {historyTier && (
              <span className="text-xs text-glyvex-muted">· {tierLabel(t, historyTier)}</span>
            )}
            <div className="flex items-center gap-1">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className={
                  "px-2.5 py-1 rounded-md text-xs border transition-colors " +
                  (range === r.id
                    ? "border-glyvex-accent/50 bg-glyvex-accent/15 text-glyvex-accent"
                    : "border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text hover:bg-glyvex-veil-disabled")
                }
              >
                {rangeLabel(t, r.id)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => { setHistoryLoading(true); fetchHistory(); }}
              title={t("monitor.history.refresh")}
              className="p-1.5 rounded-md text-glyvex-muted hover:text-glyvex-text hover:bg-glyvex-veil-disabled"
            >
              <RefreshCw size={13} className={historyLoading ? "animate-spin" : ""} />
            </button>
            </div>
          </>
        }
      >
        {!historyEnabled ? (
          <p className="text-sm text-glyvex-muted">
            {t("monitor.history.disabledBefore")}<code className="font-mono">monitor.history_enabled</code>{t("monitor.history.disabledAfter")}
          </p>
        ) : historyError ? (
          <p className="text-sm text-red-400">{historyError}</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div>
              <p className="text-xs text-glyvex-muted mb-1">{t("monitor.history.chartTemp")}</p>
              <HistoryChart
                series={historySeries}
                legend={tempLegend}
                unit="°C"
                rangeSeconds={rangeSeconds}
              />
            </div>
            <div>
              <p className="text-xs text-glyvex-muted mb-1">{t("monitor.history.chartLoad")}</p>
              <HistoryChart
                series={historySeries}
                legend={loadLegend}
                unit="%"
                domain={[0, 100]}
                rangeSeconds={rangeSeconds}
              />
            </div>
            <div>
              <p className="text-xs text-glyvex-muted mb-1">{t("monitor.history.chartRam")}</p>
              <HistoryChart
                series={historySeries}
                legend={RAM_LEGEND}
                unit="%"
                domain={[0, 100]}
                rangeSeconds={rangeSeconds}
                height={140}
              />
            </div>
          </div>
        )}
      </CollapsiblePanel>
      )}

      {/* LLM Server */}
      {llmSectionVisible && (
      <CollapsiblePanel
        icon={Server}
        title="LLM Server"
        storageKey="monitor_panel_llm"
        headerRight={
          <>
            {llmTier && llmSelected && (
              <span className="text-xs text-glyvex-muted">· {tierLabel(t, llmTier)} · {t("monitor.llm.rangeLabel")} {rangeLabel(t, range)}</span>
            )}
            {!show("monitor.history") && show("monitor.llm.history") && (
            <div className="flex items-center gap-1">
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRange(r.id)}
                  className={
                    "px-2.5 py-1 rounded-md text-xs border transition-colors " +
                    (range === r.id
                      ? "border-glyvex-accent/50 bg-glyvex-accent/15 text-glyvex-accent"
                      : "border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text hover:bg-glyvex-veil-disabled")
                  }
                >
                  {rangeLabel(t, r.id)}
                </button>
              ))}
            </div>
          )}
          {llmOptions.length > 1 && (
            <select
              value={llmSelected || ""}
              onChange={(e) => setLlmSelected(e.target.value)}
              className="text-xs bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1 text-glyvex-text max-w-full"
              aria-label={t("monitor.llm.selectAria")}
            >
              {llmOptions.map((o) => (
                <option key={o.process_id} value={o.process_id}>
                  {o.model_name || o.process_id}
                  {o.live ? t("monitor.llm.optLive") : o.last_ts ? t("monitor.llm.optUntil", { date: formatDateShort(o.last_ts) }) : ""}
                </option>
              ))}
            </select>
          )}
          </>
        }
      >
        {llmOptions.length === 0 ? (
          <p className="text-sm text-glyvex-muted">
            {t("monitor.llm.noProcessBefore")}<code className="font-mono">--metrics</code>{t("monitor.llm.noProcessAfter")}
          </p>
        ) : (
          <>
            {llmSelectedOption?.live && !llmStreamConnected && llmLast && (
              <p className="text-xs text-amber-400" title={t("vitals.streamDownTitle")}>
                {t("vitals.streamDown")}
              </p>
            )}
            {llmSelectedOption?.live && show("monitor.llm.live") && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <div className="flex justify-between text-xs text-glyvex-muted mb-1">
                    <span>{t("monitor.llm.liveGeneration")}</span>
                    <span
                      className={`font-medium tabular-nums ${llmLast?.tg_tps != null ? "text-glyvex-text" : "text-glyvex-muted"}`}
                      title={llmTg.title}
                    >
                      {llmTg.value != null ? `${llmTg.value.toFixed(1)} t/s` : "—"}
                    </span>
                  </div>
                  <p className="text-xs text-glyvex-muted tabular-nums">
                    Throughput {llmLast?.throughput_tps != null ? `${llmLast.throughput_tps.toFixed(1)} t/s` : "—"}
                  </p>
                </div>
                <div>
                  <div className="flex justify-between text-xs text-glyvex-muted mb-1" title={contextTitle(llmLast, t)}>
                    <span>{llmLast?.ctx_used != null ? t("monitor.llm.liveContext") : t("monitor.llm.liveContextPeak")}</span>
                    <span className="text-glyvex-text font-medium tabular-nums">
                      {llmLast?.ctx_used != null
                        ? `${llmLast.ctx_used.toLocaleString()} / ${llmLast.ctx_total?.toLocaleString() ?? "—"}`
                        : llmLast?.ctx_peak != null
                          ? `${llmLast.ctx_peak.toLocaleString()} / ${llmLast.ctx_total?.toLocaleString() ?? "—"}`
                          : "—"}
                    </span>
                  </div>
                  <ProgressBar value={llmCtxPct ?? 0} max={100} color={pctBarColor(llmCtxPct)} />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-glyvex-muted mb-1">
                    <span>{t("monitor.llm.liveQueue")}</span>
                    <span className="text-glyvex-text font-medium tabular-nums">
                      {llmLast?.requests_processing ?? "—"}{t("vitals.inProgress")}
                      {llmLast?.requests_deferred ? <span className="text-amber-400"> · {t("vitals.waitingCount", { n: llmLast.requests_deferred })}</span> : null}
                    </span>
                  </div>
                  {(llmLast?.cache_hit_pct_total != null || llmLast?.spec_accept_pct_total != null) && (
                    <p className="text-xs text-glyvex-muted mt-1.5 tabular-nums">
                      {llmLast.cache_hit_pct_total != null && (
                        <span title={t("vitals.cacheTitle")}>
                          {t("vitals.cacheLabel")} {llmLast.cache_hit_pct_total.toFixed(1)} %
                        </span>
                      )}
                      {llmLast.cache_hit_pct_total != null && llmLast.spec_accept_pct_total != null && " · "}
                      {llmLast.spec_accept_pct_total != null && (
                        <span title={t("vitals.mtpTitle")}>
                          {t("vitals.specLabel")} {t("vitals.mtpAccepted", { n: llmLast.spec_accept_pct_total.toFixed(1) })}
                        </span>
                      )}
                    </p>
                  )}
                  {llmLast && !llmLast.scrape_ok && llmLast.scrape_error && (
                    <p className="text-xs text-amber-400">{llmLast.scrape_error}</p>
                  )}
                </div>
              </div>
            )}

            {llmSelectedOption?.live && show("monitor.llm.live_charts") && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div>
                  <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.liveChartSpeed")}</p>
                  <HistoryChart
                    series={llmLiveWindow} legend={llmSpeedLegend} unit=" t/s"
                    rangeSeconds={LLM_LIVE_WINDOW_S} height={130} connectGaps={false}
                    emptyText={t("monitor.llm.liveWaiting")}
                  />
                </div>
                <div>
                  <p className="text-xs text-glyvex-muted mb-1">
                    {llmHasCtxPct ? t("monitor.llm.liveChartCtxPct") : t("monitor.llm.liveChartCtxPeak")}
                  </p>
                  <HistoryChart
                    series={llmLiveWindow}
                    legend={llmHasCtxPct ? llmCtxPctLegend : llmCtxPeakLegend}
                    unit={llmHasCtxPct ? "%" : ""}
                    domain={llmHasCtxPct ? [0, 100] : undefined}
                    rangeSeconds={LLM_LIVE_WINDOW_S} height={130} connectGaps={false}
                    emptyText={t("monitor.llm.liveWaiting")}
                  />
                </div>
                <div>
                  <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.liveChartQueue")}</p>
                  <HistoryChart
                    series={llmLiveWindow} legend={llmQueueLegend}
                    rangeSeconds={LLM_LIVE_WINDOW_S} height={130} connectGaps={false}
                    emptyText={t("monitor.llm.liveWaiting")}
                  />
                </div>
                <div>
                  <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.liveChartCache")}</p>
                  <HistoryChart
                    series={llmLiveWindow} legend={llmCacheLegend}
                    unit="%" domain={[0, 100]}
                    rangeSeconds={LLM_LIVE_WINDOW_S} height={130} connectGaps={false}
                    emptyText={t("monitor.llm.liveWaiting")}
                  />
                </div>
              </div>
            )}

            {show("monitor.llm.history") && (<>
            <p className="text-xs text-glyvex-muted uppercase tracking-wide pt-1">
              {t("monitor.llm.historyTitle", { label: rangeLabel(t, range) })}
              {llmSelectedOption?.live ? t("monitor.llm.liveTail") : ""}
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div>
                <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.histChartSpeed")}</p>
                <HistoryChart series={llmSeriesWithTail} legend={llmSpeedLegend} unit=" t/s" rangeSeconds={rangeSeconds} />
              </div>
              <div>
                <p className="text-xs text-glyvex-muted mb-1">
                    {llmHasCtxPct ? t("monitor.llm.histChartCtxPct") : t("monitor.llm.histChartCtxPeak")}
                  </p>

                <HistoryChart
                  series={llmSeriesWithTail}
                  legend={llmHasCtxPct ? llmCtxPctLegend : llmCtxPeakLegend}
                  unit={llmHasCtxPct ? "%" : ""}
                  domain={llmHasCtxPct ? [0, 100] : undefined}
                  rangeSeconds={rangeSeconds}
                />
              </div>
              <div>
                <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.histChartQueue")}</p>
                <HistoryChart series={llmSeriesWithTail} legend={llmQueueLegend} rangeSeconds={rangeSeconds} height={140} />
              </div>
              <div>
                <p className="text-xs text-glyvex-muted mb-1">{t("monitor.llm.histChartCache")}</p>
                <HistoryChart
                  series={llmSeriesWithTail} legend={llmCacheLegend}
                  unit="%" domain={[0, 100]} rangeSeconds={rangeSeconds} height={140}
                />
              </div>
            </div>
            </>)}
          </>
        )}
      </CollapsiblePanel>
      )}

      {/* Costo de sesión (MON-2): totales del chat local vs precios de nube */}
      {show("monitor.sessionCost") && <SessionCostPanel />}

      {/* Consumo total del server (MON-4): tokens de vida por instancia, todos los clientes */}
      {show("monitor.serverConsumption") && <ServerConsumptionPanel />}

      {/* Card procesos */}
      {show("monitor.processes") && (
      <CollapsiblePanel title={t("monitor.processes.title")} storageKey="monitor_panel_processes">
        {processes.length === 0 ? (
          <p className="text-sm text-glyvex-muted">{t("monitor.processes.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-glyvex-muted">
                  <th className="px-3 py-1.5 font-medium">PID</th>
                    <th className="px-3 py-1.5 font-medium">{t("monitor.processes.colName")}</th>
                  <th className="px-3 py-1.5 font-medium">CPU %</th>
                  <th className="px-3 py-1.5 font-medium">RAM MB</th>
                  <th className="px-3 py-1.5 font-medium">{t("monitor.processes.colThreads")}</th>
                  <th className="px-3 py-1.5 font-medium">{t("monitor.processes.colUptime")}</th>
                </tr>
              </thead>
              <tbody>
                {processes.map((p) => (
                  <tr key={p.pid} className="border-t border-glyvex-border-soft">
                    <td className="px-3 py-1.5 text-glyvex-muted">{p.pid}</td>
                    <td className="px-3 py-1.5">{p.name}</td>
                    <td className="px-3 py-1.5 text-glyvex-muted">{p.cpu_percent.toFixed(1)}</td>
                    <td className="px-3 py-1.5 text-glyvex-muted">{p.ram_rss_mb.toFixed(0)}</td>
                    <td className="px-3 py-1.5 text-glyvex-muted">{p.threads}</td>
                    <td className="px-3 py-1.5 text-glyvex-muted">{Math.round(p.uptime_s)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CollapsiblePanel>
      )}
    </div>
  );
}
