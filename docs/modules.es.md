# Módulos — detalle técnico

> **Idioma:** [English](modules.md)

Detalle por módulo. El README trae la tabla resumen; acá está el cómo.

## M0 — Skeleton

Base del proyecto: FastAPI + React + config persistida en `data/config.json`
con dot-notation.

## M1 — Inventario

Escanea los `model_dirs` configurados (GGUF/GGML/safetensors), extrae
familia/parámetros/cuantización del nombre de archivo y lee **metadata GGUF**
(arch, vocab, context, chat template, BOS/EOS), cachea en `data/models.json`.

- **Detecta módulos embebidos** en el propio `.gguf` (cabeza MTP/NextN
  `*.nextn.*` y encoder de visión) leyendo el header una sola vez.
- Scan incremental por `path+mtime`, progreso vía SSE.
- **Agrupación por carpeta** con variantes (base + MTP + mmproj), tags por
  modelo.
- Si cambia el esquema de campos derivados del header
  (`MODELS_CACHE_SCHEMA_VERSION`), el cache se invalida una sola vez y el
  próximo scan recalcula todo.

## M2 — Launcher

Lanza `llama-server`/Ollama/LM Studio con `asyncio.subprocess`, templates de
hardware predefinidos, logs en vivo por WebSocket (colapsa las líneas "slots
idle" repetidas para no enterrar la terminal), health check async, stop/
restart limpios (SIGTERM→SIGKILL).

- **Speculative decoding MTP/NextN:** origen del draft embebido en el modelo,
  sidecar detectado o path manual (UI de origen), flags `--spec-type
  draft-mtp` / `--spec-draft-model` / `--spec-draft-n-max` y cache types
  propios del draft (`--spec-draft-type-k/-v`).
- Arranca `llama-server` con `--metrics` (endpoint Prometheus `/metrics`)
  para alimentar los vitales del proceso (M8).
- **Probe de capacidades del binario:** se lee `--help` una vez por build y
  se descartan los flags que esa build no conoce (con warning), para que la
  app funcione contra builds distintas sin romperse. Ver
  [launcher-params.md](launcher-params.md) para la referencia completa de
  parámetros.
- **Backend externo (G3):** además de lanzar procesos, el Launcher
  **adopta** servidores OpenAI-compatible ya levantados (un nodo Strata en la
  LAN, Ollama, LM Studio, vLLM) por URL + API key con selector de modelo; la
  Suite nunca los lanza ni los mata. El selector de motor muestra qué backend
  es realmente cada endpoint y la justificación de la jerarquía (el runtime
  embebido va primero).
- **Guard de red local (`netguard.py`):** con el toggle de Config en ON (el
  default) la Suite solo conecta hosts de tu propia red local, y un endpoint
  con hostname público se marca como "fuera de tu red" en la UI. Config lleva
  el switch maestro más switches por módulo para Chat, Benchmark y Launcher;
  con un módulo en OFF, sus campos de motor/endpoint externos se ocultan.

## M3 — Chat

Interfaz de chat OpenAI-compatible con streaming (SSE), separación de bloques
`thinking` (razonamiento) del contenido de respuesta, métricas en vivo de t/s,
TTFT y tokens generados (MetricsBar, calculadas en `stream_metrics.py` desde
los `timings` de llama-server: cuenta el razonamiento y las rondas de tools
sin inflar ni cortar las tasas), cancelación de generación (Esc), export a
JSON/Markdown.

- **Conversaciones en SQLite** con árbol de mensajes (regeneraciones =
  ramas), búsqueda e historial.
- **Adjuntos:** archivos e imágenes (PDF, DOCX, PPTX, XLSX) con límites
  configurables y estimación de tokens.
- **Tool calling nativo:** loop de `tool_calls` del modelo con rondas
  configurables (`tools.max_rounds`) y visualización de actividad
  (ToolActivity).
- **Voz a texto:** micrófono en el composer (Web Speech API en el browser,
  fallback a **faster-whisper** en el backend, idioma configurable, default
  es-AR). Ver [speech-to-text.md](speech-to-text.md).
- **Endpoints:** el Chat habla con cualquier endpoint registrado — uno
  lanzado por el Launcher o un servidor externo adoptado (con su `api_key`
  propagada). Todos pasan por el guard de red (ver M2).

## M4 — Benchmark

Suite de 58 prompts en 6 categorías (programación, matemática, ciencias,
lógica, español, infraestructura de redes) — extensible con **sets propios**
(CRUD) — corridos como `asyncio.Task` cancelable, con progreso por WebSocket,
scoring por prompt (keywords automáticas, **judge LLM** opcional, score
manual), reporte HTML autónomo, historial de runs en SQLite, **modo
comparación A/B** (un run A terminado puede generar un run B con el mismo
set y mismos parámetros de sampling — deliberadamente secuencial — y
`/reports` muestra un PairView lado a lado con alineación por prompt y un
panel de judge independiente por lado), comparación de runs y vista
`/reports` con gráficos Recharts. El endpoint bencheado (y el del
judge LLM opcional) pasa por el guard de red (ver M2): un endpoint fuera de tu
red se rechaza honestamente (422) en vez de bencharlo como si midiera tu
hardware.

## M5 — Monitor

GPU (pynvml)/CPU/RAM (psutil) en tiempo real vía WebSocket con buffer
circular de 300 muestras, degrada a `null` sin crashear si no hay GPU NVIDIA
o falta psutil.

- **Histórico persistente** (`metrics_store.py`): poller en segundo plano
  desde que arranca la app que guarda series en `data/metrics.db` (SQLite)
  en ventanas de 5 s, con rollup a 1 min y 1 h y retención configurable
  (`monitor.retention_raw_h/1m_d/1h_d`, default 48 h / 30 d / 365 d);
  `GET /api/metrics/series` y `/api/metrics/query` eligen la resolución
  según el rango pedido.

## M6 — Integración final

Widget de estado en la navbar (modelo activo + mini GPU), sistema de toasts
(Context + `useReducer`), shortcuts de teclado en Chat, estado persistido en
`localStorage`, onboarding para instalaciones nuevas, `/api/info` +
`/api/state`.

## M7 — Base de datos

SQLAlchemy async + aiosqlite (WAL) en `data/glyvex.db`: conversaciones/
mensajes (árbol), benchmark runs/results/summaries, templates de hardware,
sets de prompts. Dual con JSON (`config.json`, `models.json`) para
portabilidad de reportes.

## M8 — Vitales del LLM server

Poller que lee el endpoint Prometheus `/metrics` de cada `llama-server` en
ejecución (`llm_metrics.py`): generación t/s, prompt processing, contexto
ocupado, % de tokens de prompt reutilizados del caché
(`prompt_tokens_cached_total`), % de aceptación de la decodificación
especulativa MTP/draft (`spec_decode_num_*`), pico de secuencia y cola de
requests, con detección de reinicio (no genera picos falsos). Intervalo
adaptativo: 1 s con clientes WS conectados, 5 s en segundo plano (se despierta
enseguida al abrir el panel). REST `/api/llm-metrics` (procesos vivos +
históricos, history por proceso, WS stream).

Se muestra como **tira de vitales** en el Launcher (por proceso) y como
**sección LLM Server** en el Monitor (tiles en vivo + gráficos históricos
desde `metrics.db`, separados por proceso). Requiere que el launcher arranque
`llama-server` con `--metrics` (Ollama/LM Studio no lo exponen).

## M9 — Theme Studio

Editor de temas embebido en la app: `frontend/src/pages/ThemeStudio.jsx`
(asistente + galería «Mis temas») con todas las reglas viviendo en el módulo
puro `frontend/src/lib/themeStudio.js` (paleta desde modo + acento + tinte,
contrastes WCAG, `buildRecipe`/`validateRecipe`/`buildStudioExport`/`parseStudioExport`),
y `backend/themes.py` que implementa el formato de tema externo (TH-2).

- `POST /api/themes` valida el CSS (`color-scheme` obligatorio, URLs remotas
  rechazadas, tope de tamaño), los assets (PNG/JPG/WebP, ≤2 MB × ≤4) y la
  receta sidecar `theme.json` (`studioVersion`, modo, hex estricto `#rrggbb`,
  tinte entero 0–100, overrides limitados a los 14 tokens editables, texturas
  coherentes con los assets enviados o con las presets incorporadas, tope de
  64 KB) — todo en la puerta con 422. Re-guardar sin receta preserva la
  existente.
- `GET /api/themes` lista las carpetas con `swatch`, `mtime` y `hasRecipe`;
  `GET /api/themes/{name}/{file}` sirve el CSS, las texturas y la receta.
- `DELETE /api/themes/{name}` elimina la carpeta de tema completa (422 para
  built-in o nombres malformados, 404 si no existe). Renombrar = Abrir +
  guardar con un nombre nuevo + borrar el viejo.
- Export/import: `<name>.glyvextheme.json` (`format: "glyvex-theme"`,
  `formatVersion: 1`, receta + texturas propias embebidas en base64; las
  texturas incorporadas se referencian por nombre). Importar lee ese archivo
  de vuelta al asistente como preview. Todo local: un archivo en tu disco,
  nunca una llamada de red.
- Runtime de aplicación (App.jsx + `lib/theme.js`): clase en `html` para los
  built-in, `<link>` para los externos (con `?v=mtime`), cache de sesión
  `rememberedThemes`/`forgetTheme` y fallback a dark si la carpeta desaparece.
  Entrada desde la barra de navegación («Temas») y desde Config.

Diseño y etapas (1 y 2a–2d): `Files/Docs/design/th3-theme-studio.md` en el
workspace del proyecto.

### Branding white-label (BR-1 — Etapas 1 y 2)

Identidad del licenciado sobre el mismo binario: `<DATA_DIR>/brand/brand.json`
(`format: "glyvex-brand"`, `version: 1`) con `name` (1–48 caracteres
imprimibles, obligatorio), `theme` (nombre de un tema built-in o externo
existente — los colores se crean con el Studio, `brand.json` solo referencia
la paleta, nunca la re-deriva), `logo` (PNG/JPG/WebP opcional en la misma
carpeta `brand/`, magic bytes + ≤2 MB, el mismo contrato que las texturas de
temas) y `tagline` (opcional, una línea). Una marca activa por instancia.

- `GET /api/brand` responde `{present:false}` (200) si el archivo falta o es
  inválido — la ausencia de marca es un estado normal, la app nunca se rompe;
  un logo declarado pero roto es un warning y la marca sigue presente sin logo.
  `GET /api/brand/logo` sirve el logo solo si la marca es válida y el logo
  pasó la validación (404 en lo demás).
- `backend/brand.py` nunca lee launcher/runtime/chat y el lado de modelos
  nunca lee `brand.json`: el white-label es una capa puramente cosmética
  (guardrail duro).
- UI (`lib/brand.js`): una cache localStorage por origen (`glyvex-brand`, logo
  como data URL ≤1 MB) para que la app y el splash de arranque pinten con la
  marca de la corrida anterior y el GET a `/api/brand` la refresque o la
  limpie (borrar `brand.json` se nota en la corrida siguiente). Se aplica en
  el splash de arranque (`main.jsx`), el título de ventana (`document.title`
  + `setTitle` de Tauri, permiso `core:window:allow-set-title` en ambos
  capabilities), el modal About y los strings i18n de onboarding/about vía
  `{{brand}}` (default `GlyvexAI Suite` — las claves no cambian). El tema
  guardado por el usuario siempre manda sobre `brand.theme`; el About
  conserva sus links de Glyvex con un pie discreto «Hecho con GLYVEX AI
  Suite» — el soporte es parte de la licencia.
- Etapa 2, endpoints de escritura: `POST /api/brand` recibe un body JSON
  `{name, theme, tagline?, logo?: {name, data(base64)}}` — los campos de
  identidad pasan por la misma puerta `parse_brand` que el archivo escrito a
  mano, y el logo sigue el contrato de las texturas de temas (nombre seguro,
  magic bytes coherentes con la extensión, ≤2 MB); lo inválido es 422 y no se
  escribe nada. El logo tiene tres estados: presente = reemplaza (borra el
  archivo viejo), `null` explícito = lo quita, campo ausente = lo conserva
  (editar nombre/tagline nunca exige resubir la imagen). `DELETE /api/brand`
  borra `brand.json` y los archivos de su logo, idempotente, respondiendo como
  un GET sin marca. La respuesta del POST espeja la vista del GET para que la
  UI refresque con el mismo shape.
- Etapa 2, UI (`components/BrandSettings.jsx`, Config → Marca): guarda de
  inmediato (botones propios — la marca no forma parte de `config.json`); el
  selector de tema lista los built-ins más la galería externa de
  `GET /api/themes`; subida de logo con preview (PNG/JPG/WebP ≤2 MB, validado
  en el cliente antes del POST); quitar la marca; export/import
  `<name>.glyvexbrand.json` (`format: "glyvex-brand-export"` v1 — la marca
  completa con el logo embebido en base64, espejo de `.glyvextheme.json`; un
  `brand.json` plano escrito a mano también importa, y su logo — solo un nombre
  de archivo — no viaja). Guardar o quitar la marca emite
  `BRAND_CHANGED_EVENT` y la app abierta recarga la marca (título, About) sin
  reiniciar; el splash la toma en el próximo arranque desde su propia cache por
  origen.
- Nivel B (productName/icono/instalador por cliente en el build) está
  planificado, no construido.

Diseño: `Files/Docs/design/br1-white-label.md` en el workspace del proyecto.