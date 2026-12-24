# Glyvex-AI-Suite

🌐 *Languages / Idiomas:* [English](README.md) | **Español**

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](https://www.python.org/)
[![Node.js 20](https://img.shields.io/badge/Node.js-20%20LTS-green.svg)](https://nodejs.org/)
[![CI](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/actions/workflows/ci.yml/badge.svg)](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/actions/workflows/ci.yml)
[![Última versión](https://img.shields.io/github/v/release/facebey/Glyvex-Group-AI-Suite-Open-Source?include_prereleases&label=release)](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest)

**Glyvex-AI-Suite** es una aplicación local — parte de **Glyvex Group** — para
gestionar, lanzar, chatear con, y evaluar modelos LLM locales (GGUF/GGML vía
llama-server, Ollama, LM Studio) sin depender de ningún servicio en la nube.
Todo corre en tu propia máquina: el inventario de modelos, los procesos, las
conversaciones y los benchmarks quedan en tu disco.

Optimizada para **GPU NVIDIA (CUDA)**, pero no es un requisito: corre en
CPU pura en cualquier máquina moderna, la GPU solo acelera los modelos
grandes, y los templates de hardware del Launcher ajustan la carga a lo
que la máquina tiene. Sin GPU NVIDIA, el Monitor y el Launcher degradan
de forma segura (ver sección de Módulos).

**Sitio de producto:** [ai-suite.glyvexgroup.com](https://ai-suite.glyvexgroup.com/) — [División Glyvex AI](https://ai.glyvexgroup.com/)

**Motor recomendado:** el Runtime llama.cpp local de Glyvex-AI-Suite. Es la vía
totalmente optimizada: todas las funciones de la app (flags de lanzamiento,
estimación de VRAM, métricas vitales, especulación/MTP, visión y LoRA) trabajan
con él. La Suite también puede usar **Ollama**, **LM Studio** o un **nodo
Strata en red local** para que aproveches instalaciones que ya conoces o modelos
que no caben en tu equipo; esos motores funcionan con funcionalidad mínima y sin
las optimizaciones de la app. Los benchmarks entre motores están disponibles
para que compares tú mismo: si buscas la máxima performance, es con el Runtime
llama.cpp local en tu propio hardware.

## Qué no es

Glyvex-AI-Suite gestiona **modelos de lenguaje** únicamente. No reemplaza a
herramientas de generación de imagen/video/audio (ComfyUI o similares):

- Soporta **entrada multimodal** — imágenes en Chat (modelos de visión vía
  `mmproj`), documentos (PDF/DOCX/PPTX/XLSX), capturas `.pcap` y audio por
  micrófono (speech-to-text) — pero todo modelo cargado **responde en
  texto** (código, documentos, libros, JSON, tool calls).
- **No genera** contenido multimedia (imagen, video, audio generado). Los
  modelos de difusión (Flux, Stable Diffusion, …) no corren en
  `llama-server`: usalos en ComfyUI o una herramienta dedicada, y mantenelos
  fuera de las carpetas `model_dirs` para que no ensucien el inventario de
  modelos. El botón "escuchar" (texto a voz: Kokoro / Piper / SAPI de
  Windows) solo **lee en voz alta el texto generado** — es una ayuda de
  lectura, no generación de audio.

Para generación local de imagen, video o audio, ComfyUI es el complemento
natural. La Suite se enfoca en ejecutar, medir y chatear con LLMs.

## Descarga (Windows)

La forma más fácil de probarla: bajá el instalador desde
[**Releases → latest**](https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source/releases/latest) (archivo `Glyvex.AI.Suite_<versión>_x64-setup.exe`),
ejecutalo y seguí el asistente de 6 pasos que se ve más abajo. Se instala por
usuario (no pide permisos de administrador) y agrega el acceso **Glyvex** al
menú Inicio. En el primer arranque, una pantalla de configuración descarga el
runtime de llama.cpp y, si querés, los modelos de voz.

¿Querés correrla desde el código fuente, o en Linux/macOS? Ver [Instalación](#instalación).

## Screenshots

| | |
|---|---|
| ![Chat — streaming y métricas en vivo](screenshots/chat.png)<br><sub>Chat: streaming, razonamiento y métricas en vivo (t/s, TTFT)</sub> | ![Launcher — inventario de modelos](screenshots/launcher.png)<br><sub>Launcher: inventario de modelos, runtime gestionado listo</sub> |
| ![Launcher — modo avanzado, todos los paneles](screenshots/launcher-avanzado-general.png)<br><sub>Modo Avanzado: todos los paneles de control del lanzamiento</sub> | ![Launcher — contexto y aceleración](screenshots/launcher-avanzado-contexto.png)<br><sub>Contexto hasta 64K, aceleración GPU y VRAM estimada</sub> |
| ![Launcher — MTP, visión y LoRA](screenshots/launcher-avanzado-modulos.png)<br><sub>MTP especulativo, mmproj, LoRA y razonamiento</sub> | ![Launcher — modelo en ejecución](screenshots/launcher-online.png)<br><sub>En ejecución: t/s, MTP 70.5%, cache 86.6% y log en vivo</sub> |
| ![Benchmark — resultados](screenshots/benchmark.png)<br><sub>Benchmark: resultados del run</sub> | ![Monitor — GPU y vitales](screenshots/monitor.png)<br><sub>Monitor: GPU, CPU y vitales del LLM server</sub> |
| ![Reports — historial](screenshots/reports.png)<br><sub>Reports: historial de benchmarks</sub> | ![Config — configuración](screenshots/config.png)<br><sub>Config: backends, runtime embebido y carpetas de modelos</sub> |

### Instalador (6 pasos)

Un instalador clásico de Windows: elegís la carpeta y listo.

| | |
|---|---|
| ![Instalador — bienvenida](screenshots/instalador-1.png)<br><sub>Paso 1: asistente de instalación</sub> | ![Instalador — carpeta de destino](screenshots/instalador-2.png)<br><sub>Paso 2: elegís la carpeta de destino</sub> |
| ![Instalador — confirmar instalación](screenshots/instalador-3.png)<br><sub>Paso 3: confirmar instalación</sub> | ![Instalador — instalando](screenshots/instalador-4.png)<br><sub>Paso 4: instalando componentes</sub> |
| ![Instalador — finalizando](screenshots/instalador-5.png)<br><sub>Paso 5: finalizando</sub> | ![Instalador — completado](screenshots/instalador-6.png)<br><sub>Paso 6: instalado, listo para ejecutar</sub> |

### Aviso de Windows SmartScreen

Al no firmar el instalador NSIS, Windows SmartScreen mostrará el aviso
*"Windows protegió tu PC"*. Es esperado y seguro: hacé clic en
**Más información** → **Ejecutar de todas formas**.

| | |
|---|---|
| ![SmartScreen — aviso de Windows](screenshots/smartscreen-1.png)<br><sub>Windows muestra el aviso de SmartScreen</sub> | ![SmartScreen — ejecutar de todas formas](screenshots/smartscreen-2.png)<br><sub>Más información → Ejecutar de todas formas</sub> |

## Requisitos

- **Python 3.11+**
- **Node.js 20 LTS+** (para el frontend Vite/React)
- **NVIDIA drivers + CUDA** — *opcional*. Sin GPU NVIDIA, el Monitor (M5)
  muestra "GPU NVIDIA no detectada" en vez de crashear, y el resto de la
  suite funciona igual (podés correr modelos 100% en CPU).
- **Voz (opcional)** — el dictado (voz a texto) usa el runtime nativo
  **whisper.cpp**, que se descarga desde la app cuando lo pedís (no hay que
  instalar nada). Corriendo desde el código fuente también podés usar
  `faster-whisper`: `pip install -r requirements-optional.txt`. La lectura en
  voz alta (texto a voz) funciona de entrada en Windows (SAPI); las voces
  neuronales (Piper, Kokoro) se descargan en Ajustes → TTS. Ver
  [`docs/speech-to-text.es.md`](docs/speech-to-text.es.md).
- Al menos uno de estos backends de inferencia, según qué vayas a usar.
  **En Windows** también está el [runtime embebido](#runtime-de-inferencia-llamacpp-embebido):
  la suite descarga su propia build probada de llama.cpp, sin instalar nada
  aparte. Si no, [`llama-server`](https://github.com/ggml-org/llama.cpp)
  (de llama.cpp), [Ollama](https://ollama.com) o [LM Studio](https://lmstudio.ai)
  corriendo en modo servidor.

## Plataformas

| Plataforma | Estado | Notas |
|---|---|---|
| **Windows** | ✅ Plataforma principal | La versión actual está optimizada para Windows: scripts `start.cmd` (CMD) y `start.ps1` (PowerShell), runtime embebido de llama.cpp e instalador NSIS (`-setup.exe`). |
| **Linux** | 🟡 Beta (x86_64, desde v0.8.1-beta) | AppImage de Tauri firmado con auto-actualización, construido en CI (tags `v*`); `start.sh` para uso dev/manual. |
| **macOS** | ⏳ En el futuro | Comparte el camino de `start.sh`; llega después de Linux. |

## Instalación

### 1. Backend

```bash
# Desde la raíz del repositorio
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### 2. Frontend

```bash
cd frontend
npm install
```

### 3. Arranque en desarrollo (2 procesos, con hot-reload)

Terminal 1 — backend:

```bash
cd backend
uvicorn main:app --reload --port 7981
```

Terminal 2 — frontend:

```bash
cd frontend
npm run dev
```

Abrí `http://localhost:5173`.

### 4. Arranque todo-en-uno (producción local)

Linux/macOS:

```bash
./start.sh
```

Windows (CMD o PowerShell):

```bat
start.cmd
```
```powershell
.\start.ps1
```

Compilan el frontend a `frontend/dist` (si no existe) y levantan `uvicorn` en
`127.0.0.1:7981`, sirviendo la SPA compilada desde `/`. Los tres scripts
respetan `GLYVEX_PORT` y `GLYVEX_HOST` (el bind por defecto es `127.0.0.1`;
exponerlo a la red es opt-in a propósito, con `GLYVEX_HOST=0.0.0.0`, y
requiere autenticación — ver sección Seguridad).

### 5. Varias instancias en la misma máquina

Se puede correr una segunda instancia (por ejemplo, para probar cambios sin
tocar los datos reales) con el flag `--env`:

```bash
./start.sh --env testing        # Linux/macOS
start.cmd --env testing         # Windows CMD
.\start.ps1 -Env testing        # PowerShell
```

Cada entorno se define en un archivo de `environments/`:

| | `production.env` | `testing.env` |
|---|---|---|
| Backend | `127.0.0.1:7981` | `127.0.0.1:22222` |
| Dev server (Vite) | `:5173` | `:25173` |
| Datos | `./data` | `./data-testing` |

**Para mover una instancia de puerto se toca un solo archivo.** `vite.config.js`
lee el mismo `environments/<nombre>.env`, así que cambiar `GLYVEX_PORT` y
`GLYVEX_DEV_PORT` ahí alinea solo el backend, el proxy `/api` del dev server y
el CORS. (Acordate de actualizar también `GLYVEX_CORS_ORIGINS`, que tiene que
listar el `GLYVEX_DEV_PORT` de esa instancia.)

Variables que definen cada entorno:

| Variable | Para qué |
|---|---|
| `GLYVEX_ENV` | Nombre del entorno. Informativo: aparece en el log de arranque. |
| `GLYVEX_HOST` / `GLYVEX_PORT` | Bind de uvicorn. |
| `GLYVEX_DEV_PORT` | Puerto del dev server de Vite. No lo usa el backend. |
| `GLYVEX_DATA_DIR` | Dónde vive el estado de la instancia (relativo a la raíz del repo, o absoluto). |
| `GLYVEX_CORS_ORIGINS` | Orígenes permitidos, separados por comas. |

Todo el estado de una instancia cuelga de su `GLYVEX_DATA_DIR`: `config.json`,
`glyvex.db`, `metrics.db`, `attachments/`, `logs/`, `benchmarks/`. Lo único
que se comparte entre instancias es lo que está versionado en el repo y es de
solo lectura: los sets de prompts (`backend/prompts/`) y la semilla de
templates de hardware (`data/templates/hw_templates.json`).

En modo desarrollo, el frontend de la instancia de testing se levanta con el
sistema de modos de Vite:

```bash
cd frontend && npm run dev -- --mode testing
```

Sin ninguna variable `GLYVEX_*` definida, todo se comporta como antes:
`DATA_DIR` es `./data` y el puerto es 7981.

### 6. CLI headless (opcional, sin GUI)

Un cliente de terminal de la misma API local (`doctor`, `models list|scan`,
`launch`, `status`, `stop`, `logs`, `endpoints list`, `bench
run|history|show|report`). Cada comando acepta `--json`. Habla HTTP contra
una instancia en marcha; no agrega endpoints nuevos ni superficie de seguridad
nueva. Dos formas de correrlo:

- **Desde la app instalada (sin Python ni repo):** todos los instaladores
  incluyen un binario `glyvex-cli` en `resources/glyvex-cli/` dentro de la
  carpeta de instalación (instalación por defecto por usuario:
  `%LOCALAPPDATA%\Programs\Glyvex AI
  Suite\resources\glyvex-cli\glyvex-cli.exe`). Para un **server Linux
  headless**, extraer el AppImage una vez (`--appimage-extract`): la carpeta
  de resources trae tanto `glyvex-backend` (correrlo con `GLYVEX_DATA_DIR`
  definido — es el server completo) como `glyvex-cli` (este cliente).
- **Desde un checkout del repo:** `python -m backend.cli <comando>` desde la
  raíz del repo, con el mismo Python del backend.

Uso completo, resolución de base-url, códigos de salida y un ejemplo de
systemd: [docs/QUICKSTART.es.md](docs/QUICKSTART.es.md) → «CLI headless». La
TUI en vivo sigue siendo un extra opcional desde un checkout (QUICKSTART
sección 5).

## Uso básico (4 pasos)

Si es la primera vez que abrís la app con `config.json` vacío (o sin el
archivo, que se genera con los defaults; ver `data/config.example.json` para
la referencia completa), vas a ver una pantalla de onboarding con estos
mismos pasos y checkmarks en vivo.

1. **Configurar** — en `/config`, indicá el `binary_path` de `llama-server`
   (y/o Ollama/LM Studio) y agregá al menos un directorio donde tengas
   modelos `.gguf`/`.safetensors`.
2. **Escanear** — en la misma pantalla, tocá "Escanear ahora". El inventario
   se guarda en `data/models.json` y queda disponible en el Launcher.
3. **Lanzar** — en `/launcher`, elegí un modelo (vista Group agrupa por
   carpeta con sus variantes MTP/mmproj, o cambiá a vista List), ajustá los
   parámetros de contexto/GPU si hace falta, y tocá **LAUNCH**.
4. **Chatear** — en `/` (Chat), el endpoint del modelo recién lanzado
   aparece automático en el selector. Escribí y listo — la respuesta llega
   en streaming token a token.

Desde ahí también podés correr un benchmark completo (`/benchmark`) contra
el modelo activo, o ver su consumo de HW en vivo (`/monitor`).

## Runtime de inferencia (llama.cpp embebido)

En **Windows** la suite puede traer su propia build probada de
[llama.cpp](https://github.com/ggml-org/llama.cpp) para que no tengas que
instalar nada de inferencia: pin **b13019** (línea v1.1.1 de llama.cpp),
en layout plano, en dos niveles:

- **motor base** (~24 MB): corre en cualquier GPU/CPU.
- **aceleración** (~0.7 GB para NVIDIA; la de AMD/Intel llega en la fase
  B). Se elige según la **arquitectura de la GPU detectada** (RT-15, vía NVML
  sobre todas las GPUs; el bundle debe correr en todas, así que manda la más
  nueva). Matriz de soporte:

  | Arquitectura NVIDIA | compute capability | Bundle del runtime |
  |---|---|---|
  | Maxwell (GTX 900) | 5.0–5.2 | CUDA 12.x |
  | **Pascal (GTX 10 / 1080 Ti)** | 6.0–6.1 | **CUDA 12.x** (13.x la tiró) |
  | Volta (V100) | 7.0 | CUDA 12.x |
  | Turing / Ampere / Ada / Hopper | 7.5–9.0 | CUDA 12.x (13.x también la soporta) |
  | Blackwell (RTX 50) | 10.0 / 12.0 / 12.1 | **CUDA 13.5** (única arch que 12.x no compila) |

  - Windows usa `win-cuda-12.4`, Linux `ubuntu-cuda-12.8` (bundle
    autocontenido: el usuario **no** instala el CUDA Toolkit).
  - Sin GPU/NVML detectable → default **12.x**: cubre el caso Pascal (el más
    común) y solo fallaría en Blackwell (raro). Si no hay paquete instalable
    para la plataforma, corre en CPU (degradado, nunca es error).

- **Dónde vive:** `<DATA_DIR>/runtime/llama.cpp-b13019/` (exe + DLLs en la
  misma carpeta, porque `llama-server.exe` busca sus DLLs en su propio
  directorio). No es parte del repo: se descarga bajo demanda y se verifica
  con **sha256**.
- **Cómo se obtiene:** es un acto explícito — botón **Descargar runtime** en el
  onboarding (con la GPU detectada y el tamaño estimado) o en `/config` → card
  **Runtime**. Nunca se descarga solo.
- **Estados:** `missing` → `downloading` (progreso por SSE, en 2 etapas: base
  y aceleración) → `ready` (check + pin; puede quedar "degradado" si la
  aceleración no se instaló: corre en CPU, nunca es error) / `error`
  (mensaje + Reintentar) / `unsupported` (otras plataformas; v1 es
  Windows-only).
- **Cascada al lanzar:** el `binary_path` del modo experto gana siempre; si no,
  usa el runtime gestionado cuando está `ready`; si no hay ninguno, el launch
  se rechaza con `runtime_missing` y la UI ofrece "Descargar runtime".
- **Reinstalar:** **Reinstalar** en Config = reset (borra la carpeta) +
  descarga de nuevo. API: `GET /api/runtime/status`,
  `POST /api/runtime/download` (SSE), `POST /api/runtime/reset`.
- **v1:** el motor base se ofrece en todo Windows; la aceleración GPU es
  NVIDIA/CUDA hoy, y AMD/Intel (Vulkan/ROCm) llega en la fase B — mientras
  tanto esas GPU corren en CPU con una nota en la UI. El modo experto
  (`binary_path`) sigue funcionando igual en cualquier plataforma.

## Vistas

| Ruta | Vista | Contenido |
|------|-------|-----------|
| `/` | Chat | Streaming, ramas (regeneraciones), adjuntos, mic (voz a texto), escuchar respuestas (texto a voz), razonamiento, métricas, export, historial |
| `/launcher` | Launcher | Vistas Group/List, templates de hardware, presets de sampling, launch/stop, logs en vivo, tira de vitales del proceso (t/s, contexto, cola) |
| `/benchmark` | Benchmark | Selección de sets (incluidos propios), run cancelable, progreso por WS, resultados |
| `/monitor` | Monitor | Card de GPU, heatmap de cores, sparklines 60 s, sección **LLM Server** (vitales en vivo + histórico de t/s, contexto y cola por proceso), gráfico histórico HW con retención, indicador de conexión WS |
| `/reports` | Reports | Historial de benchmarks, gráficos Recharts (t/s por prompt, TTFT vs tokens), comparación, reportes HTML |
| `/themes` | Theme Studio | Asistente de temas (modo, color base, tinte, colores avanzados con veración WCAG, texturas), recetas compartibles y galería «Mis temas» (aplicar / abrir / exportar / importar / borrar) |
| `/config` | Config | Backend, model_dirs, scan, tools, STT, TTS, adjuntos, templates, temas, monitor (histórico y retenciones) |

## Módulos

| Módulo | Descripción |
|--------|-------------|
| **M0 — Skeleton** | Base del proyecto: FastAPI + React + config persistida en `data/config.json` con dot-notation. |
| **M1 — Inventario** | Escanea los `model_dirs` configurados (GGUF/GGML/safetensors), extrae familia/parámetros/cuantización del nombre de archivo y lee **metadata GGUF** (arch, vocab, context, chat template, BOS/EOS), cachea en `data/models.json`. **Detecta módulos embebidos** en el propio `.gguf` (cabeza MTP/NextN `*.nextn.*` y encoder de visión) leyendo el header una sola vez. Scan incremental por `path+mtime`, progreso vía SSE, **agrupación por carpeta** con variantes (base + MTP + mmproj), tags por modelo. Si cambia el esquema de campos derivados del header (`MODELS_CACHE_SCHEMA_VERSION`), el cache se invalida una sola vez y el próximo scan recalcula todo. |
| **M2 — Launcher** | Lanza `llama-server`/Ollama/LM Studio con `asyncio.subprocess`, templates de hardware predefinidos, logs en vivo por WebSocket (colapsa las líneas "slots idle" repetidas para no enterrar la terminal), health check async, stop/restart limpios (SIGTERM→SIGKILL). **Speculative decoding MTP/NextN:** origen del draft embebido en el modelo, sidecar detectado o path manual (UI de origen), flags `--spec-type draft-mtp` / `--spec-draft-model` / `--spec-draft-n-max` y cache types propios del draft (`--spec-draft-type-k/-v`). Arranca `llama-server` con `--metrics` (endpoint Prometheus `/metrics`) para alimentar los vitales del proceso (M8). **Card de carga del modelo:** toma baselines NVML/psutil antes de lanzar el proceso y, cuando el servidor está listo, muestra deltas medidos de RAM/VRAM, tiempo real de carga y estadísticas de carga/offload parseadas de los logs del motor (offload por dispositivo, tamaño KV); la card mantiene separación visual estricta entre datos **medidos** y **estimados** (el reparto por capas viene del log y se etiqueta como estimado; campos no parseables se omiten, nunca se inventan). **Motores externos (G3):** el Launcher además **adopta** servidores OpenAI-compatible ya levantados (un nodo Strata en la LAN, Ollama, LM Studio, vLLM) por URL con API key y selector de modelo - la Suite nunca los lanza ni los mata - y el selector de motor muestra qué backend es realmente cada endpoint. Un **guard de red local** (`netguard.py`) con un switch maestro más switches por módulo para Chat/Benchmark/Launcher conecta por default solo hosts de tu propia red: los endpoints públicos se marcan y se rechazan honestamente, y la UI externa de cada módulo aparece solo con su switch habilitado. |
| **M3 — Chat** | Interfaz de chat OpenAI-compatible con streaming (SSE), separación de bloques `think` (razonamiento) del contenido de respuesta, métricas en vivo de t/s, TTFT y tokens generados (MetricsBar, calculadas en `stream_metrics.py` desde los `timings` de llama-server: cuenta el razonamiento y las rondas de tools sin inflar ni cortar las tasas), cancelación de generación (Esc), export a JSON/Markdown. **Conversaciones en SQLite** con árbol de mensajes (regeneraciones = ramas), búsqueda e historial. **Adjuntos:** archivos e imágenes (PDF, DOCX, PPTX, XLSX) con límites configurables y estimación de tokens. Capturas de red **`.pcap`**: se leen como digest de texto sin dependencias externas (flows, señales TCP, nombres DNS, ejemplos HTTP; PCAPNG se detecta y se sugiere exportar a `.pcap`). **Tool calling nativo:** loop de `tool_calls` del modelo con rondas configurables (`tools.max_rounds`) y visualización de actividad (ToolActivity). **Voz a texto:** micrófono en el composer — motor `auto` (default): **whisper.cpp** nativo si su runtime está listo, si no **faster-whisper**, si no la Web Speech API del navegador; idioma configurable, default es-AR. **Texto a voz:** botón "escuchar" en cada respuesta — motor `auto`: **Kokoro** → **Piper** → **SAPI** de Windows según qué esté listo, con caché del audio. Ver [speech-to-text.es.md](docs/speech-to-text.es.md). |
| **M4 — Benchmark** | Suite de 58 prompts en 6 categorías (programación, matemática, ciencias, lógica, español, infraestructura de redes) — extensible con **sets propios** (CRUD) — corridos como `asyncio.Task` cancelable, con progreso por WebSocket, scoring por prompt (keywords automáticas, **judge LLM** opcional, score manual), reporte HTML autónomo, historial de runs en SQLite, comparación de runs y vista `/reports` con gráficos Recharts. |
| **M5 — Monitor** | GPU (nvidia-ml-py, con control de límite de potencia/TDP)/CPU/RAM (psutil) en tiempo real vía WebSocket con buffer circular de 300 muestras, degrada a `null` sin crashear si no hay GPU NVIDIA o falta psutil. **Histórico persistente** (`metrics_store.py`): poller en segundo plano desde que arranca la app que guarda series en `data/metrics.db` (SQLite) en ventanas de 5 s, con rollup a 1 min y 1 h y retención configurable (`monitor.retention_raw_h/1m_d/1h_d`, default 48 h / 30 d / 365 d); `GET /api/metrics/series` y `/api/metrics/query` eligen la resolución según el rango pedido. **Alerta de "fuga creciente"** (`leak_detect.py`, B3): además de la alerta de nivel >95%, el Monitor muestra una pista ámbar cuando la VRAM de una GPU sube de forma sostenida estando la GPU en reposo — pendiente mediana ≥32 MB/min y crecimiento neto ≥256 MB en una ventana de 4 min (`monitor.leak_alert.*`); una carga de modelo o una trepa mientras la GPU genera nunca la disparan. Los veredictos viajan con cada snapshot del WS (campo `leak`) y por `GET /api/metrics/leak-alert`. |
| **M6 — Integración final** | Widget de estado en la navbar (modelo activo + mini GPU), sistema de toasts (Context + `useReducer`), shortcuts de teclado en Chat, estado persistido en `localStorage`, onboarding para instalaciones nuevas, `/api/info` + `/api/state`. |
| **M7 — Base de datos** | SQLAlchemy async + aiosqlite (WAL) en `data/glyvex.db`: conversaciones/mensajes (árbol), benchmark runs/results/summaries, templates de hardware, sets de prompts. Dual con JSON (`config.json`, `models.json`) para portabilidad de reportes. |
| **M8 — Vitales del LLM server** | Poller que lee el endpoint Prometheus `/metrics` de cada `llama-server` en ejecución (`llm_metrics.py`): generación t/s, prompt processing, contexto ocupado — en builds actuales `kv_cache_tokens` fue removido y el uso sale de `GET /slots` (suma de la secuencia de los slots, con `slots_total`/`slots_busy`; en slot ocioso conserva la última conversación), con fallback a `kv_cache_tokens` en builds viejos —, **% de tokens de prompt reutilizados del caché** (`prompt_tokens_cached_total`), **% de aceptación de la decodificación especulativa MTP/draft** (`spec_decode_num_*`), pico de secuencia (`n_tokens_max` en builds actuales, `n_past_max` en anteriores) y cola de requests, con detección de reinicio (no genera picos falsos). Intervalo adaptativo: 1 s con clientes WS conectados, 5 s en segundo plano (se despierta enseguida al abrir el panel). REST `/api/llm-metrics` (procesos vivos + históricos, history por proceso, WS stream). Se muestra como **tira de vitales** en el Launcher (por proceso) y como **sección LLM Server** en el Monitor (tiles en vivo + gráficos históricos desde `metrics.db`, separados por proceso). Requiere que el launcher arranque `llama-server` con `--metrics` (Ollama/LM Studio no lo exponen). |
| **M9 — Theme Studio** | Editor de temas embebido (`/themes`, página `ThemeStudio.jsx` + backend `themes.py`). Un asistente que elige modo (dark/light), color base y tinte mientras toda la app se repinta en vivo; colores avanzados agrupados en Superficies / Estado (`ok`/`warn`/`crit`, espejados por las barras de carga) / Gráficas (cinco series), todos medidos por un panel de contraste WCAG (los pares esenciales de texto bloquean el guardado, el resto solo informa). Texturas: presets incorporadas o PNG/JPG/WebP subidas (≤2 MB), aplicadas al fondo y/o tarjetas. Guardar escribe `data/themes/<name>/theme.css` más una **receta** `theme.json` validada en la puerta por `POST /api/themes` (hex estricto, tinte 0–100, overrides con whitelist, 64 KB); los temas externos se comportan después igual que los escritos a mano (runtime TH-2: clase html + `<link>` con fallback a dark). La galería «Mis temas» de la propia página aplica, reabre en el asistente, exporta/importa archivos compartibles `<name>.glyvextheme.json` (receta + texturas propias embebidas en base64 — un archivo en tu disco, nunca una llamada de red) y borra carpetas de tema completas. Entrada desde la barra de navegación y desde Config. |

## Voz: dictado y lectura en voz alta

Todo corre local; los modelos se descargan solo cuando los pedís.

- **Voz a texto (micrófono del chat)** — motor `stt.engine`:
  - `auto` (default): **whisper.cpp** si su runtime está listo, si no
    `faster-whisper` si está instalado, si no el navegador.
  - `whispercpp`: binario nativo `whisper-cli` que se descarga en el primer
    uso (la única opción dentro de la app empaquetada). 100% local.
  - `whisper`: `faster-whisper` (desde el código fuente, `requirements-optional.txt`).
  - `browser`: Web Speech API. **No es local** en Chrome (el audio va a
    Google) y no está disponible en el WebView de Tauri ni en Firefox.
- **Texto a voz (botón "escuchar" en las respuestas)** — motor `tts.engine`:
  - `auto` (default): **Kokoro** si está listo, si no **Piper**, si no **SAPI**.
  - `kokoro` / `piper`: voces neuronales locales (onnxruntime), se descargan
    en Ajustes → TTS.
  - `sapi`: las voces que trae Windows, sin descargas.
  - El audio generado se cachea (LRU): volver a escuchar una respuesta es
    instantáneo.

Detalle: [`docs/speech-to-text.es.md`](docs/speech-to-text.es.md).

## Shortcuts de teclado (Chat)

| Atajo | Acción |
|-------|--------|
| `Enter` | Enviar mensaje |
| `Shift+Enter` | Nueva línea |
| `Ctrl+Enter` (o `Cmd+Enter`) | Enviar mensaje (alternativa global) |
| `Esc` | Cancelar la generación en curso |
| `Ctrl+L` | Limpiar la conversación (pide confirmación) |
| `Ctrl+E` | Mostrar/ocultar el panel de exportar |

## Herramientas del modelo (chat)

El chat expone al modelo dos herramientas, invocadas de forma nativa vía
`tool_calls` (rondas limitadas por `tools.max_rounds` en `/config`):

- **Búsqueda web** — proveedor por defecto **DuckDuckGo (ddgs)**: sin
  servidor, sin API key, sin Docker. Proveedores opcionales: **SearXNG**
  (local, vía HTTP), **Brave** y **Tavily** (API keys por env var
  `BRAVE_API_KEY`/`TAVILY_API_KEY` o por config).
- **Fetch de URLs** — límites de caracteres, timeout y user-agent
  configurables, extracción de contenido con trafilatura/readability, y
  **bloqueo de hosts privados por defecto** (`tools.allow_private_hosts`).
- `GET /api/chat/tools/status` informa al frontend qué proveedores están
  activos.

## Documentación

| A dónde ir | Qué vas a encontrar |
|---|---|
| [README](README.es.md) | Panorama completo: módulos (M0–M9), instalación, uso, seguridad y release. |
| [`docs/QUICKSTART.es.md`](docs/QUICKSTART.es.md) | El camino más corto a tenerla corriendo: prerrequisitos, install, arranque y primera vez. |
| [`docs/ARCHITECTURE.es.md`](docs/ARCHITECTURE.es.md) | Mapa del código: procesos, flujos de datos y dónde vive el estado. |
| [`docs/PRIVACY.es.md`](docs/PRIVACY.es.md) | Qué sale de la máquina y qué no: 100% local, sin telemetría saliente. |
| [`docs/modules.es.md`](docs/modules.es.md) | Detalle técnico por módulo (M0–M9). |
| [`docs/launcher-params.es.md`](docs/launcher-params.es.md) | Referencia de parámetros de lanzamiento de `llama-server` (los que maneja el Launcher), campo por campo. |
| [`docs/LAUNCH-FLAGS.md`](docs/LAUNCH-FLAGS.md) · [`docs/LAUNCH-FLAGS.es.md`](docs/LAUNCH-FLAGS.es.md) | Guía bilingüe (EN/ES) de cada flag: qué hace, impacto, default y cuándo cambiarlo. El Launcher muestra la ayuda oficial del binario bajo cada control. |
| [`docs/models-verified.md`](docs/models-verified.md) · [`docs/models-verified.es.md`](docs/models-verified.es.md) | Registro bilingüe de modelos probados y optimizados con la Suite: cuantizaciones verificadas, configuraciones probadas con comportamiento medido, y el proceso para agregar nuevos. |
| [`docs/speech-to-text.es.md`](docs/speech-to-text.es.md) | Micrófono del chat: Web Speech API vs Whisper local, modelos, seguridad y empaquetado. |
| [`docs/metrics-export.es.md`](docs/metrics-export.es.md) | Exportar métricas a InfluxDB (o Prometheus pull) para monitoreo externo: campos de Config, modelo de datos, referencia de series y dashboard de ejemplo para Grafana. |
| [`docs/TROUBLESHOOTING.es.md`](docs/TROUBLESHOOTING.es.md) | Problemas frecuentes y cómo resolverlos. |
| [`docs/searxng/README.es.md`](docs/searxng/README.es.md) | Proveedores de búsqueda web (DuckDuckGo, SearXNG, Brave, Tavily) y `tools.*`. |
| [`CONTRIBUTING.es.md`](CONTRIBUTING.es.md) | Cómo contribuir: ramas, commits, tests y conventions. |

## Seguridad

- **100% local por diseño**: conversaciones, inventario y benchmarks no
  salen de la máquina; la única salida a red es la búsqueda/fetch de las
  herramientas del modelo.
- **Runtime embebido** — la descarga opcional del runtime llama.cpp es la única
  excepción a "todo es local": es **explícita** (la iniciás vos), **verificada
  por sha256** contra una lista de versiones probadas, y la app no descarga
  nada por su cuenta. Ver [PRIVACY](docs/PRIVACY.es.md).
- CORS restringido a lo que liste `GLYVEX_CORS_ORIGINS` en el entorno activo
  (default `http://localhost:5173`). Con `allow_credentials=True`, un `*` no
  funciona: los navegadores rechazan esa combinación, así que hay que listar
  los orígenes uno por uno.
- `fetch_url` bloquea hosts privados por defecto.
- `data/config.json` **no se commitea** (está en `.gitignore`); la plantilla
  está en `data/config.example.json`. Las API keys (`brave_api_key`,
  `tavily_api_key`) se leen primero de las variables de entorno
  `BRAVE_API_KEY`/`TAVILY_API_KEY`; si las escribís en `config.json` quedan
  solo en tu máquina.
- El servidor escucha en `127.0.0.1` por defecto (app local, sin
  autenticación). Para exponerlo a la red hay que pasarlo a propósito:
   `GLYVEX_HOST=0.0.0.0 ./start.sh` — y en ese caso, **no lo hagas sin
   autenticación**.
- `log_file` del launcher validado contra path traversal (400 si queda
  fuera de `BASE_DIR`).

## Roadmap

- [x] **M0** — Skeleton del proyecto
- [x] **M1** — Gestión de modelos (scanner e inventario)
- [x] **M2** — Lanzador de modelos
- [x] **M3** — Interfaz de chat
- [x] **M4** — Benchmark suite
- [x] **M5** — Monitor de recursos de hardware
- [x] **M6** — Integración final y pulido
- [x] **M7** — Base de datos SQLite (conversaciones, benchmarks, templates, sets)
- [x] **M8** — Vitales del LLM server (Prometheus `/metrics`, histórico en `metrics.db`)
- [x] **M9** — Theme Studio (editor de temas, recetas compartibles, galería «Mis temas»)
- [ ] Aceleración GPU para AMD/Intel en el runtime embebido (Vulkan/ROCm, fase B — por hoy corre en CPU)
- [x] **Linux x86_64 (beta, desde v0.8.1-beta)**: AppImage firmado, CI y auto-actualización — macOS llega en el futuro

## Tests

Suite de tests automatizados (pytest + pytest-asyncio + httpx,
sin unittest, sin requests, sin GPU/modelos/red real — todo mockeado: mock
LLM server uvicorn en `:18080`, binarios fake, SQLite en memoria):

```bash
# Instalar dependencias de test (floors probados, una sola fuente de verdad)
pip install -r requirements-dev.txt

# Correr todos los tests (desde la raíz del repositorio)
pytest tests/ -v

# Un módulo específico
pytest tests/test_models.py -v

# Con coverage
pytest tests/ --cov=backend --cov-report=term-missing --cov-report=html
```

## Versionado

La suite usa [SemVer](https://semver.org/lang/es/). La versión vive en
`backend/main.py` (`APP_VERSION`, expuesta en `/api/health` y `/api/info`) y
se mantiene en sync con tags anotadas de git `vX.Y.Z`:

- **MAJOR** — breaking changes en esquemas de datos (`config.json`, `glyvex.db`, `metrics.db`) o API interna.
- **MINOR** — módulos/features nuevos (M8, herramientas, backends).
- **PATCH** — fixes y pulido.

Para armar un release:

```bash
# 1. Subir la versión en backend/main.py (APP_VERSION) y en
#    src-tauri/tauri.conf.json (version), y commitear
# 2. Suite completa en verde
pytest tests/ -q
# 3. Compilar el instalador NSIS para Windows (también genera el .sig
#    del auto-update; TAURI_SIGNING_PRIVATE_KEY viene de .tauri/glyvex.key)
# 4. Tag anotada + push
git tag -a vX.Y.Z -m "<resumen del release>"
git push origin main vX.Y.Z
# 5. Sincronizar la distribución open source y publicar el release de
#    GitHub (instalador + .sig + latest.json, tabla SHA-256 en las notas)
distribution/sync-oss.ps1
```

El checklist completo paso a paso, con los gotchas, está en
[docs/RELEASE-CHECKLIST.es.md](docs/RELEASE-CHECKLIST.es.md).

Las notas de la release son bilingües: inglés primero y luego una sección
`## Español`, con el link `> **Language:** [Español](#español)` al inicio
(mismo patrón que este README). Los nombres de asset en las notas usan
puntos, no espacios (el nombre real de GitHub,
ej. `Glyvex.AI.Suite_0.7.4-beta_x64-setup.exe`).

## Licencia

Apache License 2.0 — ver [LICENSE](LICENSE).

Copyright (c) 2026 Glyvex Group

La suite se distribuye bajo **Apache 2.0** para la comunidad. Las ediciones
**Enterprise** (Glyvex Suite) se licencian por separado bajo un acuerdo
comercial de Glyvex Group.
