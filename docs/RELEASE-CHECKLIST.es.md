# Checklist de Release

> **Idioma:** [English](RELEASE-CHECKLIST.md)

Procedimiento paso a paso para publicar una release de Glyvex-AI-Suite, basado
en el flujo real usado desde v0.7.0-beta. El [README](../README.md) tiene el
resumen; esta página tiene la secuencia completa, los comandos reales y los
gotchas aprendidos por el camino.

## 0. Preparación

- [ ] Working tree limpio; las ramas feature ya mergueadas a `main` (FF preferido).
- [ ] Baseline verde antes de tocar versiones:

  ```powershell
  python -m pytest tests/ -q
  cd frontend; npm test; npm run build
  ```

## 1. Bump de versión — los 6 archivos JUNTOS

La versión debe moverse **junta** en estos 6 archivos (separarlas en commits
causó los desfasajes de 0.6.0 vs 0.7.1-beta y 0.7.1 vs 0.7.4):

| Archivo | Campo |
|---|---|
| `backend/main.py` | `APP_VERSION` |
| `frontend/package.json` | `version` |
| `frontend/package-lock.json` | `version` (raíz + `packages."")`) |
| `src-tauri/Cargo.toml` | `[package] version` |
| `src-tauri/Cargo.lock` | `version` del paquete `glyvex-ai-suite` |
| `src-tauri/tauri.conf.json` | `version` |

- [ ] Los 6 muestran la misma versión (el bundler nombra el exe desde `tauri.conf.json`; `build-latest-json.ps1` la lee de ahí).
- [ ] Entrada en el CHANGELOG: bilingüe, inglés primero y sección `## Español`.
- [ ] Commit: `chore(release): bump to vX.Y.Z-beta`.

## 2. Tag + push (repo privado)

- [ ] `git tag -a vX.Y.Z-beta -m "<resumen de la release>"`
- [ ] `git push origin main vX.Y.Z-beta` (solo con aprobación explícita)

## 3. Build (Windows)

- [ ] Clave de firma del updater: `$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content .tauri\glyvex.key -Raw)`
- [ ] Sidecar (frontend + PyInstaller + smoke test en el puerto 7981, que debe estar libre):

  ```powershell
  .\build.ps1
  ```

  Construye ambos binarios — el sidecar (`glyvex.spec`) y la CLI headless
  empaquetada (`glyvex-cli.spec`, el `python -m backend.cli` compilado) —,
  recorta `babel\locale-data` a en/es, enlaza `src-tauri\resources\glyvex-backend`
  **y** `src-tauri\resources\glyvex-cli`, y el smoke corre `glyvex-cli doctor`
  contra el sidecar recién levantado.
- [ ] Instalador NSIS — desde la **raíz del repo** (nunca `npm run tauri build`
  desde `frontend/`; hace panic porque `tauri.conf.json` vive en `src-tauri/`):

  ```powershell
  frontend\node_modules\.bin\tauri.cmd build --ci --config <override.json>
  ```

  El override debe ser **mínimo** — `{"build": {"beforeBuildCommand": null}}`
  (mantenerlo gitignored): `tauri-cli` hace merge base ← override, y un
  override de copia completa sigue ganando con valores viejos.
- [ ] Artefactos en `src-tauri\target\release\bundle\nsis\`:
  - `Glyvex AI Suite_X.Y.Z-beta_x64-setup.exe`
  - `Glyvex AI Suite_X.Y.Z-beta_x64-setup.exe.sig`
- [ ] Anotar el SHA-256 del exe (entra en la tabla de las release notes).
- [ ] **No cambiar** el `productName` del NSIS (`Glyvex AI Suite`) ni el
  `startMenuFolder` (`Glyvex-AI-Suite`): cambiarlos mueve el directorio de
  instalación + la key de registro y rompen el upgrade in-place (pasó en v0.7.7).
- [ ] Manifiesto del updater:

  ```powershell
  .\build-latest-json.ps1
  ```

   Lee la versión de `tauri.conf.json`, embebe el contenido del `.sig` como
   firma, arma la URL de descarga con **puntos** (GitHub renombra los espacios
   de los assets a puntos) y las versiones de plugins desde `Cargo.lock`.
   Desde v0.8.1 el manifiesto usa el formato estático `platforms` (un solo
   archivo sirve para Windows + Linux); ver paso 3b.

## 3b. Build (server Linux) — AppImage, opcional

- [ ] Setup de una sola vez en el server: el archivo de la key privada debe
  vivir en `.tauri/glyvex.key` (la misma key que Windows; `.tauri/` está
  gitignored, así que se copia manualmente una vez — ej. `scp`).
- [ ] En el server Linux x64 (mismo tag), una sola línea:

  ```bash
  cd <repo> && git pull && TAURI_SIGNING_PRIVATE_KEY="$(cat .tauri/glyvex.key)" ./build-linux-appimage.sh
  ```

  Construye el sidecar y la CLI headless, copia ambos a
  `src-tauri/resources/` y ejecuta
  `tauri build --bundles appimage` firmado (la env var vive solo durante ese
  comando; la key en texto plano no queda en el history).
- [ ] El uso headless viaja dentro del AppImage: tras `--appimage-extract`,
  `usr/lib/Glyvex AI Suite/resources/` debe contener tanto
  `glyvex-backend/glyvex-backend` como `glyvex-cli/glyvex-cli` (el build
  verifica las copias y el smoke de Linux corre `glyvex-cli doctor` contra el
  sidecar recién construido). Es la receta documentada para servers sin GUI
  (QUICKSTART §4).
- [ ] Los usuarios finales no necesitan instalar nada para correr el AppImage
  (las librerías de webview van empaquetadas dentro); el único requisito del
  SO es `libfuse2` (presente en la mayoría de Ubuntu 22.04+; si no:
  `sudo apt install libfuse2`, o correrlo con `--appimage-extract-and-run`).
- [ ] Sistemas mínimos/headless (sin GL nativo): WebKitGTK necesita GL y el
  AppImage no trae `libGLESv2`. En esas máquinas (p. ej. WSL o un server sin
  GUI) instalar `libgles2`, o verificar la GUI con `xvfb-run` +
  `GDK_BACKEND=x11` + `WEBKIT_DISABLE_COMPOSITING_MODE=1` (GL por software
  renderiza al 100%, verado 2026-12-11). En Ubuntu desktop bare-metal el GL
  llega nativo; allí esto no aplica.
- [ ] Artifacts en `src-tauri/target/release/bundle/appimage/`:
  - `Glyvex AI Suite_X.Y.Z-beta_<arch>.AppImage`
  - `Glyvex AI Suite_X.Y.Z-beta_<arch>.AppImage.sig`
- [ ] Copiar **ambos** archivos a Windows
  (`src-tauri\target\release\bundle\appimage\`) y volver a correr
  `.\build-latest-json.ps1 -LinuxBundle <dir>` para que `latest.json`
  incluya `linux-x86_64`. Sin AppImage, saltarse este paso: la release es
  solo-Windows y las installs Linux simplemente no ven update.
- [ ] Alternativa: el workflow `linux-appimage` construye el mismo AppImage en
  el tag (requiere el secret `TAURI_SIGNING_PRIVATE_KEY` en el repo privado);
  descargar el artifact y seguir los mismos pasos de copiar →
  `build-latest-json.ps1`.

## 3c. ZIP green (opcional) — distribución sin instalador

Para usuarios que prefieren no correr un instalador. Se arma a partir del NSIS
del paso 3 (misma versión): `package-green-zip.ps1` lo instala en silencio a un
directorio temporal (el layout instalado exacto), lo etapa con la guía de uso
`docs/README-PORTABLE.txt` (excluyendo `uninstall.exe`), lo comprime, imprime
el SHA-256 y después desinstala la copia temporal y restaura la entrada de
registro de desinstalación y los accesos del Start Menu de esta máquina.

```powershell
.\package-green-zip.ps1
```

- [ ] Salida: `src-tauri\target\release\bundle\nsis\Glyvex AI Suite_X.Y.Z_windows-x64-green.zip`
  (`-Out <dir>` mueve la salida; `-Installer <path>` elige un instalador concreto).
- [ ] Registrar el SHA-256 del ZIP (el script lo imprime; va a la tabla de las notes).
- [ ] El ZIP green **no** entra en `latest.json` ni lo cubre el auto-update: su
  update es **manual** (descargar el ZIP nuevo y reemplazar la carpeta). Dentro
  del ZIP viaja `README-PORTABLE.txt` (bilingüe) que lo aclara, con la nota de
  SmartScreen para el exe sin firmar (extraer con 7-Zip no propaga la marca de
  descarga web; "Extraer todo" del Explorador sí) y de que una copia green y la
  instalación del mismo usuario **comparten** `%LOCALAPPDATA%\Glyvex-AI-Suite\data`
  y el puerto 7981 → usar solo una a la vez.
- [ ] NO usar el target `portable` de Tauri: re-extrae `resources/glyvex-backend`
  (cientos de MB) a `%TEMP%` en cada arranque.

## 4. Sync público

- [ ] `.\distribution\sync-oss.ps1` — exporta el estado commiteado (sin
  `distribution/`), aplica la capa `distribution/final/`, commit y push a
  `facebey/Glyvex-Group-AI-Suite-Open-Source`.
- [ ] **Tras el sync, esperar que el CI público del push quede VERDE sobre el
  commit de sync** (`gh run list --repo facebey/Glyvex-Group-AI-Suite-Open-Source
  --workflow CI`). No publicar una release sobre CI rojo: el sync `566c6c6` de
  la 0.12.0 quedó rojo (un `read_text(newline=)` válido solo en 3.13+ en un
  test) y pasó desapercibido porque el AppImage viene del workflow de release,
  no del job CI — ver CI-1 en el MD de estado.

## 5. GitHub Release (repo público)

- [ ] Notes en un archivo `.md` escrito con un editor (UTF-8, sin BOM) —
  **nunca** pipear la salida de `gh` por cmdlets de texto de PowerShell
  (mojibake UTF-8). Bilingüe: inglés primero, sección `## Español`, link
  `> **Idioma:** [Español](#español)`, y tabla SHA-256 de los assets.
- [ ] Crear **no-prerelease** (para que `releases/latest` resuelva para el
  updater y el link de descarga del README):

  ```powershell
  gh release create vX.Y.Z-beta --target main --title "vX.Y.Z-beta" --notes-file <file>.md
  ```

  `--target` toma **nombre de rama** (un SHA corto falla con HTTP 422).
- [ ] Subir los assets: `.exe`, `.sig`, `latest.json` (+ `.AppImage` y
   `.AppImage.sig` cuando se hizo el build Linux — paso 3b; + el ZIP green
   cuando se armó la distribución opcional sin instalador — paso 3c).
   (`gh release upload --clobber` en re-releases; si se reemplaza un asset,
   actualizar la tabla SHA-256 de las notes).
- [ ] Después de crear o editar las notes, verificar que los acentos
  sobrevivieron: `gh release view vX.Y.Z-beta --json body --jq .body`

## 6. Verificación

- [ ] Canal de update: `https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest/download/latest.json`
  → 200 y `version` = la nueva.
- [ ] Validar el auto-update end-to-end desde una instalación pública real
  (detectar → descargar → instalar).
- [ ] Revisar alertas de Dependabot en ambos repos (privado + público).

## Gotchas (aprendidos a la dura)

- `npm run tauri build` desde `frontend/` → panic (ver paso 3).
- `tauri-cli --config` hace merge base ← override → usar el override mínimo.
- `bundle.mainBinaryName` no existe en tauri-cli 2.12; el nombre del binario
  sale de Cargo `[[bin]]`.
- El `gh` CLI normaliza espacios → puntos en nombres de assets
  (`Glyvex.AI.Suite_…`); la URL de `latest.json` ya lo contempla.
- `latest.json` debe subirse en **todas** las releases (mismo nombre de
  archivo en todas) para que las instalaciones viejas siempre apunten a la última.
- NSIS `productName` / `startMenuFolder` están congelados (ver paso 3).
