import { afterEach, describe, expect, it, vi } from "vitest";
import { esCampoTexto, esModalActivo } from "./atajos";

let capaAbiertaSimulada = false;

vi.mock("../componentes/ui/useModalAccesible", () => ({
  hayCapaModalAbierta: () => capaAbiertaSimulada,
}));

afterEach(() => {
  capaAbiertaSimulada = false;
  document.body.innerHTML = "";
});

describe("atajos", () => {
  it("esModalActivo devuelve false cuando no hay dialog abierto ni capa registrada", () => {
    expect(esModalActivo()).toBe(false);
  });

  it("esModalActivo devuelve true cuando hay un dialog[open]", () => {
    const dlg = document.createElement("dialog");
    dlg.setAttribute("open", "");
    document.body.appendChild(dlg);
    expect(esModalActivo()).toBe(true);
  });

  it("esModalActivo devuelve true cuando hayCapaModalAbierta() es true aunque no haya dialog[open]", () => {
    capaAbiertaSimulada = true;
    expect(esModalActivo()).toBe(true);
  });

  it("esCampoTexto identifica inputs, textareas y selects", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const btn = document.createElement("button");
    expect(esCampoTexto(input)).toBe(true);
    expect(esCampoTexto(textarea)).toBe(true);
    expect(esCampoTexto(select)).toBe(true);
    expect(esCampoTexto(btn)).toBe(false);
    expect(esCampoTexto(null)).toBe(false);
  });
});
