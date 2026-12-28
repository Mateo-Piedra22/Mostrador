import { describe, expect, it } from "vitest";
import vectores from "../../fixtures/vectores_paridad.json";
import {
  aplicarBpsHalfUp,
  calcularIvaIncluido,
  calcularMargenBps,
  calcularTotalLinea,
  formatearBpsEs,
  formatearCentavosEs,
  formatearCentavosParaInput,
  formatearEnteroEs,
  formatearMilesimasEs,
  formatearTamanoBytesEs,
  hoyArgentinaYmd,
  inicioMesArgentinaYmd,
  parsearBpsEs,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
  parsearMilesimas,
  parsearMilesimasConSigno,
  pluralEs,
  precioDesdeMarkup,
  redondearComercial,
} from "./dinero";

describe("dinero (paridad exacta con Rust)", () => {
  it("pasa todos los vectores SSOT de parsear_centavos_es", () => {
    for (const v of vectores.dinero.parsear_centavos_es) {
      expect(parsearCentavosEs(v.entrada), v.entrada).toBe(v.esperado);
    }
  });

  it("pasa todos los vectores SSOT de parsear_milesimas", () => {
    for (const v of vectores.dinero.parsear_milesimas) {
      expect(parsearMilesimas(v.entrada, v.permitir_cero), `${v.entrada}/${v.permitir_cero}`).toBe(
        v.esperado,
      );
    }
  });

  it("pasa todos los vectores SSOT de formatear_centavos_es y formatear_milesimas_es", () => {
    for (const v of vectores.dinero.formatear_centavos_es) {
      expect(formatearCentavosEs(v.centavos, v.simbolo)).toBe(v.esperado);
    }
    for (const v of vectores.dinero.formatear_milesimas_es) {
      expect(formatearMilesimasEs(v.milesimas)).toBe(v.esperado);
    }
  });

  it("pasa todos los vectores SSOT de aplicar_bps_half_up y calcular_iva_incluido", () => {
    for (const v of vectores.dinero.aplicar_bps_half_up) {
      expect(aplicarBpsHalfUp(v.monto, v.bps), `${v.monto}@${v.bps}`).toBe(v.esperado);
    }
    // Regresión Fase 9: descuento negativo (`bps < 0`) con redondeo half-up exacto.
    expect(aplicarBpsHalfUp(450_000, -500)).toBe(-22_500);
    expect(aplicarBpsHalfUp(1, -5_000)).toBe(-1);
    expect(aplicarBpsHalfUp(-1, -5_000)).toBe(1);
    expect(aplicarBpsHalfUp(333, -500)).toBe(-17);
    for (const v of vectores.dinero.calcular_iva_incluido) {
      expect(calcularIvaIncluido(v.total, v.tasa_bps), `${v.total}@${v.tasa_bps}`).toBe(v.esperado);
    }
  });

  it("pasa todos los vectores SSOT de total de línea, redondeo comercial, markup y margen", () => {
    for (const v of vectores.dinero.calcular_total_linea) {
      expect(calcularTotalLinea(v.precio_unit, v.cantidad)).toBe(v.esperado);
    }
    for (const v of vectores.dinero.redondear_comercial) {
      expect(redondearComercial(v.monto, v.paso_pesos)).toBe(v.esperado);
    }
    for (const v of vectores.dinero.precio_desde_markup) {
      expect(precioDesdeMarkup(v.costo, v.markup_bps, v.redondeo_pesos)).toBe(v.esperado);
    }
    for (const v of vectores.dinero.calcular_margen_bps) {
      expect(calcularMargenBps(v.costo, v.precio)).toBe(v.esperado);
    }
  });

  it("parsea y formatea helpers locales de entrada y fecha Argentina (UTC-3)", () => {
    expect(parsearMilesimasConSigno("-1,5")).toBe(-1500);
    expect(parsearMilesimasConSigno("+2")).toBe(2000);
    expect(parsearMilesimasConSigno("0")).toBe(0);
    expect(parsearBpsEs("10,5%")).toBe(1050);
    expect(parsearBpsEs("-5,25", true)).toBe(-525);
    expect(parsearBpsEs("-5", false)).toBeNull();
    expect(parsearEnteroNoNegativo("42", 100)).toBe(42);
    expect(parsearEnteroNoNegativo("101", 100)).toBeNull();
    expect(formatearCentavosParaInput(245050)).toBe("2450,50");
    expect(formatearCentavosParaInput(-50)).toBe("-0,50");
    expect(formatearBpsEs(1050)).toBe("10,5%");
    expect(formatearBpsEs(-534)).toBe("-5,3%");
    expect(formatearEnteroEs(1284)).toBe("1.284");
    expect(formatearTamanoBytesEs(512)).toBe("512 B");
    expect(formatearTamanoBytesEs(2048)).toBe("2,0 KB");
    expect(formatearTamanoBytesEs(1_572_864)).toBe("1,5 MB");
    expect(pluralEs(1, "ticket", "tickets")).toBe("ticket");
    expect(pluralEs(2, "ticket", "tickets")).toBe("tickets");
    // 2026-05-01T01:30:00Z = 2026-04-30 22:30 en Argentina (UTC-3).
    const madrugadaUtc = new Date("2026-05-01T01:30:00Z");
    expect(hoyArgentinaYmd(madrugadaUtc)).toBe("2026-04-30");
    expect(inicioMesArgentinaYmd(madrugadaUtc)).toBe("2026-04-01");
  });

  it("pasa todos los vectores SSOT de parsear_bps_es, formatear_bps_es, bps negativo y overflow", () => {
    for (const v of vectores.dinero.parsear_bps_es) {
      expect(parsearBpsEs(v.entrada, v.permitir_negativo), `${v.entrada}/${v.permitir_negativo}`).toBe(
        v.esperado,
      );
    }
    for (const v of vectores.dinero.formatear_bps_es) {
      expect(formatearBpsEs(v.bps, v.decimales), `${v.bps}/${v.decimales}`).toBe(v.esperado);
    }
    for (const v of vectores.dinero.rechazos_bps_negativo) {
      const esValido = Number.isInteger(v.bps) && v.bps >= 0 && v.bps <= 10_000;
      expect(esValido, `bps=${v.bps}`).toBe(v.esperado_valido);
    }
    for (const v of vectores.dinero.overflow_limites) {
      if (v.funcion === "parsear_centavos_es") {
        expect(parsearCentavosEs(v.entrada), v.entrada).toBe(v.esperado);
      } else if (v.funcion === "parsear_milesimas") {
        expect(parsearMilesimas(v.entrada, false), v.entrada).toBe(v.esperado);
      } else {
        throw new Error(`Función desconocida en overflow_limites: ${v.funcion}`);
      }
    }
  });
});
