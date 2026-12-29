import { describe, expect, it } from "vitest";
import { comprobanteDtoADatos, formatearCondicionIva } from "./impresion_helpers";
import type { ComprobanteVentaDto } from "./reportes_impresion";

describe("impresion_helpers (condicion_iva legible es-AR)", () => {
  it("formatea códigos del backend a etiquetas humanas es-AR", () => {
    expect(formatearCondicionIva("monotributo")).toBe("Responsable Monotributo");
    expect(formatearCondicionIva("responsable_inscripto")).toBe("IVA Responsable Inscripto");
    expect(formatearCondicionIva("exento")).toBe("IVA Sujeto Exento");
    expect(formatearCondicionIva("consumidor_final")).toBe("Consumidor Final");
    expect(formatearCondicionIva("   ")).toBeUndefined();
  });

  it("formatea condicion_iva en emisor, receptor y bloque fiscal de comprobanteDtoADatos", () => {
    const dto: ComprobanteVentaDto = {
      venta_id: 42,
      tipo: "A",
      numero_formateado: "0001-00000042",
      fecha: "2026-12-28 10:30",
      es_fiscal: true,
      leyenda_fiscal: "Comprobante autorizado",
      leyenda_iva_rg5614: "",
      emisor: {
        nombre_comercio: "Almacén Central",
        razon_social: "Almacén Central S.R.L.",
        cuit: "30-71122334-3",
        condicion_iva: "responsable_inscripto",
        ingresos_brutos: "",
        inicio_actividades: "2020-01-01",
        direccion: "Av. Rivadavia 100",
        telefono: "",
        email: "",
        moneda_simbolo: "$",
        pie_ticket: "",
        politica_cambio: "",
      },
      cliente: {
        nombre: "Taller Norte",
        documento: "20-12345678-9",
        condicion_iva: "monotributo",
        direccion: "Belgrano 200",
      },
      vendedor_nombre: "Lucía",
      items: [],
      subtotal_centavos: 10000,
      descuento_bps: 0,
      descuento_centavos: 0,
      ajuste_pago_etiqueta: "",
      ajuste_pago_centavos: 0,
      redondeo_centavos: 0,
      desglose_iva: [],
      iva_total_centavos: 0,
      total_centavos: 10000,
      pagos: [],
      abonado_centavos: 10000,
      vuelto_centavos: 0,
      nota: "",
      anulada: false,
      cae: "74123456789012",
      cae_vencimiento: "2027-01-07",
      qr_url: "https://www.arca.gob.ar/fe/qr/?p=abc",
    };

    const datos = comprobanteDtoADatos(dto);
    expect(datos.emisor.condicion_iva).toBe("IVA Responsable Inscripto");
    expect(datos.receptor?.condicion_iva).toBe("Responsable Monotributo");
    expect(datos.fiscal?.condicion_iva_receptor_etiqueta).toBe("Responsable Monotributo");
  });
});
