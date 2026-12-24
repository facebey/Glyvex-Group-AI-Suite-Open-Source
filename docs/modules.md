# Modules — technical detail

> **Language:** [Español](modules.es.md)

Per-module detail. The README carries the summary table; this is the how.

## M0 — Skeleton

Project base: FastAPI + React + configuration persisted in `data/config.json`
with dot-notation.

## M1 — Inventory

Scans the configured `model_dirs` (GGUF/GGML/safetensors), extracts
family/parameters/quantization from the filename and reads **GGUF metadata**
(arch, vocab, context, chat template, BOS/EOS), caches in `data/models.json`.

- **Detects embedded modules** in the `.gguf` itself (MTP/NextN head
  `*.nextn.*` and the vision encoder) by reading the header once.
- Incremental scan by `path+mtime`, progress via SSE.
- **Folder grouping** with variants (base + MTP + mmproj), tags per model.
- If the schema of header-derived fields changes
  (`MODELS_CACHE_SCHEMA_VERSION`), the cache is invalidated once and the next
  scan recalculates everything.

## M2 — Launcher

Starts `llama-server`/Ollama/LM Studio with `asyncio.subprocess`, predefined
hardware templates, live logs over WebSocket (collapses repeated "slots idle"
lines so the terminal does not get buried), async health check, clean
stop/restart (SIGTERM→SIGKILL).

- **Speculative decoding MTP/NextN:** origin of the draft embedded in the
  model, detected sidecar, or manual path (origin UI), flags `--spec-type
  draft-mtp` / `--spec-draft-model` / `--spec-draft-n-max` and the draft's own
  cache types (`--spec-draft-type-k/-v`).
- Starts `llama-server` with `--metrics` (Prometheus endpoint `/metrics`)
  to feed the process vitals (M8).
- **Binary capability probe:** reads `--help` once per build and drops the
  flags that build does not know (with a warning), so the app works against
  different builds without breaking. See
  [launcher-params.md](launcher-params.md) for the full parameter reference.
- **External backend (G3):** beyond launching processes, the Launcher
  **adopts** OpenAI-compatible servers already running (a Strata node on the
  LAN, Ollama, LM Studio, vLLM) by URL + API key with a model picker; the
  Suite never launches nor kills them. The engine selector shows which backend
  each endpoint really is and the hierarchy rationale (the embedded runtime
  comes first).
- **Local-network guard (`netguard.py`):** with the Config toggle on (the
  default) the Suite only connects to hosts on your own local network, and an
  endpoint with a public hostname is tagged "outside your network" in the UI.
  Config carries the master switch plus per-module switches for Chat,
  Benchmark and Launcher; with a module off, its external engine/endpoint
  fields are hidden.

## M3 — Chat

OpenAI-compatible chat interface with streaming (SSE), separation of
`thinking` blocks (reasoning) from response content, live t/s, TTFT and
generated tokens metrics (MetricsBar, computed in `stream_metrics.py` from
llama-server's `timings`: counts reasoning and tool rounds without inflating
or cutting the rates), generation cancellation (Esc), export to
JSON/Markdown.

- **Conversations in SQLite** with a message tree (regenerations =
  branches), search and history.
- **Attachments:** files and images (PDF, DOCX, PPTX, XLSX) with configurable
  limits and token estimation.
- **Native tool calling:** loop of the model's `tool_calls` with configurable
  rounds (`tools.max_rounds`) and activity visualization (ToolActivity).
- **Speech to text:** microphone in the composer (Web Speech API in the
  browser, fallback to **faster-whisper** in the backend, configurable
  language, default es-AR). See [speech-to-text.md](speech-to-text.md).
- **Endpoints:** Chat talks to any registered endpoint — one started by the
  Launcher or an adopted external server (with its propagated `api_key`). All
  of them pass the network guard (see M2).

## M4 — Benchmark

Suite of 58 prompts in 6 categories (programming, math, science,
logic, Spanish, network infrastructure) — extensible with **custom sets**
(CRUD) — run as a cancelable `asyncio.Task`, with progress over WebSocket,
per-prompt scoring (automatic keywords, optional **LLM judge**, manual
score), self-contained HTML report, run history in SQLite, **paired A/B mode** (a completed run A can
spawn a run B with the same set and sampling parameters — deliberately
sequential — and `/reports` shows a side-by-side PairView with per-prompt
alignment and an independent judge panel per side), run comparison and
`/reports` view with Recharts graphs. The benchmarked endpoint (and the
optional LLM judge's) passes the network guard (see M2): an endpoint outside
your network is honestly refused (422) instead of being benchmarked as if it
measured your hardware.

## M5 — Monitor

GPU (pynvml)/CPU/RAM (psutil) in real time via WebSocket with a 300-sample
circular buffer, degrades to `null` without crashing if there is no NVIDIA
GPU or psutil is missing.

- **Persistent history** (`metrics_store.py`): background poller from app
  start that stores series in `data/metrics.db` (SQLite) in 5 s windows,
  with rollup to 1 min and 1 h and configurable retention
  (`monitor.retention_raw_h/1m_d/1h_d`, default 48 h / 30 d / 365 d);
  `GET /api/metrics/series` and `/api/metrics/query` pick the resolution
  according to the requested range.

## M6 — Final integration

Status widget in the navbar (active model + mini GPU), toast system
(Context + `useReducer`), keyboard shortcuts in Chat, state persisted in
`localStorage`, onboarding for new installations, `/api/info` +
`/api/state`.

## M7 — Database

SQLAlchemy async + aiosqlite (WAL) in `data/glyvex.db`: conversations/
messages (tree), benchmark runs/results/summaries, hardware templates,
prompt sets. Dual with JSON (`config.json`, `models.json`) for report
portability.

## M8 — LLM server vitals

Poller that reads the Prometheus endpoint `/metrics` of each running
`llama-server` (`llm_metrics.py`): generation t/s, prompt processing, context
used, % of prompt tokens reused from cache
(`prompt_tokens_cached_total`), % of acceptance of MTP/draft speculative
decoding (`spec_decode_num_*`), sequence peak and request queue, with
restart detection (does not generate false spikes). Adaptive interval: 1 s
with connected WS clients, 5 s in background (wakes up immediately when the
panel opens). REST `/api/llm-metrics` (live + historical processes, history
per process, WS stream).

Shown as a **vitals strip** in the Launcher (per process) and as an
**LLM Server section** in the Monitor (live tiles + historical graphs from
`metrics.db`, separated per process). Requires the launcher to start
`llama-server` with `--metrics` (Ollama/LM Studio do not expose it).

## M9 — Theme Studio

In-app theme editor: `frontend/src/pages/ThemeStudio.jsx` (wizard + «My
themes» gallery) with every rule living in the pure module
`frontend/src/lib/themeStudio.js` (palette from mode + accent + tint, WCAG
contrasts, `buildRecipe`/`validateRecipe`/`buildStudioExport`/`parseStudioExport`),
and `backend/themes.py` implementing the external-theme format (TH-2).

- `POST /api/themes` validates the CSS (`color-scheme` required, remote URLs
  rejected, size cap), the assets (PNG/JPG/WebP, ≤2 MB × ≤4) and the recipe
  sidecar `theme.json` (`studioVersion`, mode, strict hex `#rrggbb`, integer
  tint 0–100, overrides limited to the 14 editable tokens, textures consistent
  with the uploaded assets or with the built-in presets, 64 KB cap) — all at
  the door with 422. Re-saving without a recipe keeps the existing one.
- `GET /api/themes` lists folders with `swatch`, `mtime` and `hasRecipe`;
  `GET /api/themes/{name}/{file}` serves the CSS, the textures and the recipe.
- `DELETE /api/themes/{name}` removes the whole theme folder (422 for built-in
  or malformed names, 404 when missing). Renaming = Open + save under a new
  name + delete the old one.
- Export/import: `<name>.glyvextheme.json` (`format: "glyvex-theme"`,
  `formatVersion: 1`, recipe + uploaded textures embedded as base64; built-in
  textures are referenced by name). Import reads such a file back into the
  wizard as a preview. Everything local: a file on your disk, never a network
  call.
- Apply runtime (App.jsx + `lib/theme.js`): class on `html` for built-ins,
  `<link>` tags for external themes (with `?v=mtime` cache-busting), the
  session cache `rememberedThemes`/`forgetTheme`, and fallback to dark when a
  folder disappears. Entry from the navbar («Themes») and from Config.

Design and stages (1 and 2a–2d): `Files/Docs/design/th3-theme-studio.md` in
the project workspace.

### White-label branding (BR-1 — Stages 1–2)

Licensee identity on top of the same binary: `<DATA_DIR>/brand/brand.json`
(`format: "glyvex-brand"`, `version: 1`) with `name` (1–48 printable chars,
required), `theme` (an existing built-in or external theme name — colors are
created with the Studio, `brand.json` only references the palette, it never
re-derives), `logo` (optional PNG/JPG/WebP in the same `brand/` folder, magic
bytes + ≤2 MB, the same contract as theme textures) and `tagline` (optional,
one line). One active brand per instance.

- `GET /api/brand` answers `{present:false}` (200) when the file is missing or
  invalid — the absence of a brand is a normal state, never a broken app;
  a declared-but-broken logo is a warning and the brand stays present without
  it. `GET /api/brand/logo` serves the logo only when the brand is valid and
  the logo passed validation (404 otherwise).
- `backend/brand.py` never reads launcher/runtime/chat state and the models
  side never reads `brand.json`: white-label is a purely cosmetic layer
  (hard guardrail).
- UI (`lib/brand.js`): a per-origin localStorage cache (`glyvex-brand`, logo
  as ≤1 MB data URL) so the app and the startup splash paint with the brand
  of the previous run and the `/api/brand` GET then refreshes or clears it
  (deleting `brand.json` is visible on the next run). Applied to the boot
  splash (`main.jsx`), the window title (`document.title` + Tauri `setTitle`,
  permission `core:window:allow-set-title` in both capabilities), the About
  modal and the onboarding/about i18n strings via `{{brand}}` (default
  `GlyvexAI Suite` — keys unchanged). A user-saved theme always wins over
  `brand.theme`; the About keeps its Glyvex links with a discreet «Made with
  GLYVEX AI Suite» footer — support is part of the license.
- Stage 2 write endpoints: `POST /api/brand` takes a JSON body
  `{name, theme, tagline?, logo?: {name, data(base64)}}` — the identity fields
  go through the same `parse_brand` gate as the hand-written file, and the logo
  follows the theme-texture contract (safe filename, magic bytes matching the
  extension, ≤2 MB); anything invalid is a 422 and nothing is written. Logo has
  three states: present = replace (old logo file deleted), explicit `null` =
  remove, field omitted = keep the current one (editing name/tagline never
  requires re-uploading). `DELETE /api/brand` removes `brand.json` and its logo
  files, idempotent, answering like a no-brand GET. The POST response mirrors
  the GET view so the UI refreshes with the same shape.
- Stage 2 UI (`components/BrandSettings.jsx`, Config → Brand): saves immediately
  (its own buttons — the brand is not part of `config.json`); the theme picker
  lists the built-ins plus the external gallery from `GET /api/themes`; logo
  upload with preview (PNG/JPG/WebP ≤2 MB, validated client-side before the
  POST); remove brand; export/import `<name>.glyvexbrand.json`
  (`format: "glyvex-brand-export"` v1 — whole brand with the logo embedded as
  base64, mirroring `.glyvextheme.json`; a plain hand-written `brand.json` also
  imports, its logo being only a filename it does not travel). A saved or
  removed brand fires `BRAND_CHANGED_EVENT` and the open app re-loads the brand
  (title, About) without restarting; the splash picks it up on the next start
  from its own per-origin cache.
- Level B (productName/icon/installer per client at build time) is planned,
  not built.

Design: `Files/Docs/design/br1-white-label.md` in the project workspace.
