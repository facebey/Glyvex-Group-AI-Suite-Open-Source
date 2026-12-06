# PRD — Strata Embebido (Glyvex-AI-Suite 0.22.0)

**Estado:** v1 para revisión de Fabian. **Re-fechado 2026-12-05 con GO de Fabian:** el motor embebido y la remoción de los backends gestionados quedan alineados en el ciclo de motores 0.22.0 (era 0.20.0).
**Fecha:** 2026-12-03
**Fuente de diseño:** `Files/Docs/design/strata-backend.md` (boceto v1) + capa de gestión verificada en `backend/app/routers/engines.py` + A/B de motores del 2026-12-03 (evidencia en el server)
**Decisiones que aplica:** D-19 (Strata como motor embebido), D-20 (Ollama/LM Studio a legacy), D-21 (legado de compatibilidad), D-22 (criterio de upgrade por A/B propio)

---

## 1. Objetivo

Integrar Strata Terminal Engine en la Suite como **motor embebido gestionado por el LifecycleManager**, al mismo nivel que `llama.cpp Runtime`: la Suite lo descarga, instala, verifica, lanza, detiene, monitoriza y actualiza. Strata sustituye al uso actual en "modo prueba como external".

**Qué NO es este PRD:** el diseño interno del bridge de inferencia (ya resuelto en `strata-backend.md`: OpenAI-compatible, streaming SSE, tool calls, abort, chatml, vision, mmproj). Este PRD añade solo la **capa de ciclo de vida** que faltaba.

## 2. Contexto y motivación

- **A/B medido 2026-12-03** (Qwen3.8-27B Q4_K_M + mmproj, ctx 4096, MTP, servidor 192.168.50.55): el engine propio 0.1.63-own es **+4–8% más rápido en decode** que el engine vanilla 0.1.72 (prefill empatado, TTFT igual, VRAM pico igual). Los parches propios son carga real.
- **Riesgo del engine externo:** el binario descargado de GitHub no trae los parches propios; adoptarlo sin más sería una regresión de rendimiento.
- **G3 cerrada:** jerarquía de motores fijada (llama.cpp → Strata → servidores externos como fallback).
- La capa de gestión de engines de la Suite (`engines.py`) ya resuelve todo esto para llama.cpp: versionado, manifestos con sha256, redescarga reanudable, validación binario-inventario, rollback. **Strata embebido debe heredarla, no inventar otra.**

## 3. Principios (inviolables)

1. **100% local**: la única llamada de red es la descarga del engine desde GitHub releases. El runtime no llama a ningún servicio externo.
2. **Un motor propio embebido, el resto opcional** (regla del proyecto): Strata entra como segundo motor embebido, con el mismo tratamiento que llama.cpp.
3. **Paridad de gestión**: instalador propio, detección de hardware, guards de VRAM y semáforo de ajuste también para Strata.
4. **Legado intocable** (D-21): no se toca el legado ya probado; Ollama/LM Studio quedan en modo avanzado.
5. El engine de producción del server 192.168.50.55 (0.1.63-own) **no se toca** desde este trabajo.

## 4. Alcance

### A. Instalación y ciclo de vida
- **W-1 Instalador de engine Strata** (`/api/engines/strata/install`): descarga controlada desde GitHub releases; mirror `latest.json` propio con sha256, tamaño, changelog y nota de build vanilla.
- **W-2 Carpeta propia**: `<AppData>/backends/strata/` (binario + versionado), **separada** de `terminal/` (legado). El legado queda como external puro.
- **W-3 Selector** en Configuración → Motores: instalar / seleccionar / eliminar versión, con semáforo de tamaño (reutiliza `semaphore.py`).
- **W-4 Supervisión**: el monitor de procesos (`monitor.py`) gestiona el `subprocess.Popen` de Strata como cualquier motor: watchdog, detención limpia, registro de fallos, y guard de VRAM previo al arranque (reutiliza `guards.py`).
- **W-5 Versiones múltiples + rollback**: hereda el mecanismo de `engines.py`.

### B. Detección de hardware
- **W-6 GPU y VRAM por engine**: mismo `hardware.py` (nvidia-smi); la reserva efectiva de Strata (`--vram-reserve-mib`, default 1024) y su gestión de expert cache entran en los cálculos del semáforo de ajuste.

### C. Integración con Provisions y descarga de modelos
- **W-7 Provisions**: lista de engines disponibles incluyendo el Strata embebido, con el **flag explícito "build vanilla — sin parches propios"** (el A/B demostró por qué esto importa).
- **W-8 Elección de destino de descarga**: llama.cpp y Strata como destinos; GGUF es formato común → no hay trabajo extra de formato.

### D. Frontend
- **W-9 Selector de motor** en Chat/Launcher: `llama.cpp Runtime | Strata` visibles; Ollama/LM Studio/servidores externos bajo "Avanzado" (ya decidido en G3).
- **W-10 Badges e inventario**: badge `STRATA` en modelos soportados (criterio `supported` del boceto: GGUF + chatml + sm89+/AVX2); aviso "parches propios disponibles vía Runtime" donde aplique.

## 5. Fuera de alcance (0.22.0)

- **Recompilar Strata con los parches propios e integrarlo embebido** → fase siguiente (0.23+). Depende de abrir el fork Strata en GitHub y del pipeline de builds del Mantenedor. *Este PRD se completa igual sin ello.*
- Editor/monitor de `strata-config.json` en la UI (se gestiona vía la config del motor).
- Autoupdater silencioso (los engines se actualizan con GO explícito de Fabian).
- Windows como plataforma de Strata embebido (binario oficial es Linux).

## 6. Contratos técnicos

- **Descarga**: engine Linux x86_64 (`strata-engine-linux-x86_64.bin`, ~74 MB) vía `https://github.com/laurelzhang724/strata/releases`; manifestos servidos desde espejo propio (mismo patrón `models.json`).
- **Lanzamiento**: por defecto `--engine qwen --host --port`; sin `--device` salvo que el hardware lo requiera; `--ctx-size` y switches validados con `--help` por versión.
- **Comunicación**: OpenAI-compatible, streaming SSE, tool calls (función y heredadas), abort por cierre de conexión, chatml, visión con sidecar `mmproj`. Ya verado en producción (11 casos + A/B de 24 medidas).
- **Puertos**: motor embebido en rango propio (p. ej. base 11436+), nunca colisionando con el servidor de producción.

## 7. Criterios de aceptación (gate de release 0.22.0)

1. Instalar engine Strata desde la UI en una máquina limpia, con verificación sha256.
2. Chat y Benchmarks funcionando contra el motor embebido (paridad con los 11 casos ya verados contra external).
3. Kill/abort, watchdog y detención limpia funcionando (no procesos huérfanos).
4. Selector de motor visible y guardado por módulo.
5. Ollama/LM Studio accesibles solo desde modo avanzado.
6. Provisions muestra el engine Strata con flag vanilla.
7. CI: tests unitarios de instalador/selector + E2E de instalación sin red (fixtures locales) + tests de contrato con engine simulado (stub HTTP).
8. Documentación: README/docs en ambos idiomas + sección "Motores" del sitio Glyvex/web.

## 8. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Engine descargado = vanilla (más lento que el propio) | Flag explícito en UI y Provisions; recomendación documentada: para rendimiento máximo, usar los parches vía Runtime |
| Binario oficial solo Linux | Fase 0.22 Linux-only para Strata embebido; Windows usa llama.cpp (ya es el motor por defecto) |
| El proyecto Strata upstream no tiene tests CI | Los tests de contrato son responsabilidad de la Suite (stub + E2E) |
| Multi-GPU AMD (A/B abierto del boceto) | No bloqueante; la validación multi-GPU se hereda del plan existente (MV-1) |
| Versiones nuevas cambian flags | Validación por versión contra `--help` antes de lanzar (patrón ya usado en el A/B) |

## 9. Work Units y orden de ejecución

| # | Work Unit | Depends | Estimación |
|---|---|---|---|
| W0 | Cierre de este PRD (revisión Fabian) + registro en PLAN.md | — | 1 día |
| W1 | `install_strata_engine` + manifestos + validación sha256 | W0 | 2 días |
| W2 | Carpeta `backends/strata/` + wiring con LifecycleManager | W1 | 1 día |
| W3 | Selector en Configuración → Motores (UI) | W2 | 2 días |
| W4 | Monitor + guards + semáforo aplicados a Strata | W2 | 1–2 días |
| W5 | Semáforo por engine en descarga de modelos | W1, W4 | 1 día |
| W6 | Selector Chat/Launcher + Avanzado (hereda G3-c) | W3 | 1–2 días |
| W7 | Provisions: lista de engines con flag vanilla | W1 | 1–2 días |
| W8 | Badges STRATA en inventario | — | 1 día |
| W9 | Tests unitarios + contrato stub + E2E offline | W1..W8 | 2–3 días |
| W10 | Docs (README/docs ×2 idiomas, sitio) | W1..W8 | 1 día |

**Estimación total: ~15–17 días de trabajo** (2–3 semanas de desarrollo en ritmos actuales, encaja en el ciclo 0.21 → 0.22).

Rama sugerida: `feature/strata-embebido` desde `main`, por Work Unit.

## 10. Fuera del PRD pero encadenado (no bloqueante)

- Automation de vigilancia de releases Strata (activo: primer run 07-dic 10:00): solo importa si toca engine Qwen/Linux/sm_86; el criterio de upgrade es el del A/B propio (D-22).
- Abrir el fork Strata en GitHub + pipeline de builds propios → puerta a la fase 0.23+ (Strata con parches embebido).
