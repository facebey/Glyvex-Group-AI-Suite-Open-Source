"""Sparklines de texto puro para el TUI (G8 Etapa 2, pantallas S2/S3).

Sin dependencias de Textual a propósito: son funciones puras testables sin
terminal, y devuelven cadenas con bloques Unicode que cualquier terminal UTF-8
renderiza. El recorte por ancho es muestreo equidistante (el operador mira la
tendencia, no el punto exacto; la tabla fina se pide por API).
"""

from __future__ import annotations

import math
from typing import Any

BLOCKS = "▁▂▃▄▅▆▇█"


def sparkline(values: list[Any], width: int = 30) -> str:
    """Cadena de bloques que dibuja la serie. Vacíos/None los descarta; una
    serie plana o con un solo punto devuelve un bloque plano."""
    nums = [float(v) for v in values if isinstance(v, (int, float))]
    if not nums:
        return ""
    if len(nums) > width:
        # muestreo equidistante conservando primer y último punto
        step = (len(nums) - 1) / (width - 1)
        nums = [nums[min(len(nums) - 1, round(i * step))] for i in range(width)]
    lo = min(nums)
    span = max(nums) - lo
    if span == 0:
        return BLOCKS[1] * len(nums)
    out = []
    for v in nums:
        idx = int(round((v - lo) / span * (len(BLOCKS) - 1)))
        out.append(BLOCKS[max(0, min(len(BLOCKS) - 1, idx))])
    return "".join(out)


def fmt_num(value: Any, unit: str = "") -> str:
    """Valor numérico legible; None/No numérico -> '-' (igual que el CLI)."""
    if not isinstance(value, (int, float)) or (
        isinstance(value, float) and math.isnan(value)
    ):
        return "-"
    if value >= 1000:
        text = f"{value / 1000:.1f}k"
    elif value >= 100:
        text = f"{value:.0f}"
    else:
        text = f"{value:.1f}".rstrip("0").rstrip(".")
    return f"{text} {unit}".strip()
