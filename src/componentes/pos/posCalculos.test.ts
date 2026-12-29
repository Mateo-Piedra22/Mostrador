import { describe, expect, it } from "vitest";
import type { DenominacionEfectivo, LineaCarrito, MedioPago } from "../../lib/transacciones";
import {
  calcularBilletesRapidos,
  calcularCobroPos,
  crearColaSerializada,
  divRedondearHalfUpBigInt,
  formatearEtiquetaVariante,
  parsearCuotasCsv,
} from "./posCalculos";

const MEDIOS_PRUEBA: MedioPago[] = [
  {
    id: 1,
    codigo: "efectivo",
    nombre: "Efectivo",
    tipo: "efectivo",
    ajuste_bps: -500,
    impacta_caja_fisica: true,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 1,
    activo: true,
  },
  {
    id: 2,
    codigo: "credito",
    nombre: "Tarjeta Crédito",
    tipo: "tarjeta",
    ajuste_bps: 1000,
    impacta_caja_fisica: false,
    requiere_cliente: false,
    permite_cuotas: true,
    cuotas_csv: "1,3,6,12",
    orden: 2,
    activo: true,
  },
  {
    id: 3,
    codigo: "cta_cte",
    nombre: "Cuenta Corriente",
    tipo: "fiado",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: true,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 3,
    activo: true,
  },
];

function lineaBase(precioCentavos: number, cantidadMilli = 1000, ivaBps = 2100): LineaCarrito {
  return {
    linea_id: "ln-1",
    producto_id: 1,
    sku: "SKU-1",
    nombre: "Producto prueba",
    variante: "",
    unidad: "u.",
    cantidad_milli: cantidadMilli,
    precio_unit_centavos: precioCentavos,
    precio_orig_centavos: precioCentavos,
    costo_unit_centavos: 10000,
    alicuota_iva_bps: ivaBps,
    nota: "",
  };
}

describe("posCalculos (paridad exacta con ventas.rs)", () => {
  it("redondea half-up en bigint para pares e impares, positivos y negativos", () => {
    expect(divRedondearHalfUpBigInt(5n, 2n)).toBe(3n);
    expect(divRedondearHalfUpBigInt(-5n, 2n)).toBe(-3n);
    expect(divRedondearHalfUpBigInt(1n, 3n)).toBe(0n);
    expect(divRedondearHalfUpBigInt(2n, 3n)).toBe(1n);
    expect(divRedondearHalfUpBigInt(10n, 0n)).toBe(0n);
  });

  it("calcula ajuste_bps por tramo en pago mixto y faltante exacto para Completar resto", () => {
    // Base neta = $10.000,00 (1.000.000 cent.). Tramo 1 efectivo (-5%) = $5.000,00.
    // Base cubierta por tramo 1 = round_half_up(500000 * 10000 / 9500) = 526316.
    // Base restante = 473684. Tramo 2 crédito (+10%) = 473684 + 47368 = 521052.
    const lineas = [lineaBase(1_000_000, 1000, 2100)];

    const parcial = calcularCobroPos({
      lineas,
      descuentoBps: 0,
      medios: MEDIOS_PRUEBA,
      tramos: [
        { id: "p-1", codigo: "efectivo", montoTexto: "5000", cuotas: 1, referencia: "" },
        { id: "p-2", codigo: "credito", montoTexto: "", cuotas: 3, referencia: "" },
      ],
    });

    expect(parcial.pagoMixtoDescuadrado).toBe(true);
    expect(parcial.ajustesPorTramo[0]?.baseNetaCentavos).toBe(526_316);
    expect(parcial.ajustesPorTramo[0]?.ajusteCentavos).toBe(-26_316);
    expect(parcial.faltanteParaUltimoTramo).toBe(521_052);
    expect(parcial.hayEfectivo).toBe(true);
    expect(parcial.montoEfectivo).toBe(500_000);

    const cubierto = calcularCobroPos({
      lineas,
      descuentoBps: 0,
      medios: MEDIOS_PRUEBA,
      tramos: [
        { id: "p-1", codigo: "efectivo", montoTexto: "5000", cuotas: 1, referencia: "" },
        { id: "p-2", codigo: "credito", montoTexto: "5210,52", cuotas: 3, referencia: "" },
      ],
    });

    expect(cubierto.pagoMixtoDescuadrado).toBe(false);
    expect(cubierto.ajustePagoCentavos).toBe(21_052);
    expect(cubierto.totalNeto).toBe(1_021_052);
    expect(cubierto.sumaPagos).toBe(1_021_052);
    // IVA 21% incluido sobre $10.210,52 = round_half_up(1021052 * 2100 / 12100) = 177207.
    expect(cubierto.ivaTotalEstimado).toBe(177_207);
    // Vuelto solo sobre la porción en efectivo ($5.000,00), NO sobre $10.210,52.
    expect(cubierto.montoEfectivo).toBe(500_000);
  });

  it("calcula IVA después del descuento global y ajuste por medio de pago en pago simple", () => {
    // Subtotal $12.100,00, desc 10% (-$1.210,00) = $10.890,00, efectivo -5% (-$544,50) = $10.345,50.
    // IVA 21% incl. sobre $10.345,50 = round_half_up(1034550 * 2100 / 12100) = 179550.
    const res = calcularCobroPos({
      lineas: [lineaBase(1_210_000, 1000, 2100)],
      descuentoBps: 1000,
      medios: MEDIOS_PRUEBA,
      tramos: [{ id: "p-1", codigo: "efectivo", montoTexto: "", cuotas: 1, referencia: "" }],
    });
    expect(res.descuentoCentavos).toBe(121_000);
    expect(res.baseNeta).toBe(1_089_000);
    expect(res.ajustePagoCentavos).toBe(-54_450);
    expect(res.totalNeto).toBe(1_034_550);
    expect(res.ivaTotalEstimado).toBe(179_550);
  });

  it("detecta ausencia de efectivo y requisito de cliente en cuenta corriente", () => {
    const soloCredito = calcularCobroPos({
      lineas: [lineaBase(100_000)],
      descuentoBps: 0,
      medios: MEDIOS_PRUEBA,
      tramos: [{ id: "p-1", codigo: "credito", montoTexto: "", cuotas: 3, referencia: "" }],
    });
    expect(soloCredito.hayEfectivo).toBe(false);
    expect(soloCredito.montoEfectivo).toBe(0);
    expect(soloCredito.requiereClientePorMedio).toBe(false);

    const mixtoFiado = calcularCobroPos({
      lineas: [lineaBase(100_000)],
      descuentoBps: 0,
      medios: MEDIOS_PRUEBA,
      tramos: [
        { id: "p-1", codigo: "credito", montoTexto: "500", cuotas: 1, referencia: "" },
        { id: "p-2", codigo: "cta_cte", montoTexto: "500", cuotas: 1, referencia: "" },
      ],
    });
    expect(mixtoFiado.requiereClientePorMedio).toBe(true);
  });

  it("sugiere billetes dinámicos desde denominaciones_efectivo", () => {
    const denoms: DenominacionEfectivo[] = [
      { id: 1, valor_centavos: 100_000, etiqueta: "$1.000", orden: 1, activa: true },
      { id: 2, valor_centavos: 500_000, etiqueta: "$5.000", orden: 2, activa: true },
      { id: 3, valor_centavos: 2_000_000, etiqueta: "$20.000", orden: 3, activa: true },
      { id: 4, valor_centavos: 50_000, etiqueta: "$500", orden: 4, activa: false },
    ];
    expect(calcularBilletesRapidos(320_000, denoms)).toEqual([
      320_000,
      400_000,
      500_000,
      2_000_000,
    ]);
    expect(calcularBilletesRapidos(0, denoms)).toEqual([]);
  });

  it("parsea cuotas_csv y formatea etiquetas de variantes", () => {
    expect(parsearCuotasCsv("12, 1, 3, 6, 3, invalid, 0")).toEqual([1, 3, 6, 12]);
    expect(parsearCuotasCsv("")).toEqual([1]);
    expect(formatearEtiquetaVariante('{"talle":"M","color":"Azul"}', "SKU-M-AZ")).toBe(
      "M / Azul",
    );
    expect(formatearEtiquetaVariante("no-json", "SKU-V1")).toBe("SKU-V1");
  });

  it("serializa tareas en orden estricto FIFO incluso si la primera tarda más", async () => {
    const cola = crearColaSerializada();
    const orden: string[] = [];
    const p1 = cola.encolar(async () => {
      await new Promise((r) => setTimeout(r, 25));
      orden.push("primera");
    });
    const p2 = cola.encolar(async () => {
      orden.push("segunda");
    });
    const p3 = cola.encolar(async () => {
      orden.push("tercera");
    });
    await Promise.all([p1, p2, p3]);
    expect(orden).toEqual(["primera", "segunda", "tercera"]);
  });
});
