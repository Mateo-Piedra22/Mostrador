import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelVentas } from "./PanelVentas";
import { ProveedorPerfil, MODULOS_DEFAULT } from "../lib/ContextoPerfil";
import { ProveedorSesion } from "../lib/ContextoSesion";
import {
  limpiarDeepLinksPendientes,
  solicitarFiltroVista,
  solicitarSeleccionEntidad,
} from "../lib/navegacion";
import type {
  DevolucionResumen,
  MedioPago,
  VentaDetalle,
  VentaResumen,
} from "../lib/transacciones";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
  SESION_CAJERO_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const MEDIOS_BASE: MedioPago[] = [
  {
    id: 1,
    codigo: "efectivo",
    nombre: "Efectivo",
    tipo: "efectivo",
    ajuste_bps: 0,
    impacta_caja_fisica: true,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 1,
    activo: true,
  },
  {
    id: 2,
    codigo: "transferencia",
    nombre: "Transferencia",
    tipo: "transferencia",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 2,
    activo: true,
  },
];

const VENTA_RESUMEN_BASE: VentaResumen = {
  id: 42,
  fecha: "2026-12-28 10:00",
  turno_id: 7,
  vendedor_nombre: "Admin Test",
  cliente_nombre: "Consumidor final",
  medios_resumen: "Efectivo",
  total_centavos: 120_000,
  ganancia_centavos: 40_000,
  devuelto_centavos: 0,
  anulada: false,
};

function crearDetalle(conCosto: boolean, anulada = false): VentaDetalle {
  return {
    id: 42,
    fecha: "2026-12-28 10:00",
    turno_id: 7,
    vendedor_nombre: "Admin Test",
    cliente_id: null,
    cliente_nombre: "Consumidor final",
    subtotal_centavos: 120_000,
    descuento_bps: 0,
    descuento_centavos: 0,
    ajuste_pago_etiqueta: "",
    ajuste_pago_centavos: 0,
    redondeo_centavos: 0,
    iva_centavos: 20_826,
    total_centavos: 120_000,
    costo_total_centavos: conCosto ? 80_000 : null,
    abonado_centavos: 150_000,
    vuelto_centavos: 30_000,
    ya_devuelto_centavos: 0,
    nota: "",
    anulada,
    anulada_en: anulada ? "2026-12-28 10:20" : null,
    items: [
      {
        id: 101,
        producto_id: 10,
        sku: "CAF-500",
        nombre: "Café Molido 500g",
        variante: "",
        unidad: "u.",
        cantidad_milli: 3_000,
        devuelto_milli: 1_000,
        precio_unit_centavos: 40_000,
        costo_unit_centavos: conCosto ? 25_000 : null,
        alicuota_iva_bps: 2100,
        total_linea_centavos: 120_000,
        nota: "",
      },
    ],
    pagos: [
      {
        id: 1,
        medio_pago_codigo: "efectivo",
        medio_pago_nombre: "Efectivo",
        monto_centavos: 120_000,
        cuotas: 1,
        referencia: "",
      },
    ],
  };
}

const DEVOLUCION_INICIAL: DevolucionResumen = {
  id: 5,
  fecha: "2026-12-28 10:05",
  venta_id: 42,
  turno_id: 7,
  medio_pago_codigo: "efectivo",
  medio_pago_nombre: "Efectivo",
  reembolso_centavos: 40_000,
  costo_centavos: 25_000,
  iva_centavos: 6_942,
  repone_stock: true,
  total_milli: 1_000,
  motivo: "Paquete abierto",
};

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarDeepLinksPendientes();
  limpiarMockTauri();
});

describe("PanelVentas (pruebas reales con mock IPC y RBAC)", () => {
  it("muestra ventas, devoluciones y columna Costo unit. para Administrador", async () => {
    instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [DEVOLUCION_INICIAL],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(true),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelVentas />
      </ProveedorSesion>,
    );

    expect(await screen.findByText("Paquete abierto")).toBeInTheDocument();
    const tablaVentas = screen.getAllByRole("table")[0];
    expect(tablaVentas).toBeDefined();
    if (tablaVentas) {
      expect(within(tablaVentas).getByText("#42")).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: /^Ver$/i }));
    const seccionDetalle = await screen.findByRole("region", {
      name: /Detalle de venta #42/i,
    });
    expect(within(seccionDetalle).getByText("Costo unit.")).toBeInTheDocument();
    expect(within(seccionDetalle).getByText("$250,00")).toBeInTheDocument();
    expect(
      within(seccionDetalle).getByRole("button", { name: /Anular venta/i }),
    ).toBeInTheDocument();
  });

  it("oculta Costo unit. y Anular venta para un Cajero sin esos permisos", async () => {
    instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(false),
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_CAJERO_MOCK}>
        <PanelVentas />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Ver$/i }));
    const seccionDetalle = await screen.findByRole("region", {
      name: /Detalle de venta #42/i,
    });
    expect(within(seccionDetalle).queryByText("Costo unit.")).not.toBeInTheDocument();
    expect(
      within(seccionDetalle).queryByRole("button", { name: /Anular venta/i }),
    ).not.toBeInTheDocument();
    expect(
      within(seccionDetalle).getByRole("button", { name: /Registrar devolución/i }),
    ).toBeInTheDocument();
  });

  it("pide confirmación y motivo al anular; cancelar no invoca anular_venta", async () => {
    let anulada = false;
    const mock = instalarMockTauri(
      {
        listar_ventas: () => [{ ...VENTA_RESUMEN_BASE, anulada }],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(true, anulada),
        anular_venta: () => {
          anulada = true;
          return crearDetalle(true, true);
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelVentas />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Ver$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Anular venta/i }));

    // Cancelar en el diálogo nunca debe disparar `anular_venta`
    const dialogo = screen.getByRole("dialog", { name: /Anular venta #42/i });
    fireEvent.click(within(dialogo).getByRole("button", { name: /Cancelar/i }));
    expect(mock.llamadasDe("anular_venta")).toHaveLength(0);

    // Reabrir e intentar confirmar sin motivo obligatorio
    fireEvent.click(screen.getByRole("button", { name: /Anular venta/i }));
    const dialogo2 = screen.getByRole("dialog", { name: /Anular venta #42/i });
    fireEvent.click(within(dialogo2).getByRole("button", { name: /Anular venta/i }));
    expect(await within(dialogo2).findByRole("alert")).toHaveTextContent(/motivo/i);
    expect(mock.llamadasDe("anular_venta")).toHaveLength(0);

    // Confirmar con motivo ejecuta el comando IPC real
    fireEvent.change(within(dialogo2).getByLabelText(/Motivo/i), {
      target: { value: "Error en cobro" },
    });
    fireEvent.click(within(dialogo2).getByRole("button", { name: /Anular venta/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(/Venta #42 anulada/i);
    expect(mock.llamadasDe("anular_venta")).toEqual([
      {
        comando: "anular_venta",
        args: {
          token: "token-mock-prueba",
          ventaId: 42,
          motivo: "Error en cobro",
        },
      },
    ]);
  });

  it("muestra el error exacto { codigo, mensaje } si Rust rechaza anular una venta", async () => {
    instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [DEVOLUCION_INICIAL],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(true),
        anular_venta: () => {
          throw errorMostrador(
            "VALIDACION",
            "No podés anular una venta que ya tiene devoluciones registradas.",
          );
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelVentas />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Ver$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Anular venta/i }));
    const dialogo = screen.getByRole("dialog", { name: /Anular venta #42/i });
    fireEvent.change(within(dialogo).getByLabelText(/Motivo/i), {
      target: { value: "Intento inválido" },
    });
    fireEvent.click(within(dialogo).getByRole("button", { name: /Anular venta/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /ya tiene devoluciones registradas/i,
    );
  });

  it("exige seleccionar ítems y registra devolución parcial con la cantidad restante", async () => {
    const mock = instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => ({ ...crearDetalle(true), ya_devuelto_centavos: 40_000 }),
        registrar_devolucion: () => ({
          ...DEVOLUCION_INICIAL,
          id: 9,
          reembolso_centavos: 80_000,
          total_milli: 2_000,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelVentas />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Ver$/i }));
    // Sin selección no debe invocar IPC
    fireEvent.click(await screen.findByRole("button", { name: /Registrar devolución/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/al menos un producto/i);
    expect(mock.llamadasDe("registrar_devolucion")).toHaveLength(0);

    // Seleccionar ítem (3 vendidos - 1 devuelto = 2.000 milésimas restantes)
    fireEvent.click(screen.getByLabelText(/Seleccionar Café Molido 500g para devolución/i));
    fireEvent.change(screen.getByLabelText(/Medio de reembolso/i), {
      target: { value: "transferencia" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo de devolución/i), {
      target: { value: "Producto vencido" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Registrar devolución/i }));
    // Antes de confirmar no debe invocar IPC
    expect(mock.llamadasDe("registrar_devolucion")).toHaveLength(0);
    const dlgDev = await screen.findByRole("dialog", { name: /Confirmar devolución de venta #42/i });
    expect(dlgDev).toHaveTextContent("$800,00");
    fireEvent.click(within(dlgDev).getByRole("button", { name: /Confirmar devolución/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/Devolución #9 registrada por \$800,00/i);
    });
    expect(mock.llamadasDe("registrar_devolucion")).toEqual([
      {
        comando: "registrar_devolucion",
        args: {
          token: "token-mock-prueba",
          entrada: {
            venta_id: 42,
            items: [{ venta_item_id: 101, cantidad_milli: 2_000 }],
            medio_pago_codigo: "transferencia",
            repone_stock: true,
            motivo: "Producto vencido",
          },
        },
      },
    ]);
  });

  it("permite devolución parcial editable, preselecciona medio original y oculta Reintentar en anuladas", async () => {
    const detalleTransf: VentaDetalle = {
      ...crearDetalle(true, false),
      pagos: [
        {
          id: 9,
          medio_pago_codigo: "transferencia",
          medio_pago_nombre: "Transferencia",
          monto_centavos: 120_000,
          cuotas: 1,
          referencia: "",
        },
      ],
    };
    const mock = instalarMockTauri(
      {
        listar_ventas: () => [
          VENTA_RESUMEN_BASE,
          { ...VENTA_RESUMEN_BASE, id: 99, anulada: true },
        ],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: (args) =>
          args?.["ventaId"] === 99 ? { ...crearDetalle(true, true), id: 99 } : detalleTransf,
        listar_cola_arca: () => [
          {
            id: 55,
            venta_id: 99,
            devolucion_id: null,
            tipo_comprobante: 6,
            punto_venta: 1,
            numero_comprobante: 20,
            estado: "error",
            cae: "",
            cae_vencimiento: "",
            qr_payload: "",
            error_ultimo: "Error",
            intentos: 1,
            creado_en: "2026-12-28 10:01",
          },
        ],
        registrar_devolucion: () => ({
          ...DEVOLUCION_INICIAL,
          id: 12,
          reembolso_centavos: 60_000,
          total_milli: 1_500,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: true }}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelVentas />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    const botonesVer = await screen.findAllByRole("button", { name: /^Ver$/i });
    const btnVer42 = botonesVer[0];
    if (btnVer42) fireEvent.click(btnVer42);
    const seccion42 = await screen.findByRole("region", { name: /Detalle de venta #42/i });
    expect(within(seccion42).getByLabelText(/Medio de reembolso/i)).toHaveValue("transferencia");

    fireEvent.click(within(seccion42).getByLabelText(/Seleccionar Café Molido 500g para devolución/i));
    fireEvent.change(within(seccion42).getByLabelText(/Cantidad a devolver de Café Molido 500g/i), {
      target: { value: "1,5" },
    });
    expect(within(seccion42).getByText("$600,00")).toBeInTheDocument();
    fireEvent.click(within(seccion42).getByRole("button", { name: /Registrar devolución/i }));
    const dlg = await screen.findByRole("dialog", { name: /Confirmar devolución de venta #42/i });
    expect(dlg).toHaveTextContent("$600,00");
    fireEvent.click(within(dlg).getByRole("button", { name: /Confirmar devolución/i }));

    await waitFor(() => expect(mock.llamadasDe("registrar_devolucion")).toHaveLength(1));
    expect(mock.llamadasDe("registrar_devolucion")[0]?.args).toMatchObject({
      entrada: {
        items: [{ venta_item_id: 101, cantidad_milli: 1_500 }],
        medio_pago_codigo: "transferencia",
      },
    });

    // Cerrar y abrir la venta anulada #99: no debe ofrecer Reintentar fiscal.
    fireEvent.click(within(seccion42).getByRole("button", { name: /^Cerrar$/i }));
    const botonesVer2 = await screen.findAllByRole("button", { name: /^Ver$/i });
    const btnVer99 = botonesVer2[1];
    if (btnVer99) fireEvent.click(btnVer99);
    const seccion99 = await screen.findByRole("region", { name: /Detalle de venta #99/i });
    expect(within(seccion99).getByText(/Fiscal: error/i)).toBeInTheDocument();
    expect(within(seccion99).queryByRole("button", { name: /Reintentar/i })).not.toBeInTheDocument();
  });

  it("muestra estado fiscal en venta, permite reintentar y abre/cierra modal de QR", async () => {
    const mock = instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(true),
        listar_cola_arca: () => [
          {
            id: 15,
            venta_id: 42,
            devolucion_id: null,
            tipo_comprobante: 6,
            punto_venta: 1,
            numero_comprobante: 12,
            estado: "error",
            cae: "",
            cae_vencimiento: "",
            qr_payload: "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9",
            error_ultimo: "Timeout WSFE",
            intentos: 1,
            creado_en: "2026-12-28 10:01",
            qr_geometria: {
              size: 21,
              rects: [{ x: 0, y: 0, w: 7, h: 1 }],
            },
          },
        ],
        reintentar_item_arca: () => ({
          id: 15,
          venta_id: 42,
          devolucion_id: null,
          tipo_comprobante: 6,
          punto_venta: 1,
          numero_comprobante: 12,
          estado: "pendiente",
          cae: "",
          cae_vencimiento: "",
          qr_payload: "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9",
          error_ultimo: "",
          intentos: 2,
          creado_en: "2026-12-28 10:01",
          qr_geometria: {
            size: 21,
            rects: [{ x: 0, y: 0, w: 7, h: 1 }],
          },
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: true }}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelVentas />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Ver$/i }));
    expect(await screen.findByText(/Fiscal: error/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Ver QR$/i }));
    const dialogoQr = await screen.findByRole("dialog", { name: /Código QR fiscal/i });
    expect(within(dialogoQr).getByRole("img", { name: /Código QR fiscal de la venta/i })).toBeInTheDocument();
    fireEvent.click(within(dialogoQr).getByRole("button", { name: /^Cerrar$/i }));
    expect(screen.queryByRole("dialog", { name: /Código QR fiscal/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Reintentar$/i }));
    await waitFor(() => {
      expect(mock.llamadasDe("reintentar_item_arca")).toEqual([
        { comando: "reintentar_item_arca", args: { token: "token-mock-prueba", id: 15 } },
      ]);
      expect(screen.getByRole("status")).toHaveTextContent(/Comprobante fiscal reenviado/i);
    });
  });

  it("consume deep-links de selección/filtro al montar y en eventos, y cierra el QR con Escape", async () => {
    instalarMockTauri(
      {
        listar_ventas: () => [VENTA_RESUMEN_BASE],
        listar_devoluciones: () => [],
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_venta_detalle: () => crearDetalle(true),
        listar_cola_arca: () => [
          {
            id: 21,
            venta_id: 42,
            devolucion_id: null,
            tipo_comprobante: 6,
            punto_venta: 1,
            numero_comprobante: 15,
            estado: "emitido",
            cae: "74123456789012",
            cae_vencimiento: "2027-01-10",
            qr_payload: "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9",
            error_ultimo: "",
            intentos: 1,
            creado_en: "2026-12-28 10:01",
            qr_geometria: {
              size: 21,
              rects: [{ x: 0, y: 0, w: 7, h: 1 }],
            },
          },
        ],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    solicitarFiltroVista("ventas", "Admin Test");
    solicitarSeleccionEntidad({ tipo: "venta", id: 42, texto: "Ticket #42" });

    render(
      <ProveedorPerfil modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: true }}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelVentas />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    expect(await screen.findByRole("region", { name: /Detalle de venta #42/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Buscar ventas/i)).toHaveValue("Admin Test");

    // También atiende eventos disparados con la vista ya montada.
    act(() => {
      solicitarFiltroVista("ventas", "Consumidor final");
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/Buscar ventas/i)).toHaveValue("Consumidor final");
    });

    // El modal nativo de QR gestionado por useModalAccesible se cierra con Escape.
    fireEvent.click(await screen.findByRole("button", { name: /^Ver QR$/i }));
    const dialogoQr = await screen.findByRole("dialog", { name: /Código QR fiscal/i });
    fireEvent.keyDown(dialogoQr, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Código QR fiscal/i })).not.toBeInTheDocument();
    });
  });
});
