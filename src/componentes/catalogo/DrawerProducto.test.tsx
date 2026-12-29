import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrawerProducto } from "./DrawerProducto";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const PRODUCTO_DETALLE = {
  producto: {
    id: 10,
    sku: "YER-10",
    nombre: "Yerba Test",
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
    stock_milli: 5_000,
    stock_min_milli: 0,
    stock_obj_milli: 0,
    controla_stock: true,
    es_pesable: false,
    es_combo: false,
    favorito: false,
    activo: true,
    codigo_principal: "7790000000010",
  },
  codigos: [],
  variantes: [],
  lotes: [],
  combo_componentes: [],
};

function renderDrawer(props?: Partial<Parameters<typeof DrawerProducto>[0]>) {
  const onGuardado = vi.fn(async () => undefined);
  const onCerrar = vi.fn();
  return {
    onGuardado,
    onCerrar,
    ...render(
      <DrawerProducto
        abierto
        editId={null}
        detalleOriginal={null}
        imgInicialUrl={null}
        seriesIniciales={[]}
        categorias={[]}
        proveedores={[]}
        unidades={[
          {
            id: 1,
            codigo: "un",
            nombre: "Unidad",
            permite_decimales: false,
            paso_milli: 1000,
            accesos_rapidos_json: "[]",
            activa: true,
          },
        ]}
        alicuotas={[]}
        puedeVerCosto
        variantesActivas
        lotesActivos
        seriesActivas
        combosActivos
        thumbs={{}}
        onActualizarThumb={vi.fn()}
        onGuardado={onGuardado}
        onCerrar={onCerrar}
        {...props}
      />,
    ),
  };
}

describe("DrawerProducto", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("valida SKU de variante y envía el producto completo al guardar", async () => {
    const ctrl = instalarMockTauri(
      {
        guardar_producto: () => PRODUCTO_DETALLE,
        previsualizar_proximo_sku: () => ({ sku_sugerido: "YER-11" }),
        listar_kardex: () => [],
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    const { onGuardado } = renderDrawer();
    const dlg = screen.getByRole("dialog", { name: /Nuevo producto/i });
    const q = within(dlg);

    fireEvent.change(q.getByLabelText(/^SKU$/i), { target: { value: "YER-NEW-1" } });
    fireEvent.change(q.getByLabelText(/^Nombre$/i), { target: { value: "Yerba Nueva" } });
    fireEvent.change(q.getByLabelText(/Precio de venta/i), { target: { value: "2500" } });
    fireEvent.change(q.getByLabelText(/Stock inicial/i), { target: { value: "4" } });

    fireEvent.click(q.getByRole("tab", { name: /Variantes y códigos/i }));
    fireEvent.change(q.getByLabelText(/^Atributos$/i), { target: { value: "500g" } });
    fireEvent.click(q.getByRole("button", { name: /Agregar variante/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/SKU de la variante es obligatorio/i);

    fireEvent.change(q.getByLabelText(/SKU variante/i), { target: { value: "YER-NEW-500" } });
    fireEvent.click(q.getByRole("button", { name: /Agregar variante/i }));
    expect(q.getByText(/YER-NEW-500/i)).toBeInTheDocument();

    fireEvent.click(q.getByRole("tab", { name: /^General$/i }));
    fireEvent.click(q.getByRole("button", { name: /Guardar producto/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_producto")).toHaveLength(1));
    const args = ctrl.llamadasDe("guardar_producto")[0]?.args as {
      entrada: { nombre: string; precio_centavos: number; stock_milli: number; variantes: unknown[] };
    };
    expect(args.entrada.nombre).toBe("Yerba Nueva");
    expect(args.entrada.precio_centavos).toBe(250_000);
    expect(args.entrada.stock_milli).toBe(4_000);
    expect(args.entrada.variantes).toHaveLength(1);
    await waitFor(() => expect(onGuardado).toHaveBeenCalled());
  });

  it("muestra stock actual de solo lectura al editar sin mutarlo directamente", async () => {
    renderDrawer({ editId: 10, detalleOriginal: PRODUCTO_DETALLE });
    const dlg = await screen.findByRole("dialog", { name: /Editar producto #10/i });
    const q = within(dlg);
    fireEvent.click(q.getByRole("tab", { name: /Precios y stock/i }));
    const stock = q.getByLabelText(/Stock actual/i);
    expect(stock).toBeDisabled();
    expect(stock).toHaveValue("5");
  });
});
