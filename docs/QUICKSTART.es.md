# Quickstart

> **Idioma:** [English](QUICKSTART.md)

El camino más corto para tener Glyvex-AI-Suite corriendo en tu máquina. Acá va
el mínimo; el [README](../README.md) trae el detalle completo (multi-instancia,
variables de entorno, seguridad, release).

> **¿Solo querés usarla en Windows?** No hace falta nada de esto: bajá el
> instalador `GlyvexAI Suite_<versión>_x64-setup.exe` desde
> [Releases → latest](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest),
> ejecutalo y seguí el asistente. Si Windows SmartScreen avisa, es porque el
> instalador no está firmado: **Más información → Ejecutar de todas formas**.
> Esta guía es para correrla desde el código fuente.

## Prerrequisitos

- **Python 3.11+**
- **Node.js 20 LTS+** (frontend Vite/React)
- Un backend de inferencia, según qué uses:
  - **Windows:** el [runtime embebido](../README.md) — la suite descarga su
     propia build probada de llama.cpp (pin b13019, CUDA), sin instalar nada —
     **o** [`llama-server`](https://github.com/ggml-org/llama.cpp),
     [Ollama](https://ollama.com) o [LM Studio](https://lmstudio.ai) en modo servidor.
  - **Otras plataformas:** [`llama-server`](https://github.com/ggml-org/llama.cpp),
     [Ollama](https://ollama.com) o [LM Studio](https://lmstudio.ai) en modo servidor.
- **NVIDIA drivers + CUDA** — *opcional*. Sin GPU NVIDIA todo corre en CPU; la
  GPU solo acelera los modelos grandes.
- **Voz** — *opcional*. El dictado local usa whisper.cpp (se descarga desde
  la app, en Windows); en cualquier SO también podés instalar `faster-whisper`
  con `pip install -r requirements-optional.txt`. Ver
  [speech-to-text.md](speech-to-text.md).

## 1. Instalar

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

## 2. Arrancar

**Opción A — todo-en-uno (producción local):**

```bat
start.cmd      # Windows (CMD o PowerShell: .\start.ps1)
```
```bash
./start.sh     # Linux/macOS
```

Compila el frontend a `frontend/dist` (si no existe) y levanta todo en
`127.0.0.1:7981`. Abrí `http://127.0.0.1:7981`.

**Opción B — desarrollo (2 procesos, con hot-reload):**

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

Abrí `http://localhost:5173`.

## 3. Primera vez (4 pasos)

Con `config.json` vacío aparece la pantalla de onboarding con estos mismos
pasos y checkmarks en vivo:

1. **Configurar** — agregá al menos un directorio con modelos `.gguf` y elegí
   el backend de inferencia:
   - **Windows:** en el onboarding (o en `/config` → **Runtime**) tocá
     **Descargar runtime** y la suite instala su propia build probada de
      llama.cpp (pin b13019). No tocás `binary_path`.
   - **Otras plataformas / modo experto:** en `/config`, indicá el
     `binary_path` de `llama-server` (y/o Ollama/LM Studio).
2. **Escanear** — tocá "Escanear ahora"; el inventario queda en el Launcher.
3. **Lanzar** — en `/launcher`, elegí un modelo y tocá **LAUNCH**.
4. **Chatear** — en `/` el endpoint del modelo lanzado aparece en el selector;
   escribí y la respuesta llega en streaming.

## 4. CLI headless (opcional)

Un cliente de terminal de la misma API local — útil por SSH a una máquina con
la Suite corriendo y para scripting. Requiere la Suite ya en marcha y no
agrega nada a instalar: corre desde la raíz del repo con el mismo Python del
backend.

```bash
python -m backend.cli doctor          # ¿backend accesible? ¿qué runtime? ¿qué hardware?
python -m backend.cli models scan --dir D:\Models
python -m backend.cli models list
python -m backend.cli launch <model_id> --ctx 8192 --dry-run   # previsualiza el comando sin lanzar
python -m backend.cli launch <model_id> --extra-args "--ctx-size 8192" --dry-run   # canal experimental
python -m backend.cli status
python -m backend.cli logs <process_id> --follow
python -m backend.cli stop --all
python -m backend.cli bench run --prompt "Decime hola" --endpoint http://127.0.0.1:8080
```

Todos los comandos aceptan `--json` (salida cruda para scripts) y
`--base-url` para apuntar a otra instancia. Orden de resolución del default:
`--base-url` > env `GLYVEX_CLI_BASE_URL` > env `GLYVEX_HOST`/`GLYVEX_PORT` >
`http://127.0.0.1:7981`. Exit codes para scripting: `0` OK, `2` petición
fallida (se imprime el `detail` de la API), `3` backend inaccesible
(verificá con `doctor`).

`--extra-args "..."` en `launch` es el canal experimental (EXP-1): long-flags
`--...` que la Suite aún no modela como campo, emitidos al final del comando (pisean
al equivalente del builder) y filtrados por las capacidades de la build — un flag
desconocido se descarta y se reporta, nunca rompe el arranque. Detalle en
[`docs/LAUNCH-FLAGS.es.md`](LAUNCH-FLAGS.es.md).

La Etapa 1 cubre diagnóstico, modelos, launch/status/stop/logs, endpoints y
benchmarks. El chat y la edición de config siguen siendo de la GUI por
diseño; una TUI con vitales en vivo queda para una etapa posterior.

## Siguiente

- [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) — cómo se conectan backend y
  frontend, flujos de datos y dónde vive el estado.
- [`docs/modules.md`](modules.md) — detalle técnico por módulo (M0–M8).
- [`docs/launcher-params.md`](launcher-params.md) — parámetros de lanzamiento
  de `llama-server` que maneja el Launcher.
- [`docs/TROUBLESHOOTING.md`](TROUBLESHOOTING.md) — si algo no arranca.
