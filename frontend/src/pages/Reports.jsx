// frontend/src/pages/Reports.jsx
import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, Trash2, GitCompare, ArrowLeft, Info, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import JudgePanel from "../components/JudgePanel.jsx";
import { alignPairResults, pairStats } from "../lib/pairAlign.js";

function fmtDate(iso) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
}

function fmtJudgeAvg(score) {
  return score != null ? `${Number(score).toFixed(1)}/10` : "—";
}

function judgeBadgeClasses(score) {
  if (score >= 7) return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (score >= 4) return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  return "bg-red-500/15 text-red-400 border-red-500/30";
}

function JudgeScoreBadge({ score }) {
  if (score == null) return <span className="text-glyvex-muted">—</span>;
  const shown = Number.isInteger(score) ? score : Math.round(score * 10) / 10;
  return (
    <span className={"inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium " + judgeBadgeClasses(score)}>
      {shown}/10
    </span>
  );
}

function ReasoningCell({ reasoning }) {
  if (!reasoning) return <span className="text-glyvex-muted">—</span>;
  return (
    <span title={reasoning} className="inline-flex text-glyvex-muted hover:text-glyvex-text cursor-help">
      <Info size={14} />
    </span>
  );
}

// G5: la tabla de métricas agregadas se comparte entre CompareView (elección
// manual de dos runs) y PairView (par A/B), que son la misma fila de métricas.
function buildCompareMetrics(t) {
  return [
    [t("reports.compare.model"), (r) => r.config.model_name || "—"],
    [t("reports.compare.sets"), (r) => r.config.sets.join(", ")],
    [t("reports.compare.totalPrompts"), (r) => r.summary?.total_prompts ?? "—"],
    [t("reports.compare.completed"), (r) => r.summary?.completed ?? "—"],
    [t("reports.compare.errors"), (r) => r.summary?.errors ?? "—"],
    [t("reports.compare.avgTps"), (r) => r.summary?.avg_tps ?? "—"],
    [t("reports.compare.avgTtft"), (r) => r.summary?.avg_ttft_ms ?? "—"],
    [t("reports.compare.avgTokens"), (r) => r.summary?.avg_tokens ?? "—"],
    [t("reports.compare.keywordHitRate"), (r) => r.summary ? `${(r.summary.keyword_hit_rate * 100).toFixed(0)}%` : "—"],
    [t("reports.compare.avgJudgeScore"), (r) => r.summary?.avg_judge_score != null ? `${r.summary.avg_judge_score.toFixed(1)}/10` : "—"],
    [t("reports.compare.totalDuration"), (r) => r.summary?.total_duration_s ?? "—"],
  ];
}

function RunDetail({ run, onBack, onRunUpdated }) {
  const { t } = useTranslation();
  const results = run.results || [];
  const avgJudge = run.summary?.avg_judge_score;
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-glyvex-bg-muted hover:text-glyvex-text"><ArrowLeft size={14} /> {t("reports.backToHistory")}</button>
      <div className="bg-glyvex-card rounded-lg border border-glyvex-border-soft p-5 space-y-2">
        <p className="text-sm"><span className="text-glyvex-muted">{t("reports.detail.model")}:</span> {run.config.model_name || "—"}</p>
        <p className="text-sm"><span className="text-glyvex-muted">{t("chatSidebar.endpoint")}:</span> {run.config.endpoint}</p>
        <p className="text-sm"><span className="text-glyvex-muted">{t("reports.compare.sets")}:</span> {run.config.sets.join(", ")}</p>
        {Array.isArray(run.config.categories) && run.config.categories.length > 0 && (
          <p className="text-sm"><span className="text-glyvex-muted">{t("benchmark.categories.title")}:</span> {run.config.categories.join(", ")}</p>
        )}
        {Array.isArray(run.config.prompts) && run.config.prompts.length > 0 && (
          <p className="text-sm"><span className="text-glyvex-muted">{t("benchmark.prompts.title")}:</span> {run.config.prompts.join(", ")}</p>
        )}
        <p className="text-sm"><span className="text-glyvex-muted">{t("reports.detail.started")}:</span> {fmtDate(run.started_at)}</p>
        <p className="text-sm"><span className="text-glyvex-muted">{t("reports.detail.finished")}:</span> {fmtDate(run.finished_at)}</p>
        <p className="text-sm"><span className="text-glyvex-muted">{t("reports.detail.status")}:</span> {run.status}</p>
      </div>
      {run.summary && (
        <div className="flex flex-wrap gap-3 text-sm">
          <span className="bg-glyvex-card border border-glyvex-border-soft rounded-md px-3 py-1.5">{t("benchmark.summary.avgTps")}: <b>{run.summary.avg_tps}</b></span>
          <span className="bg-glyvex-card border border-glyvex-border-soft rounded-md px-3 py-1.5">{t("benchmark.summary.avgTtft")}: <b>{run.summary.avg_ttft_ms}ms</b></span>
          <span className="bg-glyvex-card border border-glyvex-border-soft rounded-md px-3 py-1.5">{t("benchmark.summary.keywordHitRate")}: <b>{(run.summary.keyword_hit_rate * 100).toFixed(0)}%</b></span>
          <span className="bg-glyvex-card border border-glyvex-border-soft rounded-md px-3 py-1.5">{t("benchmark.summary.errors")}: <b>{run.summary.errors}</b></span>
          {avgJudge != null && (
            <span className="bg-glyvex-card border border-glyvex-border-soft rounded-md px-3 py-1.5">{t("reports.detail.avgJudgeScore")}: <b>{fmtJudgeAvg(avgJudge)}</b></span>
          )}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-glyvex-card text-left text-glyvex-muted">
              <th className="px-3 py-2 font-medium">{t("benchmark.table.set")}</th><th className="px-3 py-2 font-medium">{t("benchmark.table.prompt")}</th>
              <th className="px-3 py-2 font-medium">t/s</th><th className="px-3 py-2 font-medium">TTFT</th>
              <th className="px-3 py-2 font-medium">Tokens</th><th className="px-3 py-2 font-medium">{t("benchmark.table.keywords")}</th>
              <th className="px-3 py-2 font-medium">{t("benchmark.table.scoreJudge")}</th><th className="px-3 py-2 font-medium">{t("benchmark.table.reasoning")}</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r, i) => {
              const found = r.keywords_found || [];
              const missing = r.keywords_missing || [];
              return (
                <tr key={`${r.set_id}-${r.prompt_id}-${i}`} className="border-t border-glyvex-border-soft">
                  <td className="px-3 py-2 text-glyvex-muted">{r.set_id}</td>
                  <td className="px-3 py-2">{r.prompt_title}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{r.metrics?.tps?.toFixed(1) ?? "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{r.metrics?.ttft_ms ?? "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{r.metrics?.tokens_generated ?? "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{found.length}/{found.length + missing.length}</td>
                  <td className="px-3 py-2"><JudgeScoreBadge score={r.score_judge} /></td>
                  <td className="px-3 py-2"><ReasoningCell reasoning={r.judge_reasoning} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {run.summary && avgJudge == null && (
        <div className="bg-glyvex-card rounded-lg border border-glyvex-border-soft p-5">
          <p className="text-sm text-glyvex-muted">
            {t("reports.detail.notEvaluated")}
          </p>
        </div>
      )}
      {/* K2.c: juzgar un run persistido desde Reports. El backend solo juzga
          los results sin score_judge, por eso el panel sirve también para
          re-juzgar runs parcialmente evaluados. */}
      {results.length > 0 && (
        <JudgePanel
          key={run.run_id}
          runId={run.run_id}
          totalResults={results.length}
          runEndpoint={run.config?.endpoint}
          runApiKey={run.config?.api_key || null}
          initialAvgScore={avgJudge ?? null}
          onRunRefreshed={onRunUpdated}
        />
      )}
    </div>
  );
}

function CompareView({ runA, runB, onBack }) {
  const { t } = useTranslation();
  const metrics = buildCompareMetrics(t);
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-glyvex-bg-muted hover:text-glyvex-text"><ArrowLeft size={14} /> {t("reports.backToHistory")}</button>
      <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-glyvex-card text-left text-glyvex-muted">
              <th className="px-3 py-2 font-medium">{t("reports.compare.metric")}</th>
              <th className="px-3 py-2 font-medium">{t("reports.compare.runA", { date: fmtDate(runA.started_at) })}</th>
              <th className="px-3 py-2 font-medium">{t("reports.compare.runB", { date: fmtDate(runB.started_at) })}</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([label, getValue]) => (
              <tr key={label} className="border-t border-glyvex-border-soft">
                <td className="px-3 py-2 text-glyvex-bg-muted">{label}</td>
                <td className="px-3 py-2">{getValue(runA)}</td>
                <td className="px-3 py-2">{getValue(runB)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// G5 v1 PairView: par A/B prompt por prompt. La alineación es client-side con
// pairAlign.js (los dos runs mantienen sus run_id propios, así cada JudgePanel
// juzga solo su lado). Las respuestas largas no inflan la vista: cada fila va
// colapsada y solo la expandida muestra los textos completos.
function PairSideSummary({ result }) {
  if (!result) return <span className="text-glyvex-muted">—</span>;
  if (result.error) {
    return (
      <span title={result.error} className="text-red-400 text-xs truncate max-w-40 inline-block align-middle">
        {result.error}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-glyvex-muted">{result.metrics?.tps?.toFixed(1) ?? "—"}</span>
      <span className="text-glyvex-muted">{result.metrics?.ttft_ms ?? "—"}</span>
      <JudgeScoreBadge score={result.score_judge} />
    </span>
  );
}

function PairSideDetail({ result, t }) {
  if (!result) return <p className="text-xs text-glyvex-muted">{t("reports.pair.noSide")}</p>;
  if (result.error) return <p className="text-xs text-red-400">{t("benchmark.row.error", { msg: result.error })}</p>;
  return (
    <div className="space-y-2">
      {result.thinking && (
        <div><p className="text-glyvex-muted mb-1">{t("benchmark.row.thinking")}</p><pre className="whitespace-pre-wrap font-mono text-glyvex-muted bg-glyvex-surface-code p-2 rounded max-h-64 overflow-y-auto">{result.thinking}</pre></div>
      )}
      <div><p className="text-glyvex-muted mb-1">{t("benchmark.row.response")}</p><pre className="whitespace-pre-wrap font-mono text-glyvex-text bg-glyvex-surface-code p-2 rounded max-h-64 overflow-y-auto">{result.response}</pre></div>
      {result.judge_reasoning && (
        <div>
          <p className="text-glyvex-muted mb-1 flex items-center gap-2">
            <span>{t("benchmark.row.judge", { model: result.judge_model ? ` (${result.judge_model})` : "" })}</span>
            <JudgeScoreBadge score={result.score_judge} />
          </p>
          <pre className="whitespace-pre-wrap font-mono text-glyvex-muted bg-glyvex-surface-code p-2 rounded">{result.judge_reasoning}</pre>
        </div>
      )}
    </div>
  );
}

function PairView({ runA, runB, onBack }) {
  const { t } = useTranslation();
  const [expandedKey, setExpandedKey] = useState(null);
  const rows = useMemo(
    () => alignPairResults(runA.results || [], runB.results || []),
    [runA, runB],
  );
  const stats = pairStats(rows);
  const metrics = buildCompareMetrics(t);
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-glyvex-bg-muted hover:text-glyvex-text"><ArrowLeft size={14} /> {t("reports.backToHistory")}</button>
      <div>
        <h2 className="text-lg font-semibold">{t("reports.pair.title")}</h2>
        <p className="text-xs text-glyvex-muted mt-1">{t("reports.pair.seqNote")}</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-glyvex-card text-left text-glyvex-muted">
              <th className="px-3 py-2 font-medium">{t("reports.compare.metric")}</th>
              <th className="px-3 py-2 font-medium">{t("reports.compare.runA", { date: fmtDate(runA.started_at) })}</th>
              <th className="px-3 py-2 font-medium">{t("reports.compare.runB", { date: fmtDate(runB.started_at) })}</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([label, getValue]) => (
              <tr key={label} className="border-t border-glyvex-border-soft">
                <td className="px-3 py-2 text-glyvex-bg-muted">{label}</td>
                <td className="px-3 py-2">{getValue(runA)}</td>
                <td className="px-3 py-2">{getValue(runB)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-glyvex-muted">
        {t("reports.pair.aligned", { count: stats.aligned })}
        {stats.onlyA > 0 && <> · {t("reports.pair.onlyA", { count: stats.onlyA })}</>}
        {stats.onlyB > 0 && <> · {t("reports.pair.onlyB", { count: stats.onlyB })}</>}
      </p>
      <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-glyvex-card text-left text-glyvex-muted">
              <th className="px-3 py-2 font-medium">{t("benchmark.table.set")}</th>
              <th className="px-3 py-2 font-medium">{t("benchmark.table.prompt")}</th>
              <th className="px-3 py-2 font-medium">t/s · TTFT · {t("benchmark.table.scoreJudge")}</th>
              <th className="px-3 py-2 font-medium">t/s · TTFT · {t("benchmark.table.scoreJudge")}</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Fragment key={row.key}>
                <tr className="border-t border-glyvex-border-soft hover:bg-glyvex-veil cursor-pointer"
                  onClick={() => setExpandedKey((prev) => (prev === row.key ? null : row.key))}>
                  <td className="px-3 py-2 text-glyvex-muted">{row.set_id}</td>
                  <td className="px-3 py-2 truncate max-w-xs">{row.title}</td>
                  <td className="px-3 py-2"><PairSideSummary result={row.a} /></td>
                  <td className="px-3 py-2"><PairSideSummary result={row.b} /></td>
                  <td className="px-3 py-2 text-glyvex-muted">{expandedKey === row.key ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                </tr>
                {expandedKey === row.key && (
                  <tr className="border-t border-glyvex-border-soft bg-glyvex-veil-box">
                    <td colSpan={5} className="px-3 py-3 text-xs">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div>
                          <p className="text-glyvex-muted mb-1">{t("reports.pair.responseA", { date: fmtDate(runA.started_at) })}</p>
                          <PairSideDetail result={row.a} t={t} />
                        </div>
                        <div>
                          <p className="text-glyvex-muted mb-1">{t("reports.pair.responseB", { date: fmtDate(runB.started_at) })}</p>
                          <PairSideDetail result={row.b} t={t} />
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="p-4 text-sm text-glyvex-muted">{t("reports.pair.noResults")}</p>
        )}
      </div>
      {/* Cada lado conserva su run_id propio: juzgar A no toca los scores de B. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(runA.results || []).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-glyvex-muted uppercase tracking-wide">{t("reports.pair.judgeA")}</p>
            <JudgePanel
              key={runA.run_id}
              runId={runA.run_id}
              totalResults={(runA.results || []).length}
              runEndpoint={runA.config?.endpoint}
              runApiKey={runA.config?.api_key || null}
              initialAvgScore={runA.summary?.avg_judge_score ?? null}
            />
          </div>
        )}
        {(runB.results || []).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-glyvex-muted uppercase tracking-wide">{t("reports.pair.judgeB")}</p>
            <JudgePanel
              key={runB.run_id}
              runId={runB.run_id}
              totalResults={(runB.results || []).length}
              runEndpoint={runB.config?.endpoint}
              runApiKey={runB.config?.api_key || null}
              initialAvgScore={runB.summary?.avg_judge_score ?? null}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function Reports() {
  const { t } = useTranslation();
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [compareIds, setCompareIds] = useState([]);
  const [viewRun, setViewRun] = useState(null);
  const [compareRuns, setCompareRuns] = useState(null);
  const [pairView, setPairView] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // G5: deep-link desde Benchmark («Abrir comparación» → /reports?pair=<runB>).
  const [searchParams] = useSearchParams();

  function loadHistory() {
    setLoading(true);
    fetch("/api/benchmark/history").then((r) => r.json()).then(setHistory).catch(() => {}).finally(() => setLoading(false));
  }

  async function openPair(runId) {
    try {
      const resB = await fetch(`/api/benchmark/history/${runId}`);
      if (!resB.ok) {
        setLoadError(t("reports.loadFailed", { status: resB.status }));
        return;
      }
      const runB = await resB.json();
      // El run A puede haber sido borrado: PairView lo muestra como referencia
      // eliminada en vez de romper (decision de diseño §2.4).
      const refId = runB.config?.compares_with;
      let runA = null;
      if (refId) {
        const resA = await fetch(`/api/benchmark/history/${refId}`);
        if (resA.ok) runA = await resA.json();
      }
      setLoadError(null);
      setPairView({ runA, runB });
    } catch (err) {
      setLoadError(t("reports.loadFailed", { status: err.message }));
    }
  }

  useEffect(() => { loadHistory(); }, []);

  useEffect(() => {
    const pairParam = searchParams.get("pair");
    if (pairParam) openPair(pairParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleCompare(runId) {
    setCompareIds((prev) => {
      if (prev.includes(runId)) return prev.filter((id) => id !== runId);
      if (prev.length >= 2) return [prev[1], runId];
      return [...prev, runId];
    });
  }

  async function viewRunDetail(runId) {
    // El try/catch cubre el rechazo del fetch (backend caído), igual que doCompare.
    try {
      const res = await fetch(`/api/benchmark/history/${runId}`);
      if (!res.ok) {
        setLoadError(t("reports.loadFailed", { status: res.status }));
        return;
      }
      setLoadError(null);
      setViewRun(await res.json());
    } catch (err) {
      setLoadError(t("reports.loadFailed", { status: err.message }));
    }
  }

  async function doCompare() {
    if (compareIds.length !== 2) return;
    try {
      const [a, b] = await Promise.all(compareIds.map(async (id) => {
        const res = await fetch(`/api/benchmark/history/${id}`);
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      }));
      setLoadError(null);
      setCompareRuns([a, b]);
    } catch (err) {
      setLoadError(t("reports.loadFailed", { status: err.message }));
    }
  }

  async function deleteRun(runId) {
    await fetch(`/api/benchmark/run/${runId}`, { method: "DELETE" }).catch(() => {});
    setCompareIds((prev) => prev.filter((id) => id !== runId));
    loadHistory();
  }

  if (viewRun) return <RunDetail run={viewRun} onBack={() => setViewRun(null)} onRunUpdated={setViewRun} />;
  if (compareRuns) return <CompareView runA={compareRuns[0]} runB={compareRuns[1]} onBack={() => setCompareRuns(null)} />;
  if (pairView) {
    if (!pairView.runA) {
      return (
        <div className="space-y-4">
          <p className="border border-amber-500/40 bg-amber-500/10 rounded-md p-3 text-sm text-amber-300">{t("reports.pair.missingReference")}</p>
          <RunDetail run={pairView.runB} onBack={() => setPairView(null)} onRunUpdated={(updated) => setPairView({ runA: null, runB: updated })} />
        </div>
      );
    }
    return <PairView runA={pairView.runA} runB={pairView.runB} onBack={() => setPairView(null)} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Reports</h1>
        <button type="button" onClick={doCompare} disabled={compareIds.length !== 2}
          className="flex items-center gap-2 px-3 py-2 rounded-md text-sm border border-glyvex-border-soft text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card disabled:opacity-40">
          <GitCompare size={14} />{t("reports.compareSelected", { n: compareIds.length })}
        </button>
      </div>
      {loadError && (
        <p className="text-sm text-red-400">{loadError}</p>
      )}
      {loading ? (
        <p className="text-sm text-glyvex-bg-muted">{t("reports.loading")}</p>
      ) : history.length === 0 ? (
        <p className="text-sm text-glyvex-bg-muted">{t("reports.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-glyvex-border-soft">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-glyvex-card text-left text-glyvex-muted">
                <th className="px-3 py-2 font-medium"></th>
                <th className="px-3 py-2 font-medium">{t("reports.table.date")}</th><th className="px-3 py-2 font-medium">{t("reports.table.model")}</th>
                <th className="px-3 py-2 font-medium">{t("reports.compare.sets")}</th><th className="px-3 py-2 font-medium">{t("reports.table.prompts")}</th>
                <th className="px-3 py-2 font-medium">{t("benchmark.summary.avgTps")}</th><th className="px-3 py-2 font-medium">{t("reports.table.avgJudge")}</th>
                <th className="px-3 py-2 font-medium">{t("reports.table.duration")}</th>
                <th className="px-3 py-2 font-medium">{t("reports.table.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {history.map((run) => (
                <tr key={run.run_id} className="border-t border-glyvex-border-soft hover:bg-glyvex-veil">
                  <td className="px-3 py-2"><input type="checkbox" checked={compareIds.includes(run.run_id)} onChange={() => toggleCompare(run.run_id)} className="accent-glyvex-accent w-4 h-4" /></td>
                  <td className="px-3 py-2 text-glyvex-muted">{fmtDate(run.started_at)}</td>
                  <td className="px-3 py-2">
                    {run.model_name || "—"}
                    {run.compares_with && (
                      <span className="ml-2 inline-flex px-1.5 py-0.5 rounded border text-[10px] font-medium bg-sky-500/15 text-sky-400 border-sky-500/30">A/B</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-glyvex-muted">
                    {(run.sets || []).join(", ")}
                    {Array.isArray(run.categories) && run.categories.length > 0 && (
                      <span className="block text-xs opacity-75">{t("benchmark.categories.title")}: {run.categories.join(", ")}</span>
                    )}
                    {Array.isArray(run.prompts) && run.prompts.length > 0 && (
                      <span className="block text-xs opacity-75">{t("benchmark.prompts.title")}: {run.prompts.length}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-glyvex-muted">{run.summary?.total_prompts ?? "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{run.summary?.avg_tps ?? "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{run.summary?.avg_judge_score ? `${run.summary.avg_judge_score.toFixed(1)}/10` : "—"}</td>
                  <td className="px-3 py-2 text-glyvex-muted">{run.summary?.total_duration_s ? `${run.summary.total_duration_s}s` : "—"}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2">
                      {run.compares_with && (
                        <button type="button" onClick={() => openPair(run.run_id)} className="text-glyvex-muted hover:text-glyvex-text" aria-label={t("reports.pair.open")} title={t("reports.pair.open")}><GitCompare size={14} /></button>
                      )}
                      <button type="button" onClick={() => viewRunDetail(run.run_id)} className="text-glyvex-muted hover:text-glyvex-text" aria-label={t("reports.table.view")}><Eye size={14} /></button>
                      <button type="button" onClick={() => deleteRun(run.run_id)} className="text-glyvex-muted hover:text-red-400" aria-label={t("reports.table.delete")}><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
