import { describe, expect, it } from "vitest";
import {
  calcularIvaIncluido,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "./dinero";

describe("dinero (paridad exacta con Rust)", () => {
  it("parsea importes en formato rioplatense", () => {
    expect(parsearCentavosEs("$1.234,50")).toBe(123_450);
    expect(parsearCentavosEs("US$ 120,5")).toBe(12_050);
    expect(parsearCentavosEs("1.234")).toBe(123_400);
    expect(parsearCentavosEs("12.5")).toBe(1_250);
    expect(parsearCentavosEs("1.234.567")).toBe(123_456_700);
    expect(parsearCentavosEs("0")).toBe(0);
  });

  it("rechaza importes inválidos", () => {
    expect(parsearCentavosEs("")).toBeNull();
    expect(parsearCentavosEs("-100")).toBeNull();
    expect(parsearCentavosEs("12,345")).toBeNull();
    expect(parsearCentavosEs("1.23.45")).toBeNull();
    expect(parsearCentavosEs("100000000000")).toBeNull();
  });

  it("parsea cantidades sin ambigüedad 1000x", () => {
    expect(parsearMilesimas("1.000", false)).toBe(1_000);
    expect(parsearMilesimas("1,5", false)).toBe(1_500);
    expect(parsearMilesimas("0.25", false)).toBe(250);
    expect(parsearMilesimas("1.000,5", false)).toBe(1_000_500);
    expect(parsearMilesimas("0", true)).toBe(0);
    expect(parsearMilesimas("0", false)).toBeNull();
  });

  it("calcula IVA incluido argentino (incluyendo 10,5%)", () => {
    expect(calcularIvaIncluido(12_100, 2_100)).toBe(2_100);
    expect(calcularIvaIncluido(11_050, 1_050)).toBe(1_050);
    expect(calcularIvaIncluido(10_000, 0)).toBe(0);
  });

  it("formatea dinero y cantidades", () => {
    expect(formatearCentavosEs(124_500_050, "$")).toBe("$1.245.000,50");
    expect(formatearCentavosEs(-45_000, "$")).toBe("-$450,00");
    expect(formatearMilesimasEs(1_500)).toBe("1,5");
    expect(formatearMilesimasEs(2_000)).toBe("2");
    expect(formatearMilesimasEs(250)).toBe("0,25");
  });
});
