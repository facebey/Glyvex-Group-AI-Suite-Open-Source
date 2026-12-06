"""Tests de EXP-1 (canal experimental de lanzamiento, rodaja 0.18.0):
emisión de LaunchConfig.extra_args al final del comando (rama normal y
auto_mode), pisea del flag equivalente del builder, validación de tokens y
integración con el filtro del probe: un flag que la build no conoce cae en
dropped como cualquier otro flag, nunca rompe el arranque. Sin endpoints
nuevos: el canal solo agrega un campo al LaunchConfig."""

import pytest
from pydantic import ValidationError

import config as config_module
import launcher as launcher_module
from helpers import scan_and_wait


def _build(cfg):
    return launcher_module.build_llama_server_command(
        cfg, "/opt/llama-server", "/models/model.gguf"
    )


# --------------------------------------------------------------------------
# Builder: emisión al final del comando (§1.2 del diseño)
# --------------------------------------------------------------------------

def test_extra_args_se_emite_al_final_del_comando():
    cfg = launcher_module.LaunchConfig(
        model_id="m",
        extra_args=["--flag-nuevo-on", "--otro-flag", "valor"],
    )
    cmd = _build(cfg)
    assert cmd[-3:] == ["--flag-nuevo-on", "--otro-flag", "valor"]
    # Detrás de toda la infra de la app (--metrics es lo último del builder):
    # así el arg experimental es la última ocurrencia de su flag.
    assert cmd[-4] == "--metrics"


def test_extra_args_pisea_al_flag_equivalente_del_builder():
    # --flash-attn on lo emite el builder (flash_attn=True por default); el
    # extra va al final y en llama.cpp gana la última ocurrencia.
    cfg = launcher_module.LaunchConfig(
        model_id="m", extra_args=["--flash-attn", "off"]
    )
    cmd = _build(cfg)
    assert cmd.count("--flash-attn") == 2
    assert cmd[cmd.index("--flash-attn") + 1] == "on"   # la del builder
    assert cmd[-2:] == ["--flash-attn", "off"]          # la experimental gana


def test_extra_args_tambien_aplica_en_auto_mode():
    # Igual que el override de chat template: es una elección explícita del
    # usuario, ignorarla en auto sería silencioso. El resto de auto sigue
    # estricto (cero tuning).
    cfg = launcher_module.LaunchConfig(
        model_id="m", auto_mode=True, extra_args=["--flag-nuevo-x", "1"]
    )
    cmd = _build(cfg)
    assert cmd[-2:] == ["--flag-nuevo-x", "1"]
    assert "--ctx-size" not in cmd
    assert "--metrics" in cmd


def test_sin_extra_args_el_comando_no_cambia():
    base = launcher_module.LaunchConfig(model_id="m")
    explicito = launcher_module.LaunchConfig(model_id="m", extra_args=[])
    assert _build(base) == _build(explicito)


def test_valores_negativos_despues_del_flag_se_conservan():
    # Espejo de la heurística de filter_command: -1 es valor del flag, no un
    # flag corto rechazado.
    cfg = launcher_module.LaunchConfig(
        model_id="m", extra_args=["--some-flag", "-1"]
    )
    cmd = _build(cfg)
    assert cmd[-2:] == ["--some-flag", "-1"]


# --------------------------------------------------------------------------
# Validación de tokens (§1.1): dominio long-flags + reserved
# --------------------------------------------------------------------------

def _cfg_with_extra(extra):
    return launcher_module.LaunchConfig(model_id="m", extra_args=extra)


def test_extra_args_rechaza_flag_corto_sueltos():
    with pytest.raises(ValidationError, match="long-flags"):
        _cfg_with_extra(["-ngl", "20"])


def test_extra_args_rechaza_valor_sin_flag_delante():
    with pytest.raises(ValidationError, match="inmediatamente después"):
        _cfg_with_extra(["valor", "--algun-flag"])


def test_extra_args_rechaza_tokens_vacios():
    with pytest.raises(ValidationError, match="vacíos"):
        _cfg_with_extra(["--algun-flag", ""])


@pytest.mark.parametrize("reserved", sorted(launcher_module.EXPERIMENTAL_FORBIDDEN_FLAGS))
def test_extra_args_rechaza_los_reserved_de_la_app(reserved):
    with pytest.raises(ValidationError, match="lo gestiona la Suite"):
        _cfg_with_extra([reserved])


@pytest.mark.parametrize("reserved", sorted(launcher_module.EXPERIMENTAL_FORBIDDEN_FLAGS))
def test_extra_args_rechaza_reserved_en_forma_igual(reserved):
    # R-1 (re-check SEC-2): --flag=valor es el mismo flag que --flag y los
    # extras se emiten al final (last-wins) — la lista debe pisar también esa
    # forma, si no --port=9999 o --api-key=X romperían logs/Monitor/chat.
    with pytest.raises(ValidationError, match="lo gestiona la Suite"):
        _cfg_with_extra([f"{reserved}=1"])


def test_extra_args_admite_forma_igual_en_flags_no_reserved():
    cfg = _cfg_with_extra(["--seed=42", "--no-mmap"])
    assert cfg.extra_args == ["--seed=42", "--no-mmap"]


def test_extra_args_tope_20_tokens():
    veinte = [f"--flag-{i}" for i in range(20)]
    veinteyuno = veinte + ["--flag-extra"]
    assert _cfg_with_extra(veinte).extra_args == veinte
    with pytest.raises(ValidationError, match="máximo 20"):
        _cfg_with_extra(veinteyuno)


def test_extra_args_normaliza_espacios():
    cfg = _cfg_with_extra(["  --flag-nuevo-x  ", "  valor  "])
    assert cfg.extra_args == ["--flag-nuevo-x", "valor"]


# --------------------------------------------------------------------------
# API: la validación viaja como 422 estándar y la compatibilidad se conserva
# --------------------------------------------------------------------------

async def test_launch_422_por_extra_args_reserved(client):
    res = await client.post(
        "/api/launcher/launch",
        json={"model_id": "cualquiera", "extra_args": ["--port", "9999"]},
    )
    assert res.status_code == 422
    assert "gestiona la Suite" in res.text


async def test_preview_422_por_extra_args_flag_corto(client):
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": "cualquiera", "extra_args": ["-ngl"]},
    )
    assert res.status_code == 422


async def test_launch_config_viejo_sin_extra_args_sigue_igual(client):
    # Un config guardado antes del campo (sin extra_args) sigue siendo válido
    # y responde con el campo en default vacío.
    res = await client.post(
        "/api/launcher/preview-command",
        json={"model_id": "cualquiera", "backend": "external",
              "host": "127.0.0.1", "port": 18080},
    )
    assert res.status_code == 200


# --------------------------------------------------------------------------
# Integración con el filtro del probe (§1.3): desconocido = dropped, visible
# --------------------------------------------------------------------------

async def test_preview_con_extra_args_descarta_flag_no_conocido(
    client, sample_model_dir, make_probeable_binary
):
    # "Build" que solo conoce --model/--port/--ctx-size: el extra conocido
    # viaja y piseaba al del builder; el desconocido cae en dropped junto con
    # su valor, igual que cualquier flag opcional fuera de la build.
    binary = make_probeable_binary([
        "--model PATH    ruta del modelo GGUF",
        "--port N        puerto del server",
        "--ctx-size N    tamaño de contexto",
    ])
    config_module.config.set("backends.llama_server.binary_path", binary)
    await scan_and_wait(client, [str(sample_model_dir)])
    model_id = (await client.get("/api/models")).json()[0]["id"]

    res = await client.post(
        "/api/launcher/preview-command",
        json={
            "model_id": model_id,
            "extra_args": ["--ctx-size", "4096", "--flag-nuevo-x", "valor"],
        },
    )
    assert res.status_code == 200
    data = res.json()
    cmd, dropped = data["command"], data["dropped"]

    # El extra conocido se conserva AL FINAL y pisea al ctx-size del builder
    # (primera ocurrencia = 65536 default del cfg).
    assert cmd[-2:] == ["--ctx-size", "4096"]
    assert cmd[cmd.index("--ctx-size") + 1] == "65536"

    # El desconocido se descarta con su valor y se reporta.
    assert "--flag-nuevo-x" in dropped
    assert "--flag-nuevo-x" not in cmd
    assert "valor" not in cmd
