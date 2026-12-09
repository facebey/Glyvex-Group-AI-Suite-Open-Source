# Modelos verificados

> **Idioma:** [English](models-verified.md)

Modelos que han sido **probados en hardware real** con la Suite (corridas de
estabilidad, memory breakdown y benchmarks M4) y para los que existe una
configuración de lanzamiento recomendada. Este documento es el registro: cada
entrada dice exactamente qué se verificó, en qué hardware y con qué build del
runtime.

Por qué existe: una familia de modelos no se "prueba" en su conjunto — lo que
se prueba es un **modelo + cuantización + configuración + hardware**. Si estás
por descargar una cuantización y querés saber si está probada con la Suite,
chequeá primero acá.

## Niveles

| Nivel | Significa |
|---|---|
| **Verificado** | Corrió sesiones de estabilidad (chat, tools, contexto largo) sin caídas, con el desglose de memoria registrado. |
| **Optimizado** | Verificado **y** ajustado: configuración de lanzamiento con resultados medidos (benchmarks M4) y recomendaciones documentadas. |
| **Candidato** | Instalado en el entorno de referencia pero sin registro de verificación. No tiene ningún claim. |

Las entradas son append-only: una entrada nunca se borra, solo se actualiza con
nueva información. Cada entrada declara el build del runtime con el que se
verificó; tras un bump de versión del runtime, las entradas afectadas se
revalidan antes de seguir figurando como vigentes.

## Verificados y optimizados

| Modelo | Cuantización (probada) | Hardware | Runtime | Notas |
|---|---|---|---|---|
| Gemma 4 26B A4B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` + assistant MTP adjunto + visión `mmproj-F16` | NVIDIA RTX 3090 24 GB | llama.cpp b13019 | Chat, visión y tools; FlashAttention activo; draft MTP (`--spec-type draft-mtp`); offload total de capas. El registro de contexto largo a 131.072 ctx proviene de la corrida b12359; la revalidación b13019 cubre chat/visión/tools/MTP hasta 16k ctx (ver entrada) |
| Qwen3-Coder-30B-A3B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` | NVIDIA RTX 3090 24 GB | llama.cpp b13019 | Modelo orientado a programación; medido frente a un denso de 27B con el protocolo M4 de la Suite; KV cache `q8_0`; revalidado en b13019 con A/B en el mismo equipo (ver entrada) |
| Qwen3-1.7B | Unsloth Dynamic `UD-Q4_K_XL` | RTX 3090 24 GB y CPU pura | llama.cpp b13019 | Modelo utilitario liviano: chat rápido en CPU y pruebas de humo de todo el pipeline |

### Estado: revalidación en b13019 (completada 2026-12-05)

El pin del runtime en esta rama pasó de b12359 a **b13019**. El QA en vivo se
corrió el 2026-12-05 en la instancia Testing (RTX 3090, flavor CUDA 13.5):

- **Descarga end-to-end**: assets base + cuda-13.5 + cudart de b13019 por
  `/api/runtime/download`, verificados sha256 a sha256; los 14 hashes del
  catálogo coinciden con los digests de la API de releases de GitHub. La build
  b12359 queda instalada como rollback.
- **Gate del launcher, sin regresiones**: el `preview-command` en los casos más
  exigentes (Qwen4 `draft-mtp` + `--mmproj` + `--fit on`; Qwen3-1.7B
  CPU-only) emite el comando completo con **cero flags descartados** en b13019.
- **Qwen3-1.7B `UD-Q4_K_XL` en CPU pura**: revalidado — lanzamiento por la app
  con `gpu_mode=cpu_only`, chat coherente, decode 11,7 t/s. GPU intacta. La
  entrada de abajo lleva el registro.
- **Qwen4-35B-A3B `UD-IQ4_XS`** — primer ciclo completo con el runtime
  gestionado: 42/42 capas en GPU (19,2 GB) con el tensor PLE de 11 GB en
  lazy-read de CPU; chat, visión (`mmproj-BF16`) y un A/B limpio de
  `draft-mtp` sobre `n_draft` 1/3/5 pasaron todos. Entrada nueva más abajo —
  incluye el **floor b12969** que exige la arquitectura `qwen4`.
- **Ruta Vulkan (fuera de la Suite)**: el asset oficial `bin-win-vulkan` de
  b13019 (sha256 coincide con el catálogo) carga Agents-A1 4B 33/33 capas en
  Vulkan con el codificador de visión en el mismo dispositivo (visión
  respondió correctamente, 94 t/s). El catálogo de la Suite mapea
  `vulkan`/`rocm` solo a la familia AMD — por diseño. La optimización del
  codificador de visión RDNA3/4 que trae este bump (b13017) todavía necesita
  su medición de delta en la **RX 7600** del tester de referencia antes de
  afirmar ninguna ganancia AMD.

- **Ciclo de estabilidad/benchmark de Gemma 4 26B A4B y Qwen3-Coder-30B-A3B**:
  completado el 2026-12-05. A/B con llama-bench b12359 vs b13019 en el mismo
  equipo y flags (2 corridas cada uno) más un ciclo in-app completo por la API
  de launcher de la instancia Testing (lanzamiento con la configuración
  guardada del modelo — Gemma con `--mmproj` + `draft-mtp` +
  `--spec-draft-n-max 1`, Coder con defaults — gate de health, probes de
  visión/tools/código y stop limpio). Ambos pasaron sin regresiones
  funcionales; los números por modelo están en sus entradas de abajo.
  Hallazgo lateral: b13019 eliminó el flag `-ng`/`--n-guess`; la Suite ya usa
  `--spec-draft-n-max`, sin impacto.

Pendiente abierto para este bump: el delta de visión RDNA3/4 (b13017) en la
**RX 7600** quedó externalizado a la validación comunitaria (issue #161
abierto y fijado, con kit de prueba b13019 publicado); no se afirma ninguna
ganancia AMD hasta que lleguen esos reportes. El registro NIAH a 131k ctx de
Gemma sigue siendo la corrida b12359 — no se repitió a 131k con b13019 en este
ciclo.

### Estado: revalidación en b12359 (completada 2026-11-27)

El pin del runtime pasó de b11827 a **b12359**. La revalidación parcial del
2026-11-13 en la máquina de desarrollo (RTX 3090) quedó en
`Files/Docs/design/runtime-bump-b11827-v1.0.0-analisis.md` §10:

- **Gate del launcher, sin regresiones**: el probe + filtro de flags emite los
  mismos comandos default y de spec en ambas builds (cero descartes). El único
  flag removido por upstream en b12359 (`--defrag-thold`) ya no es emitido por
  la Suite.
- **Qwen3-Coder-30B-A3B `UD-Q4_K_XL`**: A/B full-GPU con metodología pareja —
  igual o levemente mejor en b12359 (pp 3435 t/s, decode 154.3 t/s a ctx
  65536). Revalidado para esta build.
- **Control denso Qwen3.8-27B** (no es entrada del registro): carga −20%,
  pp/decode iguales o mejores; los modos spec MTP y DFlash2 funcionan.
- **Sidecars mtmd** (mmproj de Gemma 4 26B-A4B y de Qwen3.8-27B): cargan OK en
  b12359 — el endurecimiento de visión 1.0.0 no los rompe.

El 2026-11-27 se completó el **ciclo completo de estabilidad/benchmark** de las
dos entradas restantes en la RTX 3090 (instancia Testing, build b12359 CUDA
piniada; evidencia cruda en
`Files/Docs/design/mv1-revalidation-b12359/EVIDENCIA-MV1-B12359.md`):

- **Gemma 4 26B A4B `UD-Q4_K_XL` + assistant MTP + `mmproj-F16`**: lanzado por
  la app a ctx 131.072 (31/31 capas en GPU, KV `q8_0` 1.360 MiB, 21,1 GB de
  VRAM, carga 22,7 s). Coherencia multi-turno, un round-trip completo de
  tools, una sesión de visión sobre una captura real y una prueba NIAH
  sintética de documento largo con **94.807 tokens de prompt** (dos needles al
  12% y 50% — ambos recuperados) pasaron todos durante >25 min de uptime
  continuo sin errores. El MTP con el assistant oficial adjunto funciona igual
  que en b11827: aceptación por tarea hasta 0,89 / largo medio de draft 3,66;
  decode 43–57 t/s en generaciones largas (108 t/s agregados en cortas).
- **Qwen3-1.7B `UD-Q4_K_XL` en CPU pura**: lanzado por la app en modo CPU-only
  (carga 5 s), chat coherente y smoke de tools pasaron; decode CPU medido
  12,1 t/s (16 hilos). GPU intacta.
- **A/B de KV `f8_e4m3` vs `q8_0`** (ítem abierto del §7, harness aislado sobre
  Gemma 26B, workload idéntico, sin spec): `f8_e4m3` medido **estrictamente
  mejor en todo** — KV 1.280 vs 1.360 MiB a 131k (−5,9%), carga −12%,
  pp 3483 vs 3386 t/s (+2,9%), decode 70,7 vs 67,2 t/s (+5,3%) — con la
  prueba NIAH respondiendo igual. b12359 agregó `f8_e4m3-f8_e4m3` a la lista
  de quants de FlashAttention, así que FA lo acepta. Salvedades: corrida
  única con sonda sintética; no se adopta como default. Para exponerlo en la
  app primero el enum del backend (`CacheType`) y la `FA_KV_WHITELIST` de
  `launcher.py` deberían aceptar `f8_e4m3` (hoy no lo hacen).

### Gemma 4 26B A4B — `UD-Q4_K_XL` (verificado, optimizado)

- **Archivos probados**: `gemma-4-26B-A4B-it-UD-Q4_K_XL.gguf` (≈15,8 GiB,
  5.39 BPW), assistant MTP adjunto `mtp-gemma-4-26B-A4B-it.gguf` (≈440 MB) y
  codificador de visión `mmproj-F16.gguf` (≈1,1 GiB). El escáner de la Suite
  (M1) detecta el par MTP/mmproj y lo agrupa con el modelo base automáticamente.
- **Configuración probada**: `-fa on` con KV cache `q8_0`; offload a GPU hasta
  donde permite el cálculo de fit (M6) — llegó a 31/31 capas offloaded;
  `-c 131072`; decodificación especulativa con el assistant oficial adjunto
  (`--spec-type draft-mtp`).
- **Comportamiento medido**: ≈21,6 GB de VRAM total con draft + visión activos
  a 131.072 ctx; generación estable con tools y entrada de imágenes. Como
  Gemma 4 es híbrido (atención de ventana deslizante mezclada con atención
  completa), el estimador de fit reserva memoria por tipo de capa — se calcula
  con la metadata GGUF del propio modelo (SWA-aware desde el schema v7).
- **Evidencia**: corridas de benchmark registradas en la app (M4 → Reports) y
  desgloses de memoria de esas corridas en el hardware indicado.
- **Revalidado contra**: llama.cpp b12359 · 2026-11-27 — 31/31 capas en GPU,
  21,1 GB de VRAM con draft MTP + mmproj + KV `q8_0` a 131.072 ctx (carga
  22,7 s); chat/tools/visión y una prueba NIAH de 94,8k tokens pasaron;
  aceptación MTP hasta 0,89 / media 3,66; decode 43–57 t/s en generaciones
  largas. Ver la sección de estado de arriba y
  `Files/Docs/design/mv1-revalidation-b12359/` para los datos crudos.
- **Revalidado contra**: llama.cpp b13019 · 2026-12-05 — `mmproj-F16` carga en
  GPU y responde correctamente probes de colores/formas. Nota para probes por
  API cruda: Gemma 4 emite su descripción primero por `reasoning_content` — con
  un presupuesto chico de `max_tokens` el `content` queda vacío con
  `finish_reason=length`. La Suite lanza con `--reasoning off`, así que las
  respuestas in-app llegan por `content` con normalidad (verado in-app). Ciclo
  in-app completo pasó: lanzamiento por la API de launcher de la instancia
  Testing con la configuración guardada del modelo (mmproj + `draft-mtp` +
  `--spec-draft-n-max 1`), probe de visión respondido en `content`,
  round-trip de tools `get_weather`, stop limpio. `draft-mtp` con el
  assistant adjunto funciona: `n_draft=1` aceptación 0,71–0,77 / media 1,7 →
  137,7 t/s; default (sin `--spec-draft-n-max`) aceptación 0,54 / media 2,6 →
  146,6 t/s — ambos superan los 97,7 t/s de decode pelado en la misma sesión
  en vivo. A/B con llama-bench, mismo equipo y mismos flags (`-ngl 99 -fa on
  -ctk/-ctv q8_0 -pg 1024,128`, 2 corridas cada uno, b12359 vs b13019):
  decode tg128 117,2 → **127,5 t/s (+8,8%)**, mixto pp1024+tg128 850,1 →
  **907,8 t/s (+6,8%)**, pp512 4894,8 → 4673,3 t/s (−4,5% — regresión chica
  de prompt processing, no descalifica). La eliminación upstream de
  `-ng`/`--n-guess` en b13019 no afecta a la Suite: el launcher emite
  `--spec-draft-n-max` (nunca emitió `-ng`). La cobertura b13019 aquí es
  chat/visión/tools/MTP hasta 16k ctx; el registro NIAH a 131k sigue siendo la
  corrida b12359 de arriba.

### Qwen3-Coder-30B-A3B — `UD-Q4_K_XL` (verificado, optimizado)

- **Archivos probados**: `Qwen3-Coder-30B-A3B-Instruct-UD-Q4_K_XL.gguf` (≈16,5 GiB).
- **Configuración probada**: `-fa on` con KV cache `q8_0`; offload a GPU hasta
  entrar en 24 GB; sampling estándar para tareas de programación. Sesiones de
  programación con contexto largo verificadas.
- **Comportamiento medido**: MoE con 3B de parámetros activos por token: el
  modelo completo no entra en 24 GB con contexto alto y KV `q8_0` — el
  estimador de fit de la Suite (M6) resuelve el reparto automáticamente.
  Quedó seleccionado como el modelo de programación de referencia tras un
  benchmark cara a cara contra un denso de 27B puntuado tarea por tarea.
- **Evidencia**: corridas de benchmark M4 registradas en la app (Reports)
  comparando calidad por tarea de programación y tokens/s en ambos candidatos.
- **Revalidado contra**: llama.cpp b12359 · 2026-11-13 — A/B full-GPU con
  metodología pareja, igual o levemente mejor (pp 3435 t/s, decode 154,3 t/s a
  ctx 65536). Ver `runtime-bump-b11827-v1.0.0-analisis.md` §10.4.
- **Revalidado contra**: llama.cpp b13019 · 2026-12-05 — round-trip de tools y
  una tarea de generación de código pasaron, out-of-band y también in-app
  (lanzamiento por la API de launcher de la instancia Testing con defaults,
  gate de health, tool call `list_files`, stop limpio). A/B con llama-bench,
  mismo equipo
  y mismos flags que la entrada de Gemma de arriba (b12359 vs b13019, 2
  corridas cada uno): pp512 4912,4 → **5041,9 t/s (+2,6%)**, decode tg128
  172,5 → **183,5 t/s (+6,4%)**, mixto pp1024+tg128 1126,8 → **1182,5 t/s
  (+4,9%)** — mejoró en todos los ejes, sin regresiones.

### Qwen3-1.7B — `UD-Q4_K_XL` (verificado)

- **Archivos probados**: `Qwen3-1.7B-UD-Q4_K_XL.gguf` (≈1,1 GiB).
- **Configuración probada**: corre solo en CPU en una desktop moderna (no
  necesita GPU) y en GPU para respuestas rápidas. Usado para pruebas de humo
  de todo el pipeline (chat, métricas de streaming, tools) y como modelo
  utilitario de latencia mínima.
- **Evidencia**: corridas de estabilidad en ambas configuraciones (CPU y GPU).
- **Revalidado contra**: llama.cpp b12359 · 2026-11-27 — lanzamiento CPU-only por
  la app (carga 5 s, sin tocar GPU); chat coherente y smoke de tools pasaron;
  decode CPU medido 12,1 t/s (16 hilos).
- **Revalidado contra**: llama.cpp b13019 · 2026-12-05 — lanzamiento CPU-only por
  la app (`gpu_mode=cpu_only`, carga inmediata); chat coherente; decode
  11,7 t/s. GPU intacta.

### Qwen4-35B-A3B — `UD-IQ4_XS` (chat/visión/MTP verificado · tools y contexto largo pendientes)

- **Floor de runtime**: la arquitectura `qwen4` requiere llama.cpp **≥ b12969**
  (upstream #33626). Pins anteriores —b12359 incluido— no pueden cargarla con
  el runtime gestionado. Por debajo de esa build este modelo no debe ofrecerse.
- **Archivos probados**: `Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf`
  (≈19,1 GiB) + shard `-00002` (≈10,7 GiB) + codificador de visión
  `mmproj-BF16.gguf` (≈861 MB). El segundo shard es el tensor PLE
  `per_layer_token_embd`: llama.cpp lo carga con **lazy-read en CPU**
  (prefetch), así que el uso real de VRAM es ≈19,2 GB de pesos + KV — no
  30 GB. Caveat encontrado en el QA: el `vram-estimate` de la Suite solo
  cuenta el shard principal (19,11 GB) en este split; no usarlo como total
  para modelos con PLE separado.
- **Configuración probada**: runtime gestionado b13019 (CUDA 13.5); `-ngl -1`
  con `--fit on` resolvió 42/42 capas en GPU — buffer de modelo CUDA 19.222
  MiB en la 3090, carga ≈1 min 50 s; KV `q8_0` a ctx 32.768; visión con
  `mmproj_path` explícito (`--mmproj`); decodificación especulativa
  `draft-mtp` con la cabeza MTP embebida (en el propio shard,
  `mtp_embedded`).
- **Comportamiento medido**: decode de chat 87–93 t/s a 32k ctx; sesiones de
  visión respondieron correctamente (colores/formas, follow-up multi-turno)
  con `mtmd` en GPU; A/B de `draft-mtp`: `n_draft=1` 92,7 t/s (aceptación
  69,6%), `n_draft=3` 92,8 t/s (36,0%), `n_draft=5` 63,2 t/s (17,8%) —
  **`n_draft=1` sigue siendo el default** (misma velocidad, triple
  aceptación, menos trabajo especulativo). *(Superado por la re-medición
   2026-12-08/09 de más abajo: con el drafter actualizado el óptimo pasó a 2/3
   según el modo de uso.)* Los fixes MTP de b13004/b13005
  mejoraron medible `n_draft=3` vs. la base b13001 (~84 → ~93 t/s).
  Observación abierta: pp medido 71–83 t/s — probable lazy-read del PLE contra
  disco durante prompt processing; no bloquea el uso del modelo.
- **Calibración de modos de carga** (2026-12-05, `llama-bench` out-of-band en
  el mismo equipo — resuelve la observación abierta de pp de arriba): el
  default `-lm auto -lzm auto` llega a pp512 ≈3.740 t/s / tg 113,5 una vez que
  la cach de páginas del SO está caliente (el arranque en frío paga ≈2.048 t/s
  en la primera corrida); `mmap+mlock` + `-lzm off` (todo residente, RSS
  30,8 GB) mide 3.866–4.077 / 116,0 — solo ~2% por encima del default caliente
  en una máquina de 64 GB; `-lm dio` es la opción para RAM ajustada: 3.667 /
  113,8 con RSS de 1,5 GB. La VRAM es idéntica en todas las variantes
  (19.637 MiB) — el PLE nunca carga en la GPU. Los 71–83 t/s de pp vistos en
  vivo fueron cach de páginas fría + prompts con tokens de imagen, no el PLE en
  sí. `LaunchConfig` ya expone `load_mode`/`lazy_mode`, así que una feature
  `calibrate` futura solo tendría que elegir el valor según la RAM disponible
  vs. el tamaño del modelo.
- **Tabla PLE externa vía `--ple`** (2026-12-05, QA en vivo sobre la instancia
  Testing con runtime b13019, lanzada por el canal experimental `extra_args`):
  el split UD-IQ4_XS corre con una tabla PLE cuantizada externa
  (`engram/Qwen4-35B-A3B-engram-Q5_1.gguf_file`, 14.648 MiB) pasada como
  `--ple <archivo>`, manteniendo los modos de carga default `auto`/`auto`.
  **Sin doble carga**: el log del server muestra un único buffer CPU_Mapped del
  PLE de 14.648 MiB — exactamente el archivo Q5_1 — y el shard embebido
  IQ4_NL `-00002` nunca se sube; `--ple` (alias de `--shard` en llama.cpp)
  reemplaza la tabla embebida por capa en lugar de agregar una segunda.
  Medido a ctx 153k `q8_0`: aceptación `draft-mtp n=1` **84–86% sostenida en
  chat real** (mean len 1,86; ~70% bajo llama-bench con la misma build),
  tg 83,4 t/s, pp 2.778 t/s con un prompt de 75.312 tokens, VRAM 23,3/24,6 GB,
  RSS 28,6 GB. Con esta configuración el margen para un mmproj (~0,9 GB) queda
  al límite en la 3090 — bajar el ctx antes de sumar visión. Nota honesta: la
  corrida de 75k tokens es una prueba de prompt largo, no un NIAH con needles,
  por lo que esta entrada mantiene **tools y contexto largo pendientes**.
- **"Official Qwen4 MTP update" de Unsloth** (commit en el repo HF del
  2026-12-07; medido 2026-12-08/09 sobre la copia actualizada, instancia
  Testing b13019): el update **reescribe solo el bloque drafter embebido** en
  el propio GGUF (los 30 tensores `nextn` de `blk.40`, 567 MiB) — verado byte
  a byte contra la revisión anterior: el resto del shard 1 y el shard 2 son
  idénticos. Re-mediciones con la misma receta (ctx 128K, KV `q8_0` en el
  drafter, `load_mode none`, prompt corto + 3000 tokens de decode):
  - **Sin razonamiento (sampling)**: el óptimo pasa a **`n_draft=2`** (≈110
    t/s, ×1,14 sobre los ~96 sin MTP); `n_draft=1` rinde igual que apagar la
    especulación y `n_draft=3` pierde (×1,08). Con greedy el óptimo es
    `n_draft=3`: ≈185 t/s (×1,71, d2 0,945 / d3 0,931).
  - **Con razonamiento encendido** (`thinking_enabled` + `reasoning_effort
    high` + preset thinking): la aceptación se acerca a la de greedy —el texto
    de razonamiento es muy predecible para el drafter— y la curva crece hasta
    **`n_draft=3`**: 105 t/s sin MTP → 147 con n=2 (×1,39) → **165 con n=3
    (×1,56)**, d1 0,92 / d2 0,85 / d3 0,79.
  - Coste fijo: el drafter suma **+1,4 GB de VRAM sea cual sea `n_draft`**
    (subir `n` no cuesta nada: el KV del drafter ya queda reservado con
    n=1). `--spec-draft-p-min` empeora con MTP embebido (probado 75/90: 79,5
    y 75,3 t/s frente a 109,6 sin el flag).
  - Caveats: los tg usan un prompt corto de plantilla repetitiva — cota alta
    en texto abierto; ruido ±5 % con seed fijado. Evidencia completa fuera del
    repo: `C:\LLM\gguf\_archive\Qwen4-35B-A3B\` (región de 567 MiB +
    manifiesto + informe de tanda).
  - **Consecuencia en el launcher**: visto aquí, el default de `draft-mtp` sin
    `n_draft` explícito deja de ser 1 y se resuelve **2 sin razonamiento / 3
    con razonamiento encendido**; los valores explícitos del usuario no cambian.
- **Todavía no cubierto**: round-trips de tools, sesiones de contexto largo
  (NIAH) y corridas de benchmark M4. Hasta que pasen, esta entrada solo
  afirma chat + visión + MTP.
- **Verificado con**: llama.cpp b13019 · 2026-12-05 — instancia Testing,
  registros de arriba.

### Verificados previamente (no instalados hoy)

- **Qwen3.8-27B** (denso) con cabeza NextN/MTP embebida dentro del propio
  `.gguf` — probado y ajustado extensamente en RTX 3090 (drafting MTP,
  comportamiento de VRAM); de ahí nació la detección automática de MTP embebido
  de la Suite. Hoy no está en disco; si se reinstala, vuelve al registro con
  entrada propia.

## Candidatos (instalados, sin verificar aún)

Estas cuantizaciones están en el entorno de referencia pero no tienen registro
de verificación. No sostienen ningún claim hasta completar el proceso de abajo.

- Gemma 4 31B — `Q4_0` QAT + `mmproj BF16`
- Gemma 4 E4B — `Q4_K_M` + `mmproj BF16`
- Mistral Small 3.2 24B — `UD-Q4_K_XL` + `mmproj BF16`
- Qwen2.5-Coder-7B — `q8_0`
- Agents-A1 4B — `Q8_0` + `mmproj`
- EmbeddingGemma 300M — `Q8_0` (embeddings)

## Cómo agregar un modelo verificado nuevo

1. Instalá el modelo y dejá que el Inventario (M1) lo indexe.
2. Corré sesiones de estabilidad: chat con tools, contexto largo, visión si
   trae `mmproj`; sin caídas a lo de varias sesiones.
3. Registrá el desglose de memoria (VRAM usada, capas offloaded, tamaño de KV)
   para el contexto que recomendás.
4. Corré benchmarks M4 (el módulo Benchmark) para ajustar y documentar la
   configuración.
5. Agregá la entrada acá con la plantilla de abajo, en **ambas versiones
   idiomáticas** de este documento, en el mismo commit.

Plantilla:

```markdown
### <nombre del modelo> — <cuantización> (verificado | optimizado)

- **Archivos probados**: <nombres exactos de los .gguf y tamaños aproximados>
- **Configuración probada**: <flags que la Suite emite para este modelo>
- **Comportamiento medido**: <VRAM, capas offloaded, ctx utilizable, tokens/s aprox.>
- **Evidencia**: <corridas M4 / desgloses de memoria en <hardware>>
- **Verificado con**: llama.cpp <build> · <fecha>
```

> Nota: las entradas declaran el build del runtime con el que se registró lo
> observado. El registro describe lo que el proyecto midió; no promete números
> idénticos en otro hardware — promete que la configuración está probada y
> funciona en el hardware indicado.
