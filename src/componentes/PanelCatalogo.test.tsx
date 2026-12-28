import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanelCatalogo } from "./PanelCatalogo";
import { PanelCompras } from "./PanelCompras";
import { ProveedorSesion } from "../lib/ContextoSesion";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

describe("PanelCatalogo y PanelCompras", () => {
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
        obtener_config_balanza: () => ({
          habilitada: true,
          prefijo_peso: "20",
          prefijo_precio: "21",
          largo_codigo: 5,
          largo_valor: 5,
          decimales_peso: 3,
          decimales_precio: 2,
        }),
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

  it("renderiza compras y proveedores sin errores", async () => {
    render(<PanelCompras />);
    expect(screen.getByRole("heading", { name: /Compras y Proveedores/i })).toBeInTheDocument();
    expect(await screen.findByText(/Proveedores y saldo en cuenta corriente/i)).toBeInTheDocument();
  });
});
