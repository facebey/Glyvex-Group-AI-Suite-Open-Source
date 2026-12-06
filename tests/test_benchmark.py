"""Tests de benchmark.py — sets reales, runner asyncio.Task, keywords, historial, cancelación, persistencia en SQLite."""

import json
from pathlib import Path

import benchmark as benchmark_module
from helpers import wait_until
from mock_llm_server import COMPLETION_REQUESTS, reset_completion_requests

BACKEND_PROMPTS_DIR = Path(__file__).resolve().parent.parent / "backend" / "prompts"


async def _run_and_wait_completed(client, sets, timeout=5.0, **extra_config):
    res = await client.post(
        "/api/benchmark/run",
        json={"endpoint": "http://127.0.0.1:18080", "model_name": "test-model", "sets": sets, **extra_config},
    )
    assert res.status_code == 200
    run = res.json()
    run_id = run["run_id"]

    async def is_done():
        current = (await client.get(f"/api/benchmark/run/{run_id}")).json()
        return current["status"] in ("completed", "error", "cancelled")

    finished = await wait_until(is_done, timeout=timeout)
    assert finished, "el benchmark no terminó dentro del timeout"

    final = (await client.get(f"/api/benchmark/run/{run_id}")).json()
    return final


# --------------------------------------------------------------------------
# Contenido real de backend/prompts/ (sin mock, sin red)
# --------------------------------------------------------------------------


async def test_sets_loaded(client):
    res = await client.get("/api/benchmark/sets")
    assert res.status_code == 200
    data = res.json()
    assert len(data) >= 6
    ids = {s["id"] for s in data}
    assert {"coder", "math", "science", "logic", "spanish", "infra_network"} <= ids


async def test_coder_set_has_10_prompts(client):
    res = await client.get("/api/benchmark/sets/coder")
    assert res.status_code == 200
    data = res.json()
    assert len(data["prompts"]) == 10


async def test_infra_set_has_8_prompts(client):
    res = await client.get("/api/benchmark/sets/infra_network")
    assert res.status_code == 200
    data = res.json()
    assert len(data["prompts"]) == 8


def test_all_prompt_jsons_valid():
    json_files = sorted(BACKEND_PROMPTS_DIR.glob("*.json"))
    assert len(json_files) >= 6

    for path in json_files:
        data = json.loads(path.read_text(encoding="utf-8"))
        assert "id" in data
        assert "name" in data
        assert isinstance(data["prompts"], list)
        assert len(data["prompts"]) > 0
        for prompt in data["prompts"]:
            assert "id" in prompt
            assert "title" in prompt
            assert "prompt" in prompt
            assert "expected_keywords" in prompt


# --------------------------------------------------------------------------
# Runner real contra mock_llama_server, con un set efímero e in-memory
# --------------------------------------------------------------------------


async def test_run_returns_run_id(client, mock_llama_server, custom_prompt_set):
    res = await client.post(
        "/api/benchmark/run",
        json={"endpoint": mock_llama_server, "model_name": "test-model", "sets": [custom_prompt_set]},
    )
    assert res.status_code == 200
    data = res.json()
    assert "run_id" in data and data["run_id"]
    assert data["status"] == "running"


async def test_run_saves_to_disk(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    assert final["status"] == "completed"

    json_path = benchmark_module.RUNS_DIR / f"{final['run_id']}.json"
    assert json_path.exists()

    on_disk = json.loads(json_path.read_text(encoding="utf-8"))
    assert on_disk["run_id"] == final["run_id"]


async def test_metrics_captured(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    result = final["results"][0]
    assert result["metrics"] is not None
    assert "tps" in result["metrics"]
    assert "ttft_ms" in result["metrics"]
    assert "tokens_generated" in result["metrics"]
    assert result["metrics"]["tokens_generated"] == 2  # "Hola" + " mundo"


async def test_keyword_check_found(client, mock_llama_server, custom_prompt_set):
    # custom_prompt_set pide expected_keywords=["Hola", "cache"] contra una
    # respuesta mockeada literal "Hola mundo".
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    result = final["results"][0]
    assert "Hola" in result["keywords_found"]


async def test_keyword_check_missing(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    result = final["results"][0]
    assert "cache" in result["keywords_missing"]


async def test_history_shows_run(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)

    history = (await client.get("/api/benchmark/history")).json()
    assert any(entry["run_id"] == final["run_id"] for entry in history)


async def test_cancel_run(client, mock_llama_server, custom_prompt_set):
    # repetitions alto para tener margen de sobra entre el POST /run y el
    # DELETE — cada repetición contra el mock tarda ~20ms, así que 30
    # repeticiones dan un buen colchón para cancelar a mitad de camino.
    res = await client.post(
        "/api/benchmark/run",
        json={
            "endpoint": mock_llama_server,
            "model_name": "test-model",
            "sets": [custom_prompt_set],
            "repetitions": 30,
        },
    )
    run_id = res.json()["run_id"]

    del_res = await client.delete(f"/api/benchmark/run/{run_id}")
    assert del_res.status_code == 200
    assert del_res.json().get("cancelled") is True

    async def is_cancelled():
        current = (await client.get(f"/api/benchmark/run/{run_id}")).json()
        return current["status"] == "cancelled"

    assert await wait_until(is_cancelled, timeout=5.0)


async def test_cancel_run_antes_del_primer_step(client, mock_llama_server, custom_prompt_set):
    """D2: cancelar MUY temprano — el DELETE llega antes de que el task
    ejecute su primer step. En Python >= 3.12 el CancelledError nunca se
    entrega a la coroutine, así que el done-callback de start() debe dejar
    el run en 'cancelled' (y no 'running' para siempre)."""
    res = await client.post(
        "/api/benchmark/run",
        json={
            "endpoint": mock_llama_server,
            "model_name": "test-model",
            "sets": [custom_prompt_set],
        },
    )
    run_id = res.json()["run_id"]

    # Sin margen artificial: el POST devolvió hace un instante, el task
    # recién estaba programado en el event loop.
    del_res = await client.delete(f"/api/benchmark/run/{run_id}")
    assert del_res.status_code == 200
    assert del_res.json().get("cancelled") is True

    async def is_cancelled():
        current = (await client.get(f"/api/benchmark/run/{run_id}")).json()
        return current["status"] == "cancelled"

    assert await wait_until(is_cancelled, timeout=5.0)


# --------------------------------------------------------------------------
# Persistencia en SQLite (módulo M7) — la DB de estos tests es in-memory,
# aislada por el autouse _isolated_state de conftest.py.
# --------------------------------------------------------------------------


async def test_run_saved_to_db(client, mock_llama_server, custom_prompt_set):
    """Un run completado queda registrado en la DB."""
    from database import BenchmarkRunRow, get_session

    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    assert final["status"] == "completed"

    async with get_session() as session:
        row = await session.get(BenchmarkRunRow, final["run_id"])
        assert row is not None
        assert row.status == "completed"


async def test_history_reads_from_db(client, mock_llama_server, custom_prompt_set):
    """GET /history lee desde la DB (no solo desde JSON)."""
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)

    history = (await client.get("/api/benchmark/history")).json()
    assert any(entry["run_id"] == final["run_id"] for entry in history)


async def test_delete_run_removes_from_db(client, mock_llama_server, custom_prompt_set):
    """DELETE /run/{id} elimina el run de la DB además del JSON."""
    from database import BenchmarkRunRow, get_session

    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    run_id = final["run_id"]

    await client.delete(f"/api/benchmark/run/{run_id}")

    async with get_session() as session:
        row = await session.get(BenchmarkRunRow, run_id)
        assert row is None


def test_parse_judge_payload_variants():
    """El parser del judge tolera prosa/backticks/<think> y rechaza basura."""
    parse = benchmark_module._parse_judge_payload
    assert parse('{"score": 8.5, "reasoning": "ok"}') == (8.5, "ok")
    assert parse('```json\n{"score": 7, "reasoning": "bien"}\n```') == (7.0, "bien")
    assert parse('Antes de decidir:\n{"score": 9, "reasoning": "muy bien"}') == (9.0, "muy bien")
    assert parse('<think>pensando</think>{"score": 6, "reasoning": "aceptable"} listo') == (6.0, "aceptable")
    # Score fuera de 1–10 se clampéa.
    assert parse('{"score": 15, "reasoning": "x"}')[0] == 10.0
    assert parse("Hola mundo") is None
    assert parse('{"reasoning": "sin score"}') is None


async def test_run_accepts_external_api_key(client, mock_llama_server, custom_prompt_set):
    """K2.a: /run acepta api_key para endpoints externos protegidos y el run lo
    refleja en su config (es el contrato que consume la UI de Benchmark)."""
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, api_key="sk-externo"
    )
    assert final["config"]["api_key"] == "sk-externo"


async def test_api_key_no_se_persiste_en_json_ni_db(client, mock_llama_server, custom_prompt_set):
    """SEC2-04: la api_key se usa durante el run pero no queda en claro ni en
    el JSON de data/benchmarks ni en la columna config de la DB."""
    from database import BenchmarkRunRow, get_session

    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, api_key="sk-externo"
    )

    on_disk = json.loads(
        (benchmark_module.RUNS_DIR / f"{final['run_id']}.json").read_text(encoding="utf-8")
    )
    assert on_disk["config"]["api_key"] == ""
    assert "sk-externo" not in json.dumps(on_disk)

    async with get_session() as session:
        row = await session.get(BenchmarkRunRow, final["run_id"])
        assert row is not None
        assert "sk-externo" not in (row.config or "")
        # El config sigue servido para lo que se relee (_loads_config_*): sin key.
        assert json.loads(row.config)["api_key"] == ""


async def test_run_releido_desde_disco_no_devuelve_api_key(client, mock_llama_server, custom_prompt_set):
    """Simula un reinicio del backend: el run ya no está en la memoria del
    manager y GET /run lo reconstruye desde el JSON con la key vacía."""
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, api_key="sk-externo"
    )
    benchmark_module.manager._runs.pop(final["run_id"], None)

    again = (await client.get(f"/api/benchmark/run/{final['run_id']}")).json()
    assert again["run_id"] == final["run_id"]
    assert again["config"]["api_key"] == ""
    assert "sk-externo" not in json.dumps(again)


async def test_json_legado_con_api_key_se_redacta_al_servir(client):
    """Los JSON escritos antes de la redaction pueden tener la key en claro:
    load_from_disk nunca la devuelve en GET /history/{run_id}."""
    run_id = "legado-sec204"
    payload = {
        "run_id": run_id,
        "started_at": "2026-12-01T00:00:00+00:00",
        "finished_at": "2026-12-01T00:05:00+00:00",
        "status": "completed",
        "config": {
            "endpoint": "http://127.0.0.1:18080",
            "api_key": "sk-vieja-en-claro",
            "model_name": "m",
            "sets": ["coder"],
        },
        "results": [],
        "summary": None,
    }
    benchmark_module.RUNS_DIR.mkdir(parents=True, exist_ok=True)
    (benchmark_module.RUNS_DIR / f"{run_id}.json").write_text(
        json.dumps(payload), encoding="utf-8"
    )

    res = await client.get(f"/api/benchmark/history/{run_id}")
    assert res.status_code == 200
    assert res.json()["config"]["api_key"] == ""


async def test_run_forwards_sampling_params(client, mock_llama_server, custom_prompt_set):
    """K2.b: el sampling del modo avanzado llega al body del endpoint; si no se
    configura, el payload no lo incluye (el endpoint conserva sus defaults)."""
    reset_completion_requests()
    final = await _run_and_wait_completed(
        client,
        [custom_prompt_set],
        top_p=0.9, top_k=40, min_p=0.05, repeat_penalty=1.05, seed=42,
    )
    for key, value in (("top_p", 0.9), ("top_k", 40), ("min_p", 0.05), ("repeat_penalty", 1.05), ("seed", 42)):
        assert final["config"][key] == value

    model_calls = [b for b in COMPLETION_REQUESTS if b.get("stream") is True]
    assert model_calls, "el runner no llamó al mock"
    for b in model_calls:
        assert b["top_p"] == 0.9 and b["top_k"] == 40 and b["min_p"] == 0.05
        assert b["repeat_penalty"] == 1.05 and b["seed"] == 42

    reset_completion_requests()
    await _run_and_wait_completed(client, [custom_prompt_set])
    plain_calls = [b for b in COMPLETION_REQUESTS if b.get("stream") is True]
    assert plain_calls
    for b in plain_calls:
        for key in ("top_p", "top_k", "min_p", "repeat_penalty", "seed"):
            assert key not in b


async def test_judge_completed_run_reflects_in_history(client, mock_llama_server, custom_prompt_set):
    """K2.c: juzgar un run ya terminado persiste score_judge y lo refleja en
    GET /history/{run_id}, que es exactamente lo que consume el JudgePanel de
    Reports sobre runs históricos."""
    final = await _run_and_wait_completed(client, [custom_prompt_set], endpoint=mock_llama_server)
    run_id = final["run_id"]
    hist0 = (await client.get(f"/api/benchmark/history/{run_id}")).json()
    assert all(r["score_judge"] is None for r in hist0["results"])

    res = await client.post(
        f"/api/benchmark/run/{run_id}/judge",
        json={"endpoint": mock_llama_server, "model": "judge-model", "api_key": ""},
    )
    assert res.status_code == 200
    events = [
        json.loads(line[len("data:"):].strip())
        for line in res.text.splitlines()
        if line.startswith("data:")
    ]
    done = [e for e in events if e.get("status") == "complete"]
    assert done, "el judge no emitió 'complete'"
    assert done[-1]["evaluated"] == 1
    assert done[-1]["avg_score"] == 8.0

    hist = (await client.get(f"/api/benchmark/history/{run_id}")).json()
    judged = hist["results"][0]
    assert judged["score_judge"] == 8.0
    assert judged["judge_model"] == "judge-model"
    assert judged["judge_reasoning"]
    assert hist["summary"]["avg_judge_score"] == 8.0

    # Idempotencia: sin pendientes, el judge completa con el avg existente y no
    # rompe (es el camino que recorre Reports cuando el run ya está evaluado).
    res2 = await client.post(
        f"/api/benchmark/run/{run_id}/judge",
        json={"endpoint": mock_llama_server, "model": "judge-model", "api_key": ""},
    )
    events2 = [
        json.loads(line[len("data:"):].strip())
        for line in res2.text.splitlines()
        if line.startswith("data:")
    ]
    done2 = [e for e in events2 if e.get("status") == "complete"]
    assert done2 and done2[0]["evaluated"] == 0
    assert done2[0]["avg_score"] == 8.0


async def test_migration_imports_existing_json(tmp_path):
    """Los JSONs existentes en data/benchmarks/ se importan a la DB al arrancar."""
    import database as db_module
    from database import BenchmarkRunRow, get_session, init_db

    runs_dir = tmp_path / "benchmarks"
    runs_dir.mkdir(exist_ok=True)
    test_run = {
        "run_id": "test-migration-123",
        "started_at": "2026-09-01T10:00:00+00:00",
        "finished_at": "2026-09-01T10:05:00+00:00",
        "status": "completed",
        "config": {"endpoint": "http://localhost:8080", "model_name": "test", "sets": ["coder"]},
        "results": [],
        "summary": {
            "total_prompts": 0, "completed": 0, "errors": 0,
            "avg_tps": 0, "avg_ttft_ms": 0, "avg_tokens": 0,
            "total_duration_s": 0, "keyword_hit_rate": 0,
        },
    }
    (runs_dir / "test-migration-123.json").write_text(
        json.dumps(test_run), encoding="utf-8"
    )

    original_runs_dir = db_module.RUNS_DIR
    db_module.RUNS_DIR = runs_dir
    try:
        await init_db()
        async with get_session() as session:
            row = await session.get(BenchmarkRunRow, "test-migration-123")
            assert row is not None
            assert row.status == "completed"
    finally:
        db_module.RUNS_DIR = original_runs_dir


# --------------------------------------------------------------------------
# K1 — selector de categorías: summaries, filtro en el run, historial
# --------------------------------------------------------------------------


async def test_set_summaries_include_categories(client):
    res = await client.get("/api/benchmark/sets")
    assert res.status_code == 200
    for s in res.json():
        assert isinstance(s["categories"], list)
        assert len(s["categories"]) > 0
        assert s["categories"] == sorted(s["categories"])
    coder = next(s for s in res.json() if s["id"] == "coder")
    assert "debug" in coder["categories"]


def _inject_category_set():
    """Set efímero de 2 prompts en categorías distintas (in-memory)."""
    test_set = benchmark_module.PromptSet(
        id="__cat_set__",
        name="Cat Set",
        description="Set efímero de 2 categorías para tests de K1",
        icon="🎯",
        prompts=[
            benchmark_module.PromptItem(
                id="c1", title="Prompt alpha", prompt="Decime hola",
                expected_keywords=[], category="alpha", difficulty="easy",
            ),
            benchmark_module.PromptItem(
                id="c2", title="Prompt beta", prompt="Decime hola",
                expected_keywords=[], category="beta", difficulty="easy",
            ),
        ],
    )
    benchmark_module.prompt_sets._sets["__cat_set__"] = test_set
    return "__cat_set__"


async def test_run_filters_by_category(client, mock_llama_server, custom_prompt_set):
    await benchmark_module.prompt_sets.ensure_loaded()
    cat_set_id = _inject_category_set()
    try:
        final = await _run_and_wait_completed(
            client, [cat_set_id], endpoint=mock_llama_server, categories=["alpha"],
        )
        assert final["status"] == "completed"
        assert len(final["results"]) == 1
        assert final["results"][0]["prompt_id"] == "c1"
        assert final["summary"]["total_prompts"] == 1
    finally:
        benchmark_module.prompt_sets._sets.pop("__cat_set__", None)


async def test_run_categories_no_match_errors(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, categories=["no-existe"],
    )
    assert final["status"] == "error"
    assert "categor" in (final.get("error") or "").lower()
    assert final["results"] == []


async def test_history_includes_categories(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, categories=["test"],
    )
    assert final["status"] == "completed"

    history = (await client.get("/api/benchmark/history")).json()
    entry = next(e for e in history if e["run_id"] == final["run_id"])
    assert entry["categories"] == ["test"]

    sin_filtro = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server,
    )
    assert sin_filtro["status"] == "completed"
    history = (await client.get("/api/benchmark/history")).json()
    entry2 = next(e for e in history if e["run_id"] == sin_filtro["run_id"])
    assert entry2["categories"] is None


async def test_run_filters_by_prompts(client, mock_llama_server, custom_prompt_set):
    cat_set_id = _inject_category_set()
    try:
        final = await _run_and_wait_completed(
            client, [cat_set_id], endpoint=mock_llama_server, prompts=["c1"],
        )
        assert final["status"] == "completed"
        assert len(final["results"]) == 1
        assert final["results"][0]["prompt_id"] == "c1"
        assert final["summary"]["total_prompts"] == 1
    finally:
        benchmark_module.prompt_sets._sets.pop("__cat_set__", None)


async def test_run_prompts_empty_list_errors(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, prompts=[],
    )
    assert final["status"] == "error"
    assert "prompts" in (final.get("error") or "").lower()
    assert final["results"] == []


async def test_run_prompts_combined_with_categories(client, mock_llama_server, custom_prompt_set):
    cat_set_id = _inject_category_set()
    try:
        # c1 es categoría alpha, c2 beta: la intersección deja solo c1.
        final = await _run_and_wait_completed(
            client, [cat_set_id], endpoint=mock_llama_server,
            categories=["alpha"], prompts=["c1", "c2"],
        )
        assert final["status"] == "completed"
        assert [r["prompt_id"] for r in final["results"]] == ["c1"]
    finally:
        benchmark_module.prompt_sets._sets.pop("__cat_set__", None)


async def test_run_prompts_no_match_errors(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, prompts=["no-existe"],
    )
    assert final["status"] == "error"
    assert "prompts" in (final.get("error") or "").lower()
    assert final["results"] == []


async def test_history_includes_prompts(client, mock_llama_server, custom_prompt_set):
    final = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server, prompts=["t1"],
    )
    assert final["status"] == "completed"

    history = (await client.get("/api/benchmark/history")).json()
    entry = next(e for e in history if e["run_id"] == final["run_id"])
    assert entry["prompts"] == ["t1"]

    sin_filtro = await _run_and_wait_completed(
        client, [custom_prompt_set], endpoint=mock_llama_server,
    )
    assert sin_filtro["status"] == "completed"
    history = (await client.get("/api/benchmark/history")).json()
    entry2 = next(e for e in history if e["run_id"] == sin_filtro["run_id"])
    assert entry2["prompts"] is None

# --------------------------------------------------------------------------
# SEC2-02/03 — guard de path traversal en ids (run_id / PromptSet.id)
# --------------------------------------------------------------------------

_SET_PAYLOAD_BASE = {
    'name': 'Set de test',
    'description': 'set para tests de validacion de id',
    'prompts': [
        {'id': 'p1', 'title': 't', 'prompt': 'p', 'category': 'test'},
    ],
}


async def test_post_set_rejects_traversal_id(client):
    res = await client.post('/api/benchmark/sets', json={**_SET_PAYLOAD_BASE, 'id': '..evil'})
    assert res.status_code == 422
    res = await client.post('/api/benchmark/sets', json={**_SET_PAYLOAD_BASE, 'id': '..\\\\evil'})
    assert res.status_code == 422
    res = await client.post('/api/benchmark/sets', json={**_SET_PAYLOAD_BASE, 'id': 'a/b'})
    assert res.status_code == 422


async def test_post_set_rejects_overlong_id(client):
    res = await client.post('/api/benchmark/sets', json={**_SET_PAYLOAD_BASE, 'id': 'a' * 65})
    assert res.status_code == 422


async def test_post_set_accepts_valid_id_inside_directory(client, tmp_path, monkeypatch):
    monkeypatch.setattr(benchmark_module.prompt_sets, 'directory', tmp_path / 'sets')
    res = await client.post('/api/benchmark/sets', json={**_SET_PAYLOAD_BASE, 'id': 'safe_id-1'})
    assert res.status_code == 200
    # El archivo queda SIEMPRE dentro del directorio de sets.
    assert (tmp_path / 'sets' / 'safe_id-1.json').exists()


async def test_delete_run_rejects_backslash_traversal(client):
    # Sin guard, DELETE /run/..\stray borraria <data>/stray.json (fuera de RUNS_DIR).
    stray = benchmark_module.RUNS_DIR.parent / 'stray.json'
    stray.write_text('{}', encoding='utf-8')
    res = await client.delete('/api/benchmark/run/..%5Cstray')
    assert res.status_code == 404
    assert stray.exists()


async def test_history_run_and_report_reject_traversal(client):
    parent = benchmark_module.RUNS_DIR.parent
    (parent / 'stray.html').write_text('<html>MARCADO</html>', encoding='utf-8')
    res = await client.get('/api/benchmark/history/..%5Cstray')
    assert res.status_code == 404
    res = await client.get('/api/benchmark/history/..%5Cstray/report')
    assert res.status_code == 404
    assert 'MARCADO' not in res.text
