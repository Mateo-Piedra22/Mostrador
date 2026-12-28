import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEscanerHidGlobal, type OpcionesEscanerHid } from "./escanerHid";

function ArnesEscaner({
  onCodigo,
  opciones,
}: {
  onCodigo: (codigo: string) => void;
  opciones?: boolean | OpcionesEscanerHid;
}) {
  useEscanerHidGlobal(onCodigo, opciones);
  return createElement(
    "div",
    null,
    createElement("input", { "aria-label": "Campo texto", type: "text" }),
    createElement("input", {
      "aria-label": "Campo permitido",
      type: "text",
      "data-scanner-ok": "true",
    }),
    createElement("textarea", { "aria-label": "Área texto" }),
    createElement(
      "select",
      { "aria-label": "Selector" },
      createElement("option", { value: "a" }, "A"),
    ),
    createElement("div", { "aria-label": "Zona libre" }, "Mostrador"),
  );
}

function emitirRafaga(
  target: Window | Document | Node | Element,
  texto: string,
  terminador: "Enter" | "Tab",
  pasoMs = 10,
  tsInicial = 1000,
): { eventoTerminador: KeyboardEvent; tsFinal: number } {
  let t = tsInicial;
  const spy = vi.spyOn(performance, "now");
  for (const ch of texto) {
    t += pasoMs;
    spy.mockReturnValue(t);
    fireEvent.keyDown(target, { key: ch });
  }
  t += pasoMs;
  spy.mockReturnValue(t);
  const ev = new KeyboardEvent("keydown", {
    key: terminador,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(ev);
  spy.mockRestore();
  return { eventoTerminador: ev, tsFinal: t };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useEscanerHidGlobal (interceptor USB HID)", () => {
  it("ignora ráfagas dentro de input, textarea y select normales", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));

    emitirRafaga(screen.getByLabelText("Campo texto"), "7790895000997", "Enter", 10, 100);
    emitirRafaga(screen.getByLabelText("Área texto"), "7790895000997", "Enter", 10, 500);
    emitirRafaga(screen.getByLabelText("Selector"), "7790895000997", "Tab", 10, 900);

    expect(onCodigo).not.toHaveBeenCalled();
  });

  it("intercepta ráfagas rápidas con Enter o Tab, llama preventDefault y acepta data-scanner-ok", () => {
    const onCodigo = vi.fn();
    render(
      createElement(ArnesEscaner, {
        onCodigo,
        opciones: { activo: true, prefijo: "#" },
      }),
    );

    const r1 = emitirRafaga(
      screen.getByLabelText("Zona libre"),
      "#7790895000997",
      "Enter",
      12,
      1000,
    );
    expect(r1.eventoTerminador.defaultPrevented).toBe(true);

    const r2 = emitirRafaga(
      screen.getByLabelText("Campo permitido"),
      "#7790001122339",
      "Tab",
      12,
      r1.tsFinal + 200,
    );
    expect(r2.eventoTerminador.defaultPrevented).toBe(true);

    expect(onCodigo).toHaveBeenNthCalledWith(1, "7790895000997");
    expect(onCodigo).toHaveBeenNthCalledWith(2, "7790001122339");
  });

  it("no pierde dos escaneos consecutivos rápidos y descarta tipeo lento", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));

    const r1 = emitirRafaga(window, "7790895000997", "Enter", 8, 1000);
    const r2 = emitirRafaga(window, "7790001122339", "Enter", 8, r1.tsFinal + 15);
    // Tipeo humano (>65ms entre teclas) no debe disparar escaneo
    emitirRafaga(window, "7790001122339", "Enter", 150, r2.tsFinal + 500);

    expect(onCodigo).toHaveBeenCalledTimes(2);
    expect(onCodigo).toHaveBeenNthCalledWith(1, "7790895000997");
    expect(onCodigo).toHaveBeenNthCalledWith(2, "7790001122339");
  });
});
