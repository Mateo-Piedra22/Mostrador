import { describe, expect, it } from "vitest";
import vectores from "../../fixtures/vectores_paridad.json";
import {
  formatearCuitEnVivo,
  sugerirTypoEmail,
  validarCbuCvu,
  validarCuitArgentino,
  validarDniArgentino,
  validarEan13,
  validarEan8,
  validarEmail,
  validarPin,
  validarSku,
  validarTelefono,
  validarTextoObligatorio,
} from "./validacion";

describe("validacion (paridad exacta con Rust)", () => {
  it("pasa todos los vectores SSOT de validar_cuit_argentino", () => {
    for (const v of vectores.validacion.validar_cuit_argentino) {
      expect(validarCuitArgentino(v.entrada), v.entrada).toBe(v.esperado);
    }
  });

  it("pasa todos los vectores SSOT de validar_cbu_cvu y validar_dni_argentino", () => {
    for (const v of vectores.validacion.validar_cbu_cvu) {
      expect(validarCbuCvu(v.entrada)?.tipo ?? null, v.entrada).toBe(v.esperado_tipo);
    }
    for (const v of vectores.validacion.validar_dni_argentino) {
      expect(validarDniArgentino(v.entrada), v.entrada).toBe(v.esperado);
    }
  });

  it("pasa todos los vectores SSOT de EAN, teléfono, email, SKU y PIN", () => {
    for (const v of vectores.validacion.validar_ean13) {
      expect(validarEan13(v.entrada), v.entrada).toBe(v.esperado);
    }
    for (const v of vectores.validacion.validar_ean8) {
      expect(validarEan8(v.entrada), v.entrada).toBe(v.esperado);
    }
    for (const v of vectores.validacion.validar_telefono) {
      expect(validarTelefono(v.entrada), v.entrada).toBe(v.esperado);
    }
    for (const v of vectores.validacion.validar_email) {
      expect(validarEmail(v.entrada), v.entrada).toBe(v.esperado);
    }
    for (const v of vectores.validacion.validar_sku) {
      expect(validarSku(v.entrada) !== null, v.entrada).toBe(v.esperado);
    }
    for (const v of vectores.validacion.validar_pin) {
      expect(validarPin(v.entrada), v.entrada).toBe(v.esperado);
    }
  });

  it("ofrece helpers locales de formato CUIT, texto obligatorio y typo de email", () => {
    expect(formatearCuitEnVivo("20111111112")).toBe("20-11111111-2");
    expect(validarTextoObligatorio("  hola  ", 10)).toBe("hola");
    expect(validarTextoObligatorio("   ", 10)).toBeNull();
    expect(sugerirTypoEmail("juan@gmial.com")).toBe("juan@gmail.com");
    expect(sugerirTypoEmail("juan@gmail.com")).toBeNull();
  });
});
