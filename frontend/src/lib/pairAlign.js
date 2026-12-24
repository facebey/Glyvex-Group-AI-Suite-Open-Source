// frontend/src/lib/pairAlign.js
// G5 v1: alinea los results de un par A/B por (set_id, prompt_id), client-side y
// sin red (GET /run/{id}/results ya trae todo). El orden base es el de A (el run
// de referencia); los prompts que solo existen en B se agregan al final, nunca se
// ocultan. Con repetitions > 1 hay varias entradas por mismo prompt: se emparejan
// por posición dentro del grupo, que es el orden de corrida en ambos lados.
// Ver Files\Docs\design\g5-comparativa-benchmark.md §2.3.

export function resultKey(result) {
  return `${result.set_id}::${result.prompt_id}`;
}

function groupByPrompt(results) {
  const groups = new Map();
  for (const r of results || []) {
    const key = resultKey(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return groups;
}

export function alignPairResults(resultsA = [], resultsB = []) {
  const groupsA = groupByPrompt(resultsA);
  const groupsB = groupByPrompt(resultsB);
  const rows = [];
  const seen = new Set();

  const pushGroup = (key, listA, listB) => {
    const count = Math.max(listA.length, listB.length);
    for (let i = 0; i < count; i++) {
      const a = listA[i] ?? null;
      const b = listB[i] ?? null;
      const ref = a || b;
      rows.push({
        // Con repeticiones el mismo (set,prompt) produce varias filas: el sufijo
        // #i mantiene las keys de React únicas.
        key: count > 1 ? `${key}#${i}` : key,
        set_id: ref.set_id,
        prompt_id: ref.prompt_id,
        title: ref.prompt_title || ref.prompt_id,
        a,
        b,
      });
    }
  };

  for (const r of resultsA || []) {
    const key = resultKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    pushGroup(key, groupsA.get(key) || [], groupsB.get(key) || []);
  }
  for (const r of resultsB || []) {
    const key = resultKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    pushGroup(key, [], groupsB.get(key) || []);
  }
  return rows;
}

export function pairStats(rows = []) {
  const stats = { aligned: 0, onlyA: 0, onlyB: 0, errorsA: 0, errorsB: 0 };
  for (const row of rows) {
    if (row.a && row.b) stats.aligned += 1;
    else if (row.a) stats.onlyA += 1;
    else stats.onlyB += 1;
    if (row.a?.error) stats.errorsA += 1;
    if (row.b?.error) stats.errorsB += 1;
  }
  return stats;
}
