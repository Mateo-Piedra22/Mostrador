import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { PanelClientes } from "./PanelClientes";
import { PanelPos } from "./PanelPos";
import { PanelPresupuestos } from "./PanelPresupuestos";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";

import type { ProductoPos } from "../lib/transacciones";
import { instalarMockTauri, invocarMock, limpiarMockTauri, SESION_ADMIN_MOCK } from "../test-utils/mockTauri";

import { PRODUCTOS_PRUEBA } from "./PanelPos.fixtures";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

describe("Core transaccional (Fase 2) — extra", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("renderiza Caja con botón para abrir turno", async () => {
    render(<PanelCaja />);
    expect(await screen.findByRole("heading", { name: /Caja y Arqueo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Abrir turno de caja/i })).toBeInTheDocument();
  });

  it("muestra F9 en .pos-shortcuts y da feedback en F10/F6/F9 vacíos con preventDefault", async () => {
    render(<PanelPos />);
    await screen.findByLabelText(/Buscar producto/i);

    const shortcuts = document.querySelector(".pos-shortcuts");
    expect(shortcuts).toHaveTextContent("F9");

    const evF10 = new KeyboardEvent("keydown", { key: "F10", bubbles: true, cancelable: true });
    window.dispatchEvent(evF10);
    expect(evF10.defaultPrevented).toBe(true);

    const evF6 = new KeyboardEvent("keydown", { key: "F6", bubbles: true, cancelable: true });
    window.dispatchEvent(evF6);
    expect(evF6.defaultPrevented).toBe(true);

    const evF9 = new KeyboardEvent("keydown", { key: "F9", bubbles: true, cancelable: true });
    window.dispatchEvent(evF9);
    expect(evF9.defaultPrevented).toBe(true);
  });

  it("renderiza Clientes y Presupuestos", async () => {
    const onCargado = vi.fn();
    render(
      <>
        <PanelClientes />
        <PanelPresupuestos onCargadoEnPos={onCargado} />
      </>,
    );
    expect(
      await screen.findByRole("heading", { name: /Clientes y Cuenta Corriente/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: /Presupuestos/i })).toBeInTheDocument();
  });

  it("muestra caja cerrada con CTA Abrir caja y bloquea cobro digital sin turno abierto", async () => {
    window.location.hash = "#/pos";
    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => null,
        listar_productos_pos: () => PRODUCTOS_PRUEBA.slice(0, 1),
        listar_medios_pago: () => [
          {
            id: 2,
            codigo: "mercadopago_qr",
            nombre: "Mercado Pago QR",
            tipo: "billetera",
            ajuste_bps: 0,
            impacta_caja_fisica: false,
            requiere_cliente: false,
            permite_cuotas: false,
            cuotas_csv: "1",
            orden: 1,
            activo: true,
          },
        ],
        listar_clientes: () => [],
        obtener_carrito_y_esperas: () => ({
          activo: {
            lineas: [],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [],
        }),
        guardar_carrito_activo: () => undefined,
        listar_listas_precios: () => [],
        listar_categorias: () => [],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPos />);
    const botonesAbrir = await screen.findAllByRole("button", { name: /Abrir caja/i });
    expect(botonesAbrir.length).toBeGreaterThanOrEqual(1);
    // Sin efectivo no se muestra "Abona con".
    expect(screen.queryByLabelText(/Abona con/i)).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /Yerba Playadito 1kg/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Generar cobro/i }));
    expect(ctrl.llamadasDe("crear_orden_mercadopago_qr")).toHaveLength(0);

    const primerAbrir = botonesAbrir[0];
    if (primerAbrir) fireEvent.click(primerAbrir);
    expect(window.location.hash).toBe("#/caja");
  });

  it("bloquea tramo digital vacío en pago mixto, valida requiere_cliente y envía cuotas/ref/nota/serie", async () => {
    const prodConExtras: ProductoPos = {
      id: 10,
      sku: "CEL-01",
      codigo_barras: "7790000010101",
      nombre: "Teléfono A15",
      variante: "",
      unidad: "u.",
      permite_decimales: false,
      paso_milli: 1000,
      precio_centavos: 1_000_000,
      costo_centavos: 700_000,
      stock_milli: 5_000,
      stock_min_milli: 1_000,
      controla_stock: true,
      alicuota_iva_bps: 2100,
      favorito: true,
      categoria_id: 1,
      categoria_nombre: "Electrónica",
      es_combo: false,
      es_pesable: false,
      tiene_variantes: true,
      permitir_stock_negativo: false,
    };

    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => ({
          id: 9,
          caja_id: 1,
          abierto_en: "2026-12-28 08:00",
          cerrado_en: null,
          fondo_inicial_centavos: 0,
          esperado_centavos: 0,
          contado_centavos: 0,
          diferencia_centavos: 0,
          arqueo_denominaciones_json: "[]",
          nota_apertura: "",
          nota_cierre: "",
          abierto: true,
          totales: {
            cantidad_ventas: 0,
            cantidad_anuladas: 0,
            por_medio: [],
            ventas_efectivo_centavos: 0,
            ingresos_centavos: 0,
            cobros_fiado_centavos: 0,
            egresos_centavos: 0,
            esperado_visible_centavos: 0,
          },
          movimientos: [],
        }),
        listar_productos_pos: () => [prodConExtras],
        listar_medios_pago: () => [
          {
            id: 1,
            codigo: "credito",
            nombre: "Tarjeta Crédito",
            tipo: "tarjeta",
            ajuste_bps: 0,
            impacta_caja_fisica: false,
            requiere_cliente: false,
            permite_cuotas: true,
            cuotas_csv: "1,3,6",
            orden: 1,
            activo: true,
          },
          {
            id: 2,
            codigo: "mercadopago_qr",
            nombre: "Mercado Pago QR",
            tipo: "billetera",
            ajuste_bps: 0,
            impacta_caja_fisica: false,
            requiere_cliente: false,
            permite_cuotas: false,
            cuotas_csv: "1",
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
        ],
        listar_clientes: () => [
          {
            id: 5,
            nombre: "Ana Pérez",
            documento: "20301112223",
            condicion_iva: "consumidor_final",
            telefono: "",
            email: "",
            direccion: "",
            nota: "",
            saldo_centavos: 0,
            limite_centavos: 0,
            activo: true,
          },
        ],
        obtener_producto_detalle: () => ({
          producto: { ...prodConExtras, unidad_codigo: "u." },
          codigos: [],
          variantes: [
            {
              id: 31,
              atributos_json: '{"color":"Negro"}',
              sku_variante: "CEL-01-NEG",
              stock_milli: 3000,
              precio_extra_centavos: 50_000,
              activa: true,
            },
          ],
          lotes: [],
          combo_componentes: [],
        }),
        listar_series_producto: () => [
          {
            id: 88,
            producto_id: 10,
            variante_id: null,
            serie: "SN-ABC-001",
            estado: "disponible",
            venta_id: null,
            garantia_dias: 365,
            nota: "",
            creado_en: "2026-12-01",
          },
        ],
        obtener_carrito_y_esperas: () => ({
          activo: {
            lineas: [],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [],
        }),
        guardar_carrito_activo: () => undefined,
        listar_listas_precios: () => [],
        listar_categorias: () => [],
        confirmar_venta: () => ({
          id: 201,
          fecha: "2026-12-28 13:00",
          turno_id: 9,
          vendedor_nombre: "Admin",
          cliente_id: 5,
          cliente_nombre: "Ana Pérez",
          subtotal_centavos: 1_050_000,
          descuento_bps: 0,
          descuento_centavos: 0,
          ajuste_pago_etiqueta: "",
          ajuste_pago_centavos: 0,
          redondeo_centavos: 0,
          iva_centavos: 182_231,
          total_centavos: 1_050_000,
          costo_total_centavos: 700_000,
          abonado_centavos: 0,
          vuelto_centavos: 0,
          ya_devuelto_centavos: 0,
          nota: "",
          anulada: false,
          anulada_en: null,
          items: [],
          pagos: [],
        }),
        obtener_comprobante_venta: () => {
          throw new Error("Sin dto");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil
        modulosIniciales={{
          ...MODULOS_DEFAULT,
          mod_variantes: true,
          mod_series_garantia: true,
          mod_cuentas_corrientes: true,
        }}
      >
        <PanelPos />
      </ProveedorPerfil>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Teléfono A15/i }));
    const ticketRegion = screen.getByRole("region", { name: /Ticket actual/i });

    // Abrir opciones del renglón para elegir variante y serie.
    fireEvent.click(await within(ticketRegion).findByRole("button", { name: /Opciones de Teléfono A15/i }));
    const selVar = await within(ticketRegion).findByLabelText(/^Variante$/i);
    fireEvent.change(selVar, { target: { value: "31" } });
    const selSerie = await within(ticketRegion).findByLabelText(/Serie disponible/i);
    fireEvent.change(selSerie, { target: { value: "88" } });

    // Agregar pago digital en mixto sin monto: intentar generar cobro NO debe abrir ModalCobroDigital.
    fireEvent.click(screen.getByRole("button", { name: /\+ Agregar medio de pago/i }));
    fireEvent.click(screen.getByRole("button", { name: /Generar cobro digital para medio de pago 2/i }));
    expect(ctrl.llamadasDe("crear_orden_mercadopago_qr")).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: /Mercado Pago/i })).not.toBeInTheDocument();

    // Quitar tramo 2, cambiar cuotas y referencia en tramo 1.
    fireEvent.click(screen.getByRole("button", { name: /Quitar medio de pago 2/i }));
    fireEvent.change(screen.getByLabelText(/Cuotas para medio de pago 1/i), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Referencia o cupón para medio de pago 1/i }));
    fireEvent.change(screen.getByLabelText(/Referencia del pago 1/i), {
      target: { value: "CUP-789" },
    });

    // Cambiar a Cuenta Corriente sin cliente debe bloquear F12.
    fireEvent.change(screen.getByLabelText(/^Medio de pago 1$/i), { target: { value: "cta_cte" } });
    expect(await screen.findByRole("button", { name: /Seleccioná un cliente/i })).toBeDisabled();

    // Volver a Crédito (6 cuotas + cupón) y confirmar venta.
    fireEvent.change(screen.getByLabelText(/^Medio de pago 1$/i), { target: { value: "credito" } });
    fireEvent.change(screen.getByLabelText(/Cuotas para medio de pago 1/i), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i }));

    await waitFor(() => expect(ctrl.llamadasDe("confirmar_venta")).toHaveLength(1));
    const ent = (ctrl.llamadasDe("confirmar_venta")[0]?.args as {
      entrada: {
        items: Array<{ variante_id: number | null; nota: string; serie_id: number | null; series: string[] }>;
        pagos: Array<{ cuotas: number; referencia: string }>;
      };
    }).entrada;
    expect(ent.items[0]?.variante_id).toBe(31);
    expect(ent.items[0]?.nota).toBe("");
    expect(ent.items[0]?.serie_id).toBe(88);
    expect(ent.items[0]?.series).toEqual([]);
    expect(ent.pagos[0]?.cuotas).toBe(3);
    expect(ent.pagos[0]?.referencia).toBe("CUP-789");
  });

  it("abre ModalSupervisor al presionar F8 sin pos.discount, limpia cantidadesDraft con + y avisa tope de 500 productos", async () => {
    const prods500: ProductoPos[] = Array.from({ length: 500 }, (_, i) => ({
      id: i + 1,
      sku: `SKU-${i + 1}`,
      codigo_barras: `779000${String(i).padStart(7, "0")}`,
      nombre: `Artículo ${i + 1}`,
      variante: "",
      unidad: "u.",
      permite_decimales: false,
      paso_milli: 1000,
      precio_centavos: 100_000,
      costo_centavos: 50_000,
      stock_milli: 10_000,
      stock_min_milli: 1_000,
      controla_stock: true,
      alicuota_iva_bps: 2100,
      favorito: i === 0,
      categoria_id: 1,
      categoria_nombre: "General",
      es_combo: false,
      es_pesable: false,
      tiene_variantes: false,
      permitir_stock_negativo: false,
    }));

    instalarMockTauri(
      {
        listar_productos_pos: () => prods500,
        listar_medios_pago: () => [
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
        ],
        listar_clientes: () => [],
        obtener_carrito_y_esperas: () => ({
          activo: {
            lineas: [],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [
            {
              id: 91,
              etiqueta: "Espera 11:20",
              actualizado_en: "2026-12-28 11:20",
              estado: {
                lineas: [],
                descuento_bps: 0,
                cliente_id: null,
                nota: "",
                presupuesto_origen_id: null,
              },
            },
          ],
        }),
        guardar_carrito_activo: () => undefined,
        listar_listas_precios: () => [],
        listar_categorias: () => [],
      },
      {
        sesion: {
          ...SESION_ADMIN_MOCK,
          permisos: ["pos.sell"],
        },
      },
    );

    render(<PanelPos />);
    expect(await screen.findByText(/Mostrando los primeros 500 productos/i)).toBeInTheDocument();

    // Agregar primer producto, escribir borrador "99" sin blur y presionar +: debe limpiar el draft y mostrar "2".
    fireEvent.click(screen.getByRole("button", { name: /Artículo 1 SKU-1\b/i }));
    const ticketRegion = screen.getByRole("region", { name: /Ticket actual/i });
    const cantInput = await within(ticketRegion).findByLabelText(/Cantidad de Artículo 1/i);
    fireEvent.change(cantInput, { target: { value: "99" } });
    expect(cantInput).toHaveValue("99");
    fireEvent.click(within(ticketRegion).getByRole("button", { name: /Sumar uno de Artículo 1/i }));
    await waitFor(() => expect(cantInput).toHaveValue("2"));

    // En espera permite borrado accesible con confirmación peligrosa.
    fireEvent.click(screen.getByRole("button", { name: /Descartar espera Espera 11:20/i }));
    const dlgEspera = await screen.findByRole("dialog", { name: /Descartar ticket en espera/i });
    expect(within(dlgEspera).getByRole("button", { name: /Descartar espera/i })).toHaveClass(
      "btn-peligro",
    );
    fireEvent.click(within(dlgEspera).getByRole("button", { name: /Cancelar/i }));

    // F8 sin permiso pos.discount abre ModalSupervisor.
    fireEvent.keyDown(window, { key: "F8" });
    expect(await screen.findByRole("dialog", { name: /Autorizar descuento/i })).toBeInTheDocument();
  });

  it("ignora respuestas viejas en cargarCatalogoPos (guard de secuencia)", async () => {
    let resolverVieja: ((v: ProductoPos[]) => void) | null = null;
    let contador = 0;

    instalarMockTauri(
      {
        listar_productos_pos: (args) => {
          contador += 1;
          const q = String(args?.busqueda ?? "");
          if (q === "vieja") {
            return new Promise<ProductoPos[]>((resolve) => {
              resolverVieja = resolve;
            });
          }
          if (q === "nueva") {
            return PRODUCTOS_PRUEBA.slice(1, 2);
          }
          return PRODUCTOS_PRUEBA.slice(0, 1);
        },
        listar_medios_pago: () => [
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
        ],
        listar_clientes: () => [],
        obtener_carrito_y_esperas: () => ({
          activo: {
            lineas: [],
            descuento_bps: 0,
            cliente_id: null,
            nota: "",
            presupuesto_origen_id: null,
          },
          esperas: [],
        }),
        guardar_carrito_activo: () => undefined,
        listar_listas_precios: () => [],
        listar_categorias: () => [],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPos />);
    const input = await screen.findByLabelText(/Buscar producto/i);
    await screen.findByRole("button", { name: /Yerba Playadito 1kg/i });

    const form = input.closest("form");
    if (!form) throw new Error("Formulario de búsqueda no encontrado");
    fireEvent.change(input, { target: { value: "vieja" } });
    fireEvent.submit(form);
    await waitFor(() => expect(resolverVieja).not.toBeNull());

    fireEvent.change(input, { target: { value: "nueva" } });
    fireEvent.submit(form);
    await screen.findByRole("button", { name: /Gaseosa Cola 2,25L/i });

    // Cuando llega tardíamente la respuesta "vieja", no debe pisar "Gaseosa Cola 2,25L".
    await act(async () => {
      resolverVieja?.(PRODUCTOS_PRUEBA.slice(0, 1));
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: /Gaseosa Cola 2,25L/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Yerba Playadito 1kg/i })).not.toBeInTheDocument();
    expect(contador).toBeGreaterThanOrEqual(3);
  });
});
