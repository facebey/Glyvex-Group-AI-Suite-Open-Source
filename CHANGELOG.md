# Changelog

> **Language:** [Español](CHANGELOG.es.md)

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: semantic `X.Y.Z` (see README, "Versioning" section).

## [Unreleased]

### Added
- **Packaged headless CLI (`glyvex-cli`, G8)**: every installer now ships the
  terminal client as a binary in `resources/glyvex-cli/`, next to the sidecar,
  so a GUI-less machine or an SSH session can use the Suite without installing
  Python or a repo checkout. New `backend/glyvex_cli.py` entry +
  `backend/glyvex-cli.spec` (PyInstaller onedir, `console=True`; excludes the
  backend/TTS chain — a small standalone binary). Both build pipelines compile
  it, ship it through the Tauri resources, and smoke it by running
  `glyvex-cli doctor` against the freshly built sidecar; the green-ZIP probe
  requires the resource. Same commands, same exit codes as
  `python -m backend.cli`. Docs: README §6 and QUICKSTART §4 (installed path +
  a headless Linux recipe: extracted AppImage, `glyvex-backend` as a systemd
  service, `glyvex-cli` as the client). Design in
  `Files/Docs/design/g8-cli-headless.md` §6. The live TUI stays a
  checkout-only optional extra.
- **White-label branding (BR-1 Stage 2) — Brand section in Config**: the brand
  is managed from the app without touching files. New `POST /api/brand` /
  `DELETE /api/brand`: JSON body `{name, theme, tagline?, logo?:
  {name, data(base64)}}` validated through the same gate as the hand-written
  file (identity) and the theme-texture contract (logo); anything invalid is
  422 and nothing is written. The logo has three states: present = replace,
  explicit `null` = remove (deletes the file), field omitted = keep it.
  `DELETE` is idempotent and cleans the `brand/` folder. The **Config → Brand**
  section saves immediately (the brand is not part of `config.json`): name,
  tagline, a theme picker with the built-ins plus the Studio gallery, logo
  upload with preview (PNG/JPG/WebP ≤2 MB), remove brand, and export/import
  `.glyvexbrand.json` (`format: "glyvex-brand-export"` v1, mirroring
  `.glyvextheme.json`: the whole brand with the logo embedded as base64; a
  plain `brand.json` also imports, its logo does not travel). Saving or
  removing emits `BRAND_CHANGED_EVENT` and the open app updates its title and
  About without restarting; the splash picks the brand up on the next start.
  No new dependencies; the brand still never touches launcher/runtime. Design
  in `Files/Docs/design/br1-white-label.md`.
- **White-label branding (BR-1 Stage 1)**: a licensee can rebrand the same
  binary through `<data-dir>/brand/brand.json` (`format: "glyvex-brand"`
  v1): required `name` (≤48 chars), `theme` referencing an existing
  built-in or Studio theme — colors are never re-derived from the brand —,
  optional `logo` (PNG/JPG/WebP next to the JSON, magic bytes + ≤2 MB, same
  contract as theme textures) and optional one-line `tagline`. New
  `GET /api/brand` / `GET /api/brand/logo` (invalid or missing brand is a
  normal `{present:false}` 200, never a broken app; a broken logo is a
  warning, the brand stays present without it). Applied to the boot splash,
  the window title (`document.title` + Tauri `setTitle` with an explicit
  `core:window:allow-set-title` capability permission), the About dialog
  (keeps its Glyvex links with a discreet «Made with GLYVEX AI Suite»
  footer — support is part of the license) and the onboarding/about strings
  via i18n `{{brand}}` interpolation (default `GlyvexAI Suite`, keys
  unchanged). A `lib/brand.js` localStorage cache per origin (logo as a
  ≤1 MB data URL) paints the brand from the previous run without waiting
  for the fetch; deleting `brand.json` clears it on the next run. A
  user-saved theme always wins over `brand.theme`. No new dependencies, no
  CI changes; brand code never touches launcher/runtime state. Design in
  `Files/Docs/design/br1-white-label.md`.
- **Live TUI (G8 Stage 2)**: `python -m backend.tui` opens a terminal panel
  (Textual) with a processes/models dashboard, per-process vitals with
  sparklines and a log tail, and a benchmark panel. It is one more HTTP client
  of the existing API — zero new endpoints, same base_url resolution and the
  same exit codes (0/2/3) as the CLI. Optional dependency pinned in
  `requirements-tui.txt` / `requirements-tui.lock.txt` (`textual` 8.2.8, MIT);
  deliberately not part of the NSIS/AppImage bundle. Design in
  `Files/Docs/design/g8-tui-stage2.md`.
- **Theme Studio (TH-3 Stage 1)**: in-app theme creator at `/themes` (entry
  from Config, no top-nav item). Three controls — dark/light mode, base color,
  hue-tint slider — with a live preview applied over the real app and a WCAG
  contrast panel: core text pairs below 4.5:1 block saving, secondary pairs only
  warn. Saving writes `data/themes/<name>/theme.css` in the external-theme
  format (TH-2 runtime untouched); new endpoint `POST /api/themes` validates the
  contract at the door: name rules, built-in names rejected (422), required
  `color-scheme` declaration (422), remote `url(http…)`/`@import http` rejected
  (422, 100%-local rule), 128 KB cap (413), existing folder needs `overwrite`
  (409) and only `theme.css` is replaced, textures preserved. Design in
  `Files/Docs/design/th3-theme-studio.md`.
- **Theme Studio (TH-3 Stage 2a) — editable colors and textures**: the studio
  now has an "Advanced colors" section — color pickers for `bg`, `card`,
  `card-hi`, `border`, `text` and `muted` layered over the generated palette
  (derived tokens such as `bg-2`, `border-hi`, `muted-2` and the tinted veils
  follow the chosen colors; the accent stays the wizard's base color).
  Dependent contrast pairs keep being measured, so a custom color that breaks a
  core pair blocks saving. A "Textures" section offers the built-in
  Carbon/Metallic textures as presets plus uploading your own PNG/JPG/WebP image
  (≤2 MB), with destination (app background / cards / both) and sizing (tile /
  cover). `POST /api/themes` accepts an optional `assets` list: filenames,
  base64 payload, magic bytes and size are validated at the door (422); assets
  are written next to `theme.css` inside the theme folder and the CSS references
  them relatively (`url("./file")` — served by the existing TH-2 file route,
  100% local). The live preview uses the in-memory image; the saved CSS
  references the file.
- **Theme Studio (TH-3 Stage 2b) — status and chart colors**: the "Advanced
  colors" section is now grouped into Surfaces / Status / Charts and adds
  color pickers for `ok`, `warn`, `crit` and the five chart series
  `chart-1`…`chart-5`. The load bars (`load-ok/warn/crit`) mirror the chosen
  status colors, keeping one coherent traffic light across the app; structural
  neutrals (`chart-axis/tick/grid/tip`, `load-none`) stay fixed. Their contrast
  checks are informational only — the panel surfaces a status/chart row when it
  drops below its target or when you touched that color, and saving is still
  blocked only by the core text pairs. Changing the dark/light mode clears all
  custom colors, including these. No backend changes.
- **Theme Studio (TH-3 Stage 2c) — shareable recipes and «My themes» gallery**:
  every theme saved from the studio now also writes a `theme.json` sidecar in
  the theme folder — the recipe of the wizard (mode, base color, tint, custom
  colors, texture choice), validated at the door by `POST /api/themes`
  (unknown keys, non-hex colors, out-of-range tint, texture referencing a
  missing asset → 422; 64 KB cap). The `/themes` page gains a «My themes»
  gallery of the themes on this machine: Apply activates one instantly, Open
  loads its recipe back into the wizard to keep tuning it, Export downloads a
  shareable `<name>.glyvextheme.json` (recipe + uploaded textures embedded as
  base64, presets referenced by name); Import reads such a file back into the
  wizard as a preview. `GET /api/themes` now reports `hasRecipe` per theme —
  hand-made themes (CSS only) are listed and applyable but cannot be opened or
  exported. Re-saving without a recipe keeps the existing `theme.json` intact.
  100% local: importing and exporting is a file on your disk, never a network
  call.
- **Theme Studio (TH-3 Stage 2d) — deleting themes from the gallery**: each
  «My themes» card gains a Delete button with an inline two-click confirmation
  (no modal). `DELETE /api/themes/{name}` removes the whole theme folder —
  CSS, recipe and textures together, never half a folder left behind (invalid
  or built-in names → 422, missing theme → 404). Deleting the theme in use
  falls back to dark immediately; the gallery, Config and the theme links
  refresh through the existing theme-list event. Renaming needs no new API:
  Open the theme, save it under a new name, delete the old one.
- **Theme Studio is now a full module (M9)**: «Themes» joins the navbar
  (between Reports and Config) next to the existing entry from Config, and
  the module is documented like the rest of the suite — module table in both
  READMEs, a technical M9 section in `docs/modules.md` / `docs/modules.es.md`
  and the roadmap. The feature itself is unchanged: promotion is nav + docs.

- **Paired A/B benchmark (G5 v1)**: a completed benchmark run becomes a
  comparison base: its card offers **“Compare against this run (A/B)”** and
  launches a run B bound to it through `BenchmarkConfig.compares_with`
  (validated at the door: run A must exist, be completed, share the prompt
  set, and be a different endpoint+model — otherwise 422). B always runs
  with A's exact set and sampling parameters (copied from A's finished
  config, not the form), and the pair is **deliberately sequential** — two
  models sharing the GPU would contaminate the metrics. `/reports` gains an
  A/B badge and a **PairView**: aggregate metrics side by side (the same
  table as CompareView), honest per-prompt alignment client-side
  (aligned / only-in-A / only-in-B counts), per-side t/s·TTFT·judge summary
  with a dropdown detail, and an **independent LLM judge panel per side** —
  each run keeps its own run_id. The history exposes the pair
  (`compares_with`/`compared_runs`); deleting A leaves an honest warning,
  not a broken view. Zero new endpoints (the pair composes from the
  existing `GET /api/benchmark/history/{runId}`) and the `api_key` is never
  persisted. Design in `Files/Docs/design/g5-comparativa-benchmark.md`.
- **Prefill next to decode in the vitals chip (LM-1)**: the live-monitor
  speed chip now carries the **prefill rate** as a second value of the same
  chip with explicit prefixes (`decode:` / `prefill:`); the decode number
  stays the visible headline. Per-run min/avg/max stats travel in the
  tooltip only. New volatile snapshot fields in the launcher metrics
  (`pp_tps_last`, `tg_tps_run_*`/`pp_tps_run_*` aggregates with reset on
  process restart) under the existing `launcher.tg` gate; run stats are not
  persisted. Zero new endpoints, zero new dependencies. Design in
  `Files/Docs/design/lm1-prefill-vitals.md`.

### Changed
- **`draft-mtp` `n_draft` now defaults by mode (MTP-DN)**: with no explicit
  value, `--spec-draft-n-max` resolves to **2** in sampling and **3** when
  reasoning is on — the measured optima with the updated MTP drafter (the
  reasoning selector also gained an explicit `off`). The other draft types
  keep 5. An explicit `n_draft` always wins, and the built-in hardware
  templates now inherit the conditional default instead of a stale fixed
  value. This supersedes the 0.19.0 entry «draft-mtp now defaults to 1»;
  `docs/launcher-params.md` / `.es.md` updated to match the code.
- **Settings page layout (PUB-10)**: on wide screens the Config column is
  widened and centered, matching the other full pages.
- **Lifetime totals renamed to “total since first use”**: the Monitor's
  lifetime aggregate labels now say what they actually measure — totals from
  the first time the Suite used that machine — across UI, docs and help
  strings in both languages.
- **Dependabot policy**: version floors in `requirements*.txt` /
  `package.json` are aligned with the pinned locks; Dependabot PRs in the
  mirror OSS repo are closed without merging — bumps arrive through the
  publishing sync.

### Fixed
- **NSIS installer sidebar**: the outdated promotional bitmap is replaced by
  neutral “100% local” branding (makensis 3.13 verified).
- **Theme Studio texture presets**: built-in preset labels are now
  translated through proper i18n keys instead of raw strings.

### Security
- **Sidecar kill on app close (SEC2-22)**: llama-server processes launched
  on Windows belong to a Job Object with `KILL_ON_JOB_CLOSE` — closing the
  Suite guarantees its launched servers die with it (unit test + live E2E
  verified).
- **Pinned dependency locks (SEC2-25)**: CI and the bundle builds install
  from `requirements.lock.txt` / `requirements-dev.lock.txt` with sha256
  hashes (uv universal resolution, Python 3.11 floor); `requirements*.txt`
  stays the intent source and the locks are never hand-edited.

## [0.19.0] - 2026-12-06

### Added
- **Experimental args in the Launcher UI (completes EXP-1)**: the Launcher's
  Advanced section now has an experimental-args field feeding
  `LaunchConfig.extra_args` (the channel documented under 0.18.0). Flags the
  pinned build doesn't know are still dropped by the capability probe, never
  a broken launch.

### Changed
- **Runtime: llama.cpp pin b12359 → b13019** (the v1.1.x line). Functional
  motivation: the `qwen4` architecture (Qwen4-35B-A3B) entered llama.cpp's
  core in b12969, and the MTP fixes of b13004/b13005 (#33778 improves draft
  acceptance on Qwen4-35B-A3B) make that model servable from the embedded
  runtime through `draft-mtp`. The range also brings a Vulkan out-of-bounds
  fix (b13006), CUDA few-row MMQ for F8_E4M3 on Ampere/Ada (b13007), and a
  Vulkan vision-encoder optimization for AMD RDNA3/4 (b13017). No
  removals or renames among the flags the Suite emits (the five upstream
  removals in the range — `--no-bias`, `--importance-pct`, `--save-state`,
  `wce`, `parallel_compile` — were never emitted); asset names match the
  previous catalog 1:1, every asset is re-pinned with its sha256, and the
  download-size estimates match the new archives.

### Fixed
- **Backend request hygiene**: uploads (STT, attachments) enforce their size cap
  while streaming the body instead of reading it fully into RAM first
  (SEC2-08); SSE producers are cancelled when the client disconnects instead of
  running as zombie tasks (SEC2-09); manual redirect chains no longer accept an
  `http` downgrade from an `https` origin (SEC2-11); the database engine is now
  disposed on shutdown (SEC2-13).
- **Frontend robustness**: tool `source` urls are scheme-validated before
  rendering as links (SEC2-17); the "new version available" reload prompt no
  longer re-fires on every render (SEC2-18); polled panels abort their fetches
  on unmount (SEC2-19); Benchmark numeric inputs clamp to their documented
  ranges instead of relying on a 422 (SEC2-20).
- **`--extra-args` preserves Windows paths**: the CLI split them with POSIX
  rules, eating the backslashes of `C:\...` paths (draft models, `--ple`
  tables). Now split with `posix=False`.
- **Flag probe covers short-alias flags**: the `--help` parser missed 65
  flags in b13001 documented only under a short alias (343/344 parsed now),
  so flags like `--ple` are recognized and usable through the experimental
  channel.
- **Speculative draft length now defaults per mode** (measured on
  Qwen4-35B-A3B UD-IQ4_XS, RTX 3090, llama.cpp b13001): `n_draft` no longer
  defaults to 5 for every draft mode. With the embedded MTP head (a single
  nextn layer) long drafts almost never verify: `n_draft=1` keeps ~96 t/s
  (accept ~69%) while 5 falls to ~70 t/s (accept ~20%) and 3 to ~84.
  `draft-mtp` now defaults to 1; the other draft modes keep 5. Explicit
  values are untouched, the UI field accepts empty = per-mode default, and
  its hint documents why.
- **Runtime downloads no longer freeze the app**: hashing (~700 MB), archive
  extraction and directory scans in the managed-runtime download pipeline
  (llama.cpp, whisper.cpp) now run in worker threads, and the Kokoro/Piper
  status endpoints no longer load their libraries on the event loop.
  Previously the download progress stream and metrics stalled while these
  steps ran.
- **Local-endpoint checks no longer stall chat requests**: hostname validation
  for the network guard is cached for 30 s, so endpoints configured with a
  LAN hostname (NetBIOS/`.local`) no longer block the request path.
- **Backend failures now surface instead of failing silently**: the Benchmark
  HTML export validates the response before saving a file, and the Reports
  run detail and the Kokoro model delete show an error when the backend is
  unavailable (previously they downloaded the error body or said nothing).
- **Missing translations in UI labels**: Benchmark advanced fields and result
  tables, the Launcher queue widget and view controls, and the Monitor
  process table are now translated (EN/ES).
- **Vision encoders in HF repo layouts are now inherited by quant folders**:
  in repos where the `mmproj` encoder sits at the repo root and the quantized
  models live in subfolders (Unsloth's layout in `Qwen4-35B-A3B-GGUF` and
  similar), a quant group inherits the encoder from its direct parent —
  exactly one level up, so encoders never leak between models of a shared
  library — and the repo root stops showing a phantom vision-only card when
  its only model file was the inherited encoder. This mirrors how the runtime
  finds the sidecar when loading.
- **Headless CLI robustness (`suite doctor`)**: a degraded hardware probe
  reporting a CPU entry without a usable `vendor` no longer crashes the text
  rendering — the vendor is read defensively and the label falls back to
  `CPU ?`.

### Security
- **Benchmark ids can no longer escape their directory (path traversal, audit
  SEC2-02/03)**: `PromptSet.id` is validated with a fullmatch safe-name rule
  and `run_id` is guarded in the on-disk load, `DELETE /run/{run_id}` and
  `GET /history/{run_id}/report`. On Windows a backslash (`..\..`) escaped the
  run directory; the guard covers both separators.
- **Benchmark API keys are never stored or re-served (audit SEC2-04)**: a run's
  `config.api_key` was persisted in SQLite and echoed back in the run and
  history responses. It now lives only in memory for the duration of the run —
  not written to the database, not returned by any endpoint.
- **Explicit Content-Security-Policy on every document the app serves (audit
  SEC2-05)**: the bundled `index.html`, the dev server and the Tauri webview
  share one policy — own origin + loopback ports + `ws:` to itself +
  `blob:`/`data:` for local previews — and no remote origin. The app is 100%
  local: nothing remote is needed and nothing remote is allowed.
- **Tauri capabilities are now split per origin (audit SEC2-06/21)**: the ten
  loopback ports no longer inherit the full permission set. Each served origin
  gets only what its UI actually uses, and the updater permission is trimmed to
  the calls the frontend makes.
- **External-engine API key no longer lives in localStorage (audit SEC2-07)**:
  it is kept in memory now, with a one-time removal of the legacy
  `glyvex.launch.ext.key` value; both API-key inputs (external engine and
  launch config) are password fields with autocomplete off (SEC2-16).
- **CI and supply-chain hardening (audit SEC2-23…SEC2-27)**: the workflows
  declare least-privilege `GITHUB_TOKEN` permissions, the Rust toolchain action
  is pinned to a SHA, the local start scripts use `npm ci` (they no longer
  mutate the lockfile) and `.gitignore` gained key-file patterns (`.key`,
  `.pem`, `.p12`, `.pfx`).
- **`/api/chat/estimate` is now covered by the local-network guard**: its
  endpoint is validated like every other chat route; an endpoint that is not
  reachable under local-network settings gets a clear 422 instead of being
  contacted.
- **Experimental args can no longer redefine Suite-managed flags in
  `--flag=value` form**: the reserved-flag blocklist of
  `LaunchConfig.extra_args` matched only the bare `--flag` form, so
  `--port=9999` or `--api-key=X` slipped through and — extra args are emitted
  last (last-wins) — could override the Suite's own port/API key. The
  blocklist now compares the flag part before `=` as well; both forms get the
  same 422.
- **State-changing `/api` requests now carry an Origin guard (CSRF, audit
  SEC2-01)**: any website open in the browser could fire a simple cross-origin
  form POST at the local API (no preflight, and CORS is not needed for the
  request to execute — the attack never reads the response) and trigger
  destructive resets like `/api/config/reset`, `/api/runtime/reset` or
  `/api/stt/runtime/reset` without the user noticing. POST/PUT/PATCH/DELETE
  under `/api` whose `Origin` header is not the CORS allowlist, a
  loopback/Tauri host (`localhost`, `tauri.localhost`, `127.0.0.1`, `::1`, on
  any port — the Vite dev server and the Tauri webview both live there) or
  the request's own `Host` now get a 403. `"null"` origins (sandboxed iframes)
  are rejected too. Requests without `Origin` (curl, local tools like
  glyvex-provisions, the test suite) are unaffected, and safe methods
  (GET/HEAD/OPTIONS) behave exactly as before.

## [0.18.0] - 2026-12-04

### Added
- **Runtime rollback (RT-13)**: the Config → Runtime card lists every managed
  build on disk (official + retained previous builds, with flavor and size) and
  lets you run a previously downloaded build instead of the pinned one.
  `POST /api/runtime/pin` switches between installed builds without downloading
  anything (`{"pin": null}` returns to the official pin); `/api/runtime/status`
  now reports `official_pin`, `active_pin`, `pin_override`, `rollback` and
  `official_state`, so the UI always shows which build is actually running.
- **External engines (G3, slice 1)**: the Launcher gains an `external` backend
  that **adopts** OpenAI-compatible servers already running (a Strata node on
  the LAN, Ollama, LM Studio, vLLM). The Suite never launches nor kills them:
  it adopts them by URL with an API key and a model picker. The engine
  selector is now **honest**: it shows which backend each endpoint really is,
  the hierarchy rationale (the embedded runtime comes first), and when an
  external server is the right choice. `/api/chat/endpoints` propagates each
  endpoint's `api_key` and origin backend.
- **Local-network guard (netguard)**: new toggle in Config. When on (the
  default), the Suite only connects to servers on your own local network; an
  endpoint whose host is public is tagged "outside your network" and honestly
  refused in Chat/Benchmark (422 with an explanation) instead of quietly
  becoming a measurement of internet latency.
- **Per-module network toggles (G3, slices a + b)**: the master switch comes
  with independent switches for Chat, Benchmark and Launcher, so each module
  can adopt external servers separately (master on is the prerequisite). With
  a module's toggle off, its external UI is hidden: engine/endpoint fields
  appear only where the checkbox is enabled.
- **Engine auto-detection (G3, slice 2)**: the Launcher passively detects a
  known engine already listening on your machine (Ollama, LM Studio) via a
  read-only `GET /api/launcher/detected-engines` probe — one short attempt
  against each engine's `/v1/models`, no retries, nothing launched or killed.
  When one responds, a discreet card appears under the engine selector:
  "Detected Ollama running on 127.0.0.1:11434 — Connect"; clicking it only
  pre-fills the External engine card (adoption remains your click). With the
  Launcher's network permission off, it is a soft notice pointing to
  Config → Network instead. Detection never writes config nor registers
  endpoints, and without a listening engine it renders no UI at all.
- **Headless CLI (G8, stage 1)**: `python -m backend.cli` from the repo root —
   a pure HTTP client of the same local API (zero new endpoints, zero new
   dependencies, no new binary in the build pipeline). Commands: `doctor`
   (backend + pinned runtime + hardware), `models list|scan` (with `--kind`
   filter and `--dir`), `launch <id>` (`--ctx/--spec/--draft/--template/--gpu`,
   `--backend external --host`, `--dry-run` previews the exact command via
   `preview-command`), `status`, `stop [--all]`, `logs [--follow] [--file]
   [--tail]`, `endpoints list`, and `bench run|history|show|report -o` (a
   `--prompt "..."` creates an ephemeral `cli-*` prompt set). Every command
   accepts `--json` for scripting; exit codes 0/2/3 (OK / failed request with
   the API `detail` printed / backend unreachable); base-URL resolution
   `--base-url` > `GLYVEX_CLI_BASE_URL` > `GLYVEX_HOST`/`GLYVEX_PORT` > default.
   Chat and config editing stay in the GUI by design (see docs/QUICKSTART).
- **Experimental launch channel (EXP-1)**: `LaunchConfig.extra_args` lets you pass
  `llama-server` flags the Suite doesn't model as fields yet, without waiting for
  the app to adopt them. They are emitted **at the end of the command** (automatic
  mode included): llama.cpp resolves a repeated flag by its last occurrence, so an
  experimental arg overrides its builder equivalent. No allowlist of our own — the
  capability probe is the real filter: a flag the build doesn't know is dropped and
  reported in preview/logs, never a broken launch. Limits: long-flags `--...` with
  their value only, max 20 tokens, and what the app owns cannot be redefined
  (`--model/--port/--host/--api-key/--metrics/--verbosity/--log-file/--chat-template*`
  → 422). CLI side: `launch --extra-args "..."`. The other half of the channel
  (alternative build) already existed via RT-13. No new endpoints; UI for this
  field comes in a later cycle.

### Changed
- **Runtime retention default**: a runtime download now keeps the most recent
  previous build as the rollback baseline (`runtime.keep_previous_builds`,
  0-2, default 1) instead of deleting all previous builds. `?keep_previous=true`
  still keeps all of them; setting `0` restores the old cleanup behavior.
- **Dependency floors raised via Dependabot (#148–#160, synced from the
  open-source distribution)**: `fastapi>=0.165.0`, `pydantic>=2.14.4`,
  `sqlalchemy[asyncio]>=2.1.9`, `pypdf>=7.1.1`, `python-multipart>=0.0.34`;
  frontend ranges raised to `@tauri-apps/cli ^2.12.6`, `@tauri-apps/api
  ^2.12.5`, `lucide-react ^1.77.0`, `react-router-dom ^7.18.6`,
  `recharts ^3.11.0`, `i18next ^27.2.4`, `react-i18next ^18.0.3`,
  `vitest ^5.1.1`. QA with the new floors: pytest and vitest green.
- **Second Dependabot round (#162–#172, synced from the open-source
  distribution)**: `httpx>=0.29.0`, `pypdf>=7.2.0`, `trafilatura>=2.4.0`;
  frontend ranges raised to `lucide-react ^1.82.0`, `react-router-dom ^7.18.7`,
  `recharts ^3.11.2`, `i18next ^27.2.10`, `vite ^8.4.0`, `vitest ^5.1.2`.
  Three mutually-conflicting frontend PRs were rebased into a single coherent
  bump (#172). QA with the new floors: pytest and vitest green.
- **Default cloud pricing refreshed to the current 2026-12 list**: the built-in
  seed behind "Cloud pricing" (Config) grows from 36 providers to 61 — the
  GPT-6.2 / GPT-6.1 Terra / GPT-5.3 Codex line, Gemini 4 Carbon/Hydrogen,
  Claude Fable/Mythos 5.2, DeepSeek V4 Pro, Llama-4 Maverick/Scout, Mistral
  Large/Small 4, Grok 4.x, Cohere Command-A and Amazon Nova 2 join the list,
  and two Meta rates are corrected. The default reference provider for the
  Monitor comparison moves from `openai-gpt-4o` to `openai-gpt-6.2-sol`.
  Configs that already saved their own pricing keep it: only fresh or reset
  configs are affected.

### Deprecated
- **Managed `ollama` and `lm_studio` backends (G3, slice c)**: removal of this
  managed code is planned for 0.22.0, when the Suite will stop starting and
  managing Ollama and LM Studio as its own processes. This does not lose
  compatibility: both engines remain usable **by connecting them** from the
  Launcher with the model already loaded in them — already available in this
  release (the `external` backend covers their servers at `:11434` / `:1234`
  and any OpenAI-compatible one). They keep working this cycle: every launch with
  `backend: "ollama"` or `"lm_studio"` succeeds and carries a `deprecation`
  notice in the process info (and in the MCP `launch_model` result).

### Fixed
- **Headless CLI with non-ASCII piped output (G8)**: when redirecting or piping
  `python -m backend.cli ... --json`, Python used the Windows ANSI codepage and
  the first character outside it (e.g. Chinese GGUF metadata descriptions)
  crashed the command with `UnicodeEncodeError`. The CLI now reconfigures
  stdout/stderr to UTF-8 at startup (the interactive console is unchanged; pipes
  emit UTF-8 and no odd character can ever break the output).
- **Benchmark 401 with external endpoints**: Benchmark now prefills the
  `api_key` from the registered endpoints (new `endpointAuth` helper), so an
  adopted server with a key no longer rejects the run.
- **RT-13 tests on Linux CI**: the build fixture uses the runner's
  `BINARY_NAME` instead of a hardcoded Windows binary.
- **Chat/Launcher/Benchmark crashed after a reload (G3 module-permissions mirror)**:
  `loadOnce()` resolved `undefined` when `/api/config` finished loading (its
  `publish()` had no return), wiping the hook's initial `OFF` state so the pages
  died on `netPerms.launcher`/`.chat`/`.benchmark` at first render. It now
  resolves with the permissions object; regression tests added.
- **Route errors are no longer disguised as "Updating the application"**: the
  route error card showed the version-update spinner for any route error, hiding
  the genuine bug above during Testing QA. Non-stale-chunk errors now render the
  real message with a manual reload.

### Security
- **`cookie` crate at 0.18.3 (GHSA-8wcq-xq25-7fhm / CVE-2026-140014,
  moderate)**: Dependabot alert on the `src-tauri` dependency chain. The flaw
  only bites Unix apps that fork and then add private (encrypted) cookies on
  the forking thread; the Suite never forks (and Windows is explicitly out of
  scope), so the practical impact is nil. This repo already carried 0.18.3 via
  the Tauri 2.13 lockfile; the open-source distribution was patched to 0.18.3
  (PR #171) and the alert closed.
- **Tauri 2.13 with native GTK3 dialogs (TAU-1)**: upgrade to Tauri 2.13 and
  `tauri-plugin-dialog` 2.9, whose rfd 0.18 / gtk-sys 0.19 backend now
  matches Tauri's own gtk 0.19 chain (glib 0.22.11) - closing the SEC-4
  dependency chain with the native backend. File dialogs on Linux keep the
  same GTK3 behavior shipped in previous releases.

### Docs
- **`models-verified` revalidation on b12359 (MV-1, NVIDIA leg)**: full-cycle
  revalidation of Gemma 4 26B A4B UD-Q4_K_XL (131k ctx, NIAH probe at 94,807
  prompt tokens, no regression vs the b11827 baseline), Qwen3-1.7B CPU-only
  smoke, and a KV `f8_e4m3` vs `q8_0` A/B (f8_e4m3 strictly better on
  VRAM/load/pp/decode with equal probe quality; not adopted as default - the
  backend enum does not accept it today). Entries keep append-only
  "Re-verified against" notes, EN and ES mirrors in sync.

## [0.17.0] - 2026-11-25

The inventory **tells what each model really is**: image and audio checkpoints are
recognized from measured evidence and marked non-launchable where they are, the boot
splash follows the app language, the chat shows which sampling values came from a
preset, and the VRAM estimate now budgets the buffers that speculative decoding and
vision actually reserve.

### Added
- **Non-LLM inventory classification** (`model_kind`: `llm` / `image` / `audio` / `unknown`):
  loose `.safetensors` checkpoints are indexed and classified from their config and
  tensor names; `.gguf` entries are classified from measured header metadata
  (architecture / tokenizer), and metadata-less ComfyUI-style GGUFs — which write no
  header at all — are recognized as `image` through the diffusion tensor-name
  signature of their own tensor-info table; audio/music models (Qwen3-TTS,
  HeartMuLa, HeartCodec) are classified by measured task tokens before architecture
  patterns. Classified non-LLM entries show an *Image* / *Audio* badge in the
  launcher table, get no backends, and are excluded from launch flows. The Kind
  column header is localized (ES/EN).
- **Localized boot splash**: the app language is mirrored into the Tauri shell
  (`ui_lang` command + `ui_lang` file in the app data dir), so the boot screen
  renders in the language you picked instead of the OS locale.
- **Preset provenance tags in the chat sidebar**: sampling fields whose current
  value is owned by the active preset are marked ("del preset" / "from preset"),
  distinguishing preset-driven values from app defaults or your own edits.

### Changed
- Light theme repainted with a measured neutral "pizarra" palette; each theme now
  declares its `color-scheme` so native `<select>` popups match the app theme.
- Reasoning control labels clarified: token budget vs suggested depth.
- Preset selection **replaces** sampling parameters from defaults instead of
  merging them over the current values.
- Dependency floors raised from Dependabot PRs #142–#147 (fastapi 0.162.7,
  pypdf 7.1, onnxruntime 1.32, pytest-asyncio 1.5, vite 8.3.8, lucide-react 1.72).

### Fixed
- **VRAM estimation budgets auxiliary-context buffers**: the `sched_reserve` of a
  speculation draft context (MTP/DFlash) and the `mtmd_context` of a vision model
  are now included, closing a ~1.7–1.9 GiB underestimation when speculation is on
  (measured end-to-end on llama.cpp b12359).
- Qwen3.8 chat presets ship the full penalty pair their model card declares
  (verified with A/B runs).
- Applying a hardware template re-links its vision preference to the selected model
  instead of carrying a stale reference.
- Chat: bearer API key is sent to capability probes; `reasoning_effort` support is
  detected from the chat template when capabilities omit it; upstream errors on
  failed turns are persisted, shown in the message bubble, and dropped from
  request payloads.
- Code-block action bar moved to the footer; the download action is always
  available with safe fallback file names.

## [0.16.0] — 2026-11-15

The Chat learns to **read each model**: sampling presets faithful to the official
model cards, reasoning controls that only offer what a model's chat template
actually reads, a viewer that shows the real template behind every model, an
advanced override that swaps that template for your own Jinja, and context
accounting that matches what llama-server really checks.

### Added
- **Sampling presets in the chat**: built-in presets that reproduce the official
  Hugging Face generation settings per model family — resolved by model name
  (Gemma 4 matched through the endpoint name, Qwen3-Coder without colliding with
  the other Qwen3 variants, and nothing invented for models outside the registry)
  — plus **user presets** stored in a new `chat_presets` table with their own
  API, mirroring the launcher's hardware-template pattern. The chat sidebar gets a
  preset selector (auto / built-in / user / custom) with save-as-preset and
  delete; built-in and user presets are merged per model when resolving.
- **Chat template viewer**: the embedded Jinja chat template of each model is now
  readable from the model info panel (collapsible section after the sampling
  panel), with badges for the capabilities the template *actually* reads. The
  detection lives in one place — `_chat_template_flags()` in `backend/models.py`
  — and is exposed in the model metadata; the UI never claims a capability the
  measured data doesn't support.
- **Chat template override (advanced)**: the Launcher's advanced mode can replace
  the model's embedded chat template with your own Jinja — a "start from the
  embedded template" button prefills the real base. The text is saved under
  `data/chat_templates/` as a content-addressed file (same text reuses the same
  file; the `.gguf` is never modified) and launched with `--chat-template-file`
  immediately after `--jinja`, exactly as llama-server requires; builds that
  only know the inline `--chat-template` get that fallback, and builds that
  know neither emit nothing instead of silently dropping the flag. The override
  requires `--jinja` and applies even in auto mode — it is an explicit user
  choice, not tuning.

### Changed
- **Reasoning controls honest about what the model supports**: the thinking budget
  now travels per request as `reasoning_budget_tokens` (`-1` is sent explicitly so
  the UI's "unlimited" overrides the launch-time budget), and `reasoning_effort`
  is treated as what it really is — a chat-template variable. When the server
  ships no `chat_template_caps`, capabilities are derived by scanning the model's
  `chat_template`; a model whose template ignores effort shows that row grayed out
  with an explanation of why.
- **Tauri shell: `ureq` 2 → 3**: `health_ok()` and `restore_fans_before_exit()`
  adapted to the new API (`timeout_global`, `read_json`, `send_empty`).
- **Dependencies synced from the open-source distribution**: the 13 Dependabot
  updates merged in the public repo are mirrored into the private manifests
  (independent histories — manifests copied, not git-merged).

### Fixed
- **False "context overflow" warnings**: the overflow check measures the prompt
  against `n_ctx` the way llama-server does, instead of subtracting a generation
  allowance the server grants itself. The chat now sends `max_tokens: -1` (no
  Suite-side limit — llama-server stops at the context or the stop token), the
  chat UI drops the `max_tokens` and `seed` controls, and the estimate's
  `headroom` is the room left after the prompt. `docs/TROUBLESHOOTING.md` now
  states the real rule llama.cpp applies (`prompt >= n_ctx`).

New tests: 36 backend + 17 frontend (1126 pytest, 130 vitest).

## [0.15.0] — 2026-11-13

The embedded runtime moves to **llama.cpp b12359** (the v1.0.0-dev line), and
**speculative decoding becomes multi-mode**: each launch can pick its assistant
draft — MTP or an external draft GGUF — with real per-mode VRAM budgeting and
a preflight before loading.

### Added
- **Multi-mode speculative decoding (LL-4)**: the Launcher's spec selector now
  exposes the modes the build supports (`auto`, `none`, MTP assistant, external
  draft GGUF — the `dflash` family included) with per-mode fields; draft
  sidecars are discovered and grouped with their base model (MTP companion,
  mmproj); the draft's VRAM is budgeted per mode in `/vram-estimate` and the
  Estimated VRAM card; a draft whose vocabulary doesn't match the base model is
  detected before loading; and when llama-server rejects a draft, the UI shows
  the real reason read from the server log instead of a generic failure.
- **AMD GPUs on Linux (preview)**: the managed-runtime catalog adds the
  `ubuntu-vulkan` and `ubuntu-rocm-10.0` packages, and a sysfs-PCI fallback
  recognizes AMD/Intel GPUs when NVML isn't available. Before this release a
  linux AMD machine could only run on CPU; now it can receive the Vulkan or
  ROCm package. Preview: not yet validated on real linux hardware.
- **Runtime badge with CUDA 13.5**: the flavor badge shows 13.5 for the new
  Blackwell bundle; the 13.4 label is kept so installs made before the bump
  still display the flavor they actually have.

### Changed
- **Runtime: llama.cpp pin b11827 → b12359**. Same two-level install (base
  ~24 MB + CUDA/Vulkan/ROCm acceleration) and the same driver/architecture
  split (CUDA 12.4 for Pascal→Hopper, CUDA 13.5 for Blackwell with driver
  ≥590). Measured on an RTX 3090 with an A/B of matched methodology: model
  loading ~20% faster; pp/decode equal or better on dense and on MoE
  full-GPU (Qwen3-Coder-30B-A3B: pp 3435 t/s, decode 154.3 t/s at ctx
  65536); MTP and DFlash2 drafts work; mtmd vision sidecars load unchanged.
  Every catalog asset is re-pinned with its sha256, and the download-size
  estimates now match the new archives.
- **The advanced parameter `--defrag-thold` is removed**: it is the only flag
  upstream removed between b11827 and b12359. Configs saved with that field
  still load fine; its value simply becomes inert.

### Fixed
- **Idle CPU burn**: the metrics loop now asks psutil only for the attributes
  of the processes it actually matched — the Suite no longer burns CPU while
  idle.
- **Probe zombie processes**: a binary probe that times out now kills its
  child; a failed probe no longer leaves `cmd.exe` or `llama-server` processes
  behind.

## [0.14.0] — 2026-11-06

The runtime now picks its CUDA bundle with **the installed driver in mind**, not
only the GPU architecture, and the UI says which flavor it actually installed:
an Ampere→Hopper machine with a current driver receives CUDA 13.x instead of
12.x — and can see it in the badge. Published on the update channel: 0.13.x
installs receive it.

### Added
- **Runtime badge shows the installed flavor (RT-16)**: each install records
  which acceleration package it actually put in place (`cuda-12.4`, `cuda-12.8`,
  `cuda-13.4`, `vulkan`, `rocm`, or `cpu` when degraded) in the runtime meta;
  `/api/runtime/status` serves it as `accel_flavor` (derived from the catalog
  for pre-existing installs), and the Launcher and onboarding badges show it —
  e.g. "Runtime: b11827 · CUDA 13.4 ready". Installs without enough data show
  the plain badge as before.

### Changed
- **Driver-aware CUDA bundle selection (RT-15B)**: the runtime download now
  reads the installed NVIDIA driver (`nvmlSystemGetDriverVersion`) and picks
  the newest CUDA compatible with BOTH the architecture and that driver:
  Turing→Hopper (compute capability 7.5–9.x) gets CUDA 13.x only with a driver
  at or above the gate, staying on the 12.x bundle below it; Maxwell/Pascal/
  Volta (cc < 7.5) always take 12.x — CUDA 13 dropped them; Blackwell always
  takes 13.x; and without NVML the previous 12.x safe default is untouched.
  The gate is 590 (conservative: NVIDIA docs state ≥580, the pinned 13.4
  build is validated at r590+) and lives in one constant in `backend/
  runtime.py`. Verified live on an RTX 3090 with driver 621.14: the managed
  runtime now installs `win-cuda-13.4`.

## [0.13.0] — 2026-11-05

The release where the Suite talks with OpenCode directly: the backend now
serves an MCP server, so an agent can discover models, estimate VRAM and
launch or stop processes with safety rails from its own chat. Plus load-card
and Monitor fixes validated against real data, and an updater security fix.
Published on the update channel: 0.12.x installs receive it.

### Added
- **MCP server for OpenCode (AG-2)**: a Streamable-HTTP server served by the
  backend itself at `/mcp` (no extra process). Tools `suite_status`,
  `list_models`, `estimate_vram`, `launch_model` / `stop_model` with safety
  rails (validated templates, VRAM preflight against the live snapshot, an
  explicit `force` bypass). The Suite auto-registers itself in the OpenCode
  config with the real discovered port, with hot-reload on live sessions and
  clean removal on toggle-off/shutdown. A new "Servidor MCP" block in Config
  shows status/registration/URL and an **independent** toggle from the
  provider bridge.
- **Effective context on the load card**: the card shows the real `n_ctx` the
  model started with, taken from the authoritative line of the load log.

### Changed
- **Estimated VRAM as its own card**: moved out of Sampling and shown below
  the configuration grid.
- **"What this is not" section in the READMEs** (EN+ES): the Suite is
  image-input → text-output, with a pointer to ComfyUI for image generation.

### Fixed
- **Monitor consumption totals**: merge by levels with watermarks instead of
  the minimum timestamp, and gaps interpolated only if under 10 minutes;
  matches the database exactly.
- **LoadCard sometimes missing**: a race in the log deque swallowed an
  `IndexError` and left `gpu`/`offload` in null.
- **VRAM estimation with real auxiliary weights**: `/vram-estimate` accounts
  for vision mmproj adapters and MTP drafts when they exist, with a
  breakdown on the card.
- **Tests compatible with Python 3.11/3.12 in CI**: log reads via
  `Path.open(newline=…)` (the `read_text` kwarg is 3.13+).

### Security
- **tauri-plugin-updater 2.14.0 → 2.14.1** (Rust + JS): pulls in
  `zip 4.6.1 → 9.2.2`, closing Dependabot alerts #7–#9.

## [0.12.0] — 2026-11-02

The first full minor published as stable: hardware-aware recommendations, VRAM
estimation for modern llama.cpp features (SWA, MTP, MoE), a measured model-load
card, Monitor leak trending, log retention, chat pcap support, and a
no-installer ZIP distribution. Published on the update channel: installs on
0.11.x receive it.

### Added
- **Hardware detection & recommendations (A2/M6)**: hardware probes and a
  recommendation engine behind `/api/hardware` routes; Config shows an
  auto-detected hardware panel and the Launcher offers hardware-suggested draft
  configs. Includes an adaptive context ladder and real-cost fit for MTP/vision
  drafts (A2F-1).
- **Model load card (A2F-2)**: a "how the model loaded" card in the Launcher —
  real RAM/VRAM deltas measured via NVML/psutil plus offload/KV stats parsed
  from the load logs with a tolerant parser covering both modern and legacy
  llama.cpp formats. Values are split into clearly-marked MEASURED and ESTIMATED
  blocks; a non-parseable field is omitted, never invented.
- **MoE expert GPU cache control (LL-8)**: new `moe_cache_mib` control in the
  Launcher passes `--moe-cache-mib` to the server; default-off and filtered by
  the probe path on older binaries.
- **VRAM estimation: Sliding Window Attention + speculative MTP (EST-SWA)**:
  per-layer KV model for SWA models and an MTP draft flag with a draft-margin
  warning on the estimate card.
- **Monitor: rising-leak alert (B3)**: warns when VRAM usage keeps climbing
  over time, not only when it crosses a static threshold.
- **Chat: `.pcap` attachments read as a text digest** (L7).
- **Full logs: rotation with retention + open/export (L8)**: log files now
  rotate with configurable retention (`logs.rotate_keep`, default 3, cascade
  `.1→.2→…`); new endpoints serve any rotated file and the LogTerminal gains
  "Open / Export full log" buttons.
- **Green ZIP (no-installer distribution)**: `package-green-zip.ps1` builds a
  portable ZIP from the built NSIS installer (the real installed layout, without
  `uninstall.exe`, carrying a bilingual `README-PORTABLE.txt`). The green ZIP is
  not part of `latest.json`: its update is **manual**.
- **Docs: verified-models registry** (`docs/models-verified`, EN + ES) with
  links from both READMEs; documentation for `moe_cache_mib` and the load card.

### Changed
- **Model inventory cache schema bumped to v7**: entries with pre-SWA metadata
  are invalidated and refreshed.

### Fixed
- **`sync-oss.ps1` preserves executable file modes (100755)** when mirroring to
  the OSS repo; `start.sh` is tracked executable (matches the documented
  `./start.sh` usage).
- **README modules-table rendering** (stray blank lines breaking the table).

### Security
- **rustls 0.23.45 → 0.23.46**: closes Dependabot alert #6 (low — an ECH edge
  case where buffered application data could be exposed to an authenticated
  outer server before the `ech_required` alert).

## [0.11.1] — 2026-10-28

First patch of the 0.11.x series: one user-facing fix and quality-of-life
additions on top of 0.11.0-beta, plus CI and dependency maintenance.
Published on the update channel: installs on 0.11.0-beta receive it.

### Added
- **Monitor: local-savings highlight** (SAV-UI): the estimated savings
  compared with paying an equivalent cloud service now has a green hero
  card on the Monitor and a compact chip on the header of both
  consumption panels (replacing the previous weak highlight). Presentation
  only — the savings calculation is unchanged.
- **Docs: README in English with English-app screenshots**: the English
  README now ships 0.11 UI screenshots captured in English plus an
  "Also new in 0.11" section (Visible metrics / Session cost, Prometheus +
  InfluxDB export, OpenCode integration, About).
- **Docs: bucket-agnostic example Grafana dashboard**: the example
  dashboard now picks the InfluxDB bucket through a dashboard variable
  rendered as a dropdown, so it works against any bucket without editing
  queries (the fixed `glyvex` bucket hardcoded 14 queries before).
- **Docs: bilingual security report and themes changelog**:
  `REPORTE-SEC-1.md` and `frontend/THEMES_CHANGELOG.md` now follow the
  repository bilingual convention — English primary `.md` with the Spanish
  original preserved intact as `.es.md`.

### Fixed
- **Chat: history search over a plain-text index** (E5): conversation
  search now matches against a maintained plain-text index (title +
  message text) instead of the raw message JSON. Previously any common
  word — "user", "content", "text" — matched the JSON structure and
  returned unrelated conversations; image attachments (data-URIs) could
  also match noise. Existing databases are migrated and backfilled
  automatically at startup; thinking blocks become searchable too.

### Changed
- **CI: GitHub Actions storage capped**: artifact retention reduced to 3
  days and npm/rust caches dropped in the three workflows (CI, Windows
  NSIS, Linux AppImage) — this storage was the main driver of GitHub
  Actions billing. No change to the builds or releases.
- **Dependencies: version floors raised to the latest verified releases**
  (fastapi 0.162.0, sqlalchemy 2.1.6, pypdf 6.21.2, ddgs 9.16.1,
  i18next ^26.5.7, react-i18next ^17.1.5), verified with the full test
  suite. No change in app behavior.

## [0.11.0-beta] — 2026-10-25

First beta of the 0.11.x series and the full release of the 0.11.0 feature
set: end-to-end AMD acceleration support (RT-10 — in-app Vulkan/ROCm
selection, validated on the tester's RX 7600 across the alpha1–alpha4
previews, with the embedded llama.cpp **b11827** runtime and AMD GPU
telemetry), Benchmark workflow improvements (K2) and long-term token
metrics. Unlike the alpha previews, this version **is** published on the
update channel: installs on 0.10.0-beta receive it.

### Added
- **Benchmark: judge saved runs from Reports** (K2.c): the judging step now
  lives in a shared component (`JudgePanel`) used both by the Benchmark flow
  and by the Reports page — any run persisted in the history can be judged
  or re-judged without re-running it.
- **Benchmark: arbitrary external endpoints** (K2.a): Benchmark can now test
  any OpenAI-compatible endpoint by URL with an API key and a model picker,
  alongside locally launched servers. Requests go only to the chosen
  endpoint; local runs behave exactly as before.
- **Benchmark: advanced mode with fine sampling** (K2.b): step 3 gains an
  optional advanced-parameters mode (`top_p`, `top_k`, `min_p`,
  `repeat_penalty`, `seed`). Parameters that are not configured are never
  sent, so each endpoint keeps its own defaults; an endpoint that does not
  understand a parameter simply ignores it.
- **Metrics export: app-lifetime counters to InfluxDB/Prometheus**:
  `llm.app_prompt_tokens_total`, `llm.app_prompt_tokens_cached_total` and
  `llm.app_tokens_predicted_total` — cumulative totals of the app itself
  (no per-server tag), built on the unresettable lifetime counters (MON-5)
  so they are verifiable against the engine's own numbers.
- **Docs: metrics-export guide (ES/EN)** with an example Grafana dashboard:
  CPU/GPU/memory panels, chat-vs-external consumption series, and a note on
  the MB/GB-to-bytes Flux gotcha when plotting memory.

### Changed
- **Monitor: chat-vs-external split in the all-time consumption total**
  (MON-5): the server-consumption panel now breaks the lifetime total into
  app chat tokens and external-server consumption (new split in the
  consumption endpoint), and the cloud-cost comparison cards are visually
  highlighted.

### Fixed
- **Desktop: Tauri plugin versions aligned between npm and Rust** (CI fix):
  the Linux AppImage CI failed on alpha tags because `tauri-plugin-shell`
  (Rust 2.4.0) and `@tauri-apps/plugin-shell` (npm 2.5.0) — and likewise
  `tauri-plugin-updater` (2.13.1 vs 2.14.0) — were out of sync;
  `tauri build` aborts when plugin packages are mismatched. Both sides now
  resolve to 2.5.0 / 2.14.0 and are pinned exactly (Cargo `=x.y.z`, npm
  save-exact) so a future lockfile regeneration cannot drift them apart
  again. No behavior change for users.

## [0.11.0-alpha4] — 2026-10-23 (hardware-test preview)

Fourth alpha test build for real-hardware validation. This one carries the
upgraded runtime (llama.cpp **b11827**, first build to test it on the
tester's RX 7600 — protocol Part 3) **and** the new AMD GPU telemetry via
embedded LibreHardwareMonitor (MON-6, E2E check added to the protocol). Not
published in the update channel: installs on 0.10.0-beta are not affected.

### Added
- **Monitor: AMD GPU telemetry via embedded LibreHardwareMonitor** (MON-6):
  on machines without NVIDIA the Monitor now starts LibreHardwareMonitor
  0.9.6 (MPL-2.0) as a local sidecar — the app ships unmodified inside the
  installer (PyInstaller `datas`) and is extracted to DATA_DIR/tools/ on
  first use with SHA-256 verification, never downloading anything. It runs
  on a dedicated port (127.0.0.1:8185, so it never clashes with a user-run
  LHM on 8085; an already-serving 8185 is adopted instead of spawning a
  second process) and is configured through its own .exe.config preset
  written before every launch: web server on, GPU category only, minimized
  to tray. GPU core temperature, core/VRAM utilization, graphics/memory
  clocks, fan %, package power and VRAM used/free/total feed the existing
  GpuMetrics schema — the frontend does not distinguish the source. The
  fallback only runs when the NVML path finds nothing, so NVIDIA-only and
  GPU-less machines behave exactly as before; an LHM spawned by the app is
  terminated on shutdown (lifespan and the Tauri pre-kill hook
  `/gpu/fan/restore-all`) so it is never orphaned.

### Changed
- **Embedded runtime: llama.cpp pin b11349 → b11827** (v0.7.0): asset names
  are identical, only the tag and SHA-256 pins change (all verified locally).
  Probe gate run against the real binary: flag surface 257 → 262 long-flags
  with **zero removed** (+5: `--moe-cache-mib`, `--spec-draft-n-ubatch`,
  `--spec-draft-sampling`, `--connect`, `--connect-code`); the `--version`
  format is unchanged (0.7.0) so the probe parser is unaffected. Highlights
  of the range: SWA checkpoint-invalidation fix for hybrid models (#30666),
  `usage.completion_tokens` undercount fix with n>1 (#29486, feeds MON-4/
  MON-5), Vulkan `--gpu-visible` host-memory fix (#30468, AMD route), faster
  MMVQ on low-bit CUDA (#30517), and dependency patches cpp-httplib → 0.62.0
  and BoringSSL → 0.20261020.0. The NVIDIA bundle download grows accordingly
  (runtime on disk ~710.8 MB → ~1157.8 MB, mostly the CUDA 12.4
  ggml-cuda.dll), so the UI download estimates were re-based on the real
  b11827 archive sizes (base ~23 MB, NVIDIA ~656 MB, AMD Vulkan ~58 MB, AMD
  ROCm ~274 MB). `--moe-cache-mib` is deliberately **not** exposed in the
  launcher yet (separate feature; upstream changed its eviction policy to
  SLRU 50/50 in this range).

- **Default cloud pricing refreshed to the closed 2026-10 list** (MON-2
  defaults): the built-in seed list behind "Cloud pricing" grows from 7
  providers to 36, taken from Fabian's closed list (Files/Pricing
  Providers/pricing.json, verified 2026-10). Providers with time-limited
  rates are kept as separate entries with the validity note in their name
  (e.g. "Gemini 4 Argon until Nov 30, 2026" / "from Dec 1, 2026"). Only
  the defaults change: configs that already saved their own pricing are
  untouched, and the list remains fully editable from Config.

## [0.11.0-alpha3] — 2026-10-22 (hardware-test preview)

Third alpha test build for the real-hardware validation of AMD GPU support
(RT-10). The runtime flow is untouched from alpha2 (llama.cpp b11349
pinned, same Vulkan/ROCm offer), so this build does not disturb the
tester's protocol. Not published in the update channel: installs on
0.10.0-beta are not affected.

### Added
- **Monitor: lifetime consumption totals** (MON-5): the server consumption
  panel gains a "Lifetime total" section that aggregates every
  llama-server process the suite has ever monitored (restarts merged),
  with a grand total, a per-model breakdown and an estimated cloud cost
  for comparison; served by a new `GET /api/llm-metrics/consumption/all`.
  Counting starts at the first use on 0.11.x — there is no backfill of
  earlier versions.
- **OpenCode agent bridge** (AG-1): while the OpenCode integration toggle
  is enabled, servers launched by the suite are published as ready-to-use
  agents in the OpenCode configuration and are removed when the server
  stops. A new "Agents" card in the launcher lists the published agents
  and can open OpenCode pointed at one of them.
- **Monitor: per-server consumption panel** (MON-4, shipped in alpha2 but
  undocumented until now): the Monitor shows token usage per monitored
  llama-server process (prompt/cached/completion) with time series and
  estimated cost. Listed here to keep the changelog honest about what
  alpha2 actually shipped.

### Fixed
- **Security: CORS no longer allows credentials** (E7, from the SEC-1
  security audit): no endpoint uses cookies or auth and the frontend never
  sends credentials, so `allow_credentials=True` was a dead attack
  surface; it is now disabled. As a side effect `GLYVEX_CORS_ORIGINS='*'`
  becomes a valid configuration instead of a combination warned about in
  the log.

## [0.11.0-alpha2] — 2026-10-22 (hardware-test preview)

Second alpha test build for the real-hardware validation of AMD GPU
support (RT-10 B1+B2). Not published in the update channel: installs on
0.10.0-beta are not affected.

### Added
- **Runtime: selectable ROCm acceleration for AMD GPUs** (RT-10 B2,
  preview): AMD cards now get a Vulkan/ROCm choice in the runtime panel.
  The official ggml-org/llama.cpp b11349 ROCm 10.0 build (Windows,
  pinned by SHA-256) is offered as a second acceleration source; the
  choice is saved in the configuration. There is no implicit fallback:
  if the chosen route is unavailable the runtime degrades to CPU with an
  explicit note, so benchmarks stay honest. Vulkan remains the default
  until the hardware comparison data arrives
  (protocol PRUEBA-VULKAN-AMD-b11349.md).
- **Runtime status shows the active acceleration backend** — the runtime
  panel and status API now report which backend is in use
  (Vulkan/ROCm/CUDA) and which choices are available for the detected
  GPU family.

### Changed
- **Download sizing per chosen backend** — the estimated runtime download
  size shown in the app now reflects the selected acceleration choice
  (AMD: Vulkan ~51 MB / ROCm ~263 MB). No behavior change on NVIDIA.

## [0.11.0-alpha1] — 2026-10-20 (hardware-test preview)

Alpha test build for the real-hardware validation of AMD GPU support
(RT-10 B1). Not published in the update channel: installs on 0.10.0-beta
are not affected. This version lives on a feature branch until the
external tester's report is approved.

### Added
- **Runtime: Vulkan acceleration offer for AMD GPUs** (RT-10 B1,
  preview): AMD graphics cards now get the same two-stage runtime flow
  NVIDIA has — the suite detects the GPU family and offers the official
  ggml-org/llama.cpp b11349 build with Vulkan support (Windows), pinned
  by SHA-256. A failed acceleration stage still degrades to the CPU
  runtime, never an error. Requires real-hardware validation (protocol
  PRUEBA-VULKAN-AMD-b11349.md) before reaching the stable channel.

### Changed
- **Runtime settings: sizing and hints driven by GPU family** — the
  estimated download size, stage descriptions and notes shown in the
  runtime panel are now derived from the detected GPU family instead of
  duplicated per-brand constants. No behavior change on NVIDIA.

### Fixed
- **Runtime: single-file archives are now extracted** — the archive
  root-stripping heuristic treated a one-file flat archive as a folder
  prefix and extracted nothing; the downloaded acceleration file was
  recorded in metadata but missing on disk. Regression tests added for
  zip and tar.gz.

## [0.10.0-beta] — 2026-10-19

Feature release over v0.9.1-beta: session cost tracking with a cloud
comparison, external themes loaded from folders, per-prompt benchmark
selection, a polished runtime update flow, a reorganized advanced-parameters
panel, and a fix for post-update page caching.

### Added
- **Monitor: session cost** (MON-2): a panel in the Monitor tracks the
  prompt/completion/cached tokens used by the suite's own chats and estimates
  the savings against seven cloud providers (OpenAI, Anthropic, Google,
  DeepSeek). Rates are editable in a new "Cloud pricing" section of
  Configuration (EN/ES).
- **Themes: external themes from folders** (TH-2): each theme is a folder
  containing one or more `.css` files (plus optional textures) under the
  `themes/` directory of the data folder. Themes are auto-detected and listed
  in the theme selector alongside the five built-ins, applied live with no
  reinstall and no restart, and included in the header's theme-cycle button.
  A theme's CSS only needs to redefine the app's color variables — anything
  not redefined inherits the base theme.
- **Benchmark: per-prompt selection** (K3): individual prompts inside each
  set can be toggled (previously only whole categories could be filtered);
  category chips now act as group switches for their own prompts, each set
  gets a master "all" checkbox, and prompt categories and difficulty labels
  are fully localized (EN/ES).
- **Runtime: update / reinstall / uninstall flow** (RT-12): when a newer
  llama.cpp build is available the runtime panel shows an "outdated" view —
  update as the primary action with an option to keep the previous build, an
  explicit size-delta line that reacts to that option, and reinstall /
  uninstall actions; the Launcher shows a "Runtime: outdated" chip.

### Changed
- **Launcher: "Advanced parameters" reorganized** (E10): the flat panel of
  ~30 controls is split into three collapsible groups (RoPE/Scaling,
  Memory/Attention, Checkpoints and memory); open/closed state persists per
  group. No behavior changed — same fields, toggles and probe-based
  disabling.

### Fixed
- **Updates: no more manual F5 after an in-app update** (PUB-13): the app's
  bootstrap redirect now carries the installed version as a query parameter,
  so the WebView2 disk cache can never serve a stale `index.html` from a
  previous version.

## [0.9.1-beta] — 2026-10-16

Patch release over v0.9.0-beta: in-app updates land with the new UI right
away (no manual reload needed), the download progress bar always shows
progress, and the installed app now serves its own bundled fonts.

### Fixed
- **Updates: the new UI shows up right after an in-app update.** The embedded
  web assets now carry proper cache headers — hashed assets are cached for a
  year, `index.html` and unhashed files are always revalidated — and the app
  compares its own build against the one the backend serves: if a bundle from
  a previous install is still cached, it reloads once instead of keeping the
  old UI until a manual F5.
- **Updates: the download progress bar is never stuck.** When the update
  server doesn't report the file size, the bar animates an indeterminate
  state instead of freezing at 0%.
- **Monitor: the GPU fan-curve panel loads even when the backend is still
  starting** (right after an update/relaunch): the probe now retries with a
  bounded backoff while the panel is open.
- **Desktop: the installed app actually uses its bundled fonts.** Glyvex Sans,
  JetBrains Mono and Poppins were never served by the embedded backend (they
  fell through to the app shell and the webview discarded them by content
  type); they are now served with the correct type.
- **CI: the `windows-nsis` release job builds and signs the installer on tags
  again** (the `--config` build override must be passed as a file; artifact
  names hardened for refs containing slashes). No impact on the assets of the
  already-published v0.9.0-beta.

## [0.9.0-beta] — 2026-10-16

Feature release over v0.8.1-beta: controllable GPU fan curves with automatic
restore on exit, system tray, new builtin templates and Chat/Launcher fixes.

### Added
- **Monitor: GPU fan temperature curves** (MON-3): per-GPU temperature→fan-%
  curves applied through NvAPI, with a curve editor and an AUTO-fan button in
  the GPU card (EN/ES). A Rust shutdown hook restores the fans to AUTO before
  hard-killing the backend on app exit (graceful close, quit from the tray,
  or SIGTERM), and `POST /api/metrics/gpu/fan/restore-all` restores all cards
  from the API. Validated end-to-end on an RTX 3090.
- **Desktop: system tray** (T5.4): tray icon with an open/minimize/quit menu;
  closing the window minimizes to the tray instead of quitting.
- **Launcher: builtin templates for 128K hybrid GPU and NUMA multi-socket**,
  sized from the detected hardware.
- **Models: an `auto` sampling preset** that reads the sampling values the
  quantizer embedded in the GGUF (`general.sampling` metadata) and applies
  them at launch.
- **Benchmark: category filter** on runs — choose which prompt categories of
  a set are executed.

### Changed
- **Launcher: the default KV cache is now `q8_0`** — better quality/VRAM
  ratio on launched llama-server instances.
- **Brand font: Glyvex Sans v2.010 (full coverage)**: the latin-subset build
  is replaced by the full-coverage variable font (235 glyphs, wght 100–900,
  "C" option with clean `o`/`0`); the app and the brand kit now ship
  `glyvex-sans-wght.woff2` (+ `.ttf` in the kit).

### Fixed
- **Chat: model detection on protected endpoints** (CHAT-3): the configured
  API key is forwarded as a Bearer header through the model-list proxy, so
  llama-server started with `--api-key` no longer 401s and leaves the model
  undetected; the detection request is debounced 300 ms.
- **Chat: streaming survives navigation to other modules** (CHAT-2): the
  fetch+SSE stream moved to a module-level store (`chatStreamStore.js`), so
  unmounting Chat no longer aborts generation; returning reattaches to the
  in-flight stream and partial answers are saved on unmount.
- **Launcher: templates now persist MTP activation, draft floors and LoRA**.
- **Chat: attachment chips show the thumbnail from the local preview**
  (`previewUrl`) before the upload completes.
- **Frontend on Linux: visible text in `<select>`s** — CSS rendering is
  forced, fixing the invisible text on WebKitGTK.
- **Frontend: `tauri.js` is imported statically in the bootstrap** (the
  dynamic import had no effect in packaged builds).

### Build
- New `windows-nsis` CI workflow: builds the NSIS installer and the signed
  updater manifest on a Windows runner (T7.4).

## [0.8.1-beta] — 2026-10-11

Maintenance release over v0.8.0-beta for the two post-update UX regressions.
The Linux AppImage was added to this release after the first publication
(built by CI; validated on Ubuntu 26.04, works on 22.04+ with `libfuse2`).

### Added
- **Runtime: Linux x64 AppImage + updater** (RT-14 L2): `build-linux-appimage.sh`
  builds the signed Tauri AppImage on Linux (sidecar + webview bundle);
  `latest.json` now uses the static `platforms` format so a single manifest
  serves Windows and Linux updates; new `linux-appimage` workflow builds the
  AppImage on `v*` tags (skipped when the signing secret is absent, so the
  public mirror is unaffected).

### Fixed
- **Updater progress bar**: the download bar now reflects real progress
  (fixed the `DownloadEvent` callback shape for `@tauri-apps/plugin-updater`
  2.13.1).
- **Metrics WebSocket watchdog** (F5): a silent/zombie metrics WebSocket is
  dropped after an in-app update relaunch, so fan control and GPU metrics
  recover without a manual reload.
- **Sidecar lookup on Linux**: the backend process was only searched as
  `glyvex-backend.exe`; it now resolves the platform-specific binary name.

## [0.8.0-beta] — 2026-10-10

### Added
- **Runtime: Linux x64 support** (RT-14): the managed runtime now ships a
  native Linux x64 bundle (PyInstaller sidecar built by `build-linux.sh`),
  with SONAME symlinks recreated in the tarballs and a CUDA 12.8 Linux source;
  the launcher trusts the backend's runtime state instead of the browser's
  platform string.
- **Monitor: multi-GPU** (MON-1): one card per GPU with per-GPU TDP and
  per-index alerts, a per-OS `privilege_hint` on the power-limit endpoint,
  per-GPU fan readout with 0–100% control and read-back verification, and
  Windows fan control via NvAPI Direct; multi-GPU is also shown in the navbar
  and the Monitor alert bar.
- **Runtime: CUDA bundle matched to GPU architecture** (RT-15): the
  acceleration bundle is selected by the GPU's compute capability (queried via
  NVML), so Pascal (GTX 10-series) and newer (Turing/Ampere/Ada) cards each
  load the correct CUDA build.
- **Models: the directory scan uses the panel's current model dirs** without
  requiring a config save first.

### Fixed
- **Security (SEC-1 / SEC-5)**: zip extraction contained with
  `is_relative_to`; Piper/Kokoro download locks moved from `threading.Lock` to
  `asyncio.Lock`; `CancelledError` re-raised in the accel stage; health
  polling degrades on slow loads instead of erroring at 30s; untyped WebSocket
  error frames treated as terminal; error handling hardened across Chat,
  Monitor, Launcher, Benchmark, Reports, App and SpeakButton (new i18n keys).
- **Chat: endpoint model list now goes through the backend proxy** (E4): the
  browser cannot call `/v1/models` directly on a third-party endpoint (CORS),
  so Chat fetches `GET /api/chat/endpoint-models?url=...` instead; the backend
  validates the URL (http/https only), applies a 3s timeout and returns the
  model IDs.
- **Launcher: graceful llama-server stop** (E6): `stop()` now sends
  `POST /exit` first (ordered shutdown, model unload) and waits a grace
  period before falling back to terminate/kill — on Windows `terminate()` is
  an immediate kill that could skip the unload.
- **Chat: autosave debounce keeps a stable identity** (E8): `scheduleSave`
  reads `open`/`search` through refs (deps `[save, load]`), so the chat's
  `onFinish` no longer reprograms the debounce on every open/search change,
  and the post-save list reload uses the current values.
- **Conversation tree: `getPath` builds the children index once** (E3): the
  `kidsOf` Map makes each path hop O(1) instead of rescanning the array
  (O(n) per hop on deep trees); same result, including the last-created
  child fallback. Covered by a new unit test.
- **Startup: silenced the `WindowsProactorEventLoopPolicy` deprecation
  warning** (E11) and the call is skipped on Python ≥3.15, where the selector
  loop already supports subprocesses.
- **Monitor: matrix rain always animates** — `prefers-reduced-motion` no
  longer freezes the background effect.

### Docs
- **Security audit (SEC-1)**: full report with sections a–e (net/telemetry,
  backend, secrets/SSRF, frontend XSS, functional errors).
- **Release checklist** (`docs/RELEASE-CHECKLIST.md` + `.es.md`): the full
  release procedure — version bump in 6 files together, tag/push, build
  (sidecar + NSIS from the repo root with a minimal override), `latest.json`,
  public sync, non-prerelease GitHub Release, verification — plus the learned
  gotchas. Linked from the README versioning section.
- **OSS public export**: the SEC-1 report is redacted in the public repo
  (internal branch names and functional-error detail moved to a private
  anexo), the checklist interpreter path was genericized, and a CUDA-arch note
  was added to the public READMEs.

### Build / dependencies
- Tauri 2.12.0 → 2.12.1, tauri-build 2.7.0 → 2.7.1.
- source-map-js 1.2.1 → 1.2.2 (GHSA-68fv-2mgg-jv7q).

## [0.7.7-beta] — 2026-10-05

### Added
- **Monitor: cumulative cache-hit and MTP accept rate charts** (B5): two new
  persisted metrics (`llm.cache_hit_pct_total`, `llm.spec_accept_pct_total`)
  computed from the llama-server `/metrics` counters, shown as a fourth chart.
- **Launcher: `--n-cpu-moe` parameter** (F2): offloads MoE experts to CPU
  through llama-server's `--n-cpu-moe`; the binary probe filters it out on
  older builds that do not know the flag.
- **Native Browse buttons** (PUB-3): a Tauri dialog file/folder picker for the
  backend binary paths, model directories and GGUF/draft/mmproj/LORA files;
  in browser mode it falls back to manual input.

### Changed
- **Display name unified to "GlyvexAI Suite"** (no space) in the window title,
  onboarding and About dialog; the executable is now `glyvexai.exe`. The NSIS
  installer identity stays `"Glyvex AI Suite"` (with space, folder
  "Glyvex-AI-Suite") so in-place upgrades from 0.7.6 keep working — see Fixed.
- **Ollama no longer pre-fills `/usr/bin/ollama`** (PUB-4): the default is now
  empty on Windows and the launcher resolves `ollama` from PATH.

### Fixed (re-release 2026-10-06, same version — assets replaced)
- **NSIS in-place upgrade was broken by the name change**: the initial
  0.7.7-beta build renamed the installer identity ("Glyvex AI Suite" →
  "GlyvexAI Suite"), which moves the NSIS default install dir and the
  uninstall registry key, so the passive updater could not find the 0.7.6
  install and placed 0.7.7 side-by-side. `productName` reverted to
  "Glyvex AI Suite" and `startMenuFolder` to "Glyvex-AI-Suite"; the
  "GlyvexAI Suite" branding remains in the window title and in-app UI.
- **Stale-chunk crash after an update**: a router `errorElement`
  (`ChunkReloadError`) now detects "Failed to fetch dynamically imported
  module" (hashed chunks 404 when a stale instance serves the previous
  build's assets) and does a one-time guarded hard reload instead of showing
  a broken page.

## [0.7.6-beta] — 2026-10-05

### Changed
- **Brand font: Glyvex Sans (variable, wght 100-900)** now replaces Exo 2
  across the UI. Same Exo 2 base with brand diamond glyphs on `i`, `j`, `0`,
  `o` and `X`, so the look stays consistent while every character carries the
  brand.
- **Typography is 100% local**: Exo 2, JetBrains Mono and Glyvex Sans ship as
  self-hosted WOFF2 files with the app — zero requests to Google Fonts, works
  fully offline.

### Fixed
- Dead Exo 2 assets removed from `frontend/public/fonts/` (superseded by the
  brand font; a reference copy stays in `assets/brand/fonts/`).

## [0.7.5-beta] — 2026-10-05

### Fixed
- **Auto-update: the updater now points to the public repo** (`Glyvex-Group-AI-Suite-Open-Source`). The endpoint and the `latest.json` download URL still referenced the private source repo, so installations from the public release could never find or download an update.
- **Version files no longer drift** (PUB-7): `frontend/package.json`, `src-tauri/Cargo.toml` and both lockfiles now carry 0.7.5-beta together with `APP_VERSION` and `tauri.conf.json` (they were stuck at 0.7.1-beta).

## [0.7.4-beta] — 2026-10-04

### Changed
- **Embedded runtime: llama.cpp pin b11146 → b11349**: identical flag surface (329 long-flags, 0 added / 0 removed, verified against the `--help` of both binaries); brings CPU improvements for k-quants, faster model loading and security fixes (BoringSSL, cpp-httplib, GGUF overflow).
- **Runtime: a pin update no longer leaves the previous build orphaned**: when the new pin is downloaded, the previous managed builds (`llama.cpp-*`) are removed so disk is not duplicated (~700 MB); `keep_previous=True` keeps them (base for rollback, enterprise feature — see PENDIENTES).

### Fixed
- **Unified version in 0.7.1-beta**: `APP_VERSION` (`/api/health`,
  `/api/info`), `frontend/package.json` and `src-tauri/Cargo.toml` were
  still on 0.6.0 while the installer was already 0.7.1-beta.
- **App footer**: "All rights reserved" contradicted the Apache 2.0
  license; it now says "© Glyvex Group · Apache 2.0".
- **i18n**: the header state ("No active model"), the Backends labels in
  Config, the Monitor's Power/Clock and 3 Launcher errors were fixed in one
  language; they now go through the EN/ES locales.
- **Config**: the path examples follow the OS (Windows paths on Windows) and
  no longer show a personal path.
- **Monitor**: the alert badge says what triggered it (temperature or VRAM)
  and explains the thresholds in the tooltip; "NVIDIA GPU not detected"
  respects the UI language.
- **Chat**: the model selector shows the filename instead of the full path
  (which stays in the tooltip).
- `SyntaxWarning` for an escape sequence in the `paths.py` docstring.

### Documentation
- README EN/ES: **Download** section with link to the installer, CI and
  release badges, **voice** section (STT whisper.cpp / faster-whisper /
  browser and TTS Kokoro / Piper / SAPI), NSIS installer (not MSI), test
  count.
- `docs/speech-to-text.md` rewritten: it only covered faster-whisper and
  said there was no TTS.
- QUICKSTART with `git clone` and shortcut to the installer; SECURITY
  supports 0.7.x.

### CI
- The frontend job runs on Node 20 and 22 and executes the vitest tests.

## [0.7.1-beta] — 2026-09-30

### Fixed
- **TTS**: playback goes back to the `<audio>` element (the rewrite to
  WebAudio left the audio silent in some Chrome/Edge/WebView2
  environments). A playback or autoplay failure is now shown in a notice,
  instead of silence or a stuck button.
- **TTS**: WAV cache in the backend (LRU 32): re-listening to the same
  response is instant and does not re-synthesize.
- **Config**: the Web Search / STT / TTS detection in Options no longer
  takes 30-45 s (TTL cache 60 s per config signature; the "Check" button
  forces the re-probe).
- **Chat**: the last 5 custom endpoints are persisted (localStorage) and
  appear in the selector so you do not have to type the URL again.

## [0.7.0-beta] — 2026-09-30

### Added
- **Neural TTS (Piper + Kokoro) packaged in the sidecar**: the neural chain
  (piper, kokoro-onnx, onnxruntime, espeak-ng) now travels inside
  `glyvex-backend` (Phase 1b of the Tauri packaging). Voices and model are
  downloaded in Settings → TTS; the `auto` engine picks Kokoro → Piper →
  SAPI according to what is ready.
- **Provisioning screen — TTS step**: in addition to the SAPI voices
  check, a direct pointer to configure the neural TTS in Settings.

### Changed
- **Dependency bumps**: uvicorn 0.54, sqlalchemy 2.1.1, nvidia-ml-py
  13.615.71 (backend) and vite 8.3.1 (frontend).
- **numpy floor 2.2** in `requirements.txt`: 2.5 required Python >=3.12 and
  broke the install of the CI job 3.11.

### Fixed
- **CI on Linux**: 3 tests assumed Windows (STT/TTS status) and now force
  the platform via monkeypatch; the suite passes on 3.11 and 3.12.

## [0.6.3-beta] — 2026-09-28

### Added
- **Native Windows packaging (Tauri 2 + NSIS)** per-user (no UAC):
  WebView2 bootstrapper (auto-download on old Win10), wizard branding
  (header 150x57 + sidebar 164x314), shortcut in Start → "Glyvex".
- **Sidecar lifecycle**: the app starts `glyvex-backend` (PyInstaller),
  health-check with auto-retry, kill when the window closes, and splash/error
  overlay with a Retry button in the UI.
- **Stable SPA origin (7981)**: the release always starts on 7981 (with
  sequential fallback 7982…7990 only if it is busy); the SPA is served by
  the backend with relative `/api/...` routes.
- **`--provision` startup**: the app opens directly in the provisioning
  screen.
- **Provisioning screen (T5.3)**: 3 steps — llama.cpp runtime (required),
  STT whisper.cpp + base model, TTS (SAPI voices check) — with real download
  progress, retries and "Enter the app".
- **STT whisper.cpp (native)**: downloadable runtime (binary + ggml-base
  model), microphone dictation to WAV 16 kHz and engine selector (auto /
  browser / whisper.cpp / faster-whisper) in Options.
- **TTS SAPI (Windows local)**: "listen" button on chat responses and a
  section in Options with state, enable/disable, voice and speed.
- **Unified transcription language**: a single selector for all engines
  (auto / es / en / pt / fr / de / it) in Options.
- **Collapsible panels** in Launcher (the 11, including Basic and Advanced
  Options) and Monitor (GPU, CPU, RAM, History, LLM Server, Processes):
  clickable header, per-panel state persisted (localStorage).

### Fixed
- **STT model download in Options**: the crash `Cannot read properties of
  null (reading 'aborted')` cut the progress in the UI (the download kept
  going in the backend and the retry fell into "a download is already in
  progress"); now the stream is read with a valid signal and the screen
  refreshes on its own until the model is ready.
- **faster-whisper message in the packaged app**: before it sent you to
  `pip install` (does not apply to the bundle); now the STT state reports
  `packaged` and the UI stops showing that engine's warning card with the
  `auto` engine (and offers it disabled in the selector), because it can
  never be installed in the bundle.
- **Inherited language in local STT**: whisper.cpp and faster-whisper
  ignored `stt.language` and transcribed in English (the engines' default);
  now they inherit it unless there is an explicit override.
- **host/port in templates**: the configured port was lost when saving/
  editing a template (those fields were missing in `TEMPLATE_FIELDS`).
- **Packaged app: theme/options did not persist** (PERS-1): the release
  backend asked the OS for a random free port, `localStorage` was per origin
  and each startup landed on a different one; now the release always starts
  on 7981 (with sequential fallback 7982…7990 if it is busy) and the
  persistence survives app close/open.
- **Packaged app: `ERR_CONNECTION_REFUSED` / error screen on open**: the
  Tauri shell redirected to the SPA before the backend was listening
  (bootstrap race); now the shell emits the sidecar state via events (with a
  5 s heartbeat) and the UI redirects only when the health-check passes,
  with a reload fallback at 180 s.
- **Launcher: "unknown build" with llama.cpp b11146**: the `--version` probe
  only read the first line (which in that build is an initialization log
  without a number); now it walks all lines until it finds the build.
- **Config → Runtime → Reinstall: false "Windows-only" notice**: the reset
  endpoint did not return `platform` (only the status one did); now the
  reset includes the platform and the UI shows the correct download screen.
- **STT: automatic fallback to faster-whisper**: with the `auto` engine and
  the whisper.cpp runtime unavailable, before it stayed without
  transcription; now it falls to faster-whisper if it is installed (and the
  packaged UI does not offer that engine, since it cannot be installed in
  the bundle).
- **Flickering CMD windows when opening the Launcher and launching models**:
  the console children (launcher `--help`/`--version` probes and whisper-cli,
  llama-server startup) are now created without a window
  (`CREATE_NO_WINDOW` on Windows).

### Changed
- **Responsive layout**: app max-w 1600 px (2100 on the Launcher route),
  sidebar 360 px on 2xl+ and history drawer 360 px (before it was cut on
  1280 px screens).

### Baseline
- Full suite: **471 tests green**; production build OK; NSIS installer
  verified on machine (silent install → sidecar → SPA → shortcut),
  re-packaging 2026-09-28 with the fixes above validated in the exe.

## [0.6.2-beta] — 2026-09-26

### Changed
- **Major frontend dependency migration** (one branch per library, build
  and tests green at each step):
  | Dependency | Before | After |
  |---|---|---|
  | `react` / `react-dom` | ^18.3.0 | ^19.3.0 |
  | `lucide-react` | ^0.400.0 | ^1.47.0 |
  | `react-markdown` | ^9.0.1 | ^10.1.0 |
  | `recharts` | ^2.12.0 | ^3.10.0 |
- **lucide-react 1.x** removed the brand icons: the `Github` icon in the
  footer became `ExternalLink` (`frontend/src/App.jsx`).

### Baseline
- Full suite: **358 tests green**; production build OK; manual smoke of the
  6 views.

## [0.6.1-beta1] — 2026-09-26

### Added
- **MSI installer branding v3**: wizard banner (overrides the WixUI
  default), custom image in the ExitDialog and **molecule icon** in the
  wizard, Control Panel (`ProductIcon`) and `ARPPRODUCTICON`.
- **Per-user installer** for Windows x64 (no UAC): the app's data lives in
  `%LOCALAPPDATA%\Glyvex-AI-Suite\data`, independent of the installation
  directory.

## [0.6.0] — 2026-09-25

### Added
- **Theme system (5)**: carbon (fiber texture), metallic (per surface +
  metal texture) and matrix (digital rain on canvas), plus the light mode
  redesigned as **lavender**. Cycle from the header's palette button or from
  Config; textures generated by code (no third-party licenses).
- **Embedded runtime b11146 (llama.cpp v0.5.0)**: pin bump from b11009
  (sha256 + feature-detect by probe).
- **Per-user WiX MSI packaging** (`build.ps1 -MakeInstaller`): wizard,
  shortcuts and upgrade; console-less PyInstaller sidecar; trimmed bundle
  **143.6→88 MB** (excludes gguf/numpy and trims babel locale-data).
- **`GLYVEX_NO_BROWSER`**: the FROZEN bundle does not open the browser on
  its own.
- **requires-python >= 3.11** declared (pyproject + guard test).

### Changed
- **Dependency floors** (pip) to tested versions + `react-router-dom`
  7.18.4.
- Packaging: Nuitka removed — the decision was PyInstaller (T-2).
- Glyvex icon in the exe and the MSI (wxs Icon + WixUI_Banner).
- Light palette: contrast tokens and soft gray background; temperature in
  the status box with `-800` tokens readable in light mode.

### Fixed
- MSI: missing `WIXUI_INSTALLDIR` row (error 2819) and `WIXUI_INSTALLDIR`
  pointing to `APPDIR` (error 2343, ERROR_BAD_PATH).
- **TDP toggle**: restored from the GPU's real state on load.
- **fit toggle**: ON now sends `fit=true` in the payload.
- Config's theme selector applies the theme instantly.

### Baseline
- Full suite: **356 tests green**.

## [0.5.0] — 2026-09-22

### Added
- **Embedded inference runtime**: on Windows the suite downloads its own
  tested llama.cpp build (pin **b11009**), **sha256**-verified, without
  installing anything else. Split in 2 levels: **base engine** (~19 MB,
  runs on any hardware) + **NVIDIA acceleration** (~531 MB, CUDA 13.4),
  chosen by the detected GPU family (`nvidia|amd|intel|cpu`). Download in 2
  stages with progress over SSE; if the acceleration fails, it degrades to
  CPU (state "degraded"), never an error. Sources with preference: the
  suite's own asset (v0.5.0 release of the open source repo) → official
  ggml-org/llama.cpp build (fallback).
- **Binary cascade at launch**: `binary_path` (expert mode) always wins →
  managed runtime if it is `ready` → otherwise the launch is rejected with
  `runtime_missing` and the UI offers to download it.
- **Runtime API**: `GET /api/runtime/status` (GPU + family, state,
  version), `POST /api/runtime/download` (SSE with progress),
  `POST /api/runtime/reset`.
- **Runtime UI**: "Download runtime" step in the onboarding (detected GPU,
  estimated size by family, progress, states), "Runtime" card in Config
  (state, reinstall) and runtime chip in the Launcher. On Windows the base
  engine is offered to any GPU; AMD/Intel run on CPU with a note "the
  acceleration is coming soon".
- **M5 — Monitor: TDP control** (power limit) of the GPU in the GPU card
  (nvidia-ml-py).
- **Footer** with link to the public GitHub repo (OSS Apache 2.0).
- Full ES/EN i18n for the new runtime views.

### Changed
- **Dependencies**: `pynvml` (deprecated) replaced by `nvidia-ml-py`
  (NVIDIA's official library).
- The runtime archives are resolved from the release of the public open
  source repo (`Glyvex-Group-AI-Suite-Open-Source`).

### Tests
- New runtime test suite: core `runtime.py` (download verified against a
  fake server, extract, states, source cascade), API (status/download
  SSE/reset) and the launcher cascade. Full suite: **356 tests green**.

## [0.4.3] — 2026-09-21

### Added
- **A3 — ES/EN i18n**: react-i18next with a language selector in the UI
  (default Spanish). Covers Launcher, Chat, Monitor, Benchmark, Reports and
  Config (706 keys per language); benchmark sets' names and descriptions
  bilingual (fallback to JSON); `frontend/package-lock.json` versioned for
  reproducible installs.
- **P8 — Flags reference**: `docs/LAUNCH-FLAGS.md` (EN) +
  `docs/LAUNCH-FLAGS.es.md` (ES) — ~45 flags in 14 groups (what it does,
  impact, app default, when to change it); official labels per flag in the
  Launcher UI via the probe (`flag_help`).
- **Docs (P7)**: central "Documentation" index in the README (EN/ES),
  `docs/QUICKSTART.md`, `docs/ARQUITECTURA.md`, `docs/PRIVACIDAD.md`,
  `.github` templates (issue bug/feature, config, PR template) and
  `CONTRIBUTORS.md` + up-for-grabs in `CONTRIBUTING.md`.
- **Dependabot**: `.github/dependabot.yml` (pip + npm, weekly, cap of 10
  open PRs per ecosystem).

### Fixed
- **K3**: benchmark persistence race — the final status (completed/error)
  is saved in the DB before being exposed in memory.
- **`--fit` toggle**: OFF now emits `--fit off` instead of omitting the
  flag (which left the build's default `on`).

### Baseline
- 297 tests green.

## [0.4.2] — 2026-09-20

### Fixed
- **Native flag thinking/reasoning** (D8): `thinking_enabled` is now wired
  with `--reasoning on|off` instead of the `enable_thinking` kwarg in
  `--chat-template-kwargs`, deprecated in llama.cpp (warning in the server
  log). `budget_tokens` moves to the native `--reasoning-budget` (only with
  thinking on and if `reasoning_budget` is not explicit, which has
  priority); the `thinking_budget` kwarg was removed (no-op in templates
  like Qwen3).

### Updated
- `docs/TROUBLESHOOTING.md`: "context exceeded" case aligned with the real
  code (prior UI notice, `prompt + max_tokens > n_ctx` check, `max_tokens`
  default 4096 and "lower max_tokens" fix).

### Baseline
- 297 tests green.

## [0.4.1] — 2026-09-20

### Added
- **Public bilingual README**: `README.md` in English (primary, the one
  GitHub renders) + `README.es.md` in Spanish, with a language line in both.
- **New docs**: `docs/modulos.md` (technical detail M0–M8),
  `docs/launcher-params.md` (launch parameters reference),
  `docs/TROUBLESHOOTING.md` (common problems verified against the llama.cpp
  source), `CONTRIBUTING.md` and `screenshots/` (10 captures in the README).
- README improvements: requirements (NVIDIA/CPU-only, faster-whisper),
  security (network exposure opt-in), Docs section, 296 tests.

### Fixed
- Outdated README data (tests, versioning, hardware).

### Added
- **Apache 2.0 license** (Glyvex Group): official LICENSE + READMEs.
- **P1.5 — Toggles per flag**: 17 toggles per group in the Launcher
  (`None` field = flag not emitted = build default), **automatic mode**
  (strict command: only model + port), **official help per flag**
  (`_parse_flag_help` + `flag_help` in probe and `/backend-info`), `n_ubatch`
  with toggle, snapshot of toggles and automatic mode in templates.
- **Build 11009**: `--load-mode` (replaces `--mlock`/`--no-mmap`),
  bidirectional jinja, **Tier 1 VRAM** (`--fit`, `--fit-target`) and
  **Tier 2 reasoning** (`--reasoning-effort`, `--reasoning-budget`,
  `--no-reasoning-preserve`).
- **Build 11003 compat**: binary capabilities probe (reads `--help` and
  discards unknown flags with a warning), flag filtering, launch command
  preview (`/preview-command` + `/backend-info`), `--ctx-checkpoints`/
  `--checkpoint-min-step`, `--cache-ram`, `--kv-unified` (+46 tests).
- **VRAM estimator** (B6) + blob-based GGUF parser and cached metadata.
- **Thinking-aware**: `enable_thinking` detection by the GGUF header's
  `chat_template` and kwarg port in command, preview and UI.
- **Multiinstance**: `GLYVEX_DATA_DIR` per instance, CORS by env var,
  multi-port scripts and busy-port notice.
- Dead process cleanup in Monitor: bounded selector, purge of short-lived
  process history and freed memory buffers.

### Fixed
- **SSRF**: each `fetch_url` redirect is validated against private hosts.
- Benchmark: DELETE no longer cancels a finished run — it waits for the
  final persistence.
- Launcher: pre-fills the name when choosing a template and blocks
  overwriting predefined templates.
- `AGENTS.md` stops being versioned (local documentation).

### Baseline
- 296 tests green.

## [0.3.1] — 2026-09-17

### Added
- **Visible metrics and Prometheus/InfluxDB export** (A1/T4b).
- **Chat — filename convention**: parsing of `language:name.ext` in code
  fences + download button in CodeBlock (`rehypeFilename` transform before
  `rehype-highlight`).
- **Chat — bidirectional attachments**: convention toggle, preview with
  object URLs, thumbnails of unsent files, picker without filter.
- **LLM**: last measured tg with age in the vitals strip/Monitor +
  `/slots` failure notice only on change.

### Fixed
- Chat: image bytes are always saved (even if the model has no vision) +
  HEIC/AVIF/TIFF normalization to PNG.

## [0.3.0] — 2026-09-15

### Added
- **Current context from `/slots`**: in current builds `kv_cache_tokens`
  was removed from the `/metrics` endpoint; context usage now comes from
  the sum of the slots' sequences (`slots_total`/`slots_busy`, an idle slot
  keeps the last conversation), with fallback to `kv_cache_tokens` in old
  builds.

### Fixed
- Caps by `process_id` in `llm_metrics` and size-based rotation of
  `data/logs`.
- `useLlmStream` shared with reconnection + stable selection in Monitor.

## [0.2.1] — 2026-09-15

### Added
- **Monitor**: live LLM data over WebSocket + queue of the last 5 minutes.

### Fixed
- Launcher: no longer passes `--log-file` to llama-server (the app manages
  the logs).
- `llm_metrics`: compatibility with current llama-server builds.
- Launcher: collapses repeated "slots idle" lines in the log.

## [0.2.0] — 2026-09-15

First versioned release: complete suite M0–M8.

- **M0** FastAPI + React skeleton, config persisted with dot-notation.
- **M1** Inventory: `model_dirs` scan, GGUF metadata, embedded modules
  (MTP/vision), grouping by folder, tags.
- **M2** Launcher: `llama-server`/Ollama/LM Studio, hardware templates,
  live logs over WS, MTP/NextN, clean stop/restart.
- **M3** Chat: SSE streaming, separated reasoning, live metrics,
  conversation tree in SQLite, attachments, tool calling, speech to text.
- **M4** Benchmark: 58 prompts in 6 categories + custom sets, scoring,
  HTML reports, history and comparison.
- **M5** Monitor: live GPU/CPU/RAM + persistent history with configurable
  retention.
- **M6** Integration: status widget in navbar, toasts, shortcuts,
  onboarding.
- **M7** Database: async SQLite (WAL), conversations, benchmarks,
  templates, sets.
- **M8** LLM server vitals from `/metrics` (t/s, context, cache, MTP
  acceptance %), in the Launcher strip and the Monitor's LLM Server
  section.
