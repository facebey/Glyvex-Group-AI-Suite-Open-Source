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
la Suite corriendo y para scripting. Requiere la Suite ya en marcha.

**Desde la app instalada hay un binario listo; sin Python ni repo:**

- Windows: `resources\glyvex-cli\glyvex-cli.exe` dentro de la carpeta de
  instalación (instalación por defecto por usuario: `%LOCALAPPDATA%\Programs\Glyvex AI Suite`).
- Linux/AppImage: extraerlo una vez —
  `Glyvex.AI.Suite_<ver>_amd64.AppImage --appimage-extract` — y usar los
  binarios bajo `squashfs-root/usr/lib/Glyvex AI Suite/resources/`:
  `glyvex-cli/glyvex-cli` (este cliente) y `glyvex-backend/glyvex-backend`
  (el servidor en sí, para una máquina sin GUI). Unidad mínima de server
  headless:

  ```ini
  # /etc/systemd/system/glyvex-suite.service  (después de: mv squashfs-root /opt/glyvex-suite)
  [Unit]
  Description=Glyvex AI Suite (backend headless)
  After=network.target

  [Service]
  Environment=GLYVEX_DATA_DIR=/opt/glyvex/data
  ExecStart="/opt/glyvex-suite/usr/lib/Glyvex AI Suite/resources/glyvex-backend/glyvex-backend"

  [Install]
  WantedBy=multi-user.target
  ```

**Desde un checkout del repo**, corre desde la raíz del repo con el mismo
Python del backend:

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
diseño; el panel con vitales en vivo es la Etapa 2 (sección 5).

## 5. TUI en vivo (opcional)

Un tablero de terminal (Textual) con vitales en vivo: procesos con estado,
inventario de modelos, detalle por proceso con sparklines y tail del log, y
panel de bench. Mismas reglas que la CLI: es un cliente más de la API local,
cero endpoints nuevos, misma resolución de `base_url` y mismos códigos de
salida. Requiere la Suite ya en marcha.

```bash
pip install -r requirements-tui.lock.txt  # dependencia opcional (textual); NO forma parte del bundle empaquetado
python -m backend.tui                     # desde la raíz del repo; --base-url para otra instancia
```

Teclas: `q` salir · `r` refrescar · `l` lanzar (selector de modelo + n_ctx
opcional) · `s` stop al proceso seleccionado · `A` stop a todos · `Enter`
detalle (vitals + log) · `b` panel de bench (endpoints y sets existentes).
Se actualiza por GET cada pocos segundos — sin WebSockets ni estado local. Si
el backend no tiene el store de métricas activo, los vitales lo dicen tal
cual: nunca se finge un cero. Los reportes HTML de bench siguen pidiéndose
por CLI/API.

## 6. Estudio de temas (opcional)

Config → «Crear un tema propio» abre un creador de temas dentro de la app:
elegí un modo (oscuro/claro), un color base y un slider de tinte, y toda la
app se repinta en vivo mientras ajustás. Colores avanzados, agrupados en
Superficies / Estado / Gráficas: elegí colores propios de fondo, tarjetas,
zonas elevadas, bordes y texto, el semáforo (`ok`/`warn`/`crit` — las barras
de carga lo espejan) y las cinco series de gráficas por encima de la paleta
generada — los tokens dependientes siguen tus elecciones y el panel
WCAG sigue midiendo todo (los pares esenciales de texto bloquean el guardado;
estado y gráficas solo avisan). Texturas: usá como presets las texturas built-in de
Carbon/Metálico o subí una imagen propia PNG/JPG/WebP (≤2 MB), elegí dónde se
aplica (fondo de la app y/o tarjetas) y su tamaño (mosaico / cubrir). Guardar
escribe `data/themes/<name>/theme.css` más el archivo de textura en el formato
de temas externos: entra al selector de temas de Config y funciona exactamente
como un tema externo escrito a mano (POST /api/themes es el único endpoint
nuevo; 100% local — los URLs remotas en el CSS se rechazan, las texturas viven
dentro de la carpeta del tema). Salir sin guardar descarta el preview. Cada
tema guardado deja además una receta `theme.json` junto a su CSS, que es lo que
lo hace reabrible: la página /themes muestra una galería «Mis temas» donde
podés aplicar un tema guardado, abrirlo de vuelta en el estudio para seguir
ajustándolo, o exportar un archivo `<name>.glyvextheme.json` para compartirlo;
Importar trae ese archivo de vuelta al estudio como preview. Todo local:
exportar/importar es un archivo en tu disco, y los temas escritos a mano (solo
CSS) aparecen en la galería aplicables pero sin abrir/exportar. Cada tarjeta
tiene además un botón Borrar (con confirmación inline): elimina la carpeta del
tema para siempre — CSS, receta y texturas; si era el tema en uso la app cae a
dark. Renombrar es Abrir + guardar con nombre nuevo + borrar el viejo.

## Siguiente

- [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) — cómo se conectan backend y
  frontend, flujos de datos y dónde vive el estado.
- [`docs/modules.md`](modules.md) — detalle técnico por módulo (M0–M8).
- [`docs/launcher-params.md`](launcher-params.md) — parámetros de lanzamiento
  de `llama-server` que maneja el Launcher.
- [`docs/TROUBLESHOOTING.md`](TROUBLESHOOTING.md) — si algo no arranca.
