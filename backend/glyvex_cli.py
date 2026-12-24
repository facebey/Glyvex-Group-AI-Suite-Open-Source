"""Entry del binario `glyvex-cli` (CLI headless empaquetada, G8).

PyInstaller compila este wrapper con backend/glyvex-cli.spec: Analysis trata
al script dado como `__main__` top-level, y el paquete `cli/` usa imports
relativos (`from .client import ...`) — este archivo hace posible ese import.
La lógica vive toda en cli/__main__.py: acá no hay nada nuevo, solo la puerta.

Uso en desarrollo (equivalente a `python -m backend.cli` desde la raíz):
correr este archivo desde backend/ con el Python del proyecto.
"""

import sys

from cli.__main__ import main

if __name__ == "__main__":
    sys.exit(main())
