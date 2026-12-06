"""
netguard.py — (G3 guard de red local) La Suite solo habla con servidores de tu red.

Regla: un endpoint externo debe resolver a una dirección NO enrutable públicamente
(loopback, RFC1918, link-local, ULA, shared CGNAT 100.64/10). Con la IP literal se
verifica directo; con nombre de host se resuelve con el resolver del SO y TODAS las
respuestas deben ser locales (una mezcla público/privada se rechaza: es la firma del
DNS rebinding). Si el nombre no resuelve, tampoco se acepta: no se puede garantizar
dónde caería la conexión.

Modelo de confianza (diseño conversado 2026-12-02, ver Files/Docs/design/):
- El guard confía en el resolver local del SO (router/hosts/mDNS). Quien controla
  tu DNS ya controla tu ruteo de LAN: es el mismo trust anchor de teclear una IP.
- El spoofing no puede "mandar los datos a la nube": por una IP privada los paquetes
  no salen de la red según la tabla de ruteo propia, decida lo que decida el DNS. El
  riesgo residuo es un impostor local, no una filtración hacia afuera.
- Anti-rebinding: la validación corre POR CONEXIÓN (al registrar y en cada request
  proxy), con la resolución y la apertura del socket a milisegundos de distancia en
  el mismo code path. No se pinnea la IP hacia httpx porque para https:// el SNI
  exige el hostname; para http:// la ventana TOCTOU es despreciable en LAN.
- Escape hatch: config.network.allow_external_endpoints (default False) abre la
  puerta para quien dirige su propio server por hostname público (tunnel/DDNS).
  Es un modo maestro: con él ON, el uso externo se habilita ADEMÁS módulo por
  módulo (network.allow_external_chat / _benchmark / _launcher, default OFF);
  sin el sub-toggle marcado, ese módulo sigue solo-red-local aunque el maestro
  esté ON. El guard de resolución local nunca se salta: el toggle solo decide
  si un host NO local puede intentarse. Con el permiso activo la UI marca esos
  endpoints como "red pública".

No tiene red propia: es validador (getaddrinfo para nombres). Tiene una única
pieza de estado: una caché TTL corta de resoluciones de hostname (ver
_RESOLVE_TTL_S) para que /estimate y el proxy no disparen una resolución del
SO en cada request.
"""

from __future__ import annotations

import ipaddress
import socket
import time
from urllib.parse import urlparse

from config import config

_CGNAT_V4 = ipaddress.ip_network("100.64.0.0/10")


def _ip_is_local(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    # is_private cubre lo no enrutable públicamente: RFC1918, loopback, link-local
    # y ULA fc00::/7.
    if addr.is_private or addr.is_loopback or addr.is_link_local:
        return True
    # CGNAT 100.64.0.0/10 (shared address space, RFC 6598): es el rango que usan
    # los túneles tipo Tailscale. Python dejó de marcarlo is_private en 3.13, pero
    # sigue siendo una red privada del usuario: un nodo Strata por Tailscale debe
    # pasar el guard.
    return addr.version == 4 and addr in _CGNAT_V4


# Caché de resoluciones hostname -> (deadline monotónico, es_local). /estimate
# y el proxy de chat validan en CADA request; sin esto cada uno disparaba un
# getaddrinfo. El diseño anti-rebinding pide validación por conexión: el TTL
# (30 s) mantiene esa ventana acotada y tras expirar se re-resuelve, así el
# cacheo no pinnea la IP. Los fallos de resolución NO se cachean: la próxima
# llamada reintenta el resolver (un DNS transitorio no queda penalizado).
# Sin lock: los llamadores viven en el event loop (o en workers donde una
# resolución duplicada es inocua — las operaciones de dict son atómicas por GIL).
_RESOLVE_TTL_S = 30.0
_resolve_cache: dict[str, tuple[float, bool]] = {}


def host_is_local(host: str) -> bool:
    """True si el host es una IP local o un nombre cuyas RESOLUCIONES son todas locales."""
    if not host:
        return False
    try:
        ipaddress.ip_address(host)
    except ValueError:
        # No es IP literal: es nombre (hostname LAN, .local, NetBIOS). Resolver.
        pass
    else:
        return _ip_is_local(host)
    now = time.monotonic()
    cached = _resolve_cache.get(host)
    if cached is not None and cached[0] > now:
        return cached[1]
    try:
        infos = socket.getaddrinfo(host, None)
    except (socket.gaierror, UnicodeError, OSError):
        return False
    ips = {info[4][0] for info in infos}
    local = bool(ips) and all(_ip_is_local(ip) for ip in ips)
    _resolve_cache[host] = (now + _RESOLVE_TTL_S, local)
    return local


def allow_external_endpoints() -> bool:
    """Modo maestro del escape hatch (Config → Red). Default False: el pregón
    local-first. No habilita ningún módulo por sí solo."""
    return bool(config.get("network.allow_external_endpoints", False))


_MODULE_LABELS = {
    "chat": "Chat",
    "benchmark": "Benchmark",
    "launcher": "servidores externos (Launcher)",
}


def module_allowed(module: str) -> bool:
    """Permiso efectivo para un módulo: maestro ON Y sub-toggle del módulo ON.
    Cualquier otra combinación deja el módulo en solo-red-local."""
    if not allow_external_endpoints():
        return False
    return bool(config.get(f"network.allow_external_{module}", False))


def url_allowed(url: str, module: str) -> bool:
    """Guard para URLs completas (endpoints de chat/benchmark/modelos del server).
    module: "chat" | "benchmark" — decide qué sub-toggle rige esta conexión."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False
    if module_allowed(module):
        return True
    return host_is_local(parsed.hostname or "")


def host_port_allowed(host: str, port: int, module: str) -> bool:
    """Guard para el host:port del Launcher (external)."""
    return url_allowed(f"http://{host}:{port}", module)


def is_public_when_enabled(url: str) -> bool:
    """Con el modo maestro ON: True si el endpoint NO es local — para marcarlo
    en la UI. Es informativo (no gates de conexión): se marca igual aunque el
    sub-toggle del módulo esté OFF, porque ese endpoint va a ser rechazado."""
    if not allow_external_endpoints():
        return False
    parsed = urlparse(url)
    return not host_is_local(parsed.hostname or "")


def rejection_text(url: str, module: str = "") -> str:
    host = urlparse(url).hostname or "el host indicado"
    label = _MODULE_LABELS.get(module, "el módulo correspondiente")
    return (
        f"La Suite solo conecta servidores de tu red local. «{host}» no resolvió a "
        "una dirección local: revisá el host o habilitá «Endpoints fuera de la red "
        f"local» y el módulo {label} en Config (sección Red) si confiás en ese "
        "servidor."
    )
