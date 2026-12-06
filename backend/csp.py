"""CSP y cabeceras de seguridad del serve estático (hallazgo SEC2-05).

La SPA se sirve siempre desde el origen del backend (http://127.0.0.1:<puerto>,
escalera 7981-7990 — PERS-1), tanto en el bundle Tauri (la webview hace el
redirect del bootstrap a ese origen) como en el modo navegador de `start.ps1`.
Por eso la política vive acá y no en una meta de `index.html`: el documento lo
produce este servidor en todos los modos, y así la CSP viaja con él sin duplicarse.

`CSP_POLICY` se mantiene idéntica a `app.security.csp` de
`src-tauri/tauri.conf.json` (Tauri aplica esa CSP a los documentos que sirve su
asset protocol; como la SPA la sirve este backend, la del backend es la efectiva y
la de la shell queda como defense-in-depth).
tests/test_spa_security_headers.py compara ambas cadenas.

Despiece (por qué cada directive):
- `script-src 'self' 'unsafe-inline'`: los chunks son del bundle ('self');
  'unsafe-inline' es necesario por el script anti-flash de `index.html` y por los
  `<style>`/hojas que inyecta Vite en runtime. Sigue bloqueando cualquier script
  de origen remoto, que es la defensa real ante XSS (hoy no hay sinks de
  inyección: verificado sin dangerouslySetInnerHTML/innerHTML en el frontend).
- `connect-src 'self' http/127.0.0.1:7981-7990 + ws://…`: el fetch y los WS
  (logs, métricas, progreso de benchmark) van al propio origen; los puertos de la
  escalera se listan explícitos porque el puerto real se decide en el arranque,
  y `ws:` se nombra aparte porque es un scheme distinto del de la página. No se
  añade ningún host externo: la app es 100% local. El updater de Tauri hace su
  fetch desde Rust, no desde la webview, así que no necesita aparecer acá.
- `img-src 'self' data: blob:`: assets del bundle, SVG inline en CSS (data:) y
  las previews/minis de audio que la UI crea con URL.createObjectURL (blob:).
- `media-src 'self' blob:`: reproducción de TTS/STT generada en cliente.
- `style-src 'self' 'unsafe-inline'`: Tailwind + estilos inline de componentes.
- `base-uri/form-action 'self'`, `object-src 'none'`, `frame-ancestors 'none'`:
  sin iframes ni formularios a destinos externos — cierran clickjacking y
  base-tag hijacking por defense-in-depth.
"""

CSP_PORTS = " ".join(
    f"{scheme}://127.0.0.1:{port}"
    for scheme in ("http", "ws")
    for port in range(7981, 7991)
)

CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    f"connect-src 'self' {CSP_PORTS}; "
    "img-src 'self' data: blob:; "
    "media-src 'self' blob:; "
    "font-src 'self'; "
    "worker-src 'self' blob:; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)

# Aplicadas a TODAS las respuestas del serve estático (SPA, assets, fuentes).
# X-Frame-Options es redundante con frame-ancestors 'none' en navegadores
# modernos, pero es la variante que entienden los clientes más viejos.
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}

# La CSP solo tiene sentido donde hay un documento: se añade a index.html y a
# los archivos de public/, no a los chunks ni a las fuentes.
def headers_for_document() -> dict:
    return {**SECURITY_HEADERS, "Content-Security-Policy": CSP_POLICY}
