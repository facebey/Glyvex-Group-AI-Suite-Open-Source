"""Tests de los límites de subida (SEC2-08): el body se acota ANTES de cargarlo
completo en memoria. Sin red real y sin modelos: los uploads se arman acá.
"""

import attachments as attachments_module
import stt as stt_module


class _CountingUpload:
    """UploadFile mínimo: registra el `size` que le piden en cada read()."""

    def __init__(self, body: bytes, *, filename="grande.png", content_type="image/png", size=None):
        self._body = body
        self.filename = filename
        self.content_type = content_type
        if size is not None:
            self.size = size
        self.read_sizes: list[int] = []

    async def read(self, size=-1):
        self.read_sizes.append(size)
        return self._body if size is None or size < 0 else self._body[:size]


async def _process(upload, max_file_bytes):
    return await attachments_module._process_one(
        upload,
        vision=False,
        max_file_bytes=max_file_bytes,
        max_text_chars=1000,
        image_tokens=1000,
    )


async def test_adjunto_grande_se_lee_topado_y_no_se_escribe_a_disco():
    """Sin Content-Length: se piden MAX+1 bytes (sobra uno para saber que excede)
    y el archivo no llega a disco."""
    max_bytes = 4096
    upload = _CountingUpload(b"x" * (max_bytes * 3))

    desc = await _process(upload, max_bytes)

    assert upload.read_sizes == [max_bytes + 1], "el body completo entro a memoria antes del chequeo"
    assert desc["status"] == "error"
    assert "Supera el límite" in desc["error"]
    assert list(attachments_module.ATTACHMENTS_DIR.glob("*")) == []


async def test_adjunto_grande_con_content_length_ni_se_lee():
    """Con tamaño declarado (UploadFile.size) el rechazo es directo: el body no
    se lee y el mensaje sigue informando el peso real."""
    max_bytes = 4096
    upload = _CountingUpload(b"x" * 10, size=max_bytes * 3)

    desc = await _process(upload, max_bytes)

    assert upload.read_sizes == []
    assert desc["status"] == "error"
    assert desc["size"] == max_bytes * 3
    assert "Pesa" in desc["error"]
    assert list(attachments_module.ATTACHMENTS_DIR.glob("*")) == []


async def test_adjunto_al_limite_sigue_aceptandose():
    """El tope es MAX+1 en la lectura, no en el archivo: lo que cabe, cabe."""
    max_bytes = 4096
    upload = _CountingUpload(b"x" * max_bytes, filename="justo.txt", content_type="text/plain")

    desc = await _process(upload, max_bytes)

    assert desc["status"] == "ready"
    assert desc["size"] == max_bytes


async def test_audio_stt_demasiado_grande_se_rechaza_sin_cargarlo(client, monkeypatch):
    """POST /api/stt/transcribe con más de MAX_AUDIO_BYTES: 413 antes de tocar
    cualquier motor (el body no se carga entero)."""
    monkeypatch.setattr(stt_module, "MAX_AUDIO_BYTES", 2048)

    res = await client.post(
        "/api/stt/transcribe",
        files={"audio": ("a.wav", b"1" * 8192, "audio/wav")},
    )

    assert res.status_code == 413
    assert "supera" in res.json()["detail"].lower()
