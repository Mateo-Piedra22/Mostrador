import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabCobrosHistorial } from "./TabCobrosHistorial";
import type { CobroDigital } from "../../lib/arca";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const { toastSuccessMock, toastErrorMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

const COBROS: CobroDigital[] = [
  {
    id: 10,
    proveedor: "mercadopago_qr",
    external_reference: "VTA-10",
    order_id: "ord-10",
    venta_id: 10,
    monto_centavos: 450_000,
    estado: "pendiente",
    qr_payload: "000201010212",
    qr_geometria: { size: 21, rects: [{ x: 0, y: 0, w: 5, h: 1 }] },
    intentos: 1,
    ultimo_error: "",
    expira_en: null,
    creado_en: "2026-12-28 10:00",
    actualizado_en: "2026-12-28 10:00",
  },
  {
    id: 11,
    proveedor: "transferencia_3_0",
    external_reference: "VTA-11",
    order_id: "",
    venta_id: 11,
    monto_centavos: 120_000,
    estado: "aprobado",
    qr_payload: "",
    qr_geometria: null,
    intentos: 1,
    ultimo_error: "",
    expira_en: null,
    creado_en: "2026-12-28 09:30",
    actualizado_en: "2026-12-28 09:31",
  },
];

beforeEach(() => {
  instalarPolyfillDialog();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("TabCobrosHistorial", () => {
  it("muestra estado vacío y ejecuta recarga bloqueando doble clic", async () => {
    let resolverRecarga: (() => void) | undefined;
    const onRecargar = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolverRecarga = resolve;
        }),
    );

    render(
      <TabCobrosHistorial historialCobros={[]} onRecargar={onRecargar} onVerQr={vi.fn()} />,
    );
    expect(screen.getByText(/Todavía no hay cobros digitales registrados/i)).toBeInTheDocument();

    const btnActualizar = screen.getByRole("button", { name: /Actualizar/i });
    fireEvent.click(btnActualizar);
    expect(await screen.findByRole("button", { name: /Actualizando…/i })).toBeDisabled();
    resolverRecarga?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Actualizar/i })).toBeEnabled(),
    );
    expect(onRecargar).toHaveBeenCalledTimes(1);
  });

  it("consulta estado, abre modal QR y reporta errores IPC al consultar y cancelar", async () => {
    const onRecargar = vi.fn().mockResolvedValue(undefined);
    const onVerQr = vi.fn();
    let fallarConsulta = false;
    let fallarCancelacion = true;

    const ctrl = instalarMockTauri(
      {
        consultar_estado_cobro_digital: () => {
          if (fallarConsulta) {
            throw errorMostrador("IO", "Sin respuesta de Mercado Pago.");
          }
          return { ...COBROS[0], estado: "pendiente" };
        },
        cancelar_cobro_digital: () => {
          if (fallarCancelacion) {
            throw errorMostrador("IO", "No se pudo anular la orden remota.");
          }
          return { ...COBROS[0], estado: "cancelado" };
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <TabCobrosHistorial
        historialCobros={COBROS}
        onRecargar={onRecargar}
        onVerQr={onVerQr}
      />,
    );

    // Solo el pendiente expone Consultar / Cancelar.
    expect(screen.getAllByRole("button", { name: /^Consultar$/i })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Cancelar cobro/i })).toHaveLength(1);

    // Ver QR.
    fireEvent.click(screen.getByRole("button", { name: /Ver QR VTA-10/i }));
    expect(onVerQr).toHaveBeenCalledWith({
      titulo: "QR VTA-10",
      payload: "000201010212",
      geo: COBROS[0]?.qr_geometria,
    });

    // Consulta exitosa.
    fireEvent.click(screen.getByRole("button", { name: /^Consultar$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("consultar_estado_cobro_digital")).toHaveLength(1));
    expect(onRecargar).toHaveBeenCalledTimes(1);

    // Consulta fallida muestra toast de error.
    fallarConsulta = true;
    fireEvent.click(screen.getByRole("button", { name: /^Consultar$/i }));
    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Sin respuesta de Mercado Pago.",
        expect.any(Object),
      ),
    );

    // Cancelar fallido y luego exitoso.
    fireEvent.click(screen.getByRole("button", { name: /Cancelar cobro VTA-10/i }));
    const dlg = await screen.findByRole("dialog", { name: /Cancelar cobro VTA-10/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Cancelar cobro/i }));
    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "No se pudo anular la orden remota.",
        expect.any(Object),
      ),
    );

    fallarCancelacion = false;
    fireEvent.click(within(dlg).getByRole("button", { name: /Cancelar cobro/i }));
    await waitFor(() =>
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "Cobro VTA-10 cancelado.",
        expect.any(Object),
      ),
    );
  });
});
