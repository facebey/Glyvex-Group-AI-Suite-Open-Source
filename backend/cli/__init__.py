"""G8 Etapa 1 — CLI headless de la Suite (paquete backend.cli).

Principio rector (Files/Docs/design/g8-cli-headless.md): el CLI es UN CLIENTE
HTTP MAS de la API local, como Chat, Benchmark o el puente AG-1. Cero endpoints
nuevos, cero import de launcher.py/chat.py, cero dependencias nuevas de peso
(usa httpx, que ya está en requirements). No toca el runtime ni la seguridad:
misma API en 127.0.0.1, mismos guards.
"""
