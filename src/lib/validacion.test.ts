import { describe, expect, it } from "vitest";
import {
  validarCuitArgentino,
  validarEan13,
  validarEmail,
  validarPin,
  validarTelefono,
} from "./validacion";

describe("validacion (paridad exacta con Rust)", () => {
  it("valida CUIT argentino con Módulo 11", () => {
    expect(validarCuitArgentino("20111111112")).toBe("20-11111111-2");
    expect(validarCuitArgentino("20-11111111-2")).toBe("20-11111111-2");
    expect(validarCuitArgentino("20-11111111-9")).toBeNull();
    expect(validarCuitArgentino("30-71122334-5")).toBeNull();
  });

  it("valida EAN-13 GS1", () => {
    expect(validarEan13("7790895000997")).toBe(true);
    expect(validarEan13("7790895000998")).toBe(false);
    expect(validarEan13("779089")).toBe(false);
  });

  it("valida teléfono, email y PIN", () => {
    expect(validarTelefono("")).toBe(true);
    expect(validarTelefono("+54 11 5555-0100")).toBe(true);
    expect(validarTelefono("------")).toBe(false);
    expect(validarTelefono("11.5555.0100")).toBe(false);

    expect(validarEmail("ventas@local.com.ar")).toBe(true);
    expect(validarEmail("mal@")).toBe(false);

    expect(validarPin("1234")).toBe(true);
    expect(validarPin("123")).toBe(false);
    expect(validarPin("12ab")).toBe(false);
  });
});
