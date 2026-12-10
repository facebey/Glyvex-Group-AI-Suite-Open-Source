import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2, Save, RotateCcw, ScanSearch, Copy, Palette } from "lucide-react";
import Section from "../components/ui/Section.jsx";
import Field from "../components/ui/Field.jsx";
import BrowseButton from "../components/ui/BrowseButton.jsx";
import { pickFile, pickDirectories } from "../lib/pickPath.js";
import ChatSettings from "../components/ChatSettings.jsx";
import RuntimeSettings from "../components/RuntimeSettings.jsx";
import MetricsDisplaySettings from "../components/MetricsDisplaySettings.jsx";
import MetricsExportSettings from "../components/MetricsExportSettings.jsx";
import CloudPricingSettings from "../components/CloudPricingSettings.jsx";
import AgentBridgeSettings from "../components/AgentBridgeSettings.jsx";
import BrandSettings from "../components/BrandSettings.jsx";
import { CONFIG_SAVED_EVENT, PRESETS } from "../lib/metricsDisplay.js";
import { useTranslation } from "react-i18next";
import { formInputClasses as inputClasses } from "../lib/styles.js";
import { applyTheme, getStoredTheme, THEME_CHANGED_EVENT, THEME_LIST_CHANGED_EVENT } from "../lib/theme.js";
import { describeDegraded, hardwareToConfigFields, snapshotLines } from "../lib/hardware.js";

// Los ejemplos de ruta siguen al SO: la app es Windows-first y ver rutas de
// Linux en Windows (o al revés) confunde a quien configura por primera vez.
const IS_WINDOWS =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
const PATH_EXAMPLES = IS_WINDOWS
  ? {
      llama_server: "C:\\llama.cpp\\llama-server.exe",
      ollama: "C:\\Users\\<user>\\AppData\\Local\\Programs\\Ollama\\ollama.exe",
      lm_studio: "C:\\Users\\<user>\\AppData\\Local\\Programs\\LM Studio\\LM Studio.exe",
      model_dir: "C:\\LLM\\models",
    }
  : {
      llama_server: "/opt/llama.cpp/build/bin/llama-server",
      ollama: "/usr/local/bin/ollama",
      lm_studio: "/opt/lmstudio/lm-studio",
      model_dir: "~/models",
    };

const EMPTY_CONFIG = {
  app: { port: 7981, theme: "dark", language: "es" },
  hardware: { gpu_model: "", vram_gb: 0, ram_gb: 0, cpu_model: "", cpu_cores: 0 },
  backends: {
    llama_server: { binary_path: "", default_port: 8080, enabled: true },
    ollama: { binary_path: "", default_port: 11434, enabled: false },
    lm_studio: { binary_path: "", default_port: 1234, enabled: false },
    unsloth: { python_env: "", enabled: false },
  },
  model_dirs: [],
  last_used_model: null,
  auto_start_last: false,
  attachments: {
    max_file_mb: 16,
    max_files_per_message: 10,
    max_text_chars: 50000,
    image_tokens_estimate: 1024,
  },
  tools: {
    search_provider: "ddgs",
    region: "wt-wt",
    searxng_url: "http://127.0.0.1:8888",
    max_results: 5,
    fetch_max_chars: 8000,
    max_rounds: 5,
    allow_private_hosts: false,
  },
  stt: {
    engine: "auto",
    language: "es-AR",
    whisper_model: "base",
    whisper_device: "auto",
    whisper_compute_type: "int8",
    whisper_language: "",
  },
  display: { preset: "default", hidden: PRESETS.default },
  exports: {
    prometheus_enabled: false,
    prometheus_token: "",
    influx: { enabled: false, version: "v2", url: "http://127.0.0.1:8086" },
  },
  agent_bridge: { enabled: false },
  mcp_server: { enabled: true },
  // G3 guard de red (netguard.py): default OFF — la Suite solo conecta servidores
  // de tu red. El maestro abre la puerta y cada sub-toggle habilita SOLO ese
  // módulo (decisión de consolidación de motores 2026-12-02), ver Config → Red.
  network: {
    allow_external_endpoints: false,
    allow_external_chat: false,
    allow_external_benchmark: false,
    allow_external_launcher: false,
  },
};

/** Avisa a las páginas abiertas (Monitor, Chat, Launcher) que la config cambió. */
function notifyConfigSaved(data) {
  window.dispatchEvent(new CustomEvent(CONFIG_SAVED_EVENT, { detail: data }));
}

/**
 * Lee un stream SSE emitido por POST /api/models/scan.
 *
 * No usamos `new EventSource(...)` porque EventSource solo soporta GET
 * nativo en el browser, y este endpoint es POST (dispara el scan). En su
 * lugar leemos el body del fetch como stream y parseamos manualmente los
 * bloques "data: {...}\n\n", que es el mismo formato que EventSource
 * consumiría. `onEvent` se llama por cada evento parseado.
 *
 * Se envía la lista de directorios que hay en el panel en este momento
 * (aun sin guardar): el backend escanea esa lista, así no hace falta
 * guardar la config antes de escanear.
 */
async function consumeScanStream(modelDirs, signal, onEvent) {
  const res = await fetch("/api/models/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_dirs: modelDirs }),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error("scan_failed");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const line = rawEvent.split("\n").find((l) => l.startsWith("data:"));
      if (line) {
        try {
          onEvent(JSON.parse(line.slice(5).trim()));
        } catch {
          // Evento malformado: se ignora, no debe cortar el stream.
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}

export default function Config() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [config, setConfig] = useState(EMPTY_CONFIG);
  // Temas externos detectados (carpetas con .css en data/themes/):
  // aparecen en el select junto a los 5 internos, sin reiniciar.
  const [externalThemes, setExternalThemes] = useState([]);
  const [newDir, setNewDir] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(null); // último evento "scanning"
  const [scanSummary, setScanSummary] = useState(null); // evento "complete"
  const scanAbortRef = useRef(null);

  // M6 / A2: foto de hardware detectado (solo lectura). Se carga al montar y
  // solo se refresca con el botón explícito (?refresh=1); nunca re-sondea al
  // guardar/cargar la config para no repetir sondas costosas sin pedido.
  const [hwSnapshot, setHwSnapshot] = useState(null);
  const [hwBusy, setHwBusy] = useState(false);
  const [hwError, setHwError] = useState(false);

  // Cleanup: si el componente se desmonta mientras hay un scan en curso,
  // se aborta el fetch en progreso para no dejar el stream colgado.
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  async function handleScan() {
    setScanning(true);
    setScanProgress(null);
    setScanSummary(null);
    setMessage(null);

    const controller = new AbortController();
    scanAbortRef.current = controller;

    try {
      await consumeScanStream(config.model_dirs || [], controller.signal, (event) => {
        if (event.status === "complete") {
          setScanSummary(event);
        } else {
          setScanProgress(event);
        }
      });
    } catch (err) {
      if (err.name !== "AbortError") {
        setMessage({ type: "error", text: t("config.scanError") });
      }
    } finally {
      setScanning(false);
      scanAbortRef.current = null;
    }
  }

  async function loadHardware(force = false) {
    setHwBusy(true);
    setHwError(false);
    try {
      const res = await fetch(`/api/hardware${force ? "?refresh=true" : ""}`);
      if (!res.ok) throw new Error(`hardware ${res.status}`);
      setHwSnapshot(await res.json());
    } catch {
      setHwError(true);
    } finally {
      setHwBusy(false);
    }
  }

  // La foto se toma una sola vez al montar (sale del cache TTL del backend);
  // "Volver a detectar" es la única vía que fuerza sondas nuevas.
  useEffect(() => {
    loadHardware();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadThemes = () =>
      fetch("/api/themes")
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled) setExternalThemes(d.themes ?? []);
        })
        .catch(() => {});
    loadThemes();
    // Tema recién creado en el Estudio (TH-3): refrescar para que aparezca
    // en el optgroup y pueda seleccionarse.
    window.addEventListener(THEME_LIST_CHANGED_EVENT, loadThemes);
    return () => {
      cancelled = true;
      window.removeEventListener(THEME_LIST_CHANGED_EVENT, loadThemes);
    };
  }, []);

  // Mantener el <select> de tema sincronizado con el botón de ciclo del header.
  useEffect(() => {
    const onTheme = (e) =>
      setConfig((prev) => (prev?.app ? { ...prev, app: { ...prev.app, theme: e.detail } } : prev));
    window.addEventListener(THEME_CHANGED_EVENT, onTheme);
    return () => window.removeEventListener(THEME_CHANGED_EVENT, onTheme);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/config")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        setConfig((prev) => {
          const merged = { ...prev, ...data };
          merged.app = { ...merged.app, theme: getStoredTheme() };
          return merged;
        });
      })
      .catch(() => {
        if (!cancelled) setMessage({ type: "error", text: t("config.loadError") });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function updateBackend(name, patch) {
    setConfig((prev) => ({
      ...prev,
      backends: {
        ...prev.backends,
        [name]: { ...prev.backends[name], ...patch },
      },
    }));
  }

  function addModelDir() {
    const dir = newDir.trim();
    if (!dir) return;
    if (config.model_dirs.includes(dir)) {
      setNewDir("");
      return;
    }
    setConfig((prev) => ({ ...prev, model_dirs: [...prev.model_dirs, dir] }));
    setNewDir("");
  }

  function removeModelDir(dir) {
    setConfig((prev) => ({
      ...prev,
      model_dirs: prev.model_dirs.filter((d) => d !== dir),
    }));
  }

  async function handleSave() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error("save_failed");
      const data = await res.json();
      setConfig((prev) => ({ ...prev, ...data }));
      notifyConfigSaved(data);
      setMessage({ type: "success", text: t("config.saved") });
    } catch {
      setMessage({ type: "error", text: t("config.saveError") });
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/config/reset", { method: "POST" });
      if (!res.ok) throw new Error("reset_failed");
      const data = await res.json();
      setConfig(data);
      notifyConfigSaved(data);
      setMessage({ type: "success", text: t("config.restored") });
    } catch {
      setMessage({ type: "error", text: t("config.restoreError") });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-glyvex-bg-muted text-sm">{t("config.loading")}</p>;
  }

  // PUB-10: antes max-w-3xl sin centrar: dentro del main (1600px) quedaba una
  // columna angosta a la izquierda y media pantalla vacía en monitores anchos.
  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t("config.title")}</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={saving}
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card disabled:opacity-50"
          >
            <RotateCcw size={16} />
            {t("config.reset")}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm bg-glyvex-accent text-white hover:bg-glyvex-accent/90 disabled:opacity-50"
          >
            <Save size={16} />
            {t("config.save")}
          </button>
        </div>
      </div>

      {message && (
        <p
          className={
            message.type === "success"
              ? "text-sm text-emerald-400"
              : "text-sm text-red-400"
          }
        >
          {message.text}
        </p>
      )}

      <Section title={t("config.backends.section")}>
        {/* G3 rodaja 1: jerarquía explícita de motores (g3-motor-hierarchy.md §2.2) */}
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-glyvex-text">{t("config.backends.recommendedEngine")}</span>
          <span className="px-2 py-0.5 rounded border border-emerald-500/40 text-emerald-300 bg-emerald-500/10 text-[11px] font-medium">
            {t("config.backendRecommendedBadge")}
          </span>
        </div>
        <Field label={t("config.backends.binaryPath", { name: "llama-server" })}>
          <div className="flex gap-2">
            <input
              className={inputClasses}
              value={config.backends.llama_server.binary_path}
              onChange={(e) => updateBackend("llama_server", { binary_path: e.target.value })}
              placeholder={PATH_EXAMPLES.llama_server}
            />
            <BrowseButton label={t("config.browseFile")} onBrowse={async () => {
              const p = await pickFile();
              if (p) updateBackend("llama_server", { binary_path: p });
            }} />
          </div>
        </Field>
        <Field label={t("config.backends.binaryPath", { name: "Ollama" })} hint={t("config.backendDeprecatedNote")}>
          <div className="flex gap-2">
            <input
              className={inputClasses}
              value={config.backends.ollama.binary_path}
              onChange={(e) => updateBackend("ollama", { binary_path: e.target.value })}
              placeholder={PATH_EXAMPLES.ollama}
            />
            <BrowseButton label={t("config.browseFile")} onBrowse={async () => {
              const p = await pickFile();
              if (p) updateBackend("ollama", { binary_path: p });
            }} />
          </div>
        </Field>
        <Field label={t("config.backends.binaryPath", { name: "LM Studio" })} hint={t("config.backendDeprecatedNote")}>
          <div className="flex gap-2">
            <input
              className={inputClasses}
              value={config.backends.lm_studio.binary_path}
              onChange={(e) => updateBackend("lm_studio", { binary_path: e.target.value })}
              placeholder={PATH_EXAMPLES.lm_studio}
            />
            <BrowseButton label={t("config.browseFile")} onBrowse={async () => {
              const p = await pickFile();
              if (p) updateBackend("lm_studio", { binary_path: p });
            }} />
          </div>
        </Field>
        <p className="text-xs text-glyvex-muted/70">{t("config.backendStrataNote")}</p>
      </Section>

      <RuntimeSettings expertBinary={config.backends.llama_server.binary_path} />

      <Section title={t("config.modelDirs.section")}>
        <div className="flex gap-2">
          <input
            className={inputClasses}
            value={newDir}
            onChange={(e) => setNewDir(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addModelDir()}
            placeholder={PATH_EXAMPLES.model_dir}
          />
          <button
            type="button"
            onClick={addModelDir}
            className="flex items-center gap-1 px-3 py-2 rounded-md text-sm bg-glyvex-accent text-white hover:bg-glyvex-accent/90 shrink-0"
          >
            <Plus size={16} />
            {t("config.modelDirs.add")}
          </button>
          <BrowseButton label={t("config.browseDirs")} onBrowse={async () => {
            const dirs = await pickDirectories();
            if (!dirs) return;
            const list = Array.isArray(dirs) ? dirs : [dirs];
            setConfig((prev) => ({
              ...prev,
              model_dirs: [...prev.model_dirs, ...list.filter((d) => !prev.model_dirs.includes(d))],
            }));
          }} />
        </div>
        {config.model_dirs.length === 0 ? (
          <p className="text-sm text-glyvex-muted">{t("config.modelDirs.empty")}</p>
        ) : (
          <ul className="space-y-2">
            {config.model_dirs.map((dir) => (
              <li
                key={dir}
                className="flex items-center justify-between bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-3 py-2 text-sm"
              >
                <span className="truncate">{dir}</span>
                <button
                  type="button"
                  onClick={() => removeModelDir(dir)}
                  className="text-glyvex-muted hover:text-red-400 shrink-0 ml-3"
                  aria-label={t("config.modelDirs.removeAria", { dir })}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="border-t border-glyvex-border-soft pt-4 space-y-3">
          <button
            type="button"
            onClick={handleScan}
            disabled={scanning || config.model_dirs.length === 0}
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm bg-glyvex-accent text-white hover:bg-glyvex-accent/90 disabled:opacity-50"
          >
            <ScanSearch size={16} className={scanning ? "animate-pulse" : ""} />
            {scanning ? t("config.modelDirs.scanning") : t("config.modelDirs.scan")}
          </button>

          {scanning && scanProgress && (
            <p className="text-sm text-glyvex-muted">
              {t("config.modelDirs.progress", { dir: scanProgress.dir, found: scanProgress.found, total: scanProgress.total_so_far })}
            </p>
          )}

          {!scanning && scanSummary && (
            <p className="text-sm text-emerald-400">
              {t("config.modelDirs.summary", { total: scanSummary.total, new: scanSummary.new, removed: scanSummary.removed, duration: scanSummary.duration_s })}
            </p>
          )}
        </div>
      </Section>

      <ChatSettings config={config} onChange={setConfig} />

      <Section title={t("config.hardware.section")}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="GPU">
            <input
              className={inputClasses}
              value={config.hardware.gpu_model}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  hardware: { ...prev.hardware, gpu_model: e.target.value },
                }))
              }
              placeholder="RTX 3090"
            />
          </Field>
          <Field label="VRAM (GB)">
            <input
              type="number"
              className={inputClasses}
              value={config.hardware.vram_gb}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  hardware: { ...prev.hardware, vram_gb: Number(e.target.value) },
                }))
              }
            />
          </Field>
          <Field label="CPU">
            <input
              className={inputClasses}
              value={config.hardware.cpu_model}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  hardware: { ...prev.hardware, cpu_model: e.target.value },
                }))
              }
              placeholder="i9-12900K"
            />
          </Field>
          <Field label="RAM (GB)">
            <input
              type="number"
              className={inputClasses}
              value={config.hardware.ram_gb}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  hardware: { ...prev.hardware, ram_gb: Number(e.target.value) },
                }))
              }
            />
          </Field>
          <Field label={t("config.hardware.cpuCores")}>
            <input
              type="number"
              className={inputClasses}
              value={config.hardware.cpu_cores}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  hardware: { ...prev.hardware, cpu_cores: Number(e.target.value) },
                }))
              }
            />
          </Field>
        </div>

        {/* M6 / A2: foto detectada (solo lectura) junto a los campos manuales.
            El fetch falla solo si el backend no expone /api/hardware; en ese
            caso el bloque no se muestra y la sección manual queda intacta. */}
        {(hwSnapshot || hwBusy) && (
          <div className="mt-4 rounded-md border border-glyvex-border-soft bg-glyvex-veil p-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-glyvex-text">
                {t("hardware.autoTitle")}
              </h3>
              <div className="flex items-center gap-2">
                {hwSnapshot && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        hardware: { ...prev.hardware, ...hardwareToConfigFields(hwSnapshot) },
                      }))
                    }
                    className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card"
                  >
                    <Copy size={16} />
                    {t("hardware.copyToFields")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => loadHardware(true)}
                  disabled={hwBusy}
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card disabled:opacity-50"
                >
                  <RotateCcw size={16} className={hwBusy ? "animate-spin" : ""} />
                  {hwBusy ? t("hardware.detecting") : t("hardware.redetect")}
                </button>
              </div>
            </div>

            {hwSnapshot && (
              <>
                <dl className="mt-2 space-y-1">
                  {snapshotLines(hwSnapshot, t).map((line, i) => (
                    <div key={i} className="flex gap-2 text-sm">
                      <dt className="w-14 shrink-0 text-glyvex-muted">{line.label}</dt>
                      <dd className="text-glyvex-text">{line.value}</dd>
                    </div>
                  ))}
                </dl>
                {describeDegraded(hwSnapshot.degraded, t).length > 0 && (
                  <ul className="mt-2 space-y-0.5">
                    {describeDegraded(hwSnapshot.degraded, t).map((msg, i) => (
                      <li key={i} className="text-xs text-amber-400">{msg}</li>
                    ))}
                  </ul>
                )}
                {hwSnapshot.detected_at && (
                  <p className="mt-2 text-xs text-glyvex-muted">
                    {t("hardware.detectedAt", {
                      when: new Date(hwSnapshot.detected_at).toLocaleString(),
                    })}
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {hwError && (
          <p className="mt-3 text-sm text-amber-400">{t("hardware.detectError")}</p>
        )}
      </Section>

      <Section title={t("config.appPrefs.section")}>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("config.appPrefs.port")}>
            <input
              type="number"
              className={inputClasses}
              value={config.app.port}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  app: { ...prev.app, port: Number(e.target.value) },
                }))
              }
            />
          </Field>
          <Field label={t("config.appPrefs.theme")}>
            <select
              className={inputClasses}
              value={config.app.theme}
              onChange={(e) => {
                applyTheme(e.target.value);
                setConfig((prev) => ({
                  ...prev,
                  app: { ...prev.app, theme: e.target.value },
                }));
              }}
            >
              <option value="dark">{t("config.appPrefs.themeDark")}</option>
              <option value="light">{t("config.appPrefs.themeLight")}</option>
              <option value="carbon">{t("config.appPrefs.themeCarbon")}</option>
              <option value="metallic">{t("config.appPrefs.themeMetallic")}</option>
              <option value="matrix">{t("config.appPrefs.themeMatrix")}</option>
              <optgroup label={t("config.appPrefs.themeExternalGroup")}>
                {externalThemes.length === 0 ? (
                  <option value="none" disabled>
                    {t("config.appPrefs.themeExternalNone")}
                  </option>
                ) : (
                  externalThemes.map((x) => (
                    <option key={x.name} value={x.name}>
                      {x.name}
                    </option>
                  ))
                )}
              </optgroup>
            </select>
            <p className="mt-1 text-xs text-glyvex-muted-2">
              {t("config.appPrefs.themeExternalHint")}
            </p>
            <button
              type="button"
              onClick={() => navigate("/themes")}
              className="mt-2 inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-glyvex-accent hover:text-glyvex-text"
            >
              <Palette className="h-4 w-4" />
              {t("config.appPrefs.themeStudio")}
            </button>
          </Field>
        </div>
      </Section>

      <BrandSettings />

      <Section title={t("config.network.section")}>
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={Boolean(config.network?.allow_external_endpoints)}
            onChange={(e) =>
              setConfig((prev) => ({
                ...prev,
                network: { ...prev.network, allow_external_endpoints: e.target.checked },
              }))
            }
          />
          <span>
            <span className="text-sm font-medium text-glyvex-text">{t("config.network.allowExternal")}</span>
            <p className="text-xs text-glyvex-muted">{t("config.network.allowExternalHint")}</p>
          </span>
        </label>
        {Boolean(config.network?.allow_external_endpoints) && (
          <div className="ml-6 mt-2 space-y-2 border-l border-glyvex-border-soft pl-4">
            <p className="text-xs text-glyvex-muted">{t("config.network.modulesIntro")}</p>
            {["chat", "benchmark", "launcher"].map((mod) => (
              <label key={mod} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={Boolean(config.network?.[`allow_external_${mod}`])}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      network: { ...prev.network, [`allow_external_${mod}`]: e.target.checked },
                    }))
                  }
                />
                <span>
                  <span className="text-sm font-medium text-glyvex-text">
                    {t(`config.network.module.${mod}.label`)}
                  </span>
                  <p className="text-xs text-glyvex-muted">{t(`config.network.module.${mod}.hint`)}</p>
                </span>
              </label>
            ))}
          </div>
        )}
        <p className="text-xs text-glyvex-muted/70">{t("config.network.localNote")}</p>
      </Section>

      <MetricsDisplaySettings
        display={config.display}
        onChange={(display) => setConfig((prev) => ({ ...prev, display }))}
      />

      <MetricsExportSettings
        exportsConfig={config.exports}
        port={config.app?.port}
        onChange={(exportsConfig) => setConfig((prev) => ({ ...prev, exports: exportsConfig }))}
      />

      <CloudPricingSettings
        pricing={config.cloud_pricing}
        onChange={(cloud_pricing) => setConfig((prev) => ({ ...prev, cloud_pricing }))}
      />

      <AgentBridgeSettings
        bridgeConfig={config.agent_bridge}
        onChange={(agent_bridge) => setConfig((prev) => ({ ...prev, agent_bridge }))}
        mcpConfig={config.mcp_server}
        onMcpChange={(mcp_server) => setConfig((prev) => ({ ...prev, mcp_server }))}
      />
    </div>
  );
}
