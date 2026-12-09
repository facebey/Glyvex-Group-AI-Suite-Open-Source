// frontend/src/pages/Launcher.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Eye,
  Search,
  ArrowUpDown,
  Play,
  Square,
  RotateCw,
  Save,
  Cpu,
  Download,
  Gauge as GaugeIcon,
  Sliders,
  SlidersHorizontal,
  Settings,
  Puzzle,
  BrainCircuit,
  Server,
  LayoutGrid,
  List as ListIcon,
  ChevronDown,
  ChevronRight,
  Trash2,
  Terminal,
  Copy,
  Check,
  Loader2,
  Waves,
  MemoryStick,
  Flag,
  Database,
  ExternalLink,
  Bot,
  Wand2,
  FileCode,
  Image as ImageIcon,
  AudioLines,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useLlmStream } from "../hooks/useLlmStream.js";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useDisplay, CONFIG_SAVED_EVENT } from "../lib/metricsDisplay.js";
import { useNetworkModules } from "../lib/networkModules.js";
import { useTranslation } from "react-i18next";
import CollapsiblePanel from "../components/ui/CollapsiblePanel.jsx";
import BrowseButton from "../components/ui/BrowseButton.jsx";
import { pickFile } from "../lib/pickPath.js";
import { accelFlavorLabel } from "../lib/runtimeSize.js";
import {
  NGRAM_DEFAULTS,
  NGRAM_FIELD_FLAGS,
  SPEC_MODES,
  defaultSpecMode,
  isDraftMode,
  isNgramMode,
  migrateLegacySpecFields,
  ngramFieldsForMode,
  specModeWarningKey,
  specRequiresDraftFile,
  specTypeForDraftFilename,
} from "../lib/specModes.js";
import {
  TEMPLATE_FLAG_TERMS,
  TEMPLATE_FLAGS,
  embeddedTemplate,
  flagState,
  templateHighlightSegments,
} from "../lib/chatTemplate.js";
import {
  resolveVisionTemplate,
  templateVisionIntent,
  visionIntentFromState,
} from "../lib/visionRelink.js";
import { fetchDetectedEngines, resolveDetectionCards } from "../lib/detectEngines.js";

// Espejo de SAMPLING_PRESETS de backend/launcher.py. Vive acá para poder
// previsualizar los valores sin round-trip; si cambian en el backend, hay
// que actualizarlos también acá (o pedirlos a /api/launcher/sampling-presets).
// "instruct" se queda en penalties moderados por medida (A/B 2026-11-22 sobre
// Qwen3.8-27B, código juzgado con ast.parse): presence >= 1.5 combinado con
// repeat >= 1.1 dio 2/12 y 1/12 correctos contra 38/60 de la banda
// presence <= 0,3. El detalle con los números está en el comentario de
// backend/launcher.py.
const SAMPLING_PRESETS = {
  thinking: {
    temperature: 1.0,
    top_p: 0.95,
    top_k: 20,
    min_p: 0.0,
    presence_penalty: 0.0,
    repeat_penalty: 1.0,
  },
  instruct: {
    temperature: 0.7,
    top_p: 0.80,
    top_k: 20,
    min_p: 0.0,
    presence_penalty: 0.3,
    repeat_penalty: 1.1,
  },
};

const GGUF_FILTERS = [{ name: "GGUF", extensions: ["gguf"] }];

const SAMPLING_PRESET_LABELS = {
  auto: "🤖 Auto (modelo)",
  thinking: "🧠 Thinking",
  instruct: "💬 Instruct",
  custom: "⚙️ Custom",
};

const DEFAULT_LAUNCH_CONFIG = {
  backend: "llama_server",
  n_ctx: 65536,
  // 2048 (default de llama.cpp) rinde bastante más en prompt processing
  // que 512 en GPUs anchas (medido: pp2048 ~1400 t/s con batch 2048).
  n_batch: 2048,
  n_ubatch: 512,
  n_gpu_layers: -1,
  // 0 = todo en GPU (no se emite --n-cpu-moe). >0 mueve esas capas de
  // expertos a la CPU (modelos MoE que no caben en VRAM).
  n_cpu_moe: 0,
  // Caché en GPU (MiB) de los expertos MoE "hot" cuando n_cpu_moe > 0.
  // 0 = no se emite --moe-cache-mib: los expertos quedan solo en RAM.
  moe_cache_mib: 0,
  gpu_mode: "gpu_only",
  // q8_0 por default: casi calidad f16 a mitad de su VRAM; q4_0 queda
  // disponible en el select para perfiles de VRAM justa.
  cache_type_k: "q8_0",
  cache_type_v: "q8_0",
  flash_attn: true,
  load_mode: "auto",
  // -- Especulación multi-modo (LL-4 U4) --------------------------------
  // Selector 1:1 con --spec-type del binario (ver lib/specModes.js).
  // "none" = sin especulación: el mismo comportamiento que las configs
  // viejas sin campos MTP. Templates/configs guardados con los campos
  // viejos se normalizan con migrateLegacySpecFields al aplicarlos.
  spec_type: "none",
  // Archivo .gguf del draft para los modos draft. Reemplaza al viejo
  // mtp_draft_model. draft-mtp con cabeza embebida NO lo necesita.
  draft_model: "",
  mtp_embedded: false,
  // null = default según el modo (draft-mtp: 1, demás modos draft: 5),
  // resuelto por el backend. Medido en Qwen4: drafts largos casi no se
  // aceptan con cabeza MTP embebida y cuestan velocidad.
  n_draft: null,
  // Pisos de la especulación. null = no emitir (default de la build:
  // p-min 0.00 = acepta tokens del draft sin piso de confianza).
  n_draft_min: null,
  p_draft_min: null,
  // q8_0 ahorra ~50% de VRAM del draft vs el default f16 de llama-server,
  // con aceptación prácticamente idéntica. "" = no pasar el flag.
  cache_type_k_draft: "q8_0",
  cache_type_v_draft: "q8_0",
  // Modos ngram: null = no emitir el flag -> defaults del binario (se
  // muestran como placeholder desde NGRAM_DEFAULTS en lib/specModes.js).
  ngram_size_n: null,
  ngram_size_m: null,
  ngram_min_hits: null,
  ngram_n_min: null,
  ngram_n_max: null,
  ngram_n_match: null,
  mmproj_path: "",
  lora_path: "",
  lora_scale: 1.0,
  thinking_enabled: false,
  budget_tokens: 8192,
  sampling_preset: "instruct",
  temperature: 0.7,
  top_p: 0.80,
  top_k: 20,
  min_p: 0.0,
  presence_penalty: 0.3,
  repeat_penalty: 1.1,
  rope_freq_base: 0,
  rope_scaling_type: "none",
  yarn_ext_factor: -1,
  numa: false,
  no_kv_offload: false,
  cache_reuse: 0,
  grp_attn_n: 1,
  grp_attn_w: 512,
  jinja: true,
  reasoning_effort: "none",
  // -- Checkpoints de contexto y memoria (build 11003+) ----------------
  // Cada checkpoint cuesta ~150 MiB de VRAM (estado recurrente SSM).
  // Defaults de la build: 32 / 8192 -> hasta 16 en un ctx de 128k (~2.4 GiB).
  ctx_checkpoints: 8,
  checkpoint_min_step: 16384,
  // Prompt cache en RAM del sistema (no VRAM). 0 = desactivado.
  cache_ram_mib: 8192,
  // Margen de VRAM a reservar por dispositivo (0 = off).
  fit_target_mib: 0,
  no_reasoning_preserve: false,
  kv_unified: false,
  // -- VRAM / multi-modelo (build 11009) --------------------------------
  kv_unified_per_slot: 0,
  sleep_idle_seconds: 0,
  warmup: true,
  lazy_mode: "auto",
  // EXP-UI: canal experimental del backend (LaunchConfig.extra_args). Flags de
  // llama.cpp que la Suite NO modela, p. ej. --ple (tablas engram alternativas)
  // o --override-tensor. Viaja como lista de tokens; las reglas las valida el
  // backend (solo long-flags, máx. 20 tokens, flags reservados -> 422). Vacío
  // [] = el builder no emite nada extra (comportamiento idéntico a 0.18.0).
  extra_args: [],
  // Token budget nativo del server para el reasoning (-1 = sin límite).
  reasoning_budget: -1,
  // -- Chat template override (CHAT-TPL-FLAG) ---------------------------
  // Jinja propio que reemplaza el chat template embebido del modelo: null =
  // no se manda nada y el modelo usa su template (casi siempre lo correcto).
  // El backend materializa el texto en data/chat_templates/ y lanza con
  // --chat-template-file. "" en la UI significa "sin override" y se normaliza
  // a null en el payload (un string vacío sería un 422).
  chat_template_text: null,
  // -- P1.5: toggles por flag -------------------------------------------
  // fit = "ajusta los args sin fijar a la VRAM" (default on en la build;
  // OFF envía --fit off explícito, porque faltar el flag deja el default on).
  fit: true,
  // Modo automático (F4): comando estricto, solo modelo + puerto.
  auto_mode: false,
  host: "127.0.0.1",
  port: 8080,
  n_threads: -1,
  n_parallel: 1,
  api_key: "",
  log_file: "data/logs/llama-server.log",
};

// P1.5: un toggle por grupo de flags. OFF = el payload envía null = el
// builder no emite el flag = llama.cpp usa su default de build (permite
// benchmarks default-vs-fijado). `flag` es el que se chequea contra la
// disponibilidad del probe (/backend-info): ausente -> griseado.
const TOGGLE_GROUPS = {
  n_ctx: { flag: "--ctx-size", fields: ["n_ctx"] },
  n_batch: { flag: "--batch-size", fields: ["n_batch"] },
  // Extensión del alcance P1.5 (2026-09-20).
  n_ubatch: { flag: "--ubatch-size", fields: ["n_ubatch"] },
  cache_type_k: { flag: "--cache-type-k", fields: ["cache_type_k"] },
  cache_type_v: { flag: "--cache-type-v", fields: ["cache_type_v"] },
  mmproj: { flag: "--mmproj", fields: ["mmproj_path"] },
  rope: { flag: "--rope-scaling", fields: ["rope_scaling_type", "rope_freq_base", "yarn_ext_factor"] },
  cache_reuse: { flag: "--cache-reuse", fields: ["cache_reuse"] },
  grp_attn: { flag: "--grp-attn-n", fields: ["grp_attn_n", "grp_attn_w"] },
  cache_ram: { flag: "--cache-ram", fields: ["cache_ram_mib"] },
  fit: { flag: "--fit", fields: ["fit"] },
  fit_target: { flag: "--fit-target", fields: ["fit_target_mib"] },
  checkpoint_min_step: { flag: "--checkpoint-min-step", fields: ["checkpoint_min_step"] },
  ctx_checkpoints: { flag: "--ctx-checkpoints", fields: ["ctx_checkpoints"] },
  n_parallel: { flag: "--parallel", fields: ["n_parallel"] },
  n_threads: { flag: "--threads", fields: ["n_threads"] },
};

const DEFAULT_TOGGLES = Object.fromEntries(Object.keys(TOGGLE_GROUPS).map((k) => [k, true]));

// CHAT-TPL-FLAG: "" o espacios sueltos en la UI = sin override: el backend
// espera null (un string en blanco es un 422 del validador). Se normaliza
// igual en launch y preview para que mover el editor nunca rompa el preview.
function normalizeChatTemplateText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// La config serializada de un proceso vivo trae null justo donde el toggle
// estaba OFF: se deduce el estado para restaurarlo al re-montar. Excepción:
// fit, cuyo OFF se serializa como false (no null) porque --fit es on|off y
// el default de la build es 'on' (faltar el flag no lo apaga).
function togglesFromConfig(cfg) {
  const out = {};
  for (const [id, group] of Object.entries(TOGGLE_GROUPS)) {
    const known = group.fields.filter((f) => f in cfg);
    if (known.length === 0) continue;
    if (id === "fit") {
      out[id] = cfg.fit !== false;
      continue;
    }
    out[id] = !known.some((f) => cfg[f] === null);
  }
  return out;
}

// Textos del panel de módulos para cada modo/campo de especulación: son
// claves i18n bajo launcher.* (definidas en es.json y en.json en espejo).
const DRAFT_HINT_KEYS = {
  "draft-mtp": "specDraftHintDraftMtp",
  "draft-dflash": "specDraftHintDraftDflash",
  "draft-simple": "specDraftHintDraftSimple",
  "draft-eagle3": "specDraftHintDraftEagle3",
};
const NGRAM_HINT_KEYS = {
  ngram_size_n: "ngramSizeNHint",
  ngram_size_m: "ngramSizeMHint",
  ngram_min_hits: "ngramMinHitsHint",
  ngram_n_min: "ngramNMinHint",
  ngram_n_max: "ngramNMaxHint",
  ngram_n_match: "ngramNMatchHint",
};

const TEMPLATE_FIELDS = [
  // host/port: sin esto el template no conservaba el endpoint configurado
  // (al reaplicarlo volvía el default 127.0.0.1:8080).
  "host", "port",
  "auto_mode",
  "n_ctx", "n_batch", "n_ubatch", "n_gpu_layers", "n_cpu_moe", "moe_cache_mib", "gpu_mode",
  "cache_type_k", "cache_type_v", "flash_attn", "load_mode",
  "n_draft", "n_parallel", "cache_type_k_draft", "cache_type_v_draft",
  // Especulación multi-modo (LL-4 U4): el modo y la activación del draft
  // tienen que viajar con los parámetros, si no la receta reaplicada queda
  // con el draft inactivo. Los campos ngram viajan null = default del binario.
  "n_draft_min", "p_draft_min", "spec_type", "draft_model", "mtp_embedded",
  "ngram_size_n", "ngram_size_m", "ngram_min_hits",
  "ngram_n_min", "ngram_n_max", "ngram_n_match",
  // LoRA: sin lora_path la escala es inútil; juntos reproducen el launch.
  "lora_path", "lora_scale",
  // Razonamiento
  "thinking_enabled", "budget_tokens", "no_reasoning_preserve", "reasoning_budget",
  // Sampling
  "sampling_preset", "temperature", "top_p", "top_k",
  "min_p", "presence_penalty", "repeat_penalty",
  // Checkpoints / memoria (build 11003+)
  "ctx_checkpoints", "checkpoint_min_step", "cache_ram_mib",
  "fit_target_mib", "kv_unified",
  // VRAM / multi-modelo (build 11009)
  "kv_unified_per_slot", "sleep_idle_seconds", "warmup", "lazy_mode",
  // Parámetros avanzados
  "rope_freq_base", "rope_scaling_type", "yarn_ext_factor",
  "numa", "no_kv_offload", "cache_reuse",
  "grp_attn_n", "grp_attn_w", "jinja", "reasoning_effort",
  // Chat template override (CHAT-TPL-FLAG): viaja con la receta porque el
  // override es parte del lanzamiento; sin él la receta reaplicada no
  // reproduce el launch.
  "chat_template_text",
  // EXP-UI: los flags experimentales también son parte de la receta (una
  // corrida con --ple/-ot no se reproduce sin ellos).
  "extra_args",
  // Fuera a propósito: mmproj_path (lo aporta el modelo seleccionado),
  // api_key/log_file/backend (fijos, no son parte de la receta).
];

const N_CTX_PRESETS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
const N_CTX_LABELS = {
  4096: "4K",
  8192: "8K",
  16384: "16K",
  32768: "32K",
  65536: "64K",
  131072: "128K",
  262144: "256K",
};
const BUDGET_PRESETS = [1024, 4096, 8192, 16384];
// bf16 entra (está en FA_QUANTS de la build); q4_1 sale: con Flash
// Attention activado el kernel solo acepta q4_0/q4_0, q8_0/q8_0,
// f16/f16 y bf16/bf16.
const CACHE_TYPES = ["f16", "bf16", "q8_0", "q4_0"];
// Reemplaza a los viejos toggles use_mlock/use_mmap: el binario los unificó
// en --load-mode (--mlock/--no-mmap ya no existen en builds recientes).
const LOAD_MODE_OPTIONS = ["auto", "none", "mmap", "mlock", "mmap+mlock", "dio"];
const ROPE_SCALING_TYPES = ["none", "linear", "yarn"];
// Semáforo del estimador de VRAM (backend/vram_estimate.py).
const VRAM_STATE_DOT = {
  comodo: "bg-emerald-400",
  justo: "bg-amber-400",
  no_cabe: "bg-red-400",
  unknown: "bg-glyvex-veil-badge",
};

const STATE_BADGE = {
  starting: { label: "STARTING", classes: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  running: { label: "RUNNING", classes: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
  stopped: { label: "STOPPED", classes: "bg-glyvex-veil text-glyvex-muted border-glyvex-border-soft" },
  error: { label: "ERROR", classes: "bg-red-500/15 text-red-400 border-red-500/30" },
};

function wsUrlFor(path) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${path}`;
}

function Panel({ icon: Icon, title, defaultOpen = true, children }) {
  return (
    <CollapsiblePanel
      icon={Icon}
      title={title}
      storageKey={`launcher_panel_${String(title).toLowerCase().replace(/[^a-z0-9]+/g, "_")}`}
      defaultOpen={defaultOpen}
    >
      {children}
    </CollapsiblePanel>
  );
}

// CHAT-TPL-VIEW: visor del chat template embebido en el GGUF. Los badges
// muestran SOLO banderas medidas por el backend (_chat_template_flags en
// models.py, las mismas que chat.py aplica en runtime); el resaltado del
// texto es decorativo y cubre únicamente las confirmadas. Sin dato medido
// (null) no se renderiza nada: ni afirma ni niega.
function ChatTemplateViewer({ meta }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const template = embeddedTemplate(meta);
  const segments = useMemo(() => templateHighlightSegments(template, meta), [template, meta]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(template || "");
    } catch {
      // Sin permiso de portapapeles (o contexto no seguro): fallback manual.
      const ta = document.createElement("textarea");
      ta.value = template || "";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* el usuario copia a mano */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [template]);

  return (
    <Panel icon={FileCode} title={t("launcher.tplViewerTitle")} defaultOpen={false}>
      <div className="flex flex-wrap items-center gap-1.5">
        {TEMPLATE_FLAGS.map((key) => {
          const state = flagState(meta, key);
          if (state === null) return null;
          const label = TEMPLATE_FLAG_TERMS[key].terms[0];
          return (
            <span
              key={key}
              className={
                "px-2 py-0.5 rounded border text-xs font-mono " +
                (state === true
                  ? "border-glyvex-accent text-glyvex-accent bg-glyvex-accent/10"
                  : "border-glyvex-border-soft text-glyvex-muted-2")
              }
            >
              {label} {state ? "✓" : "✗"}
            </span>
          );
        })}
        {template && (
          <button
            type="button"
            onClick={copy}
            title={t("launcher.tplViewerCopy")}
            className="ml-auto flex items-center gap-1 px-2 py-1 rounded-md text-xs border border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text shrink-0"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        )}
      </div>
      <p className="text-xs text-glyvex-muted mt-2">
        {template ? t("launcher.tplViewerNote") : t("launcher.tplViewerNone")}
      </p>
      {template && (
        <>
          <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-glyvex-border-soft bg-glyvex-surface-code p-3 text-[11px] leading-relaxed text-glyvex-muted whitespace-pre-wrap break-all font-mono">
            {segments.map((seg, i) =>
              seg.hl ? (
                <span key={i} className="text-glyvex-accent font-semibold">{seg.text}</span>
              ) : (
                <span key={i}>{seg.text}</span>
              )
            )}
          </pre>
          <p className="text-[11px] text-glyvex-muted-2 mt-2">
            {t("launcher.tplViewerFlagsNote")}
          </p>
        </>
      )}
    </Panel>
  );
}

// CHAT-TPL-FLAG: override del chat template embebido del modelo. El texto se
// envía como chat_template_text; el backend lo materializa en
// data/chat_templates/ y lanza con --chat-template-file (fallback inline
// --chat-template en builds sin el flag de archivo). El prefill desde el
// template embebido es el flujo pretendido: editar sobre la base real del
// modelo en vez de escribir Jinja desde cero. Parámetro estrictamente
// avanzado: el panel solo existe en modo avanzado. Sin probe (supported=null)
// queda habilitado: filter_command protege el launch en el backend.
function ChatTemplateOverride({ cfg, updateConfig, meta, supported, build, flagHelp }) {
  const { t } = useTranslation();
  const embedded = embeddedTemplate(meta) || "";
  // La build no conoce ninguno de los dos flags: el override no puede
  // aplicarse, y mostrarlo activo sería prometer algo que filter_command va a
  // descartar igual.
  const unsupported = Boolean(
    supported && !supported.has("--chat-template-file") && !supported.has("--chat-template")
  );
  // Con --no-jinja el server no usa ningún template Jinja, ni el propio: el
  // backend respondería 422. El editor se apaga junto con ese toggle.
  const blocked = unsupported || !cfg.jinja;
  const value = cfg.chat_template_text ?? "";
  const setText = (next) => updateConfig({ chat_template_text: next.trim() === "" ? null : next });
  const textareaClasses =
    "w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-3 py-2 text-[11px] leading-relaxed " +
    "text-glyvex-text font-mono placeholder:text-glyvex-muted/60 focus:outline-none " +
    "focus:ring-2 focus:ring-glyvex-accent/60";
  const buttonClasses =
    "flex items-center gap-1 px-2 py-1 rounded-md text-xs border border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text shrink-0";
  return (
    <Panel icon={FileCode} title={t("launcher.tplOverrideTitle")} defaultOpen={false}>
      <Field
        label="chat_template_text (--chat-template-file)"
        hint={
          unsupported
            ? t("launcher.tplOverrideUnsupported", { build: build || "?" })
            : !cfg.jinja
              ? t("launcher.tplOverrideJinjaNote")
              : t("launcher.tplOverrideHint")
        }
        flagHelp={unsupported ? "" : flagHelp}
      >
        <textarea
          className={textareaClasses}
          rows={10}
          spellCheck={false}
          disabled={blocked}
          value={value}
          placeholder={t("launcher.tplOverridePlaceholder")}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setText(embedded)}
          disabled={blocked || !embedded}
          className={buttonClasses}
        >
          <FileCode size={12} />
          {t("launcher.tplOverrideFromEmbedded")}
        </button>
        <button
          type="button"
          onClick={() => setText("")}
          disabled={blocked || !value}
          className={buttonClasses}
        >
          <Check size={12} />
          {t("launcher.tplOverrideClear")}
        </button>
      </div>
      <p className="text-xs text-amber-400 mt-2">
        {t("launcher.tplOverrideWarning")}
      </p>
      <p className="text-[11px] text-glyvex-muted-2 mt-1">
        {t("launcher.tplOverrideStoredNote")}
      </p>
    </Panel>
  );
}

function Field({ label, children, hint, flagHelp }) {
  return (
    <label className="block">
      <span className="block text-sm text-glyvex-muted mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-glyvex-muted/70 mt-1">{hint}</span>}
      {flagHelp && <span className="block text-xs text-glyvex-muted/50 mt-0.5 leading-snug">{flagHelp}</span>}
    </label>
  );
}

const inputClasses =
  "w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-3 py-2 text-sm " +
  "text-glyvex-text placeholder:text-glyvex-muted/60 focus:outline-none " +
  "focus:ring-2 focus:ring-glyvex-accent/60";

// El wrapper es un <span class="flex"> (no un <label>) para poder anidarlo
// dentro de otros labels/rows sin generar HTML inválido.
// onBg: el toggle vive sobre el fondo crudo (no en una card): en metallic el
// fondo es oscuro y el label debe usar los tokens bg-text/bg-muted.
function Toggle({ label, checked, onChange, disabled = false, title, help, onBg = false }) {
  function handleToggle() {
    if (disabled) return;
    onChange(!checked);
  }

  return (
    <span
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      title={title}
      tabIndex={disabled ? -1 : 0}
      onClick={handleToggle}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleToggle(); } }}
      className={
        "block select-none " +
        (disabled ? "opacity-50 cursor-not-allowed " : "cursor-pointer ")
      }
    >
      <span
        className={
          "flex items-center gap-3 " +
          (label ? "justify-between" : "")
        }
      >
      {label && <span className={`text-sm ${onBg ? "text-glyvex-bg-text" : "text-glyvex-text"}`}>{label}</span>}
      <span
        className={
          "relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 " +
          (checked ? "bg-glyvex-accent" : "bg-glyvex-veil-strong")
        }
      >
        <span
          className={
            "inline-block h-4 w-4 transform rounded-full bg-white ring-1 ring-glyvex-border-hi transition-transform " +
            (checked ? "translate-x-4" : "translate-x-0.5")
          }
        />
      </span>
      </span>
      {help && <span className={`block text-xs leading-snug mt-1 ${onBg ? "text-glyvex-bg-muted/50" : "text-glyvex-muted/50"}`}>{help}</span>}
    </span>
  );
}

function SamplingSlider({ label, value, min, max, step, digits = 2, onChange, flagHelp }) {
  return (
    <Field label={`${label}: ${Number(value).toFixed(digits)}`} flagHelp={flagHelp}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-glyvex-accent"
      />
    </Field>
  );
}

const SORT_OPTIONS = [
  { value: "name" },
  { value: "size_gb" },
  { value: "family" },
];

// ---------------------------------------------------------------------------
// Comando de lanzamiento (preview antes de LAUNCH + argv real del proceso)
// ---------------------------------------------------------------------------

/** Cita un argumento para poder pegarlo tal cual en una shell POSIX. */
function shellQuote(arg) {
  if (arg === "") return "''";
  // Sin metacaracteres: va crudo. Con ellos: comillas simples, escapando las
  // simples internas (así el JSON de --chat-template-kwargs sobrevive).
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return "'" + arg.replace(/'/g, `'\\''`) + "'";
}

/**
 * Parte el argv en líneas legibles: el binario solo, y después cada flag con
 * su valor. Es solo presentación; el texto que se copia sale de shellQuote.
 */
function argvToLines(argv) {
  if (!argv?.length) return [];
  const lines = [{ flag: argv[0], value: null }];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("-")) {
      const next = argv[i + 1];
      if (next != null && !next.startsWith("--")) {
        lines.push({ flag: arg, value: next });
        i++;
      } else {
        lines.push({ flag: arg, value: null });
      }
    } else {
      lines.push({ flag: arg, value: null });
    }
  }
  return lines;
}

/**
 * Bloque de comando con copiar al portapapeles. `argv` es la lista cruda;
 * la api-key ya viene enmascarada por el backend (mask_command).
 */
function CommandBlock({ argv, emptyHint }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => argvToLines(argv), [argv]);
  const oneLiner = useMemo(() => (argv || []).map(shellQuote).join(" "), [argv]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(oneLiner);
    } catch {
      // Sin permiso de portapapeles (o contexto no seguro): fallback manual.
      const ta = document.createElement("textarea");
      ta.value = oneLiner;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* el usuario copia a mano */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [oneLiner]);

  if (!argv?.length) {
    return <p className="text-xs text-glyvex-muted">{emptyHint || t("commandBlock.emptyDefault")}</p>;
  }

  return (
    <div className="relative rounded-md border border-glyvex-border-soft bg-glyvex-surface-code">
      <button
        type="button"
        onClick={copy}
        title={t("commandBlock.copyTitle")}
        className="absolute top-2 right-2 z-10 flex items-center gap-1 px-2 py-1 rounded text-xs border border-glyvex-border-soft bg-glyvex-card text-glyvex-muted hover:text-glyvex-text"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {copied ? t("commandBlock.copied") : t("commandBlock.copy")}
      </button>
      {/* overflow-x-auto: en ventanas angostas el comando scrollea dentro de
          su caja en vez de estirar el panel entero. */}
      <pre className="overflow-x-auto p-3 pr-24 text-xs leading-relaxed font-mono text-glyvex-text">
        {lines.map((l, i) => (
          <div key={i} className="whitespace-pre">
            {i === 0 ? (
              <span className="text-glyvex-accent">{l.flag}</span>
            ) : (
              <>
                {"  "}
                <span className="text-sky-400">{l.flag}</span>
                {l.value != null && <span className="text-glyvex-muted"> {l.value}</span>}
              </>
            )}
          </div>
        ))}
      </pre>
    </div>
  );
}

function BackendBadge({ backend }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-glyvex-veil-disabled border border-glyvex-border-soft text-glyvex-bg-muted">
      {backend}
    </span>
  );
}

// Clase del modelo medida por el scanner (config.json / header .safetensors).
// "image", "audio" y "unknown" se marcan; un LLM normal no necesita etiqueta propia.
function KindBadge({ kind }) {
  const { t } = useTranslation();
  if (kind === "image") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-glyvex-accent/15 border border-glyvex-accent/30 text-glyvex-accent">
        <ImageIcon size={12} className="mr-1" />
        {t("modelTable.kind.image")}
      </span>
    );
  }
  if (kind === "audio") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-glyvex-accent/15 border border-glyvex-accent/30 text-glyvex-accent">
        <AudioLines size={12} className="mr-1" />
        {t("modelTable.kind.audio")}
      </span>
    );
  }
  if (kind === "unknown") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-glyvex-veil-disabled border border-glyvex-border-soft text-glyvex-bg-muted">
        {t("modelTable.kind.unknown")}
      </span>
    );
  }
  return <span className="text-glyvex-bg-muted">{t("modelTable.kind.llm")}</span>;
}

function ModelTable({ modelList, selectedId, onSelect }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [familyFilter, setFamilyFilter] = useState("all");
  const [quantFilter, setQuantFilter] = useState("all");
  const [backendFilter, setBackendFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [sortDir, setSortDir] = useState("asc");

  const families = useMemo(
    () => [...new Set(modelList.map((m) => m.family).filter(Boolean))].sort(),
    [modelList]
  );
  const quantizations = useMemo(
    () => [...new Set(modelList.map((m) => m.quantization).filter(Boolean))].sort(),
    [modelList]
  );
  const backends = useMemo(
    () => [...new Set(modelList.flatMap((m) => m.compatible_backends))].sort(),
    [modelList]
  );
  // El filtro de tipo solo ofrece las clases que realmente hay en el
  // inventario: si no hay modelos de imagen, no se muestra esa opción.
  const kinds = useMemo(
    () => [...new Set(modelList.map((m) => m.model_kind || "llm"))].sort(),
    [modelList]
  );
  // Con un inventario 100% LLM la columna de tipo no aporta nada: solo aparece
  // si el scanner encontró modelos que NO son LLM.
  const showKindColumn = kinds.some((k) => k !== "llm");

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    let result = modelList.filter((m) => {
      if (query && !m.name.toLowerCase().includes(query)) return false;
      if (familyFilter !== "all" && m.family !== familyFilter) return false;
      if (quantFilter !== "all" && m.quantization !== quantFilter) return false;
      if (backendFilter !== "all" && !m.compatible_backends.includes(backendFilter)) return false;
      if (kindFilter !== "all" && (m.model_kind || "llm") !== kindFilter) return false;
      return true;
    });
    result = [...result].sort((a, b) => {
      let cmp = 0;
      if (sortBy === "size_gb") { cmp = a.size_gb - b.size_gb; }
      else {
        const av = (a[sortBy] || "").toString().toLowerCase();
        const bv = (b[sortBy] || "").toString().toLowerCase();
        cmp = av.localeCompare(bv);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return result;
  }, [modelList, search, familyFilter, quantFilter, backendFilter, kindFilter, sortBy, sortDir]);

  function toggleSort(field) {
    if (sortBy === field) setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    else { setSortBy(field); setSortDir("asc"); }
  }

  const selectClasses =
    "bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1.5 text-sm " +
    "text-glyvex-bg-text focus:outline-none focus:ring-2 focus:ring-glyvex-accent/60";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-glyvex-bg-muted" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("modelTable.searchPlaceholder")}
            className="w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md pl-8 pr-3 py-1.5 text-sm text-glyvex-bg-text placeholder:text-glyvex-bg-muted/60 focus:outline-none focus:ring-2 focus:ring-glyvex-accent/60" />
        </div>
        <select className={selectClasses} value={familyFilter} onChange={(e) => setFamilyFilter(e.target.value)}>
          <option value="all">{t("modelTable.allFamilies")}</option>
          {families.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <select className={selectClasses} value={quantFilter} onChange={(e) => setQuantFilter(e.target.value)}>
          <option value="all">{t("modelTable.allQuants")}</option>
          {quantizations.map((q) => <option key={q} value={q}>{q}</option>)}
        </select>
        <select className={selectClasses} value={backendFilter} onChange={(e) => setBackendFilter(e.target.value)}>
          <option value="all">{t("modelTable.allBackends")}</option>
          {backends.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        {kinds.length > 1 && (
          <select className={selectClasses} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="all">{t("modelTable.allKinds")}</option>
            {kinds.map((k) => <option key={k} value={k}>{t(`modelTable.kind.${k}`)}</option>)}
          </select>
        )}
        <select className={selectClasses} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          {SORT_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{t("modelTable.sortBy", { name: t(`modelTable.sort.${opt.value}`) })}</option>)}
        </select>
      </div>
      {modelList.length === 0 ? (
        <p className="text-sm text-glyvex-bg-muted">{t("modelTable.emptyInventory")}</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-glyvex-bg-muted">{t("modelTable.noMatch")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-glyvex-card text-left text-glyvex-muted">
                <th className="px-3 py-2 font-medium"><button type="button" onClick={() => toggleSort("name")} className="flex items-center gap-1 hover:text-glyvex-text">{t("modelTable.colName")} <ArrowUpDown size={12} /></button></th>
                <th className="px-3 py-2 font-medium"><button type="button" onClick={() => toggleSort("family")} className="flex items-center gap-1 hover:text-glyvex-text">{t("modelTable.colFamily")} <ArrowUpDown size={12} /></button></th>
                <th className="px-3 py-2 font-medium">{t("modelTable.colParams")}</th>
                <th className="px-3 py-2 font-medium">{t("modelTable.colQuant")}</th>
                <th className="px-3 py-2 font-medium"><button type="button" onClick={() => toggleSort("size_gb")} className="flex items-center gap-1 hover:text-glyvex-text">{t("modelTable.colSize")} <ArrowUpDown size={12} /></button></th>
                <th className="px-3 py-2 font-medium">{t("modelTable.colFormat")}</th>
                {showKindColumn && <th className="px-3 py-2 font-medium">{t("modelTable.colKind")}</th>}
                <th className="px-3 py-2 font-medium">{t("modelTable.colBackends")}</th>
                <th className="px-3 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((m) => (
                <tr key={m.id} className={"border-t border-glyvex-border-soft " + (m.id === selectedId ? "bg-glyvex-accent/10" : "hover:bg-glyvex-veil")}>
                  <td className="px-3 py-2"><div className="flex items-center gap-2">{m.has_mmproj && <Eye size={14} className="text-glyvex-accent shrink-0" />}<span className="truncate">{m.name}</span></div></td>
                  <td className="px-3 py-2 text-glyvex-bg-muted">{m.family || "—"}</td>
                  <td className="px-3 py-2 text-glyvex-bg-muted">{m.parameters || "—"}</td>
                  <td className="px-3 py-2 text-glyvex-bg-muted">{m.quantization || "—"}</td>
                  <td className="px-3 py-2 text-glyvex-bg-muted">{m.size_gb} GB</td>
                  <td className="px-3 py-2 text-glyvex-bg-muted">{m.format}</td>
                  {showKindColumn && <td className="px-3 py-2"><KindBadge kind={m.model_kind || "llm"} /></td>}
                  <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{m.compatible_backends.map((b) => <BackendBadge key={b} backend={b} />)}</div></td>
                  <td className="px-3 py-2">
                    {(m.model_kind || "llm") !== "llm" ? (
                      <span className="text-xs text-glyvex-bg-muted">{t("modelTable.notLaunchable")}</span>
                    ) : (
                      <button type="button" onClick={() => onSelect(m.id)}
                        className={"px-3 py-1 rounded-md text-xs shrink-0 " + (m.id === selectedId ? "bg-glyvex-accent text-white" : "border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card")}>
                        {m.id === selectedId ? t("modelTable.selected") : t("modelTable.select")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Etiqueta que aparece al lado de un checkbox cuando la capacidad la detectó
// el scanner leyendo el header del GGUF, no el usuario a mano.
function DetectedBadge({ children }) {
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] bg-glyvex-accent/15 text-glyvex-accent border border-glyvex-accent/30 shrink-0">
      {children}
    </span>
  );
}

// Selector de origen para una capacidad que puede venir de más de un lado:
// horneada en el propio modelo, un archivo aparte detectado en la carpeta,
// o un path manual que el usuario tipea. `options` es una lista de
// [key, label] — armada por el caller según lo que haya disponible para
// ESTE modelo puntual (siempre incluye "manual" como salida de emergencia).
function SourcePicker({ value, options, onChange }) {
  return (
    <div className="flex gap-2 mb-1.5 text-xs flex-wrap">
      {options.map(([key, label]) => (
        <button key={key} type="button" onClick={() => onChange(key)}
          className={
            "px-2 py-1 rounded border " +
            (value === key
              ? "border-glyvex-accent text-glyvex-accent bg-glyvex-accent/10"
              : "border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text")
          }>
          {label}
        </button>
      ))}
    </div>
  );
}

function GroupCard({ group, onSelect, visionTemplate = null }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [selectedBaseId, setSelectedBaseId] = useState(group.base_models[0]?.id ?? null);
  const [useSpec, setUseSpec] = useState(false);
  const [specSource, setSpecSource] = useState("none");     // "embedded" | "sidecar" | "manual" | "none"
  const [selectedDraftId, setSelectedDraftId] = useState(null);
  const [manualDraftPath, setManualDraftPath] = useState("");
  const [useMmproj, setUseMmproj] = useState(false);
  const [mmprojSource, setMmprojSource] = useState("none"); // "embedded" | "sidecar" | "manual" | "none"
  const [selectedMmprojId, setSelectedMmprojId] = useState(group.mmproj_models[0]?.id ?? null);
  const [manualMmprojPath, setManualMmprojPath] = useState("");

  // Apenas el usuario toca un control a mano, el autodetect deja de pisarlo
  // (incluso si después cambia de cuantización base).
  const specTouchedRef = useRef(false);
  const mmprojTouchedRef = useRef(false);

  const selectedBase = group.base_models.find((m) => m.id === selectedBaseId) ?? null;

  // Sidecars draft auto-detectables del grupo: la familia MTP (mtp-*) y la
  // DFlash (draft_models, LL-4 U2). El modo resultante se decide por la
  // familia real del archivo elegido (specTypeForDraftFilename), no por
  // suponer "MTP" a todo draft.
  const draftSidecars = [...(group.mtp_models ?? []), ...(group.draft_models ?? [])];
  const draftId = selectedDraftId ?? draftSidecars[0]?.id ?? null;

  const hasEmbeddedMtp = Boolean(selectedBase?.mtp_embedded);
  const hasSidecarDraft = draftSidecars.length > 0;
  const hasEmbeddedVision = Boolean(selectedBase?.has_vision_embedded);
  const hasSidecarVision = group.mmproj_models.length > 0;

  // Opciones del picker: "manual" está SIEMPRE disponible como salida de
  // emergencia, aunque el scanner haya detectado algo — el detector puede
  // equivocarse, o el usuario simplemente puede preferir otro archivo.
  const specOptions = [
    ...(hasEmbeddedMtp ? [["embedded", t("groupCard.embeddedInModel")]] : []),
    ...(hasSidecarDraft ? [["sidecar", t("groupCard.detectedInFolder")]] : []),
    ["manual", t("groupCard.manualPath")],
  ];
  const visionOptions = [
    ...(hasEmbeddedVision ? [["embedded", t("groupCard.embeddedInModel")]] : []),
    ...(hasSidecarVision ? [["sidecar", t("groupCard.detectedInFolder")]] : []),
    ["manual", t("groupCard.manualPath")],
  ];

  // Default sugerido: si el modelo lo trae adentro, esa es la opción; si no,
  // el archivo aparte; si no hay ninguno, apagado. Se recalcula al cambiar de
  // cuantización base porque cada .gguf de la carpeta puede diferir.
  useEffect(() => {
    if (specTouchedRef.current) return;
    if (hasEmbeddedMtp) { setUseSpec(true); setSpecSource("embedded"); }
    else if (hasSidecarDraft) { setUseSpec(true); setSpecSource("sidecar"); }
    else { setUseSpec(false); setSpecSource("none"); }
  }, [selectedBaseId, hasEmbeddedMtp, hasSidecarDraft]);

  // F-4 TPL-VISION-RELINK: con una receta que pide visión aplicada, la card
  // encende el checkbox cuando el modelo puede cumplirlo (el path lo emite
  // emitSelection con el sidecar del inventario). Sin receta, el default es el
  // de siempre: preselección con fuente pero checkbox apagado. Si el modelo no
  // ofrece visión, la receta no puede cumplirse: sin path inventado y sin aviso.
  const templateWantsVision = Boolean(visionTemplate?.enabled);
  useEffect(() => {
    if (mmprojTouchedRef.current) return;
    if (hasEmbeddedVision) { setUseMmproj(true); setMmprojSource("embedded"); }
    else if (hasSidecarVision) { setUseMmproj(templateWantsVision); setMmprojSource("sidecar"); }
    else { setUseMmproj(false); setMmprojSource("none"); }
  }, [selectedBaseId, hasEmbeddedVision, hasSidecarVision, templateWantsVision]);

  if (group.base_models.length === 0) return null;

  // Propagación en vivo: cada cambio en los controles de módulos re-emite la
  // decisión actual para que los toggles del panel no esperen a "Configurar".
  // `next` pasa el valor que el estado VA A tener (las updates de useState
  // son asíncronas).
  function emitSelection(next = {}, announce = false) {
    if (!selectedBaseId) return;
    const m = next.spec ?? useSpec;
    const ms = next.specSrc ?? specSource;
    const specDraftId = next.specId ?? draftId;
    const specManual = next.specManual ?? manualDraftPath;
    const v = next.vision ?? useMmproj;
    const vs = next.visionSource ?? mmprojSource;
    const mmprojId = next.mmprojId ?? selectedMmprojId;
    const mmprojManual = next.mmprojManual ?? manualMmprojPath;

    // El modo sigue el origen real del draft (misma regla de familia que el
    // backend): embebido → draft-mtp sin archivo; sidecar o path manual →
    // draft-mtp/draft-dflash según el nombre del archivo.
    let specType = "none";
    let draftPath = "";
    let draftEmbedded = false;
    if (m) {
      if (ms === "embedded") {
        specType = "draft-mtp";
        draftEmbedded = true;
      } else if (ms === "sidecar") {
        const sidecar = draftSidecars.find((x) => x.id === specDraftId);
        if (sidecar) {
          specType = specTypeForDraftFilename(sidecar.filename ?? sidecar.name);
          draftPath = sidecar.path ?? "";
        } else {
          specType = "draft-mtp";
        }
      } else if (ms === "manual") {
        draftPath = specManual.trim();
        specType = draftPath ? specTypeForDraftFilename(draftPath) : "draft-mtp";
      }
    }
    if (!draftPath && !draftEmbedded) specType = "none";

    const mmprojPath = v
      ? (vs === "sidecar"
          ? (group.mmproj_models.find((x) => x.id === mmprojId)?.path ?? "")
          : vs === "manual" ? mmprojManual.trim()
          : "")
      : "";

    onSelect(selectedBaseId, {
      spec_type: specType,
      draft_model: draftPath,
      mtp_embedded: draftEmbedded,
      mmproj_path: mmprojPath,
    }, announce);
  }

  function handleConfigureClick() {
    emitSelection({}, true);
  }

  return (
    <div className="bg-glyvex-card rounded-lg border border-glyvex-border-soft overflow-hidden">
      <button type="button" onClick={() => setExpanded((v) => !v)} className="w-full flex items-center justify-between p-4 text-left">
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{group.name}</p>
          <p className="text-xs text-glyvex-muted truncate">
            {t("groupCard.quantizations", { count: group.base_models.length })}
            {draftSidecars.length > 0 ? ` · ${t("groupCard.specDrafts", { count: draftSidecars.length })}` : ""}
            {group.mmproj_models.length > 0 ? ` · ${group.mmproj_models.length} ${t("groupCard.vision")}` : ""}
          </p>
        </div>
        {expanded ? <ChevronDown size={16} className="shrink-0 text-glyvex-muted" /> : <ChevronRight size={16} className="shrink-0 text-glyvex-muted" />}
      </button>
      {expanded && (
        <div className="border-t border-glyvex-border-soft p-4 space-y-4">
          <div>
            <p className="text-xs text-glyvex-muted uppercase tracking-wide mb-2">{t("groupCard.baseQuant")}</p>
            <div className="space-y-1.5">
              {group.base_models.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="radio" name={`base-${group.group_id}`} checked={selectedBaseId === m.id} onChange={() => setSelectedBaseId(m.id)} className="accent-glyvex-accent" />
                  <span className="truncate">{m.name}</span>
                  <span className="text-glyvex-muted text-xs shrink-0">{m.size_gb} GB</span>
                  {m.has_mmproj && <Eye size={12} className="text-glyvex-accent shrink-0" />}
                </label>
              ))}
            </div>
          </div>
          {(hasEmbeddedMtp || hasSidecarDraft) && (
            <div>
              <label className="flex items-center gap-2 text-sm cursor-pointer mb-1.5">
                <input type="checkbox" checked={useSpec}
                  onChange={(e) => {
                    specTouchedRef.current = true;
                    const checked = e.target.checked;
                    const src = checked && specSource === "none"
                      ? (hasEmbeddedMtp ? "embedded" : "sidecar")
                      : specSource;
                    setUseSpec(checked);
                    if (src !== specSource) setSpecSource(src);
                    emitSelection({ spec: checked, specSrc: src });
                  }}
                  className="accent-glyvex-accent" />
                {t("groupCard.speculation")}
                {useSpec && specSource === "embedded" && <DetectedBadge>{t("groupCard.detectedEmbedded")}</DetectedBadge>}
              </label>
              {useSpec && (
                <SourcePicker value={specSource} options={specOptions}
                  onChange={(v) => { specTouchedRef.current = true; setSpecSource(v); emitSelection({ specSrc: v }); }} />
              )}
              {useSpec && specSource === "sidecar" && draftSidecars.length > 1 && (
                <select className="w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1.5 text-xs text-glyvex-text"
                  value={draftId ?? ""}
                  onChange={(e) => { specTouchedRef.current = true; setSelectedDraftId(e.target.value); emitSelection({ specId: e.target.value }); }}>
                  {draftSidecars.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.size_gb} GB)</option>)}
                </select>
              )}
              {useSpec && specSource === "manual" && (
                <input className="w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1.5 text-xs text-glyvex-text placeholder:text-glyvex-muted/60"
                  value={manualDraftPath}
                  onChange={(e) => { specTouchedRef.current = true; setManualDraftPath(e.target.value); emitSelection({ specManual: e.target.value }); }}
                  placeholder={t("groupCard.draftPathPlaceholder")} />
              )}
            </div>
          )}
          {(hasEmbeddedVision || hasSidecarVision) && (
            <div>
              <label className="flex items-center gap-2 text-sm cursor-pointer mb-1.5">
                <input type="checkbox" checked={useMmproj}
                  onChange={(e) => {
                    mmprojTouchedRef.current = true;
                    const checked = e.target.checked;
                    const src = checked && mmprojSource === "none"
                      ? (hasEmbeddedVision ? "embedded" : "sidecar")
                      : mmprojSource;
                    setUseMmproj(checked);
                    if (src !== mmprojSource) setMmprojSource(src);
                    emitSelection({ vision: checked, visionSource: src });
                  }}
                  className="accent-glyvex-accent" />
                {t("groupCard.visionModule")}
                {useMmproj && mmprojSource === "embedded" && <DetectedBadge>{t("groupCard.detectedEmbedded")}</DetectedBadge>}
              </label>
              {useMmproj && (
                <SourcePicker value={mmprojSource} options={visionOptions}
                  onChange={(v) => { mmprojTouchedRef.current = true; setMmprojSource(v); emitSelection({ visionSource: v }); }} />
              )}
              {useMmproj && mmprojSource === "sidecar" && group.mmproj_models.length > 1 && (
                <select className="w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1.5 text-xs text-glyvex-text"
                  value={selectedMmprojId ?? ""}
                  onChange={(e) => { mmprojTouchedRef.current = true; setSelectedMmprojId(e.target.value); emitSelection({ mmprojId: e.target.value }); }}>
                  {group.mmproj_models.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.size_gb} GB)</option>)}
                </select>
              )}
              {useMmproj && mmprojSource === "manual" && (
                <input className="w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-2 py-1.5 text-xs text-glyvex-text placeholder:text-glyvex-muted/60"
                  value={manualMmprojPath}
                  onChange={(e) => { mmprojTouchedRef.current = true; setManualMmprojPath(e.target.value); emitSelection({ mmprojManual: e.target.value }); }}
                  placeholder={t("groupCard.mmprojPathPlaceholder")} />
              )}
            </div>
          )}
          <button type="button" onClick={handleConfigureClick} disabled={!selectedBaseId}
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium border border-glyvex-accent/40 bg-glyvex-accent/15 text-glyvex-accent hover:bg-glyvex-accent/25 disabled:opacity-50">
            {t("groupCard.configure")}
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vitales del servidor llama-server (WS /api/llm-metrics/{id}/stream)
// ---------------------------------------------------------------------------

const VITALS_POINTS = 60;
const STRIP_KEYS = ["launcher.tg", "launcher.ctx", "launcher.queue", "launcher.cache", "launcher.mtp"];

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

function vitalsCtxColor(ratio) {
  if (ratio == null) return "var(--color-glyvex-load-none)";
  if (ratio < 0.5) return "var(--color-glyvex-load-ok)";
  if (ratio <= 0.8) return "var(--color-glyvex-load-warn)";
  return "var(--color-glyvex-load-crit)";
}

/** Sparkline mínima en SVG: sin recharts, para una tira que se actualiza cada segundo. */
function MiniSpark({ values, color = "var(--color-glyvex-chart-2)", width = 72, height = 20 }) {
  const points = values.filter((v) => v != null);
  if (points.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1;
  const step = width / (values.length - 1 || 1);
  // Los null cortan la línea: un rato sin generar se ve como hueco, no como caída a 0.
  const segments = [];
  let current = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    const y = height - 2 - ((v - min) / span) * (height - 4);
    current.push(`${(i * step).toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length) segments.push(current);
  return (
    <svg width={width} height={height} aria-hidden="true">
      {segments.map((seg, i) =>
        seg.length === 1 ? (
          <circle key={i} cx={seg[0].split(",")[0]} cy={seg[0].split(",")[1]} r="1.5" fill={color} />
        ) : (
          <polyline key={i} points={seg.join(" ")} fill="none" stroke={color} strokeWidth="1.5" />
        )
      )}
    </svg>
  );
}

/**
 * Tira de vitales de un proceso llama-server: velocidad de generación,
 * contexto y cola. Usa useLlmStream (buffer inicial por /history + WS con
 * reconexión) para no empezar la sparkline vacía ni quedar con datos
 * obsoletos si cae la conexión.
 */
function ServerVitalsStrip({ processId, state }) {
  const { t } = useTranslation();
  const [snaps, setSnaps] = useState([]);
  const { isVisible: show, anyVisible, ready: displayReady } = useDisplay();
  const stripVisible = anyVisible(STRIP_KEYS);
  const { connected } = useLlmStream({
    processId,
    active: displayReady && stripVisible,
    onHistory: (data) => setSnaps(data.slice(-VITALS_POINTS)),
    onSnap: (snap) =>
      setSnaps((prev) => {
        const next = [...prev, snap];
        return next.length > VITALS_POINTS ? next.slice(next.length - VITALS_POINTS) : next;
      }),
  });

  useEffect(() => {
    setSnaps([]);
  }, [processId]);

  const last = snaps[snaps.length - 1] || null;
  const tgValues = snaps.map((s) => s.tg_tps ?? null);
  const tg = tgDisplay(snaps, t);

  // Todo oculto en Config: ni tira ni WebSocket (ver active de useLlmStream).
  if (!stripVisible) return null;

  if (state !== "running" && !last) {
    return (
      <div className="px-3 py-2 rounded-md border border-glyvex-border-soft bg-glyvex-veil-disabled text-xs text-glyvex-muted">
        {t("vitals.waitingReady")}
      </div>
    );
  }

  const ctxTotal = last?.ctx_total ?? null;
  const ctxUsed = last?.ctx_used ?? null;
  const ctxRatio = last?.ctx_usage_ratio ?? null;
  const ctxPeak = last?.ctx_peak ?? null;
  const processing = last?.requests_processing ?? null;
  const deferred = last?.requests_deferred ?? null;
  const cacheTotal = last?.cache_hit_pct_total ?? null;
  const cacheInterval = last?.cache_hit_pct ?? null;
  const specTotal = last?.spec_accept_pct_total ?? null;
  const specInterval = last?.spec_accept_pct ?? null;

  return (
    <div className="px-3 py-2 rounded-md border border-glyvex-border-soft bg-glyvex-veil-disabled text-xs space-y-1.5" aria-live="off">
      {state === "running" && !connected && last && (
        <p className="text-amber-400" title={t("vitals.streamDownTitle")}>
          {t("vitals.streamDown")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {show("launcher.tg") && (
        <div
          className="flex items-center gap-2"
          title={tg.title}
        >
          <span className="text-glyvex-muted">tg</span>
          <span className={`font-medium tabular-nums ${tg.live ? "text-glyvex-text" : "text-glyvex-muted"}`}>
            {tg.value != null ? `${tg.value.toFixed(1)} t/s` : "—"}
          </span>
          <MiniSpark values={tgValues} />
        </div>
        )}

        {show("launcher.ctx") && (
        <div
          className="flex items-center gap-2"
          title={contextTitle(last, t)}
        >
          <span className="text-glyvex-muted">ctx</span>
          {ctxUsed != null ? (
            <>
              <span className="font-medium tabular-nums text-glyvex-text">
                {ctxUsed.toLocaleString()}{ctxTotal ? ` / ${ctxTotal.toLocaleString()}` : ""}
              </span>
              {ctxRatio != null && (
                <span className="w-16 h-1.5 rounded-full bg-glyvex-surface-code overflow-hidden">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${Math.min(100, ctxRatio * 100)}%`, backgroundColor: vitalsCtxColor(ctxRatio) }}
                  />
                </span>
              )}
            </>
          ) : (
            <span className="font-medium tabular-nums text-glyvex-text">
              {ctxPeak != null ? t("vitals.peak", { n: ctxPeak.toLocaleString() }) : "—"}
              {ctxTotal ? <span className="text-glyvex-muted font-normal"> / {ctxTotal.toLocaleString()}</span> : null}
            </span>
          )}
        </div>
        )}

        {show("launcher.queue") && (
        <div className="flex items-center gap-2" title={t("vitals.queueTitle")}>
          <span className="text-glyvex-muted">{t("vitals.queueLabel")}</span>
          <span className="font-medium tabular-nums text-glyvex-text">
            {processing ?? "—"}
            <span className="text-glyvex-muted font-normal">{t("vitals.inProgress")}</span>
            {deferred ? (
              <span className="text-amber-400"> · {t("vitals.waitingCount", { n: deferred })}</span>
            ) : null}
          </span>
        </div>
        )}

        {show("launcher.cache") && cacheTotal != null && (
          <div
            className="flex items-center gap-2"
            title={
              t("vitals.cacheTitle") +
              (cacheInterval != null ? t("vitals.cacheLast", { n: cacheInterval.toFixed(1) }) : "")
            }
          >
            <span className="text-glyvex-muted">{t("vitals.cacheLabel")}</span>
            <span className="font-medium tabular-nums text-glyvex-text">{cacheTotal.toFixed(1)} %</span>
          </div>
        )}

        {show("launcher.mtp") && specTotal != null && (
          <div
            className="flex items-center gap-2"
            title={
              t("vitals.mtpTitle") +
              (specInterval != null ? t("vitals.mtpLast", { n: specInterval.toFixed(1) }) : "")
            }
          >
            <span className="text-glyvex-muted">{t("vitals.specLabel")}</span>
            <span className="font-medium tabular-nums text-glyvex-text">{t("vitals.mtpAccepted", { n: specTotal.toFixed(1) })}</span>
          </div>
        )}
      </div>

      {last && !last.scrape_ok && last.scrape_error && (
        <p className="text-amber-400">{last.scrape_error}</p>
      )}
    </div>
  );
}

// A2F-2: "cómo levantó el modelo". Muestra dos familias DELIBERADAMENTE
// separadas: lo MEDIDO (deltas reales de RAM/VRAM que tomó el launcher entre
// el spawn y el /health 200) y lo ESTIMADO (lo que llama-server declara en su
// propio log: offload de capas, KV, buffers). Los campos que no se pudieron
// determinar se omiten: la card nunca inventa números.
function LoadCard({ loadStats }) {
  const { t } = useTranslation();
  if (!loadStats) return null;

  // Las dos fuentes (log de llama.cpp y metrics.py) trabajan en MiB reales;
  // la UI los muestra en GiB como el resto de la suite.
  const gib = (mib) => (mib / 1024).toFixed(1);
  const signedGib = (mib) => `${mib >= 0 ? "+" : "−"}${gib(Math.abs(mib))}`;
  const secs = (s) => (s < 90 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);

  const measuredGpus = Array.isArray(loadStats.gpus) ? loadStats.gpus : [];
  const hasMeasured =
    loadStats.ram_delta_mib != null ||
    loadStats.process_rss_mib != null ||
    loadStats.wall_load_seconds != null ||
    measuredGpus.length > 0;

  const devices = Array.isArray(loadStats.devices) ? loadStats.devices : [];
  const hasEstimated =
    loadStats.total_layers != null ||
    loadStats.gpu_layers != null ||
    loadStats.cpu_layers != null ||
    devices.length > 0 ||
    loadStats.cpu_model_buffer_mib != null ||
    loadStats.context_tokens != null ||
    loadStats.kv_cache_mib != null ||
    loadStats.compute_mib != null ||
    loadStats.cpu_buffer_mib != null ||
    loadStats.log_load_seconds != null ||
    Boolean(loadStats.model_filename);

  if (!hasMeasured && !hasEstimated) return null;

  const tile = (label, value, sub) => (
    <div className="rounded-md border border-glyvex-border-soft bg-glyvex-veil-box p-2">
      <p className="text-[11px] text-glyvex-muted">{label}</p>
      <p className="text-sm font-medium tabular-nums text-emerald-300">{value}</p>
      {sub && <p className="text-[11px] text-glyvex-muted-2 tabular-nums">{sub}</p>}
    </div>
  );
  const estRow = (label, value) => (
    <div className="flex items-baseline gap-2 text-xs">
      <span className="text-glyvex-muted">{label}</span>
      <span className="font-medium tabular-nums text-glyvex-text">{value}</span>
    </div>
  );

  return (
    <Panel icon={MemoryStick} title={t("launcher.loadCard")}>
      <div className="space-y-3">
        {hasMeasured && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded border text-[11px] font-medium border-emerald-500/40 text-emerald-300 bg-emerald-500/10">
                {t("launcher.loadCardMeasured")}
              </span>
              <span className="text-[11px] text-glyvex-muted">{t("launcher.loadCardMeasuredHint")}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {loadStats.ram_delta_mib != null &&
                tile(
                  t("launcher.loadCardRamDelta"),
                  signedGib(loadStats.ram_delta_mib),
                  `${gib(loadStats.ram_before_mib)} → ${gib(loadStats.ram_after_mib)} GiB`
                )}
              {loadStats.process_rss_mib != null &&
                tile(t("launcher.loadCardProcessRss"), `${gib(loadStats.process_rss_mib)} GiB`)}
              {loadStats.wall_load_seconds != null &&
                tile(t("launcher.loadCardLoadTime"), secs(loadStats.wall_load_seconds))}
              {measuredGpus.map((g) =>
                tile(
                  t("launcher.loadCardGpu", { name: g.name || `GPU ${g.index}` }),
                  g.delta_mib != null ? signedGib(g.delta_mib) : `${gib(g.used_after_mib)} GiB`,
                  g.used_after_mib != null ? `→ ${gib(g.used_after_mib)} GiB` : null
                )
              )}
            </div>
          </div>
        )}

        {hasEstimated && (
          <div className="space-y-1.5 pt-2 border-t border-glyvex-border-soft">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded border text-[11px] font-medium border-amber-500/40 text-amber-300 bg-amber-500/10">
                {t("launcher.loadCardEstimated")}
              </span>
              <span className="text-[11px] text-glyvex-muted">{t("launcher.loadCardEstimatedHint")}</span>
            </div>
            {(loadStats.total_layers != null || loadStats.gpu_layers != null || loadStats.cpu_layers != null) && (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
                {loadStats.total_layers != null && (
                  <span className="font-medium text-glyvex-text">{t("launcher.loadCardTotalLayers", { total: loadStats.total_layers })}</span>
                )}
                {loadStats.gpu_layers != null && (
                  <span className="text-glyvex-muted">{t("launcher.loadCardGpuLayers", { gpu: loadStats.gpu_layers })}</span>
                )}
                {loadStats.cpu_layers != null && (
                  <span className="text-glyvex-muted">{t("launcher.loadCardCpuLayers", { cpu: loadStats.cpu_layers })}</span>
                )}
              </div>
            )}
            {devices.map((d, i) =>
              estRow(
                d.device_name || `GPU ${d.device_index ?? i}`,
                [
                  d.layers != null ? t("launcher.loadCardDeviceLayers", { layers: d.layers }) : null,
                  // pesos declarados por el log para ese device ("CUDA0 model
                  // buffer size"); si faltan las capas se muestran solos
                  d.model_buffer_mib != null
                    ? t("launcher.loadCardDeviceWeights", { gib: gib(d.model_buffer_mib) })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              )
            )}
            {loadStats.cpu_model_buffer_mib != null &&
              estRow(t("launcher.loadCardCpuModelWeights"), `${gib(loadStats.cpu_model_buffer_mib)} GiB`)}
            {loadStats.context_tokens != null &&
              estRow(
                t("launcher.loadCardContextSize"),
                `${loadStats.context_tokens.toLocaleString()} tokens`
              )}
            {loadStats.kv_cache_mib != null &&
              estRow(t("launcher.loadCardKv"), `${gib(loadStats.kv_cache_mib)} GiB`)}
            {loadStats.compute_mib != null &&
              estRow(t("launcher.loadCardCompute"), `${gib(loadStats.compute_mib)} GiB`)}
            {loadStats.cpu_buffer_mib != null &&
              estRow(t("launcher.loadCardCpuBuffer"), `${gib(loadStats.cpu_buffer_mib)} GiB`)}
            {loadStats.log_load_seconds != null &&
              estRow(t("launcher.loadCardLoadTimeLog"), secs(loadStats.log_load_seconds))}
            {(loadStats.model_filename || loadStats.build) && (
              <p className="text-[11px] text-glyvex-muted-2">
                {loadStats.model_filename}
                {loadStats.build ? ` · ${loadStats.build}` : ""}
              </p>
            )}
          </div>
        )}

        {(loadStats.notes || []).map((note, i) => (
          <p key={i} className="text-[11px] text-amber-400">
            {note === "unrecognized_format" ? t("launcher.loadCardNoParse") : note}
          </p>
        ))}
      </div>
    </Panel>
  );
}

function LogTerminal({ processId }) {
  const { t } = useTranslation();
  const [lines, setLines] = useState([]);
  // L8: qué archivos de log hay en disco para este proceso (corriente +
  // rotaciones conservadas). La apertura/exportación completos leen el
  // ARCHIVO servido por el backend, no este buffer de 500 líneas.
  const [logFiles, setLogFiles] = useState([]);
  const [logRotation, setLogRotation] = useState(0);
  const filesFetchedRef = useRef(false);
  const containerRef = useRef(null);

  const fetchLogFiles = useCallback(async (pid) => {
    try {
      const res = await fetch(`/api/launcher/logs/${pid}/files`);
      if (!res.ok) return;
      const data = await res.json();
      setLogFiles(Array.isArray(data.files) ? data.files : []);
    } catch {
      // Sin backend o proceso desconocido: el terminal sigue valiendo solo
      // con el stream; Abrir/Exportar quedan deshabilitados.
    }
  }, []);

  useEffect(() => {
    setLines([]);
    setLogFiles([]);
    setLogRotation(0);
    filesFetchedRef.current = false;
    if (!processId) return undefined;
    const ws = new WebSocket(wsUrlFor(`/api/launcher/logs/${processId}/stream`));
    ws.onmessage = (event) => {
      setLines((prev) => {
        const next = [...prev, event.data];
        return next.length > 500 ? next.slice(next.length - 500) : next;
      });
      // El archivo en disco recién existe cuando el pump escribe la primera
      // línea: se consulta una vez, justo cuando el log empieza a fluir.
      if (!filesFetchedRef.current) {
        filesFetchedRef.current = true;
        fetchLogFiles(processId);
      }
    };
    ws.onerror = () => {};
    // cleanup: cerrar el socket al desmontar o al cambiar de proceso
    return () => { try { ws.close(); } catch { /* ya cerrado */ } };
  }, [processId, fetchLogFiles]);

  useEffect(() => {
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  function handleDownload() {
    // Solo baja lo que está en el buffer del terminal (últimas 500 líneas).
    // El log completo de la corrida es "Exportar log" (lee el archivo en disco).
    const content = lines.join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `glyvex-llama-server-${processId}-${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function logFileUrl(download) {
    const params = new URLSearchParams();
    if (logRotation > 0) params.set("rotation", String(logRotation));
    if (download) params.set("download", "1");
    const qs = params.toString();
    return `/api/launcher/logs/${processId}/file${qs ? `?${qs}` : ""}`;
  }

  function handleOpenFull() {
    // El backend sirve el text/plain sin Content-Disposition -> pestaña nueva.
    window.open(logFileUrl(false), "_blank", "noopener");
  }

  function handleExportFull() {
    // download=1 -> attachment con el nombre real del archivo: el navegador
    // descarga el log tal cual está en disco (con su tamaño y formato).
    const a = document.createElement("a");
    a.href = logFileUrl(true);
    a.click();
  }

  const btnClass =
    "flex items-center gap-1 px-2 py-1 rounded text-xs border border-glyvex-border text-glyvex-muted hover:text-glyvex-text hover:bg-glyvex-card disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-glyvex-muted">{t("logTerminal.title")}</span>
        <div className="flex items-center gap-2">
          {logFiles.length > 1 && (
            <select
              value={logRotation}
              onChange={(e) => setLogRotation(Number(e.target.value))}
              className="bg-glyvex-surface-code border border-glyvex-border rounded px-1.5 py-1 text-xs text-glyvex-muted"
            >
              {logFiles.map((f) => (
                <option key={f.rotation} value={f.rotation}>
                  {f.rotation === 0
                    ? t("logTerminal.rotationCurrent")
                    : t("logTerminal.rotationRotated", { name: f.name })}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={handleOpenFull}
            disabled={!processId || logFiles.length === 0}
            className={btnClass}
          >
            <ExternalLink size={12} />
            {t("logTerminal.openFull")}
          </button>
          <button
            type="button"
            onClick={handleExportFull}
            disabled={!processId || logFiles.length === 0}
            className={btnClass}
          >
            <Download size={12} />
            {t("logTerminal.exportFull")}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={lines.length === 0}
            className={btnClass}
          >
            <Download size={12} />
            {t("logTerminal.download")}
          </button>
        </div>
      </div>
      <div ref={containerRef} className="bg-glyvex-surface-code border border-glyvex-border-soft rounded-md p-3 h-64 overflow-y-auto font-mono text-xs text-glyvex-muted space-y-0.5">
        {lines.length === 0 ? <p className="text-glyvex-muted/60">{t("logTerminal.empty")}</p> : lines.map((line, i) => <div key={i}>{line}</div>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// G3 rodaja 1: motor externo — adoptar un servidor OpenAI-compatible YA
// corriendo (Ollama, LM Studio, nodo Strata en LAN). Sin paneles de
// optimización local: ese motor usa su propia configuración
// (g3-motor-hierarchy.md). La Suite nunca lo lanza ni lo mata: solo lo
// verifica y lo registra (guardrail Strata).
// ---------------------------------------------------------------------------

const ENGINE_PRESETS = [
  { id: "ollama", label: "Ollama", host: "127.0.0.1", port: 11434 },
  { id: "lm_studio", label: "LM Studio", host: "127.0.0.1", port: 1234 },
];

function ExternalEngineCard({ preset }) {
  const { t } = useTranslation();
  const [host, setHost] = useLocalStorage("glyvex.launch.ext.host", "127.0.0.1");
  const [port, setPort] = useLocalStorage("glyvex.launch.ext.port", 11434);
  // SEC2-07: la api_key del motor externo ya NO se persiste en localStorage
  // (era la unica clave de API en claro del storage): vive solo en memoria por
  // sesion. El removeItem borra el valor legacy que quedo de versiones anteriores.
  const [apiKey, setApiKey] = useState("");
  useEffect(() => { localStorage.removeItem("glyvex.launch.ext.key"); }, []);
  const [proc, setProc] = useState(null);
  const [models, setModels] = useState([]);
  const [chosenModel, setChosenModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  // Auto-detección G3 0.18.0: la card «Conectar» prellenaba host/puerto detectados.
  useEffect(() => {
    if (preset) {
      setHost(preset.host);
      setPort(preset.port);
    }
  }, [preset, setHost, setPort]);

  const connected = Boolean(proc && proc.state === "running");

  const loadModels = useCallback(async (url, key) => {
    // Proxy del backend: el navegador no puede llamar /v1/models a un host
    // ajeno (CORS) — mismo patrón que Chat/Benchmark (E4).
    try {
      const qs = new URLSearchParams({ url });
      if (key) qs.set("api_key", key);
      const data = await fetch(`/api/chat/endpoint-models?${qs}`).then((r) => (r.ok ? r.json() : null));
      setModels(data?.models ?? []);
    } catch {
      setModels([]);
    }
  }, []);

  // Al montar, restaurar un servidor external ya adoptado: sobrevive al
  // cambio de página porque el registro vive en el backend.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/launcher/status")
      .then((r) => r.json())
      .then((all) => {
        if (cancelled || !Array.isArray(all)) return;
        const ext = all.find((p) => p.backend === "external" && p.state !== "stopped");
        if (ext) {
          setProc(ext);
          setHost(ext.host);
          setPort(ext.port);
          setChosenModel(ext.model_id || "");
          loadModels(`http://${ext.host}:${ext.port}`, ext.launch_config?.api_key || "");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [loadModels, setHost, setPort]);

  const connectWith = useCallback(async (modelId) => {
    setBusy(true);
    setActionError(null);
    try {
      // Reconnectar (elegir otro modelo): primero se retira el registro anterior.
      if (proc && proc.state !== "stopped") {
        await fetch(`/api/launcher/stop/${proc.process_id}`, { method: "POST" });
      }
      const res = await fetch("/api/launcher/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model_id: modelId || "",
          backend: "external",
          host,
          port: Number(port) || 0,
          api_key: apiKey,
        }),
      });
      const data = await res.json();
      setProc(data);
      if (data.state === "running") {
        setChosenModel(data.model_id || "");
        loadModels(`http://${host}:${port}`, apiKey);
      }
    } catch {
      setActionError(t("launcher.extConnectFailed"));
      setProc(null);
    } finally {
      setBusy(false);
    }
  }, [proc, host, port, apiKey, loadModels, t]);

  const handleDisconnect = useCallback(async () => {
    if (!proc) return;
    try {
      await fetch(`/api/launcher/stop/${proc.process_id}`, { method: "POST" });
    } catch {
      /* sin respuesta: el registro queda igual; el próximo refresh lo muestra */
    }
    setProc(null);
    setModels([]);
  }, [proc]);

  return (
    <Panel icon={Server} title={t("launcher.extPanelTitle")}>
      <div className="space-y-3">
        <p className="text-xs text-amber-400">{t("launcher.engineAlternativeWarning")}</p>

        <div className="flex flex-wrap gap-1.5">
          {ENGINE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => { setHost(p.host); setPort(p.port); }}
              className="px-2.5 py-1 rounded border border-glyvex-border-soft text-xs text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card"
            >
              {p.label} :{p.port}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Host" hint={t("launcher.extHostLocalHint")}>
            <input className={inputClasses} value={host} onChange={(e) => setHost(e.target.value)} />
          </Field>
          <Field label={t("launcher.extPort")}><input type="number" className={inputClasses} value={port} onChange={(e) => setPort(Number(e.target.value))} /></Field>
          <Field label={t("launcher.apiKeyLabel")} hint={t("launcher.extApiKeyHint")}>
            <input className={inputClasses} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={t("launcher.apiKeyPlaceholder")} />
          </Field>
        </div>

        <div className="flex items-center gap-3">
          {connected ? (
            <button type="button" onClick={handleDisconnect} className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-red-600 text-white hover:bg-red-500">
              <Square size={16} /> {t("launcher.extDisconnect")}
            </button>
          ) : (
            <button type="button" onClick={() => connectWith(chosenModel)} disabled={busy} className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />} {t("launcher.extConnect")}
            </button>
          )}
          {connected && (
            <span className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 bg-emerald-500/10 text-xs font-medium">
              {proc.model_id || proc.model_name} · {proc.host}:{proc.port}
            </span>
          )}
        </div>

        {actionError && <p className="text-sm text-red-400">{actionError}</p>}
        {proc?.warning && <p className="text-sm text-amber-400">{proc.warning}</p>}
        {proc && proc.state === "error" && proc.error_message && (
          <p className="text-sm text-red-400">{proc.error_message}</p>
        )}

        {models.length > 0 && (
          <Field label={t("launcher.extModels")}>
            <select
              className={inputClasses}
              value={chosenModel}
              onChange={(e) => { setChosenModel(e.target.value); connectWith(e.target.value); }}
            >
              {models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
        )}

        <p className="text-xs text-glyvex-muted">{t("launcher.extVitalsNote")}</p>
        <p className="text-xs text-glyvex-muted">{t("launcher.engineStrataNote")}</p>
      </div>
    </Panel>
  );
}

export default function Launcher() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [modelList, setModelList] = useState([]);
  const [groupList, setGroupList] = useState([]);
  const [viewMode, setViewMode] = useState("group");
  // G3 rodaja 1: selector de motor — el Runtime local es el default y el
  // recomendado; "external" adopta servidores OpenAI-compatible ya corriendo
  // (Ollama, LM Studio, Strata en LAN). Jerarquía: g3-motor-hierarchy.md.
  const [engine, setEngine] = useLocalStorage("glyvex.launch.engine", "local");
  // G3 rodaja (b): con el permiso Launcher OFF para servidores externos, el
  // motor "external" no se muestra ni se puede elegir; una selección guardada
  // de antes retrocede a la UI local (el backend ya rechaza el adoptado).
  const netPerms = useNetworkModules();
  const activeEngine = netPerms.launcher ? engine : "local";
  // G3 0.18.0 auto-detección (g3-connected-engines.md §2): una pasada pasiva al
  // montar el selector de motor. Nunca registra ni escribe config: solo renderiza
  // la card que prellena ExternalEngineCard (o el aviso suave sin permiso del
  // módulo). Descartada hasta «Volver a comprobar».
  const [detectedEngines, setDetectedEngines] = useState([]);
  const [detectDismissed, setDetectDismissed] = useState(false);
  const [detectPreset, setDetectPreset] = useState(null);
  const detectSeq = useRef(0);
  const runDetection = useCallback(async () => {
    const seq = ++detectSeq.current;
    const data = await fetchDetectedEngines();
    if (seq === detectSeq.current) setDetectedEngines(data);
  }, []);
  useEffect(() => {
    runDetection();
  }, [runDetection]);
  const detectCards = useMemo(
    () => resolveDetectionCards(detectedEngines, netPerms.launcher),
    [detectedEngines, netPerms.launcher]
  );
  const handleDetectConnect = useCallback(
    (card) => {
      // Prellena la tarjeta External y abre su flujo actual: cero código nuevo
      // de adopción (la adopción real sigue siendo el click del usuario).
      setDetectPreset({ host: card.host, port: card.port });
      setDetectDismissed(true);
      setEngine("external");
    },
    [setEngine]
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [modelMeta, setModelMeta] = useState(null);
  const [vramEstimate, setVramEstimate] = useState(null);
  // Preflight base↔draft del path elegido (aviso no bloqueante, LL-4 U4).
  const [draftPreflight, setDraftPreflight] = useState(null);
  const [launchConfig, setLaunchConfig] = useState(DEFAULT_LAUNCH_CONFIG);
  const [templateList, setTemplateList] = useState([]);
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  // M6 / A2: último draft sugerido por hardware ({params, rationale, warnings,
  // inputs}). Solo información en pantalla: nada se persiste sin que el
  // usuario guarde el template con el flujo existente.
  const [hwDraft, setHwDraft] = useState(null);
  const [hwSuggesting, setHwSuggesting] = useState(false);
  const [processInfo, setProcessInfo] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [launching, setLaunching] = useState(false);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [toggles, setToggles] = useState({ ...DEFAULT_TOGGLES });
  const [customCtx, setCustomCtx] = useState(false);
  const [scrollTick, setScrollTick] = useState(0);
  const pollRef = useRef(null);
  const configPanelRef = useRef(null);
  const templateBoxRef = useRef(null);
  // Build de llama-server detectada por el probe del backend. Se muestra en
  // la cabecera para saber contra qué binario se está lanzando sin tener que
  // ir a comparar releases a mano después de cada actualización.
  const [backendInfo, setBackendInfo] = useState(null);
  // Chip "Runtime" (RT-5): estado del runtime gestionado en la cabecera.
  // Si binary_path (modo experto) está set, no se muestra: el runtime
  // gestionado no se usa y el chip de build de arriba ya lo cuenta.
  const [runtimeStatus, setRuntimeStatus] = useState(null);
  const [expertBinary, setExpertBinary] = useState(false);
  // Preview del comando: se pide al backend (mismo probe y mismo filtrado que
  // usa start()) solo cuando el usuario abre el bloque, no en cada tecleo.
  const [showCommand, setShowCommand] = useState(false);
  const [commandPreview, setCommandPreview] = useState(null);
  const [commandError, setCommandError] = useState(null);
  // AG-1: estado del bridge para saber si el server running quedó publicado
  // en el config de OpenCode (solo se consulta con un server activo).
  const [bridgeStatus, setBridgeStatus] = useState(null);
  const [bridgeOpening, setBridgeOpening] = useState(false);
  const [bridgeLaunchError, setBridgeLaunchError] = useState(null);

  // Una vez que el usuario (o un template, o una config restaurada) definió
  // el sampling, la metadata del GGUF ya no lo pisa.
  const samplingTouchedRef = useRef(false);

  const selectedModel = useMemo(() => modelList.find((m) => m.id === selectedId) || null, [modelList, selectedId]);

  // F-4 TPL-VISION-RELINK: la receta activa pide visión. Se lee de la plantilla
  // guardada (vision_intent o, en templates viejos, el snapshot toggles.mmproj),
  // nunca del launchConfig: la intención sobrevive a cambiar de modelo.
  const activeVisionIntent = useMemo(() => {
    const tpl = templateList.find((t) => t.name === selectedTemplate);
    return tpl?.params ? templateVisionIntent(tpl.params) : { enabled: false, manual_path: "" };
  }, [templateList, selectedTemplate]);

  // Capacidades reales de visión de un modelo del inventario, para re-ligar la
  // intención de una receta: lo embebido es propiedad del .gguf; los sidecars
  // son los mismos que el escaneo ofrece al picker de la GroupCard (nunca una
  // ruta guardada de un modelo anterior).
  const visionCapabilities = useCallback((modelId) => {
    const model = modelId ? modelList.find((m) => m.id === modelId) || null : null;
    const group = groupList.find((g) => g.base_models.some((m) => m.id === modelId)) ?? null;
    const mmprojPaths = (group?.mmproj_models ?? []).map((m) => m.path).filter(Boolean);
    if (mmprojPaths.length === 0 && model?.mmproj_path) mmprojPaths.push(model.mmproj_path);
    return { embeddedVision: Boolean(model?.has_vision_embedded), mmprojPaths };
  }, [modelList, groupList]);

  // Modo automático (F4): comando estricto -m + --port. Grisea los 16
  // toggles y sus controles (el payload hace bypass total de la config).
  const autoMode = Boolean(launchConfig.auto_mode);

  // P1.5: disponibilidad por build — el probe (flags de /backend-info) dice
  // qué soporta esta build. probe fallido (probed=false) -> null = todo
  // habilitado (filter_command sigue protegiendo en el backend).
  const supportedFlags = useMemo(
    () => (backendInfo?.probed ? new Set(backendInfo.flags || []) : null),
    [backendInfo]
  );
  const isBuildUnavailable = (id) => {
    const flag = TOGGLE_GROUPS[id].flag;
    return Boolean(supportedFlags && !supportedFlags.has(flag));
  };
  // disabled de toggles Y controles: modo auto ON o build sin el flag.
  const isToggleUnavailable = (id) => autoMode || isBuildUnavailable(id);
  const toggleTitle = (id) => {
    const flag = TOGGLE_GROUPS[id].flag;
    if (isBuildUnavailable(id)) {
      return t("launcher.toggleUnavailable", { build: backendInfo?.build || "?", flag });
    }
    return probeHelp(flag);
  };
  // P8: ayuda oficial del flag (del probe de /backend-info) como etiqueta
  // visible. Sin probe o flag ausente en la build -> "" (no se muestra nada).
  const probeHelp = (flag) => backendInfo?.flag_help?.[flag] || "";
  // OFF -> null en los campos del grupo (el builder salta lo que es None).
  const applyToggles = useCallback((cfg) => {
    const out = { ...cfg };
    for (const [id, group] of Object.entries(TOGGLE_GROUPS)) {
      if (id === "fit") {
        // El toggle fit ES el valor: --fit es on|off y el default de la build
        // es 'on', así que el payload debe reflejar el toggle, no cfg.fit
        // (que puede quedar false tras restaurar un proceso corriendo).
        out.fit = Boolean(toggles.fit);
        continue;
      }
      if (toggles[id]) continue;
      for (const f of group.fields) out[f] = null;
    }
    return out;
  }, [toggles]);
  const setToggle = useCallback((id, value) => {
    setToggles((prev) => ({ ...prev, [id]: value }));
  }, []);

  // Preview del comando. Se re-pide con debounce cuando cambia la config, y
  // solo mientras el bloque está abierto: así mover un slider no dispara una
  // request por frame.
  useEffect(() => {
    if (!showCommand || !selectedId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const previewCfg = applyToggles(launchConfig);
        const res = await fetch("/api/launcher/preview-command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(autoMode
            ? { model_id: selectedId, host: launchConfig.host, port: launchConfig.port, auto_mode: true, chat_template_text: normalizeChatTemplateText(previewCfg.chat_template_text) }
            : { model_id: selectedId, ...previewCfg, chat_template_text: normalizeChatTemplateText(previewCfg.chat_template_text) }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setCommandPreview(null);
          setCommandError(data?.detail ? String(data.detail) : t("launcher.errors.commandBuild"));
          return;
        }
        setCommandError(null);
        setCommandPreview(data);
      } catch {
        if (!cancelled) {
          setCommandPreview(null);
          setCommandError(t("launcher.errors.commandFetch"));
        }
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showCommand, selectedId, launchConfig, applyToggles]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Un 500 con body JSON ({"detail": ...}) no es un array: sin el
        // chequeo de res.ok, setModelList(object) rompe el render (TypeError
        // en modelList.find) y cae al errorElement en vez del toast/reintento.
        const [models, groups, tpls] = await Promise.all([
          fetch("/api/models").then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
          fetch("/api/models/groups").then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
          fetch("/api/launcher/templates").then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
        ]);
        if (cancelled) return;
        setModelList(models);
        setGroupList(groups);
        setTemplateList(Array.isArray(tpls) ? tpls : []);
      } catch {
        if (!cancelled) setError(t("launcher.errLoadInventory"));
      } finally {
        if (!cancelled) setLoading(false);
      }

      // Restaurar el proceso activo si el backend sigue corriendo un modelo
      try {
        const statusRes = await fetch("/api/launcher/status");
        const allProcesses = await statusRes.json();
        if (cancelled || !Array.isArray(allProcesses)) return;
        const activeProcess = allProcesses.find((p) => p.state !== "stopped");
        if (activeProcess) {
          setProcessInfo(activeProcess);
          if (activeProcess.model_id) setSelectedId(activeProcess.model_id);
          if (activeProcess.launch_config) {
            // La config del proceso vivo manda sobre el preset sugerido por
            // la metadata: es lo que realmente está corriendo.
            samplingTouchedRef.current = true;
            setLaunchConfig((prev) => ({ ...prev, ...migrateLegacySpecFields(activeProcess.launch_config) }));
            // P1.5: los toggles OFF quedaron como null en la config serializada.
            setToggles((prev) => ({ ...prev, ...togglesFromConfig(activeProcess.launch_config) }));
          }
        }
      } catch { /* sin proceso activo que restaurar */ }

      // Build del binario: informativo, nunca bloquea la carga del Launcher.
      try {
        const infoRes = await fetch("/api/launcher/backend-info");
        if (!cancelled && infoRes.ok) setBackendInfo(await infoRes.json());
      } catch { /* backend sin binario configurado todavía */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Chip "Runtime": estado inicial en un solo round-trip (status + config
  // para detectar el modo experto). Informativo: nunca bloquea la carga.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/runtime/status").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/config").then((r) => r.json()).catch(() => null),
    ]).then(([rt, cfg]) => {
      if (cancelled) return;
      setRuntimeStatus(rt);
      setExpertBinary(Boolean(cfg?.backends?.llama_server?.binary_path));
    });
    return () => { cancelled = true; };
  }, []);

  // Si la descarga empezó en el onboarding/Config, el chip la sigue hasta
  // que pasa a "ready" (o error).
  useEffect(() => {
    if (runtimeStatus?.state !== "downloading") return undefined;
    const id = setInterval(() => {
      fetch("/api/runtime/status")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((rt) => { if (rt) setRuntimeStatus(rt); });
    }, 4000);
    return () => clearInterval(id);
  }, [runtimeStatus?.state]);

  // Metadata real del GGUF del modelo seleccionado
  useEffect(() => {
    if (!selectedId) { setModelMeta(null); return undefined; }
    let cancelled = false;
    setModelMeta(null);
    fetch(`/api/models/${selectedId}/metadata`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((meta) => {
        if (cancelled || !meta) return;
        setModelMeta(meta);
        if (meta.error) return;
        if (samplingTouchedRef.current) return;
        // El general.sampling del GGUF (valores del autor del cuantizado)
        // gana sobre la heurística thinking/instruct.
        const auto = meta.suggested_sampling;
        if (auto && Object.keys(auto).length > 0) {
          setLaunchConfig((prev) => ({
            ...prev,
            sampling_preset: "auto",
            ...auto,
          }));
          return;
        }
        const preset = meta.suggested_preset;
        if (preset && SAMPLING_PRESETS[preset]) {
          setLaunchConfig((prev) => ({
            ...prev,
            sampling_preset: preset,
            ...SAMPLING_PRESETS[preset],
          }));
        }
      })
      .catch(() => {
        if (!cancelled) setModelMeta({ error: t("launcher.errors.modelMeta") });
      });
    return () => { cancelled = true; };
  }, [selectedId]);

  // VRAM estimada del modelo seleccionado; depende de los parámetros que la
  // mueven (n_ctx, tipos de KV, slots, modo de especulación). Con debounce
  // corto para no disparar una fetch por cada dígito al editar n_parallel.
  // LL-4 U4: se manda el spec_type del selector para que la estimación
  // incluya el coste real del draft (el backend re-estima el draft por fila
  // de contexto y responde spec_budget con lo que realmente aplicó).
  useEffect(() => {
    if (!selectedId) { setVramEstimate(null); return undefined; }
    let cancelled = false;
    setVramEstimate(null);
    const params = new URLSearchParams({
      n_ctx: String(launchConfig.n_ctx),
      cache_type_k: launchConfig.cache_type_k,
      cache_type_v: launchConfig.cache_type_v,
      n_parallel: String(launchConfig.n_parallel),
      flash_attn: String(launchConfig.flash_attn),
      spec_type: launchConfig.spec_type,
    });
    if ((launchConfig.draft_model || "").trim()) params.set("draft_model", launchConfig.draft_model.trim());
    if (launchConfig.spec_type === "draft-mtp") params.set("mtp_embedded", String(launchConfig.mtp_embedded));
    // LL-4 U6: la visión se presupuesta según la selección REAL, la misma
    // regla que aplica handleLaunch vía applyToggles: toggle OFF = no se carga
    // --mmproj; ON con path = tamaño real de ESE archivo; ON sin path = visión
    // embebida (sus pesos ya están dentro del .gguf principal).
    params.set("use_vision", String(Boolean(toggles.mmproj)));
    const visionPath = (launchConfig.mmproj_path || "").trim();
    if (toggles.mmproj && visionPath) params.set("vision_path", visionPath);
    const timer = setTimeout(() => {
      fetch(`/api/models/${selectedId}/vram-estimate?${params}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (!cancelled && data) setVramEstimate(data); })
        .catch(() => { /* sin estimación: la tarjeta simplemente no se muestra */ });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [selectedId, launchConfig.n_ctx, launchConfig.cache_type_k, launchConfig.cache_type_v, launchConfig.n_parallel, launchConfig.flash_attn, launchConfig.spec_type, launchConfig.draft_model, launchConfig.mtp_embedded, launchConfig.mmproj_path, toggles.mmproj]);

  // Preflight base↔draft (LL-4 U4, endpoint de U2): AVISO heurístico
  // pre-lanzamiento sobre el path que la UI va a usar realmente. Nunca
  // bloquea: el ground-truth del rechazo está en el log de llama-server (U5).
  useEffect(() => {
    const draftPath = (launchConfig.draft_model || "").trim();
    if (!selectedId || !isDraftMode(launchConfig.spec_type) || !draftPath) {
      setDraftPreflight(null);
      return undefined;
    }
    let cancelled = false;
    setDraftPreflight(null);
    const timer = setTimeout(() => {
      fetch(`/api/models/${selectedId}/draft-preflight?draft_path=${encodeURIComponent(draftPath)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (!cancelled && data) setDraftPreflight(data); })
        .catch(() => { /* sin preflight: simplemente no se muestra el aviso */ });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [selectedId, launchConfig.spec_type, launchConfig.draft_model]);

  useEffect(() => {
    if (!selectedId) { setProcessInfo(null); return undefined; }
    let cancelled = false;
    fetch("/api/launcher/status")
      .then((r) => r.json())
      .then((all) => {
        if (cancelled || !Array.isArray(all)) return;
        const existing = all.find((p) => p.model_id === selectedId && p.state !== "stopped");
        setProcessInfo(existing || null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId]);

  useEffect(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    if (!processInfo || processInfo.state !== "starting") return undefined;
    pollRef.current = setInterval(() => {
      fetch(`/api/launcher/status/${processInfo.process_id}`)
        .then((r) => r.json())
        .then((info) => setProcessInfo(info))
        .catch(() => {});
    }, 2000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); pollRef.current = null; };
  }, [processInfo]);

  // AG-1: estado del bridge para la card "Agentes" (toggle vigente + modelos
  // publicados). Se consulta al montar, en cada cambio de estado del proceso y
  // cuando se guarda la config (el toggle vive en Config).
  const refreshBridgeStatus = useCallback(() => {
    fetch("/api/agent-bridge/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => { if (s) setBridgeStatus(s); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshBridgeStatus();
    const onConfigSaved = () => refreshBridgeStatus();
    window.addEventListener(CONFIG_SAVED_EVENT, onConfigSaved);
    return () => window.removeEventListener(CONFIG_SAVED_EVENT, onConfigSaved);
  }, [refreshBridgeStatus, processInfo?.state]);

  const bridgePublished = Boolean(
    processInfo && bridgeStatus?.enabled &&
    bridgeStatus.published?.some((p) => p.process_id === processInfo.process_id)
  );

  // POST /api/agent-bridge/launch: abre la TUI de OpenCode en una ventana
  // propia (el backend detecta el CLI; si no está, muestra el error acá).
  async function openOpenCode() {
    setBridgeOpening(true);
    setBridgeLaunchError(null);
    try {
      const res = await fetch("/api/agent-bridge/launch", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.launched) {
        setBridgeLaunchError(
          data.error === "opencode_cli_not_found"
            ? t("launcher.bridgeOpenNotFound")
            : t("launcher.bridgeOpenFail")
        );
      }
    } catch {
      setBridgeLaunchError(t("launcher.bridgeOpenFail"));
    } finally {
      setBridgeOpening(false);
    }
  }

  // Scroll al panel de configuración cuando se entra desde "Configurar"
  useEffect(() => {
    if (scrollTick === 0) return;
    configPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [scrollTick]);

  // Cerrar el dropdown de templates al clickear afuera
  useEffect(() => {
    if (!templateOpen) return undefined;
    function handleDocClick(event) {
      if (templateBoxRef.current && !templateBoxRef.current.contains(event.target)) {
        setTemplateOpen(false);
      }
    }
    document.addEventListener("mousedown", handleDocClick);
    return () => document.removeEventListener("mousedown", handleDocClick);
  }, [templateOpen]);

  function updateConfig(patch) { setLaunchConfig((prev) => ({ ...prev, ...patch })); }

  function applySamplingPreset(preset) {
    samplingTouchedRef.current = true;
    // "auto" no está en SAMPLING_PRESETS: sus valores son los del GGUF.
    const values = preset === "auto"
      ? (modelMeta?.suggested_sampling || {})
      : SAMPLING_PRESETS[preset];
    updateConfig({
      sampling_preset: preset,
      ...(preset !== "custom" ? values : {}),
    });
  }

  // Mover cualquier slider de sampling pasa el preset a "custom".
  function updateSampling(patch) {
    samplingTouchedRef.current = true;
    updateConfig({ ...patch, sampling_preset: "custom" });
  }

  const reloadTemplates = useCallback(async () => {
    try {
      const tpls = await fetch("/api/launcher/templates").then((r) => r.json());
      setTemplateList(Array.isArray(tpls) ? tpls : []);
    } catch { setActionError(t("launcher.errReloadTemplates")); }
  }, []);

  function applyTemplate(name) {
    setSelectedTemplate(name);
    const tpl = templateList.find((t) => t.name === name);
    if (tpl && tpl.params) {
      // P1.5 F5: el snapshot trae el estado de toggles y el modo automático.
      // Compat: un template viejo sin `toggles` restaura todo ON (los grupos
      // que no estén en el snapshot guardado usan su default ON).
      setToggles(tpl.params.toggles
        ? { ...DEFAULT_TOGGLES, ...tpl.params.toggles }
        : { ...DEFAULT_TOGGLES });
      // `toggles` y `vision_intent` no son campos de launchConfig: se sacan
      // antes de merguear (vision_intent se procesa aparte, ver abajo).
      const { toggles: _toggles, vision_intent: _visionIntent, ...configParams } = tpl.params;
      // Templates guardados antes de LL-4 traen los campos MTP viejos: se
      // normalizan acá, no en el backend (el backend no migra cuando el
      // payload ya trae un spec_type explícito).
      const merged = migrateLegacySpecFields(configParams);
      // F-4 TPL-VISION-RELINK: la receta que pide visión se re-liga al modelo
      // realmente seleccionado, con la ruta medida del inventario (el scan solo
      // lista archivos que existen — mismo patrón que el override mmproj del
      // MCP). Si el modelo no ofrece visión, la receta simplemente no la aplica
      // y el panel queda apagado: sin path inventado y sin avisos.
      // La intención se lee del propio tpl: `selectedTemplate` todavía apunta a
      // la plantilla anterior cuando applyTemplate recién empieza.
      const intent = templateVisionIntent(tpl.params);
      if (intent.enabled && selectedId) {
        const resolved = resolveVisionTemplate(intent, visionCapabilities(selectedId));
        if (resolved.enabled) {
          merged.mmproj_path = resolved.path || null;
          setToggles((prev) => ({ ...prev, mmproj: true }));
        }
      }
      updateConfig(merged);
      // Un template guardado trae su propio sampling: no dejamos que la
      // metadata del modelo lo sobrescriba después.
      if (Object.prototype.hasOwnProperty.call(tpl.params, "sampling_preset")) {
        samplingTouchedRef.current = true;
      }
      setCustomCtx(false);
    }
  }

  // M6 / A2: draft a partir del hardware detectado (con el modelo seleccionado
  // si hay uno). Rellena el formulario pero NO persiste nada: el usuario
  // revisa y guarda con saveTemplate.
  async function suggestFromHardware() {
    setHwSuggesting(true);
    setActionError(null);
    try {
      const res = await fetch("/api/hardware/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selectedId ? { model_id: selectedId } : {}),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setHwDraft(data);
      const params = migrateLegacySpecFields(data.params);
      if (params && Object.keys(params).length > 0) {
        updateConfig(params);
        // Un parámetro con su toggle OFF no se emite al lanzar: reactivar los
        // grupos que el draft toca para que la sugerencia sea la real.
        const touched = Object.keys(params);
        setToggles((prev) => {
          const next = { ...prev };
          for (const [group, def] of Object.entries(TOGGLE_GROUPS)) {
            if (def.fields.some((f) => touched.includes(f))) next[group] = true;
          }
          return next;
        });
        // El n_ctx del motor siempre es un valor de la escalera (base 4k–32k,
        // más los pasos extendidos 65k–131k que habilita la ficha del modelo,
        // A2F-1), y todos son presets del select: la vista custom queda
        // innecesaria.
        setCustomCtx(false);
        const scope = data.params.gpu_mode === "cpu_only" ? "cpu" : "gpu";
        const date = new Date().toISOString().slice(0, 10);
        setNewTemplateName(t("hardware.suggestedName", { scope, date }));
      }
    } catch {
      setActionError(t("hardware.suggestError"));
    } finally {
      setHwSuggesting(false);
    }
  }

  async function saveTemplate() {
    const name = newTemplateName.trim();
    if (!name) return;
    const params = Object.fromEntries(TEMPLATE_FIELDS.map((k) => [k, launchConfig[k]]));
    // P1.5 F5: snapshot de los toggles (estado por grupo, no solo valores).
    params.toggles = { ...toggles };
    // F-4 TPL-VISION-RELINK: la receta guarda la INTENCIÓN de visión, no la
    // ruta de un modelo concreto (mmproj_path sigue fuera de TEMPLATE_FIELDS a
    // propósito). El path solo viaja cuando NO es el que el escaneo detectó
    // para este modelo: una elección explícita entre varios sidecars o un path
    // manual. Si coincide con lo detectado se omite: al aplicar se re-liga.
    params.vision_intent = visionIntentFromState({
      enabled: Boolean(toggles.mmproj),
      mmprojPath: launchConfig.mmproj_path,
      detectedPaths: visionCapabilities(selectedId).mmprojPaths,
    });
    setActionError(null);
    try {
      const res = await fetch("/api/launcher/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, builtin: false, params }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "save_template_failed");
      }
      const saved = await res.json();
      await reloadTemplates();
      setNewTemplateName("");
      setSelectedTemplate(saved.name);
    } catch (err) {
      setActionError(typeof err.message === "string" && err.message !== "save_template_failed" ? err.message : t("launcher.errSaveTemplate"));
    }
  }

  async function deleteTemplate(name) {
    setActionError(null);
    try {
      const res = await fetch(`/api/launcher/templates/${encodeURIComponent(name)}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || t("launcher.errDeleteTemplate"));
      }
      await reloadTemplates();
      if (selectedTemplate === name) setSelectedTemplate("");
    } catch (err) {
      setActionError(typeof err.message === "string" ? err.message : t("launcher.errDeleteTemplate"));
    }
  }

  // Seleccionar un modelo desde una GroupCard: NO lanza, solo preselecciona
  // el modelo + los overrides y lleva al panel de configuración.
  const handleSelectModel = useCallback((modelId, configOverrides = null, announce = true) => {
    setSelectedId(modelId);
    if (configOverrides && Object.keys(configOverrides).length > 0) {
      // Viene de una GroupCard: trae la decisión explícita del usuario sobre
      // especulación (spec_type/draft_model) y visión.
      setLaunchConfig((prev) => ({ ...prev, ...configOverrides }));
      // Link: el toggle de visión sigue al checkbox de la GroupCard
      // (sin path, OFF).
      setToggles((prev) => ({ ...prev, mmproj: Boolean(configOverrides.mmproj_path) }));
    } else {
      // Viene de la vista List (sin overrides): se derivan los defaults del
      // propio modelo, para que no quede pegada la config del modelo anterior.
      const model = modelList.find((m) => m.id === modelId);
      const group = groupList.find((g) => g.base_models.some((m) => m.id === modelId)) ?? null;
      // Preselección honesta: solo modos con soporte REAL detectado (cabeza
      // embebida o sidecar en la carpeta). El path del sidecar detectado se
      // preselecciona también — List no tiene picker, pero lanzar un modo
      // draft sin archivo sería 422.
      const embeddedMtp = Boolean(model?.mtp_embedded);
      const mtpSidecars = (group?.mtp_models ?? []).length;
      const dflashSidecars = (group?.draft_models ?? []).filter(
        (m) => specTypeForDraftFilename(m.filename ?? m.name) === "draft-dflash",
      ).length;
      const specType = defaultSpecMode({ embeddedMtp, mtpSidecars, dflashSidecars });
      const draftPath =
        specType === "draft-dflash"
          ? (group?.draft_models?.[0]?.path ?? "")
          : specType === "draft-mtp" && mtpSidecars > 0
            ? (group?.mtp_models?.[0]?.path ?? "")
            : "";
      // El mmproj del modelo anterior no viaja: si la receta activa pide visión
      // se re-liga a lo que el NUEVO modelo ofrezca (F-4); si la receta no
      // pide visión, o este modelo no tiene, queda apagado.
      const relink = activeVisionIntent.enabled
        ? resolveVisionTemplate(activeVisionIntent, visionCapabilities(modelId))
        : { enabled: false, path: "" };
      setLaunchConfig((prev) => ({
        ...prev,
        spec_type: specType,
        draft_model: draftPath,
        mtp_embedded: specType === "draft-mtp" ? embeddedMtp : false,
        mmproj_path: relink.enabled ? relink.path : "",
      }));
      setToggles((prev) => ({ ...prev, mmproj: relink.enabled }));
    }
    setActionError(null);
    // Las emiciones en vivo de la card no arrastran la página al panel.
    if (announce) setScrollTick((tick) => tick + 1);
  }, [modelList, groupList, activeVisionIntent, visionCapabilities]);

  const handleLaunch = useCallback(async () => {
    if (!selectedModel) return;
    setLaunching(true);
    setActionError(null);
    try {
      // Modo automático (F4): bypass total — solo modelo + host + puerto;
      // el backend arma el comando estricto con los defaults de la build.
      if (autoMode) {
        const res = await fetch("/api/launcher/launch", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model_id: selectedModel.id, host: launchConfig.host, port: launchConfig.port, auto_mode: true, chat_template_text: normalizeChatTemplateText(launchConfig.chat_template_text) }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "launch_failed");
        setProcessInfo(data);
        return;
      }
      // Los selects opcionales usan "" como "automático"; el backend espera
      // null (no pasar el flag) — normalizar antes de enviar. P1.5: los
      // toggles OFF ya dejaron sus campos en null vía applyToggles.
      const toggled = applyToggles(launchConfig);
      const payload = {
        ...toggled,
        model_id: selectedModel.id,
        draft_model: toggled.draft_model || null,
        cache_type_k_draft: toggled.cache_type_k_draft || null,
        cache_type_v_draft: toggled.cache_type_v_draft || null,
        mmproj_path: toggled.mmproj_path || null,
        lora_path: toggled.lora_path || null,
        chat_template_text: normalizeChatTemplateText(toggled.chat_template_text),
      };
      const res = await fetch("/api/launcher/launch", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "launch_failed");
      setProcessInfo(data);
    } catch (err) {
      setActionError(typeof err.message === "string" ? err.message : t("launcher.errLaunch"));
    } finally { setLaunching(false); }
  }, [launchConfig, selectedModel, applyToggles]);

  async function handleStop() {
    if (!processInfo) return;
    setActionError(null);
    try {
      const res = await fetch(`/api/launcher/stop/${processInfo.process_id}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "stop_failed");
      setProcessInfo(data && data.state ? data : null);
    } catch { setActionError(t("launcher.errStop")); }
  }

  async function handleRestart() {
    if (!processInfo) return;
    setActionError(null);
    try {
      const res = await fetch(`/api/launcher/restart/${processInfo.process_id}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "restart_failed");
      setProcessInfo(data);
    } catch { setActionError(t("launcher.errRestart")); }
  }

  const isProcessActive = processInfo && processInfo.state !== "stopped";
  const badge = processInfo ? STATE_BADGE[processInfo.state] : null;
  const selectClasses = "w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-3 py-2 text-sm text-glyvex-text focus:outline-none focus:ring-2 focus:ring-glyvex-accent/60";
  const showCustomCtx = customCtx || !N_CTX_PRESETS.includes(launchConfig.n_ctx);

  const metaOk = modelMeta && !modelMeta.error;
  const nativeCtx = metaOk ? modelMeta.context_length : null;
  const ctxOverflow = Boolean(nativeCtx && launchConfig.n_ctx > nativeCtx);
  const thinkingUnsupported = Boolean(metaOk && modelMeta.enable_thinking_kwarg === false);
  const showSamplingSliders = advancedMode || launchConfig.sampling_preset === "custom";

  const samplingPanel = (
    <Panel icon={SlidersHorizontal} title="Sampling">
      <div className="flex gap-2">
        {(modelMeta?.suggested_sampling
          ? ["auto", "thinking", "instruct", "custom"]
          : ["thinking", "instruct", "custom"]
        ).map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => applySamplingPreset(preset)}
            className={
              "flex-1 px-3 py-2 rounded-md text-sm border " +
              (launchConfig.sampling_preset === preset
                ? "bg-glyvex-accent/15 border-glyvex-accent text-glyvex-accent"
                : "border-glyvex-border text-glyvex-muted hover:text-glyvex-text")
            }
          >
            {SAMPLING_PRESET_LABELS[preset]}
          </button>
        ))}
      </div>
      {!showSamplingSliders && (
        <div className="flex flex-wrap gap-2 text-xs font-mono text-glyvex-muted">
          {[
            ["temp", Number(launchConfig.temperature).toFixed(2)],
            ["top_p", Number(launchConfig.top_p).toFixed(2)],
            ["top_k", launchConfig.top_k],
            ["min_p", Number(launchConfig.min_p).toFixed(2)],
            ["presence", Number(launchConfig.presence_penalty).toFixed(2)],
            ["repeat", Number(launchConfig.repeat_penalty).toFixed(2)],
          ].map(([label, value]) => (
            <span key={label} className="px-2 py-1 rounded border border-glyvex-border bg-glyvex-veil-disabled">
              {label}: {value}
            </span>
          ))}
        </div>
      )}
      {showSamplingSliders && (
        <div className="space-y-3">
          <SamplingSlider label="Temperature" value={launchConfig.temperature} min={0} max={2} step={0.05}
            flagHelp={probeHelp("--temp")}
            onChange={(v) => updateSampling({ temperature: v })} />
          <SamplingSlider label="Top P" value={launchConfig.top_p} min={0} max={1} step={0.01}
            flagHelp={probeHelp("--top-p")}
            onChange={(v) => updateSampling({ top_p: v })} />
          <SamplingSlider label="Top K" value={launchConfig.top_k} min={0} max={100} step={1} digits={0}
            flagHelp={probeHelp("--top-k")}
            onChange={(v) => updateSampling({ top_k: v })} />
          <SamplingSlider label="Min P" value={launchConfig.min_p} min={0} max={1} step={0.01}
            flagHelp={probeHelp("--min-p")}
            onChange={(v) => updateSampling({ min_p: v })} />
          <SamplingSlider label="Presence penalty" value={launchConfig.presence_penalty} min={0} max={2} step={0.05}
            flagHelp={probeHelp("--presence-penalty")}
            onChange={(v) => updateSampling({ presence_penalty: v })} />
          <SamplingSlider label="Repeat penalty" value={launchConfig.repeat_penalty} min={1} max={2} step={0.05}
            flagHelp={probeHelp("--repeat-penalty")}
            onChange={(v) => updateSampling({ repeat_penalty: v })} />
        </div>
      )}
      {modelMeta && (
        <div className="space-y-1 pt-1 border-t border-glyvex-border-soft">
          {modelMeta.error ? (
            <p className="text-xs text-glyvex-muted-2">
              {t("launcher.ggufMetaError", { error: modelMeta.error })}
            </p>
          ) : (
            <>
              {nativeCtx && (
                <p className="text-xs text-glyvex-muted">
                  {t("launcher.nativeCtxTokens", { ctx: nativeCtx.toLocaleString() })}
                </p>
              )}
              {ctxOverflow && (
                <p className="text-xs text-amber-400">
                  {t("launcher.ctxOverflowWarning", { nCtx: Number(launchConfig.n_ctx).toLocaleString(), native: nativeCtx.toLocaleString() })}
                </p>
              )}
              {modelMeta.architecture && (
                <p className="text-xs text-glyvex-muted-2">
                  {t("launcher.architecture", { arch: modelMeta.architecture })}
                  {modelMeta.thinking_support ? t("launcher.supportsThinking") : ""}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );

  // La estimación de VRAM no es sampling: depende de n_ctx, cuantización y
  // offload, y es información de decisión ANTES de lanzar. Vive en su propia
  // card a ancho completo, debajo del grid de configuración y sobre Agents.
  const vramPanel = vramEstimate && vramEstimate.available && (
    <Panel icon={GaugeIcon} title={t("launcher.vramCardTitle")}>
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-sm">
          <span className={`inline-block w-2.5 h-2.5 rounded-full ${VRAM_STATE_DOT[vramEstimate.state] || VRAM_STATE_DOT.unknown}`} />
          <span className="font-medium">{t("launcher.vramEstimated", { total: vramEstimate.total_gb })}</span>
          {vramEstimate.pct !== null && (
            <span className="text-glyvex-muted">/ {vramEstimate.gpu_vram_gb} GB ({vramEstimate.pct}%)</span>
          )}
        </div>
        <p className="text-xs text-glyvex-muted">
          {t("launcher.vramWeightsKv", { w: vramEstimate.weights_gb, kv: vramEstimate.kv_gb })}
          {(vramEstimate.aux_components ?? []).map((c) => (
            // VRAM-MMPROJ: el desglose de los auxiliares reales que este launch
            // cargaría (mmproj/draft medidos desde el inventario); se listan
            // aparte para que quede claro qué parte del total no es el modelo.
            <span key={`${c.kind}-${c.label}`}> · {c.kind === "mmproj" ? t("launcher.vramAuxMmproj") : t("launcher.vramAuxSpec")} {c.size_gb} GB</span>
          ))}
          {vramEstimate.ssm_gb ? ` · SSM ${vramEstimate.ssm_gb} GB` : ""} · {t("launcher.vramCompute", { c: vramEstimate.compute_gb })}
          {vramEstimate.n_parallel > 1 ? ` · ${vramEstimate.n_parallel} slots` : ""}
        </p>
        {vramEstimate.aux_gb > 0 && (
          <p className="text-[11px] text-glyvex-muted-2">
            {t("launcher.vramAuxNote", { aux: vramEstimate.aux_gb })}
          </p>
        )}
        {Array.isArray(vramEstimate.legend) && vramEstimate.legend.length > 0 && (
          <div className="pt-1.5 border-t border-glyvex-border-soft">
            <p className="text-[11px] text-glyvex-muted-2 mb-1">
              {t("launcher.vramByContext")}
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5">
              {vramEstimate.legend.map((row) => (
                <span key={row.n_ctx} className="text-[11px] text-glyvex-muted">
                  <span className="font-medium">{N_CTX_LABELS[row.n_ctx] ?? `${Math.round(row.n_ctx / 1024)}K`}</span>{" "}
                  {row.total_gb} GB
                  {row.pct !== null && (
                    <span className={row.state === "no_cabe" ? "text-red-400" : row.state === "justo" ? "text-amber-400" : ""}>
                      {" "}({row.pct}%)
                    </span>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
        {vramEstimate.state === "no_cabe" && (
          <p className="text-xs text-red-400">
            {t("launcher.vramNoFit")}
          </p>
        )}
        {vramEstimate.state === "justo" && (
          <p className="text-xs text-amber-400">
            {t("launcher.vramJustFit")}
          </p>
        )}
        {vramEstimate.state === "unknown" && (
          <p className="text-xs text-glyvex-muted-2">
            {t("launcher.vramUnknown")}
          </p>
        )}
        {vramEstimate.is_moe && (
          <p className="text-xs text-glyvex-muted-2">
            {t("launcher.vramMoE")}
          </p>
        )}
        {/* LL-4 U4: con spec_type explícito el backend ya presupuesta el draft
            real (spec_budget + componente draft_model en aux_components); el
            viejo aviso mtp_available solo existía en modo legacy. */}
        {vramEstimate.spec_budget && vramEstimate.spec_budget.spec_type !== "none" && (
          <p className="text-[11px] text-glyvex-muted-2">
            {vramEstimate.spec_budget.note ?? t("launcher.vramSpecApplied", { mode: vramEstimate.spec_budget.spec_type })}
          </p>
        )}
      </div>
    </Panel>
  );

  // -- Estado del bloque de especulación del panel "Módulos opcionales"
  // (LL-4 U4). Espejo de lo que el builder/validator del backend hacen con
  // estos campos; los avisos son orientativos, nunca bloqueantes.
  const draftModeActive = isDraftMode(launchConfig.spec_type);
  const ngramModeActive = isNgramMode(launchConfig.spec_type);
  const draftPathFilled = Boolean((launchConfig.draft_model || "").trim());
  // draft-mtp con cabeza embebida y sin path no necesita archivo: el campo
  // se grisea (igual que antes con mtp_embedded).
  const draftInputDisabled = launchConfig.spec_type === "draft-mtp" && launchConfig.mtp_embedded && !draftPathFilled;
  const specWarnKey = specModeWarningKey(launchConfig.spec_type, launchConfig.draft_model, launchConfig.mtp_embedded);

  if (loading) return <p className="text-glyvex-bg-muted text-sm">{t("launcher.loadingModels")}</p>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold">Launcher</h1>
          {backendInfo && (
            <span
              className="text-xs font-mono px-2 py-0.5 rounded border border-glyvex-border-soft text-glyvex-bg-muted"
                title={
                  backendInfo.probed
                    ? `${backendInfo.version_line || "llama-server"}\n${t("launcher.probeTitleFlags", { n: backendInfo.flags?.length ?? 0 })}\n${backendInfo.path}`
                    : t("launcher.probeTitleFail")
                }
              >
                {backendInfo.probed
                  ? `llama.cpp ${backendInfo.build || t("launcher.buildUnknown")}`
                  : t("launcher.binaryNotDetected")}
            </span>
          )}
          {runtimeStatus?.platform === "Windows" && !expertBinary && (
            runtimeStatus.state === "ready" ? (
              <span
                className="text-xs px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                title={runtimeStatus.binary_path}
              >
                {(
                  // RT-16: con flavor instalado el badge muestra qué CUDA/
                  // aceleración quedó activa; sin dato (meta legacy o CPU) se
                  // pinta el texto original sin sufijo.
                  (() => {
                    const flavor = accelFlavorLabel(runtimeStatus.accel_flavor);
                    return flavor
                      ? t("launcher.runtimeReadyFlavor", { pin: runtimeStatus.pin, flavor })
                      : t("launcher.runtimeReady", { pin: runtimeStatus.pin });
                  })()
                )}
              </span>
            ) : runtimeStatus.state === "downloading" ? (
              <span className="flex items-center gap-1.5 text-xs px-2 py-0.5 rounded border border-glyvex-accent/40 bg-glyvex-accent/10 text-glyvex-accent">
                <Loader2 size={12} className="animate-spin" />
                {t("launcher.runtimeDownloading")}
              </span>
            ) : runtimeStatus.state === "outdated" ? (
              <button
                type="button"
                onClick={() => navigate("/config")}
                className="text-xs px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                title={t("launcher.runtimeOutdatedTitle")}
              >
                {t("launcher.runtimeOutdated")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/config")}
                className="text-xs px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                title={t("launcher.runtimeMissingTitle")}
              >
                {t("launcher.runtimeMissing")}
              </button>
            )
          )}
        </div>
        <div className="flex gap-1 bg-glyvex-card border border-glyvex-border-soft rounded-md p-1">
          <button type="button" onClick={() => setViewMode("group")} className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${viewMode === "group" ? "bg-glyvex-accent text-white" : "text-glyvex-muted hover:text-glyvex-text"}`}><LayoutGrid size={13} /> {t("launcher.viewGroup")}</button>
          <button type="button" onClick={() => setViewMode("list")} className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${viewMode === "list" ? "bg-glyvex-accent text-white" : "text-glyvex-muted hover:text-glyvex-text"}`}><ListIcon size={13} /> {t("launcher.viewList")}</button>
        </div>
      </div>

      {/* G3 rodaja 1: selector de motor con la jerarquía visible (Runtime
          primero y por defecto; los alternativos declaran su funcionalidad
          mínima). Textos: g3-motor-hierarchy.md §2.3/§2.4. */}
      <div className="flex items-center gap-1 bg-glyvex-card border border-glyvex-border-soft rounded-md p-1 w-fit">
        <button
          type="button"
          onClick={() => setEngine("local")}
          title={t("launcher.engineDefaultRecommended")}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${activeEngine === "local" ? "bg-glyvex-accent text-white" : "text-glyvex-muted hover:text-glyvex-text"}`}
        >
          <Cpu size={13} /> {t("launcher.engineRuntimeOption")}
          <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-300 bg-emerald-500/10 text-[10px] font-medium">
            {t("config.backendRecommendedBadge")}
          </span>
        </button>
        {netPerms.launcher && (
          <button
            type="button"
            onClick={() => setEngine("external")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs ${activeEngine === "external" ? "bg-glyvex-accent text-white" : "text-glyvex-muted hover:text-glyvex-text"}`}
          >
            <Server size={13} /> {t("launcher.engineExternalOption")}
          </button>
        )}
      </div>

      {/* G3 0.18.0 auto-detección (g3-connected-engines.md §2): card discreta bajo
          el selector SOLO si hay un motor respondiendo. Con permiso del módulo
          launcher: card de adopción («Conectar» prellena ExternalEngineCard).
          Sin permiso: aviso suave que dirige a Config → Red. Sin detección: cero UI. */}
      {detectCards.length > 0 && !detectDismissed && (
        <div className="space-y-2">
          {detectCards.map((card) => (
            <div
              key={card.engine}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-glyvex-border-soft bg-glyvex-card px-4 py-3"
            >
              <Server size={15} className="text-glyvex-accent" />
              <div className="flex-1 min-w-[240px]">
                <p className="text-[11px] uppercase tracking-wide text-glyvex-muted">
                  {t("launcher.detect.title")}
                </p>
                {card.kind === "connect" ? (
                  <button
                    type="button"
                    onClick={() => handleDetectConnect(card)}
                    className="mt-0.5 text-left text-sm text-glyvex-text hover:text-glyvex-accent"
                  >
                    {t("launcher.detect.connect", {
                      engine: card.label,
                      host: `${card.host}:${card.port}`,
                    })}
                  </button>
                ) : (
                  <p className="mt-0.5 text-sm text-glyvex-muted">
                    {t("launcher.detect.needPermission", {
                      engine: card.label,
                      host: `${card.host}:${card.port}`,
                      moduleLabel: t("config.network.module.launcher.label"),
                    })}
                  </p>
                )}
                {card.kind === "connect" && card.modelCount > 0 && (
                  <p className="text-xs text-glyvex-muted mt-0.5">
                    {t("launcher.detect.models", { count: card.modelCount })}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetectDismissed(true)}
                className="text-xs text-glyvex-muted hover:text-glyvex-text"
              >
                {t("launcher.detect.dismiss")}
              </button>
            </div>
          ))}
        </div>
      )}
      {detectDismissed && (
        <button
          type="button"
          onClick={() => {
            setDetectDismissed(false);
            runDetection();
          }}
          className="text-[11px] text-glyvex-muted hover:text-glyvex-text underline underline-offset-2"
        >
          {t("launcher.detect.recheck")}
        </button>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}

      {activeEngine === "external" ? (
        <ExternalEngineCard preset={detectPreset} />
      ) : (
        <>
      {viewMode === "group" ? (
        groupList.length === 0 ? (
          <p className="text-sm text-glyvex-bg-muted">{t("modelTable.emptyInventory")}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {groupList.map((g) => (
              <GroupCard key={g.group_id} group={g} onSelect={handleSelectModel}
                visionTemplate={activeVisionIntent.enabled ? activeVisionIntent : null} />
            ))}
          </div>
        )
      ) : (
        <ModelTable modelList={modelList} selectedId={selectedId} onSelect={(id) => handleSelectModel(id)} />
      )}

      {selectedModel && (
        <div ref={configPanelRef} className="space-y-6 scroll-mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-glyvex-bg-muted">{t("launcher.configuringFor")} <span className="text-glyvex-bg-text">{selectedModel.name}</span></p>
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-2 text-sm">
                <span className="text-glyvex-bg-muted">{t("launcher.auto")}</span>
                <Toggle onBg checked={autoMode} onChange={(v) => updateConfig({ auto_mode: v })}
                  disabled={advancedMode}
                  title={t("launcher.autoTitle")} />
              </span>
              <span className="flex items-center gap-2 text-sm">
                <span className="text-glyvex-bg-muted">{t("launcher.advanced")}</span>
                <Toggle onBg checked={advancedMode}
                  onChange={(v) => { setAdvancedMode(v); if (v) updateConfig({ auto_mode: false }); }} />
              </span>
              <button
                type="button"
                onClick={() => setShowCommand((v) => !v)}
                title={t("launcher.viewCommandTitle")}
                className={"flex items-center gap-2 px-3 py-2 rounded-md text-sm border " + (showCommand ? "border-glyvex-accent/60 text-glyvex-text bg-glyvex-card" : "border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card")}
              >
                <Terminal size={16} />
                {t("launcher.command")}
                {showCommand ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {isProcessActive && (
                <button type="button" onClick={handleRestart} className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card"><RotateCw size={16} />{t("launcher.restart")}</button>
              )}
              {isProcessActive ? (
                <button type="button" onClick={handleStop} className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-red-600 text-white hover:bg-red-500"><Square size={16} />STOP</button>
              ) : (
                <button type="button" onClick={handleLaunch} disabled={launching} className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"><Play size={16} />{launching ? t("launcher.launching") : t("launcher.launch")}</button>
              )}
            </div>
          </div>

          {actionError && <p className="text-sm text-red-400">{actionError}</p>}

          {showCommand && (
            <Panel icon={Terminal} title={t("launcher.commandPanelTitle")}>
              {commandError ? (
                <p className="text-xs text-red-400">{commandError}</p>
              ) : (
                <>
                  <p className="text-xs text-glyvex-muted">
                    {t("launcher.commandPreviewDesc")}
                    {commandPreview?.build ? t("launcher.commandPreviewBuild", { build: commandPreview.build }) : ""}
                    {t("launcher.commandPreviewMasked")}
                  </p>
                  <CommandBlock
                    argv={commandPreview?.command}
                    emptyHint={t("launcher.lmstudioEmpty")}
                  />
                  {commandPreview?.dropped?.length > 0 && (
                    <p className="text-xs text-amber-400">
                      {t("launcher.droppedFlags", { n: commandPreview.dropped.length })}{" "}
                      <span className="font-mono">{commandPreview.dropped.join(", ")}</span>
                    </p>
                  )}
                </>
              )}
            </Panel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
            <Panel icon={Sliders} title="Template">
              <Field label={t("launcher.templateLabel")}>
                <div className="relative" ref={templateBoxRef}>
                  <button type="button" onClick={() => setTemplateOpen((v) => !v)}
                    className={selectClasses + " flex items-center justify-between text-left"}>
                    <span className={selectedTemplate ? "truncate" : "truncate text-glyvex-muted"}>
                      {selectedTemplate || t("launcher.templateChoose")}
                    </span>
                    <ChevronDown size={14} className="shrink-0 text-glyvex-muted" />
                  </button>
                  {templateOpen && (
                    <div className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-md border border-glyvex-border-soft bg-glyvex-card shadow-lg">
                      <button type="button"
                        onClick={() => { setSelectedTemplate(""); setTemplateOpen(false); }}
                        className="w-full px-3 py-2 text-left text-sm text-glyvex-muted hover:bg-glyvex-veil">
                        {t("launcher.templateChoose")}
                      </button>
                      {templateList.length === 0 && (
                        <p className="px-3 py-2 text-sm text-glyvex-muted">{t("launcher.templateEmpty")}</p>
                      )}
                      {templateList.map((tpl) => (
                        <div key={tpl.name} className={"flex items-center gap-1 pr-1 hover:bg-glyvex-veil " + (tpl.name === selectedTemplate ? "bg-glyvex-accent/10" : "")}>
                          <button type="button"
                            onClick={() => { applyTemplate(tpl.name); setNewTemplateName(tpl.name); setTemplateOpen(false); }}
                            className="flex-1 min-w-0 px-3 py-2 text-left text-sm text-glyvex-text">
                            <span className="truncate block">{tpl.name}</span>
                            {tpl.builtin && <span className="text-xs text-glyvex-muted">{t("launcher.templateBuiltin")}</span>}
                          </button>
                          {!tpl.builtin && (
                            <button type="button" title={t("launcher.templateDelete", { name: tpl.name })}
                              onClick={(e) => { e.stopPropagation(); deleteTemplate(tpl.name); }}
                              className="p-2 rounded text-glyvex-muted hover:text-red-400 hover:bg-red-500/10 shrink-0">
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Field>
              <div className="flex gap-2">
                <input className={inputClasses} value={newTemplateName} onChange={(e) => setNewTemplateName(e.target.value)} placeholder={t("launcher.templateNamePlaceholder")} />
                <button type="button" onClick={saveTemplate} className="flex items-center gap-1 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text hover:bg-glyvex-card shrink-0"><Save size={14} />{t("launcher.save")}</button>
              </div>

              {/* M6 / A2: el draft se aplica al formulario y pre-nombra el
                  template; se guarda solo con el botón Save de arriba. */}
              <button type="button" onClick={suggestFromHardware} disabled={hwSuggesting}
                className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-accent text-glyvex-accent hover:bg-glyvex-accent/10 disabled:opacity-50">
                <Wand2 size={14} className={hwSuggesting ? "animate-pulse" : ""} />
                {hwSuggesting ? t("hardware.suggesting") : t("hardware.suggestButton")}
              </button>
              {hwDraft && (!hwDraft.params || Object.keys(hwDraft.params).length === 0) && (
                <p className="text-sm text-glyvex-muted">{t("hardware.noDraft")}</p>
              )}
              {hwDraft && ((hwDraft.rationale?.length ?? 0) > 0 || (hwDraft.warnings?.length ?? 0) > 0) && (
                <div className="rounded-md border border-glyvex-border-soft bg-glyvex-veil p-3 space-y-2">
                  {(hwDraft.rationale?.length ?? 0) > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-glyvex-muted">{t("hardware.rationaleTitle")}</p>
                      <ul className="mt-1 space-y-0.5">
                        {hwDraft.rationale.map((r, i) => (
                          <li key={i} className="text-xs text-glyvex-text">
                            <code className="text-glyvex-accent">{r.param}</code>{" — "}
                            {t(`hardware.rationale.${r.key}`, r.args ?? {})}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(hwDraft.warnings?.length ?? 0) > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-amber-400">{t("hardware.warningsTitle")}</p>
                      <ul className="mt-1 space-y-0.5">
                        {hwDraft.warnings.map((w, i) => (
                          <li key={i} className="text-xs text-amber-400">
                            {t(`hardware.warnings.${w.key}`, w.args ?? {})}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Panel>

            <Panel icon={Cpu} title={t("launcher.context")}>
              <Toggle label="n_ctx (--ctx-size)" checked={toggles.n_ctx}
                onChange={(v) => setToggle("n_ctx", v)}
                disabled={isToggleUnavailable("n_ctx")} title={toggleTitle("n_ctx")} />
              <Field label={t("launcher.ctxSizeLabel")} flagHelp={probeHelp("--ctx-size")}>
                <select className={selectClasses}
                  disabled={!toggles.n_ctx || isToggleUnavailable("n_ctx")}
                  value={showCustomCtx ? "custom" : launchConfig.n_ctx}
                  onChange={(e) => {
                    if (e.target.value === "custom") {
                      setCustomCtx(true);
                      updateConfig({ n_ctx: 0 });
                    } else {
                      setCustomCtx(false);
                      updateConfig({ n_ctx: Number(e.target.value) });
                    }
                  }}>
                  {N_CTX_PRESETS.map((v) => <option key={v} value={v}>{N_CTX_LABELS[v]}</option>)}
                  <option value="custom">{t("launcher.custom")}</option>
                </select>
              </Field>
              {showCustomCtx && (
                <Field label={t("launcher.ctxCustomLabel")} hint={t("launcher.ctxCustomHint")}>
                  <input type="number" min={1} className={inputClasses}
                    disabled={!toggles.n_ctx || isToggleUnavailable("n_ctx")}
                    value={launchConfig.n_ctx || ""}
                    onChange={(e) => updateConfig({ n_ctx: Number(e.target.value) })} />
                </Field>
              )}
              {nativeCtx && (
                <p className={"text-xs " + (ctxOverflow ? "text-amber-400" : "text-glyvex-muted")}>
                  {t("launcher.nativeCtx", { native: nativeCtx.toLocaleString(), current: Number(launchConfig.n_ctx).toLocaleString() })}
                </p>
              )}
              <Toggle label="n_batch (--batch-size)" checked={toggles.n_batch}
                onChange={(v) => setToggle("n_batch", v)}
                disabled={isToggleUnavailable("n_batch")} title={toggleTitle("n_batch")} />
              <Field label="n_batch" hint={t("launcher.nBatchHint")} flagHelp={probeHelp("--batch-size")}>
                <input type="number" className={inputClasses}
                  disabled={!toggles.n_batch || isToggleUnavailable("n_batch")}
                  value={launchConfig.n_batch} onChange={(e) => updateConfig({ n_batch: Number(e.target.value) })} />
              </Field>
              <Toggle label="n_ubatch (--ubatch-size)" checked={toggles.n_ubatch}
                onChange={(v) => setToggle("n_ubatch", v)}
                disabled={isToggleUnavailable("n_ubatch")} title={toggleTitle("n_ubatch")} />
              <Field label="n_ubatch" hint={t("launcher.nUbatchHint")} flagHelp={probeHelp("--ubatch-size")}>
                <input type="number" min={1} className={inputClasses}
                  disabled={!toggles.n_ubatch || isToggleUnavailable("n_ubatch")}
                  value={launchConfig.n_ubatch} onChange={(e) => updateConfig({ n_ubatch: Number(e.target.value) })} />
              </Field>
            </Panel>

            <Panel icon={GaugeIcon} title={t("launcher.acceleration")}>
              <Field label={t("launcher.mode")}>
                <div className="flex gap-2">
                  {["gpu_only", "cpu_only", "hybrid"].map((mode) => (
                    <button key={mode} type="button"
                      onClick={() => updateConfig({ gpu_mode: mode, n_gpu_layers: mode === "cpu_only" ? 0 : launchConfig.n_gpu_layers === 0 ? -1 : launchConfig.n_gpu_layers })}
                      className={"flex-1 px-3 py-2 rounded-md text-sm border " + (launchConfig.gpu_mode === mode ? "bg-glyvex-accent/15 border-glyvex-accent text-glyvex-accent" : "border-glyvex-border-soft text-glyvex-muted hover:text-glyvex-text")}>
                      {mode}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={t("launcher.gpuLayersLabel", { value: launchConfig.n_gpu_layers === -1 ? t("launcher.gpuLayersAll") : launchConfig.n_gpu_layers })} flagHelp={probeHelp("--n-gpu-layers")}>
                <input type="range" min={-1} max={100} value={launchConfig.n_gpu_layers} disabled={launchConfig.gpu_mode === "cpu_only"} onChange={(e) => updateConfig({ n_gpu_layers: Number(e.target.value) })} className="w-full accent-glyvex-accent" />
              </Field>
              <Field label={t("launcher.nCpuMoeLabel")} hint={t("launcher.nCpuMoeHint")} flagHelp={probeHelp("--n-cpu-moe")}>
                <input type="number" min={0} max={999} value={launchConfig.n_cpu_moe}
                  onChange={(e) => updateConfig({ n_cpu_moe: Math.max(0, Number(e.target.value)) })}
                  className={inputClasses} />
              </Field>
              <Field label={t("launcher.moeCacheMibLabel")} hint={t("launcher.moeCacheMibHint")} flagHelp={probeHelp("--moe-cache-mib")}>
                <input type="number" min={0} max={16384} step={512} value={launchConfig.moe_cache_mib}
                  onChange={(e) => updateConfig({ moe_cache_mib: Math.max(0, Number(e.target.value)) })}
                  className={inputClasses} />
              </Field>
            </Panel>

            {advancedMode && (
              <>
                <Panel icon={Sliders} title={t("launcher.memPrecision")}>
                  <div className="grid grid-cols-2 gap-3">
                    <Toggle label="cache_type_k" checked={toggles.cache_type_k}
                      onChange={(v) => setToggle("cache_type_k", v)}
                      disabled={isToggleUnavailable("cache_type_k")} title={toggleTitle("cache_type_k")} />
                    <Toggle label="cache_type_v" checked={toggles.cache_type_v}
                      onChange={(v) => setToggle("cache_type_v", v)}
                      disabled={isToggleUnavailable("cache_type_v")} title={toggleTitle("cache_type_v")} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="cache_type_k" flagHelp={probeHelp("--cache-type-k")}><select className={selectClasses}
                      disabled={!toggles.cache_type_k || isToggleUnavailable("cache_type_k")}
                      value={launchConfig.cache_type_k} onChange={(e) => updateConfig({ cache_type_k: e.target.value })}>{CACHE_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                    <Field label="cache_type_v" flagHelp={probeHelp("--cache-type-v")}><select className={selectClasses}
                      disabled={!toggles.cache_type_v || isToggleUnavailable("cache_type_v")}
                      value={launchConfig.cache_type_v} onChange={(e) => updateConfig({ cache_type_v: e.target.value })}>{CACHE_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                  </div>
                  {launchConfig.flash_attn && launchConfig.cache_type_k !== launchConfig.cache_type_v && (
                    <p className="text-xs text-red-400">
                      {t("launcher.faQuantsWarning")}
                    </p>
                  )}
                  <Toggle label="flash_attn" checked={launchConfig.flash_attn} onChange={(v) => updateConfig({ flash_attn: v })} help={probeHelp("--flash-attn")} />
                  <Field label="load_mode" hint={t("launcher.loadModeHint")} flagHelp={probeHelp("--load-mode")}>
                    <select className={selectClasses} value={launchConfig.load_mode} onChange={(e) => updateConfig({ load_mode: e.target.value })}>
                      {LOAD_MODE_OPTIONS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </Field>
                </Panel>

                <Panel icon={Puzzle} title={t("launcher.optionalModules")}>
                  <Field label={t("launcher.specTypeLabel")} hint={t("launcher.specTypeHint")} flagHelp={probeHelp("--spec-type")}>
                    <select className={selectClasses} value={launchConfig.spec_type}
                      onChange={(e) => updateConfig({ spec_type: e.target.value })}>
                      {SPEC_MODES.map((m) => <option key={m.value} value={m.value}>{t(`launcher.specModes.${m.value}`)}</option>)}
                    </select>
                  </Field>
                  {selectedModel.mtp_embedded && launchConfig.spec_type === "draft-mtp" && (
                    <Toggle
                      label={t("launcher.mtpEmbeddedLabel") + (selectedModel.mtp_embedded_layers ? t("launcher.mtpLayers", { count: selectedModel.mtp_embedded_layers }) : "")}
                      checked={launchConfig.mtp_embedded}
                      onChange={(v) => updateConfig({ mtp_embedded: v })}
                      help={probeHelp("--spec-type")}
                    />
                  )}
                  {draftModeActive && (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <Field
                          label="draft_model (path)"
                          hint={draftInputDisabled ? t("launcher.mtpEmbeddedHint") : t(`launcher.${DRAFT_HINT_KEYS[launchConfig.spec_type]}`)}
                          flagHelp={probeHelp("--spec-draft-model")}>
                          <div className="flex gap-2">
                            <input className={inputClasses}
                              value={launchConfig.draft_model || ""}
                              onChange={(e) => updateConfig({ draft_model: e.target.value })}
                              placeholder={draftInputDisabled ? t("launcher.noPathRequired") : "/models/draft.gguf"}
                              disabled={draftInputDisabled} />
                            {!draftInputDisabled && (
                              <BrowseButton label={t("launcher.browseGguf")} onBrowse={async () => {
                                const p = await pickFile(GGUF_FILTERS);
                                if (p) updateConfig({ draft_model: p });
                              }} />
                            )}
                          </div>
                        </Field>
                        <Field label="n_draft" hint={t("launcher.nDraftHint")} flagHelp={probeHelp("--spec-draft-n-max")}>
                          <input type="number" min="1" step="1" className={inputClasses} value={launchConfig.n_draft ?? ""} placeholder="auto"
                            onChange={(e) => updateConfig({ n_draft: e.target.value === "" ? null : Number(e.target.value) })} />
                        </Field>
                      </div>
                      {specWarnKey && (
                        <p className="text-xs text-red-400 -mt-2">
                          {t(`launcher.${specWarnKey}`)}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="cache_type_k (draft)" hint={t("launcher.draftKvHint")} flagHelp={probeHelp("--spec-draft-type-k")}>
                          <select className={selectClasses} value={launchConfig.cache_type_k_draft}
                            onChange={(e) => updateConfig({ cache_type_k_draft: e.target.value })}>
                            <option value="">{t("launcher.autoF16")}</option>
                            {CACHE_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </Field>
                        <Field label="cache_type_v (draft)" flagHelp={probeHelp("--spec-draft-type-v")}>
                          <select className={selectClasses} value={launchConfig.cache_type_v_draft}
                            onChange={(e) => updateConfig({ cache_type_v_draft: e.target.value })}>
                            <option value="">{t("launcher.autoF16")}</option>
                            {CACHE_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </Field>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="n_draft_min" hint={t("launcher.nDraftMinHint")} flagHelp={probeHelp("--spec-draft-n-min")}>
                          <input type="number" min="1" step="1" className={inputClasses} value={launchConfig.n_draft_min ?? ""}
                            onChange={(e) => updateConfig({ n_draft_min: e.target.value === "" ? null : Number(e.target.value) })} />
                        </Field>
                        <Field label="p_draft_min" hint={t("launcher.pDraftMinHint")} flagHelp={probeHelp("--spec-draft-p-min")}>
                          <input type="number" min="0" max="1" step="0.05" className={inputClasses} value={launchConfig.p_draft_min ?? ""}
                            onChange={(e) => updateConfig({ p_draft_min: e.target.value === "" ? null : Number(e.target.value) })} />
                        </Field>
                      </div>
                      {launchConfig.flash_attn &&
                        (launchConfig.cache_type_k_draft || "f16") !== (launchConfig.cache_type_v_draft || "f16") && (
                          <p className="text-xs text-red-400 -mt-2">
                            {t("launcher.draftFaQuantsWarning")}
                          </p>
                        )}
                      {/* Preflight base↔draft (U2): aviso heurístico sobre el
                          path que la UI va a lanzar. Nunca bloquea. */}
                      {draftPathFilled && draftPreflight && (
                        <div className="space-y-0.5">
                          {draftPreflight.available === false ? (
                            <p className="text-[11px] text-glyvex-muted-2">{t("launcher.specPreflightUnavailable", { error: draftPreflight.error })}</p>
                          ) : draftPreflight.ok ? (
                            <p className="text-[11px] text-emerald-400">{t("launcher.specPreflightOk")}</p>
                          ) : (
                            <p className="text-xs text-amber-400">
                              {t("launcher.specPreflightMismatch", { fields: (draftPreflight.mismatches ?? []).map((m) => `${m.field}: ${m.base} → ${m.draft}`).join(" · ") })}
                            </p>
                          )}
                          {draftPreflight.available !== false && (draftPreflight.unverified ?? []).length > 0 && (
                            <p className="text-[11px] text-glyvex-muted-2">{t("launcher.specPreflightUnverified", { fields: draftPreflight.unverified.join(", ") })}</p>
                          )}
                          {draftPreflight.note && <p className="text-[11px] text-glyvex-muted-2">{draftPreflight.note}</p>}
                        </div>
                      )}
                    </>
                  )}
                  {ngramModeActive && (
                    <>
                      <p className="text-xs text-glyvex-muted-2">{t("launcher.ngramModeNote")}</p>
                      <div className="grid grid-cols-3 gap-3">
                        {ngramFieldsForMode(launchConfig.spec_type).map((f) => (
                          <Field key={f} label={f} hint={t(`launcher.${NGRAM_HINT_KEYS[f]}`)} flagHelp={probeHelp(NGRAM_FIELD_FLAGS[f])}>
                            <input type="number" min="1" step="1" className={inputClasses}
                              value={launchConfig[f] ?? ""}
                              placeholder={String(NGRAM_DEFAULTS[launchConfig.spec_type][f])}
                              onChange={(e) => updateConfig({ [f]: e.target.value === "" ? null : Number(e.target.value) })} />
                          </Field>
                        ))}
                      </div>
                    </>
                  )}
                  <Toggle label="mmproj (--mmproj)" checked={toggles.mmproj}
                    onChange={(v) => {
                      setToggle("mmproj", v);
                      // Al activarlo se liga el archivo detectado si no hay
                      // path: lo que se ve en el campo es lo que se envía.
                      if (v && !launchConfig.mmproj_path && selectedModel?.mmproj_path) {
                        updateConfig({ mmproj_path: selectedModel.mmproj_path });
                      }
                    }}
                    disabled={isToggleUnavailable("mmproj")} title={toggleTitle("mmproj")} />
                  <Field
                    label={t("launcher.visionModulePath")}
                    hint={
                      selectedModel.has_vision_embedded
                        ? t("launcher.visionEmbeddedHint")
                        : selectedModel.has_mmproj
                          ? t("launcher.visionDetectedHint")
                          : undefined
                    }
                    flagHelp={probeHelp("--mmproj")}>
                    <div className="flex gap-2">
                      <input className={inputClasses}
                        disabled={!toggles.mmproj || isToggleUnavailable("mmproj")}
                        value={launchConfig.mmproj_path || (selectedModel.has_vision_embedded ? "" : (selectedModel.mmproj_path ?? ""))}
                        onChange={(e) => updateConfig({ mmproj_path: e.target.value })}
                        placeholder={selectedModel.has_vision_embedded ? t("launcher.noPathRequired") : "/models/mmproj.gguf"} />
                      {toggles.mmproj && !isToggleUnavailable("mmproj") && (
                        <BrowseButton label={t("launcher.browseGguf")} onBrowse={async () => {
                          const p = await pickFile(GGUF_FILTERS);
                          if (p) updateConfig({ mmproj_path: p });
                        }} />
                      )}
                    </div>
                  </Field>
                  <Field label="LoRA (path)" flagHelp={probeHelp("--lora")}>
                    <div className="flex gap-2">
                      <input className={inputClasses} value={launchConfig.lora_path || ""} onChange={(e) => updateConfig({ lora_path: e.target.value })} placeholder="/models/lora.gguf" />
                      <BrowseButton label={t("launcher.browseGguf")} onBrowse={async () => {
                        const p = await pickFile(GGUF_FILTERS);
                        if (p) updateConfig({ lora_path: p });
                      }} />
                    </div>
                  </Field>
                  <Field label={`lora_scale: ${Number(launchConfig.lora_scale).toFixed(2)}`} flagHelp={probeHelp("--lora-scale")}><input type="range" min={0} max={2} step={0.05} value={launchConfig.lora_scale} onChange={(e) => updateConfig({ lora_scale: Number(e.target.value) })} className="w-full accent-glyvex-accent" /></Field>
                </Panel>

                <Panel icon={BrainCircuit} title={t("launcher.reasoning")}>
                  <Toggle
                    label="thinking_enabled"
                    checked={launchConfig.thinking_enabled}
                    onChange={(v) => updateConfig({ thinking_enabled: v })}
                    disabled={thinkingUnsupported}
                    title={thinkingUnsupported ? (modelMeta.thinking_support
                      ? t("launcher.thinkingTitleNoKwarg")
                      : t("launcher.thinkingTitleUnsupported")) : undefined}
                    help={probeHelp("--reasoning")}
                  />
                  {thinkingUnsupported && (
                    <p className="text-xs text-glyvex-muted-2">
                      {modelMeta.thinking_support
                        ? t("launcher.thinkingNoKwargNote")
                        : t("launcher.thinkingUnsupportedNote")}
                    </p>
                  )}
                  {launchConfig.backend === "ollama" && (
                    <p className="text-xs text-amber-400">
                      {t("launcher.ollamaNoReasoning")}
                    </p>
                  )}
                  <Field label={`budget_tokens: ${launchConfig.budget_tokens === -1 ? "∞" : launchConfig.budget_tokens}`} flagHelp={probeHelp("--reasoning-budget")}>
                    <select className={selectClasses} disabled={!launchConfig.thinking_enabled || thinkingUnsupported} value={launchConfig.budget_tokens} onChange={(e) => updateConfig({ budget_tokens: Number(e.target.value) })}>
                      {BUDGET_PRESETS.map((v) => <option key={v} value={v}>{v.toLocaleString()}</option>)}
                      <option value={-1}>{t("launcher.budgetUnlimited")}</option>
                    </select>
                  </Field>
                  <p className="text-xs text-glyvex-muted -mt-2">
                    {t("launcher.budgetTokensNote")}
                  </p>
                  <Toggle
                    label={t("launcher.jinjaLabel")}
                    checked={launchConfig.jinja}
                    onChange={(v) => updateConfig({ jinja: v })}
                    help={probeHelp("--jinja")}
                  />
                  <Field label="reasoning_effort" flagHelp={probeHelp("--reasoning-effort")}>
                    <div className="flex gap-2 flex-wrap">
                    {/* "off" es un valor real de --reasoning-effort en el server
                        (desactiva el razonamiento en el template, a diferencia de
                        "none" que no emite el flag); los templates guardados con
                        off deben resaltarse aquí. */}
                      {["none", "off", "low", "medium", "high", "xhigh"].map((level) => (
                        <button key={level} type="button"
                            disabled={!launchConfig.jinja || thinkingUnsupported}
                          onClick={() => updateConfig({ reasoning_effort: level })}
                          className={
                            "px-3 py-1.5 rounded-md text-xs border capitalize " +
                            (launchConfig.reasoning_effort === level
                              ? "bg-glyvex-accent/15 border-glyvex-accent text-glyvex-accent "
                              : "border-glyvex-border text-glyvex-muted hover:text-glyvex-text ") +
                            "disabled:opacity-40 disabled:cursor-not-allowed"
                          }>
                          {level}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-glyvex-muted mt-1">
                      {t("launcher.jinjaNote")}
                    </p>
                  </Field>
                  <Toggle
                    label={t("launcher.noReasoningPreserveLabel")}
                    checked={launchConfig.no_reasoning_preserve}
                    disabled={thinkingUnsupported}
                    onChange={(v) => updateConfig({ no_reasoning_preserve: v })}
                    help={probeHelp("--no-reasoning-preserve")}
                  />
                  <p className="text-xs text-glyvex-muted -mt-2">
                    {t("launcher.noReasoningPreserveNote")}
                  </p>
                  <Field label={`reasoning_budget: ${launchConfig.reasoning_budget === -1 ? "∞" : launchConfig.reasoning_budget}`} flagHelp={probeHelp("--reasoning-budget")}>
                    <select className={selectClasses} disabled={thinkingUnsupported} value={launchConfig.reasoning_budget} onChange={(e) => updateConfig({ reasoning_budget: Number(e.target.value) })}>
                      <option value={-1}>{t("launcher.budgetUnlimited")}</option>
                      <option value={0}>{t("launcher.budgetImmediate")}</option>
                      {BUDGET_PRESETS.map((v) => <option key={v} value={v}>{v.toLocaleString()}</option>)}
                    </select>
                  </Field>
                  <p className="text-xs text-glyvex-muted -mt-2">
                    {t("launcher.reasoningBudgetNote")}
                  </p>
                </Panel>
              </>
            )}

            {samplingPanel}

            {metaOk && <ChatTemplateViewer meta={modelMeta} />}

            {/* CHAT-TPL-FLAG: solo modo avanzado, justo debajo del visor del
                template embebido (es la base desde la que se edita). */}
            {advancedMode && metaOk && (
              <ChatTemplateOverride
                cfg={launchConfig}
                updateConfig={updateConfig}
                meta={modelMeta}
                supported={supportedFlags}
                build={backendInfo?.build}
                flagHelp={probeHelp("--chat-template-file") || probeHelp("--chat-template")}
              />
            )}

            {advancedMode && (
              <>
                <Panel icon={Server} title={t("launcher.server")}>
                  <div className="grid grid-cols-2 gap-3">
                    <Toggle label="n_parallel (--parallel)" checked={toggles.n_parallel}
                      onChange={(v) => setToggle("n_parallel", v)}
                      disabled={isToggleUnavailable("n_parallel")} title={toggleTitle("n_parallel")} />
                    <Toggle label="n_threads (--threads)" checked={toggles.n_threads}
                      onChange={(v) => setToggle("n_threads", v)}
                      disabled={isToggleUnavailable("n_threads")} title={toggleTitle("n_threads")} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Host" flagHelp={probeHelp("--host")}><input className={inputClasses} value={launchConfig.host} onChange={(e) => updateConfig({ host: e.target.value })} /></Field>
                    <Field label="Port" flagHelp={probeHelp("--port")}><input type="number" className={inputClasses} value={launchConfig.port} onChange={(e) => updateConfig({ port: Number(e.target.value) })} /></Field>
                    <Field label="n_parallel (1–8)" flagHelp={probeHelp("--parallel")}><input type="number" min={1} max={8} className={inputClasses}
                      disabled={!toggles.n_parallel || isToggleUnavailable("n_parallel")}
                      value={launchConfig.n_parallel} onChange={(e) => updateConfig({ n_parallel: Number(e.target.value) })} /></Field>
                    <Field label="n_threads (-1 = auto)" flagHelp={probeHelp("--threads")}><input type="number" className={inputClasses}
                      disabled={!toggles.n_threads || isToggleUnavailable("n_threads")}
                      value={launchConfig.n_threads} onChange={(e) => updateConfig({ n_threads: Number(e.target.value) })} /></Field>
                  </div>
                  {launchConfig.n_parallel > 1 && !launchConfig.kv_unified && (
                    <p className="text-xs text-amber-400">
                      {t("launcher.kvParallelWarning", { n: launchConfig.n_parallel })}
                    </p>
                  )}
                  <Field label={t("launcher.apiKeyLabel")}><input className={inputClasses} type="password" autoComplete="off" value={launchConfig.api_key} onChange={(e) => updateConfig({ api_key: e.target.value })} placeholder={t("launcher.apiKeyPlaceholder")} /></Field>
                </Panel>

                <Panel icon={Waves} title={t("launcher.advRopeGroup")}>
                  <Toggle label="RoPE (--rope-scaling, grupo)" checked={toggles.rope}
                    onChange={(v) => setToggle("rope", v)}
                    disabled={isToggleUnavailable("rope")} title={toggleTitle("rope")} />
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="rope_freq_base" hint="0 = auto" flagHelp={probeHelp("--rope-freq-base")}>
                      <input type="number" min={0} step={1000} className={inputClasses}
                        disabled={!toggles.rope || isToggleUnavailable("rope")}
                        value={launchConfig.rope_freq_base}
                        onChange={(e) => updateConfig({ rope_freq_base: Number(e.target.value) })} />
                    </Field>
                    <Field label="rope_scaling_type" flagHelp={probeHelp("--rope-scaling")}>
                      <select className={selectClasses}
                        disabled={!toggles.rope || isToggleUnavailable("rope")}
                        value={launchConfig.rope_scaling_type}
                        onChange={(e) => updateConfig({ rope_scaling_type: e.target.value })}>
                        {ROPE_SCALING_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </Field>
                  </div>
                  {launchConfig.rope_scaling_type === "yarn" && (
                    <Field label="yarn_ext_factor" hint="-1 = auto" flagHelp={probeHelp("--yarn-ext-factor")}>
                      <input type="number" step={0.1} className={inputClasses}
                        disabled={!toggles.rope || isToggleUnavailable("rope")}
                        value={launchConfig.yarn_ext_factor}
                        onChange={(e) => updateConfig({ yarn_ext_factor: Number(e.target.value) })} />
                    </Field>
                  )}
                </Panel>
                <Panel icon={MemoryStick} title={t("launcher.advMemoryGroup")} defaultOpen={false}>
                  <Toggle label="numa" checked={launchConfig.numa} onChange={(v) => updateConfig({ numa: v })} help={probeHelp("--numa")} />
                  <Toggle label="no_kv_offload" checked={launchConfig.no_kv_offload} onChange={(v) => updateConfig({ no_kv_offload: v })} help={probeHelp("--no-kv-offload")} />
                  <Toggle label="cache_reuse (--cache-reuse)" checked={toggles.cache_reuse}
                    onChange={(v) => setToggle("cache_reuse", v)}
                    disabled={isToggleUnavailable("cache_reuse")} title={toggleTitle("cache_reuse")} />
                  <Field label={`cache_reuse: ${launchConfig.cache_reuse === 0 ? t("launcher.cacheReuseDisabled") : launchConfig.cache_reuse}`} flagHelp={probeHelp("--cache-reuse")}>
                    <input type="range" min={0} max={256} step={1} value={launchConfig.cache_reuse}
                      disabled={!toggles.cache_reuse || isToggleUnavailable("cache_reuse")}
                      onChange={(e) => updateConfig({ cache_reuse: Number(e.target.value) })}
                      className="w-full accent-glyvex-accent" />
                  </Field>
                  <Toggle label="grp_attn (--grp-attn-n/w, grupo)" checked={toggles.grp_attn}
                    onChange={(v) => setToggle("grp_attn", v)}
                    disabled={isToggleUnavailable("grp_attn")} title={toggleTitle("grp_attn")} />
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="grp_attn_n" hint={t("launcher.oneDisabled")} flagHelp={probeHelp("--grp-attn-n")}>
                      <input type="number" min={1} className={inputClasses} value={launchConfig.grp_attn_n}
                        disabled={!toggles.grp_attn || isToggleUnavailable("grp_attn")}
                        onChange={(e) => updateConfig({ grp_attn_n: Number(e.target.value) })} />
                    </Field>
                    {launchConfig.grp_attn_n > 1 && (
                      <Field label="grp_attn_w" flagHelp={probeHelp("--grp-attn-w")}>
                        <input type="number" min={1} className={inputClasses} value={launchConfig.grp_attn_w}
                          disabled={!toggles.grp_attn || isToggleUnavailable("grp_attn")}
                          onChange={(e) => updateConfig({ grp_attn_w: Number(e.target.value) })} />
                      </Field>
                    )}
                  </div>
                </Panel>
                <Panel icon={Flag} title={t("launcher.advCheckpointsCard")} defaultOpen={false}>
                  <div className="grid grid-cols-2 gap-3">
                    <Toggle label="ctx_checkpoints" checked={toggles.ctx_checkpoints}
                      onChange={(v) => setToggle("ctx_checkpoints", v)}
                      disabled={isToggleUnavailable("ctx_checkpoints")} title={toggleTitle("ctx_checkpoints")} />
                    <Toggle label="checkpoint_min_step" checked={toggles.checkpoint_min_step}
                      onChange={(v) => setToggle("checkpoint_min_step", v)}
                      disabled={isToggleUnavailable("checkpoint_min_step")} title={toggleTitle("checkpoint_min_step")} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="ctx_checkpoints" hint={t("launcher.ctxCheckpointsHint")} flagHelp={probeHelp("--ctx-checkpoints")}>
                      <input type="number" min={0} className={inputClasses} value={launchConfig.ctx_checkpoints}
                        disabled={!toggles.ctx_checkpoints || isToggleUnavailable("ctx_checkpoints")}
                        onChange={(e) => updateConfig({ ctx_checkpoints: Number(e.target.value) })} />
                    </Field>
                    <Field label="checkpoint_min_step" hint={t("launcher.checkpointMinStepHint")} flagHelp={probeHelp("--checkpoint-min-step")}>
                      <input type="number" min={512} step={512} className={inputClasses} value={launchConfig.checkpoint_min_step}
                        disabled={!toggles.checkpoint_min_step || isToggleUnavailable("checkpoint_min_step")}
                        onChange={(e) => updateConfig({ checkpoint_min_step: Number(e.target.value) })} />
                    </Field>
                  </div>
                </Panel>
                <Panel icon={Database} title={t("launcher.advKvSessionCard")} defaultOpen={false}>
                  <div className="grid grid-cols-2 gap-3">
                    <Toggle label="cache_ram (--cache-ram)" checked={toggles.cache_ram}
                      onChange={(v) => setToggle("cache_ram", v)}
                      disabled={isToggleUnavailable("cache_ram")} title={toggleTitle("cache_ram")} />
                    <Toggle label="fit_target (--fit-target)" checked={toggles.fit_target}
                      onChange={(v) => setToggle("fit_target", v)}
                      disabled={isToggleUnavailable("fit_target")} title={toggleTitle("fit_target")} />
                    <Toggle label="fit (--fit)" checked={toggles.fit}
                      onChange={(v) => setToggle("fit", v)}
                      disabled={isToggleUnavailable("fit")} title={toggleTitle("fit")} help={probeHelp("--fit")} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="cache_ram_mib" hint={t("launcher.cacheRamHint")} flagHelp={probeHelp("--cache-ram")}>
                      <input type="number" min={0} step={1024} className={inputClasses} value={launchConfig.cache_ram_mib}
                        disabled={!toggles.cache_ram || isToggleUnavailable("cache_ram")}
                        onChange={(e) => updateConfig({ cache_ram_mib: Number(e.target.value) })} />
                    </Field>
                    <Field label="fit_target_mib" hint={t("launcher.fitTargetHint")} flagHelp={probeHelp("--fit-target")}>
                      <input type="number" min={0} step={512} className={inputClasses} value={launchConfig.fit_target_mib}
                        disabled={!toggles.fit_target || isToggleUnavailable("fit_target")}
                        onChange={(e) => updateConfig({ fit_target_mib: Number(e.target.value) })} />
                    </Field>
                  </div>
                  <Toggle label={t("launcher.kvUnifiedLabel")} checked={launchConfig.kv_unified}
                    onChange={(v) => updateConfig({ kv_unified: v })} help={probeHelp("--kv-unified")} />
                  <Field label="kv_unified_per_slot" hint={t("launcher.kvUnifiedPerSlotHint")} flagHelp={probeHelp("--kv-unified-per-slot")}>
                    <input type="number" min={0} step={4096} className={inputClasses} value={launchConfig.kv_unified_per_slot}
                      onChange={(e) => updateConfig({ kv_unified_per_slot: Number(e.target.value) })} />
                  </Field>
                  <Field label="sleep_idle_seconds" hint={t("launcher.sleepIdleHint")} flagHelp={probeHelp("--sleep-idle-seconds")}>
                    <input type="number" min={0} step={60} className={inputClasses} value={launchConfig.sleep_idle_seconds}
                      onChange={(e) => updateConfig({ sleep_idle_seconds: Number(e.target.value) })} />
                  </Field>
                  <Toggle label={t("launcher.warmupLabel")} checked={launchConfig.warmup}
                    onChange={(v) => updateConfig({ warmup: v })} help={probeHelp("--warmup")} />
                  <Field label="lazy_mode" hint={t("launcher.lazyModeHint")} flagHelp={probeHelp("--lazy-mode")}>
                    <select className={selectClasses} value={launchConfig.lazy_mode} onChange={(e) => updateConfig({ lazy_mode: e.target.value })}>
                      {["auto", "on", "off"].map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </Field>
                  {/* EXP-UI: canal libre para flags que la Suite no modela (--ple /
                      tablas engram alternativas, --override-tensor, etc.). La UI solo
                      compone la lista de tokens; la validación (solo long-flags,
                      máx. 20, flags reservados) la hace el backend al lanzar y
                      devuelve 422 con el motivo. */}
                  <Field
                    label={t("launcher.experimentalArgsLabel")}
                    hint={t("launcher.experimentalArgsHint")}
                    flagHelp={probeHelp("--ple")}
                  >
                    <textarea
                      className={
                        "w-full bg-glyvex-veil-disabled border border-glyvex-border-soft rounded-md px-3 py-2 text-[11px] leading-relaxed " +
                        "text-glyvex-text font-mono placeholder:text-glyvex-muted/60 focus:outline-none " +
                        "focus:ring-2 focus:ring-glyvex-accent/60"
                      }
                      rows={2}
                      spellCheck={false}
                      placeholder="--ple <tabla-engram.gguf_file> --override-tensor <tensor>=CPU"
                      value={(launchConfig.extra_args || []).join(" ")}
                      onChange={(e) => updateConfig({
                        extra_args: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                      })}
                    />
                  </Field>
                </Panel>
              </>
            )}
          </div>

          {vramPanel}

          {bridgeStatus?.enabled && (
            <Panel icon={Bot} title={t("launcher.agentsCard")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-glyvex-text">OpenCode</p>
                  <p className="text-xs text-glyvex-muted">{t("launcher.agentsDesc")}</p>
                </div>
                <span className="px-2 py-0.5 rounded border text-xs font-medium border-emerald-500/40 text-emerald-300 bg-emerald-500/10">
                  {t("config.agentBridge.enabled")}
                </span>
              </div>

              <button
                type="button"
                onClick={openOpenCode}
                disabled={bridgeOpening}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-glyvex-accent text-white text-sm font-medium hover:opacity-90 disabled:opacity-50"
              >
                {bridgeOpening ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} />}
                {t("launcher.bridgeOpen")}
              </button>
              {bridgeLaunchError && <p className="text-xs text-red-400">{bridgeLaunchError}</p>}

              <div>
                <p className="text-xs text-glyvex-muted mb-1">{t("launcher.agentsPublishedTitle")}</p>
                {(bridgeStatus.published?.length ?? 0) === 0 ? (
                  <p className="text-xs text-glyvex-muted">{t("launcher.agentsPublishedEmpty")}</p>
                ) : (
                  <ul className="space-y-1">
                    {bridgeStatus.published.map((p) => (
                      <li key={p.process_id} className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-glyvex-text">{p.model_name}</span>
                        <span className="text-glyvex-muted">{p.host}:{p.port}</span>
                        {p.vision && (
                          <span className="px-1.5 py-0.5 rounded border border-sky-500/40 text-sky-300 bg-sky-500/10 text-[10px] font-medium">
                            {t("config.agentBridge.publishedVision")}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          )}

          {processInfo?.load_stats && <LoadCard loadStats={processInfo.load_stats} />}

          <Panel icon={GaugeIcon} title={t("launcher.processState")}>
            {!processInfo ? (
              <p className="text-sm text-glyvex-muted">{t("launcher.noActiveProcess")}</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  {badge && <span className={`px-2 py-1 rounded border text-xs font-medium ${badge.classes}`}>{badge.label}</span>}
                  {processInfo.pid && <span className="text-sm text-glyvex-muted">PID {processInfo.pid}</span>}
                  <span className="text-sm text-glyvex-muted">{processInfo.host}:{processInfo.port}</span>
                    {processInfo.state === "running" && <span className="text-sm text-emerald-400">{t("launcher.serverReady")}</span>}
                    {bridgePublished && (
                      <span className="px-2 py-1 rounded border text-xs font-medium border-emerald-500/40 text-emerald-300 bg-emerald-500/10">
                        {t("launcher.bridgePublished")}
                      </span>
                    )}
                </div>
                {processInfo.warning && <p className="text-sm text-amber-400">{processInfo.warning}</p>}
                {processInfo.error_message && <p className="text-sm text-red-400">{processInfo.error_message}</p>}
                {/* LL-4 U5: rechazo REAL de la especulación capturado del log
                    del propio llama-server (no un aviso heurístico nuestro):
                    el texto crudo va tal cual y la sugerencia se traduce por
                    kind. El proceso puede seguir vivo (spec degradada) o haber
                    caído — en ambos casos esto explica POR QUÉ. */}
                {processInfo.spec_rejections?.length > 0 && (
                  <div className="space-y-2 rounded border border-red-500/40 bg-red-500/10 p-2.5">
                    <p className="text-xs font-semibold text-red-300">{t("processSpec.title")}</p>
                    {processInfo.spec_rejections.map((r, i) => (
                      <div key={`${r.kind}-${i}`} className="space-y-1">
                        <p className="text-[11px] font-mono text-glyvex-text break-all">{r.line}</p>
                        <p className="text-xs text-amber-400">{t(`processSpec.hints.${r.kind}`)}</p>
                      </div>
                    ))}
                  </div>
                )}
                {processInfo.backend === "llama_server" && (
                  <ServerVitalsStrip processId={processInfo.process_id} state={processInfo.state} />
                )}
                {processInfo.command?.length > 0 && (
                  <details className="group">
                    <summary className="flex items-center gap-2 cursor-pointer text-xs text-glyvex-muted hover:text-glyvex-text select-none">
                      <Terminal size={13} />
                      {t("launcher.commandExecuted")}
                      <ChevronRight size={12} className="group-open:rotate-90 transition-transform" />
                    </summary>
                    <div className="mt-2">
                      <CommandBlock argv={processInfo.command} />
                    </div>
                  </details>
                )}
                <LogTerminal processId={processInfo.process_id} />
              </div>
            )}
          </Panel>
        </div>
      )}
        </>
      )}
    </div>
  );
}
