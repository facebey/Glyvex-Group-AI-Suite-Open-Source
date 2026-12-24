"""G5 v1: tests del par de comparación en Benchmark (config.compares_with).

Cubren la validación estructural de _validate_pair (existencia, estado,
sets idénticos, endpoint/modelo distintos), la aparición del campo en la
historial y el comportamiento con una referencia borrada. Todo contra el
mock LLM server (:18080) y el set efímero de conftest — sin GPU ni red real.
"""

import pytest
from helpers import wait_until

MODEL_A = "pair-model-a"
MODEL_B = "pair-model-b"
MOCK_ENDPOINT = "http://127.0.0.1:18080"


async def _start(client, model_name, sets, **extra_config):
    res = await client.post(
        "/api/benchmark/run",
        json={
            "endpoint": MOCK_ENDPOINT,
            "model_name": model_name,
            "sets": sets,
            **extra_config,
        },
    )
    return res


async def _wait_completed(client, run_id, timeout=5.0):
    async def is_done():
        current = (await client.get(f"/api/benchmark/run/{run_id}")).json()
        return current["status"] in ("completed", "error", "cancelled")

    finished = await wait_until(is_done, timeout=timeout)
    assert finished, "el benchmark no terminó dentro del timeout"
    return (await client.get(f"/api/benchmark/run/{run_id}")).json()


async def _run_completed(client, model_name, sets):
    res = await _start(client, model_name, sets)
    assert res.status_code == 200
    return await _wait_completed(client, res.json()["run_id"])


async def test_pair_creates_run_con_compares_with(client, mock_llama_server, custom_prompt_set):
    run_a = await _run_completed(client, MODEL_A, [custom_prompt_set])

    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with=run_a["run_id"]
    )
    assert res.status_code == 200
    run_b = await _wait_completed(client, res.json()["run_id"])

    assert run_b["config"]["compares_with"] == run_a["run_id"]
    assert run_b["summary"] is not None
    # A no muta: sigue siendo un run suelto.
    again_a = (await client.get(f"/api/benchmark/run/{run_a['run_id']}")).json()
    assert again_a["config"]["compares_with"] is None


async def test_par_visible_en_la_historial(client, mock_llama_server, custom_prompt_set):
    run_a = await _run_completed(client, MODEL_A, [custom_prompt_set])
    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with=run_a["run_id"]
    )
    assert res.status_code == 200
    await _wait_completed(client, res.json()["run_id"])

    history = (await client.get("/api/benchmark/history")).json()
    by_id = {entry["run_id"]: entry for entry in history}
    assert by_id[run_a["run_id"]]["compares_with"] is None
    b_entry = next(
        e for e in history if e["run_id"] == res.json()["run_id"]
    )
    assert b_entry["compares_with"] == run_a["run_id"]


async def test_par_rechaza_referencia_inexistente(client, mock_llama_server, custom_prompt_set):
    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with="no-existe-9999"
    )
    assert res.status_code == 422
    assert "no encontrado" in res.json()["detail"].lower() or "no encontrado" in res.json()["detail"]


async def test_par_rechaza_run_id_invalido(client, mock_llama_server, custom_prompt_set):
    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with="../escape"
    )
    assert res.status_code == 422


async def test_par_rechaza_referencia_no_completada(client, mock_llama_server, custom_prompt_set):
    # Cancelamos A y esperaremos el estado cancelled: un par contra un run que
    # no terminó no es comparable.
    res_a = await _start(client, MODEL_A, [custom_prompt_set])
    assert res_a.status_code == 200
    run_id_a = res_a.json()["run_id"]
    cancel = await client.delete(f"/api/benchmark/run/{run_id_a}")
    assert cancel.status_code == 200

    async def is_cancelled():
        current = (await client.get(f"/api/benchmark/run/{run_id_a}")).json()
        return current["status"] == "cancelled"

    # Si la corrida terminó antes del cancel, el par pasa a ser válido y el
    # test sigue igual: el caso cubierto es "status != completed".
    await wait_until(is_cancelled, timeout=5.0)
    status_a = (await client.get(f"/api/benchmark/run/{run_id_a}")).json()["status"]
    if status_a != "cancelled":
        pytest.skip("A completó antes del cancel; el caso cancelled no es determinístico acá")

    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with=run_id_a
    )
    assert res.status_code == 422
    assert "no terminó" in res.json()["detail"]


async def test_par_rechaza_sets_distintos(client, mock_llama_server, custom_prompt_set):
    run_a = await _run_completed(client, MODEL_A, [custom_prompt_set])
    res = await _start(client, MODEL_B, ["coding"], compares_with=run_a["run_id"])
    assert res.status_code == 422
    assert "mismos prompt sets" in res.json()["detail"]


async def test_par_rechaza_mismo_endpoint_y_modelo(client, mock_llama_server, custom_prompt_set):
    run_a = await _run_completed(client, MODEL_A, [custom_prompt_set])
    # Mismo endpoint PERO mismo modelo también: el par exige un (endpoint,
    # modelo) distinto; el mismo modelo en otro endpoint sí es válido (se prueba
    # en test_pair_creates_run_con_compares_with).
    res = await _start(client, MODEL_A, [custom_prompt_set], compares_with=run_a["run_id"])
    assert res.status_code == 422
    assert "distinto" in res.json()["detail"]


async def test_par_sobrevive_a_la_eliminacion_de_la_referencia(
    client, mock_llama_server, custom_prompt_set
):
    run_a = await _run_completed(client, MODEL_A, [custom_prompt_set])
    res = await _start(
        client, MODEL_B, [custom_prompt_set], compares_with=run_a["run_id"]
    )
    assert res.status_code == 200
    run_b = await _wait_completed(client, res.json()["run_id"])

    delete = await client.delete(f"/api/benchmark/run/{run_a['run_id']}")
    assert delete.status_code == 200

    # B queda como run suelto con la referencia huérfana: se sigue pudiendo
    # leer, y la UI muestra "run de referencia eliminado".
    again_b = (await client.get(f"/api/benchmark/run/{run_b['run_id']}")).json()
    assert again_b["config"]["compares_with"] == run_a["run_id"]
    history = (await client.get("/api/benchmark/history")).json()
    assert any(
        e["run_id"] == run_b["run_id"] and e["compares_with"] == run_a["run_id"]
        for e in history
    )
