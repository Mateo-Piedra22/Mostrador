import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelImpresionEtiquetas } from "./PanelImpresionEtiquetas";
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

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("PanelImpresionEtiquetas", () => {
  it("pide páginas de 50 productos (sin tope hardcodeado 12) y renderiza SVG con preserveAspectRatio", async () => {
    const mock = instalarMockTauri(
      {
        listar_productos_catalogo: (args) => {
          const offset = Number(args?.["offset"] ?? 0);
          return {
            items: [
              {
                id: offset + 1,
                sku: `SKU-${offset + 1}`,
                codigo_principal: "7790001000011",
                nombre: offset === 0 ? "Yerba 1kg" : "Azúcar 1kg",
                precio_centavos: 450_000,
                stock_milli: 10_000,
                stock_min_milli: 2_000,
                unidad: "u.",
                categoria_id: null,
                categoria_nombre: "",
                activo: true,
              },
            ],
            total: 60,
            offset,
            limite: 50,
          };
        },
        generar_etiqueta_geometria: () => ({
          formato: "ean13",
          codigo_mostrado: "7790001000011",
          width: 210,
          height: 68,
          bars: [{ x: 10, y: 4, width: 2, height: 46 }],
          text: "7790001000011",
          text_x: 105,
          text_y: 63,
          font_size: 12,
          aria_label: "EAN-13 7790001000011",
        }),
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    expect(await screen.findByText("Yerba 1kg")).toBeInTheDocument();
    expect(mock.llamadasDe("listar_productos_catalogo")[0]?.args).toMatchObject({
      limite: 50,
      offset: 0,
    });
    expect(screen.getByText(/Mostrando 1 de 60 productos/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cargar más/i }));
    expect(await screen.findByText("Azúcar 1kg")).toBeInTheDocument();

    const btnAgregar = screen.getAllByRole("button", { name: /Agregar/i })[0];
    if (!btnAgregar) throw new Error("Falta botón Agregar.");
    fireEvent.click(btnAgregar);
    await waitFor(() => {
      const svgs = screen.getAllByRole("img", { name: /EAN-13 7790001000011/i });
      expect(svgs.length).toBeGreaterThanOrEqual(1);
      expect(svgs[0]).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
    });
  });
});
