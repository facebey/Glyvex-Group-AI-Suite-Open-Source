# -*- mode: python ; coding: utf-8 -*-
# glyvex-cli.spec — binario PyInstaller de la CLI headless (G8 empaquetada).
#
# Uso: `pyinstaller glyvex-cli.spec` desde backend/ (build.ps1/build-linux.sh
# lo corren automaticamente tras el sidecar).
# Salida: dist/glyvex-cli/ (onedir) — glyvex-cli[.exe] + _internal/.
#
# Binario SEPARADO del sidecar por diseño: la CLI es un cliente HTTP mas
# (argparse + httpx, cero modulos del backend — ver docstring de
# cli/__main__.py). No lleva uvicorn/FastAPI/SQLAlchemy ni la cadena TTS:
# unos pocos MB, arranque instantaneo en terminal. Es el mismo `python -m
# backend.cli` compilado: misma API, mismos guards, mismos exit codes.
#
# console=True: stdout/stderr van a la terminal (a diferencia del sidecar,
# que es console=False y redirige a sidecar-console.log). Sin runtime hook.
#
# NO se empaqueta aqui la TUI (Textual): sigue siendo extra opcional desde
# checkout con requirements-tui.lock.txt (decision de alcance G8).
#
# Va al instalador via resources/glyvex-cli/ en src-tauri (los builds dejan
# un junction en Windows / copia en Linux); Tauri lo instala aplanado en
# $INSTDIR/resources/glyvex-cli/ junto al sidecar.

a = Analysis(
    ["glyvex_cli.py"],
    pathex=["."],
    binaries=[],
    datas=[],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        # Estan en el venv de build pero la CLI no los importa jamas: excluirlos
        # garantiza que el binario no arrastre el peso del backend ni la cadena TTS.
        "uvicorn",
        "fastapi",
        "sqlalchemy",
        "aiosqlite",
        "psutil",
        "numpy",
        "onnxruntime",
        "piper",
        "kokoro_onnx",
    ],
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="glyvex-cli",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    name="glyvex-cli",
)
