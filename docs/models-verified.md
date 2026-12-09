# Verified models

> **Language:** [Español](models-verified.es.md)

Models that have been **tested on real hardware** with the Suite (stability
runs, memory breakdown and M4 benchmarks) and for which a recommended launch
configuration exists. This document is the registry: each entry states exactly
what was verified, on which hardware and with which runtime build.

Why this exists: a model family is not "tested" as a whole — what is tested is
a **model + quantization + configuration + hardware**. If you are about to
download a quantization and want to know whether it is proven with the Suite,
check here first.

## Levels

| Level | Meaning |
|---|---|
| **Verified** | Ran stability sessions (chat, tools, long context) without crashes, with the memory breakdown recorded. |
| **Optimized** | Verified **and** tuned: launch configuration with measured results (M4 benchmarks) and documented recommendations. |
| **Candidate** | Installed in the reference environment but without a verification record yet. It carries no claim. |

Entries are append-only: an entry is never deleted, only updated with new
information. Every entry states the runtime build it was verified against;
after a runtime version bump, entries affected by the bump are revalidated
before being listed as current.

## Verified & optimized

| Model | Quantization (tested) | Hardware | Runtime | Notes |
|---|---|---|---|---|
| Gemma 4 26B A4B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` + attached MTP assistant + `mmproj-F16` vision | NVIDIA RTX 3090 24 GB | llama.cpp b13019 | Chat, vision and tools; FlashAttention on; draft MTP (`--spec-type draft-mtp`); full layer offload. The 131,072-ctx long-context record is from the b12359 run; the b13019 revalidation covers chat/vision/tools/MTP at 8k ctx (see entry) |
| Qwen3-Coder-30B-A3B (MoE) | Unsloth Dynamic `UD-Q4_K_XL` | NVIDIA RTX 3090 24 GB | llama.cpp b13019 | Coding-focused model; benchmarked against a dense 27B model with the Suite's M4 protocol; KV cache `q8_0`; revalidated on b13019 with a same-rig A/B (see entry) |
| Qwen3-1.7B | Unsloth Dynamic `UD-Q4_K_XL` | RTX 3090 24 GB and pure CPU | llama.cpp b13019 | Light utility model: fast chat on CPU and smoke tests of the full pipeline |

### Status: revalidation on b13019 (completed 2026-12-05)

The runtime pin on this branch moved from b12359 to **b13019**. The live QA ran
on 2026-12-05 on the Testing instance (RTX 3090, CUDA 13.5 flavor):

- **End-to-end download**: base + cuda-13.5 + cudart assets for b13019 through
  `/api/runtime/download`, verified sha256 by sha256; all 14 catalog hashes
  match the GitHub release API digests. The b12359 build remains installed as
  rollback.
- **Launcher gate, no regressions**: `preview-command` on the hardest cases
  (Qwen4 `draft-mtp` + `--mmproj` + `--fit on`; Qwen3-1.7B CPU-only) emits the
  full command with **zero dropped flags** on b13019.
- **Qwen3-1.7B `UD-Q4_K_XL` CPU-only**: re-validated — launch through the app
  with `gpu_mode=cpu_only`, coherent chat, decode 11.7 t/s. GPU untouched. The
  entry below carries the record.
- **Qwen4-35B-A3B `UD-IQ4_XS`** — first full cycle on the managed runtime:
  42/42 layers on GPU (19.2 GB) with the 11 GB PLE tensor on CPU lazy-read;
  chat, vision (`mmproj-BF16`) and a clean `draft-mtp` A/B over `n_draft`
  1/3/5 all passed. New entry below — it also states the **b12969 floor** that
  the `qwen4` architecture requires.
- **Vulkan path (out of the Suite)**: the official `bin-win-vulkan` b13019
  asset (catalog sha256 match) loads Agents-A1 4B 33/33 layers on Vulkan with
  the vision encoder on the same device (vision answered correctly, 94 t/s).
  The Suite catalog maps `vulkan`/`rocm` to the AMD family only — by design.
  The RDNA3/4 vision-encoder optimization this bump brings (b13017) still
  needs its **RX 7600** delta measurement on the reference tester before any
  AMD gain is claimed.

- **Gemma 4 26B A4B + Qwen3-Coder-30B-A3B stability/benchmark cycle**:
  completed 2026-12-05. llama-bench A/B b12359 vs b13019 on the same rig and
  flags (2 runs each) plus a full in-app cycle through the Testing instance's
  launcher API (launch with the model's saved configuration — Gemma with
  `--mmproj` + `draft-mtp` + `--spec-draft-n-max 1`, Coder with defaults —
  health gate, vision/tools/code probes, clean stop). Both passed with no
  functional regressions; per-model numbers are in their entries below.
  Side finding: b13019 removed the `-ng`/`--n-guess` flag; the Suite already
  uses `--spec-draft-n-max`, so there is no impact.

Outstanding for this bump: the **RX 7600** RDNA3/4 vision delta (b13017) is
externalized to community validation (open issue #161 with a pinned b13019 test
kit); no AMD gain is claimed until those reports land. The 131k-ctx NIAH record
for Gemma remains the b12359 run — not re-run at 131k on b13019 this cycle.

### Status: revalidation on b12359 (completed 2026-11-27)

The runtime pin moved from b11827 to **b12359**. Partial revalidation ran on
2026-11-13 (RTX 3090); evidence in
`Files/Docs/design/runtime-bump-b11827-v1.0.0-analisis.md` §10:

- **Launcher gate, no regressions**: the probe + flag-filter gate emits the same
  default and spec commands on both builds (zero drops). The only upstream flag
  removed in b12359 (`--defrag-thold`) is no longer emitted by the Suite.
- **Qwen3-Coder-30B-A3B `UD-Q4_K_XL`**: A/B full-GPU with matched methodology —
  equal or slightly better on b12359 (pp 3435 t/s, decode 154.3 t/s at ctx
  65536). Revalidated for this build.
- **Dense control Qwen3.8-27B** (not a registry entry): load −20%, pp/decode equal
  or better; MTP and DFlash2 spec modes work.
- **mtmd sidecars** (Gemma 4 26B-A4B mmproj and Qwen3.8-27B mmproj): load fine on
  b12359 — the stricter 1.0.0 vision loading does not break them.

On 2026-11-27 the **full stability/benchmark cycle** completed for the two
remaining entries on the RTX 3090 (Testing instance, pinned b12359 CUDA build;
raw evidence in `Files/Docs/design/mv1-revalidation-b12359/EVIDENCIA-MV1-B12359.md`):

- **Gemma 4 26B A4B `UD-Q4_K_XL` + attached MTP + `mmproj-F16`**: launched
  through the app at ctx 131,072 (31/31 layers on GPU, KV `q8_0` 1,360 MiB,
  21.1 GB VRAM, load 22.7 s). Multi-turn coherence, a full tools round-trip,
  a vision session on a real screenshot, and a synthetic long-document NIAH
  probe at **94,807 prompt tokens** (two needles at 12% and 50% — both
  recovered) all passed over continuous uptime > 25 min with zero errors. MTP
  with the official attached assistant works unchanged: per-task acceptance up
  to 0.89 / mean draft length 3.66; decode 43–57 t/s on long generations
  (108 t/s aggregate on short ones), matching the b11827 baseline.
- **Qwen3-1.7B `UD-Q4_K_XL` on pure CPU**: launched CPU-only through the app
  (load 5 s), coherent chat and a tools smoke passed; measured CPU decode
  12.1 t/s (16 threads). GPU untouched.
- **KV cache A/B `f8_e4m3` vs `q8_0`** (§7 open item, isolated harness on
  Gemma 26B, identical workload, no spec): `f8_e4m3` measured **strictly
  better on every axis** — KV 1,280 vs 1,360 MiB at 131k (−5.9%), load −12%,
  pp 3483 vs 3386 t/s (+2.9%), decode 70.7 vs 67.2 t/s (+5.3%) — with the
  NIAH probe answering identically. b12359 added `f8_e4m3-f8_e4m3` to the FA
  quant list, so FlashAttention accepts it. Caveats: single-run synthetic
  probe; not adopted as a default. To expose it in the app the backend enum
  (`CacheType`) and `FA_KV_WHITELIST` in `launcher.py` would first need to
  accept `f8_e4m3` (today they do not).

### Gemma 4 26B A4B — `UD-Q4_K_XL` (verified, optimized)

- **Files tested**: `gemma-4-26B-A4B-it-UD-Q4_K_XL.gguf` (≈15.8 GiB, 5.39 BPW),
  attached MTP assistant `mtp-gemma-4-26B-A4B-it.gguf` (≈440 MB) and vision
  encoder `mmproj-F16.gguf` (≈1.1 GiB). The Suite's scanner (M1) detects the
  MTP/mmproj pair and groups it with the base model automatically.
- **Configuration proven**: `-fa on` with KV cache `q8_0`; GPU offload to the
  limit the memory fit (M6) allows — reached 31/31 layers offloaded;
  `-c 131072`; speculative decoding with the official attached assistant
  (`--spec-type draft-mtp`).
- **Measured behavior**: ≈21.6 GB VRAM total with draft + vision active at
  131,072 ctx; stable generation with tools and image input. Because Gemma 4
  is hybrid (sliding-window attention mixed with full attention), the fit
  estimate reserves memory per layer type — this is computed from the model's
  own GGUF metadata (SWA-aware since schema v7).
- **Evidence**: benchmark runs recorded in-app (M4 → Reports) and memory
  breakdowns from those runs on the hardware stated above.
- **Re-verified against**: llama.cpp b12359 · 2026-11-27 — 31/31 layers on GPU,
  21.1 GB VRAM with MTP draft + mmproj + KV `q8_0` at 131,072 ctx (load 22.7 s);
  chat/tools/vision and a 94.8k-token NIAH probe passed; MTP acceptance up to
  0.89 / mean 3.66; decode 43–57 t/s on long generations. See the status
  section above and `Files/Docs/design/mv1-revalidation-b12359/` for raw data.
- **Re-verified against**: llama.cpp b13019 · 2026-12-05 — `mmproj-F16` loads on
  GPU and answers color/shape probes correctly. Note for raw-API probes: Gemma 4
  emits its description through `reasoning_content` first — a small
  `max_tokens` budget yields an empty `content` with `finish_reason=length` on
  raw-API probes. The Suite launches with `--reasoning off`, so in-app
  responses arrive in `content` normally (verified in-app). Full in-app cycle
  passed: launch through the Testing instance's launcher API with the saved
  model configuration (mmproj + `draft-mtp` + `--spec-draft-n-max 1`), vision
  probe answered in `content`, `get_weather` tools round-trip, clean stop.
  `draft-mtp` with the attached assistant works:
  `n_draft=1` acceptance 0.71–0.77 / mean len 1.7 → 137.7 t/s; default (no
  `--spec-draft-n-max`) acceptance 0.54 / mean len 2.6 → 146.6 t/s — both beat
  97.7 t/s plain decode in the same live session. llama-bench A/B, same rig
  and same flags (`-ngl 99 -fa on -ctk/-ctv q8_0 -pg 1024,128`, 2 runs each,
  b12359 vs b13019): decode tg128 117.2 → **127.5 t/s (+8.8%)**, mixed
  pp1024+tg128 850.1 → **907.8 t/s (+6.8%)**, pp512 4894.8 → 4673.3 t/s
  (−4.5% — a small prompt-processing regression, not disqualifying). The
  upstream removal of `-ng`/`--n-guess` in b13019 does not affect the Suite:
  the launcher emits `--spec-draft-n-max` (it never emitted `-ng`). The b13019
  coverage here is chat/vision/tools/MTP at ≤16k ctx; the 131k NIAH record
  remains the b12359 run above.

### Qwen3-Coder-30B-A3B — `UD-Q4_K_XL` (verified, optimized)

- **Files tested**: `Qwen3-Coder-30B-A3B-Instruct-UD-Q4_K_XL.gguf` (≈16.5 GiB).
- **Configuration proven**: `-fa on` with KV cache `q8_0`; GPU offload to fit
  on 24 GB; standard sampling for coding tasks. Long-context coding sessions
  verified.
- **Measured behavior**: MoE with 3B active params per token: full model does
  not fit in 24 GB at high context with `q8_0` KV — the Suite's fit estimate
  (M6) handles the split automatically. Selected as the reference coding model
  after a head-to-head benchmark against a dense 27B model scored task by task.
- **Evidence**: M4 benchmark runs recorded in-app (Reports) comparing quality
  per coding task and tokens/s on both candidates.
- **Re-verified against**: llama.cpp b12359 · 2026-11-13 — full-GPU A/B with
  matched methodology, equal or slightly better (pp 3435 t/s, decode
  154.3 t/s at ctx 65536). See `runtime-bump-b11827-v1.0.0-analisis.md` §10.4.
- **Re-verified against**: llama.cpp b13019 · 2026-12-05 — tools round-trip and
  a code-generation task passed, out-of-band and in-app (launch through the
  Testing instance's launcher API with defaults, health gate, `list_files`
  tool call, clean stop). llama-bench A/B, same rig and same flags as
  the Gemma entry above (b12359 vs b13019, 2 runs each): pp512 4912.4 →
  **5041.9 t/s (+2.6%)**, decode tg128 172.5 → **183.5 t/s (+6.4%)**, mixed
  pp1024+tg128 1126.8 → **1182.5 t/s (+4.9%)** — improved on every axis, no
  regression.

### Qwen3-1.7B — `UD-Q4_K_XL` (verified)

- **Files tested**: `Qwen3-1.7B-UD-Q4_K_XL.gguf` (≈1.1 GiB).
- **Configuration proven**: runs on CPU only on a modern desktop (no GPU
  needed) and on GPU for fast responses. Used for smoke tests of the full
  pipeline (chat, streaming metrics, tools) and as a low-latency utility model.
- **Evidence**: stability runs on both CPU and GPU configurations.
- **Re-verified against**: llama.cpp b12359 · 2026-11-27 — CPU-only launch
  through the app (load 5 s, no GPU use); coherent chat and tools smoke passed;
  measured CPU decode 12.1 t/s (16 threads).
- **Re-verified against**: llama.cpp b13019 · 2026-12-05 — CPU-only launch
  through the app (`gpu_mode=cpu_only`, load immediate); coherent chat; decode
  11.7 t/s. GPU untouched.

### Qwen4-35B-A3B — `UD-IQ4_XS` (chat/vision/MTP verified · tools and long context pending)

- **Runtime floor**: the `qwen4` architecture requires llama.cpp **≥ b12969**
  (upstream #33626). Older pins — including b12359 — cannot load it with the
  managed runtime. Below that build this model must not be offered at all.
- **Files tested**: `Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` (≈19.1 GiB)
  + shard `-00002` (≈10.7 GiB) + vision `mmproj-BF16.gguf` (≈861 MB). The
  second shard is the `per_layer_token_embd` PLE tensor: llama.cpp loads it
  with **CPU lazy-read** (prefetch), so real VRAM usage is ≈19.2 GB weights +
  KV — not 30 GB. Caveat found during QA: the Suite's `vram-estimate` counts
  only the main shard (19.11 GB) for this split; do not use it as the total
  for PLE-split models.
- **Configuration proven**: managed runtime b13019 (CUDA 13.5); `-ngl -1` with
  `--fit on` resolved 42/42 layers on GPU — CUDA model buffer 19,222 MiB on
  the 3090, load ≈1 min 50 s; KV `q8_0` at ctx 32,768; vision through an
  explicit `mmproj_path` (`--mmproj`); speculative `draft-mtp` with the
  embedded MTP head (in-shard, `mtp_embedded`).
- **Measured behavior**: chat decode 87–93 t/s at 32k ctx; vision sessions
  answered correctly (colors/shapes, multi-turn follow-up) with `mtmd` on
  GPU; `draft-mtp` A/B: `n_draft=1` 92.7 t/s (accept 69.6%), `n_draft=3`
  92.8 t/s (accept 36.0%), `n_draft=5` 63.2 t/s (accept 17.8%) —
  **`n_draft=1` remains the default** (equal speed, triple acceptance, less
  speculative work). *(Superseded by the 2026-12-08/09 re-measurement below:
  with the updated drafter the optimum moved to 2/3 depending on usage mode.)*
  The b13004/b13005 MTP fixes measurably improved
  `n_draft=3` vs. the b13001 baseline (~84 → ~93 t/s). Open observation:
  pp measured 71–83 t/s — probable PLE lazy-read against disk during prompt
  processing; not a blocker for launching the model.
- **Load-mode calibration** (2026-12-05, out-of-band `llama-bench` on the same
  rig, resolves the open pp observation above): the default `-lm auto -lzm auto`
  reaches pp512 ≈3,740 t/s / tg 113.5 once the OS page cache is warm (cold
  start pays ≈2,048 t/s on the first run); `mmap+mlock` + `-lzm off` (fully
  resident, RSS 30.8 GB) measures 3,866–4,077 / 116.0 — only ~2% above the warm
  default on a 64 GB machine; `-lm dio` is the RAM-tight option: 3,667 / 113.8
  with RSS 1.5 GB. VRAM is identical in every variant (19,637 MiB) — the PLE
  never loads on the GPU. The 71–83 t/s pp seen live was cold page cache plus
  image-token prompts, not the PLE itself. `LaunchConfig` already exposes
  `load_mode`/`lazy_mode`, so a future `calibrate`-style feature only needs to
  pick the value from available RAM vs model size.
- **External PLE table via `--ple`** (2026-12-05, live QA on the Testing instance
  with runtime b13019, launched through the experimental channel `extra_args`):
  the UD-IQ4_XS split runs with an external quantized PLE table
  (`engram/Qwen4-35B-A3B-engram-Q5_1.gguf_file`, 14,648 MiB) passed as
  `--ple <file>`, keeping the default `auto`/`auto` load modes. **No double
  load**: the server log shows a single CPU_Mapped PLE buffer of 14,648 MiB —
  exactly the Q5_1 file — and the embedded IQ4_NL shard `-00002` is never
  uploaded; `--ple` (llama.cpp alias for `--shard`) replaces the embedded
  per-layer table rather than adding a second one. Measured at ctx 153k
  `q8_0`: `draft-mtp n=1` acceptance **84–86% sustained in real chat** (mean
  len 1.86; ~70% under llama-bench on the same build), tg 83.4 t/s, pp 2,778
  t/s on a 75,312-token prompt, VRAM 23.3/24.6 GB, RSS 28.6 GB. With this
  configuration the headroom for an mmproj (~0.9 GB) is tight on the 3090 —
  lower the ctx before adding vision. Honesty note: the 75k-token run is a
  long-prompt test, not a needles NIAH, so this entry keeps **tools and long
  context pending**.
- **"Official Qwen4 MTP update" by Unsloth** (commit in the HF repo on
  2026-12-07; measured 2026-12-08/09 on the updated copy, Testing instance
  b13019): the update **rewrites only the embedded drafter block** inside the
  GGUF itself (the 30 `nextn` tensors of `blk.40`, 567 MiB) — verified byte
  for byte against the previous revision: the rest of shard 1 and all of shard
  2 are identical. Re-measurements with the same recipe (ctx 128K, drafter KV
  `q8_0`, `load_mode none`, short prompt + 3000 tokens of decode):
  - **Without reasoning (sampling)**: the optimum moves to **`n_draft=2`**
    (≈110 t/s, ×1.14 over the ~96 without MTP); `n_draft=1` performs like
    turning speculation off and `n_draft=3` loses (×1.08). Under greedy the
    optimum is `n_draft=3`: ≈185 t/s (×1.71, d2 0.945 / d3 0.931).
  - **With reasoning on** (`thinking_enabled` + `reasoning_effort high` +
    thinking preset): acceptance approaches greedy — reasoning text is very
    predictable for the drafter — and the curve keeps growing up to
    **`n_draft=3`**: 105 t/s with MTP off → 147 with n=2 (×1.39) → **165 with
    n=3 (×1.56)**, d1 0.92 / d2 0.85 / d3 0.79.
  - Fixed cost: the drafter adds **+1.4 GB of VRAM regardless of `n_draft`**
    (raising `n` costs nothing: the drafter KV is already reserved at n=1).
    `--spec-draft-p-min` makes things worse with embedded MTP (tested 75/90:
    79.5 and 75.3 t/s vs 109.6 without the flag).
  - Caveats: tg figures use a short repetitive-template prompt — an upper
    bound on open text; ±5% noise with fixed seed. Full evidence lives outside
    the repo: `C:\LLM\gguf\_archive\Qwen4-35B-A3B\` (567 MiB region +
    manifest + tanda report).
  - **Launcher consequence**: given the above, the `draft-mtp` default without
    an explicit `n_draft` stops being 1 and resolves to **2 without reasoning /
    3 with reasoning on**; explicit user values are unchanged.
- **Not yet covered**: tools round-trips, long-context (NIAH) sessions and M4
  benchmark runs. Until those pass, this entry claims chat + vision + MTP
  only.
- **Verified against**: llama.cpp b13019 · 2026-12-05 — Testing instance,
  records above.

### Previously verified (not currently installed)

- **Qwen3.8-27B** (dense) with embedded NextN/MTP head inside the `.gguf` —
  extensively tested and tuned on RTX 3090 (MTP drafting, VRAM behavior); the
  embedded-MTP detection feature grew out of it. No longer on disk; if it is
  reinstalled it re-enters this registry under its own entry.

## Candidates (installed, not verified yet)

These quantizations are present in the reference environment but have no
verification record. They make no claim until they pass the process below.

- Gemma 4 31B — `Q4_0` QAT + `mmproj BF16`
- Gemma 4 E4B — `Q4_K_M` + `mmproj BF16`
- Mistral Small 3.2 24B — `UD-Q4_K_XL` + `mmproj BF16`
- Qwen2.5-Coder-7B — `q8_0`
- Agents-A1 4B — `Q8_0` + `mmproj`
- EmbeddingGemma 300M — `Q8_0` (embeddings)

## How to add a new verified model

1. Install the model and let the Inventory (M1) index it.
2. Run stability sessions: chat with tools, long context, vision if it ships
   `mmproj`; no crashes over multiple sessions.
3. Record the memory breakdown (VRAM used, layers offloaded, KV size) for the
   context size you recommend.
4. Run M4 benchmarks (the Benchmark module) to tune and document the
   configuration.
5. Add the entry here using the template below, in **both language versions**
   of this document, in the same commit.

Template:

```markdown
### <model name> — <quantization> (verified | optimized)

- **Files tested**: <exact .gguf names and approximate sizes>
- **Configuration proven**: <flags the Suite emits for this model>
- **Measured behavior**: <VRAM, layers offloaded, usable ctx, approx. tokens/s>
- **Evidence**: <M4 benchmark runs / memory breakdowns on <hardware>>
- **Verified against**: llama.cpp <build> · <date>
```

> Note: entries state the runtime build used for the record. The registry
> describes what the project has measured; it does not promise identical
> numbers on other hardware — it promises the configuration is proven to work
> on the hardware stated.
