import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { PanelClientes } from "./PanelClientes";
import { PanelPos } from "./PanelPos";
import { PanelPresupuestos } from "./PanelPresupuestos";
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
    fireEvent.click(cardYerba);
    await waitFor(() => expect(screen.getByText(/Ticket \(1\)/i)).toBeInTheDocument());

    fireEvent.click(cardYerba);
    await waitFor(() => expect(screen.getByText(/Tope \(2\)/i)).toBeInTheDocument());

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
    expect(screen.getByText(/Ticket \(1\)/i)).toBeInTheDocument();
    expect(ctrl.llamadasDe("obtener_carrito_y_esperas").length).toBe(llamadasIniciales);

    // Filtrar por categoría Bebidas oculta Almacén del catálogo (mientras el ticket conserva su ítem).
    const catalogo = screen.getByRole("region", { name: /Catálogo de productos/i });
    const comboCat = screen.getByRole("combobox", { name: /Categoría/i });
    fireEvent.change(comboCat, { target: { value: "Bebidas" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /Bebidas/i }));

    await waitFor(() => {
      expect(within(catalogo).getByRole("button", { name: /Gaseosa Cola 2,25L/i })).toBeInTheDocument();
      expect(within(catalogo).queryByRole("button", { name: /Yerba Playadito 1kg/i })).not.toBeInTheDocument();
    });
  });

  it("renderiza Caja con botón para abrir turno", async () => {
    render(<PanelCaja />);
    expect(await screen.findByRole("heading", { name: /Caja y Arqueo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Abrir turno de caja/i })).toBeInTheDocument();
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
    expect(screen.getByRole("heading", { name: /Presupuestos/i })).toBeInTheDocument();
  });
});
