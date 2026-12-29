import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { PanelClientes } from "./PanelClientes";
import { PanelPos } from "./PanelPos";
import { PanelPresupuestos } from "./PanelPresupuestos";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";
import { PERFIL_PREVIEW_DEFAULT } from "../lib/perfil";
import type { EstadoCarrito, ProductoPos } from "../lib/transacciones";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const PRODUCTOS_PRUEBA: ProductoPos[] = [
  {
    id: 1,
    sku: "YER-1K",
    codigo_barras: "7790001000011",
    nombre: "Yerba Playadito 1kg",
    variante: "",
    unidad: "u.",
    permite_decimales: false,
    paso_milli: 1000,
    precio_centavos: 450000,
    costo_centavos: 310000,
    stock_milli: 2000,
    stock_min_milli: 5000,
    controla_stock: true,
    alicuota_iva_bps: 2100,
    favorito: true,
    categoria_id: 2,
    categoria_nombre: "Almacén",
    es_combo: false,
    es_pesable: false,
    tiene_variantes: false,
    permitir_stock_negativo: false,
    imagen_hash: "",
    imagen_alt: "",
  },
  {
    id: 2,
    sku: "BEB-225",
    codigo_barras: "7790001000028",
    nombre: "Gaseosa Cola 2,25L",
    variante: "",
    unidad: "u.",
    permite_decimales: false,
    paso_milli: 1000,
    precio_centavos: 320000,
    costo_centavos: 200000,
    stock_milli: 5000,
    stock_min_milli: 2000,
    controla_stock: true,
    alicuota_iva_bps: 2100,
    favorito: false,
    categoria_id: 1,
    categoria_nombre: "Bebidas",
    es_combo: false,
    es_pesable: false,
    tiene_variantes: false,
    permitir_stock_negativo: false,
    imagen_hash: "",
    imagen_alt: "",
  },
  {
    id: 3,
    sku: "CAF-000",
    codigo_barras: "7790001000035",
    nombre: "Café Agotado 250g",
    variante: "",
    unidad: "u.",
    permite_decimales: false,
    paso_milli: 1000,
    precio_centavos: 590000,
    costo_centavos: 410000,
    stock_milli: 0,
    stock_min_milli: 3000,
    controla_stock: true,
    alicuota_iva_bps: 2100,
    favorito: false,
    categoria_id: 2,
    categoria_nombre: "Almacén",
    es_combo: false,
    es_pesable: false,
    tiene_variantes: false,
    permitir_stock_negativo: false,
    imagen_hash: "",
    imagen_alt: "",
  },
];

describe("Core transaccional (Fase 2)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("renderiza el POS 100dvh con botón de pago mixto y confirmar venta (F12)", async () => {
    render(<PanelPos />);
    expect(await screen.findByLabelText(/Buscar producto/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\+ Agregar medio de pago/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
  });

  it("muestra filtros colapsados por defecto, filtra por categoría y bloquea productos sin stock ni tope", async () => {
    let carritoGuardado: EstadoCarrito = {
      lineas: [],
      descuento_bps: 0,
      cliente_id: null,
      nota: "",
      presupuesto_origen_id: null,
    };

    const ctrl = instalarMockTauri(
      {
        listar_productos_pos: (args) => {
          const catId = args?.categoriaId as number | null | undefined;
          const ocultar = Boolean(args?.ocultarSinStock);
          return PRODUCTOS_PRUEBA.filter((p) => {
            if (catId != null && p.categoria_id !== catId) return false;
            if (ocultar && p.stock_milli <= 0) return false;
            return true;
          });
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
        obtener_carrito_y_esperas: () => ({ activo: carritoGuardado, esperas: [] }),
        guardar_carrito_activo: (args) => {
          if (args?.carrito) carritoGuardado = args.carrito as EstadoCarrito;
          return undefined;
        },
        listar_listas_precios: () => [],
        listar_categorias: () => [
          { id: 1, nombre: "Bebidas", color: "#1d4ed8", orden: 1, activa: true },
          { id: 2, nombre: "Almacén", color: "#0f6e49", orden: 2, activa: true },
        ],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelPos />);

    // Por defecto el panel de filtros está oculto y no muestra el agotado.
    const btnFiltros = await screen.findByRole("button", { name: /^Filtros$/i });
    expect(btnFiltros).toHaveAttribute("aria-expanded", "false");
    expect(await screen.findByRole("button", { name: /Yerba Playadito 1kg/i })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Café Agotado 250g/i })).not.toBeInTheDocument();

    // Agregar 2 unidades (tope exacto de stock_milli = 2000).
    const cardYerba = screen.getByRole("button", { name: /Yerba Playadito 1kg/i });
    const ticketRegion = screen.getByRole("region", { name: /Ticket actual/i });
    fireEvent.click(cardYerba);
    await waitFor(() => expect(within(ticketRegion).getByText(/Ticket \(1\)/i)).toBeInTheDocument());

    fireEvent.click(cardYerba);
    await waitFor(() => expect(screen.getByText(/Tope 2/i)).toBeInTheDocument());

    expect(cardYerba).toBeDisabled();
    expect(screen.getByRole("button", { name: /Sumar uno de Yerba Playadito 1kg/i })).toBeDisabled();

    // Abrir filtros y desactivar "Ocultar sin stock" NO debe reiniciar el ticket existente.
    const llamadasIniciales = ctrl.llamadasDe("obtener_carrito_y_esperas").length;
    fireEvent.click(btnFiltros);
    expect(btnFiltros).toHaveAttribute("aria-expanded", "true");

    const switchSinStock = screen.getByRole("switch", { name: /Ocultar sin stock/i });
    fireEvent.click(switchSinStock);

    const cardAgotado = await screen.findByRole("button", { name: /Café Agotado 250g/i });
    expect(cardAgotado).toBeDisabled();
    expect(screen.getByText(/^Sin stock$/i)).toBeInTheDocument();
    expect(within(ticketRegion).getByText(/Ticket \(1\)/i)).toBeInTheDocument();
    expect(ctrl.llamadasDe("obtener_carrito_y_esperas").length).toBe(llamadasIniciales);

    // Filtrar por categoría Bebidas oculta Almacén del catálogo (mientras el ticket conserva su ítem).
    const catalogo = screen.getByRole("region", { name: /Catálogo de productos/i });
    const comboCat = screen.getByRole("combobox", { name: /Categoría/i });
    fireEvent.change(comboCat, { target: { value: "Bebidas" } });
    fireEvent.click(await screen.findByRole("option", { name: /Bebidas/i }));

    await waitFor(() => {
      expect(within(catalogo).getByRole("button", { name: /Gaseosa Cola 2,25L/i })).toBeInTheDocument();
      expect(within(catalogo).queryByRole("button", { name: /Yerba Playadito 1kg/i })).not.toBeInTheDocument();
    });
  });

  it("recalcula listaPrecioId en vivo y bloquea doble cobro mientras confirma la venta", async () => {
    const pendiente: { resolve: ((valor: Record<string, unknown>) => void) | null } = {
      resolve: null,
    };
    const ctrl = instalarMockTauri(
      {
        obtener_perfil_comercio: () => ({ ...PERFIL_PREVIEW_DEFAULT, mod_listas_precios: true }),
        obtener_estado_sistema: () => ({
          version: "0.7.0",
          perfil_rubro: "general",
          modulos: { ...MODULOS_DEFAULT, mod_listas_precios: true },
        }),
        listar_productos_pos: () => PRODUCTOS_PRUEBA.slice(0, 1),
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
        listar_listas_precios: () => [
          {
            id: 2,
            codigo: "may",
            nombre: "Mayorista",
            ajuste_bps: -1000,
            predeterminada: false,
            activa: true,
          },
        ],
        listar_categorias: () => [],
        confirmar_venta: () =>
          new Promise((resolve) => {
            pendiente.resolve = resolve as (valor: Record<string, unknown>) => void;
          }),
        obtener_comprobante_venta: () => {
          throw new Error("Sin dto");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil
        perfilInicial={{ ...PERFIL_PREVIEW_DEFAULT, mod_listas_precios: true }}
        modulosIniciales={{ ...MODULOS_DEFAULT, mod_listas_precios: true }}
      >
        <PanelPos />
      </ProveedorPerfil>,
    );
    const cardYerba = await screen.findByRole("button", { name: /Yerba Playadito 1kg/i });
    const ticketRegion = screen.getByRole("region", { name: /Ticket actual/i });
    fireEvent.click(cardYerba);
    await waitFor(() => expect(within(ticketRegion).getByText(/Ticket \(1\)/i)).toBeInTheDocument());
    expect(document.querySelector(".pos-total-monto")?.textContent).toBe("$4.500,00");

    // Cambiar lista de precios a Mayorista (-10%) recalcula tarjeta, línea y total en vivo.
    const selLista = await screen.findByLabelText(/Lista de precios/i);
    fireEvent.change(selLista, { target: { value: "2" } });
    await waitFor(() => {
      expect(document.querySelector(".pos-total-monto")?.textContent).toBe("$4.050,00");
    });

    // Doble click y F12 mientras la venta está en curso solo disparan 1 llamada.
    const btnCobrar = screen.getByRole("button", { name: /Confirmar venta \(F12\)/i });
    fireEvent.click(btnCobrar);
    await waitFor(() => expect(btnCobrar).toBeDisabled());
    expect(btnCobrar).toHaveTextContent("Cobrando…");
    fireEvent.click(btnCobrar);
    fireEvent.keyDown(window, { key: "F12" });
    expect(ctrl.llamadasDe("confirmar_venta")).toHaveLength(1);

    const llamada = ctrl.llamadasDe("confirmar_venta")[0]?.args as
      | { entrada?: { items?: Array<{ precio_unit_centavos: number }> } }
      | undefined;
    expect(llamada?.entrada?.items?.[0]?.precio_unit_centavos).toBe(405000);

    // Completar venta libera el botón.
    if (pendiente.resolve) {
      pendiente.resolve({
        id: 99,
        fecha: "2026-12-28 12:00",
        turno_id: 1,
        vendedor_nombre: "Admin",
        cliente_id: null,
        cliente_nombre: "Consumidor Final",
        subtotal_centavos: 405000,
        descuento_bps: 0,
        descuento_centavos: 0,
        ajuste_pago_etiqueta: "",
        ajuste_pago_centavos: 0,
        redondeo_centavos: 0,
        iva_centavos: 70289,
        total_centavos: 405000,
        costo_total_centavos: 310000,
        abonado_centavos: 405000,
        vuelto_centavos: 0,
        ya_devuelto_centavos: 0,
        nota: "",
        anulada: false,
        anulada_en: null,
        items: [],
        pagos: [],
      });
    }

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeEnabled(),
    );
  });

  it("cubre Vaciar con confirmación, paso_milli pesable, cantidad editable con tope, descuento >100% y pago mixto", async () => {
    const pesable: ProductoPos = {
      id: 9,
      sku: "QUE-TYB",
      codigo_barras: "2000009005001",
      nombre: "Queso Tybo",
      variante: "",
      unidad: "kg",
      permite_decimales: true,
      paso_milli: 250,
      precio_centavos: 1_000_000,
      costo_centavos: 700_000,
      stock_milli: 2_000,
      stock_min_milli: 500,
      controla_stock: true,
      alicuota_iva_bps: 1050,
      favorito: true,
      categoria_id: 2,
      categoria_nombre: "Fiambrería",
      es_combo: false,
      es_pesable: true,
      tiene_variantes: false,
      permitir_stock_negativo: false,
      imagen_hash: "",
      imagen_alt: "",
    };

    instalarMockTauri(
      {
        listar_productos_pos: () => [pesable],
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
          {
            id: 2,
            codigo: "qr",
            nombre: "QR / Transferencia",
            tipo: "billetera",
            ajuste_bps: 0,
            impacta_caja_fisica: false,
            requiere_cliente: false,
            permite_cuotas: false,
            cuotas_csv: "1",
            orden: 2,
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
    const cardQueso = await screen.findByRole("button", { name: /Queso Tybo/i });
    const ticketRegion = screen.getByRole("region", { name: /Ticket actual/i });

    // Agrega paso_milli real (0,25 kg) y suma otro paso -> 0,5 kg.
    fireEvent.click(cardQueso);
    const inputCant = await within(ticketRegion).findByLabelText(/Cantidad de Queso Tybo/i);
    expect(inputCant).toHaveValue("0,25");
    fireEvent.click(within(ticketRegion).getByRole("button", { name: /Sumar 0,25 kg de Queso Tybo/i }));
    await waitFor(() => expect(inputCant).toHaveValue("0,5"));

    // Editar cantidad inline por encima del stock (2 kg) ajusta al tope.
    fireEvent.change(inputCant, { target: { value: "5" } });
    fireEvent.blur(inputCant);
    await waitFor(() => expect(inputCant).toHaveValue("2"));

    // Descuento > 100% muestra error inline y bloquea el cobro.
    const inputDesc = screen.getByLabelText(/Descuento porcentaje/i);
    fireEvent.change(inputDesc, { target: { value: "150" } });
    expect(await screen.findByText(/no puede superar el 100%/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Revisar descuento/i })).toBeDisabled();

    // Limpiar descuento restaura el botón.
    fireEvent.change(inputDesc, { target: { value: "" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeEnabled(),
    );

    // Pago mixto: descuadrado bloquea cobro; completar resto lo habilita.
    fireEvent.click(screen.getByRole("button", { name: /\+ Agregar medio de pago/i }));
    expect(await screen.findByText(/Falta asignar/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ajustar medios de pago/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Completar resto/i }));
    expect(await screen.findByText(/Pagos cubiertos/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeEnabled();

    // Exceder total bloquea cobro.
    const pago1 = screen.getByLabelText(/Monto para medio de pago 1/i);
    fireEvent.change(pago1, { target: { value: "50000" } });
    expect(await screen.findByText(/Excede el total/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ajustar medios de pago/i })).toBeDisabled();

    // Vaciar pide confirmación: cancelar conserva línea; confirmar vacía.
    fireEvent.click(within(ticketRegion).getByRole("button", { name: /^Vaciar$/i }));
    const dlg = await screen.findByRole("dialog", { name: /Vaciar ticket/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Cancelar/i }));
    expect(within(ticketRegion).getByText(/Ticket \(1\)/i)).toBeInTheDocument();

    fireEvent.click(within(ticketRegion).getByRole("button", { name: /^Vaciar$/i }));
    const dlg2 = await screen.findByRole("dialog", { name: /Vaciar ticket/i });
    fireEvent.click(within(dlg2).getByRole("button", { name: /Vaciar ticket/i }));
    await waitFor(() => expect(within(ticketRegion).getByText(/Ticket \(0\)/i)).toBeInTheDocument());
  });

  it("conecta onAprobado de ModalCobroDigital y autocompleta referencia en confirmarVenta", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const ctrl = instalarMockTauri(
        {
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
          crear_orden_mercadopago_qr: () => ({
            id: 55,
            proveedor: "mercadopago_qr",
            external_reference: "MP-POS-55",
            monto_centavos: 450000,
            estado: "pendiente",
            qr_payload: "000201TEST",
            qr_geometria: { size: 21, rects: [{ x: 0, y: 0, w: 7, h: 1 }] },
            ultimo_error: "",
          }),
          consultar_estado_cobro_digital: () => ({
            id: 55,
            proveedor: "mercadopago_qr",
            external_reference: "MP-POS-55",
            monto_centavos: 450000,
            estado: "aprobado",
            qr_payload: "000201TEST",
            qr_geometria: { size: 21, rects: [{ x: 0, y: 0, w: 7, h: 1 }] },
            ultimo_error: "",
          }),
          confirmar_venta: () => ({
            id: 100,
            fecha: "2026-12-28 12:30",
            turno_id: 1,
            vendedor_nombre: "Admin",
            cliente_id: null,
            cliente_nombre: "Consumidor Final",
            subtotal_centavos: 450000,
            descuento_bps: 0,
            descuento_centavos: 0,
            ajuste_pago_etiqueta: "",
            ajuste_pago_centavos: 0,
            redondeo_centavos: 0,
            iva_centavos: 78099,
            total_centavos: 450000,
            costo_total_centavos: 310000,
            abonado_centavos: 450000,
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

      render(<PanelPos />);
      fireEvent.click(await screen.findByRole("button", { name: /Yerba Playadito 1kg/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Generar cobro/i }));
      await screen.findByRole("dialog", { name: /Cobro con Mercado Pago QR/i });

      // Asegura que el efecto de polling haya registrado setInterval antes de avanzar el reloj.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100);
      });
      await waitFor(() => {
        expect(ctrl.llamadasDe("consultar_estado_cobro_digital").length).toBeGreaterThanOrEqual(1);
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: /Cobro con Mercado Pago QR/i })).not.toBeInTheDocument(),
      );

      fireEvent.click(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i }));
      await waitFor(() => expect(ctrl.llamadasDe("confirmar_venta")).toHaveLength(1));
      const entrada = ctrl.llamadasDe("confirmar_venta")[0]?.args as
        | { entrada?: { pagos?: Array<{ referencia: string }> } }
        | undefined;
      expect(entrada?.entrada?.pagos?.[0]?.referencia).toBe("MP-POS-55");
    } finally {
      vi.useRealTimers();
    }
  });

  it("advierte sobre identificación RG 5700/2025 al superar $10.000.000 sin DNI/CUIT con ARCA activo", async () => {
    const equipoCaro: ProductoPos = {
      id: 77,
      sku: "SRV-PRO",
      codigo_barras: "7790000000771",
      nombre: "Servidor Comercial",
      variante: "",
      unidad: "u.",
      permite_decimales: false,
      paso_milli: 1000,
      precio_centavos: 1_050_000_000,
      costo_centavos: 800_000_000,
      stock_milli: 3_000,
      stock_min_milli: 1_000,
      controla_stock: true,
      alicuota_iva_bps: 2100,
      favorito: true,
      categoria_id: 1,
      categoria_nombre: "Equipos",
      es_combo: false,
      es_pesable: false,
      tiene_variantes: false,
      permitir_stock_negativo: false,
      imagen_hash: "",
      imagen_alt: "",
    };

    instalarMockTauri(
      {
        listar_productos_pos: () => [equipoCaro],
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

    render(
      <ProveedorPerfil
        modulosIniciales={{
          rubro_activo: "general",
          mod_variantes: false,
          mod_balanzas_ean13: false,
          mod_lotes_vencimientos: false,
          mod_series_garantia: false,
          mod_listas_precios: false,
          mod_combos_promos: false,
          mod_cuentas_corrientes: false,
          mod_arca_fiscal: true,
        }}
      >
        <PanelPos />
      </ProveedorPerfil>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Servidor Comercial/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/RG 5700\/2025/i);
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
});
