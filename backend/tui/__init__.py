"""TUI headless de la Suite — G8 Etapa 2 (Files/Docs/design/g8-tui-stage2.md).

Igual que el CLI (Etapa 1): es un cliente HTTP más contra la API local, cero
endpoints nuevos, mismo bind 127.0.0.1 y mismos guards. Reusa el SuiteClient
de backend/cli/ y sus códigos de error (CliError -> 2/3 en __main__).

Este paquete requiere la dependencia opcional `textual` (requirements-tui.txt;
no forma parte del bundle de Tauri/AppImage por diseño, §5).
"""
