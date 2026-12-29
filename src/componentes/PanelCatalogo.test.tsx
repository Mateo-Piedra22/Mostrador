import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCatalogo } from "./PanelCatalogo";
import { PanelCompras } from "./PanelCompras";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";
import { ProveedorSesion } from "../lib/ContextoSesion";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const BALANZA_MOCK = {
  habilitada: true,
  prefijo_peso: "20",
  prefijo_precio: "21",
  largo_codigo: 5,
  largo_valor: 5,
  decimales_peso: 3,
  decimales_precio: 2,
};

describe("PanelCatalogo y PanelCompras", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("muestra pestañas de catálogo y permite cambiar a balanzas", async () => {
    render(<PanelCatalogo />);
    expect(screen.getByRole("heading", { name: /Catálogo, Precios y Balanzas/i })).toBeInTheDocument();
    const tabBalanzas = screen.getByRole("tab", { name: /Balanzas y Promos/i });
    fireEvent.click(tabBalanzas);
    expect(await screen.findByText(/Configuración de Balanzas EAN-13/i)).toBeInTheDocument();
  });

  it("Aumento Masivo envía categoría/proveedor seleccionados y exige confirmación", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_categorias: () => [{ id: 3, nombre: "Bebidas", color: "#1d4ed8", orden: 0, activa: true }],
        listar_proveedores: () => [
          {
            id: 7,
            nombre: "Distribuidora Sur",
            cuit: "",
            telefono: "",
            email: "",
            direccion: "",
            nota: "",
            saldo_centavos: 0,
            activo: true,
          },
        ],
        listar_unidades: () => [],
        listar_alicuotas_iva: () => [],
        listar_listas_precios: () => [],
        listar_historial_precios: () => [],
        listar_promociones: () => [],
        obtener_config_balanza: () => BALANZA_MOCK,
        listar_productos_catalogo: () => ({ items: [], total: 0, offset: 0, limite: 250 }),
        listar_kardex: () => [],
        previsualizar_aumento_masivo: () => [
          {
            producto_id: 10,
            sku: "BEB-1",
            nombre: "Agua mineral",
            valor_anterior_centavos: 100_000,
            valor_nuevo_centavos: 110_000,
          },
        ],
        aplicar_aumento_masivo: () => 1,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCatalogo />
      </ProveedorSesion>,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Aumento masivo/i }));

    const selCat = await screen.findByLabelText(/Categoría del aumento masivo/i);
    const selProv = await screen.findByLabelText(/Proveedor del aumento masivo/i);
    await waitFor(() => expect(within(selCat).getByText("Bebidas")).toBeInTheDocument());

    fireEvent.change(selCat, { target: { value: "3" } });
    fireEvent.change(selProv, { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText(/Motivo del aumento masivo/i), {
      target: { value: "Ajuste mensual" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Previsualizar/i }));
    await waitFor(() => expect(ctrl.llamadasDe("previsualizar_aumento_masivo")).toHaveLength(1));
    expect(ctrl.llamadasDe("previsualizar_aumento_masivo")[0]?.args).toMatchObject({
      filtro: { categoria_id: 3, proveedor_id: 7 },
    });

    const btnAplicar = await screen.findByRole("button", { name: /Aplicar a 1/i });
    fireEvent.click(btnAplicar);
    // No debe aplicar hasta confirmar en el diálogo.
    expect(ctrl.llamadasDe("aplicar_aumento_masivo")).toHaveLength(0);

    const dlg = await screen.findByRole("dialog", { name: /Confirmar aumento masivo/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Aplicar a 1/i }));

    await waitFor(() => expect(ctrl.llamadasDe("aplicar_aumento_masivo")).toHaveLength(1));
    expect(ctrl.llamadasDe("aplicar_aumento_masivo")[0]?.args).toMatchObject({
      filtro: { categoria_id: 3, proveedor_id: 7, motivo: "Ajuste mensual" },
    });
  });

  it("Drawer de nuevo producto expone y envía los 11 campos operativos", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_categorias: () => [{ id: 2, nombre: "Almacén", color: "", orden: 0, activa: true }],
        listar_proveedores: () => [
          {
            id: 9,
            nombre: "Mayorista Centro",
            cuit: "",
            telefono: "",
            email: "",
            direccion: "",
            nota: "",
            saldo_centavos: 0,
            activo: true,
          },
        ],
        listar_unidades: () => [
          {
            id: 1,
            codigo: "un",
            nombre: "Unidad",
            permite_decimales: false,
            paso_milli: 1000,
            accesos_rapidos_json: "[]",
            activa: true,
          },
          {
            id: 4,
            codigo: "kg",
            nombre: "Kilogramo",
            permite_decimales: true,
            paso_milli: 100,
            accesos_rapidos_json: "[]",
            activa: true,
          },
        ],
        listar_alicuotas_iva: () => [
          {
            id: 1,
            codigo_arca: 5,
            nombre: "IVA 21%",
            tasa_bps: 2100,
            predeterminada: true,
            activa: true,
          },
        ],
        listar_listas_precios: () => [],
        listar_historial_precios: () => [],
        listar_promociones: () => [],
        obtener_config_balanza: () => BALANZA_MOCK,
        listar_productos_catalogo: () => ({
          items: [
            {
              id: 55,
              sku: "YER-1",
              nombre: "Yerba Mate 1kg",
              variante: "",
              marca: "Playadito",
              ubicacion: "",
              categoria_id: 2,
              categoria_nombre: "Almacén",
              proveedor_id: 9,
              proveedor_nombre: "Mayorista Centro",
              unidad_id: 1,
              unidad_codigo: "un",
              alicuota_iva_id: 1,
              alicuota_iva_bps: 2100,
              costo_centavos: 300_000,
              precio_centavos: 450_000,
              stock_milli: 10_000,
              stock_min_milli: 2_000,
              stock_obj_milli: 20_000,
              controla_stock: true,
              es_pesable: false,
              es_combo: false,
              favorito: false,
              activo: true,
              codigo_principal: "",
            },
          ],
          total: 1,
          offset: 0,
          limite: 250,
        }),
        listar_kardex: () => [],
        guardar_producto: (args) => ({
          producto: {
            ...(args?.["entrada"] as Record<string, unknown>),
            id: 88,
            categoria_nombre: "Almacén",
            proveedor_nombre: "Mayorista Centro",
            unidad_codigo: "kg",
            alicuota_iva_bps: 2100,
            codigo_principal: "",
          },
          codigos: [],
          variantes: [],
          lotes: [],
          combo_componentes: [],
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCatalogo />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Nuevo producto$/i }));
    const dlg = await screen.findByRole("dialog", { name: /Nuevo producto/i });
    const q = within(dlg);

    await waitFor(() => expect(q.getByText("Mayorista Centro")).toBeInTheDocument());

    fireEvent.change(q.getByLabelText(/^SKU$/i), { target: { value: "PACK-MAT-1" } });
    fireEvent.change(q.getByLabelText(/^Nombre$/i), { target: { value: "Pack Desayuno" } });
    fireEvent.change(q.getByLabelText(/^Marca$/i), { target: { value: "Andina" } });
    fireEvent.change(q.getByLabelText(/Variante \/ presentación/i), {
      target: { value: "Familiar" },
    });
    fireEvent.change(q.getByLabelText(/Ubicación en local/i), {
      target: { value: "Góndola 3" },
    });
    fireEvent.change(q.getByLabelText(/^Proveedor$/i), { target: { value: "9" } });
    fireEvent.change(q.getByLabelText(/Unidad de medida/i), { target: { value: "4" } });
    fireEvent.click(q.getByRole("switch", { name: /Favorito en el POS/i }));

    fireEvent.click(q.getByRole("tab", { name: /Precios y stock/i }));
    fireEvent.change(q.getByLabelText(/Precio de venta/i), { target: { value: "8500,00" } });
    fireEvent.change(q.getByLabelText(/Stock mínimo/i), { target: { value: "3" } });
    fireEvent.change(q.getByLabelText(/Stock objetivo/i), { target: { value: "12" } });
    fireEvent.click(q.getByRole("switch", { name: /Controla stock/i }));

    fireEvent.click(q.getByRole("tab", { name: /Lotes y combos/i }));
    fireEvent.click(q.getByRole("switch", { name: /Es combo \/ pack/i }));

    const comboComp = await q.findByRole("combobox", { name: /^Componente$/i });
    fireEvent.focus(comboComp);
    fireEvent.click(await q.findByRole("option", { name: /Yerba Mate 1kg/i }));
    fireEvent.change(q.getByLabelText(/^Cantidad$/i), { target: { value: "2" } });
    fireEvent.click(q.getByRole("button", { name: /Agregar componente/i }));

    fireEvent.click(q.getByRole("button", { name: /Guardar producto/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_producto")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_producto")[0]?.args).toMatchObject({
      entrada: {
        sku: "PACK-MAT-1",
        nombre: "Pack Desayuno",
        marca: "Andina",
        variante: "Familiar",
        ubicacion: "Góndola 3",
        proveedor_id: 9,
        unidad_id: 4,
        favorito: true,
        stock_min_milli: 3000,
        stock_obj_milli: 12000,
        controla_stock: false,
        es_combo: true,
        combo_componentes: [{ componente_producto_id: 55, cantidad_milli: 2000 }],
      },
    });
  });

  it("renderiza compras y proveedores en pestañas separadas sin errores", async () => {
    render(<PanelCompras />);
    expect(screen.getByRole("heading", { name: /Compras y Proveedores/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Proveedores/i }));
    expect(await screen.findByText(/Proveedores y saldo en cuenta corriente/i)).toBeInTheDocument();
  });

  it("TabBalanzasPromos no corrompe promociones tipo combo a nxm y TabImportacionCsv conserva texto ante errores", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_categorias: () => [],
        listar_proveedores: () => [],
        listar_unidades: () => [],
        listar_alicuotas_iva: () => [],
        listar_listas_precios: () => [],
        listar_historial_precios: () => [],
        listar_promociones: () => [
          {
            id: 21,
            nombre: "Combo desayuno",
            tipo: "combo",
            reglas_json: JSON.stringify({ producto_id: 1, precio_centavos: 1500, componentes: [1, 2] }),
            desde: "2026-01-01",
            hasta: "2026-12-31",
            activa: true,
          },
        ],
        obtener_config_balanza: () => ({ ...BALANZA_MOCK, largo_codigo: 4, largo_valor: 6 }),
        listar_productos_catalogo: () => ({ items: [], total: 0, offset: 0, limite: 250 }),
        listar_kardex: () => [],
        guardar_promocion: (args) => args?.["entrada"],
        previsualizar_importacion_csv: () => ({
          delimitador: ";",
          total_filas: 1,
          validas: 1,
          duplicadas: 0,
          errores: [],
          muestra: [],
        }),
        importar_productos_csv: () => ({
          creados: 0,
          actualizados: 0,
          omitidos: 1,
          errores: [{ linea: 2, mensaje: "SKU duplicado en línea" }],
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCatalogo />
      </ProveedorSesion>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Balanzas y Promos/i }));
    await waitFor(() => expect(screen.getByLabelText(/Dígitos código/i)).toHaveValue("4"));
    expect(screen.getByLabelText(/Dígitos valor/i)).toHaveValue("6");

    fireEvent.click(await screen.findByRole("button", { name: /Editar Combo desayuno/i }));
    expect(screen.getByLabelText(/Tipo de promoción/i)).toHaveValue("combo");
    fireEvent.click(screen.getByRole("button", { name: /^Actualizar$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_promocion")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_promocion")[0]?.args).toMatchObject({
      entrada: { id: 21, tipo: "combo" },
    });

    fireEvent.click(screen.getByRole("tab", { name: /Importar CSV/i }));
    const textarea = screen.getByLabelText(/Contenido CSV de productos/i);
    fireEvent.change(textarea, { target: { value: "sku;nombre;precio\nA1;Prod;100" } });
    fireEvent.click(screen.getByRole("button", { name: /Previsualizar CSV/i }));
    await waitFor(() => expect(ctrl.llamadasDe("previsualizar_importacion_csv")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /Confirmar importación/i }));
    expect(await screen.findByText(/SKU duplicado en línea/i)).toBeInTheDocument();
    expect(textarea).toHaveValue("sku;nombre;precio\nA1;Prod;100");
  });

  it("DrawerProducto exige SKU en variantes, hidrata componentes de combo y no resetea al ajustar stock", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_categorias: () => [],
        listar_proveedores: () => [],
        listar_unidades: () => [
          {
            id: 1,
            codigo: "un",
            nombre: "Unidad",
            permite_decimales: false,
            paso_milli: 1000,
            accesos_rapidos_json: "[]",
            activa: true,
          },
        ],
        listar_alicuotas_iva: () => [],
        listar_listas_precios: () => [],
        listar_historial_precios: () => [],
        listar_promociones: () => [],
        obtener_config_balanza: () => BALANZA_MOCK,
        listar_productos_catalogo: () => ({
          items: [
            {
              id: 10,
              sku: "PACK-1",
              nombre: "Combo Mate",
              variante: "",
              marca: "",
              ubicacion: "",
              categoria_id: null,
              categoria_nombre: "",
              proveedor_id: null,
              proveedor_nombre: "",
              unidad_id: 1,
              unidad_codigo: "un",
              alicuota_iva_id: null,
              alicuota_iva_bps: 2100,
              costo_centavos: 200_000,
              precio_centavos: 400_000,
              stock_milli: 5_000,
              stock_min_milli: 0,
              stock_obj_milli: 0,
              controla_stock: true,
              es_pesable: false,
              es_combo: true,
              favorito: false,
              activo: true,
              codigo_principal: "",
            },
          ],
          total: 1,
          offset: 0,
          limite: 250,
        }),
        obtener_producto_detalle: (args) =>
          args?.["id"] === 55
            ? {
                producto: {
                  id: 55,
                  sku: "YER-55",
                  nombre: "Yerba Hidratada",
                  variante: "",
                  marca: "",
                  ubicacion: "",
                  categoria_id: null,
                  categoria_nombre: "",
                  proveedor_id: null,
                  proveedor_nombre: "",
                  unidad_id: 1,
                  unidad_codigo: "un",
                  alicuota_iva_id: null,
                  alicuota_iva_bps: 2100,
                  costo_centavos: 100_000,
                  precio_centavos: 200_000,
                  stock_milli: 20_000,
                  stock_min_milli: 0,
                  stock_obj_milli: 0,
                  controla_stock: true,
                  es_pesable: false,
                  es_combo: false,
                  favorito: false,
                  activo: true,
                  codigo_principal: "",
                },
                codigos: [],
                variantes: [],
                lotes: [],
                combo_componentes: [],
              }
            : {
                producto: {
                  id: 10,
                  sku: "PACK-1",
                  nombre: "Combo Mate",
                  variante: "",
                  marca: "",
                  ubicacion: "",
                  categoria_id: null,
                  categoria_nombre: "",
                  proveedor_id: null,
                  proveedor_nombre: "",
                  unidad_id: 1,
                  unidad_codigo: "un",
                  alicuota_iva_id: null,
                  alicuota_iva_bps: 2100,
                  costo_centavos: 200_000,
                  precio_centavos: 400_000,
                  stock_milli: 5_000,
                  stock_min_milli: 0,
                  stock_obj_milli: 0,
                  controla_stock: true,
                  es_pesable: false,
                  es_combo: true,
                  favorito: false,
                  activo: true,
                  codigo_principal: "",
                },
                codigos: [],
                variantes: [],
                lotes: [],
                combo_componentes: [{ componente_producto_id: 55, cantidad_milli: 2000 }],
              },
        listar_kardex: () => [],
        ajustar_stock: () => 8_000,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil modulosIniciales={{ ...MODULOS_DEFAULT, mod_variantes: true, mod_combos_promos: true }}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelCatalogo />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Editar Combo Mate/i }));
    const dlg = await screen.findByRole("dialog", { name: /Editar producto #10/i });
    const q = within(dlg);

    // 1. Hidrata nombre real del componente #55 en vez de "Producto #55".
    fireEvent.click(q.getByRole("tab", { name: /Lotes y combos/i }));
    expect(await q.findByText(/YER-55 — Yerba Hidratada/i)).toBeInTheDocument();

    // 2. Exige SKU obligatorio al agregar variante.
    fireEvent.click(q.getByRole("tab", { name: /Variantes y códigos/i }));
    fireEvent.change(q.getByLabelText(/^Atributos$/i), { target: { value: "Grande / Azul" } });
    fireEvent.click(q.getByRole("button", { name: /Agregar variante/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/SKU de la variante es obligatorio/i);

    // 3. No resetea cambios ni pestaña activa al ajustar stock.
    fireEvent.click(q.getByRole("tab", { name: /^General$/i }));
    fireEvent.change(q.getByLabelText(/^Nombre$/i), { target: { value: "Combo Editado" } });
    fireEvent.click(q.getByRole("tab", { name: /Precios y stock/i }));
    fireEvent.change(q.getByLabelText(/Delta/i), { target: { value: "3" } });
    fireEvent.click(q.getByRole("button", { name: /Aplicar ajuste/i }));
    await waitFor(() => expect(ctrl.llamadasDe("ajustar_stock")).toHaveLength(1));
    expect(q.getByRole("tab", { name: /Precios y stock/i })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(q.getByRole("tab", { name: /^General$/i }));
    expect(q.getByLabelText(/^Nombre$/i)).toHaveValue("Combo Editado");
  });
});
