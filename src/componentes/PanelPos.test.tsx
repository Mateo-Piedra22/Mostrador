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
    // listaPrecioId debe limpiarse al confirmar la venta.
    expect(selLista).toHaveValue("");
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

    // Vaciar pide confirmación (con estilo peligroso explícito): cancelar conserva línea; confirmar vacía.
    fireEvent.click(within(ticketRegion).getByRole("button", { name: /^Vaciar$/i }));
    const dlg = await screen.findByRole("dialog", { name: /Vaciar ticket/i });
    expect(within(dlg).getByRole("button", { name: /Vaciar ticket/i })).toHaveClass("btn-peligro");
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
          obtener_turno_activo: () => ({
            id: 7,
            caja_id: 1,
            abierto_en: "2026-12-28 08:00",
            cerrado_en: null,
            fondo_inicial_centavos: 100000,
            esperado_centavos: 100000,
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
              esperado_visible_centavos: 100000,
            },
            movimientos: [],
          }),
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
    fireEvent.change(selSerie, { target: { value: "SN-ABC-001" } });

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
        items: Array<{ variante_id: number | null; nota: string }>;
        pagos: Array<{ cuotas: number; referencia: string }>;
      };
    }).entrada;
    expect(ent.items[0]?.variante_id).toBe(31);
    expect(ent.items[0]?.nota).toBe("SN-ABC-001");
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
