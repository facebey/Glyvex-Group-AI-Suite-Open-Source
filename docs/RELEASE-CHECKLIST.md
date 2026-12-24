# Release Checklist

> **Language:** [Español](RELEASE-CHECKLIST.es.md)

Step-by-step release procedure for Glyvex-AI-Suite, based on the actual flow
used since v0.7.0-beta. The [README](../README.md) has the summary; this page
has the full sequence, the real commands, and the gotchas learned along the way.

## 0. Preparation

- [ ] Working tree clean; feature branches already merged into `main` (FF preferred).
- [ ] Green baseline before touching versions:

  ```powershell
  python -m pytest tests/ -q
  cd frontend; npm test; npm run build
  ```

## 1. Version bump — all 6 files at once

The version must move **together** in these 6 files (splitting them across
commits caused the 0.6.0 vs 0.7.1-beta and 0.7.1 vs 0.7.4 drifts):

| File | Field |
|---|---|
| `backend/main.py` | `APP_VERSION` |
| `frontend/package.json` | `version` |
| `frontend/package-lock.json` | `version` (root + `packages."")`) |
| `src-tauri/Cargo.toml` | `[package] version` |
| `src-tauri/Cargo.lock` | `version` of the `glyvex-ai-suite` package |
| `src-tauri/tauri.conf.json` | `version` |

- [ ] All 6 show the same version (the bundler names the exe from `tauri.conf.json`; `build-latest-json.ps1` reads it from there).
- [ ] CHANGELOG entry: bilingual, English first, then a `## Español` section.
- [ ] Commit: `chore(release): bump to vX.Y.Z-beta`.

## 2. Tag + push (private repo)

- [ ] `git tag -a vX.Y.Z-beta -m "<release summary>"`
- [ ] `git push origin main vX.Y.Z-beta` (only with explicit approval)

## 3. Build (Windows)

- [ ] Signing key for the updater: `$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content .tauri\glyvex.key -Raw)`
- [ ] Sidecar (frontend + PyInstaller + smoke test on port 7981, which must be free):

  ```powershell
  .\build.ps1
  ```

  Builds both binaries — the sidecar (`glyvex.spec`) and the packaged headless
  CLI (`glyvex-cli.spec`, the compiled `python -m backend.cli`) — trims
  `babel\locale-data` to en/es, links `src-tauri\resources\glyvex-backend`
  **and** `src-tauri\resources\glyvex-cli`, and the smoke test runs the built
  `glyvex-cli doctor` against the freshly started sidecar.
- [ ] NSIS installer — from the **repo root** (never `npm run tauri build` from
  `frontend/`; it panics because `tauri.conf.json` lives in `src-tauri/`):

  ```powershell
  frontend\node_modules\.bin\tauri.cmd build --ci --config <override.json>
  ```

  The override must be **minimal** — `{"build": {"beforeBuildCommand": null}}`
  (keep it gitignored): `tauri-cli` merges base ← override, and a full-copy
  override keeps winning with stale values.
- [ ] Artifacts in `src-tauri\target\release\bundle\nsis\`:
  - `Glyvex AI Suite_X.Y.Z-beta_x64-setup.exe`
  - `Glyvex AI Suite_X.Y.Z-beta_x64-setup.exe.sig`
- [ ] Record the exe SHA-256 (goes into the release notes table).
- [ ] **Do not change** NSIS `productName` (`Glyvex AI Suite`) or `startMenuFolder`
  (`Glyvex-AI-Suite`): changing them moves the install dir + registry key and
  breaks in-place upgrades (happened with v0.7.7).
- [ ] Updater manifest:

  ```powershell
  .\build-latest-json.ps1
  ```

   Reads the version from `tauri.conf.json`, embeds the `.sig` content as the
   signature, builds the download URL with **dots** (GitHub renames spaces to
   dots in asset names) and the plugin versions from `Cargo.lock`.
   Since v0.8.1 the manifest uses the static `platforms` format (one file
   serves Windows + Linux); see step 3b.

## 3b. Build (Linux server) — AppImage, optional

- [ ] One-time setup on the server: the private key file must live at
  `.tauri/glyvex.key` (same key as Windows; `.tauri/` is gitignored, so copy
  it over manually once — e.g. `scp`).
- [ ] On the Linux x64 server (same tag), one line:

  ```bash
  cd <repo> && git pull && TAURI_SIGNING_PRIVATE_KEY="$(cat .tauri/glyvex.key)" ./build-linux-appimage.sh
  ```

  Builds the sidecar and the headless CLI, copies both into
  `src-tauri/resources/`, and runs
  `tauri build --bundles appimage` signed (the env var lives only for that
  command; the plaintext key never lands in shell history).
- [ ] Headless use travels inside the AppImage: after `--appimage-extract`,
  `usr/lib/Glyvex AI Suite/resources/` must contain both
  `glyvex-backend/glyvex-backend` and `glyvex-cli/glyvex-cli` (the build
  verifies the copies, and the Linux smoke runs `glyvex-cli doctor` against
  the freshly built sidecar). This is the documented recipe for GUI-less
  servers (QUICKSTART §4).
- [ ] End users need nothing extra to run the AppImage (the webview libs are
  bundled inside); the only OS requirement is `libfuse2` (present on most
  Ubuntu 22.04+; `sudo apt install libfuse2` otherwise, or run with
  `--appimage-extract-and-run`).
- [ ] Minimal/headless systems (no native GL): WebKitGTK needs GL and the
  AppImage does not carry `libGLESv2`. On such machines (e.g. WSL or a GUI-less
  server) install `libgles2`, or verify the GUI with `xvfb-run` +
  `GDK_BACKEND=x11` + `WEBKIT_DISABLE_COMPOSITING_MODE=1` (software GL renders
  100%, verified 2026-12-11). Bare-metal Ubuntu desktops get GL natively; this
  does not apply there.
- [ ] Artifacts in `src-tauri/target/release/bundle/appimage/`:
  - `Glyvex AI Suite_X.Y.Z-beta_<arch>.AppImage`
  - `Glyvex AI Suite_X.Y.Z-beta_<arch>.AppImage.sig`
- [ ] Copy **both** files to Windows (`src-tauri\target\release\bundle\appimage\`)
  and rerun `.\build-latest-json.ps1 -LinuxBundle <dir>` so `latest.json`
  includes `linux-x86_64`. Without the AppImage, skip this step: the release
  is Windows-only and Linux installs simply see no update.
- [ ] Alternative: the `linux-appimage` workflow builds the same AppImage on
  the tag (needs the `TAURI_SIGNING_PRIVATE_KEY` secret in the private repo);
  download the artifact and follow the same copy → `build-latest-json.ps1`
  steps.

## 3c. Green ZIP (optional) — no-installer distribution

For users who prefer not to run an installer. Built from the NSIS of step 3
(same version): `package-green-zip.ps1` silent-installs it to a temp dir (the
exact installed layout), stages it with the usage guide
`docs/README-PORTABLE.txt` (excluding `uninstall.exe`), zips it, prints the
SHA-256, then uninstalls the temp copy and restores this machine's uninstall
registry entry and Start Menu shortcuts.

```powershell
.\package-green-zip.ps1
```

- [ ] Output: `src-tauri\target\release\bundle\nsis\Glyvex AI Suite_X.Y.Z_windows-x64-green.zip`
  (`-Out <dir>` moves the output; `-Installer <path>` picks a specific installer).
- [ ] Record the ZIP SHA-256 (the script prints it; goes into the release-notes table).
- [ ] The green ZIP is **not** part of `latest.json` and is not covered by the
  auto-update: its update is **manual** (download the new ZIP and replace the
  folder). The ZIP carries `README-PORTABLE.txt` (bilingual) stating this, the
  SmartScreen note for the unsigned exe (7-Zip extraction does not propagate
  the web-download mark; Explorer's "Extract All" does), and that green and
  installed copies of the same user **share** `%LOCALAPPDATA%\Glyvex-AI-Suite\data`
  and port 7981 → run only one at a time.
- [ ] Do NOT use Tauri's `portable` target: it re-extracts `resources/glyvex-backend`
  (hundreds of MB) to `%TEMP%` on every launch.

## 4. Public sync

- [ ] `.\distribution\sync-oss.ps1` — exports the committed state (without
  `distribution/`), overlays the `distribution/final/` layer, commits and pushes
  to `facebey/Glyvex-Group-AI-Suite-Open-Source`.
- [ ] **After the sync, wait for the public push CI to finish GREEN on the sync
  commit** (`gh run list --repo facebey/Glyvex-Group-AI-Suite-Open-Source
  --workflow CI`). Do not publish a release over a red CI: the 0.12.0 sync
  `566c6c6` was red (a 3.13-only `read_text(newline=)` kwarg in a test) and
  went unnoticed because the AppImage comes from the release workflow, not the
  CI job — see CI-1 in the status MD.

## 5. GitHub Release (public repo)

- [ ] Notes in a `.md` file written with an editor (UTF-8, no BOM) — **never**
  pipe `gh` output through PowerShell text cmdlets (UTF-8 mojibake). Bilingual:
  English first, `## Español` section, `> **Language:** [Español](#español)`
  link, and a SHA-256 table for the assets.
- [ ] Create **non-prerelease** (so `releases/latest` resolves for the updater
  and the README download link):

  ```powershell
  gh release create vX.Y.Z-beta --target main --title "vX.Y.Z-beta" --notes-file <file>.md
  ```

  `--target` takes a **branch name** (a short SHA fails with HTTP 422).
- [ ] Upload the assets: `.exe`, `.sig`, `latest.json` (+ `.AppImage` and
   `.AppImage.sig` when a Linux build was done — step 3b; + the green ZIP when
   the optional no-installer distribution was built — step 3c).
   (`gh release upload --clobber` on re-releases; if you replace an asset,
   update the SHA-256 table in the notes).
- [ ] After creating or editing the notes, verify the accents survived:
  `gh release view vX.Y.Z-beta --json body --jq .body`

## 6. Verify

- [ ] Update channel: `https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest/download/latest.json`
  → 200 and `version` = the new one.
- [ ] Validate auto-update end-to-end from a real public installation
  (detect → download → install).
- [ ] Check Dependabot alerts on both repos (private + public).

## Gotchas (learned the hard way)

- `npm run tauri build` from `frontend/` → panic (see step 3).
- `tauri-cli --config` merges base ← override → use the minimal override.
- `bundle.mainBinaryName` does not exist in tauri-cli 2.12; the binary name
  comes from Cargo `[[bin]]`.
- The `gh` CLI normalizes spaces → dots in asset names (`Glyvex.AI.Suite_…`);
  the `latest.json` URL already accounts for it.
- `latest.json` must be uploaded to **every** release (same filename in all of
  them) so old installs always resolve to the newest.
- NSIS `productName` / `startMenuFolder` are frozen (see step 3).
