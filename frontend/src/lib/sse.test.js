import { describe, expect, it } from "vitest";

import { consumeSSE } from "./sse.js";

// Parser de /api/chat/completions y de los SSE de descarga. Se prueba con un
// ReadableStream falso: el parser solo necesita response.body.getReader().
function fakeResponse(chunks) {
  const enc = new TextEncoder();
  return {
    body: new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(enc.encode(c));
        controller.close();
      },
    }),
  };
}

async function collect(chunks, signal = null) {
  const events = [];
  await consumeSSE(fakeResponse(chunks), signal, (e) => events.push(e));
  return events;
}

describe("consumeSSE — límites de evento", () => {
  it("emite un evento por cada bloque terminado en \\n\\n", async () => {
    const events = await collect(['data: {"a":1}\n\n', 'data: {"b":2}\n\n']);
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("varios eventos en un mismo chunk se separan por el límite \\n\\n", async () => {
    const events = await collect(['data: {"a":1}\n\ndata: {"b":2}\n\n']);
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("un evento partido en chunks (incluso el límite \\n\\n) se rearma", async () => {
    const events = await collect(['data: {"a"', ':1}\n', '\ndata: {"b":2}\n\n']);
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("el resto sin límite al cerrar el stream se descarta (incompleto)", async () => {
    const events = await collect(['data: {"a":1}\n\ndata: {"b":2}']);
    expect(events).toEqual([{ a: 1 }]);
  });
});

describe("consumeSSE — líneas data: y contenido", () => {
  it('[DONE] termina el stream y se traga lo que venga después', async () => {
    const events = await collect(['data: {"a":1}\n\n', 'data: [DONE]\n\ndata: {"b":2}\n\n']);
    expect(events).toEqual([{ a: 1 }]);
  });

  it("el espacio después de data: se tolera (slice + trim)", async () => {
    const events = await collect(['data:   {"a":1}  \n\n']);
    expect(events).toEqual([{ a: 1 }]);
  });

  it("JSON malformado se ignora y el parser sigue con el resto", async () => {
    const events = await collect(['data: no-es-json\n\n', 'data: {"ok":1}\n\n']);
    expect(events).toEqual([{ ok: 1 }]);
  });

  it("bloques sin línea data: (event:, comentarios) se ignoran", async () => {
    const events = await collect(['event: tick\n: comentario\n\n', 'data: {"a":1}\n\n']);
    expect(events).toEqual([{ a: 1 }]);
  });
});

describe("consumeSSE — abort", () => {
  it("signal ya abortado: no se emite ningún evento y retorna sin colgarse", async () => {
    const controller = new AbortController();
    controller.abort();
    const events = await collect(['data: {"a":1}\n\n'], controller.signal);
    expect(events).toEqual([]);
  });

  it("un abort corta la lectura siguiente, no los eventos ya completos en el buffer", async () => {
    const controller = new AbortController();
    const events = [];
    await consumeSSE(fakeResponse(['data: {"a":1}\n\ndata: {"b":2}\n\n']), controller.signal, (e) => {
      events.push(e);
      controller.abort();
    });
    // El parser solo chequea signal.aborted entre lecturas: lo que ya llegó
    // completo se entrega; lo que requería un read más se corta ahí.
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("con abort, un evento incompleto (límite aún no rearmado) se descarta", async () => {
    const controller = new AbortController();
    const events = [];
    await consumeSSE(fakeResponse(['data: {"a":1}\n\ndata: {"b"', ':2}\n\n']), controller.signal, (e) => {
      events.push(e);
      controller.abort();
    });
    expect(events).toEqual([{ a: 1 }]);
  });
});
