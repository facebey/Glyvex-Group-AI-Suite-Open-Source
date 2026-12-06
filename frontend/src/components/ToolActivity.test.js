// SEC2-17: safeHref — la URL de una fuente viene de la tool (en el fondo, del
// modelo). Antes de renderizarla como <a> debe validar el esquema: en modo
// navegador un href="javascript:..." ejecutaría código al click.
import { describe, expect, it } from "vitest";

import { safeHref } from "./ToolActivity.jsx";

describe("safeHref", () => {
  it.each(["https://example.com/a", "http://127.0.0.1:8080/docs"])(
    "deja pasar %s",
    (url) => {
      expect(safeHref(url)).toBe(url);
    },
  );

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "mailto:Fabian@example.com",
    "file:///C:/Windows/win.ini",
    "no es una url",
    "",
    undefined,
    null,
    42,
  ])("rechaza %s", (url) => {
    expect(safeHref(url)).toBeNull();
  });
});
