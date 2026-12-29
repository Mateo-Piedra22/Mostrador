import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ComprobanteImprimible,
  imprimirConModo,
  type AnchoComprobante,
  type DatosComprobante,
  type ItemComprobante,
} from "./ComprobanteImprimible";
import { ModalComprobante } from "./ModalComprobante";

const EMISOR_BASE: DatosComprobante["emisor"] = {
  nombre_comercial: "Almacén Los Andes",
  razon_social: "Los Andes S.R.L.",
  cuit: "30-71122334-9",
  condicion_iva: "Responsable Inscripto",
  ingresos_brutos: "901-123456-7",
  inicio_actividades: "01/03/2020",
  direccion: "Av. San Martín 1234, Mendoza",
  telefono: "261-555-0199",
  email: "hola@losandes.com.ar",
  moneda_simbolo: "$",
  pie_ticket: "Gracias por elegirnos.",
  politica_cambio: "Cambios dentro de los 30 días con ticket.",
};

function crearItem(i: number, precioUnit = 10_000, alicuota = 2100): ItemComprobante {
  return {
    sku: `SKU-${String(i).padStart(4, "0")}`,
    nombre: `Artículo de prueba ${i}`,
    unidad: "u.",
    cantidad_milli: 1_000,
    precio_unit_centavos: precioUnit,
    alicuota_iva_bps: alicuota,
    total_linea_centavos: precioUnit,
  };
}

function crearComprobanteBase(overrides: Partial<DatosComprobante> = {}): DatosComprobante {
  return {
    id: 125,
    modo: "venta",
    fecha: "28/12/2026 10:30",
    vendedor: "Lucía",
    emisor: EMISOR_BASE,
    receptor: {
      nombre: "Consumidor Final",
      condicion_iva: "Consumidor Final",
    },
    items: [crearItem(1, 121_000, 2100)],
    subtotal_centavos: 121_000,
    descuento_bps: 0,
    descuento_centavos: 0,
    ajuste_pago_centavos: 0,
    total_centavos: 121_000,
    iva_contenido_centavos: 21_000,
    desglose_iva: [],
    pagos: [{ medio_nombre: "Efectivo", monto_centavos: 121_000 }],
    vuelto_centavos: 0,
    ...overrides,
  };
}

describe("ComprobanteImprimible (RG 1415, RG 5614, Ticket de cambio y A4 multipágina)", () => {
  it.each<AnchoComprobante>(["58mm", "80mm", "a4"])(
    "Comprobante interno X en %s cumple RG 1415 y omite datos fiscales",
    (ancho) => {
      const { container } = render(
        <ComprobanteImprimible
          ancho={ancho}
          datos={crearComprobanteBase({
            // Incluso si viniera un objeto fiscal sin CAE real, no debe imprimirse como factura.
            fiscal: undefined,
          })}
        />,
      );

      const texto = container.textContent ?? "";
      expect(texto).toContain("DOCUMENTO NO VÁLIDO COMO FACTURA");
      expect(texto).toContain("X");
      expect(texto).not.toContain("CAE");
      expect(texto).not.toContain("COD. 001");
      expect(texto).not.toContain("COD. 006");
      expect(texto).not.toContain("COD. 011");
      expect(screen.queryByRole("img", { name: /Código QR fiscal/i })).not.toBeInTheDocument();
      // Verificar que tampoco aparezcan códigos 001/006/011 aislados
      expect(texto).not.toMatch(/\b(001|006|011)\b/);
    },
  );

  it.each<AnchoComprobante>(["58mm", "80mm", "a4"])(
    "Factura B fiscal en %s incluye bloque RG 5614 (Ley 27.743), CAE, Vto. CAE y QR SVG oficial",
    (ancho) => {
      const { container } = render(
        <ComprobanteImprimible
          ancho={ancho}
          datos={crearComprobanteBase({
            iva_contenido_centavos: 21_000,
            fiscal: {
              letra: "B",
              codigo_arca: "006",
              punto_venta: 4,
              numero: 321,
              cae: "75123456789012",
              vto_cae: "07/01/2027",
              qr_url: "https://www.arca.gob.ar/fe/qr/?p=TEST",
              qr_geometria: {
                size: 21,
                rects: [
                  { x: 0, y: 0, w: 7, h: 7 },
                  { x: 14, y: 0, w: 7, h: 7 },
                  { x: 0, y: 14, w: 7, h: 7 },
                ],
              },
              condicion_iva_receptor_id: 5,
              condicion_iva_receptor_etiqueta: "Consumidor Final",
              otros_impuestos_indirectos_centavos: 1_500,
            },
          })}
        />,
      );

      const texto = container.textContent ?? "";
      expect(texto).not.toContain("DOCUMENTO NO VÁLIDO COMO FACTURA");
      expect(texto).toContain("Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)");
      expect(texto).toContain("IVA Contenido");
      expect(texto).toContain("Otros Impuestos Nacionales Indirectos");
      expect(texto).toContain("$210,00");
      expect(texto).toContain("$15,00");
      expect(texto).toContain("COD. 006");
      expect(texto).toContain("00004-00000321");
      expect(texto).toContain("CAE:");
      expect(texto).toContain("75123456789012");
      expect(texto).toContain("Vto. CAE:");
      expect(texto).toContain("07/01/2027");
      expect(screen.getByRole("img", { name: /Código QR fiscal ARCA/i })).toBeInTheDocument();
    },
  );

  it("Factura fiscal sin qr_geometria muestra aviso honesto y jamás inventa QR falso", () => {
    render(
      <ComprobanteImprimible
        ancho="80mm"
        datos={crearComprobanteBase({
          fiscal: {
            letra: "B",
            codigo_arca: "006",
            punto_venta: 4,
            numero: 322,
            cae: "75123456789013",
            vto_cae: "08/01/2027",
            qr_url: "https://www.arca.gob.ar/fe/qr/?p=SIN_GEO",
            condicion_iva_receptor_id: 5,
            condicion_iva_receptor_etiqueta: "Consumidor Final",
          },
        })}
      />,
    );

    expect(screen.getByText("QR fiscal no disponible")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Código QR fiscal/i })).not.toBeInTheDocument();
  });

  it("Factura A fiscal discrimina alícuotas IVA 21% y 10,5%", () => {
    const { container } = render(
      <ComprobanteImprimible
        ancho="a4"
        datos={crearComprobanteBase({
          receptor: {
            nombre: "Distribuidora Norte S.A.",
            documento: "30-70987654-3",
            condicion_iva: "Responsable Inscripto",
          },
          items: [
            {
              ...crearItem(1, 121_000, 2100),
              neto_centavos: 100_000,
              iva_centavos: 21_000,
            },
            {
              ...crearItem(2, 110_500, 1050),
              neto_centavos: 100_000,
              iva_centavos: 10_500,
            },
          ],
          subtotal_centavos: 231_500,
          total_centavos: 231_500,
          iva_contenido_centavos: 31_500,
          desglose_iva: [
            { alicuota_bps: 2100, base_imponible_centavos: 100_000, iva_centavos: 21_000 },
            { alicuota_bps: 1050, base_imponible_centavos: 100_000, iva_centavos: 10_500 },
          ],
          fiscal: {
            letra: "A",
            codigo_arca: "001",
            punto_venta: 1,
            numero: 88,
            cae: "75999999999999",
            vto_cae: "10/01/2027",
            qr_url: "https://www.arca.gob.ar/fe/qr/?p=FACTA",
            condicion_iva_receptor_id: 1,
            condicion_iva_receptor_etiqueta: "Responsable Inscripto",
          },
        })}
      />,
    );

    const texto = container.textContent ?? "";
    expect(texto).toContain("Discriminación de IVA");
    expect(texto).toContain("21,0%");
    expect(texto).toContain("10,5%");
    expect(texto).toContain("$210,00");
    expect(texto).toContain("$105,00");
    expect(texto).toContain("COD. 001");
  });

  it("Ticket de cambio no muestra precios, subtotales, pagos ni totales", () => {
    const { container } = render(
      <ComprobanteImprimible
        ancho="80mm"
        datos={crearComprobanteBase({
          modo: "cambio",
          items: [crearItem(1, 98_765, 2100)],
          subtotal_centavos: 98_765,
          total_centavos: 98_765,
          pagos: [{ medio_nombre: "Tarjeta Débito", monto_centavos: 98_765 }],
        })}
      />,
    );

    const texto = container.textContent ?? "";
    expect(texto).toContain("TICKET DE CAMBIO");
    expect(texto).toContain("Artículo de prueba 1");
    expect(texto).toContain("Cambios dentro de los 30 días con ticket.");
    expect(texto).not.toContain("$");
    expect(texto).not.toContain("987,65");
    expect(texto).not.toContain("TOTAL");
    expect(texto).not.toContain("Tarjeta Débito");
  });

  it("A4 multipágina con 120 ítems renderiza las 120 filas y el total exacto sin truncar", () => {
    const items = Array.from({ length: 120 }, (_, i) => crearItem(i + 1, 10_000, 2100));
    render(
      <ComprobanteImprimible
        ancho="a4"
        datos={crearComprobanteBase({
          items,
          subtotal_centavos: 1_200_000,
          total_centavos: 1_200_000,
          pagos: [{ medio_nombre: "Transferencia", monto_centavos: 1_200_000 }],
        })}
      />,
    );

    const tabla = screen.getByRole("table", { name: /Detalle de artículos/i });
    const filasDatos = within(tabla).getAllByRole("row").slice(1);
    expect(filasDatos).toHaveLength(120);
    expect(within(tabla).getByText("SKU-0001")).toBeInTheDocument();
    expect(within(tabla).getByText("SKU-0120")).toBeInTheDocument();
    const totales = screen.getByRole("region", { name: /Totales y medios de pago/i });
    expect(within(totales).getAllByText("$12.000,00").length).toBeGreaterThanOrEqual(1);
    expect(within(totales).getByText("TOTAL")).toBeInTheDocument();
  });

  it("Reporte Z renderiza totales por medio con cantidad real y null sin fabricar valores", () => {
    const { container } = render(
      <ComprobanteImprimible
        ancho="80mm"
        datos={crearComprobanteBase({
          modo: "reporte_z",
          items: [],
          reporte_z: {
            turno_id: 14,
            abierto_en: "28/12/2026 08:00",
            cerrado_en: "28/12/2026 16:00",
            cajero: "Mateo",
            cantidad_ventas: 5,
            fondo_inicial_centavos: 50_000,
            ventas_efectivo_centavos: 120_000,
            ingresos_centavos: 0,
            cobros_fiado_centavos: 0,
            egresos_centavos: 10_000,
            devoluciones_efectivo_centavos: null,
            efectivo_esperado_centavos: 160_000,
            efectivo_contado_centavos: 159_500,
            diferencia_centavos: -500,
            por_medio: [
              { nombre: "Efectivo", cantidad: 4, total_centavos: 120_000 },
              { nombre: "Transferencia", cantidad: null, total_centavos: 50_000 },
            ],
          },
        })}
      />,
    );

    const texto = container.textContent ?? "";
    expect(texto).toContain("REPORTE Z");
    expect(texto).toContain("Efectivo (4)");
    expect(texto).toContain("Transferencia");
    expect(texto).not.toContain("Transferencia (");
    expect(texto).toContain("—");
  });

  it("imprimirConModo configura data-print-mode, llama window.print y lo restaura al finalizar", () => {
    const modosEnPrint: Array<string | undefined> = [];
    document.documentElement.dataset.printMode = "previo";
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      modosEnPrint.push(document.documentElement.dataset.printMode);
    });

    imprimirConModo("ticket-80");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.documentElement.dataset.printMode).toBe("previo");

    delete document.documentElement.dataset.printMode;
    imprimirConModo("comprobante-a4");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.documentElement.dataset.printMode).toBeUndefined();
    expect(document.documentElement.dataset.printModeManual).toBeUndefined();
    expect(modosEnPrint).toEqual(["ticket-80", "comprobante-a4"]);
    printSpy.mockRestore();
  });

  it("ModalComprobante se monta en document.body y sincroniza data-print-mode en beforeprint/afterprint", () => {
    delete document.documentElement.dataset.printMode;
    delete document.documentElement.dataset.printModeManual;
    delete document.documentElement.dataset.comprobanteAbierto;

    const { container, unmount } = render(
      <div className="app-shell">
        <ModalComprobante
          abierto
          datos={crearComprobanteBase()}
          anchoInicial="80mm"
          onCerrar={vi.fn()}
        />
      </div>,
    );

    const dlg = document.body.querySelector("dialog.modal-comprobante[open]");
    expect(dlg).not.toBeNull();
    expect(dlg?.parentElement).toBe(document.body);
    expect(container.querySelector("dialog.modal-comprobante")).toBeNull();
    expect(document.documentElement.dataset.comprobanteAbierto).toBe("1");

    // Ctrl+P con formato 80mm.
    window.dispatchEvent(new Event("beforeprint"));
    expect(document.documentElement.dataset.printMode).toBe("ticket-80");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.documentElement.dataset.printMode).toBeUndefined();

    // Cambiar a A4 y verificar que beforeprint usa comprobante-a4.
    fireEvent.click(screen.getByRole("button", { name: "A4" }));
    document.documentElement.dataset.printMode = "reporte-a4";
    window.dispatchEvent(new Event("beforeprint"));
    expect(document.documentElement.dataset.printMode).toBe("comprobante-a4");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.documentElement.dataset.printMode).toBe("reporte-a4");

    // Con imprimirConModo activo, beforeprint/afterprint del modal no pisa el modo manual.
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      window.dispatchEvent(new Event("beforeprint"));
      expect(document.documentElement.dataset.printMode).toBe("comprobante-a4");
    });
    imprimirConModo("comprobante-a4");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.documentElement.dataset.printMode).toBe("reporte-a4");
    printSpy.mockRestore();

    unmount();
    expect(document.documentElement.dataset.comprobanteAbierto).toBeUndefined();
    delete document.documentElement.dataset.printMode;
  });
});
