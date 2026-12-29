import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelPresupuestos } from "./PanelPresupuestos";
import { presupuestoDetalleAComprobante, turnoAReporteZ } from "../lib/impresion_helpers";
import { PERFIL_PREVIEW_DEFAULT } from "../lib/perfil";
import type { PresupuestoDetalle, PresupuestoResumen, TurnoCaja } from "../lib/transacciones";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const RESUMEN_DEMO: PresupuestoResumen = {
  id: 7,
  fecha: "2026-12-20 10:15",
  valido_dias: 7,
  dias_restantes: 3,
  vencido: false,
  vendedor_nombre: "Lucía",
  cliente_nombre: "Panadería San Jorge",
  total_centavos: 1_017_000,
  estado: "abierto",
  venta_id_convertida: null,
  nota: "Entrega en sucursal centro",
};

const DETALLE_DEMO: PresupuestoDetalle = {
  resumen: RESUMEN_DEMO,
  cliente_id: 12,
  cliente_documento: "30-70123456-7",
  cliente_condicion_iva: "responsable_inscripto",
  cliente_direccion: "Av. Rivadavia 450",
  subtotal_centavos: 1_130_000,
  descuento_bps: 1000,
  descuento_centavos: 113_000,
  items: [
    {
      producto_id: 1,
      sku: "YER-1K",
      nombre: "Yerba Playadito 1kg",
      variante: "",
      unidad: "u.",
      cantidad_milli: 2000,
      precio_unit_centavos: 450_000,
      costo_unit_centavos: null,
      alicuota_iva_bps: 2100,
      total_linea_centavos: 900_000,
    },
    {
      producto_id: 2,
      sku: "PAN-500",
      nombre: "Pan lactal integral",
      variante: "",
      unidad: "u.",
      cantidad_milli: 1000,
      precio_unit_centavos: 230_000,
      costo_unit_centavos: null,
      alicuota_iva_bps: 1050,
      total_linea_centavos: 230_000,
    },
  ],
};

describe("Presupuestos reales y Reporte Z honesto", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("presupuestoDetalleAComprobante incluye productos, IVA, descuento y cliente reales sin PRES-", () => {
    const comp = presupuestoDetalleAComprobante(DETALLE_DEMO, PERFIL_PREVIEW_DEFAULT);
    expect(comp.items).toHaveLength(2);
    expect(comp.items.some((i) => i.sku.startsWith("PRES-"))).toBe(false);
    expect(comp.items[0]?.sku).toBe("YER-1K");
    expect(comp.items[1]?.alicuota_iva_bps).toBe(1050);
    expect(comp.descuento_bps).toBe(1000);
    expect(comp.descuento_centavos).toBe(113_000);
    expect(comp.receptor?.condicion_iva).toBe("IVA Responsable Inscripto");
    expect(comp.receptor?.documento).toBe("30-70123456-7");
    expect(comp.valido_hasta).toBe("27/12/2026");
  });

  it("PanelPresupuestos carga obtener_presupuesto al imprimir y muestra los productos reales", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_presupuestos: () => [RESUMEN_DEMO],
        obtener_presupuesto: () => DETALLE_DEMO,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPresupuestos onCargadoEnPos={() => {}} />);
    const btnImprimir = await screen.findByRole("button", { name: /Imprimir presupuesto #7/i });
    fireEvent.click(btnImprimir);

    await waitFor(() => expect(ctrl.llamadasDe("obtener_presupuesto")).toHaveLength(1));
    const dialog = await screen.findByRole("dialog", { name: /Presupuesto X #7/i });
    expect(within(dialog).getByText("Yerba Playadito 1kg")).toBeInTheDocument();
    expect(within(dialog).getByText("Pan lactal integral")).toBeInTheDocument();
    expect(within(dialog).getByText(/Responsable Inscripto/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/PRES-7/)).not.toBeInTheDocument();
  });

  it("PanelPresupuestos abre Drawer al pulsar Ver con los ítems reales", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_presupuestos: () => [RESUMEN_DEMO],
        obtener_presupuesto: () => DETALLE_DEMO,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPresupuestos onCargadoEnPos={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Ver presupuesto #7/i }));
    await waitFor(() => expect(ctrl.llamadasDe("obtener_presupuesto")).toHaveLength(1));
    const drawer = await screen.findByRole("dialog", { name: /Presupuesto #7/i });
    expect(within(drawer).getByText("Yerba Playadito 1kg")).toBeInTheDocument();
    expect(within(drawer).getByText("Pan lactal integral")).toBeInTheDocument();
  });

  it("turnoAReporteZ no inventa cantidad 1, devoluciones 0 ni Caja #id", () => {
    const turnoConDatos: TurnoCaja = {
      id: 9,
      caja_id: 2,
      usuario_nombre: "María Gómez",
      abierto_en: "2026-12-28 08:00",
      cerrado_en: "2026-12-28 16:00",
      fondo_inicial_centavos: 100_000,
      esperado_centavos: 500_000,
      contado_centavos: 500_000,
      diferencia_centavos: 0,
      arqueo_denominaciones_json: "[]",
      nota_apertura: "",
      nota_cierre: "",
      abierto: false,
      totales: {
        cantidad_ventas: 42,
        cantidad_anuladas: 1,
        por_medio: [
          {
            medio_codigo: "efectivo",
            medio_nombre: "Efectivo",
            impacta_caja_fisica: true,
            monto_centavos: 420_000,
            cantidad_pagos: 35,
          },
        ],
        ventas_efectivo_centavos: 420_000,
        ingresos_centavos: 0,
        cobros_fiado_centavos: 0,
        egresos_centavos: 20_000,
        devoluciones_efectivo_centavos: 15_000,
        esperado_visible_centavos: 500_000,
      },
      movimientos: [],
    };
    const comp = turnoAReporteZ(turnoConDatos, PERFIL_PREVIEW_DEFAULT);
    expect(comp.reporte_z?.cajero).toBe("María Gómez");
    expect(comp.reporte_z?.devoluciones_efectivo_centavos).toBe(15_000);
    expect(comp.reporte_z?.por_medio[0]?.cantidad).toBe(35);

    const turnoLegacy: TurnoCaja = {
      ...turnoConDatos,
      usuario_nombre: "",
      totales: {
        ...turnoConDatos.totales,
        devoluciones_efectivo_centavos: null,
        por_medio: [
          {
            medio_codigo: "efectivo",
            medio_nombre: "Efectivo",
            impacta_caja_fisica: true,
            monto_centavos: 420_000,
            cantidad_pagos: null,
          },
        ],
      },
    };
    const compLegacy = turnoAReporteZ(turnoLegacy, PERFIL_PREVIEW_DEFAULT);
    expect(compLegacy.reporte_z?.cajero).toBe("Sin asignar");
    expect(compLegacy.reporte_z?.devoluciones_efectivo_centavos).toBeNull();
    expect(compLegacy.reporte_z?.por_medio[0]?.cantidad).toBeNull();
  });

  it("no refresca precios de presupuestos vigentes y permite aparcar el carrito activo", async () => {
    const onCargadoEnPos = vi.fn();
    const ctrl = instalarMockTauri(
      {
        listar_presupuestos: () => [RESUMEN_DEMO],
        obtener_carrito_y_esperas: () => ({
          activo: {
            lineas: [
              {
                linea_id: "l1",
                producto_id: 99,
                sku: "OTR-1",
                nombre: "Gaseosa",
                variante: "",
                unidad: "u.",
                cantidad_milli: 1000,
                precio_unit_centavos: 100_000,
                precio_orig_centavos: 100_000,
                costo_unit_centavos: null,
                alicuota_iva_bps: 2100,
                nota: "",
              },
            ],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [],
        }),
        aparcar_carrito: () => ({
          activo: {
            lineas: [],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [],
        }),
        preparar_conversion_presupuesto: () => ({
          lineas: [],
          descuento_bps: 0,
          cliente_id: 12,
          nota: "",
          presupuesto_origen_id: 7,
        }),
        guardar_carrito_activo: () => null,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPresupuestos onCargadoEnPos={onCargadoEnPos} />);
    fireEvent.click(await screen.findByRole("button", { name: /Cargar en POS/i }));

    const dlg = await screen.findByRole("dialog", { name: /Hay una venta en curso/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Aparcar actual y cargar/i }));

    await waitFor(() => expect(onCargadoEnPos).toHaveBeenCalledTimes(1));
    expect(ctrl.llamadasDe("aparcar_carrito")).toHaveLength(1);
    expect(ctrl.llamadasDe("preparar_conversion_presupuesto")[0]?.args).toMatchObject({
      presupuestoId: 7,
      refrescarPrecios: false,
      forzarVencido: false,
    });
  });
});
