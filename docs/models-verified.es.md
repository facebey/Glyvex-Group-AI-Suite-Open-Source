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
| Gemma 4 26B A4B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` + assistant MTP adjunto + visión `mmproj-F16` | NVIDIA RTX 3090 24 GB | llama.cpp b12359 | Chat, visión y tools a 131.072 ctx; FlashAttention activo; draft MTP (`--spec-type draft-mtp`); offload total de capas |
| Qwen3-Coder-30B-A3B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` | NVIDIA RTX 3090 24 GB | llama.cpp b12359 | Modelo orientado a programación; medido frente a un denso de 27B con el protocolo M4 de la Suite; KV cache `q8_0` |
| Qwen3-1.7B | Unsloth Dynamic `UD-Q4_K_XL` | RTX 3090 24 GB y CPU pura | llama.cpp b12359 | Modelo utilitario liviano: chat rápido en CPU y pruebas de humo de todo el pipeline |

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
