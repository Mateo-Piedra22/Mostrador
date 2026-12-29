import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModalAltaRapidaPos } from "./ModalAltaRapidaPos";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

describe("ModalAltaRapidaPos", () => {
  afterEach(() => {
    limpiarMockTauri();
  });

  it("usa form noValidate, valida inline, incluye categoría/IVA/controla_stock y footer fuera del scroll", async () => {
    const onCreado = vi.fn();
    const onCerrar = vi.fn();
    const ctrl = instalarMockTauri(
      {
        guardar_producto: (args) => {
          const ent = args?.entrada as Record<string, unknown>;
          return {
            producto: {
              id: 42,
              sku: ent["sku"],
              nombre: ent["nombre"],
              variante: "",
              unidad_codigo: "u.",
              precio_centavos: ent["precio_centavos"],
              costo_centavos: null,
              stock_milli: ent["stock_milli"],
              controla_stock: ent["controla_stock"],
              alicuota_iva_bps: 1050,
              favorito: false,
              categoria_id: ent["categoria_id"],
              categoria_nombre: "Almacén",
              stock_min_milli: 0,
              es_combo: false,
              es_pesable: false,
            },
            codigos: [],
            variantes: [],
            lotes: [],
            combo_componentes: [],
          };
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ModalAltaRapidaPos
        codigo="7791234567890"
        categorias={[{ id: 5, nombre: "Almacén", color: "var(--cat-1)", orden: 1, activa: true }]}
        alicuotasIva={[
          { id: 1, codigo_arca: 5, nombre: "IVA 21%", tasa_bps: 2100, predeterminada: true, activa: true },
          { id: 2, codigo_arca: 4, nombre: "IVA 10,5%", tasa_bps: 1050, predeterminada: false, activa: true },
        ]}
        onCerrar={onCerrar}
        onCreado={onCreado}
      />,
    );

    const dlg = await screen.findByRole("dialog", { name: /Alta rápida de producto/i });
    const form = dlg.querySelector("form");
    expect(form).toHaveAttribute("novalidate");

    const body = dlg.querySelector(".modal-body");
    const foot = dlg.querySelector(".modal-foot");
    expect(body).not.toBeNull();
    expect(foot).not.toBeNull();
    // El footer debe estar fuera del área scrollable .modal-body.
    expect(body?.contains(foot ?? null)).toBe(false);

    // Enviar vacío dispara validaciones inline.
    fireEvent.click(screen.getByRole("button", { name: /Crear y agregar/i }));
    expect(await screen.findByText(/Ingresá un nombre para el producto/i)).toBeInTheDocument();
    expect(screen.getByText(/Ingresá un precio de venta mayor a cero/i)).toBeInTheDocument();

    // Completar campos incluyendo categoría, IVA y desactivar controla_stock.
    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: "Pan lactal" } });
    fireEvent.change(screen.getByLabelText(/Categoría/i), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/Alícuota IVA/i), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Precio de venta/i), { target: { value: "2500" } });
    fireEvent.click(screen.getByRole("switch", { name: /Controla stock/i }));
    expect(screen.queryByLabelText(/Stock inicial/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Crear y agregar/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_producto")).toHaveLength(1));
    const entrada = (ctrl.llamadasDe("guardar_producto")[0]?.args as { entrada: Record<string, unknown> })
      .entrada;
    expect(entrada["categoria_id"]).toBe(5);
    expect(entrada["alicuota_iva_id"]).toBe(2);
    expect(entrada["controla_stock"]).toBe(false);
    expect(entrada["stock_milli"]).toBe(0);
    await waitFor(() => expect(onCreado).toHaveBeenCalledTimes(1));
    expect(onCerrar).toHaveBeenCalledTimes(1);
  });
});
