# Quickstart

> **Language:** [Español](QUICKSTART.es.md)

The shortest way to get Glyvex-AI-Suite running on your machine. This is the
minimum; the [README](../README.md) has the full detail (multi-instance,
environment variables, security, release).

> **Just want to use it on Windows?** None of this is needed: download the
> installer `GlyvexAI Suite_<version>_x64-setup.exe` from
> [Releases → latest](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest),
> run it and follow the wizard. If Windows SmartScreen warns you, it is
> because the installer is not signed: **More info → Run anyway**.
> This guide is for running it from source.

## Prerequisites

- **Python 3.11+**
- **Node.js 20 LTS+** (Vite/React frontend)
- An inference backend, depending on what you use:
  - **Windows:** the [embedded runtime](../README.md) — the suite downloads
     its own tested build of llama.cpp (pin b13019, CUDA) without installing
     anything — **or** [`llama-server`](https://github.com/ggml-org/llama.cpp),
     [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai) in server mode.
  - **Other platforms:** [`llama-server`](https://github.com/ggml-org/llama.cpp),
     [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai) in server mode.
- **NVIDIA drivers + CUDA** — *optional*. Without an NVIDIA GPU everything runs
  on CPU; the GPU only accelerates the large models.
- **Voice** — *optional*. Local dictation uses whisper.cpp (downloaded from
  the app, on Windows); on any OS you can also install `faster-whisper` with
  `pip install -r requirements-optional.txt`. See
  [speech-to-text.md](speech-to-text.md).

## 1. Install

Backend:

```bash
git clone https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source.git
cd Glyvex-Group-AI-Suite-Open-Source
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Frontend:

```bash
cd frontend
npm install
```

## 2. Start

**Option A — all-in-one (local production):**

```bat
start.cmd      # Windows (CMD or PowerShell: .\start.ps1)
```
```bash
./start.sh     # Linux/macOS
```

Compiles the frontend to `frontend/dist` (if it does not exist) and brings
everything up on `127.0.0.1:7981`. Open `http://127.0.0.1:7981`.

**Option B — development (2 processes, with hot reload):**

```bash
# Terminal 1 — backend
cd backend
uvicorn main:app --reload --port 7981
```
```bash
# Terminal 2 — frontend
cd frontend
npm run dev
```

Open `http://localhost:5173`.

## 3. First time (4 steps)

With an empty `config.json`, the onboarding screen appears with these same
steps and live checkmarks:

1. **Configure** — add at least one directory with `.gguf` models and choose
   the inference backend:
   - **Windows:** in the onboarding (or in `/config` → **Runtime**) click
     **Download runtime** and the suite installs its own tested build of
     llama.cpp (pin b13019). You never touch `binary_path`.
   - **Other platforms / expert mode:** in `/config`, point `binary_path` to
     `llama-server` (and/or Ollama/LM Studio).
2. **Scan** — click "Scan now"; the inventory shows up in the Launcher.
3. **Launch** — in `/launcher`, pick a model and click **LAUNCH**.
4. **Chat** — in `/` the launched model's endpoint appears in the selector;
   type and the response arrives in streaming.

## 4. Headless CLI (optional)

A terminal client of the same local API — useful over SSH to a machine running
the Suite and for scripting. It requires the Suite already running.

**From an installed app there is a ready binary; no Python or repo needed:**

- Windows: `resources\glyvex-cli\glyvex-cli.exe` inside the install folder
  (default per-user install: `%LOCALAPPDATA%\Programs\Glyvex AI Suite`).
- Linux/AppImage: extract it once —
  `Glyvex.AI.Suite_<ver>_amd64.AppImage --appimage-extract` — and use the
  binaries under `squashfs-root/usr/lib/Glyvex AI Suite/resources/`:
  `glyvex-cli/glyvex-cli` (this client) and `glyvex-backend/glyvex-backend`
  (the server itself, for a machine without GUI). A minimal headless server
  unit:

  ```ini
  # /etc/systemd/system/glyvex-suite.service  (after: mv squashfs-root /opt/glyvex-suite)
  [Unit]
  Description=Glyvex AI Suite (headless backend)
  After=network.target

  [Service]
  Environment=GLYVEX_DATA_DIR=/opt/glyvex/data
  ExecStart="/opt/glyvex-suite/usr/lib/Glyvex AI Suite/resources/glyvex-backend/glyvex-backend"

  [Install]
  WantedBy=multi-user.target
  ```

**From a repo checkout**, run it from the repo root with the same Python used
for the backend:

```bash
python -m backend.cli doctor          # backend reachable? which runtime? which hardware?
python -m backend.cli models scan --dir D:\Models
python -m backend.cli models list
python -m backend.cli launch <model_id> --ctx 8192 --dry-run   # preview the command, do not launch
python -m backend.cli launch <model_id> --extra-args "--ctx-size 8192" --dry-run   # experimental channel
python -m backend.cli status
python -m backend.cli logs <process_id> --follow
python -m backend.cli stop --all
python -m backend.cli bench run --prompt "Decime hola" --endpoint http://127.0.0.1:8080
```

Every command accepts `--json` (raw output for scripts) and `--base-url` to
point at a different instance. Default resolution order: `--base-url` >
env `GLYVEX_CLI_BASE_URL` > env `GLYVEX_HOST`/`GLYVEX_PORT` >
`http://127.0.0.1:7981`. Exit codes for scripting: `0` OK, `2` request
failed (the API's `detail` is printed), `3` backend not reachable (verify
with `doctor`).

`--extra-args "..."` on `launch` is the experimental channel (EXP-1): `--...`
long-flags the Suite doesn't model as fields yet, emitted at the end of the
command (they override their builder equivalent) and filtered by the build's
capabilities — an unknown flag is dropped and reported, never a broken launch.
Details in [`docs/LAUNCH-FLAGS.md`](LAUNCH-FLAGS.md).

Stage 1 covers diagnose, models, launch/status/stop/logs, endpoints and
benchmarks. Chat and config editing stay in the GUI by design; the live-vitals
panel is Stage 2 (section 5).

## 5. Live TUI (optional)

A terminal dashboard (Textual) with live vitals: processes with state, a model
inventory, per-process detail with sparklines and a log tail, plus a bench
panel. Same rules as the CLI: it is one more client of the local API, zero new
endpoints, same `base_url` resolution and the same exit codes. It requires the
Suite already running.

```bash
pip install -r requirements-tui.lock.txt  # optional dependency (textual); NOT part of the packaged bundle
python -m backend.tui                     # from the repo root; --base-url to point elsewhere
```

Keys: `q` quit · `r` refresh · `l` launch (model picker + optional n_ctx) ·
`s` stop the selected process · `A` stop all · `Enter` detail (vitals + log) ·
`b` bench panel (existing endpoints and sets). It refreshes via GET every few
seconds — no WebSockets, no local state. When the backend has no metrics store
enabled, vitals say so plainly: a zero is never faked. HTML bench reports
still come from the CLI/API.

## 6. Theme Studio (optional)

Config → "Create your own theme" opens an in-app theme creator: pick a mode
(dark/light), a base color and a tint slider, and the whole app repaints live
while you adjust. Advanced colors, grouped in Surfaces / Status / Charts: pick
your own background, card, raised-area, border and text colors, the traffic
light (`ok`/`warn`/`crit` — the load bars mirror it) and the five chart series
on top of the generated palette — dependent tokens follow your choices and the
WCAG panel keeps measuring everything (core text pairs block saving; status and
chart pairs only warn). Textures: use the built-in
Carbon/Metallic textures as presets or upload your own PNG/JPG/WebP image
(≤2 MB), choose where it applies (app background and/or cards) and how it
sizes (tile / cover). Saving writes `data/themes/<name>/theme.css` plus the
texture file in the external-theme format: it joins the theme selector in
Config and works exactly like a hand-written external theme (POST /api/themes
is the only new endpoint; 100% local — remote URLs in the CSS are rejected,
textures live inside the theme folder). Leaving without saving discards the
preview. Every saved theme also keeps a `theme.json` recipe next to its CSS,
which is what makes it re-openable: the /themes page shows a "My themes"
gallery where you can apply a saved theme, open it back in the studio to keep
tuning it, or export a `<name>.glyvextheme.json` file to share; Import takes
such a file back into the studio as a preview. All local — export/import is a
file on your disk, and themes written by hand (CSS only) appear in the gallery
as applyable but without open/export. Each card also has a Delete button
(inline confirmation): it removes the theme folder for good — CSS, recipe and
textures; if it was the theme in use the app falls back to dark. Renaming is
Open + save under a new name + delete the old one.

## Next

- [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) — how backend and frontend
  connect, data flows and where state lives.
- [`docs/modules.md`](modules.md) — technical detail per module (M0–M8).
- [`docs/launcher-params.md`](launcher-params.md) — `llama-server` launch
  parameters the Launcher handles.
- [`docs/TROUBLESHOOTING.md`](TROUBLESHOOTING.md) — if something does not start.
