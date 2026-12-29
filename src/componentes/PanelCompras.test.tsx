import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCompras } from "./PanelCompras";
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

const PROVEEDOR_MOCK = {
  id: 4,
  nombre: "Distribuidora Norte",
  cuit: "30-71122334-3",
  telefono: "11-5555-1234",
  email: "ventas@norte.com.ar",
  direccion: "Av. Siempreviva 742",
  nota: "Entrega los martes por la mañana",
  saldo_centavos: 125_000,
  activo: false,
};

describe("PanelCompras (búsqueda server-side y DrawerProveedor)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("consulta el catálogo en servidor al buscar productos en compras (sin tope fijo de 200)", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_proveedores: () => [PROVEEDOR_MOCK],
        listar_compras: () => [],
        listar_productos_catalogo: (args) => {
          const busqueda = String(args?.["busqueda"] ?? "");
          if (busqueda.toLowerCase().includes("zapatos")) {
            return {
              items: [
                {
                  id: 950,
                  sku: "IND-950",
                  nombre: "Zapatos de cuero 42",
                  variante: "",
                  marca: "",
                  ubicacion: "",
                  categoria_id: null,
                  categoria_nombre: "",
                  proveedor_id: 4,
                  proveedor_nombre: "Distribuidora Norte",
                  unidad_id: 1,
                  unidad_codigo: "un",
                  alicuota_iva_id: 1,
                  alicuota_iva_bps: 2100,
                  costo_centavos: 2_500_000,
                  precio_centavos: 4_500_000,
                  stock_milli: 2_000,
                  stock_min_milli: 0,
                  stock_obj_milli: 0,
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
              limite: 40,
            };
          }
          return { items: [], total: 420, offset: 0, limite: 40 };
        },
        obtener_ultimo_costo_producto: () => ({
          producto_id: 950,
          costo_actual_centavos: 2_500_000,
          ultimo_costo_compra_centavos: 2_600_000,
          fecha_ultima_compra: "2026-12-20",
          precio_venta_centavos: 4_500_000,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCompras />
      </ProveedorSesion>,
    );

    const combo = screen.getByRole("combobox", { name: /^Producto$/i });
    fireEvent.focus(combo);
    fireEvent.change(combo, { target: { value: "zapatos" } });

    await waitFor(() => {
      const llamadas = ctrl.llamadasDe("listar_productos_catalogo");
      expect(
        llamadas.some((l) => l.args?.["busqueda"] === "zapatos" && l.args?.["limite"] === 40),
      ).toBe(true);
    });

    fireEvent.click(await screen.findByRole("option", { name: /Zapatos de cuero 42/i }));

    await waitFor(() => expect(screen.getByLabelText(/Costo unit\./i)).toHaveValue("26000,00"));
  });

  it("DrawerProveedor valida CUIT/email y preserva nota, saldo y activo al editar", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_proveedores: () => [PROVEEDOR_MOCK],
        listar_compras: () => [],
        listar_productos_catalogo: () => ({ items: [], total: 0, offset: 0, limite: 40 }),
        guardar_proveedor: (args) => args?.["entrada"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCompras />
      </ProveedorSesion>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Proveedores/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Editar Distribuidora Norte/i }));

    const dlg = await screen.findByRole("dialog", { name: /Editar proveedor #4/i });
    const q = within(dlg);

    // CUIT inválido bloquea el guardado.
    const inputCuit = q.getByLabelText(/CUIT/i);
    fireEvent.change(inputCuit, { target: { value: "20-12345678-0" } });
    fireEvent.click(q.getByRole("button", { name: /Guardar cambios/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/CUIT/i);
    expect(ctrl.llamadasDe("guardar_proveedor")).toHaveLength(0);

    // Restaurar CUIT válido y guardar verificando que preserva nota, saldo y activo=false.
    fireEvent.change(inputCuit, { target: { value: "30-71122334-3" } });
    fireEvent.change(q.getByLabelText(/Teléfono/i), { target: { value: "11-5555-9999" } });
    fireEvent.click(q.getByRole("button", { name: /Guardar cambios/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_proveedor")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_proveedor")[0]?.args).toMatchObject({
      entrada: {
        id: 4,
        nombre: "Distribuidora Norte",
        telefono: "11-5555-9999",
        nota: "Entrega los martes por la mañana",
        saldo_centavos: 125_000,
        activo: false,
      },
    });
  });

  it("permite saldar deuda desde caja física, refresca el saldo y advierte si la compra tiene borrador", async () => {
    let saldoActual = 125_000;
    const ctrl = instalarMockTauri(
      {
        listar_proveedores: () => [{ ...PROVEEDOR_MOCK, saldo_centavos: saldoActual }],
        listar_compras: () => [],
        listar_productos_catalogo: () => ({ items: [], total: 0, offset: 0, limite: 40 }),
        listar_movimientos_proveedor: () => [],
        registrar_pago_proveedor: () => {
          saldoActual = 0;
          return 1;
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCompras />
      </ProveedorSesion>,
    );

    // Marcar formulario de compra como sucio y cambiar de pestaña.
    fireEvent.change(screen.getByLabelText(/N° comprobante/i), { target: { value: "A-0001-9" } });
    fireEvent.click(screen.getByRole("tab", { name: /Proveedores/i }));
    const dlgTab = await screen.findByRole("dialog", { name: /Compra en curso sin registrar/i });
    fireEvent.click(within(dlgTab).getByRole("button", { name: /Cambiar de pestaña/i }));

    fireEvent.click(await screen.findByRole("button", { name: /Ver cta\. cte\./i }));
    const drawer = await screen.findByRole("dialog", { name: /Cuenta corriente — Distribuidora Norte/i });
    expect(drawer).toHaveTextContent("$1.250,00");

    fireEvent.click(screen.getByRole("button", { name: /Saldar Distribuidora Norte/i }));
    const dlgSaldar = await screen.findByRole("dialog", { name: /Saldar deuda de Distribuidora Norte/i });
    fireEvent.click(within(dlgSaldar).getByRole("switch", { name: /Registrar egreso en caja física/i }));
    fireEvent.click(within(dlgSaldar).getByRole("button", { name: /Confirmar pago/i }));

    await waitFor(() => expect(ctrl.llamadasDe("registrar_pago_proveedor")).toHaveLength(1));
    expect(ctrl.llamadasDe("registrar_pago_proveedor")[0]?.args).toMatchObject({
      proveedorId: 4,
      montoCentavos: 125_000,
      pagadoDeCaja: true,
    });
    await waitFor(() => expect(drawer).toHaveTextContent("$0,00"));
  });

  it("no pisa costos ni envía actualizar_costo sin catalog.see_cost y permite actualizar precio de venta real", async () => {
    const sesionSinCosto = {
      ...SESION_ADMIN_MOCK,
      permisos: SESION_ADMIN_MOCK.permisos.filter((p) => p !== "catalog.see_cost"),
    };
    const ctrl = instalarMockTauri(
      {
        listar_proveedores: () => [PROVEEDOR_MOCK],
        listar_compras: () => [],
        listar_productos_catalogo: () => ({
          items: [
            {
              id: 77,
              sku: "BEB-77",
              nombre: "Jugo Naranja",
              variante: "",
              marca: "",
              ubicacion: "",
              categoria_id: null,
              categoria_nombre: "",
              proveedor_id: 4,
              proveedor_nombre: "Distribuidora Norte",
              unidad_id: 1,
              unidad_codigo: "un",
              alicuota_iva_id: 1,
              alicuota_iva_bps: 2100,
              costo_centavos: null,
              precio_centavos: 100_000,
              stock_milli: 5_000,
              stock_min_milli: 0,
              stock_obj_milli: 0,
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
          limite: 40,
        }),
        registrar_compra: (args) => ({
          id: 50,
          fecha: "2026-12-28",
          proveedor_id: 4,
          proveedor_nombre: "Distribuidora Norte",
          nro_comprobante: "",
          total_centavos: 80_000,
          pagado_de_caja: false,
          nota: "",
          alertas_suba_costo: [],
          ...(args?.["entrada"] ? {} : {}),
        }),
      },
      { sesion: sesionSinCosto },
    );

    render(
      <ProveedorSesion sesion={sesionSinCosto}>
        <PanelCompras />
      </ProveedorSesion>,
    );

    fireEvent.click(screen.getByLabelText(/Actualizar precio de venta/i));
    const checkCosto = screen.getByLabelText(/Actualizar costo en catálogo/i);
    expect(checkCosto).toBeDisabled();
    expect(checkCosto).not.toBeChecked();

    const combo = screen.getByRole("combobox", { name: /^Producto$/i });
    fireEvent.focus(combo);
    fireEvent.click(await screen.findByRole("option", { name: /Jugo Naranja/i }));
    fireEvent.change(screen.getByLabelText(/Costo unit\./i), { target: { value: "800" } });
    fireEvent.change(screen.getByLabelText(/Nuevo precio de venta para este renglón/i), {
      target: { value: "1250" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Agregar$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Registrar compra \(1\)/i }));

    await waitFor(() => expect(ctrl.llamadasDe("registrar_compra")).toHaveLength(1));
    expect(ctrl.llamadasDe("registrar_compra")[0]?.args).toMatchObject({
      entrada: {
        actualizar_costo: false,
        actualizar_precio_venta: true,
        items: [
          {
            producto_id: 77,
            costo_unit_centavos: 80_000,
            nuevo_precio_venta_centavos: 125_000,
          },
        ],
      },
    });
  });
});
