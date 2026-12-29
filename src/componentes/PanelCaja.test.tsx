import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { ProveedorSesion } from "../lib/ContextoSesion";
import type { DenominacionEfectivo, TurnoCaja } from "../lib/transacciones";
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

const DENOMS: DenominacionEfectivo[] = [
  { id: 1, valor_centavos: 1_000_000, etiqueta: "$10.000", orden: 1, activa: true },
  { id: 2, valor_centavos: 100_000, etiqueta: "$1.000", orden: 2, activa: true },
];

function crearTurno(esperado: number | null): TurnoCaja {
  return {
    id: 12,
    caja_id: 1,
    usuario_nombre: "Admin Test",
    abierto_en: "2026-12-28 08:00",
    cerrado_en: null,
    fondo_inicial_centavos: 5_000_000,
    esperado_centavos: esperado,
    contado_centavos: 0,
    diferencia_centavos: null,
    arqueo_denominaciones_json: "[]",
    nota_apertura: "",
    nota_cierre: "",
    abierto: true,
    totales: {
      cantidad_ventas: 2,
      cantidad_anuladas: 0,
      por_medio: [],
      ventas_efectivo_centavos: esperado === null ? null : 2_000_000,
      ingresos_centavos: esperado === null ? null : 0,
      cobros_fiado_centavos: esperado === null ? null : 0,
      egresos_centavos: esperado === null ? null : 0,
      esperado_visible_centavos: esperado,
    },
    movimientos: [],
  };
}

describe("PanelCaja (separación billetes vs manual, subtotales y diferencia en vivo)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("muestra subtotal por billete, diferencia en vivo y separa el modo manual sin mezclar", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => crearTurno(7_000_000),
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
        cerrar_turno: () => ({ ...crearTurno(7_000_000), abierto: false, contado_centavos: 6_500_000 }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    const inputDiezMil = await screen.findByLabelText(/Cantidad de billetes \$10\.000/i);
    fireEvent.change(inputDiezMil, { target: { value: "6" } });
    // Subtotal del billete: 6 * $10.000 = $60.000,00; diferencia: -$10.000,00
    expect(screen.getAllByText("$60.000,00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Faltante -\$10\.000,00/i)).toBeInTheDocument();

    // Cambiar a importe manual limpia los billetes y no los envía al backend.
    fireEvent.click(screen.getByRole("button", { name: /Importe manual/i }));
    fireEvent.change(screen.getByLabelText(/Contado manual/i), { target: { value: "65000" } });
    expect(screen.getByText(/Faltante -\$5\.000,00/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cerrar turno y generar Reporte Z/i }));
    const dlg = await screen.findByRole("dialog", { name: /Cerrar turno #12/i });
    const btnConfirmar = within(dlg).getByRole("button", { name: /Confirmar cierre/i });
    expect(btnConfirmar.className).not.toContain("btn-peligro");
    fireEvent.click(btnConfirmar);

    await waitFor(() => expect(ctrl.llamadasDe("cerrar_turno")).toHaveLength(1));
    expect(ctrl.llamadasDe("cerrar_turno")[0]?.args).toMatchObject({
      entrada: {
        contado_centavos: 6_500_000,
        denominaciones: [],
      },
    });
  });

  it("oculta la diferencia en vivo cuando el turno es de arqueo ciego", async () => {
    instalarMockTauri(
      {
        obtener_turno_activo: () => crearTurno(null),
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    expect(await screen.findByText(/Diferencia en vivo/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Oculto \(arqueo ciego\)/i).length).toBeGreaterThanOrEqual(1);
  });
});
