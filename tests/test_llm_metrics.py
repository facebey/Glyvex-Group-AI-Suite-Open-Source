"""Tests de llm_metrics.py — parseo Prometheus, tasas, snapshot, poller y API."""

import asyncio
import collections
import json
import time
from pathlib import Path

import launcher as launcher_module
import llm_metrics as llm
import metrics as metrics_module
import session_tokens as st_module
from mock_llm_server import reset_metrics

SAMPLE = """# HELP llamacpp:prompt_tokens_total Number of prompt tokens processed.
# TYPE llamacpp:prompt_tokens_total counter
llamacpp:prompt_tokens_total 1500
llamacpp:tokens_predicted_total 820
llamacpp:tokens_predicted_seconds_total 9.5
llamacpp:requests_processing 1
llamacpp:requests_deferred 0
llamacpp:n_past_max 4096
llamacpp:kv_cache_usage_ratio NaN
llamacpp:n_busy_slots_per_decode{model="a"} 1
llamacpp:n_busy_slots_per_decode{model="b"} 2
garbage line without value
other_metric 7 1712345678000
"""


FIXTURES = Path(__file__).parent / "fixtures"


def _fixture_json(name):
    return json.loads((FIXTURES / name).read_text())


def _process(port=18080, state="running", backend="llama_server", **cfg) -> launcher_module.ProcessInfo:
    return launcher_module.ProcessInfo(
        process_id="proc-test",
        model_id="m",
        model_name="Qwen3-Test",
        backend=backend,
        state=state,
        pid=123,
        host="0.0.0.0",
        port=port,
        launch_config={"n_ctx": 32768, **cfg},
    )


# -- parseo ---------------------------------------------------------------------


def test_parse_prometheus():
    values = llm.parse_prometheus(SAMPLE)
    assert values["prompt_tokens_total"] == 1500
    assert values["tokens_predicted_seconds_total"] == 9.5
    assert values["n_past_max"] == 4096
    assert "kv_cache_usage_ratio" not in values        # NaN se ignora
    assert values["n_busy_slots_per_decode"] == 3      # etiquetas distintas se suman
    assert values["other_metric"] == 7                 # timestamp opcional
    assert "garbage" not in values


# -- tasas ----------------------------------------------------------------------


def test_rates_primer_scrape_sin_tasa():
    tracker = llm.RateTracker()
    rates = tracker.update("p", {"tokens_predicted_total": 100, "tokens_predicted_seconds_total": 2}, 1000.0)
    assert rates == llm.EMPTY_RATES
    assert all(v is None for v in rates.values())


def test_rates_generando_y_ocioso():
    tracker = llm.RateTracker()
    base = {"tokens_predicted_total": 100, "tokens_predicted_seconds_total": 2.0,
            "prompt_tokens_total": 50, "prompt_seconds_total": 0.1}
    tracker.update("p", base, 1000.0)

    gen = {"tokens_predicted_total": 240, "tokens_predicted_seconds_total": 3.0,
           "prompt_tokens_total": 450, "prompt_seconds_total": 0.3}
    rates = tracker.update("p", gen, 1002.0)
    assert rates["tg_tps"] == 140.0          # 140 tokens en 1 s de decode
    assert rates["pp_tps"] == 2000.0         # 400 tokens en 0,2 s
    assert rates["throughput_tps"] == 70.0   # 140 tokens en 2 s de reloj

    idle = tracker.update("p", gen, 1003.0)
    assert idle["tg_tps"] is None            # sin generación no hay velocidad
    assert idle["throughput_tps"] == 0.0     # pero sí throughput cero


def test_rates_reinicio_con_mismo_id():
    tracker = llm.RateTracker()
    tracker.update("p", {"tokens_predicted_total": 5000, "tokens_predicted_seconds_total": 50}, 1000.0)
    after_restart = tracker.update("p", {"tokens_predicted_total": 30, "tokens_predicted_seconds_total": 0.3}, 1001.0)
    assert after_restart == llm.EMPTY_RATES
    # La siguiente lectura ya calcula contra el valor post-reinicio.
    ok = tracker.update("p", {"tokens_predicted_total": 130, "tokens_predicted_seconds_total": 1.3}, 1002.0)
    assert ok["tg_tps"] == 100.0


# -- snapshot -------------------------------------------------------------------


def test_snapshot_sin_kv_cache_usa_pico():
    values = llm.parse_prometheus(SAMPLE)
    snap = llm.build_snapshot(_process(), values, {**llm.EMPTY_RATES, "tg_tps": 80.0, "throughput_tps": 40.0}, None)
    assert snap.scrape_ok
    assert snap.ctx_total == 32768
    assert snap.ctx_used is None and snap.ctx_usage_ratio is None
    assert snap.ctx_peak == 4096
    assert snap.requests_processing == 1

    flat = llm.flatten_llm_snapshot(snap)
    assert flat["llm.tg_tps"] == 80.0
    assert "llm.ctx_pct" not in flat         # null no genera muestra


def test_snapshot_con_kv_cache():
    values = {"kv_cache_tokens": 8192, "tokens_predicted_total": 1}
    snap = llm.build_snapshot(_process(), values, dict(llm.EMPTY_RATES), None)
    assert snap.ctx_used == 8192
    assert snap.ctx_usage_ratio == 0.25
    assert llm.flatten_llm_snapshot(snap)["llm.ctx_pct"] == 25.0


def test_flatten_incluye_totales_de_cache_y_mtp():
    # llama.cpp: prompt_tokens_total excluye los cachados
    # (server-task.cpp), así el hit rate es cached/(cached+processed).
    values = {
        "prompt_tokens_total": 100,
        "prompt_tokens_cached_total": 900,
        "spec_decode_num_draft_tokens_total": 40,
        "spec_decode_num_accepted_tokens_total": 30,
    }
    snap = llm.build_snapshot(_process(), values, dict(llm.EMPTY_RATES), None)
    flat = llm.flatten_llm_snapshot(snap)
    assert flat["llm.cache_hit_pct_total"] == 90.0
    assert flat["llm.spec_accept_pct_total"] == 75.0
    assert llm.PERSISTED_UNITS["llm.cache_hit_pct_total"] == "%"
    assert llm.PERSISTED_UNITS["llm.spec_accept_pct_total"] == "%"

    # Sin MTP no hay serie de aceptación: null no genera muestra.
    sin_mtp = llm.build_snapshot(
        _process(),
        {"prompt_tokens_total": 10, "prompt_tokens_cached_total": 5},
        dict(llm.EMPTY_RATES), None,
    )
    flat2 = llm.flatten_llm_snapshot(sin_mtp)
    assert "llm.spec_accept_pct_total" not in flat2


def test_flatten_guarda_totales_absolutos_de_tokens():
    # MON-4: la build persiste los contadores de vida del server para poder
    # reconstruir el consumo total aunque el proceso ya no exista.
    snap = llm.build_snapshot(
        _process(),
        {"prompt_tokens_total": 120, "prompt_tokens_cached_total": 340,
         "tokens_predicted_total": 500},
        dict(llm.EMPTY_RATES), None,
    )
    flat = llm.flatten_llm_snapshot(snap)
    assert flat["llm.prompt_tokens_total"] == 120.0
    assert flat["llm.prompt_tokens_cached_total"] == 340.0
    assert flat["llm.tokens_predicted_total"] == 500.0
    assert llm.PERSISTED_UNITS["llm.prompt_tokens_total"] == "tokens"


def test_salida_real_de_llama_server_2026_09():
    """Salida de /metrics de un llama-server real (build 2026-09)."""
    text = (Path(__file__).parent / "fixtures" / "llama_server_metrics_2026-09.txt").read_text()
    values = llm.parse_prometheus(text)
    assert values["prompt_tokens_cached_total"] == 1_723_230   # notación científica
    assert "n_past_max" not in values

    snap = llm.build_snapshot(_process(), values, dict(llm.EMPTY_RATES), None)
    assert snap.ctx_peak == 50569                 # antes quedaba vacío
    assert snap.ctx_used is None                  # este build no expone el uso actual
    assert snap.cache_hit_pct_total == 94.9       # 1.72M / (1.72M + 92k)
    assert snap.spec_accept_pct_total is None     # 0 drafts: sin MTP, no 0 %
    assert snap.requests_processing == 0
    # MON-4: los totales absolutos también viajan en el snapshot, no solo en %.
    assert snap.prompt_tokens_total == 91_990
    assert snap.prompt_tokens_cached_total == 1_723_230
    assert snap.tokens_predicted_total == 28_831


def test_rates_cache_y_especulativa():
    tracker = llm.RateTracker()
    base = {"tokens_predicted_total": 0, "prompt_tokens_total": 1000, "prompt_tokens_cached_total": 0,
            "spec_decode_num_draft_tokens_total": 0, "spec_decode_num_accepted_tokens_total": 0}
    tracker.update("p", base, 1000.0)
    after = {**base, "prompt_tokens_total": 1200, "prompt_tokens_cached_total": 1800,
             "spec_decode_num_draft_tokens_total": 64, "spec_decode_num_accepted_tokens_total": 48}
    rates = tracker.update("p", after, 1005.0)
    assert rates["cache_hit_pct"] == 90.0         # 1800 / (1800 + 200)
    assert rates["spec_accept_pct"] == 75.0

    idle = tracker.update("p", after, 1010.0)
    assert idle["cache_hit_pct"] is None          # sin prompts en el intervalo
    assert idle["spec_accept_pct"] is None


def test_tope_global_de_procesos(monkeypatch):
    """buffers/_models/RateTracker._prev están acotados a MAX_TRACKED_PROCESSES."""
    monkeypatch.setattr(llm, "MAX_TRACKED_PROCESSES", 3)
    manager = llm.LlmMetricsManager()

    def snap(pid):
        return llm.LlmMetricsSnapshot(
            timestamp="t", process_id=pid, model_name=f"m-{pid}",
            state="running", scrape_ok=True,
        )

    for pid in ("a", "b", "c"):
        manager.record(snap(pid))
    assert set(manager.buffers) == {"a", "b", "c"}

    manager.record(snap("d"))
    assert set(manager.buffers) == {"b", "c", "d"}
    assert set(manager._models) == {"b", "c", "d"}

    tracker = llm.RateTracker()
    for pid in ("a", "b", "c", "d"):
        tracker.update(pid, {}, 1.0)
    assert set(tracker._prev) == {"b", "c", "d"}


async def test_intervalo_adaptativo_y_despertar(monkeypatch):
    """En fondo espera 5 s; al conectarse un cliente se despierta enseguida."""
    manager = llm.LlmMetricsManager()
    polls = []

    async def fake_poll():
        polls.append(time.monotonic())
        return []

    monkeypatch.setattr(manager, "poll_once", fake_poll)
    monkeypatch.setattr(llm, "BACKGROUND_INTERVAL_S", 5.0)
    monkeypatch.setattr(llm, "POLL_INTERVAL_S", 0.05)

    await manager.start()
    await asyncio.sleep(0.3)
    assert len(polls) == 1                        # en fondo: una lectura y a esperar

    class FakeWS:
        async def send_text(self, _):
            pass

    ws = FakeWS()
    manager.add_client("p", ws)
    await asyncio.sleep(0.3)
    assert len(polls) >= 4                        # despertó y pasó a 1 s (acá 0,05 s)

    manager.remove_client("p", ws)
    await manager.stop()


# -- /slots (build 2026-09) -----------------------------------------------------


def test_slots_generando_es_prompt_mas_generados():
    a = llm.parse_slots(_fixture_json("llama_server_slots_generating_a_2026-09.json"))
    b = llm.parse_slots(_fixture_json("llama_server_slots_generating_b_2026-09.json"))
    assert a == {"ctx_used": 220, "n_ctx": 131072, "slots_total": 1, "slots_busy": 1}
    assert b["ctx_used"] == 334
    # La evidencia del formato: crece a la par de n_decoded (152 -> 266), con
    # el prompt (n_prompt_tokens_processed = 68) fijo.
    assert b["ctx_used"] - a["ctx_used"] == 266 - 152


def test_slots_ocioso_conserva_la_secuencia_en_cache():
    idle = llm.parse_slots(_fixture_json("llama_server_slots_idle_2026-09.json"))
    assert idle == {"ctx_used": 68514, "n_ctx": 131072, "slots_total": 1, "slots_busy": 0}


def test_slots_formato_inesperado():
    assert llm.parse_slots({"error": "x"}) is None
    assert llm.parse_slots([]) is None
    assert llm.parse_slots([{"id": 0}]) is None                    # sin n_prompt_tokens
    assert llm.parse_slots([{"n_prompt_tokens": True}]) is None     # bool no es int
    two = llm.parse_slots([
        {"n_ctx": 16384, "n_prompt_tokens": 1000, "is_processing": True},
        {"n_ctx": 16384, "n_prompt_tokens": 500, "is_processing": False},
    ])
    assert two == {"ctx_used": 1500, "n_ctx": 16384, "slots_total": 2, "slots_busy": 1}


def test_snapshot_real_metrics_mas_slots():
    values = llm.parse_prometheus((FIXTURES / "llama_server_metrics_2026-09.txt").read_text())
    slots = llm.parse_slots(_fixture_json("llama_server_slots_idle_2026-09.json"))
    snap = llm.build_snapshot(_process(n_ctx=131072), values, dict(llm.EMPTY_RATES), None, slots)
    assert snap.ctx_used == 68514
    assert snap.ctx_source == "slots"
    assert snap.ctx_total == 131072
    assert snap.ctx_usage_ratio == 0.5227                  # 68514 / 131072
    assert snap.ctx_peak == 50569                          # el pico sigue disponible
    assert abs(llm.flatten_llm_snapshot(snap)["llm.ctx_pct"] - 52.27) < 1e-9


def test_ratio_de_contexto_no_supera_100():
    slots = {"ctx_used": 40000, "n_ctx": 131072, "slots_total": 1, "slots_busy": 0}
    snap = llm.build_snapshot(_process(n_ctx=32768), {}, dict(llm.EMPTY_RATES), None, slots)
    assert snap.ctx_usage_ratio == 1.0


def test_kv_cache_tiene_prioridad_sobre_slots():
    slots = {"ctx_used": 9999, "n_ctx": 32768, "slots_total": 1, "slots_busy": 0}
    snap = llm.build_snapshot(_process(), {"kv_cache_tokens": 8192}, dict(llm.EMPTY_RATES), None, slots)
    assert snap.ctx_used == 8192 and snap.ctx_source == "kv_cache"


# -- última velocidad medida y avisos de /slots ----------------------------------


def test_ultima_tg_se_conserva_con_el_servidor_ocioso():
    manager = llm.LlmMetricsManager()
    gen = llm.build_snapshot(_process(), {}, {**llm.EMPTY_RATES, "tg_tps": 37.2}, None)
    manager.apply_last_rates(gen)
    assert gen.tg_tps_last == 37.2 and gen.tg_tps_last_at == gen.timestamp

    idle = llm.build_snapshot(_process(), {}, dict(llm.EMPTY_RATES), None)
    manager.apply_last_rates(idle)
    assert idle.tg_tps is None                    # ahora no genera
    assert idle.tg_tps_last == 37.2               # pero se conserva la última
    assert idle.tg_tps_last_at == gen.timestamp

    otro = llm.build_snapshot(_process().model_copy(update={"process_id": "otro"}), {},
                              dict(llm.EMPTY_RATES), None)
    manager.apply_last_rates(otro)
    assert otro.tg_tps_last is None               # no se mezcla entre procesos


def test_ultima_pp_se_conserva_con_el_servidor_ocioso():
    # LM-1: espejo del caso tg para el prefill.
    manager = llm.LlmMetricsManager()
    gen = llm.build_snapshot(_process(), {}, {**llm.EMPTY_RATES, "pp_tps": 1948.6}, None)
    manager.apply_last_rates(gen)
    assert gen.pp_tps_last == 1948.6 and gen.pp_tps_last_at == gen.timestamp

    idle = llm.build_snapshot(_process(), {}, dict(llm.EMPTY_RATES), None)
    manager.apply_last_rates(idle)
    assert idle.pp_tps_last == 1948.6
    assert idle.pp_tps_last_at == gen.timestamp
    # Volatile por diseño: nada de esto entra al histórico/Influx.
    flat = llm.flatten_llm_snapshot(gen)
    assert "llm.pp_tps_last" not in flat
    assert "llm.pp_tps_run_avg" not in flat


def test_run_stats_acumula_tg_y_pp():
    tracker = llm.RateTracker()
    pid = "proc-test"  # mismo id que _process(): el manager indexa por process_id
    tracker.update(pid, {
        "tokens_predicted_total": 0, "tokens_predicted_seconds_total": 0,
        "prompt_tokens_total": 0, "prompt_seconds_total": 0,
    }, 1000.0)
    # Run con tres mediciones de ambas tasas (valores elegidos para dar tasas limpias).
    tracker.update(pid, {
        "tokens_predicted_total": 100, "tokens_predicted_seconds_total": 1,   # tg 100.0
        "prompt_tokens_total": 1000, "prompt_seconds_total": 1,              # pp 1000.0
    }, 1001.0)
    tracker.update(pid, {
        "tokens_predicted_total": 160, "tokens_predicted_seconds_total": 1.6, # tg delta 60/0.6 = 100
        "prompt_tokens_total": 2200, "prompt_seconds_total": 2.0,            # pp delta 1200/1.0 = 1200
    }, 1002.0)
    tracker.update(pid, {
        "tokens_predicted_total": 230, "tokens_predicted_seconds_total": 2.3, # tg delta 70/0.7 = 100
        "prompt_tokens_total": 2500, "prompt_seconds_total": 2.25,           # pp delta 300/0.25 = 1200
    }, 1003.0)
    runs = tracker.run_stats(pid)
    assert runs["tg_tps"].count == 3
    assert runs["tg_tps"].min == 100.0 and runs["tg_tps"].max == 100.0
    assert runs["pp_tps"].count == 3
    assert runs["pp_tps"].min == 1000.0 and runs["pp_tps"].max == 1200.0

    # El manager propaga los agregados al snapshot (avg redondeado a 1 decimal).
    manager = llm.LlmMetricsManager()
    snap = llm.build_snapshot(
        _process(), {},
        {**llm.EMPTY_RATES, "tg_tps": 100.0, "pp_tps": 1200.0}, None,
    )
    manager.rates = tracker
    manager.apply_run_stats(snap)
    assert snap.tg_tps_run_count == 3
    assert snap.tg_tps_run_avg == 100.0
    assert snap.pp_tps_run_min == 1000.0 and snap.pp_tps_run_max == 1200.0


def test_run_stats_se_resetean_al_bajar_contadores():
    tracker = llm.RateTracker()
    tracker.update("p", {
        "tokens_predicted_total": 100, "tokens_predicted_seconds_total": 1,
        "prompt_tokens_total": 1000, "prompt_seconds_total": 1,
    }, 1000.0)
    assert tracker.run_stats("p") == {}  # 1er scrape: sin tasa, sin run

    tracker.update("p", {
        "tokens_predicted_total": 200, "tokens_predicted_seconds_total": 2,
        "prompt_tokens_total": 2000, "prompt_seconds_total": 2,
    }, 1001.0)
    assert tracker.run_stats("p")["tg_tps"].count == 1

    # Reinicio del proceso con el mismo id: contadores hacia abajo -> run nuevo.
    rates = tracker.update("p", {
        "tokens_predicted_total": 10, "tokens_predicted_seconds_total": 0.1,
        "prompt_tokens_total": 50, "prompt_seconds_total": 0.05,
    }, 1002.0)
    assert rates["tg_tps"] is None and rates["pp_tps"] is None
    assert tracker.run_stats("p") == {}


def test_run_stats_sin_generacion_no_cuentan_y_forget_los_suelta():
    tracker = llm.RateTracker()
    base = {
        "tokens_predicted_total": 100, "tokens_predicted_seconds_total": 1,
        "prompt_tokens_total": 1000, "prompt_seconds_total": 1,
    }
    tracker.update("p", base, 1000.0)
    tracker.update("p", base, 1005.0)          # ocioso: tasas null, no annotables
    assert tracker.run_stats("p") == {}

    tracker.update("p", {
        "tokens_predicted_total": 200, "tokens_predicted_seconds_total": 2,
        "prompt_tokens_total": 2000, "prompt_seconds_total": 2,
    }, 1006.0)
    assert tracker.run_stats("p")["tg_tps"].count == 1
    tracker.forget("p")
    assert tracker.run_stats("p") == {}

    # _forget_process del manager suelta también los últimos valores.
    manager = llm.LlmMetricsManager()
    gen = llm.build_snapshot(_process(), {}, {**llm.EMPTY_RATES, "tg_tps": 9.0, "pp_tps": 90.0}, None)
    manager.apply_last_rates(gen)
    manager._forget_process(gen.process_id)
    fresh = llm.build_snapshot(_process(), {}, dict(llm.EMPTY_RATES), None)
    manager.apply_last_rates(fresh)
    assert fresh.tg_tps_last is None and fresh.pp_tps_last is None


def test_aviso_de_slots_solo_en_cambios(caplog):
    manager = llm.LlmMetricsManager()
    with caplog.at_level("INFO", logger="glyvex.llm_metrics"):
        assert manager.note_slots_status("p", None) is False          # OK desde el inicio: nada
        assert manager.note_slots_status("p", "HTTP 501") is True     # empieza a fallar
        assert manager.note_slots_status("p", "HTTP 501") is False    # mismo motivo: no repite
        assert manager.note_slots_status("p", "HTTP 401") is True     # cambia el motivo
        assert manager.note_slots_status("p", None) is True           # se recupera
        assert manager.note_slots_status("p", None) is False
    textos = [r.getMessage() for r in caplog.records]
    assert len(textos) == 3
    assert "HTTP 501" in textos[0] and "vuelve a responder" in textos[2]


def test_describe_slots_status():
    assert "--no-slots" in llm.describe_slots_status(501)
    assert "API key" in llm.describe_slots_status(401)


def test_scrape_host_y_errores():
    assert llm.scrape_host("0.0.0.0") == "127.0.0.1"
    assert llm.scrape_host("192.168.1.10") == "192.168.1.10"
    assert "--metrics" in llm.describe_scrape_error(501, None)


# -- poller contra el mock ------------------------------------------------------


async def test_poll_once_contra_mock(mock_llama_server):
    reset_metrics()
    launcher_module.manager._info["proc-test"] = _process()

    first = await llm.manager.poll_once()
    second = await llm.manager.poll_once()

    assert len(first) == 1 and first[0].scrape_ok
    assert first[0].tg_tps is None               # primer scrape: sin tasa
    snap = second[0]
    assert snap.tg_tps == 50.0                   # mock: +50 tokens por 1 s de decode
    assert snap.pp_tps == 400.0                  # +100 tokens por 0,25 s
    assert snap.throughput_tps is not None and snap.throughput_tps > 0
    assert snap.requests_deferred == 2
    assert snap.ctx_peak == 1210                 # n_tokens_max del build actual
    assert snap.cache_hit_pct == 90.0            # +900 cacheados por +100 procesados
    assert snap.spec_accept_pct == 75.0          # +30 aceptados de +40 propuestos
    assert snap.ctx_source == "slots"
    assert snap.ctx_used == 4050                 # mock /slots: 4000 + 50 generados
    assert snap.ctx_usage_ratio == round(4050 / 32768, 4)
    assert snap.slots_busy == 1
    assert len(llm.manager.buffers["proc-test"]) == 2


async def test_poll_ignora_otros_backends_y_estados(mock_llama_server):
    launcher_module.manager._info = {
        "a": _process(backend="ollama").model_copy(update={"process_id": "a"}),
        "b": _process(state="starting").model_copy(update={"process_id": "b"}),
        "c": _process(state="stopped").model_copy(update={"process_id": "c"}),
    }
    assert await llm.manager.poll_once() == []


async def test_scrape_error_se_informa():
    # Puerto sin nada escuchando.
    launcher_module.manager._info["proc-test"] = _process(port=1)
    snaps = await llm.manager.poll_once()
    assert snaps[0].scrape_ok is False
    assert snaps[0].scrape_error


async def test_persistencia_por_proceso_y_api(client, mock_llama_server):
    reset_metrics()
    launcher_module.manager._info["proc-test"] = _process()
    manager = llm.manager

    now = time.time() // 5 * 5
    for i in range(3):
        snaps = await manager.poll_once()
        for snap in snaps:
            agg = manager._aggregators.setdefault(snap.process_id, metrics_module.WindowAggregator())
            agg.add(now + i, llm.flatten_llm_snapshot(snap), llm.PERSISTED_UNITS)
    await manager._flush(now + 60, force=True)

    store = metrics_module.manager.store
    res = store.query(["llm.tg_tps"], int(now) - 5, int(now) + 10, now=int(now) + 10, process_id="proc-test")
    assert res["series"]["llm.tg_tps"][0]["avg"] == 50.0

    # Las series de hardware no se mezclan: sin process_id no aparece.
    hw = store.query(["llm.tg_tps"], int(now) - 5, int(now) + 10, now=int(now) + 10)
    assert hw["series"]["llm.tg_tps"] == []

    data = (await client.get("/api/llm-metrics/processes")).json()
    assert [p["process_id"] for p in data["live"]] == ["proc-test"]
    assert data["stored"][0]["process_id"] == "proc-test"
    assert data["stored"][0]["model_name"] == "Qwen3-Test"

    history = (await client.get("/api/llm-metrics/proc-test/history")).json()
    assert len(history) == 3

    via_hw_api = (await client.get(
        "/api/metrics/query",
        params={"key": "llm.tg_tps", "start": int(now) - 5, "end": int(now) + 10, "process_id": "proc-test"},
    )).json()
    assert via_hw_api["series"]["llm.tg_tps"][0]["avg"] == 50.0

# -- limpieza de procesos muertos -------------------------------------------------


def _snap(pid: str) -> llm.LlmMetricsSnapshot:
    info = _process().model_copy(update={"process_id": pid})
    return llm.build_snapshot(info, None, dict(llm.EMPTY_RATES), None, None)


async def test_cleanup_dead_purga_proceso_corto(client):
    manager = llm.manager
    pid = "proc-corto"
    launcher_module.manager._info[pid] = _process(state="stopped").model_copy(update={"process_id": pid})
    manager._first_seen[pid] = time.time() - 60
    manager._last_seen[pid] = time.time()
    manager.buffers[pid] = collections.deque(maxlen=llm.HISTORY_MAXLEN)
    manager.buffers[pid].append(_snap(pid))
    manager._models[pid] = "Qwen3-Test"
    store = metrics_module.manager.store
    store.write_raw(
        [metrics_module.SampleWindow("llm.tg_tps", int(time.time()) - 30, 42.0, 40.0, 44.0)],
        scope="llm", process_id=pid, model_name="Qwen3-Test",
    )
    assert store.delete_process(pid) >= 1  # la serie existe antes de la limpieza

    await manager._cleanup_dead()

    assert pid not in manager.buffers
    assert pid not in manager._models
    assert pid not in manager._first_seen
    assert [s["process_id"] for s in store.list_series(scope="llm")] == []


async def test_cleanup_dead_deja_vivos_y_conserva_historico_largo(client):
    manager = llm.manager
    vivo = _process().model_copy(update={"process_id": "proc-vivo"})
    largo = _process(state="stopped").model_copy(update={"process_id": "proc-largo"})
    launcher_module.manager._info["proc-vivo"] = vivo
    launcher_module.manager._info["proc-largo"] = largo

    for pid, edad in (("proc-vivo", 10.0), ("proc-largo", 3600.0)):
        manager._first_seen[pid] = time.time() - edad
        manager._last_seen[pid] = time.time()
        manager.buffers[pid] = collections.deque(maxlen=llm.HISTORY_MAXLEN)
        manager.buffers[pid].append(_snap(pid))
        manager._models[pid] = "Qwen3-Test"
    store = metrics_module.manager.store
    store.write_raw(
        [metrics_module.SampleWindow("llm.tg_tps", int(time.time()) - 1000, 42.0, 40.0, 44.0)],
        scope="llm", process_id="proc-largo", model_name="Qwen3-Test",
    )

    await manager._cleanup_dead()

    # El vivo conserva todo. El muerto se libera de memoria, pero su histórico
    # se conserva: duró lo suficiente para ser un arranque de verdad.
    assert set(manager.buffers) == {"proc-vivo"}
    assert "proc-largo" not in manager._first_seen
    assert [s["process_id"] for s in store.list_series(scope="llm")] == ["proc-largo"]


async def test_purge_leftovers_al_arrancar(client):
    store = metrics_module.manager.store
    now = int(time.time())
    store.write_raw(
        [metrics_module.SampleWindow("llm.tg_tps", now - 300, 10.0, 9.0, 11.0),
         metrics_module.SampleWindow("llm.tg_tps", now - 10, 10.0, 9.0, 11.0)],
        scope="llm", process_id="proc-antiguo-corto", model_name="M",
    )
    store.write_raw(
        [metrics_module.SampleWindow("llm.tg_tps", now - 3600, 10.0, 9.0, 11.0),
         metrics_module.SampleWindow("llm.tg_tps", now - 10, 10.0, 9.0, 11.0)],
        scope="llm", process_id="proc-antiguo-largo", model_name="M",
    )

    await llm.manager._purge_leftovers()

    pids = [s["process_id"] for s in store.list_series(scope="llm")]
    assert pids == ["proc-antiguo-largo"]


async def test_purge_leftovers_resiste_error_del_store(monkeypatch):
    class StoreRoto:
        def list_series(self, scope=None):
            raise RuntimeError("boom")

    monkeypatch.setattr(metrics_module.manager, "store", StoreRoto())
    await llm.manager._purge_leftovers()  # no lanza


async def test_processos_endpoint_filtra_cortos_y_limita(monkeypatch):
    ahora = int(time.time())

    class StoreFake:
        def list_series(self, scope=None):
            series = []
            for i in range(15):  # 15 procesos muertos
                dur = 600 if i < 5 else 30
                series.append({
                    "key": "llm.tg_tps", "scope": "llm", "process_id": f"p{i}",
                    "model_name": f"M{i}", "unit": "t/s",
                    "first_ts": ahora - dur, "last_ts": ahora - dur + dur,
                })
            return series

    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())
    data = await llm.list_processes()

    pids = [e["process_id"] for e in data["stored"]]
    # Con la lista saturada se descarta a los de 30 s (p5..p14) y queda el tope.
    assert set(pids) == {f"p{i}" for i in range(5)}
    assert len(pids) <= llm.MAX_STORED_PROCESSES


async def test_consumption_endpoint_mergea_reinicios_y_embebe_pricing(monkeypatch):
    # El merge fino lo prueba test_metrics_store; acá: el endpoint arma la
    # respuesta a partir del store y embebe el pricing (patrón session_tokens).
    class StoreFake:
        def consumption_totals(self, process_id, keys):
            entry = {"total": 340, "model_name": "Qwen3-Test",
                     "first_ts": 100, "last_ts": 700, "runs": 2}
            return {k: dict(entry) for k in keys}

    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())
    data = await llm.get_consumption("p1")
    assert data["process_id"] == "p1"
    assert data["prompt_tokens"] == 340 and data["predicted_tokens"] == 340
    assert data["runs"] == 2 and data["model_name"] == "Qwen3-Test"
    assert data["first_ts"] == 100 and data["last_ts"] == 700
    assert data["pricing"]["providers"]


async def test_consumption_endpoint_sin_historico_devuelve_none(monkeypatch):
    class StoreFake:
        def consumption_totals(self, process_id, keys):
            return {k: None for k in keys}

    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())
    data = await llm.get_consumption("p9")
    # Sin muestras: null (no 0), para que la UI diga "sin datos" y no "consumió 0".
    assert data["prompt_tokens"] is None and data["predicted_tokens"] is None
    assert data["runs"] == 0 and data["model_name"] is None


async def test_consumption_all_endpoint_agrupa_modelos_y_embebe_pricing(monkeypatch):
    # MON-5: el endpoint suma las filas del store por modelo y globally. El merge
    # fino de reinicios lo prueba test_metrics_store; acá la agregación.
    ROWS = [
        {"key": "llm.prompt_tokens_total", "process_id": "p1", "model_name": "Qwen3-Test",
         "total": 340, "first_ts": 100, "last_ts": 700, "runs": 2},
        {"key": "llm.tokens_predicted_total", "process_id": "p1", "model_name": "Qwen3-Test",
         "total": 80, "first_ts": 100, "last_ts": 700, "runs": 2},
        {"key": "llm.prompt_tokens_total", "process_id": "p2", "model_name": "Llama-Test",
         "total": 80, "first_ts": 200, "last_ts": 400, "runs": 1},
        {"key": "llm.prompt_tokens_cached_total", "process_id": "p2", "model_name": "Llama-Test",
         "total": 30, "first_ts": 200, "last_ts": 400, "runs": 1},
    ]

    class StoreFake:
        def consumption_series_all(self, keys):
            return [dict(r) for r in ROWS if r["key"] in keys]

    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())
    data = await llm.get_consumption_all()
    assert data["servers"] == 2
    assert data["prompt_tokens"] == 420  # 340 de p1 + 80 de p2
    assert data["cached_tokens"] == 30 and data["predicted_tokens"] == 80
    assert data["first_ts"] == 100 and data["last_ts"] == 700
    # Orden por actividad más reciente primero.
    qwen, llama = data["models"]
    assert qwen["model_name"] == "Qwen3-Test" and qwen["last_ts"] == 700
    assert qwen["prompt_tokens"] == 340 and qwen["predicted_tokens"] == 80
    assert qwen["cached_tokens"] is None  # ninguna serie de Qwen aportó caché: null, no 0
    assert qwen["processes"] == 1
    assert llama["model_name"] == "Llama-Test" and llama["prompt_tokens"] == 80
    assert llama["cached_tokens"] == 30 and llama["predicted_tokens"] is None
    assert data["pricing"]["providers"]
    # Sin chat registrado (conftest resetea el singleton): sin desglose.
    assert data["split"] == {"chat": None, "external": None}


async def test_consumption_all_desglosa_chat_vs_externo(monkeypatch):
    # MON-5: al total del motor se le resta el lifetime de chat de la app
    # (session_tokens). El usage estilo OpenAI (prompt INCLUYE caché) se
    # normaliza a unidades llama.cpp (fresh = prompt - cached, cached aparte).
    ROWS = [
        {"key": "llm.prompt_tokens_total", "process_id": "p1", "model_name": "Qwen3-Test",
         "total": 1000, "first_ts": 100, "last_ts": 700, "runs": 1},
        {"key": "llm.prompt_tokens_cached_total", "process_id": "p1", "model_name": "Qwen3-Test",
         "total": 400, "first_ts": 100, "last_ts": 700, "runs": 1},
        {"key": "llm.tokens_predicted_total", "process_id": "p1", "model_name": "Qwen3-Test",
         "total": 300, "first_ts": 100, "last_ts": 700, "runs": 1},
    ]

    class StoreFake:
        def consumption_series_all(self, keys):
            return [dict(r) for r in ROWS if r["key"] in keys]

    # Chat de la app: 600 prompt de los cuales 200 cacheados, 100 generados.
    fake = st_module._fresh_state()
    fake["lifetime"] = {
        "prompt_tokens": 600,
        "completion_tokens": 100,
        "cached_tokens": 200,
        "turns": 4,
        "started_at": "2026-10-21T00:00:00+00:00",
        "updated_at": "2026-10-24T00:00:00+00:00",
    }
    monkeypatch.setattr(st_module.session_tokens, "_state", fake)
    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())

    data = await llm.get_consumption_all()
    assert data["split"]["chat"] == {
        "prompt_tokens": 400,  # 600 - 200 cacheados: formato llama.cpp
        "cached_tokens": 200,
        "predicted_tokens": 100,
        "turns": 4,
        "since": "2026-10-21T00:00:00+00:00",
    }
    assert data["split"]["external"] == {
        "prompt_tokens": 600,  # 1000 del motor - 400 frescos del chat
        "cached_tokens": 200,  # 400 - 200
        "predicted_tokens": 200,  # 300 - 100
    }


async def test_consumption_all_sin_historico_del_motor_noresta_chat(monkeypatch):
    # Con chat registrado pero motor sin histórico: el chat se muestra, el
    # externo es null (no 0) porque no hay total del cual restar.
    class StoreFake:
        def consumption_series_all(self, keys):
            return []

    fake = st_module._fresh_state()
    fake["lifetime"] = {
        "prompt_tokens": 50,
        "completion_tokens": 10,
        "cached_tokens": 0,
        "turns": 1,
        "started_at": "2026-10-21T00:00:00+00:00",
        "updated_at": "2026-10-21T00:05:00+00:00",
    }
    monkeypatch.setattr(st_module.session_tokens, "_state", fake)
    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())

    data = await llm.get_consumption_all()
    assert data["split"]["chat"]["prompt_tokens"] == 50
    assert data["split"]["external"] is None


async def test_consumption_all_endpoint_sin_historico_devuelve_none(monkeypatch):
    class StoreFake:
        def consumption_series_all(self, keys):
            return []

    monkeypatch.setattr(metrics_module.manager, "store", StoreFake())
    data = await llm.get_consumption_all()
    # Sin datos: null (no 0) y lista vacía, igual que el endpoint por proceso.
    assert data["servers"] == 0 and data["models"] == []
    assert data["prompt_tokens"] is None and data["predicted_tokens"] is None
    assert data["first_ts"] is None and data["last_ts"] is None
    # Sin histórico tampoco hay desglose: null (no 0), coherente con el total.
    assert data["split"] == {"chat": None, "external": None}
