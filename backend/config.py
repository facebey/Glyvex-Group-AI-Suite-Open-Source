"""
config.py — Manejo de configuración persistente para Glyvex-AI-Suite.

Usa un modelo Pydantic v2 como esquema/validación y expone acceso por
dot-notation (config.get("app.port"), config.set("app.port", 7981)) sobre
un dict interno, con persistencia async en JSON vía aiofiles.
"""

from __future__ import annotations

import json
from pathlib import Path
from paths import DATA_DIR
from typing import Any, Literal

import aiofiles
from pydantic import BaseModel, Field, ValidationError

# Ruta del archivo de configuración: <DATA_DIR>/config.json
# DATA_DIR sale de paths.py (respeta GLYVEX_DATA_DIR), así que cada instancia
# tiene su propio config.json.
CONFIG_PATH = DATA_DIR / "config.json"


class BackendConfig(BaseModel):
    binary_path: str = ""
    default_port: int = 8080
    enabled: bool = True


class UnslothConfig(BaseModel):
    python_env: str = ""
    enabled: bool = False


class BackendsConfig(BaseModel):
    llama_server: BackendConfig = Field(
        default_factory=lambda: BackendConfig(default_port=8080, enabled=True)
    )
    # binary_path vacío = resolver "ollama" contra el PATH del SO.
    ollama: BackendConfig = Field(
        default_factory=lambda: BackendConfig(
            binary_path="", default_port=11434, enabled=False
        )
    )
    lm_studio: BackendConfig = Field(
        default_factory=lambda: BackendConfig(default_port=1234, enabled=False)
    )
    unsloth: UnslothConfig = Field(default_factory=UnslothConfig)


class HardwareConfig(BaseModel):
    gpu_model: str = ""
    vram_gb: int = 0
    ram_gb: int = 0
    cpu_model: str = ""
    cpu_cores: int = 0


class AppConfig(BaseModel):
    port: int = 7981
    theme: str = "dark"
    language: str = "es"


class AttachmentsConfig(BaseModel):
    """Límites del chat para adjuntos (módulo M3, Bloque 1)."""

    max_file_mb: int = 16
    max_files_per_message: int = 10
    # Tope de texto extraído por archivo. Se guarda dentro del mensaje, así
    # que también acota cuánto crece la fila de chat_conversations.
    max_text_chars: int = 50_000
    # Costo estimado de una imagen para el aviso de contexto. Varía mucho
    # entre modelos de visión, por eso es configurable y no una constante.
    image_tokens_estimate: int = 1024


class ToolsConfig(BaseModel):
    """Búsqueda y navegación web del chat (módulo M3, Bloque 2)."""

    # Proveedor de búsqueda: "ddgs" | "searxng" | "brave" | "tavily".
    # El default no necesita servidor ni key, así que funciona dentro del
    # bundle de Tauri sin que el usuario instale nada aparte.
    search_provider: str = "ddgs"
    # Región de DuckDuckGo: "wt-wt" es global, "ar-es" Argentina, etc.
    region: str = "wt-wt"
    # Solo para search_provider = "searxng". La imagen Docker escucha en 8080
    # adentro del contenedor — el mismo puerto que llama-server — así que el
    # mapeo habitual es -p 8888:8080.
    searxng_url: str = "http://127.0.0.1:8888"
    # Se leen antes las variables de entorno BRAVE_API_KEY y TAVILY_API_KEY:
    # dejar un secreto acá lo escribe en config.json.
    brave_api_key: str = ""
    tavily_api_key: str = ""

    max_results: int = 5
    fetch_max_chars: int = 8000
    # Tope de idas y vueltas modelo↔tool dentro de un mismo turno.
    max_rounds: int = 5
    timeout_s: float = 20.0
    # fetch_url recibe la URL del modelo, no del usuario: un resultado de
    # búsqueda podría intentar apuntarlo a la red interna. Habilitalo solo si
    # querés que pueda leer páginas de tu propia LAN.
    allow_private_hosts: bool = False
    user_agent: str = "Glyvex-AI-Suite/0.1"


class STTConfig(BaseModel):
    """Voz a texto del chat (módulo M3, Bloque 3)."""

    # "auto" | "whispercpp" | "whisper" | "browser". Con "auto": whisper.cpp
    # nativo si su runtime está listo, si no faster-whisper si está
    # instalado, si no la Web Speech API (que no existe en el WebView de
    # Tauri). Ver stt.py y docs/voz-a-texto.md.
    # La variable de entorno STT_ENGINE tiene precedencia sobre esto.
    engine: str = "auto"
    # Idioma que se le pasa a la Web Speech API (formato BCP-47).
    language: str = "es-AR"
    # tiny | base | small | medium | large-v3 | large-v3-turbo | distil-large-v3.
    # base es el default para no asumir GPU: anda en CPU a velocidad razonable.
    whisper_model: str = "base"
    # "auto" | "cpu" | "cuda"
    whisper_device: str = "auto"
    # int8 anda en cualquier CPU. Con GPU, float16 es más rápido.
    whisper_compute_type: str = "int8"
    # "" = que Whisper detecte el idioma solo.
    whisper_language: str = ""
    # True = los motores locales transcriben directo a inglés (whisper.cpp
    # --translate / faster-whisper task="translate"); el idioma de origen se
    # detecta solo. El motor del navegador no lo soporta y lo ignora.
    translate_english: bool = False


class TTSConfig(BaseModel):
    """Texto a voz de las respuestas del chat (100% local: SAPI, Piper o Kokoro)."""

    # False desactiva el botón de lectura en voz alta sin tocar nada más.
    enabled: bool = True
    # "auto" | "sapi" | "piper" | "kokoro". auto: Kokoro si está listo (motor
    # importable + modelo descargado), si no Piper listo (voz descargada), si
    # no SAPI. piper/kokoro: siempre ese motor (error claro si no).
    engine: str = "auto"
    # "" = automático: cadena es-AR → es-MX → es-ES → voz por defecto del
    # sistema (Windows no trae es-AR por defecto). Si se fija un nombre de
    # voz instalada (ver /api/tts/status), esa voz gana. Solo engine SAPI.
    voice: str = ""
    # Velocidad: SAPI -10 (lento) a 10 (rápido), 0 = natural. En Piper se
    # traduce a length_scale (rate 10 ≈ 2x más rápido, -10 ≈ más lento) y en
    # Kokoro a speed (rate 10 ≈ 1.5x más rápido, -10 ≈ más lento).
    rate: int = 0
    # Voz neuronal Piper (ver /api/tts/piper/voices). Solo engines auto/piper.
    piper_voice: str = "es_AR-daniela-high"
    # Voz neuronal Kokoro (ver /api/tts/kokoro/voices). Solo engines auto/kokoro.
    kokoro_voice: str = "ef_dora"


class LeakAlertConfig(BaseModel):
    """B3: alerta de "fuga creciente" (backend/leak_detect.py).

    Dispara por TREPA sostenida de VRAM con la GPU en reposo, no por nivel
    absoluto (para eso ya está la alerta de >95% del Monitor). Los umbrales
    son deliberadamente conservadores: es una pista ámbar, no una alarma roja.
    """

    enabled: bool = True
    window_min: float = 4.0
    slope_min_mb_per_min: float = 32.0
    growth_min_mb: float = 256.0
    monotonic_min_ratio: float = 0.85
    busy_util_pct: float = 25.0
    max_gap_s: float = 30.0
    min_points: int = 8


class MonitorConfig(BaseModel):
    """Histórico del Monitor (MetricsService, <DATA_DIR>/metrics.db)."""
    # Poller en segundo plano desde que arranca la app. En false, el Monitor
    # en vivo sigue andando pero no se guarda histórico.
    history_enabled: bool = True
    # Retención por nivel de resolución: ventanas de 5 s, 1 minuto y 1 hora.
    retention_raw_h: int = 48
    retention_1m_d: int = 30
    retention_1h_d: int = 365
    leak_alert: LeakAlertConfig = Field(default_factory=LeakAlertConfig)


# Elementos ocultos por defecto (plantilla "Predeterminada"). Tiene que
# coincidir con PRESETS.default de frontend/src/lib/metricsDisplay.js; lo
# verifica tests/test_config.py.
DEFAULT_HIDDEN_METRICS = ["monitor.gpu.power_clocks", "monitor.cpu.freq"]


class DisplayConfig(BaseModel):
    """
    Qué métricas se ven en Monitor, Chat y Launcher.

    Se guarda lo OCULTO, no lo visible: una métrica que se agregue en una
    versión futura aparece sola, sin que el usuario tenga que habilitarla.
    Ocultar es solo visual (el histórico y las exportaciones siguen con
    todo), salvo "monitor.processes": oculto, el backend deja de recorrer
    los procesos del sistema.
    """

    preset: str = "default"  # default | minimal | full | custom
    hidden: list[str] = Field(default_factory=lambda: list(DEFAULT_HIDDEN_METRICS))


class InfluxExportConfig(BaseModel):
    enabled: bool = False
    # "v2": /api/v2/write con org + bucket + token (InfluxDB 2.x y 3).
    # "v1": /write?db= con usuario/contraseña opcionales (InfluxDB 1.x,
    # VictoriaMetrics, QuestDB).
    version: str = "v2"
    url: str = "http://127.0.0.1:8086"
    # Se lee antes la variable de entorno GLYVEX_INFLUX_TOKEN: dejar el token
    # acá lo escribe en config.json.
    token: str = ""
    org: str = ""
    bucket: str = "glyvex"
    database: str = "glyvex"
    username: str = ""
    password: str = ""
    interval_s: int = 10
    measurement_prefix: str = "glyvex"


class ExportsConfig(BaseModel):
    """Salidas opcionales de métricas hacia sistemas externos."""

    # GET /api/metrics/prometheus. Apagado: responde 404.
    prometheus_enabled: bool = False
    # Opcional: si tiene valor, el endpoint exige "Authorization: Bearer <token>".
    prometheus_token: str = ""
    influx: InfluxExportConfig = Field(default_factory=InfluxExportConfig)


class CloudPricingProvider(BaseModel):
    """Precios de referencia de un proveedor cloud (moneda por millón de tokens)."""

    id: str
    name: str
    input_per_mtok: float = 0.0
    output_per_mtok: float = 0.0
    # None = el proveedor no diferencia la lectura de caché: los tokens
    # cacheados se facturan a la tarifa normal de entrada.
    cache_read_per_mtok: float | None = None


def _default_cloud_pricing_providers() -> list[CloudPricingProvider]:
    # Valores de referencia: lista vigente de Fabian (2026-12), promovida desde
    # la instancia Testing y respaldada en Files/completed/
    # investigaciones-concluidas/pricing-providers/pricing-2026-12.json.
    # Cambian seguido, así que son editables desde Config → "Precios de nube"
    # sin tocar código.
    # Los nombres con notas de vigencia ("desde 1-dic-2026", "horario pico")
    # se copian tal cual: la vigencia es información para el usuario, no
    # lógica de la app (la app no hace billing).
    return [
        CloudPricingProvider(id="openai-gpt-6.2-astra", name="OpenAI GPT-6.2 Astra (prompts hasta 272k tokens)",
                             input_per_mtok=8.0, output_per_mtok=40.0, cache_read_per_mtok=0.4),
        CloudPricingProvider(id="openai-gpt-6.2-sol", name="OpenAI GPT-6.2 Sol (prompts hasta 272k tokens)",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.1),
        CloudPricingProvider(id="openai-gpt-6-astra", name="OpenAI GPT-6 Astra",
                             input_per_mtok=10.0, output_per_mtok=50.0, cache_read_per_mtok=1.0),
        CloudPricingProvider(id="openai-gpt-6.1-sol", name="OpenAI GPT-6.1 Sol",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.1),
        CloudPricingProvider(id="openai-gpt-6.1-terra", name="OpenAI GPT-6.1 Terra",
                             input_per_mtok=1.0, output_per_mtok=5.0, cache_read_per_mtok=0.05),
        CloudPricingProvider(id="openai-gpt-6-luna", name="OpenAI GPT-6 Luna",
                             input_per_mtok=0.1, output_per_mtok=0.5, cache_read_per_mtok=0.01),
        CloudPricingProvider(id="openai-gpt-5.3-codex", name="OpenAI GPT-5.3 Codex",
                             input_per_mtok=1.75, output_per_mtok=14.0, cache_read_per_mtok=0.175),
        CloudPricingProvider(id="openai-gpt-4o", name="OpenAI GPT-4o",
                             input_per_mtok=2.5, output_per_mtok=10.0, cache_read_per_mtok=1.25),
        CloudPricingProvider(id="openai-gpt-4.1", name="OpenAI GPT-4.1",
                             input_per_mtok=2.0, output_per_mtok=8.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="anthropic-claude-fable-5.2", name="Anthropic Claude Fable 5.2",
                             input_per_mtok=8.0, output_per_mtok=40.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="anthropic-claude-mythos-5.2", name="Anthropic Claude Mythos 5.2 (acceso verificado)",
                             input_per_mtok=8.0, output_per_mtok=40.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="anthropic-claude-fable-5.1", name="Anthropic Claude Fable 5.1",
                             input_per_mtok=10.0, output_per_mtok=50.0, cache_read_per_mtok=0.25),
        CloudPricingProvider(id="anthropic-claude-opus-5.5", name="Anthropic Claude Opus 5.5",
                             input_per_mtok=4.0, output_per_mtok=20.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="anthropic-claude-opus-4.8", name="Anthropic Claude Opus 4.8",
                             input_per_mtok=5.0, output_per_mtok=25.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="anthropic-claude-sonnet-5.5", name="Anthropic Claude Sonnet 5.5",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.1),
        CloudPricingProvider(id="anthropic-claude-sonnet-4.6", name="Anthropic Claude Sonnet 4.6",
                             input_per_mtok=3.0, output_per_mtok=15.0, cache_read_per_mtok=0.3),
        CloudPricingProvider(id="anthropic-claude-haiku-5.5", name="Anthropic Claude Haiku 5.5 (prompts hasta 100k tokens)",
                             input_per_mtok=0.1, output_per_mtok=0.5, cache_read_per_mtok=0.01),
        CloudPricingProvider(id="google-gemini-4-argon", name="Google Gemini 4 Argon (tarifa vigente hasta 30-nov-2026)",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.1),
        CloudPricingProvider(id="google-gemini-4-argon-dec2026", name="Google Gemini 4 Argon (desde 1-dic-2026)",
                             input_per_mtok=4.0, output_per_mtok=20.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="google-gemini-4-carbon", name="Google Gemini 4 Carbon (tarifa vigente hasta 30-nov-2026)",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.1),
        CloudPricingProvider(id="google-gemini-4-carbon-dec2026", name="Google Gemini 4 Carbon (desde 1-dic-2026)",
                             input_per_mtok=4.0, output_per_mtok=20.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="google-gemini-4-hydrogen", name="Google Gemini 4 Hydrogen",
                             input_per_mtok=1.5, output_per_mtok=7.5, cache_read_per_mtok=0.075),
        CloudPricingProvider(id="google-gemini-3.8-flash", name="Google Gemini 3.8 Flash (tarifa introductoria hasta 31-dic-2026)",
                             input_per_mtok=0.75, output_per_mtok=3.75, cache_read_per_mtok=0.075),
        CloudPricingProvider(id="google-gemini-3.8-flash-2027", name="Google Gemini 3.8 Flash (desde 1-ene-2027)",
                             input_per_mtok=1.5, output_per_mtok=7.5, cache_read_per_mtok=0.15),
        CloudPricingProvider(id="google-gemini-3.5-flash-lite", name="Google Gemini 3.5 Flash-Lite",
                             input_per_mtok=0.3, output_per_mtok=2.5, cache_read_per_mtok=0.03),
        CloudPricingProvider(id="google-gemini-3.1-pro", name="Google Gemini 3.1 Pro Preview (prompts hasta 200k tokens)",
                             input_per_mtok=2.0, output_per_mtok=12.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="google-gemini-2.5-pro", name="Google Gemini 2.5 Pro (prompts hasta 200k tokens)",
                             input_per_mtok=1.25, output_per_mtok=10.0, cache_read_per_mtok=0.125),
        CloudPricingProvider(id="google-gemini-2.5-flash", name="Google Gemini 2.5 Flash",
                             input_per_mtok=0.3, output_per_mtok=2.5, cache_read_per_mtok=0.03),
        CloudPricingProvider(id="google-gemini-2.5-flash-lite", name="Google Gemini 2.5 Flash-Lite",
                             input_per_mtok=0.1, output_per_mtok=0.4, cache_read_per_mtok=0.01),
        CloudPricingProvider(id="deepseek-v4-pro", name="DeepSeek V4 Pro (horario pico)",
                             input_per_mtok=1.32, output_per_mtok=3.96, cache_read_per_mtok=0.044),
        CloudPricingProvider(id="deepseek-v4-pro-offpeak", name="DeepSeek V4 Pro (fuera de pico)",
                             input_per_mtok=0.66, output_per_mtok=1.98, cache_read_per_mtok=0.022),
        CloudPricingProvider(id="deepseek-v4.1-flash", name="DeepSeek V4.1 Flash (horario pico)",
                             input_per_mtok=0.3, output_per_mtok=1.2, cache_read_per_mtok=0.006),
        CloudPricingProvider(id="deepseek-v4.1-flash-offpeak", name="DeepSeek V4.1 Flash (fuera de pico)",
                             input_per_mtok=0.15, output_per_mtok=0.6, cache_read_per_mtok=0.003),
        CloudPricingProvider(id="deepseek-r1", name="DeepSeek R1",
                             input_per_mtok=0.55, output_per_mtok=2.19, cache_read_per_mtok=0.14),
        CloudPricingProvider(id="deepseek-v3", name="DeepSeek V3",
                             input_per_mtok=0.27, output_per_mtok=1.1, cache_read_per_mtok=0.07),
        CloudPricingProvider(id="meta-llama-4-maverick", name="Meta Llama 4 Maverick (tarifa promedio proveedores API)",
                             input_per_mtok=0.25, output_per_mtok=0.87, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="meta-llama-4-scout", name="Meta Llama 4 Scout (tarifa promedio proveedores API)",
                             input_per_mtok=0.18, output_per_mtok=0.59, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="meta-llama-3.3-70b-instruct", name="Meta Llama 3.3 70B Instruct",
                             input_per_mtok=0.59, output_per_mtok=0.79, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="meta-llama-3.1-405b-instruct", name="Meta Llama 3.1 405B Instruct",
                             input_per_mtok=3.5, output_per_mtok=3.5, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="meta-llama-3.1-8b-instruct", name="Meta Llama 3.1 8B Instruct",
                             input_per_mtok=0.02, output_per_mtok=0.05, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="mistral-large-4", name="Mistral Large 4",
                             input_per_mtok=0.7, output_per_mtok=2.1, cache_read_per_mtok=0.07),
        CloudPricingProvider(id="mistral-small-4", name="Mistral Small 4",
                             input_per_mtok=0.15, output_per_mtok=0.6, cache_read_per_mtok=0.015),
        CloudPricingProvider(id="mistral-large-2", name="Mistral Large 2",
                             input_per_mtok=2.0, output_per_mtok=6.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="mistral-small-3", name="Mistral Small 3",
                             input_per_mtok=0.2, output_per_mtok=0.6, cache_read_per_mtok=0.05),
        CloudPricingProvider(id="mistral-codestral", name="Mistral Codestral",
                             input_per_mtok=0.3, output_per_mtok=0.9, cache_read_per_mtok=0.08),
        CloudPricingProvider(id="xai-grok-4.7", name="xAI Grok 4.7 (prompts hasta 200k tokens)",
                             input_per_mtok=2.0, output_per_mtok=6.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="xai-grok-4.6", name="xAI Grok 4.6 (prompts hasta 200k tokens)",
                             input_per_mtok=2.0, output_per_mtok=6.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="xai-grok-4.3", name="xAI Grok 4.3 (prompts hasta 200k tokens)",
                             input_per_mtok=1.25, output_per_mtok=2.5, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="xai-grok-build-0.1", name="xAI Grok Build 0.1 (prompts hasta 200k tokens)",
                             input_per_mtok=1.0, output_per_mtok=2.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="xai-grok-2", name="xAI Grok 2",
                             input_per_mtok=2.0, output_per_mtok=10.0, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="xai-grok-vision-beta", name="xAI Grok Vision Beta",
                             input_per_mtok=5.0, output_per_mtok=15.0, cache_read_per_mtok=0.5),
        CloudPricingProvider(id="cohere-command-a", name="Cohere Command A",
                             input_per_mtok=2.5, output_per_mtok=10.0, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="cohere-command-a-plus", name="Cohere Command A+",
                             input_per_mtok=0.3, output_per_mtok=1.5, cache_read_per_mtok=0.15),
        CloudPricingProvider(id="cohere-command-r7b", name="Cohere Command R7B",
                             input_per_mtok=0.037, output_per_mtok=0.15, cache_read_per_mtok=0.0),
        CloudPricingProvider(id="cohere-command-r-plus", name="Cohere Command R+",
                             input_per_mtok=2.5, output_per_mtok=10.0, cache_read_per_mtok=0.25),
        CloudPricingProvider(id="cohere-command-r", name="Cohere Command R",
                             input_per_mtok=0.15, output_per_mtok=0.6, cache_read_per_mtok=0.015),
        CloudPricingProvider(id="amazon-nova-2-pro", name="Amazon Nova 2 Pro",
                             input_per_mtok=1.25, output_per_mtok=10.0, cache_read_per_mtok=0.3125),
        CloudPricingProvider(id="amazon-nova-2-lite", name="Amazon Nova 2 Lite (Amazon Bedrock)",
                             input_per_mtok=0.3, output_per_mtok=2.5, cache_read_per_mtok=0.075),
        CloudPricingProvider(id="amazon-nova-pro", name="Amazon Nova Pro",
                             input_per_mtok=0.8, output_per_mtok=3.2, cache_read_per_mtok=0.2),
        CloudPricingProvider(id="amazon-nova-lite", name="Amazon Nova Lite",
                             input_per_mtok=0.06, output_per_mtok=0.24, cache_read_per_mtok=0.015),
        CloudPricingProvider(id="amazon-nova-micro", name="Amazon Nova Micro",
                             input_per_mtok=0.035, output_per_mtok=0.14, cache_read_per_mtok=0.009),
    ]


class CloudPricingConfig(BaseModel):
    """
    Precios de nube para la comparativa "Costo de sesión" del Monitor (MON-2).

    Son valores de referencia para la demo (¿cuánto habría costado esta
    sesión en la nube?), no facturación: la app no hace billing.
    """

    currency: str = "USD"
    default_provider_id: str = "openai-gpt-6.2-sol"
    providers: list[CloudPricingProvider] = Field(
        default_factory=_default_cloud_pricing_providers
    )


class RuntimeConfig(BaseModel):
    """Selección de aceleración GPU para el runtime gestionado (RT-10 B2).

    Solo tiene sentido para familias con más de una ruta (AMD: vulkan/rocm).
    None = default del catálogo (orden de ACCEL_SOURCES: Vulkan primero por
    cubrir toda la familia). Es una ELECCIÓN, no un estado: se aplica en la
    próxima descarga/reinstall; la backend realmente instalada vive en la meta
    del runtime y se expone en /api/runtime/status como accel_source.
    """

    accel: Literal["vulkan", "rocm"] | None = None
    # (RT-13) Rollback de runtime: pin gestionado a usar EN VEZ del pin oficial
    # (p. ej. "b11827"). Vacío = pin oficial. Es una ELECCIÓN con guard en la
    # lectura: la build realmente en uso se resuelve en runtime.active_pin()
    # (un override cuya build no está en disco degrada al oficial) y se expone
    # en /api/runtime/status como active_pin.
    pin_override: str = ""
    # (RT-13) Builds gestionadas ANTERIORES a conservar tras un download
    # (baseline del rollback). 0 = comportamiento legado (se borran todas);
    # 1 = default nuevo. El techo 2 mantiene el disco acotado (~700 MB/build).
    # El parámetro ?keep_previous=true del download (RT-12) sigue conservando
    # todas: manda sobre esta política.
    keep_previous_builds: int = Field(default=1, ge=0, le=2)


class LogsConfig(BaseModel):
    """L8: retención de la rotación por tamaño de los logs del launcher.

    rotate_keep = cantidad de archivos <log>.N que se conservan al rotar
    (1 = comportamiento histórico: la rotación nueva pisa a la .1). Con N>1
    cada rotación desplaza las anteriores (.1→.2→…) y se descarta solo la
    más vieja, así una sesión larga no pierde su historial de arranques.
    """

    rotate_keep: int = 3


class NetworkGuardConfig(BaseModel):
    """(G3 guard de red local) La Suite por defecto solo conecta servidores de tu
    red (loopback/RFC1918/ULA/link-local). El toggle maestro es el escape hatch
    para quien dirige su PROPIO server por hostname público (tunnel/DDNS), y desde
    la rodaja «toggles por módulo» (2026-12-03, decisión de consolidación de
    motores) el permiso se habilitó además módulo por módulo: el maestro abre la
    puerta y cada sub-toggle habilita SOLO ese módulo (Chat / Benchmark /
    servidores externos en el Launcher), default OFF. El guard de resolución
    local sigue activo en cualquier combinación: el toggle afloja el rechazo,
    nunca valida por sí solo. Diseño: backend/netguard.py."""

    allow_external_endpoints: bool = False
    allow_external_chat: bool = False
    allow_external_benchmark: bool = False
    allow_external_launcher: bool = False


class AgentBridgeConfig(BaseModel):
    """(AG-1) Integracion con OpenCode: mientras un server lanzado por la suite
    esta 'running', su bloque de provider se publica en el config de OpenCode
    (~/.config/opencode/) y se retira al stop/crash/shutdown. Default OFF: el
    bridge no toca ese archivo si no se activa explicitamente. Diseno completo:
    Files/Docs/design/ag-1-opencode-bridge.md."""

    enabled: bool = False


class McpServerConfig(BaseModel):
    """(AG-2) La Suite como servidor MCP: con enabled el backend sirve un servidor
    MCP Streamable HTTP en /mcp (tools de estado, inventario y estimación de VRAM;
    launch/stop en U2) y agent_bridge lo registra en el config de OpenCode. Off:
    las peticiones a /mcp responden 404 y el bloque de OpenCode se retira.
    Diseño completo: Files/Docs/design/ag-2-mcp-server.md."""

    # Default ON: el servidor vive dentro del backend propio de la Suite (sin
    # efectos externos); lo que toca archivos ajenos (el config de OpenCode) se
    # registra aparte y sigue las garantías de AG-1.
    enabled: bool = True


class ConfigSchema(BaseModel):
    """Esquema completo de config.json, usado solo para validar/generar defaults."""

    app: AppConfig = Field(default_factory=AppConfig)
    hardware: HardwareConfig = Field(default_factory=HardwareConfig)
    backends: BackendsConfig = Field(default_factory=BackendsConfig)
    attachments: AttachmentsConfig = Field(default_factory=AttachmentsConfig)
    tools: ToolsConfig = Field(default_factory=ToolsConfig)
    stt: STTConfig = Field(default_factory=STTConfig)
    tts: TTSConfig = Field(default_factory=TTSConfig)
    runtime: RuntimeConfig = Field(default_factory=RuntimeConfig)
    network: NetworkGuardConfig = Field(default_factory=NetworkGuardConfig)
    agent_bridge: AgentBridgeConfig = Field(default_factory=AgentBridgeConfig)
    mcp_server: McpServerConfig = Field(default_factory=McpServerConfig)
    logs: LogsConfig = Field(default_factory=LogsConfig)
    monitor: MonitorConfig = Field(default_factory=MonitorConfig)
    display: DisplayConfig = Field(default_factory=DisplayConfig)
    exports: ExportsConfig = Field(default_factory=ExportsConfig)
    cloud_pricing: CloudPricingConfig = Field(default_factory=CloudPricingConfig)
    model_dirs: list[str] = Field(default_factory=list)
    last_used_model: str | None = None
    auto_start_last: bool = False


def _deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """Merge recursivo: patch pisa a base, sin borrar claves no incluidas en patch."""
    result = dict(base)
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _deep_merge(result[key], value)
        else:
            result[key] = value
    return result


class Config:
    """
    Wrapper de configuración con acceso por dot-notation y persistencia async.

    Uso:
        config = Config()
        await config.load()
        config.get("app.port")          # -> 7981
        config.set("app.port", 8000)
        await config.save()
    """

    def __init__(self, path: Path = CONFIG_PATH) -> None:
        self.path = path
        self._data: dict[str, Any] = json.loads(ConfigSchema().model_dump_json())

    @property
    def data(self) -> dict[str, Any]:
        return self._data

    def defaults(self) -> dict[str, Any]:
        return json.loads(ConfigSchema().model_dump_json())

    def get(self, key: str, default: Any = None) -> Any:
        node: Any = self._data
        for part in key.split("."):
            if isinstance(node, dict) and part in node:
                node = node[part]
            else:
                return default
        # Un null guardado (p. ej. un campo numérico que llegó mal por la
        # API) se trata como "no existe": de lo contrario el default no
        # aplicaba y un int() en el reader crasheaba con TypeError.
        return default if node is None else node

    def set(self, key: str, value: Any) -> None:
        parts = key.split(".")
        node = self._data
        for part in parts[:-1]:
            if part not in node or not isinstance(node[part], dict):
                node[part] = {}
            node = node[part]
        node[parts[-1]] = value

    def update(self, patch: dict[str, Any]) -> None:
        """Merge parcial (recursivo) sobre la config actual."""
        self._data = _deep_merge(self._data, patch)

    async def load(self) -> dict[str, Any]:
        if not self.path.exists():
            self.path.parent.mkdir(parents=True, exist_ok=True)
            await self.save()
            return self._data

        async with aiofiles.open(self.path, "r", encoding="utf-8") as f:
            raw = await f.read()

        try:
            loaded = json.loads(raw) if raw.strip() else {}
        except json.JSONDecodeError:
            loaded = {}

        # Merge sobre los defaults para tolerar config.json parcial o de una
        # versión anterior del esquema.
        self._data = _deep_merge(self.defaults(), loaded)
        # Migración: el default viejo de Ollama era una ruta fija de Linux;
        # vacío significa "resolver contra el PATH" (Windows/Mac/Linux).
        if self.get("backends.ollama.binary_path") == "/usr/bin/ollama":
            self.set("backends.ollama.binary_path", "")
        return self._data

    async def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        async with aiofiles.open(self.path, "w", encoding="utf-8") as f:
            await f.write(json.dumps(self._data, indent=2, ensure_ascii=False))

    async def reset(self) -> dict[str, Any]:
        self._data = self.defaults()
        await self.save()
        return self._data


# Instancia única compartida por toda la app (importada por main.py y routers)
config = Config()


def get_cloud_pricing() -> CloudPricingConfig:
    """
    Los precios de nube validados. POST /api/config no valida el patch
    (deep-merge abierto), así que la garantía vive en la lectura: cualquier
    consumidor recibe el esquema completo, o los defaults si la sección quedó
    rota o incompleta.
    """
    try:
        return CloudPricingConfig.model_validate(config.get("cloud_pricing") or {})
    except (ValidationError, TypeError):
        return CloudPricingConfig()


def get_runtime_accel_choice() -> str | None:
    """(RT-10 B2) Aceleración elegida por el usuario para el runtime (config.
    runtime.accel). POST /api/config no valida el patch (deep-merge abierto), así
    que la garantía vive en la lectura: lo que no valida como RuntimeConfig se
    trata como "sin elección" → default del catálogo (Vulkan primero en AMD)."""
    try:
        return RuntimeConfig.model_validate(config.get("runtime") or {}).accel
    except (ValidationError, TypeError):
        return None


def get_runtime_pin_override() -> str:
    """(RT-13) Pin de rollback configurado (config.runtime.pin_override). Mismo
    patrón que get_runtime_accel_choice: la garantía vive en la lectura — lo que
    no valida como RuntimeConfig se trata como "sin override" → pin oficial. La
    build realmente en uso la resuelve runtime.active_pin() (un override cuya
    build no está en disco degrada al oficial) y se expone en /api/runtime/
    status como active_pin."""
    try:
        return RuntimeConfig.model_validate(config.get("runtime") or {}).pin_override
    except (ValidationError, TypeError):
        return ""


def get_runtime_keep_previous_builds() -> int:
    """(RT-13) Cantidad de builds gestionadas anteriores a conservar tras un
    download (config.runtime.keep_previous_builds, 0..2). Default de lectura 1:
    un valor roto no debe borrar la baseline del rollback; 0 es el choice
    explícito del comportamiento legado (limpieza total)."""
    try:
        return RuntimeConfig.model_validate(config.get("runtime") or {}).keep_previous_builds
    except (ValidationError, TypeError):
        return 1
