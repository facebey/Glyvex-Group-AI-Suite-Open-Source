# Changelog

> **Idioma:** [English](CHANGELOG.md)

Formato: [Keep a Changelog](https://keepachangelog.com/es/1.1.0/).
Versionado: semántico `X.Y.Z` (ver README, sección "Versionado").

## [Unreleased]

### Agregado
- **CLI headless empaquetada (`glyvex-cli`, G8)**: todos los instaladores
  incluyen ahora el cliente de terminal como binario en `resources/glyvex-cli/`,
  junto al sidecar, para que una máquina sin GUI o una sesión SSH pueda usar la
  Suite sin instalar Python ni un checkout del repo. Nuevos entry
  `backend/glyvex_cli.py` + `backend/glyvex-cli.spec` (PyInstaller onedir,
  `console=True`; excluye la cadena backend/TTS — un binario chico
  independiente). Ambos pipelines de build lo compilan, lo envían por los
  resources de Tauri y lo smokean corriendo `glyvex-cli doctor` contra el
  sidecar recién construido; el probe del ZIP green exige el resource. Mismos
  comandos y mismos códigos de salida que `python -m backend.cli`. Docs:
  README §6 y QUICKSTART §4 (ruta instalada + receta headless para Linux:
  AppImage extraído, `glyvex-backend` como servicio systemd, `glyvex-cli` como
  cliente). Diseño en `Files/Docs/design/g8-cli-headless.md` §6. La TUI en
  vivo sigue siendo un extra opcional desde checkout.
- **Branding white-label (BR-1 Etapa 2) — sección Marca en Config**: la marca
  se gestiona desde la app sin tocar archivos. Nuevos `POST /api/brand` /
  `DELETE /api/brand`: body JSON `{name, theme, tagline?, logo?:
  {name, data(base64)}}` validado por la misma puerta que el archivo escrito a
  mano (identidad) y el contrato de texturas (logo); lo inválido es 422 y no
  se escribe nada. El logo tiene tres estados: presente = reemplaza, `null`
  explícito = lo quita (borra el archivo), campo ausente = se conserva.
  `DELETE` es idempotente y limpia la carpeta `brand/`. La sección **Config →
  Marca** guarda de inmediato (la marca no forma parte de `config.json`):
  nombre, tagline, selector de tema con los built-ins más la galería del
  Studio, subida de logo con preview (PNG/JPG/WebP ≤2 MB), quitar la marca y
  export/import `.glyvexbrand.json` (`format: "glyvex-brand-export"` v1, espejo
  de `.glyvextheme.json`: la marca completa con el logo embebido en base64; un
  `brand.json` plano también importa, su logo no viaja). Guardar o quitar emite
  `BRAND_CHANGED_EVENT` y la app abierta actualiza título y About sin reiniciar;
  el splash toma la marca en el próximo arranque. Sin dependencias nuevas; la
  marca sigue sin tocar launcher/runtime. Diseño en
  `Files/Docs/design/br1-white-label.md`.
- **Branding white-label (BR-1 Etapa 1)**: un licenciado puede rotular el
  mismo binario con `<data-dir>/brand/brand.json` (`format: "glyvex-brand"`
  v1): `name` obligatorio (≤48 caracteres), `theme` que referencia un tema
  built-in o del Studio existente — los colores nunca se re-derivan de la
  marca —, `logo` opcional (PNG/JPG/WebP junto al JSON, magic bytes + ≤2 MB,
  el mismo contrato que las texturas de temas) y `tagline` opcional de una
  línea. Nuevos `GET /api/brand` / `GET /api/brand/logo` (marca ausente o
  inválida es un estado normal `{present:false}` con 200, nunca una app
  rota; un logo roto es un warning y la marca sigue presente sin él). Se
  aplica en el splash de arranque, el título de ventana (`document.title` +
  `setTitle` de Tauri con permiso explícito `core:window:allow-set-title` en
  los capabilities), el diálogo About (conserva sus links de Glyvex con un
  pie discreto «Hecho con GLYVEX AI Suite» — el soporte es parte de la
  licencia) y los strings de onboarding/about vía interpolación i18n
  `{{brand}}` (default `GlyvexAI Suite`, claves sin cambios). Una cache
  localStorage por origen en `lib/brand.js` (logo como data URL ≤1 MB) pinta
  la marca de la corrida anterior sin esperar el fetch; borrar `brand.json`
  la limpia en la corrida siguiente. El tema guardado por el usuario siempre
  manda sobre `brand.theme`. Sin dependencias nuevas ni cambios de CI; el
  código de marca nunca toca launcher/runtime. Diseño en
  `Files/Docs/design/br1-white-label.md`.
- **TUI en vivo (G8 Etapa 2)**: `python -m backend.tui` abre un panel de
  terminal (Textual) con dashboard de procesos y modelos, vitales por proceso
  con sparklines y tail del log, y panel de benchmarks. Es un cliente HTTP más
  de la API existente — cero endpoints nuevos, misma resolución de base_url y
  mismos códigos de salida (0/2/3) que la CLI. Dependencia opcional pineada en
  `requirements-tui.txt` / `requirements-tui.lock.txt` (`textual` 8.2.8, MIT);
  no entra en el bundle NSIS/AppImage a propósito. Diseño en
  `Files/Docs/design/g8-tui-stage2.md`.
- **Estudio de temas (TH-3 Etapa 1)**: creador de temas dentro de la app en
  `/themes` (entrada desde Config, sin ítem en la barra superior). Tres
  controles — modo oscuro/claro, color base y slider de tinte — con preview en
  vivo aplicado sobre la app real y un panel de contraste WCAG: pares core de
  texto bajo 4.5:1 bloquean el guardado, los secundarios solo avisan. Guardar
  escribe `data/themes/<name>/theme.css` en el formato de temas externos (el
  runtime TH-2 queda intacto); endpoint nuevo `POST /api/themes` que valida el
  contrato en la puerta: reglas de nombre, nombres incorporados rechazados
  (422), declaración `color-scheme` obligatoria (422), `url(http…)`/`@import
  http` remotos rechazados (422, regla 100% local), techo de 128 KB (413),
  carpeta existente exige `overwrite` (409) y solo se reemplaza `theme.css`,
  las texturas se preservan. Diseño en `Files/Docs/design/th3-theme-studio.md`.
- **Estudio de temas (TH-3 Etapa 2a) — colores editables y texturas**: el
  estudio ahora tiene una sección «Colores avanzados»: selectores de color para
  `bg`, `card`, `card-hi`, `border`, `text` y `muted` por encima de la paleta
  generada (los tokens derivados —`bg-2`, `border-hi`, `muted-2`, los velos
  tintados— siguen los colores elegidos; el acento sigue siendo el color base
  del asistente). Los pares de contraste dependientes siguen midiéndose: un
  color propio que rompe un par esencial bloquea Guardar. La sección «Texturas»
  ofrece como presets las texturas built-in de Carbon/Metálico más la subida de
  una imagen propia PNG/JPG/WebP (≤2 MB), con destino (fondo de la app /
  tarjetas / ambos) y tamaño (mosaico / cubrir). `POST /api/themes` acepta una
  lista opcional `assets`: nombre de archivo, payload base64, magic bytes y
  tamaño se validan en la puerta (422); los archivos se escriben junto al
  `theme.css` dentro de la carpeta del tema y el CSS los referencia de forma
  relativa (`url("./archivo")` — los sirve la ruta de archivos TH-2 que ya
  existía, 100% local). La vista previa usa la imagen en memoria; el CSS
  guardado referencia el archivo.
- **Estudio de temas (TH-3 Etapa 2b) — colores de estado y gráficas**: la
  sección «Colores avanzados» ahora se agrupa en Superficies / Estado /
  Gráficas y suma selectores para `ok`, `warn`, `crit` y las cinco series de
  gráficas `chart-1`…`chart-5`. Las barras de carga (`load-ok/warn/crit`)
  espejan los colores de estado elegidos, manteniendo un semáforo coherente en
  toda la app; los neutrales estructurales (`chart-axis/tick/grid/tip`,
  `load-none`) quedan fijos. Su comprobación de contraste es solo informativa:
  el panel muestra una fila de estado/gráfica cuando baja de su objetivo o
  cuando tocaste ese color, y Guardar sigue bloqueado únicamente por los pares
  esenciales de texto. Cambiar de modo oscuro/claro limpia todos los colores
  propios, incluidos estos. Sin cambios en el backend.
- **Estudio de temas (TH-3 Etapa 2c) — recetas compartibles y galería «Mis
  temas»**: todo tema guardado desde el estudio escribe ahora también un
  sidecar `theme.json` en la carpeta del tema — la receta del asistente (modo,
  color base, tinte, colores propios, textura), validada en la puerta por
  `POST /api/themes` (claves desconocidas, colores que no son hex, tinte fuera
  de rango, una textura que referencia un asset no enviado → 422; tope de
  64 KB). La página `/themes` gana una galería «Mis temas» con los temas de
  esta máquina: Aplicar los activa al instante, Abrir carga su receta de vuelta
  en el asistente para seguir ajustando, Exportar baja un archivo
  `<name>.glyvextheme.json` compartible (la receta + las texturas subidas
  embebidas en base64; las presets se referencian por nombre); Importar lee
  ese archivo de vuelta al asistente como preview. `GET /api/themes` ahora
  informa `hasRecipe` por tema — los temas hechos a mano (solo CSS) se listan y
  se pueden aplicar, pero no abrir ni exportar. Volver a guardar sin receta
  deja la `theme.json` existente intacta. 100% local: importar y exportar es un
  archivo en tu disco, nunca una llamada de red.
- **Estudio de temas (TH-3 Etapa 2d) — borrar temas de la galería**: cada
  tarjeta de «Mis temas» gana un botón Borrar con confirmación inline de dos
  clics (sin modal). `DELETE /api/themes/{name}` elimina la carpeta del tema
  completa — CSS, receta y texturas juntas, nunca media carpeta huérfana
  (nombres inválidos o built-in → 422, tema inexistente → 404). Borrar el
  tema en uso cae a dark al instante; galería, Config y enlaces de tema se
  refrescan por el evento de listado que ya existía. Renombrar no necesita una
  API nueva: Abrir el tema, guardarlo con un nombre nuevo y borrar el viejo.
- **El Estudio de temas pasa a módulo completo (M9)**: «Temas» se suma a la
  barra de navegación (entre Reports y Config), junto a la entrada existente
  desde Config, y el módulo queda documentado como el resto de la suite —
  tabla de módulos en ambos README, sección técnica M9 en `docs/modules.md` /
  `docs/modules.es.md` y roadmap. La funcionalidad no cambia: la promoción es
  nav + docs.

- **Benchmark emparejado A/B (G5 v1)**: un benchmark terminado se vuelve
  base de comparación: su tarjeta ofrece **«Comparar contra esta corrida
  (A/B)»** y lanza una corrida B ligada a ella mediante
  `BenchmarkConfig.compares_with` (validado en la puerta: el run A debe
  existir, estar completado, compartir el set de prompts y ser un
  endpoint+modelo distinto — si no, 422). B corre siempre con el set y los
  parámetros de sampling exactos de A (copiados del config con el que A
  terminó, no del formulario) y el par es **deliberadamente secuencial** —
  dos modelos compartiendo la GPU contaminarían las métricas. `/reports`
  gana un badge A/B y una **PairView**: métricas agregadas lado a lado (la
  misma tabla de CompareView), alineación por prompt honesta en el cliente
  (contadores alineados / solo-A / solo-B), resumen t/s·TTFT·judge por lado
  con detalle desplegable, y un **panel de judge LLM independiente por
  lado** — cada run conserva su run_id. El historial expone el par
  (`compares_with`/`compared_runs`); borrar A deja un aviso honesto, no una
  vista rota. Cero endpoints nuevos (el par se compone desde el existente
  `GET /api/benchmark/history/{runId}`) y la `api_key` nunca se persiste.
  Diseño en `Files/Docs/design/g5-comparativa-benchmark.md`.
- **Prefill junto al decode en el chip de vitales (LM-1)**: el chip de
  velocidad del monitor en vivo lleva ahora la **tasa de prefill** como
  segundo valor del mismo chip con prefijos explícitos (`decode:` /
  `prefill:`); el decode sigue siendo el número visible. Los estadísticos
  min/promedio/máximo del run viajan solo en el tooltip. Nuevos campos
  volátiles del snapshot del launcher (`pp_tps_last`, agregados
  `tg_tps_run_*`/`pp_tps_run_*` con reset ante reinicio de proceso) bajo la
  puerta `launcher.tg` que ya existía; los stats de run no se persisten.
  Cero endpoints nuevos, cero dependencias nuevas. Diseño en
  `Files/Docs/design/lm1-prefill-vitals.md`.

### Cambiado
- **Default de `n_draft` en `draft-mtp` por modo (MTP-DN)**: sin valor
  explícito, `--spec-draft-n-max` resuelve **2** en sampling y **3** con el
  razonamiento encendido — los óptimos medidos con el drafter MTP
  actualizado (el selector de razonamiento sumó además una opción `off`
  explícita). Los demás tipos de draft mantienen 5. Un `n_draft` explícito
  siempre gana, y las plantillas de hardware built-in ahora heredan el
  default condicional en vez de un valor fijo vencido. Esta entrada deja
  sin efecto la de 0.19.0 «draft-mtp ahora defaults a 1»;
  `docs/launcher-params.md` / `.es.md` se actualizaron para coincidir con
  el código.
- **Layout de Config (PUB-10)**: en pantallas anchas la columna de
  Ajustes se ensancha y centra, igual que las demás páginas completas.
- **Totales de vida renombrados a «total desde el primer uso»**: las
  etiquetas de agregados de vida del Monitor ahora dicen lo que realmente
  miden — totales desde que la Suite usó esa máquina por primera vez — en
  UI, docs y textos de ayuda en ambos idiomas.
- **Política de Dependabot**: los pisos de versión en `requirements*.txt` /
  `package.json` quedan alineados con los locks pineados; los PR de
  Dependabot en el repo espejo OSS se cierran sin mergear — los bumps
  llegan por la sync de publicación.

### Corregido
- **Sidebar del instalador NSIS**: el bitmap promocional desactualizado se
  reemplaza por branding neutro «100% local» (makensis 3.13 verado).
- **Presets de texturas del Estudio de temas**: las etiquetas de los
  presets built-in ahora se traducen con claves i18n propias.

### Seguridad
- **Muerte del sidecar al cerrar la app (SEC2-22)**: los procesos
  llama-server lanzados en Windows pertenecen a un Job Object con
  `KILL_ON_JOB_CLOSE` — cerrar la Suite garantiza que los servidores
  lanzados mueren con ella (test unitario + E2E en vivo verados).
- **Locks de dependencias pineados (SEC2-25)**: CI y los builds de bundle
  instalan desde `requirements.lock.txt` / `requirements-dev.lock.txt` con
  hashes sha256 (resolución universal con uv, piso Python 3.11);
  `requirements*.txt` sigue siendo la fuente de intención y los locks nunca
  se editan a mano.

## [0.19.0] - 2026-12-06

### Agregado
- **Argumentos experimentales en la UI del Launcher (completa EXP-1)**: la
  sección Avanzado del Launcher tiene ahora un campo de argumentos
  experimentales que alimenta `LaunchConfig.extra_args` (el canal documentado
  en 0.18.0). Los flags que la build fijada no conoce los sigue filtrando la
  sonda de capacidades: nunca un arranque roto.

### Cambiado
- **Runtime: pin llama.cpp b12359 → b13019** (la línea v1.1.x). Motivo
  funcional: la arquitectura `qwen4` (Qwen4-35B-A3B) entró en el core de
  llama.cpp en b12969 y los fixes MTP de b13004/b13005 (#33778 mejora la
  aceptación de borradores en Qwen4-35B-A3B) permiten atender ese modelo con
  `draft-mtp` desde el runtime embebido. En el rango además caen un fix de
  acceso fuera de rango en Vulkan (b13006), mejoras CUDA few-row MMQ F8_E4M3
  para Ampere/Ada (b13007) y una optimización del vision encoder Vulkan en
  AMD RDNA3/4 (b13017). Cero removals o renames entre los flags
  que la Suite emite (los cinco removidos por upstream en el rango —
  `--no-bias`, `--importance-pct`, `--save-state`, `wce`, `parallel_compile`
  — nunca fueron emitidos); los nombres de assets coinciden 1:1 con el
  catálogo anterior, cada asset se re-pinea con su sha256 y la estimación de
  tamaños de descarga queda al día con los archives nuevos.

### Corregido
- **Higiene de requests del backend**: las subidas (STT, adjuntos) aplican su
  límite de tamaño mientras streaman el body en vez de leerlo completo en RAM
  primero (SEC2-08); los productores SSE se cancelan cuando el cliente se
  desconecta en lugar de quedar como tareas zombie (SEC2-09); las cadenas de
  redirects manuales ya no aceptan un downgrade a `http` desde un origen
  `https` (SEC2-11); el engine de la base de datos ahora se dispone en el
  shutdown (SEC2-13).
- **Robustez del frontend**: las urls `source` de las tools se validan por
  esquema antes de renderizarse como enlaces (SEC2-17); el aviso de "nueva
  versión disponible" ya no se re-dispara en cada render (SEC2-18); los paneles
  con polling cancelan sus fetches al desmontarse (SEC2-19); los inputs
  numéricos de Benchmark se ajustan a sus rangos documentados en vez de
  depender de un 422 (SEC2-20).
- **`--extra-args` preserva rutas de Windows**: el CLI las partía con reglas
  POSIX y se comía las barras invertidas de `C:\...` (modelos draft, tablas
  `--ple`). Ahora se divide con `posix=False`.
- **La sonda de flags cubre flags con alias corto**: el parser del `--help`
  perdía 65 flags en b13001 documentados solo bajo su alias corto (ahora
  parsea 343/344), así que flags como `--ple` se reconocen y son utilizables
  por el canal experimental.
- **El largo del draft especulativo ahora tiene default por modo** (medido
  con Qwen4-35B-A3B UD-IQ4_XS, RTX 3090, llama.cpp b13001): `n_draft` ya no
  vale 5 para todos los modos draft. Con la cabeza MTP embebida (una sola
  capa nextn) los borradores largos casi nunca sobreviven la verificación:
  `n_draft=1` mantiene ~96 t/s (accept ~69%), 5 cae a ~70 t/s (accept ~20%)
  y 3 a ~84. `draft-mtp` ahora defaultea 1; los demás modos draft conservan
  5. Los valores explícitos no cambian, el campo de la UI acepta vacío =
  default por modo y su pista explica el porqué.
- **Las descargas de runtime ya no congelan la app**: el hashing (~700 MB),
  la extracción de archivos y el escaneo de directorios en el pipeline de
  descarga de los runtimes gestionados (llama.cpp, whisper.cpp) ahora corren
  en hilos de trabajo, y los endpoints de estado de Kokoro/Piper ya no
  cargan sus librerías en el event loop. Antes el stream de progreso de
  descarga y las métricas se estancaban mientras corrían estos pasos.
- **Las validaciones de endpoints locales ya no traban los requests de
  chat**: la validación de hostnames del guard de red se cachea por 30 s,
  así que endpoints configurados con hostname LAN (NetBIOS/`.local`) dejan
  de bloquear la ruta de request.
- **Los fallos del backend ahora se muestran en vez de fallar en silencio**:
  la exportación HTML del Benchmark valida la respuesta antes de guardar el
  archivo, y el detalle de corrida de Reports y el borrado del modelo Kokoro
  muestran un error cuando el backend no está disponible (antes descargaban
  el cuerpo de error o no decían nada).
- **Traducciones que faltaban en etiquetas de la UI**: campos avanzados y
  tablas de resultados del Benchmark, el widget de cola y los controles de
  vista del Launcher, y la tabla de procesos del Monitor ahora están
  traducidos (EN/ES).
- **Los codificadores de visión de los layouts de repos HF ahora se heredan
  a las carpetas de cuantizaciones**: en repositorios donde el `mmproj` vive
  en la raíz y las cuantizaciones en subcarpetas (el layout de Unsloth en
  `Qwen4-35B-A3B-GGUF` y similares), el grupo de la quant hereda el
  codificador de su padre directo — exactamente un nivel hacia arriba, para
  que no haya fugas entre modelos de una librería compartida — y la raíz del
  repo deja de mostrar una tarjeta fantasma de solo-visión cuando su único
  archivo de modelo era el encoder heredado. Coincide con cómo el runtime
  encuentra el sidecar al cargar.
- **Robustez del CLI headless (`suite doctor`)**: una sonda de hardware
  degradada que reporte la CPU sin un `vendor` usable ya no revienta el
  render de texto — el vendor se lee a la defensiva y la etiqueta cae a
  `CPU ?`.

### Seguridad
- **Los ids de Benchmark ya no pueden salirse de su directorio (path traversal,
  auditoría SEC2-02/03)**: `PromptSet.id` se valida con una regla de nombre
  seguro fullmatch y `run_id` queda protegido en la carga desde disco,
  `DELETE /run/{run_id}` y `GET /history/{run_id}/report`. En Windows un
  backslash (`..\..`) escapaba el directorio de runs; el guard cubre ambos
  separadores.
- **Las API keys de Benchmark nunca se guardan ni se re-serven (auditoría
  SEC2-04)**: la `config.api_key` de un run se persistía en SQLite y volvía en
  las respuestas de run e historial. Ahora vive solo en memoria durante el run
  — no se escribe en la base de datos ni la devuelve ningún endpoint.
- **Content-Security-Policy explícita en todo documento que sirve la app
  (auditoría SEC2-05)**: el `index.html` empaquetado, el dev server y la
  webview de Tauri comparten una sola política — propio origen + puertos de
  loopback + `ws:` al propio origen + `blob:`/`data:` para previews locales —
  y ningún origen remoto. La app es 100% local: no se necesita nada remoto y
  nada remoto está permitido.
- **Las capabilities de Tauri ahora están separadas por origen (auditoría
  SEC2-06/21)**: los diez puertos de loopback ya no heredan el set completo de
  permisos. Cada origen servido recibe solo lo que su UI realmente usa, y el
  permiso del updater queda recortado a las llamadas que el frontend hace.
- **La API key del motor externo ya no vive en localStorage (auditoría
  SEC2-07)**: ahora es estado en memoria, con una limpieza única del valor
  legado `glyvex.launch.ext.key`; los dos inputs de API key (motor externo y
  launch config) son campos password con autocomplete apagado (SEC2-16).
- **Endurecimiento de CI y supply chain (auditoría SEC2-23…SEC2-27)**: los
  workflows declaran permisos de mínimo privilegio para `GITHUB_TOKEN`, la
  acción del toolchain de Rust queda pineada a un SHA, los scripts locales de
  arranque usan `npm ci` (dejan de mutar el lockfile) y `.gitignore` sumó
  patrones de archivos de clave (`.key`, `.pem`, `.p12`, `.pfx`).
- **`/api/chat/estimate` queda cubierto por el guard de red local**: su
  endpoint se valida como el de todas las demás rutas de chat; un endpoint
  no alcanzable bajo la configuración de red local recibe un 422 claro en
  vez de ser contactado.
- **Los args experimentales ya no pueden redefinir flags de la Suite en forma
  `--flag=valor`**: la blocklist de flags reservados de
  `LaunchConfig.extra_args` comparaba solo la forma `--flag` a secas, así que
  `--port=9999` o `--api-key=X` se colaban y — los extras se emiten al final
  (last-wins) — podían pisar el puerto/api-key de la propia Suite. La blocklist
  ahora compara también la parte del flag antes del `=`; ambas formas reciben
  el mismo 422.
- **Los requests state-changing a `/api` llevan ahora un guard de `Origin`
  (CSRF, hallazgo SEC2-01 de la auditoría)**: cualquier web abierta en el
  navegador podía disparar un form POST cross-origin simple a la API local
  (sin preflight, y CORS no se necesita para que la request se ejecute — el
  ataque nunca lee la respuesta) y gatillar resets destructivos como
  `/api/config/reset`, `/api/runtime/reset` o `/api/stt/runtime/reset` sin que
  el usuario lo note. Los POST/PUT/PATCH/DELETE bajo `/api` cuyo header
  `Origin` no sea la lista CORS, un host loopback/Tauri (`localhost`,
  `tauri.localhost`, `127.0.0.1`, `::1`, en cualquier puerto — ahí viven tanto
  el dev server de Vite como la webview de Tauri) o el propio `Host` del
  request reciben ahora un 403. Los orígenes `"null"` (iframes sandbox) también
  se rechazan. Los requests sin `Origin` (curl, herramientas locales como
  glyvex-provisions, la suite de tests) no se ven afectados, y los métodos
  seguros (GET/HEAD/OPTIONS) siguen comportándose exactamente igual.

## [0.18.0] — 2026-12-04

### Agregado
- **Rollback de runtime (RT-13)**: la tarjeta Config → Runtime lista todas las
  builds gestionadas en disco (la oficial + las anteriores conservadas, con
  flavor y tamaño) y permite ejecutar una build ya descargada en lugar de la
  pinneada. `POST /api/runtime/pin` cambia entre builds instaladas sin descargar
  nada (`{"pin": null}` vuelve a la oficial); `/api/runtime/status` ahora
  reporta `official_pin`, `active_pin`, `pin_override`, `rollback` y
  `official_state`, así la UI siempre muestra qué build está corriendo realmente.
- **Motores externos (G3, rodaja 1)**: el Launcher gana un backend `external`
  que **adopta** servidores OpenAI-compatible ya levantados (un nodo Strata en
  la LAN, Ollama, LM Studio, vLLM). La Suite nunca los lanza ni los mata: los
  adopta por URL con API key y selector de modelo. El selector de motor es
  ahora **honesto**: muestra qué backend es realmente cada endpoint, la
  justificación de la jerarquía (el runtime embebido va primero) y cuándo
  conviene un servidor externo. `/api/chat/endpoints` propaga la `api_key` y
  el backend de origen de cada endpoint.
- **Guard de red local (netguard)**: nuevo toggle en Config. Con ON (el
  default), la Suite solo conecta servidores de tu propia red local; un
  endpoint cuyo host es público se marca como "fuera de tu red" y se rechaza
  honestamente en Chat/Benchmark (422 con explicación) en vez de convertirse
  en silencio en una medición de latencia de internet.
- **Toggles de red por módulo (G3, rodajas a + b)**: al switch maestro se le
  suman switches independientes para Chat, Benchmark y Launcher, de modo que
  cada módulo puede adoptar servidores externos por separado (con el maestro
  ON como prerrequisito). Con el toggle de un módulo en OFF, su UI externa se
  oculta: los campos de motor/endpoint aparecen solo donde el checkbox está
  habilitado.
- **Auto-detección de motores (G3, rodaja 2)**: el Launcher detecta de forma
  pasiva un motor conocido ya escuchando en tu máquina (Ollama, LM Studio)
  mediante una comprobación de solo lectura `GET /api/launcher/detected-engines` —
  un único intento corto contra el `/v1/models` de cada motor, sin reintentos,
  sin lanzar ni matar nada. Si uno responde, aparece una card discreta bajo el
  selector de motor: «Detectamos Ollama corriendo en 127.0.0.1:11434 —
  Conectar»; hacer click solo prellena la card de motor External (adoptar
  sigue siendo tu click). Con el permiso de red del Launcher en OFF, es un
  aviso suave que dirige a Config → Red. La detección nunca escribe config ni
  registra endpoints, y sin ningún motor escuchando no muestra UI alguna.
- **CLI headless (G8, Etapa 1)**: `python -m backend.cli` desde la raíz del repo —
  un cliente HTTP puro de la misma API local (cero endpoints nuevos, cero
  dependencias nuevas, ningún binario nuevo en el pipeline de build). Comandos:
  `doctor` (backend + runtime pinneado + hardware), `models list|scan` (con
  filtro `--kind` y `--dir`), `launch <id>` (`--ctx/--spec/--draft/--template/--gpu`,
  `--backend external --host`, `--dry-run` previsualiza el comando exacto vía
  `preview-command`), `status`, `stop [--all]`, `logs [--follow] [--file]
  [--tail]`, `endpoints list` y `bench run|history|show|report -o` (un
  `--prompt "..."` crea un prompt set efímero `cli-*`). Todos aceptan `--json`
  para scripts; exit codes 0/2/3 (OK / petición fallida con el `detail` de la
  API impreso / backend inaccesible); resolución de base-URL
  `--base-url` > `GLYVEX_CLI_BASE_URL` > `GLYVEX_HOST`/`GLYVEX_PORT` > default.
  Chat y edición de config siguen siendo de la GUI por diseño (ver docs/QUICKSTART).
- **Canal experimental de lanzamiento (EXP-1)**: `LaunchConfig.extra_args` permite
  pasar a `llama-server` flags que la Suite aún no modela como campo, sin esperar
  a que la app los adopte. Se emiten **al final del comando** (también en modo
  automático): en llama.cpp un flag repetido gana por última ocurrencia, así un
  arg experimental pisea a su equivalente del builder. Sin lista blanca propia —
  el filtro real es el probe de capacidades: un flag que la build no conoce se
  descarta y se reporta en preview/logs, nunca un arranque roto. Límites: solo
  long-flags `--...` con su valor, máximo 20 tokens, y no se puede redefinir lo
  que la app gestiona (`--model/--port/--host/--api-key/--metrics/--verbosity/
  --log-file/--chat-template*` → 422). En el CLI: `launch --extra-args "..."`.
  La otra mitad del canal (build alternativa) ya existía vía RT-13. Sin endpoints
  nuevos; la UI para este campo llega en un ciclo posterior.

### Cambiado
- **Retención de builds por defecto**: una descarga de runtime ahora conserva la
  build anterior más reciente como base del rollback (`runtime.keep_previous_builds`,
  0–2, default 1) en lugar de borrar todas. `?keep_previous=true` sigue
  conservándolas todas; poner `0` restaura la limpieza anterior.
- **Pisos de dependencias subidos vía Dependabot (#148–#160, sincronizados
  desde la distribución open-source)**: `fastapi>=0.165.0`, `pydantic>=2.14.4`,
  `sqlalchemy[asyncio]>=2.1.9`, `pypdf>=7.1.1`, `python-multipart>=0.0.34`;
  rangos de frontend subidos a `@tauri-apps/cli ^2.12.6`, `@tauri-apps/api
  ^2.12.5`, `lucide-react ^1.77.0`, `react-router-dom ^7.18.6`,
  `recharts ^3.11.0`, `i18next ^27.2.4`, `react-i18next ^18.0.3`,
  `vitest ^5.1.1`. QA con los nuevos pisos: pytest y vitest en verde.
- **Segunda ronda Dependabot (#162–#172, sincronizada desde la distribución
  open-source)**: `httpx>=0.29.0`, `pypdf>=7.2.0`, `trafilatura>=2.4.0`;
  rangos de frontend subidos a `lucide-react ^1.82.0`, `react-router-dom
  ^7.18.7`, `recharts ^3.11.2`, `i18next ^27.2.10`, `vite ^8.4.0`, `vitest
  ^5.1.2`. Tres PRs de frontend en conflicto entre sí fueron rebaseados en un
  único bump coherente (#172). QA con los nuevos pisos: pytest y vitest en
  verde.
- **Defaults de Precios de nube actualizados a la lista vigente 2026-12**: la
  lista embebida detrás de "Precios de nube" (Config) pasa de 36 a 61
  proveedores — se incorpora la línea GPT-6.2 / GPT-6.1 Terra / GPT-5.3
  Codex, Gemini 4 Carbon/Hydrogen, Claude Fable/Mythos 5.2, DeepSeek V4 Pro,
  Llama-4 Maverick/Scout, Mistral Large/Small 4, Grok 4.x, Cohere Command-A y
  Amazon Nova 2, y se corrigen dos tarifas de Meta. El proveedor de
  referencia por defecto para la comparativa del Monitor pasa de
  `openai-gpt-4o` a `openai-gpt-6.2-sol`. Las configuraciones que ya
  guardaron sus propios precios los conservan: solo afecta a una config nueva
  o reiniciada.

### Deprecado
- **Backends gestionados `ollama` y `lm_studio` (G3, rodaja c)**: la remoción de
  este código está prevista para la 0.22.0, cuando la Suite dejará de iniciar y
  gestionar Ollama y LM Studio como procesos propios. No se pierde compatibilidad:
  ambos motores siguen siendo usables **conectándolos** desde el Launcher con el
  modelo ya cargado en ellos — disponible desde esta misma versión (el
  backend `external` cubre sus servidores en `:11434` / `:1234` y cualquier
  servidor OpenAI-compatible). Este ciclo siguen funcionando: todo lanzamiento
  con `backend: "ollama"` o `"lm_studio"` tiene éxito y trae el aviso
  `deprecation` en la información del proceso (y en el resultado de
  `launch_model` del MCP).

### Corregido
- **CLI headless con salida no-ASCII pipeada (G8)**: al redirigir o pipear
  `python -m backend.cli ... --json`, Python usaba la codepage ANSI de Windows y
  el primer carácter fuera de ella (p. ej. descripciones chinas de la metadata
  GGUF) crasheaba el comando con `UnicodeEncodeError`. El CLI ahora reconfigura
  stdout/stderr a UTF-8 al arrancar (la consola interactiva no cambia; los
  pipes emiten UTF-8 y ningún carácter raro rompe nunca la salida).
- **Benchmark 401 con endpoints externos**: Benchmark ahora prellena la
  `api_key` desde los endpoints registrados (helper nuevo `endpointAuth`), así
  un servidor adoptado con key ya no rechaza la corrida.
- **Tests RT-13 en CI Linux**: la fixture de build usa el `BINARY_NAME` del
  runner en lugar de un binario de Windows hardcodeado.
- **Chat/Launcher/Benchmark crasheaban tras recargar (espejo G3 de permisos por
  módulo)**: `loadOnce()` resolvía `undefined` al terminar de cargar
  `/api/config` (su `publish()` no devolvía nada), borraba el estado inicial
  `OFF` del hook y las páginas explotaban en `netPerms.launcher`/`.chat`/
  `.benchmark` al primer render. Ahora resuelve con el objeto de permisos; se
  agregaron tests de regresión.
- **Los errores de ruta ya no se disfracen de "Actualizando la aplicación"**: la
  tarjeta de error de ruta mostraba el spinner de actualización para cualquier
  error, ocultando el bug real durante el QA de Testing. Los errores que no son
  stale-chunk ahora muestran el mensaje real con recarga manual.

### Seguridad
- **Crate `cookie` en 0.18.3 (GHSA-8wcq-xq25-7fhm / CVE-2026-140014,
  moderate)**: alerta de Dependabot sobre la cadena de dependencias de
  `src-tauri`. La falla solo afecta apps Unix que hacen fork y luego agregan
  cookies privadas (cifradas) en el hilo que forkeó; la Suite nunca hace fork
  (y Windows está explícitamente fuera del alcance), así que el impacto
  práctico es nulo. Este repo ya llevaba 0.18.3 vía el lockfile de Tauri 2.13;
  la distribución open-source fue parcheada a 0.18.3 (PR #171) y la alerta
  quedó cerrada.
- **Tauri 2.13 con diálogos GTK3 nativos (TAU-1)**: upgrade a Tauri 2.13 y
  `tauri-plugin-dialog` 2.9, cuyo backend rfd 0.18 / gtk-sys 0.19 coincide
  ahora con la cadena gtk 0.19 del propio Tauri (glib 0.22.11), cerrando la
  cadena de dependencias SEC-4 con el backend nativo. Los selectores de
  archivo en Linux mantienen el comportamiento GTK3 de las versiones previas.

### Docs
- **Revalidación de `models-verified` en b12359 (MV-1, pata NVIDIA)**:
  revalidación de ciclo completo de Gemma 4 26B A4B UD-Q4_K_XL (131k ctx,
  sonda NIAH con 94.807 tokens de prompt, sin regresión vs la base b11827),
  smoke CPU-only de Qwen3-1.7B y A/B de KV `f8_e4m3` vs `q8_0` (f8_e4m3
  estrictamente mejor en VRAM/carga/pp/decode con calidad de sonda igual; no
  se adopta como default - el enum del backend no lo acepta hoy). Las entradas
  conservan notas "Re-verified against" solo-append, espejos EN y ES al día.

## [0.17.0] — 2026-11-25

El inventario **dice qué es cada modelo realmente**: checkpoints de imagen y audio
se reconocen con evidencia medida y se marcan como no lanzables donde corresponde,
el splash de arranque sigue el idioma de la app, el chat muestra qué valores de
muestreo vienen de un preset, y la estimación de VRAM presupuesta ahora los
buffers que la especulación y la visión realmente reservan.

### Añadido
- **Clasificación no-LLM del inventario** (`model_kind`: `llm` / `image` / `audio` /
  `unknown`): los checkpoints `.safetensors` sueltos se indexan y clasifican desde su
  config y sus nombres de tensor; las entradas `.gguf` se clasifican desde la metadata
  medida de su header (arquitectura / tokenizer), y los GGUF estilo ComfyUI **sin
  metadata** — que no escriben header alguno — se reconocen como `image` por la firma
  de nombres de tensor difusión de su propia tabla tensor-info; los modelos de
  audio/música (Qwen3-TTS, HeartMuLa, HeartCodec) se clasifican por tokens de tarea
  medidos antes que los patrones de arquitectura. Las entradas no-LLM muestran badge
  *Imagen* / *Audio* en la tabla del launcher, no reciben backends y quedan fuera de
  los flujos de lanzamiento. La cabecera de la columna Tipo está localizada (ES/EN).
- **Splash de arranque localizado**: el idioma de la app se refleja en la shell Tauri
  (comando `ui_lang` + archivo `ui_lang` en el directorio de datos), de modo que la
  pantalla de arranque se muestra en el idioma elegido y no en el del sistema.
- **Etiquetas de origen de preset en el sidebar del chat**: los campos de muestreo cuyo
  valor actual pertenece al preset activo se marcan («del preset» / «from preset»),
  distinguiendo valores del preset de los defaults de la app o de ediciones propias.

### Cambiado
- Tema light repintado con una paleta neutra «pizarra» medida; cada tema declara su
  `color-scheme` para que los popups nativos de `<select>` sigan el tema de la app.
- Etiquetas del control de razonamiento aclaradas: presupuesto de tokens vs profundidad
  sugerida.
- La selección de preset **reemplaza** los parámetros de muestreo desde los defaults en
  lugar de mezclarlos sobre los valores actuales.
- Pisos de dependencias elevados desde los PRs de Dependabot #142–#147 (fastapi 0.162.7,
  pypdf 7.1, onnxruntime 1.32, pytest-asyncio 1.5, vite 8.3.8, lucide-react 1.72).

### Arreglado
- **La estimación de VRAM presupuesta los buffers de contextos auxiliares**: el
  `sched_reserve` del contexto de un draft de especulación (MTP/DFlash) y el
  `mtmd_context` de un modelo de visión ahora se incluyen, cerrando una subestimación
  de ~1,7–1,9 GiB con especulación encendida (medido end-to-end en llama.cpp b12359).
- Los presets de chat de Qwen3.8 incluyen el par completo de penalizaciones que
  declara su ficha de modelo (verificado con corridas A/B).
- Aplicar una plantilla de hardware re-enlaza su preferencia de visión al modelo
  seleccionado en lugar de arrastrar una referencia vieja.
- Chat: la clave API bearer se envía a las probes de capacidades; el soporte de
  `reasoning_effort` se detecta desde el chat template cuando las capacidades no lo
  declaran; los errores upstream de turnos fallidos se persisten, se muestran en la
  burbuja del mensaje y se descartan de los payloads de request.
- La barra de acciones de bloques de código se movió al pie; la acción de descarga
  está siempre disponible con nombres de archivo de fallback seguros.

## [0.16.0] — 2026-11-15

El Chat aprende a **leer a cada modelo**: presets de muestreo fieles a las
fichas oficiales, controles de razonamiento que solo ofrecen lo que el chat
template del modelo realmente lee, un visor que muestra el template real detrás
de cada modelo, un override avanzado que reemplaza ese template por un Jinja
propio y una contabilidad de contexto igual a la que llama.cpp aplica de verdad.

### Añadido
- **Presets de muestreo en el chat**: presets integrados que reproducen los
  parámetros de generación oficiales de Hugging Face por familia de modelo —
  resueltos por nombre (Gemma 4 se reconoce vía el nombre del endpoint,
  Qwen3-Coder sin colisionar con las otras variantes Qwen3, y no se inventa nada
  para modelos fuera del registro) — además de **presets de usuario** guardados
  en una nueva tabla `chat_presets` con su propia API, siguiendo el patrón de
  plantillas de hardware del Launcher. La barra lateral del chat tiene un selector
  de preset (auto / integrado / usuario / personalizado) con guardar-como-preset y
  eliminar; al resolver se integran los integrados y los de usuario por modelo.
- **Visor de chat templates**: el template Jinja embebido de cada modelo ahora se
  puede leer desde el panel de información del modelo (sección plegable después
  del panel de muestreo), con badges de las capacidades que el template
  *realmente* lee. La detección vive en un único punto — `_chat_template_flags()`
  en `backend/models.py` — y se expone en la metadata del modelo; la UI nunca
  afirma una capacidad que el dato medido no respalde.
- **Override de chat template (avanzado)**: el modo avanzado del Launcher puede
  reemplazar el chat template embebido del modelo por un Jinja propio — un botón
  "partir del template embebido" precarga la base real. El texto se guarda en
  `data/chat_templates/` como archivo contenido-direccionado (el mismo texto
  reutiliza el mismo archivo; el `.gguf` nunca se modifica) y se lanza con
  `--chat-template-file` justo después de `--jinja`, exactamente como exige
  llama-server; las builds que solo conocen el `--chat-template` inline reciben
  ese fallback, y las que no conocen ninguno no emiten nada en lugar de dejar
  caer el flag en silencio. El override requiere `--jinja` y se aplica también
  en modo automático: es una elección explícita del usuario, no tuning.

### Cambiado
- **Controles de razonamiento honestos con lo que cada modelo soporta**: el
  presupuesto de thinking viaja por petición como `reasoning_budget_tokens` (se
  envía `-1` explícito para que el "sin límite" de la UI sobrescriba el budget de
  lanzamiento) y `reasoning_effort` se trata como lo que es: una variable del chat
  template. Cuando el servidor no trae `chat_template_caps`, las capacidades se
  derivan leyendo el `chat_template` del modelo; si el template no consume effort,
  la fila aparece deshabilitada con la explicación de por qué.
- **Shell Tauri: `ureq` 2 → 3**: `health_ok()` y `restore_fans_before_exit()`
  adaptados a la API nueva (`timeout_global`, `read_json`, `send_empty`).
- **Dependencias sincronizadas desde la distribución open-source**: las 13
  actualizaciones de Dependabot aprobadas en el repo público se replican en los
  manifests privados (historias independientes: manifests copiados, no fusionados
  por git).

### Corregido
- **Falsas alarmas de "contexto desbordado"**: el chequeo de desborde mide el
  prompt contra `n_ctx` como lo hace llama-server, en lugar de restar un margen de
  generación que el propio servidor se concede. El chat envía ahora
  `max_tokens: -1` (sin límite puesto por la Suite: llama-server corta por
  contexto o por token de stop), la UI del chat deja de exponer `max_tokens` y
  `seed`, y el `headroom` del estimado es lo que queda libre después del prompt.
  `docs/TROUBLESHOOTING.es.md` enuncia la regla real que aplica llama.cpp
  (`prompt >= n_ctx`).

Tests nuevos: 36 backend + 17 frontend (1126 pytest, 130 vitest).

## [0.15.0] — 2026-11-13

El runtime embebido pasa a **llama.cpp b12359** (la línea v1.0.0-dev) y la
**decodificación especulativa se vuelve multi-modo**: cada lanzamiento puede
elegir su draft asistente —MTP o un GGUF draft externo— con presupuesto real
de VRAM por modo y un preflight antes de cargar.

### Añadido
- **Decodificación especulativa multi-modo (LL-4)**: el selector de spec del
  Launcher ahora expone los modos que la build soporta (`auto`, `none`,
  asistente MTP, GGUF draft externo — incluida la familia `dflash`) con
  campos por modo; los sidecars de draft se detectan y agrupan con su modelo
  base (compañero MTP, mmproj); la VRAM del draft se presupuesta por modo en
  `/vram-estimate` y en la card Estimated VRAM; un draft cuyo vocabulario no
  coincide con el del modelo base se detecta antes de cargar; y si
  llama-server rechaza el draft, la UI muestra la razón real leída del log
  del servidor en lugar de un fallo genérico.
- **GPUs AMD en Linux (preview)**: el catálogo del runtime gestionado suma los
  paquetes `ubuntu-vulkan` y `ubuntu-rocm-10.0`, y una detección fallback vía
  sysfs PCI reconoce AMD/Intel cuando NVML no está disponible. Antes de este
  release una máquina linux con AMD solo podía correr en CPU; ahora puede
  recibir el paquete Vulkan o ROCm. Preview: aún no validado en hardware
  linux real.
- **Badge de runtime con CUDA 13.5**: la etiqueta de flavor muestra 13.5 en el
  bundle nuevo para Blackwell; la etiqueta 13.4 se conserva para que las
  instalaciones previas al bump sigan mostrando el flavor que realmente tienen.

### Cambiado
- **Runtime: pin llama.cpp b11827 → b12359**. Mismo esquema de instalación en
  dos niveles (base ~24 MB + aceleración CUDA/Vulkan/ROCm) y misma división
  por driver/arquitectura (CUDA 12.4 para Pascal→Hopper, CUDA 13.5 para
  Blackwell con driver ≥590). Medido en una RTX 3090 con un A/B de metodología
  pareja: carga de modelos ~20% más rápida; pp/decode iguales o mejores en
  denso y en MoE full-GPU (Qwen3-Coder-30B-A3B: pp 3435 t/s, decode
  154.3 t/s a ctx 65536); los drafts MTP y DFlash2 funcionan; los sidecars de
  visión mtmd cargan sin cambios. Todos los assets del catálogo quedan
  re-pineados con su sha256, y las estimaciones de descarga ahora reflejan los
  archives nuevos.
- **Se elimina el parámetro avanzado `--defrag-thold`**: es el único flag que
  upstream removió entre b11827 y b12359. Las configs guardadas con ese campo
  siguen cargando sin problema; su valor queda simplemente inerte.

### Corregido
- **Consumo de CPU en reposo**: el loop de métricas ahora pide a psutil solo
  los atributos de los procesos que realmente emparejó — la Suite deja de
  quemar CPU estando idle.
- **Procesos zombis de los probes**: un probe de binarios que expira ahora
  mata a su hijo; un probe fallado ya no deja procesos `cmd.exe` ni
  `llama-server` huérfanos.

## [0.14.0] — 2026-11-06

El runtime ahora elige su bundle CUDA **teniendo en cuenta el driver
instalado**, no solo la arquitectura de la GPU, y la UI dice qué flavor quedó
realmente instalado: una máquina Ampere→Hopper con driver actual recibe CUDA
13.x en lugar de 12.x — y puede verlo en el badge. Publicado en el canal de
actualización: las instalaciones en 0.13.x lo reciben.

### Añadido
- **El badge del runtime muestra el flavor instalado (RT-16)**: cada
  instalación registra qué paquete de aceleración puso realmente (`cuda-12.4`,
  `cuda-12.8`, `cuda-13.4`, `vulkan`, `rocm`, o `cpu` cuando queda degradado)
  en la meta del runtime; `/api/runtime/status` lo expone como `accel_flavor`
  (derivado del catálogo para instalaciones previas), y los badges del Launcher
  y del onboarding lo muestran — p. ej. "Runtime: b11827 · CUDA 13.4 listo".
  Las instalaciones sin datos suficientes muestran el badge simple de antes.

### Cambiado
- **Selección de bundle CUDA consciente del driver (RT-15B)**: la descarga del
  runtime ahora lee el driver NVIDIA instalado (`nvmlSystemGetDriverVersion`) y
  elige el CUDA más nuevo compatible con AMBAS cosas: la arquitectura y ese
  driver. Turing→Hopper (compute capability 7.5–9.x) recibe CUDA 13.x solo con
  driver en o sobre el gate, y mantiene el bundle 12.x por debajo;
  Maxwell/Pascal/Volta (cc < 7.5) toman siempre 12.x — CUDA 13 los tiró;
  Blackwell toma siempre 13.x; y sin NVML queda intacto el safe default 12.x
  anterior. El gate es 590 (conservador: las docs de NVIDIA indican ≥580, el
  build 13.4 pinnado está validado con r590+) y vive en una sola constante de
  `backend/runtime.py`. Verificado en vivo en una RTX 3090 con driver 621.14:
  el runtime gestionado ahora instala `win-cuda-13.4`.

## [0.13.0] — 2026-11-05

La release donde la Suite habla con OpenCode directamente: el backend ahora
sirve un servidor MCP, así que un agente puede descubrir modelos, estimar VRAM
y lanzar o detener procesos con barreras de seguridad desde su propio chat.
Además fixes de la load-card y del Monitor validados contra datos reales, y
un fix de seguridad del updater. Publicado en el canal de actualización: las
instalaciones en 0.12.x lo reciben.

### Añadido
- **Servidor MCP para OpenCode (AG-2)**: un servidor Streamable-HTTP servido
  por el propio backend en `/mcp` (sin proceso extra). Tools `suite_status`,
  `list_models`, `estimate_vram`, `launch_model` / `stop_model` con safety
  rails (plantillas validadas, preflio de VRAM contra el snapshot vivo, un
  bypass explícito con `force`). La Suite se auto-registra en el config de
  OpenCode con el puerto real descubierto, con hot-reload en sesiones en
  curso y limpieza al desactivarlo o apagar el backend. Un bloque nuevo «Servidor
  MCP» en Config muestra estado/registro/URL y un toggle **independiente** del
  bridge de proveedores.
- **Contexto efectivo en la LoadCard**: la card muestra el `n_ctx` real con
  el que arrancó el modelo, tomado de la línea autoritativa del log de carga.

### Cambiado
- **Estimated VRAM como card propia**: sale de Sampling y se muestra debajo
  de la grilla de configuración.
- **Sección de alcance en los READMEs** («What this is not / Qué no es»,
  EN+ES): la Suite es entrada-multimodal → salida-texto, con pointer a
  ComfyUI para generación de imagen.

### Corregido
- **Totales de consumo del Monitor**: merge por niveles con marcas de agua en
  vez del timestamp mínimo, y huecos interpolados solo si son <10 minutos;
  cuadra exacto contra la base de datos.
- **LoadCard ausente a veces**: una carrera en el deque de logs se tragaba un
  `IndexError` y dejaba `gpu`/`offload` en null.
- **Estimación VRAM con pesos auxiliares reales**: `/vram-estimate` cuenta
  adapters de visión mmproj y drafts MTP cuando existen, con desglose en la
  card.
- **Tests compatibles con Python 3.11/3.12 en CI**: lectura de logs vía
  `Path.open(newline=…)` (el kwarg de `read_text` es 3.13+).

### Seguridad
- **tauri-plugin-updater 2.14.0 → 2.14.1** (Rust + JS): arrastra
  `zip 4.6.1 → 9.2.2`, cierra los avisos Dependabot #7–#9 del repo privado.

## [0.12.0] — 2026-11-02

El primer minor completo publicado como estable: recomendaciones conscientes del
hardware, estimación de VRAM para funciones modernas de llama.cpp (SWA, MTP,
MoE), una tarjeta de carga de modelo medida, tendencia de fuga en el Monitor,
retención de logs, soporte pcap en Chat y una distribución ZIP sin instalador.
Publicado en el canal de actualización: las instalaciones en 0.11.x lo reciben.

### Añadido
- **Detección de hardware y recomendaciones (A2/M6)**: sondas de hardware y un
  motor de recomendación tras las rutas `/api/hardware`; Config muestra un panel
  de hardware auto-detectado y el Launcher ofrece drafts sugeridos por el
  hardware. Incluye una escalera adaptativa de contexto y ajuste de costo real
  para drafts MTP/visión (A2F-1).
- **Card de carga del modelo (A2F-2)**: una card "cómo levantó el modelo" en el
  Launcher — deltas reales de RAM/VRAM medidos con NVML/psutil más estadísticas
  de offload/KV parseadas de los logs de carga con un parser tolerante que cubre
  formatos modernos y legacy de llama.cpp. Los valores se separan en bloques
  MEDIDO y ESTIMADO claramente marcados; un campo no parseable se omite, nunca
  se inventa.
- **Control de caché GPU de expertos MoE (LL-8)**: nuevo control `moe_cache_mib`
  en el Launcher que pasa `--moe-cache-mib` al servidor; apagado por defecto y
  filtrado por la ruta de probe en binarios antiguos.
- **Estimación de VRAM: Sliding Window Attention + MTP especulativo (EST-SWA)**:
  modelo KV por capa para modelos SWA y flag de draft MTP con aviso de margen de
  draft en la card de estimación.
- **Monitor: alerta de fuga creciente (B3)**: avisa cuando el uso de VRAM sube de
  forma sostenida en el tiempo, no solo al cruzar un umbral estático.
- **Chat: adjuntos `.pcap` leídos como resumen de texto** (L7).
- **Logs completos: rotación con retención + abrir/exportar (L8)**: los logs
  rotan con retención configurable (`logs.rotate_keep`, default 3, cascada
  `.1→.2→…`); nuevos endpoints sirven cualquier archivo rotado y el LogTerminal
  gana botones "Abrir / Exportar log completo".
- **ZIP green (distribución sin instalador)**: `package-green-zip.ps1` arma un
  ZIP portable a partir del instalador NSIS construido (el layout instalado real,
  sin `uninstall.exe`, con `README-PORTABLE.txt` bilingüe). El ZIP green no forma
  parte de `latest.json`: su actualización es **manual**.
- **Docs: registro de modelos verificados** (`docs/models-verified`, EN + ES) con
  enlaces desde ambos READMEs; documentación de `moe_cache_mib` y de la card de
  carga.

### Cambiado
- **Schema del caché de inventario de modelos subido a v7**: las entradas con
  metadata pre-SWA se invalidan y se refrescan.

### Corregido
- **`sync-oss.ps1` preserva los modos ejecutables (100755)** al espejar al repo
  OSS; `start.sh` queda versionado como ejecutable (coincide con el uso
  documentado de `./start.sh`).
- **Render de la tabla de módulos del README** (líneas en blanco que rompían la
  tabla).

### Seguridad
- **rustls 0.23.45 → 0.23.46**: cierra la alerta Dependabot #6 (low — un caso de
  borde ECH donde datos buffered de la aplicación podían quedar expuestos al
  servidor outer autenticado antes de la alerta `ech_required`).

## [0.11.1] — 2026-10-28

Primer parche de la serie 0.11.x: una corrección de cara al usuario y
mejoras de calidad sobre 0.11.0-beta, más mantenimiento de CI y
dependencias. Publicado en el canal de actualización: las instalaciones
en 0.11.0-beta lo reciben.

### Añadido
- **Monitor: ahorro local destacado** (SAV-UI): el ahorro estimado frente
  a pagar un servicio cloud equivalente ahora tiene una tarjeta hero verde
  en el Monitor y un chip compacto en el header de ambos paneles de
  consumo (reemplaza el resaltado débil anterior). Solo presentación — el
  cálculo del ahorro no cambia.
- **Docs: README en inglés con capturas de la app en inglés**: el README
  en inglés ahora incluye capturas de la UI 0.11 tomadas en inglés más una
  sección "Also new in 0.11" (Visible metrics / Session cost, export a
  Prometheus + InfluxDB, integración OpenCode, About).
- **Docs: dashboard de ejemplo de Grafana agnóstico del bucket**: el
  dashboard de ejemplo ahora elige el bucket de InfluxDB mediante una
  variable de dashboard que se renderiza como dropdown, por lo que
  funciona contra cualquier bucket sin editar queries (antes el bucket
  `glyvex` estaba hardcodeado en 14 queries).
- **Docs: reporte de seguridad y changelog de temas bilingües**:
  `REPORTE-SEC-1.md` y `frontend/THEMES_CHANGELOG.md` siguen ahora la
  convención bilingüe del repo — `.md` principal en inglés con el original
  en español conservado intacto como `.es.md`.

### Corregido
- **Chat: búsqueda del historial sobre un índice de texto plano** (E5): la
  búsqueda de conversaciones ahora coincide contra un índice de texto
  plano mantenido (título + texto de los mensajes) en lugar del JSON
  crudo de los mensajes. Antes cualquier palabra común — "user",
  "content", "text" — coincidía con la estructura JSON y devolvía
  conversaciones no relacionadas; las imágenes adjuntas (data-URI) también
  podían generar ruido. Las bases de datos existentes se migran y
  rellenan automáticamente al arrancar; los bloques de thinking ahora
  también son buscables.

### Cambiado
- **CI: storage de GitHub Actions acotado**: retención de artefactos
  reducida a 3 días y caches de npm/rust eliminados en los tres workflows
  (CI, NSIS de Windows, AppImage de Linux) — ese storage era el principal
  motor de la facturación de GitHub Actions. Sin cambio en los builds ni
  en los releases.
- **Dependencias: pisos de versión elevados a las últimas versiones
  verificadas** (fastapi 0.162.0, sqlalchemy 2.1.6, pypdf 6.21.2,
  ddgs 9.16.1, i18next ^26.5.7, react-i18next ^17.1.5), verificado con
  la suite completa de tests. Sin cambio de comportamiento de la app.

## [0.11.0-beta] — 2026-10-25

Primera beta de la serie 0.11.x y release completa del conjunto 0.11.0:
soporte de aceleración AMD de punta a punta (RT-10 — selección in-app de
Vulkan/ROCm, validada en la RX 7600 del tester a lo largo de las previews
alpha1–alpha4, con el runtime llama.cpp **b11827** embebido y telemetría
de GPU AMD), mejoras de flujo en Benchmark (K2) y métricas de tokens de
largo plazo. A diferencia de las previews alpha, esta versión **sí** se
publica en el canal de actualización: las instalaciones en 0.10.0-beta la
reciben.

### Añadido
- **Benchmark: juzgar corridas guardadas desde Reports** (K2.c): el paso de
  juzgado ahora vive en un componente compartido (`JudgePanel`) usado tanto
  por el flujo de Benchmark como por la página Reports — cualquier corrida
  persistida en el historial puede juzgarse o volver a juzgarse sin
  repetir la corrida.
- **Benchmark: endpoints externos arbitrarios** (K2.a): Benchmark ahora
  puede probar cualquier endpoint OpenAI-compatible por URL con API key y
  selector de modelo, además de los servidores locales. Las requests van
  solo al endpoint elegido; las corridas locales se comportan igual que
  antes.
- **Benchmark: modo avanzado con sampling fino** (K2.b): el paso 3 agrega
  un modo avanzado opcional (`top_p`, `top_k`, `min_p`, `repeat_penalty`,
  `seed`). Los parámetros no configurados nunca se envían, así cada
  endpoint conserva sus propios defaults; un endpoint que no entiende un
  parámetro simplemente lo ignora.
- **Exportación de métricas: contadores de por vida de la app a
  InfluxDB/Prometheus**: `llm.app_prompt_tokens_total`,
  `llm.app_prompt_tokens_cached_total` y `llm.app_tokens_predicted_total`
  — totales acumulados de la propia app (sin tag por servidor), basados en
  los contadores lifetime no reseteables (MON-5), por lo que son
  verificables contra los números del propio motor.
- **Docs: guía de exportación de métricas (ES/EN)** con un dashboard de
  ejemplo de Grafana: paneles de CPU/GPU/memoria, series de consumo
  chat-vs-externo y una nota sobre la trampa MB/GB→bytes de Flux al
  graficar memoria.

### Cambiado
- **Monitor: división chat vs externo en el total de consumo de por vida**
  (MON-5): el panel de consumo del servidor ahora separa el total lifetime
  en tokens de chat de la app y consumo de servidores externos (nueva
  división en el endpoint de consumo), y las tarjetas de comparación de
  costo cloud quedan destacadas visualmente.

### Corregido
- **Desktop: versiones de plugins Tauri alineadas entre npm y Rust** (fix
  de CI): la CI de Linux (AppImage) fallaba en los tags alpha porque
  `tauri-plugin-shell` (Rust 2.4.0) y `@tauri-apps/plugin-shell` (npm
  2.5.0) — igual que `tauri-plugin-updater` (2.13.1 vs 2.14.0) — estaban
  desalineados; `tauri build` aborta ante plugins desparejados. Ambos
  lados resuelven ahora 2.5.0 / 2.14.0 y quedan fijados con precisión
  (Cargo `=x.y.z`, npm save-exact) para que una regeneración futura del
  lockfile no los separe otra vez. Sin cambio de comportamiento para el
  usuario.

## [0.11.0-alpha4] — 2026-10-23 (preview de prueba en hardware)

Cuarta build alpha de prueba para validación en hardware real. Trae el
runtime actualizado (llama.cpp **b11827**, primera build en probarlo en la
RX 7600 del tester — Parte 3 del protocolo) **y** la nueva telemetría de
GPU AMD vía LibreHardwareMonitor embebido (MON-6, verificación E2E agregada
al protocolo). No publicada en el canal de actualización: las instalaciones
en 0.10.0-beta no se ven afectadas.

### Añadido
- **Monitor: telemetría de GPU AMD con LibreHardwareMonitor embebido**
  (MON-6): en máquinas sin NVIDIA el Monitor ahora inicia
  LibreHardwareMonitor 0.9.6 (MPL-2.0) como sidecar local — la app viaja sin
  modificar dentro del instalador (vía `datas` de PyInstaller) y se extrae a
  DATA_DIR/tools/ en el primer uso con verificación SHA-256, sin descargar
  nada. corre en un puerto dedicado (127.0.0.1:8185, para no chocar con un
  LHM del usuario en 8085; si 8185 ya está sirviendo, se adopta en vez de
  spawnear un segundo proceso) y se configura con un preset propio de su
  .exe.config escrito antes de cada arranque: servidor web activado, solo
  la categoría GPU, minimizado a la bandeja. Temperatura del core, uso de
  core/VRAM, relojes gráficos/memoria, % de fan, potencia de package y VRAM
  usada/libre/total alimentan el schema GpuMetrics existente — el frontend no
  distingue la fuente. El fallback solo corre cuando la vía NVML no encuentra
  nada: equipos solo-NVIDIA o sin GPU se comportan exactamente igual que
  antes. Un LHM spawneado por la app se termina en el apagado (lifespan y el
  hook pre-kill de Tauri `/gpu/fan/restore-all`) para no quedar huérfano.

### Cambiado
- **Runtime embebido: pin llama.cpp b11349 → b11827** (v0.7.0): los nombres
  de assets son idénticos, solo cambian el tag y los pines SHA-256 (todos
  verificados localmente). Gate de probe ejecutado contra el binario real:
  superficie de flags de 257 → 262 long-flags con **cero removidas**
  (+5: `--moe-cache-mib`, `--spec-draft-n-ubatch`, `--spec-draft-sampling`,
  `--connect`, `--connect-code`); el formato de `--version` no cambió
  (0.7.0), así que el parser del probe no se toca. Lo relevante del rango:
  fix de invalidación de checkpoints SWA para modelos híbridos (#30666),
  fix del undercount de `usage.completion_tokens` con n>1 (#29486, alimenta
  MON-4/MON-5), fix de memoria host de `--gpu-visible` en Vulkan (#30468,
  ruta AMD), MMVQ más rápido en low-bit CUDA (#30517) y patches de
  dependencias cpp-httplib → 0.62.0 y BoringSSL → 0.20261020.0. El bundle
  de NVIDIA crece en consecuencia (runtime en disco ~710.8 MB → ~1157.8 MB,
  sobre todo el ggml-cuda.dll de CUDA 12.4), y las estimaciones de descarga
  de la UI se recalibraron con los tamaños reales de los archives de b11827
  (base ~23 MB, NVIDIA ~656 MB, AMD Vulkan ~58 MB, AMD ROCm ~274 MB).
  `--moe-cache-mib` queda **fuera** del launcher a propósito (feature
  separada; upstream cambió su política de eviction a SLRU 50/50 en este
  rango).

- **Precios de nube por defecto actualizados a la lista cerrada 2026-10**
  (defaults de MON-2): la lista base incorporada detrás de "Precios de
  nube" pasa de 7 proveedores a 36, tomada de la lista cerrada de Fabian
  (Files/Pricing Providers/pricing.json, verificada 2026-10). Los
  proveedores con tarifas con vigencia se mantienen como entradas
  separadas con la nota en su nombre (ej. "Gemini 4 Argon hasta
  30-nov-2026" / "desde 1-dic-2026"). Solo cambian los valores por
  defecto: las configuraciones que ya guardaron precios propios no se
  tocan, y la lista sigue siendo editable desde Configuración.

## [0.11.0-alpha3] — 2026-10-22 (preview de prueba en hardware)

Tercera build alpha de prueba para la validación en hardware real del
soporte a GPU AMD (RT-10). El flujo de runtime queda igual que en alpha2
(llama.cpp b11349 pinnado, misma oferta Vulkan/ROCm), así que esta build
no interfiere con el protocolo del tester. No se publica en el canal de
actualización: las instalaciones en 0.10.0-beta no se ven afectadas.

### Añadido
- **Monitor: consumo total de por vida** (MON-5): el panel de consumo del
  server suma ahora una sección "Total de por vida" que agrega todos los
  procesos llama-server que la suite haya monitoreado alguna vez
  (reinicios combinados), con gran total, desglose por modelo y costo
  estimado en la nube para comparar; servida por un nuevo
  `GET /api/llm-metrics/consumption/all`. El conteo empieza en el primer
  uso con 0.11.x — no hay backfill de versiones anteriores.
- **Integración con agentes OpenCode** (AG-1): mientras la integración
  con OpenCode esté habilitada en Configuración, los servers lanzados por
  la suite se publican como agentes listos para usar en la configuración
  de OpenCode y se retiran cuando el server se detiene. Una nueva tarjeta
  "Agentes" en el lanzador lista los agentes publicados y puede abrir
  OpenCode apuntado a uno de ellos.
- **Monitor: consumo por server** (MON-4, enviado en alpha2 pero no
  documentado hasta ahora): el Monitor muestra el uso de tokens por
  proceso llama-server monitoreado (prompt/cached/completado) con series
  de tiempo y costo estimado. Se agrega acá para que el changelog sea
  honesto sobre lo que alpha2 realmente incluía.

### Corregido
- **Seguridad: CORS ya no permite credenciales** (E7, del análisis de
  seguridad SEC-1): ningún endpoint usa cookies ni autenticación y el
  frontend nunca manda credenciales, así que `allow_credentials=True` era
  superficie de ataque muerta; ahora está deshabilitado. Como efecto
  secundario, `GLYVEX_CORS_ORIGINS='*'` pasa a ser una configuración
  válida en lugar de una combinación advertida en el log.

## [0.11.0-alpha2] — 2026-10-22 (preview de prueba en hardware)

Segunda build alpha de prueba para la validación en hardware real del
soporte a GPU AMD (RT-10 B1+B2). No se publica en el canal de
actualización: las instalaciones en 0.10.0-beta no se ven afectadas.

### Añadido
- **Runtime: aceleración ROCm seleccionable para GPU AMD** (RT-10 B2,
  preview): las placas AMD ahora tienen una elección Vulkan/ROCm en el
  panel de runtime. Se ofrece como segunda fuente de aceleración la build
  oficial ggml-org/llama.cpp b11349 con ROCm 10.0 (Windows, pinnada por
  SHA-256); la elección queda guardada en la configuración. No hay
  fallback implícito: si la ruta elegida no está disponible, el runtime
  degrada a CPU con una nota explícita, para que las mediciones sean
  honestas. Vulkan sigue siendo el valor por defecto hasta que lleguen
  los datos de la comparativa en hardware (protocolo
  PRUEBA-VULKAN-AMD-b11349.md).
- **El estado del runtime muestra el backend de aceleración activo** —
  el panel y la API de estado del runtime ahora informan qué backend está
  en uso (Vulkan/ROCm/CUDA) y qué opciones hay para la familia de GPU
  detectada.

### Cambiado
- **Tamaño de descarga según backend elegido** — el tamaño estimado de
  descarga del runtime que muestra la app ahora refleja la elección de
  aceleración seleccionada (AMD: Vulkan ~51 MB / ROCm ~263 MB). Sin
  cambio de comportamiento en NVIDIA.

## [0.11.0-alpha1] — 2026-10-20 (preview de prueba en hardware)

Build alpha de prueba para la validación en hardware real del soporte a
GPU AMD (RT-10 B1). No se publica en el canal de actualización: las
instalaciones en 0.10.0-beta no se ven afectadas. Esta versión vive en
una rama de feature hasta que el reporte del tester externo sea
aprobado.

### Añadido
- **Runtime: oferta de aceleración Vulkan para GPU AMD** (RT-10 B1,
  preview): las placas AMD reciben ahora el mismo flujo de runtime en dos
  etapas que ya tiene NVIDIA — la suite detecta la familia de GPU y ofrece
  la build oficial ggml-org/llama.cpp b11349 con soporte Vulkan (Windows),
  pinnada por SHA-256. Si la etapa de aceleración falla, el runtime sigue
  degradando a CPU, nunca a error. Requiere validación en hardware real
  (protocolo PRUEBA-VULKAN-AMD-b11349.md) antes de llegar al canal
  estable.

### Cambiado
- **Ajustes de runtime: tamaños y notas según la familia de GPU** — el
  tamaño estimado de descarga, las descripciones de etapas y las notas del
  panel de runtime ahora se derivan de la familia de GPU detectada en vez
  de constantes duplicadas por marca. Sin cambio de comportamiento en
  NVIDIA.

### Corregido
- **Runtime: los archivos sueltos de un zip/tar.gz ahora se extraen** —
  el heurístico de recorte de raíz trataba un archivo plano de un solo
  archivo como prefijo de carpeta y no extraía nada; el archivo de
  aceleración descargado quedaba registrado en la meta pero ausente en
  disco. Tests de regresión agregados para zip y tar.gz.

## [0.10.0-beta] — 2026-10-19

Release de features sobre v0.9.1-beta: seguimiento del costo de sesión con
comparativa contra la nube, temas externos cargados desde carpetas, selección
de prompts individuales en Benchmark, un flujo de actualización del runtime
pulido, un panel de parámetros avanzados reorganizado y un fix de caché
post-actualización.

### Añadido
- **Monitor: costo de sesión** (MON-2): un panel en el Monitor lleva el
  conteo de tokens de prompt/completado/caché usados por los chats de la
  propia suite y estima el ahorro contra siete proveedores de nube (OpenAI,
  Anthropic, Google, DeepSeek). Las tarifas se editan en una nueva sección
  "Precios de nube" de Configuración (ES/EN).
- **Temas: temas externos desde carpetas** (TH-2): cada tema es una carpeta
  con uno o más archivos `.css` (más texturas opcionales) bajo el directorio
  `themes/` de la carpeta de datos. Los temas se autodetectan y aparecen en
  el selector junto a los cinco integrados, se aplican en vivo sin
  reinstalar ni reiniciar, y el botón de ciclo del header los incluye. El CSS
  de un tema solo necesita redefinir las variables de color de la app — lo que
  no se redefine hereda del tema base.
- **Benchmark: selección por prompt** (K3): se pueden activar/desactivar
  prompts individuales dentro de cada set (antes solo se filtraban categorías
  completas); los chips de categoría ahora actúan como interruptores de grupo
  de sus propios prompts, cada set tiene un checkbox maestro "Todos", y las
  categorías de prompts y las etiquetas de dificultad están totalmente
  localizadas (ES/EN).
- **Runtime: flujo actualizar / reinstalar / desinstalar** (RT-12): cuando
  hay una build más nueva de llama.cpp disponible, el panel de runtime muestra
  una vista "desactualizado" — Actualizar como acción primaria con opción de
  conservar la build anterior, una línea explícita de delta de tamaño que
  reacciona a esa opción, y acciones de reinstalar / desinstalar; el Launcher
  muestra un chip "Runtime: desactualizado".

### Cambiado
- **Launcher: "Parámetros avanzados" reorganizado** (E10): el panel plano de
  ~30 controles se divide en tres grupos colapsables (RoPE/Escalado,
  Memoria/Atención, Checkpoints y memoria); la apertura de cada grupo
  persiste. Sin cambios de comportamiento — mismos campos, toggles y
  deshabilitaciones por probe.

### Corregido
- **Actualizaciones: se acabó el F5 manual después de un update interno**
  (PUB-13): el redirigido de arranque de la app ahora lleva la versión
  instalada como parámetro de consulta, así que la caché de disco de WebView2
  no puede servir nunca un `index.html` viejo de una versión anterior.

## [0.9.1-beta] — 2026-10-16

Release de parche sobre v0.9.0-beta: las actualizaciones internas muestran la
UI nueva de inmediato (sin recargar a mano), la barra de descarga siempre
muestra progreso y la app instalada sirve sus propias fuentes empaquetadas.

### Corregido
- **Actualizaciones: la UI nueva aparece justo después de un update interno.**
  Los assets embebidos ahora llevan cabeceras de caché correctas — los assets
  con hash se cachean un año, `index.html` y los archivos sin hash siempre se
  revalidan — y la app compara su propia construcción contra la que sirve el
  backend: si aún queda un bundle cacheado de una instalación anterior, se
  recarga una vez en vez de quedarse con la UI vieja hasta un F5 manual.
- **Actualizaciones: la barra de descarga nunca queda clavada.** Cuando el
  servidor de actualización no informa el tamaño del archivo, la barra anima un
  estado indeterminado en vez de congelarse en 0%.
- **Monitor: el panel de curvas de ventilador GPU carga incluso con el backend
  aún levantando** (justo tras un update/rearranque): la probe ahora reintenta
  con un backoff acotado mientras el panel está abierto.
- **Escritorio: la app instalada usa de verdad sus fuentes empaquetadas.**
  Glyvex Sans, JetBrains Mono y Poppins nunca eran servidas por el backend
  embebido (caían en el shell de la app y la webview las descartaba por tipo
  de contenido); ahora se sirven con el tipo correcto.
- **CI: el job `windows-nsis` de release vuelve a construir y firmar el
  instalador en los tags** (el override `--config` de build debe pasarse como
  archivo; nombres de artifact endurecidos para refs con barra). Sin impacto
  en los assets de la ya publicada v0.9.0-beta.

## [0.9.0-beta] — 2026-10-16

Release de features sobre v0.8.1-beta: curvas de ventilador de GPU con
restauración automática al salir, bandeja del sistema, nuevos templates
builtin y fixes de Chat/Launcher.

### Añadido
- **Monitor: curvas de ventilador por temperatura** (MON-3): curvas
  temperatura→ventilador % por GPU aplicadas vía NvAPI, con editor de curva
  y botón AUTO del ventilador en la card de GPU (EN/ES). Un hook de parada en
  Rust restaura los ventiladores a AUTO antes del kill duro del backend al
  salir de la app (cierre ordenado, salir desde la bandeja o SIGTERM), y
  `POST /api/metrics/gpu/fan/restore-all` restaura todas las placas desde la
  API. Validado end-to-end en una RTX 3090.
- **Escritorio: bandeja del sistema** (T5.4): ícono en la bandeja con menú
  abrir/minimizar/salir; cerrar la ventana minimiza a la bandeja en vez de
  salir.
- **Launcher: templates builtin para 128K híbrido GPU y NUMA multi-socket**,
  dimensionados según el hardware detectado.
- **Modelos: un preset de sampling `auto`** que lee los valores de sampling
  que el cuantizador embebió en el GGUF (metadata `general.sampling`) y los
  aplica al lanzar.
- **Benchmark: filtro de categorías** en los runs — se elige qué categorías
  de prompts de un set se ejecutan.

### Cambiado
- **Launcher: el KV cache por defecto ahora es `q8_0`** — mejor relación
  calidad/VRAM en las instancias llama-server lanzadas.
- **Fuente de marca: Glyvex Sans v2.010 (full coverage)**: la build de
  subset latin se sustituye por la variable full coverage (235 glifos,
  wght 100–900, opción C con `o`/`0` limpios); la app y el brand kit
  distribuyen ahora `glyvex-sans-wght.woff2` (+ `.ttf` en el kit).

### Corregido
- **Chat: detección de modelos en endpoints protegidos** (CHAT-3): la API
  key configurada se reenvía como header Bearer por el proxy de listado de
  modelos, así que los llama-server iniciados con `--api-key` ya no dan 401
  ni dejan el modelo sin detectar; la petición de detección va con un
  debounce de 300 ms.
- **Chat: el streaming sobrevive a navegar a otros módulos** (CHAT-2): el
  fetch+SSE pasó a un store de nivel de módulo (`chatStreamStore.js`), por lo
  que desmontar Chat ya no aborta la generación; al volver se reattacha al
  stream en curso y las respuestas parciales se guardan al desmontar.
- **Launcher: los templates ahora persisten la activación de MTP, los floors
  de draft y LoRA**.
- **Chat: los chips de adjuntos muestran la miniatura desde el preview
  local** (`previewUrl`) antes de que termine la subida.
- **Frontend en Linux: texto visible en los `<select>`** — se fuerza el
  renderizado CSS, corrigiendo el texto invisible en WebKitGTK.
- **Frontend: `tauri.js` se importa estáticamente en el bootstrap** (el
  import dinámico no tenía efecto en builds empaquetadas).

### Build
- Nuevo workflow CI `windows-nsis`: construye el instalador NSIS y el
  manifest firmado del updater en un runner de Windows (T7.4).

## [0.8.1-beta] — 2026-10-11

Release de mantenimiento sobre v0.8.0-beta para las dos regresiones de UX
post-actualización. El AppImage de Linux se añadió a esta release tras la
primera publicación (construido por CI; validado en Ubuntu 26.04, funciona
en 22.04+ con `libfuse2`).

### Añadido
- **Runtime: AppImage Linux x64 + updater** (RT-14 L2): `build-linux-appimage.sh`
  construye el AppImage de Tauri firmado en Linux (sidecar + bundle de
  webview); `latest.json` ahora usa el formato estático `platforms` para que
  un solo manifiesto sirva las actualizaciones de Windows y Linux; nuevo
  workflow `linux-appimage` que construye el AppImage en tags `v*` (se
  salta si no hay secret de firma, de modo que el espejo público no se vea
  afectado).

### Corregido
- **Barra de progreso del actualizador**: ahora refleja el avance real
  (corregida la forma del callback `DownloadEvent` de
  `@tauri-apps/plugin-updater` 2.13.1).
- **Watchdog de WebSocket de métricas** (F5): descarta la conexión
  zombie/silenciosa tras el relanzamiento de una actualización in-app, para
  que el control de ventilador y las métricas GPU vuelvan sin recargar.
- **Búsqueda del sidecar en Linux**: el proceso backend solo se buscaba como
  `glyvex-backend.exe`; ahora resuelve el nombre de binario según la
  plataforma.

## [0.8.0-beta] — 2026-10-10

### Añadido
- **Runtime: soporte para Linux x64** (RT-14): el runtime gestionado ahora
  incluye un bundle nativo Linux x64 (sidecar PyInstaller construido por
  `build-linux.sh`), con symlinks SONAME recreados en los tarballs y una
  fuente CUDA 12.8 para Linux; el launcher confía en el estado del runtime del
  backend en vez de la cadena de plataforma del navegador.
- **Monitor: multi-GPU** (MON-1): una card por GPU con TDP por GPU y alertas
  por índice, un `privilege_hint` por SO en el endpoint de límite de potencia,
  lectura de fan por GPU con control 0–100% y verificación por lectura, y
  control de fan en Windows vía NvAPI Direct; el multi-GPU también se muestra
  en el navbar y la barra de alertas de Monitor.
- **Runtime: bundle CUDA elegido según la arquitectura de la GPU** (RT-15):
  el bundle de aceleración se elige por la compute capability de la GPU
  (consultada vía NVML), de modo que las tarjetas Pascal (GTX 10-series) y
  las más nuevas (Turing/Ampere/Ada) cargan cada una su build CUDA correcta.
- **Modelos: el escaneo de directorios usa los model dirs actuales del panel**
  sin necesidad de guardar la config antes.

### Corregido
- **Seguridad (SEC-1 / SEC-5)**: extracción de zip contenida con
  `is_relative_to`; los locks de descarga de Piper/Kokoro pasaron de
  `threading.Lock` a `asyncio.Lock`; `CancelledError` re-lanzado en la etapa
  de aceleración; el health polling degrada en cargas lentas en vez de dar
  error a los 30s; los frames de error WS sin tipar se tratan como
  terminales; el manejo de errores se endureció en Chat, Monitor, Launcher,
  Benchmark, Reports, App y SpeakButton (nuevas keys i18n).
- **Chat: la lista de modelos del endpoint ahora va por proxy del backend**
  (E4): el navegador no puede llamar `/v1/models` directo a un endpoint
  ajeno (CORS), así que Chat hace `GET /api/chat/endpoint-models?url=...`; el
  backend valida la URL (solo http/https), aplica timeout de 3s y devuelve
  los ids de modelos.
- **Launcher: parada ordenada de llama-server** (E6): `stop()` ahora envía
  primero `POST /exit` (shutdown ordenado, unload del modelo) y espera un
  grace period antes de caer a terminate/kill — en Windows `terminate()` es
  un kill inmediato que podía saltarse el unload.
- **Chat: el debounce del autosave mantiene identidad estable** (E8):
  `scheduleSave` lee `open`/`search` por referencia (deps `[save, load]`), de
  modo que `onFinish` del chat ya no reprograma el debounce en cada cambio de
  open/search y el recargo de lista tras guardar usa los valores actuales.
- **Árbol de conversaciones: `getPath` construye el índice de hijos una
  vez** (E3): el Map `kidsOf` hace cada salto del camino O(1) en vez de
  rescanear el array (O(n) por salto en árboles profundos); mismo resultado,
  incluido el fallback al último hijo creado. Con test unitario nuevo.
- **Arranque: silenciado el warning de deprecation de
  `WindowsProactorEventLoopPolicy`** (E11) y la llamada se salta en Python
  ≥3.15, donde el selector ya soporta subprocess.
- **Monitor: la lluvia de matriz siempre se anima** — `prefers-reduced-motion`
  ya no congela el efecto de fondo.

### Docs
- **Auditoría de seguridad (SEC-1)**: reporte completo con secciones a–e
  (red/telemetría, backend, secrets/SSRF, XSS de frontend, errores
  funcionales).
- **Checklist de release** (`docs/RELEASE-CHECKLIST.md` + `.es.md`): el
  procedimiento completo de release — bump de versión en 6 archivos juntos,
  tag/push, build (sidecar + NSIS desde la raíz del repo con override
  mínimo), `latest.json`, sync público, GitHub Release no-prerelease,
  verificación — más los gotchas aprendidos. Enlazado desde la sección de
  versionado del README.
- **Export público OSS**: el reporte SEC-1 está redactado en el repo público
  (nombres de ramas internas y detalle de errores funcionales movidos a un
  anexo privado), la ruta del intérprete del checklist se generalizó y se
  agregó una nota de arquitectura CUDA a los README públicos.

### Build / dependencias
- Tauri 2.12.0 → 2.12.1, tauri-build 2.7.0 → 2.7.1.
- source-map-js 1.2.1 → 1.2.2 (GHSA-68fv-2mgg-jv7q).

## [0.7.7-beta] — 2026-10-05

### Añadido
- **Monitor: gráficas acumuladas de cache hit rate y MTP acceptance** (B5):
  dos métricas persistidas nuevas (`llm.cache_hit_pct_total`,
  `llm.spec_accept_pct_total`) calculadas desde los contadores `/metrics` de
  llama-server, mostradas como cuarta gráfica.
- **Launcher: parámetro `--n-cpu-moe`** (F2): offload de expertos MoE a CPU
  vía `--n-cpu-moe` de llama-server; el probe del binario lo descarta en
  builds viejas que no conocen el flag.
- **Botones Browse nativos** (PUB-3): selector de archivos/carpeta (diálogo
  Tauri) para las rutas de los binarios de backend, los directorios de
  modelos y los archivos GGUF/draft/mmproj/LORA; en modo navegador cae a
  entrada manual.

### Cambiado
- **Nombre de display unificado a "GlyvexAI Suite"** (sin espacio) en el
  título de ventana, onboarding y diálogo Acerca de; el ejecutable ahora es
  `glyvexai.exe`. La identidad del instalador NSIS se mantiene como
  `"Glyvex AI Suite"` (con espacio, carpeta "Glyvex-AI-Suite") para que los
  upgrades in-place desde 0.7.6 sigan funcionando — ver Corregido.
- **Ollama ya no preselecciona `/usr/bin/ollama`** (PUB-4): el default ahora
  queda vacío en Windows y el launcher resuelve `ollama` desde PATH.

### Corregido (re-release 2026-10-06, misma versión — assets reemplazados)
- **El cambio de nombre rompía el upgrade in-place de NSIS**: el build
  inicial de 0.7.7-beta renombró la identidad del instalador ("Glyvex AI
  Suite" → "GlyvexAI Suite"), lo que mueve el directorio de instalación por
  defecto de NSIS y la key de desinstalación del registro, de modo que el
  updater pasivo no encontraba la instalación 0.7.6 y colocaba 0.7.7
  lado a lado. `productName` revertido a "Glyvex AI Suite" y
  `startMenuFolder` a "Glyvex-AI-Suite"; el branding "GlyvexAI Suite" se
  mantiene en el título de ventana y en la UI.
- **Crash por chunks stale tras un update**: un `errorElement` del router
  (`ChunkReloadError`) detecta "Failed to fetch dynamically imported module"
  (chunks hasheados en 404 cuando una instancia vieja sirve los assets de la
  build anterior) y hace un hard reload único con guarda en vez de mostrar
  una página rota.

## [0.7.6-beta] — 2026-10-05

### Cambiado
- **Fuente de marca: Glyvex Sans (variable, wght 100-900)** — reemplaza a
  Exo 2 en toda la UI. Misma base de Exo 2 con glifos de marca (rombos) en
  `i`, `j`, `0`, `o` y `X`, manteniendo el look mientras cada carácter lleva
  la marca.
- **Tipografía 100% local**: Exo 2, JetBrains Mono y Glyvex Sans viajan como
  WOFF2 self-hosted dentro de la app — cero peticiones a Google Fonts,
  funciona sin conexión.

### Corregido
- Activos muertos de Exo 2 fuera de `frontend/public/fonts/` (los sustituye
  la fuente de marca; una copia de referencia sigue en `assets/brand/fonts/`).

## [0.7.5-beta] — 2026-10-05

### Corregido
- **Auto-update: el updater ahora apunta al repo público** (`Glyvex-Group-AI-Suite-Open-Source`). El endpoint y la URL de descarga de `latest.json` seguían refiriendo al repo privado de origen, así que las instalaciones de la release pública nunca podían encontrar ni descargar una actualización.
- **Los archivos de versión ya no se desfasan** (PUB-7): `frontend/package.json`, `src-tauri/Cargo.toml` y ambos lockfiles ahora llevan 0.7.5-beta junto con `APP_VERSION` y `tauri.conf.json` (se habían quedado en 0.7.1-beta).

## [0.7.4-beta] — 2026-10-04

### Cambiado
- **Runtime embebido: pin llama.cpp b11146 → b11349**: superficie de flags idéntica (329 long-flags, 0 agregados / 0 removidos, verificado contra el `--help` de ambos binarios); trae mejoras de CPU para k-quants, carga de modelo más rápida y correcciones de seguridad (BoringSSL, cpp-httplib, overflow GGUF).
- **Runtime: el update de pin ya no deja la build anterior huérfana**: al descargar el pin nuevo se eliminan las builds gestionadas previas (`llama.cpp-*`) para no duplicar el disco (~700 MB); `keep_previous=True` las conserva (base del rollback, feature empresarial — ver PENDIENTES).

### Corregido
- **Versión unificada en 0.7.1-beta**: `APP_VERSION` (`/api/health`,
  `/api/info`), `frontend/package.json` y `src-tauri/Cargo.toml` seguían en
  0.6.0 mientras el instalador ya era 0.7.1-beta.
- **Pie de la app**: "Todos los derechos reservados" contradecía la licencia
  Apache 2.0; ahora dice "© Glyvex Group · Apache 2.0".
- **i18n**: el estado del encabezado ("Sin modelo activo"), los rótulos de
  Backends en Config, Power/Clock del Monitor y 3 errores del Launcher
  estaban fijos en un idioma; ahora pasan por los locales EN/ES.
- **Config**: los ejemplos de ruta siguen al SO (rutas Windows en Windows) y
  ya no muestran una ruta personal.
- **Monitor**: el badge de alerta dice qué lo disparó (temperatura o VRAM) y
  explica los umbrales en el tooltip; "GPU NVIDIA no detectada" respeta el
  idioma de la UI.
- **Chat**: el selector de modelo muestra el nombre del archivo en vez de la
  ruta completa (que queda en el tooltip).
- `SyntaxWarning` por una secuencia de escape en el docstring de `paths.py`.

### Documentación
- README EN/ES: sección **Descarga** con link al instalador, badges de CI y
  release, sección de **voz** (STT whisper.cpp / faster-whisper / navegador y
  TTS Kokoro / Piper / SAPI), instalador NSIS (no MSI), cantidad de tests.
- `docs/speech-to-text.md` reescrito: cubría solo faster-whisper y decía que no
  había TTS.
- QUICKSTART con `git clone` y atajo al instalador; SECURITY soporta 0.7.x.

### CI
- El job de frontend corre en Node 20 y 22 y ejecuta los tests de vitest.

## [0.7.1-beta] — 2026-09-30

### Corregido
- **TTS**: la reproducción vuelve al elemento `<audio>` (el rewrite a WebAudio
  dejaba el audio mudo en algunos entornos Chrome/Edge/WebView2). Un fallo de
  reproducción o autoplay se muestra ahora en un aviso, en vez de silencio o
  botón atascado.
- **TTS**: cache de WAV en el backend (LRU 32): re-escuchar la misma respuesta
  es instantáneo y no resintetiza.
- **Config**: la detección de Web Search / STT / TTS en Opciones ya no tarda
  30-45 s (caché TTL 60 s por firma de config; el botón "Comprobar" fuerza el
  re-probe).
- **Chat**: los últimos 5 endpoints personalizados se persisten (localStorage)
  y aparecen en el selector para no volver a tipear la URL.

## [0.7.0-beta] — 2026-09-30

### Agregado
- **TTS neuronal (Piper + Kokoro) empaquetado en el sidecar**: la cadena
  neural (piper, kokoro-onnx, onnxruntime, espeak-ng) ahora viaja dentro del
  `glyvex-backend` (Fase 1b del empaquetado Tauri). Voces y modelo se descargan
  en Ajustes → TTS; el motor `auto` elige Kokoro → Piper → SAPI según qué esté
  listo.
- **Pantalla de provisión — paso TTS**: además del check de voces SAPI, un
  puntero directo para configurar el TTS neuronal en Ajustes.

### Cambiado
- **Bumps de dependencias**: uvicorn 0.54, sqlalchemy 2.1.1, nvidia-ml-py
  13.615.71 (backend) y vite 8.3.1 (frontend).
- **Piso de numpy 2.2** en `requirements.txt`: el 2.5 exigía Python >=3.12 y
  rompía la install del job de CI 3.11.

### Corregido
- **CI en Linux**: 3 tests asumían Windows (status STT/TTS) y ahora fuerzan la
  plataforma vía monkeypatch; la suite pasa en 3.11 y 3.12.

## [0.6.3-beta] — 2026-09-28

### Agregado
- **Empaquetado nativo Windows (Tauri 2 + NSIS)** per-user (sin UAC):
  bootstrapper de WebView2 (auto-download en Win10 antiguos), branding del
  wizard (header 150x57 + sidebar 164x314), shortcut en Inicio → "Glyvex".
- **Ciclo de vida del sidecar**: la app arranca `glyvex-backend` (PyInstaller),
  health-check con auto-reintento, kill al cerrar la ventana, y overlay
  splash/error con botón Reintentar en la UI.
- **Origen SPA estable (7981)**: el release arranca siempre en 7981 (con
  fallback secuencial 7982…7990 solo si está ocupado); la SPA la sirve el
  backend con rutas relativas `/api/...`.
- **Arranque `--provision`**: la app abre directo en la pantalla de
  provisión.
- **Pantalla de provisión (T5.3)**: 3 pasos — runtime llama.cpp (obligatorio),
  STT whisper.cpp + modelo base, TTS (check de voces SAPI) — con progreso
  real de las descargas, reintentos y "Entrar a la app".
- **STT whisper.cpp (nativo)**: runtime descargable (binario + modelo
  ggml-base), dictado del micrófono a WAV 16 kHz y selector de motor
  (auto / navegador / whisper.cpp / faster-whisper) en Opciones.
- **TTS SAPI (local de Windows)**: botón "escuchar" en las respuestas del
  chat y sección en Opciones con estado, activar/desactivar, voz y velocidad.
- **Idioma de transcripción unificado**: un solo selector para todos los
  motores (automático / es / en / pt / fr / de / it) en Opciones.
- **Paneles colapsables** en Launcher (los 11, incluidos Opciones básicas y
  Avanzadas) y Monitor (GPU, CPU, RAM, Historial, LLM Server, Procesos):
  header clicable, estado por panel persistido (localStorage).

### Corregido
- **Descarga de modelo STT en Opciones**: el crash `Cannot read properties
  of null (reading 'aborted')` cortaba el progreso en la UI (la descarga
  seguía en el backend y el reintento caía en "ya hay una descarga en
  curso"); ahora el stream se lee con signal válido y la pantalla se
  refresca sola hasta que el modelo queda listo.
- **Mensaje de faster-whisper en la app empaquetada**: antes mandaba a
  `pip install` (no aplica al bundle); ahora el estado STT reporta
  `packaged` y la UI deja de mostrar la tarjeta de advertencia de ese motor
  con motor `auto` (y lo ofrece deshabilitado en el selector), porque en el
  bundle nunca se puede instalar.
- **Idioma heredado en STT local**: whisper.cpp y faster-whisper ignoraban
  `stt.language` y transcribían en inglés (el default de los motores); ahora
  lo heredan salvo override explícito.
- **host/port en templates**: el puerto configurado se perdía al
  guardar/editar un template (faltaban esos campos en `TEMPLATE_FIELDS`).
- **App empaquetada: tema/opciones no persistían** (PERS-1): el backend
  release pedía un puerto libre aleatorio al SO, el `localStorage` era por
  origen y cada arranque caía en uno distinto; ahora el release arranca
  siempre en 7981 (con fallback secuencial 7982…7990 si está ocupado) y la
  persistencia sobrevive al cierre/abrir de la app.
- **App empaquetada: `ERR_CONNECTION_REFUSED` / pantalla de error al
  abrir**: el shell Tauri redirigía a la SPA antes de que el backend
  escuchara (race de bootstrap); ahora el shell emite el estado del sidecar
  por eventos (con heartbeat de 5 s) y la UI redirige solo cuando el
  health-check pasa, con fallback a recargar a los 180 s.
- **Launcher: "build desconocida" con llama.cpp b11146**: el probe de
  `--version` leía solo la primera línea (que en esa build es un log de
  inicialización sin número); ahora recorre todas las líneas hasta
  encontrar el build.
- **Config → Runtime → Reinstalar: aviso falso "Windows-only"**: el
  endpoint de reset no devolvía `platform` (solo lo devolvía el de status);
  ahora el reset incluye la plataforma y la UI muestra la pantalla de
  descarga correcta.
- **STT: fallback automático a faster-whisper**: con el motor `auto` y el
  runtime whisper.cpp no disponible, antes quedaba sin transcripción;
  ahora cae a faster-whisper si está instalado (y la UI empaquetada no
  ofrece ese motor, ya que en el bundle no se puede instalar).
- **Ventanas CMD parpadeantes al abrir el Launcher y al lanzar modelos**:
  los hijos de consola (probe de `--help`/`--version` del launcher y
  whisper-cli, arranque de llama-server) se crean ahora sin ventana
  (`CREATE_NO_WINDOW` en Windows).

### Cambiado
- **Layout responsive**: max-w de la app 1600 px (2100 en ruta Launcher),
  sidebar 360 px en 2xl+ y drawer de historial 360 px (antes se cortaba en
  pantallas de 1280 px).

### Baseline
- Suite completa: **471 tests en verde**; build de producción OK; instalador
  NSIS verificado en máquina (install silencioso → sidecar → SPA → shortcut),
  re-empaquetado 2026-09-28 con los fixes de arriba validado en el exe.

## [0.6.2-beta] — 2026-09-26

### Cambiado
- **Migración mayor de dependencias del frontend** (una rama por
  librería, build y tests en verde en cada paso):
  | Dependencia | Antes | Después |
  |---|---|---|
  | `react` / `react-dom` | ^18.3.0 | ^19.3.0 |
  | `lucide-react` | ^0.400.0 | ^1.47.0 |
  | `react-markdown` | ^9.0.1 | ^10.1.0 |
  | `recharts` | ^2.12.0 | ^3.10.0 |
- **lucide-react 1.x** eliminó los iconos de marca: el ícono `Github` del
  footer pasó a `ExternalLink` (`frontend/src/App.jsx`).

### Baseline
- Suite completa: **358 tests en verde**; build de producción OK; smoke
  manual de las 6 vistas.

## [0.6.1-beta1] — 2026-09-26

### Agregado
- **Branding del instalador MSI v3**: banner del wizard (sobrescribe el
  default de WixUI), imagen personalizada en el ExitDialog e **ícono
  molécula** en wizard, Panel de Control (`ProductIcon`) y
  `ARPPRODUCTICON`.
- Instalador **per-user** para Windows x64 (sin UAC): la data de la app
  vive en `%LOCALAPPDATA%\Glyvex-AI-Suite\data`, independiente del
  directorio de instalación.

## [0.6.0] — 2026-09-25

### Agregado
- **Sistema de temas (5)**: carbon (textura fibra), metallic (por
  superficie + textura metal) y matrix (lluvia digital en canvas), más el
  modo claro rediseñado a **lavanda**. Ciclo desde el botón de paleta del
  header o desde Config; texturas generadas por código (sin licencias de
  terceros).
- **Runtime embebido b11146 (llama.cpp v0.5.0)**: bump del pin b11009
  (sha256 + feature-detect por probe).
- **Packaging MSI WiX per-user** (`build.ps1 -MakeInstaller`): wizard,
  atajos y upgrade; sidecar PyInstaller sin consola; bundle recortado
  **143.6→88 MB** (excluye gguf/numpy y recorta babel locale-data).
- **`GLYVEX_NO_BROWSER`**: el bundle FROZEN no abre el navegador solo.
- **requires-python >= 3.11** declarado (pyproject + test de guarda).

### Cambiado
- **Floors de dependencias** (pip) a versiones probadas +
  `react-router-dom` 7.18.4.
- Empaquetado: Nuitka eliminado — la decisión fue PyInstaller (T-2).
- Ícono Glyvex en el exe y el MSI (wxs Icon + WixUI_Banner).
- Paleta light: tokens de contraste y fondo gris suave; temperatura en
  recuadro de estado con tokens `-800` legibles en modo claro.

### Corregido
- MSI: fila `WIXUI_INSTALLDIR` faltante (error 2819) y `WIXUI_INSTALLDIR`
  apuntando a `APPDIR` (error 2343, ERROR_BAD_PATH).
- **TDP toggle**: se restaura desde el estado real de la GPU al cargar.
- **fit toggle**: ON ahora envía `fit=true` en el payload.
- Selector de tema de Config aplica el tema al instante.

### Baseline
- Suite completa: **356 tests en verde**.

## [0.5.0] — 2026-09-22

### Agregado
- **Runtime de inferencia embebido**: en Windows la suite descarga su propia
  build probada de llama.cpp (pin **b11009**), verificada por **sha256**,
  sin instalar nada aparte. Split en 2 niveles: **motor base** (~19 MB,
  corre en cualquier hardware) + **aceleración NVIDIA** (~531 MB, CUDA
  13.4), elegida por familia de GPU detectada (`nvidia|amd|intel|cpu`).
  Download en 2 etapas con progreso por SSE; si la aceleración falla,
  degrada a CPU (estado "degradado"), nunca es error. Fuentes con
  preferencia: asset propio de la suite (release v0.5.0 del repo open
  source) → build oficial de ggml-org/llama.cpp (fallback).
- **Cascada de binario al lanzar**: `binary_path` (modo experto) gana
  siempre → runtime gestionado si está `ready` → si no, el launch se
  rechaza con `runtime_missing` y la UI ofrece descargarlo.
- **API runtime**: `GET /api/runtime/status` (GPU + familia, estado,
  versión), `POST /api/runtime/download` (SSE con progreso),
  `POST /api/runtime/reset`.
- **UI runtime**: paso "Descargar runtime" en el onboarding (GPU
  detectada, tamaño estimado por familia, progreso, estados), card
  "Runtime" en Config (estado, reinstalar) y chip de runtime en el
  Launcher. En Windows el motor base se ofrece a toda la GPU; AMD/Intel
  corren en CPU con nota "la aceleración llega próximamente".
- **M5 — Monitor: control TDP** (power limit) de la GPU en la tarjeta
  GPU (nvidia-ml-py).
- **Footer** con link al repo público de GitHub (OSS Apache 2.0).
- i18n ES/EN completo para las vistas nuevas de runtime.

### Cambiado
- **Dependencias**: `pynvml` (deprecated) reemplazado por `nvidia-ml-py`
  (lib oficial de NVIDIA).
- Los archives del runtime se resuelven desde la release del repo open
  source público (`Glyvex-Group-AI-Suite-Open-Source`).

### Tests
- Nuevo test suite del runtime: núcleo `runtime.py` (download verificado
  contra server fake, extract, estados, cascada de fuentes), API
  (status/download SSE/reset) y cascada del launcher. Suite completa:
  **356 tests en verde**.

## [0.4.3] — 2026-09-21

### Agregado
- **A3 — i18n ES/EN**: react-i18next con selector de idioma en la UI
  (default español). Cubre Launcher, Chat, Monitor, Benchmark, Reports y
  Config (706 keys por idioma); nombres y descripciones de sets de
  benchmark bilingües (fallback al JSON); `frontend/package-lock.json`
  versionado para installs reproducibles.
- **P8 — Referencia de flags**: `docs/LAUNCH-FLAGS.md` (EN) +
  `docs/LAUNCH-FLAGS.es.md` (ES) — ~45 flags en 14 grupos (qué hace,
  impacto, default de la app, cuándo cambiarlo); etiquetas oficiales por
  flag en la UI del Launcher vía el probe (`flag_help`).
- **Docs (P7)**: índice central "Documentación" en README (EN/ES),
  `docs/QUICKSTART.md`, `docs/ARQUITECTURA.md`, `docs/PRIVACIDAD.md`,
  plantillas `.github` (issue bug/feature, config, PR template) y
  `CONTRIBUTORS.md` + up-for-grabs en `CONTRIBUTING.md`.
- **Dependabot**: `.github/dependabot.yml` (pip + npm, semanal, tope de 10
  PRs abiertas por ecosistema).

### Corregido
- **K3**: race de persistencia del benchmark — el status final
  (completed/error) se guarda en la DB antes de exponerlo en memoria.
- **`--fit` toggle**: OFF ahora emite `--fit off` en vez de omitir el flag
  (que dejaba el default `on` de la build).

### Baseline
- 297 tests en verde.


## [0.4.2] — 2026-09-20

### Corregido
- **Thinking/reasoning por flag nativo** (D8): `thinking_enabled` ahora se
  cablea con `--reasoning on|off` en vez del kwarg `enable_thinking` en
  `--chat-template-kwargs`, deprecado en llama.cpp (warning en el log del
  server). `budget_tokens` pasa a `--reasoning-budget` nativo (solo con
  thinking on y si `reasoning_budget` no está explícito, que tiene
  prioridad); se eliminó el kwarg `thinking_budget` (no-op en templates
  como Qwen3).

### Actualizado
- `docs/TROUBLESHOOTING.md`: caso "contexto excedido" alineado al código
  real (aviso previo de la UI, chequeo `prompt + max_tokens > n_ctx`,
  default de `max_tokens` 4096 y fix "bajar max_tokens").

### Baseline
- 297 tests en verde.


## [0.4.1] — 2026-09-20

### Agregado
- **README público bilingue**: `README.md` en inglés (principal, el que
  renderiza GitHub) + `README.es.md` en español, con línea de idiomas en
  ambos.
- **Docs nuevas**: `docs/modulos.md` (detalle técnico M0–M8),
  `docs/launcher-params.md` (referencia de parámetros de lanzamiento),
  `docs/TROUBLESHOOTING.md` (problemas frecuentes verificados contra el
  source de llama.cpp), `CONTRIBUTING.md` y `screenshots/` (10 capturas en
  el README).
- Mejoras al README: requisitos (NVIDIA/CPU-only, faster-whisper), seguridad
  (exposición de red opt-in), sección Docs, 296 tests.

### Corregido
- Datos desactualizados del README (tests, versionado, hardware).


### Agregado
- **Licencia Apache 2.0** (Glyvex Group): LICENSE oficial + READMEs.
- **P1.5 — Toggles por flag**: 17 toggles por grupo en el Launcher
  (campo `None` = flag no se emite = default de la build), **modo
  automático** (comando estricto: solo modelo + puerto), **ayuda oficial
  por flag** (`_parse_flag_help` + `flag_help` en probe y `/backend-info`),
  `n_ubatch` con toggle, snapshot de toggles y modo automático en
  templates.
- **Build 11009**: `--load-mode` (reemplaza a `--mlock`/`--no-mmap`),
  jinja bidireccional, **Tier 1 VRAM** (`--fit`, `--fit-target`) y
  **Tier 2 reasoning** (`--reasoning-effort`, `--reasoning-budget`,
  `--no-reasoning-preserve`).
- **Compat build 11003**: probe de capacidades del binario (lee `--help`
  y descarta flags desconocidos con warning), filtrado de flags, preview
  del comando de lanzamiento (`/preview-command` + `/backend-info`),
  `--ctx-checkpoints`/`--checkpoint-min-step`, `--cache-ram`,
  `--kv-unified` (+46 tests).
- **Estimador de VRAM** (B6) + parser GGUF blob-based y metadata cacheada.
- **Thinking-aware**: detección de `enable_thinking` por `chat_template`
  del header GGUF y porte del kwarg en comando, preview y UI.
- **Multiinstancia**: `GLYVEX_DATA_DIR` por instancia, CORS por env var,
  scripts multi-puerto y aviso de puerto ocupado.
- Limpieza de procesos muertos en Monitor: selector acotado, purga del
  histórico de procesos cortos y buffers liberados de memoria.

### Corregido
- **SSRF**: cada redirección de `fetch_url` se valida contra hosts
  privados.
- Benchmark: DELETE ya no cancela un run terminado — espera la
  persistencia final.
- Launcher: prellena el nombre al elegir template y bloquea la
  sobrescritura de templates predefinidos.
- `AGENTS.md` deja de versionarse (documentación local).

### Baseline
- 296 tests en verde.

## [0.3.1] — 2026-09-17

### Agregado
- **Métricas visibles y exportación Prometheus/InfluxDB** (A1/T4b).
- **Chat — convención de nombres de archivos**: parseo de
  `lenguaje:nombre.ext` en fences de código + botón de descarga en
  CodeBlock (transform `rehypeFilename` antes de `rehype-highlight`).
- **Chat — adjuntos bidireccionales**: toggle de convención, preview con
  object URLs, miniaturas de archivos no enviados, picker sin filtro.
- **LLM**: última tg medida con antigüedad en la tira de vitales/Monitor
  + aviso de fallos de `/slots` solo al cambiar.

### Corregido
- Chat: los bytes de imagen se guardan siempre (aunque el modelo no tenga
  visión) + normalización HEIC/AVIF/TIFF a PNG.

## [0.3.0] — 2026-09-15

### Agregado
- **Contexto actual desde `/slots`**: en builds actuales
  `kv_cache_tokens` fue removido del endpoint `/metrics`; el uso de
  contexto ahora sale de la suma de secuencias de los slots
  (`slots_total`/`slots_busy`, en slot ocioso conserva la última
  conversación), con fallback a `kv_cache_tokens` en builds viejas.

### Corregido
- Topes por `process_id` en `llm_metrics` y rotación por tamaño de
  `data/logs`.
- `useLlmStream` compartido con reconexión + selección estable en
  Monitor.

## [0.2.1] — 2026-09-15

### Agregado
- **Monitor**: datos en vivo del LLM por WebSocket + cola de los últimos
  5 minutos.

### Corregido
- Launcher: ya no pasa `--log-file` a llama-server (los logs los gestiona
  la app).
- `llm_metrics`: compatibilidad con builds actuales de llama-server.
- Launcher: colapsa las líneas "slots idle" repetidas en el log.

## [0.2.0] — 2026-09-15

Primer release versionado: suite completa M0–M8.

- **M0** Skeleton FastAPI + React, config persistida con dot-notation.
- **M1** Inventario: scan de `model_dirs`, metadata GGUF, módulos
  embebidos (MTP/visión), agrupación por carpeta, tags.
- **M2** Launcher: `llama-server`/Ollama/LM Studio, templates de
  hardware, logs en vivo por WS, MTP/NextN, stop/restart limpios.
- **M3** Chat: streaming SSE, razonamiento separado, métricas en vivo,
  árbol de conversaciones en SQLite, adjuntos, tool calling, voz a texto.
- **M4** Benchmark: 58 prompts en 6 categorías + sets propios, scoring,
  reportes HTML, historial y comparación.
- **M5** Monitor: GPU/CPU/RAM en vivo + histórico persistente con
  retención configurable.
- **M6** Integración: widget de estado en navbar, toasts, shortcuts,
  onboarding.
- **M7** Base de datos: SQLite async (WAL), conversaciones, benchmarks,
  templates, sets.
- **M8** Vitales del LLM server desde `/metrics` (t/s, contexto, caché,
  % de aceptación MTP), en la tira del Launcher y sección LLM Server del
  Monitor.