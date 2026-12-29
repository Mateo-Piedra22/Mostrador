import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  crearColaFifoAsync,
  mapearTeclaUs,
  parsearCodigoEscaner,
  useEscanerHidGlobal,
  type OpcionesEscanerHid,
  type StatsRafagaHid,
} from "./escanerHid";
import { instalarPolyfillDialog } from "../test-utils/mockTauri";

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
      defaultValue: "",
    }),
    createElement("input", {
      "aria-label": "Campo numérico type",
      type: "number",
      "data-scanner-ok": "true",
      defaultValue: "",
    }),
    createElement("input", {
      "aria-label": "Campo monto decimal",
      type: "text",
      inputMode: "decimal",
      "data-scanner-ok": "true",
      defaultValue: "",
    }),
    createElement("input", {
      "aria-label": "Campo cuotas numérico",
      type: "text",
      inputMode: "numeric",
      defaultValue: "",
    }),
    createElement("input", {
      "aria-label": "Campo marcado no scanner",
      type: "text",
      "data-no-scanner": "true",
      "data-scanner-ok": "true",
      defaultValue: "",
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
  instalarPolyfillDialog();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useEscanerHidGlobal v2 y parsers", () => {
  it("ignora ráfagas dentro de input, textarea y select normales", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));

    emitirRafaga(screen.getByLabelText("Campo texto"), "7790895000997", "Enter", 10, 100);
    emitirRafaga(screen.getByLabelText("Área texto"), "7790895000997", "Enter", 10, 500);
    emitirRafaga(screen.getByLabelText("Selector"), "7790895000997", "Tab", 10, 900);

    expect(onCodigo).not.toHaveBeenCalled();
  });

  it("intercepta ráfagas rápidas, recorta prefijo/sufijo y limpia input data-scanner-ok", () => {
    const onCodigo = vi.fn();
    let stats: StatsRafagaHid | null = null;
    render(
      createElement(ArnesEscaner, {
        onCodigo,
        opciones: {
          activo: true,
          prefijo: "#",
          sufijo: "$",
          onStats: (s) => {
            stats = s;
          },
        },
      }),
    );

    const inputOk = screen.getByLabelText("Campo permitido") as HTMLInputElement;
    // Simular que el primer carácter alcanzó a escribirse en el buscador antes de confirmarse la ráfaga.
    const spy = vi.spyOn(performance, "now");
    let t = 1000;
    const chars = "#7790001122339$";
    for (let i = 0; i < chars.length; i += 1) {
      t += 10;
      spy.mockReturnValue(t);
      fireEvent.keyDown(inputOk, { key: chars[i] });
      if (i === 0) inputOk.value = "#";
    }
    t += 10;
    spy.mockReturnValue(t);
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    inputOk.dispatchEvent(ev);
    spy.mockRestore();

    expect(ev.defaultPrevented).toBe(true);
    expect(inputOk.value).toBe("");
    expect(onCodigo).toHaveBeenCalledWith("7790001122339");
    expect(stats).toMatchObject({
      codigoMapeado: "7790001122339",
      prefijoDetectado: "#",
      sufijoDetectado: "$",
      terminador: "Tab",
      longitud: 13,
    });
  });

  it("pausa automáticamente cuando hay un <dialog open>", () => {
    const onCodigo = vi.fn();
    const { container } = render(createElement(ArnesEscaner, { onCodigo }));
    const dlg = document.createElement("dialog");
    container.appendChild(dlg);
    dlg.showModal();

    emitirRafaga(window, "7790895000997", "Enter", 8, 1000);
    expect(onCodigo).not.toHaveBeenCalled();

    dlg.close();
    emitirRafaga(window, "7790895000997", "Enter", 8, 1500);
    expect(onCodigo).toHaveBeenCalledWith("7790895000997");
  });

  it("mapea ev.code en teclado US ASCII respetando Shift y CapsLock", () => {
    expect(mapearTeclaUs({ code: "Minus", key: "'" })).toBe("-");
    expect(mapearTeclaUs({ code: "Minus", key: "?", shiftKey: true })).toBe("_");
    expect(mapearTeclaUs({ code: "Slash", key: "-" })).toBe("/");
    expect(mapearTeclaUs({ code: "Semicolon", key: "Ñ", shiftKey: true })).toBe(":");
    expect(mapearTeclaUs({ code: "Equal", key: "¡" })).toBe("=");
    expect(mapearTeclaUs({ code: "KeyA", key: "a", getModifierState: (k) => k === "CapsLock" })).toBe("A");
    expect(
      mapearTeclaUs({
        code: "KeyA",
        key: "a",
        shiftKey: true,
        getModifierState: (k) => k === "CapsLock",
      }),
    ).toBe("a");
    expect(mapearTeclaUs({ code: "BracketRight", key: "]", ctrlKey: true })).toBe("\x1d");
  });

  it("usa mapeo ev.code durante la ráfaga en modo usarMapaUs", () => {
    const onCodigo = vi.fn();
    render(
      createElement(ArnesEscaner, {
        onCodigo,
        opciones: { activo: true, usarMapaUs: true },
      }),
    );

    const spy = vi.spyOn(performance, "now");
    let t = 1000;
    const teclas = [
      { key: "M", code: "KeyM", shiftKey: true },
      { key: "S", code: "KeyS", shiftKey: true },
      { key: "T", code: "KeyT", shiftKey: true },
      { key: "'", code: "Minus", shiftKey: false },
      { key: "P", code: "KeyP", shiftKey: true },
      { key: "Ñ", code: "Semicolon", shiftKey: true },
      { key: "4", code: "Digit4", shiftKey: false },
      { key: "2", code: "Digit2", shiftKey: false },
    ];
    for (const tk of teclas) {
      t += 8;
      spy.mockReturnValue(t);
      fireEvent.keyDown(window, tk);
    }
    t += 8;
    spy.mockReturnValue(t);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    spy.mockRestore();

    expect(onCodigo).toHaveBeenCalledWith("MST-P:42");
  });

  it("no pierde dos escaneos consecutivos rápidos y descarta tipeo lento", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));

    const r1 = emitirRafaga(window, "7790895000997", "Enter", 8, 1000);
    const r2 = emitirRafaga(window, "7790001122339", "Enter", 8, r1.tsFinal + 15);
    emitirRafaga(window, "7790001122339", "Enter", 150, r2.tsFinal + 500);

    expect(onCodigo).toHaveBeenCalledTimes(2);
    expect(onCodigo).toHaveBeenNthCalledWith(1, "7790895000997");
    expect(onCodigo).toHaveBeenNthCalledWith(2, "7790001122339");
  });

  it("no secuestra escritura humana rápida en el buscador data-scanner-ok", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));
    const inputOk = screen.getByLabelText("Campo permitido") as HTMLInputElement;

    const r1 = emitirRafaga(inputOk, "coca", "Enter", 10, 100);
    expect(r1.eventoTerminador.defaultPrevented).toBe(false);

    const r2 = emitirRafaga(inputOk, "coca", "Tab", 10, 400);
    expect(r2.eventoTerminador.defaultPrevented).toBe(false);

    const r3 = emitirRafaga(inputOk, "gaseosa", "Enter", 12, 800);
    expect(r3.eventoTerminador.defaultPrevented).toBe(false);

    const r4 = emitirRafaga(inputOk, "coca 2l", "Enter", 10, 1300);
    expect(r4.eventoTerminador.defaultPrevented).toBe(false);

    const r5 = emitirRafaga(inputOk, "1234", "Enter", 10, 1800);
    expect(r5.eventoTerminador.defaultPrevented).toBe(false);

    expect(onCodigo).not.toHaveBeenCalled();

    // En cambio un código EAN-13 real rápido sí se intercepta y se limpia el input.
    const r6 = emitirRafaga(inputOk, "7790895000997", "Enter", 10, 2300);
    expect(r6.eventoTerminador.defaultPrevented).toBe(true);
    expect(onCodigo).toHaveBeenCalledTimes(1);
    expect(onCodigo).toHaveBeenCalledWith("7790895000997");
  });

  it("no bloquea los caracteres intermedios al tipear rápido 'coca' en data-scanner-ok", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));
    const inputOk = screen.getByLabelText("Campo permitido") as HTMLInputElement;

    const spy = vi.spyOn(performance, "now");
    let t = 1000;
    const cancelados: string[] = [];
    for (const ch of "coca") {
      t += 12;
      spy.mockReturnValue(t);
      const ev = new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true });
      inputOk.dispatchEvent(ev);
      if (ev.defaultPrevented) cancelados.push(ch);
    }
    t += 12;
    spy.mockReturnValue(t);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    inputOk.dispatchEvent(enter);
    spy.mockRestore();

    expect(cancelados).toEqual([]);
    expect(enter.defaultPrevented).toBe(false);
    expect(onCodigo).not.toHaveBeenCalled();
  });

  it("protege inputs numéricos del POS incluso si tuvieran data-scanner-ok", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));

    const r1 = emitirRafaga(screen.getByLabelText("Campo numérico type"), "12500.50", "Enter", 8, 100);
    const r2 = emitirRafaga(screen.getByLabelText("Campo monto decimal"), "12500,50", "Enter", 8, 500);
    const r3 = emitirRafaga(screen.getByLabelText("Campo cuotas numérico"), "123456", "Tab", 8, 900);
    const r4 = emitirRafaga(screen.getByLabelText("Campo marcado no scanner"), "7790895000997", "Enter", 8, 1300);

    expect(r1.eventoTerminador.defaultPrevented).toBe(false);
    expect(r2.eventoTerminador.defaultPrevented).toBe(false);
    expect(r3.eventoTerminador.defaultPrevented).toBe(false);
    expect(r4.eventoTerminador.defaultPrevented).toBe(false);
    expect(onCodigo).not.toHaveBeenCalled();
  });

  it("soporta teclas muertas ev.key === 'Dead' en teclados ES/LATAM", () => {
    expect(mapearTeclaUs({ code: "Backquote", key: "Dead" })).toBe("`");
    expect(mapearTeclaUs({ code: "Backquote", key: "Dead", shiftKey: true })).toBe("~");
    expect(mapearTeclaUs({ code: "BracketLeft", key: "Dead" })).toBe("[");
    expect(mapearTeclaUs({ code: "BracketLeft", key: "Dead", shiftKey: true })).toBe("{");
    expect(mapearTeclaUs({ code: "Quote", key: "Dead" })).toBe("'");
    expect(mapearTeclaUs({ code: "Quote", key: "Dead", shiftKey: true })).toBe('"');
    expect(mapearTeclaUs({ code: "Digit6", key: "Dead", shiftKey: true })).toBe("^");
    expect(mapearTeclaUs({ code: "Unidentified", key: "Dead" })).toBeNull();

    const onCodigo = vi.fn();
    render(
      createElement(ArnesEscaner, {
        onCodigo,
        opciones: { activo: true, usarMapaUs: true },
      }),
    );

    const spy = vi.spyOn(performance, "now");
    let t = 2000;
    const teclas = [
      { key: "A", code: "KeyA", shiftKey: true },
      { key: "B", code: "KeyB", shiftKey: true },
      { key: "Dead", code: "BracketLeft", shiftKey: false },
      { key: "1", code: "Digit1", shiftKey: false },
      { key: "2", code: "Digit2", shiftKey: false },
      { key: "Dead", code: "Unidentified", shiftKey: false },
      { key: "3", code: "Digit3", shiftKey: false },
      { key: "Dead", code: "BracketRight", shiftKey: false },
    ];
    for (const tk of teclas) {
      t += 8;
      spy.mockReturnValue(t);
      fireEvent.keyDown(window, tk);
    }
    t += 8;
    spy.mockReturnValue(t);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    spy.mockRestore();

    expect(onCodigo).toHaveBeenCalledWith("AB[123]");
  });

  it("corrige fecha GS1-128 AI (17) con día '00' al último día del mes (incluye bisiestos)", () => {
    expect(parsearCodigoEscaner("(01)07790895000997(17)240200(10)B24")).toEqual({
      tipo: "gs1",
      gtin: "07790895000997",
      lote: "B24",
      vencimiento: "2024-02-29",
      raw: "(01)07790895000997(17)240200(10)B24",
    });
    expect(parsearCodigoEscaner("(01)07790895000997(17)260200(10)B26")).toEqual({
      tipo: "gs1",
      gtin: "07790895000997",
      lote: "B26",
      vencimiento: "2026-02-28",
      raw: "(01)07790895000997(17)260200(10)B26",
    });
    expect(parsearCodigoEscaner("01077908950009971700020010L00\x1d")).toMatchObject({
      tipo: "gs1",
      vencimiento: "2000-02-29",
    });
    expect(parsearCodigoEscaner("01077908950009971725040010L04\x1d")).toMatchObject({
      tipo: "gs1",
      vencimiento: "2025-04-30",
    });
    expect(parsearCodigoEscaner("01077908950009971726010010L01\x1d")).toMatchObject({
      tipo: "gs1",
      vencimiento: "2026-01-31",
    });
    expect(parsearCodigoEscaner("(01)07790895000997(17)261200(10)L12")).toMatchObject({
      tipo: "gs1",
      vencimiento: "2026-12-31",
    });
    // Fechas imposibles no deben producir strings inválidos.
    expect(parsearCodigoEscaner("(01)07790895000997(17)261301(10)BAD")).toMatchObject({
      tipo: "gs1",
      vencimiento: null,
    });
    expect(parsearCodigoEscaner("(01)07790895000997(17)260230(10)BAD")).toMatchObject({
      tipo: "gs1",
      vencimiento: null,
    });
  });

  it("descarta la ráfaga en curso si el usuario usa Backspace o flechas", () => {
    const onCodigo = vi.fn();
    render(createElement(ArnesEscaner, { onCodigo }));
    const spy = vi.spyOn(performance, "now");
    let t = 500;
    for (const ch of "7790895") {
      t += 8;
      spy.mockReturnValue(t);
      fireEvent.keyDown(window, { key: ch });
    }
    t += 8;
    spy.mockReturnValue(t);
    fireEvent.keyDown(window, { key: "Backspace" });
    t += 8;
    spy.mockReturnValue(t);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    spy.mockRestore();

    expect(onCodigo).not.toHaveBeenCalled();
  });

  it("parsea QR interno, QR fiscal ARCA, GS1-128 y etiquetas de balanza", () => {
    expect(parsearCodigoEscaner("MST-PRES:42")).toEqual({
      tipo: "presupuesto",
      id: 42,
      raw: "MST-PRES:42",
    });
    expect(parsearCodigoEscaner("MST-VTA:108")).toEqual({
      tipo: "venta",
      id: 108,
      raw: "MST-VTA:108",
    });

    const payloadArca = btoa(JSON.stringify({ ver: 1, cuit: 30711223343, importe: 1500 }));
    const resArca = parsearCodigoEscaner(`https://www.arca.gob.ar/fe/qr/?p=${payloadArca}`);
    expect(resArca.tipo).toBe("qr_arca");
    if (resArca.tipo === "qr_arca") {
      expect(resArca.datos).toMatchObject({ cuit: 30711223343, importe: 1500 });
    }

    expect(parsearCodigoEscaner("01077908950009971726123110LOTE-A\x1d")).toEqual({
      tipo: "gs1",
      gtin: "07790895000997",
      lote: "LOTE-A",
      vencimiento: "2026-12-31",
      raw: "01077908950009971726123110LOTE-A\x1d",
    });

    expect(parsearCodigoEscaner("2000123004507")).toEqual({
      tipo: "codigo",
      codigo: "2000123004507",
      esBalanzaEan13: true,
      raw: "2000123004507",
    });
  });

  it("serializa ejecuciones asíncronas en orden FIFO sin mezclar resultados", async () => {
    vi.useRealTimers();
    const cola = crearColaFifoAsync();
    const orden: string[] = [];

    const p1 = cola.encolar(async () => {
      orden.push("inicio-1");
      await new Promise((r) => setTimeout(r, 25));
      orden.push("fin-1");
      return 1;
    });
    const p2 = cola.encolar(async () => {
      orden.push("inicio-2");
      await new Promise((r) => setTimeout(r, 5));
      orden.push("fin-2");
      return 2;
    });

    expect(await Promise.all([p1, p2])).toEqual([1, 2]);
    expect(orden).toEqual(["inicio-1", "fin-1", "inicio-2", "fin-2"]);
    expect(cola.pendientes()).toBe(0);
  });
});
