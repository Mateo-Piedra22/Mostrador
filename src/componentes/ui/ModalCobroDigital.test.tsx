import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalCobroDigital } from "./ModalCobroDigital";
import type { CobroDigital } from "../../lib/arca";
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

const GEO_QR = {
  size: 21,
  rects: [{ x: 0, y: 0, w: 7, h: 1 }],
};

function crearCobro(parcial: Partial<CobroDigital> = {}): CobroDigital {
  return {
    id: 55,
    proveedor: "mercadopago_qr",
    external_reference: "MP-POS-55",
    order_id: "ORD-55",
    venta_id: null,
    monto_centavos: 450000,
    estado: "pendiente",
    qr_payload: "000201TEST",
    qr_geometria: GEO_QR,
    intentos: 0,
    ultimo_error: "",
    expira_en: null,
    creado_en: "2026-12-28 12:00:00",
    actualizado_en: "2026-12-28 12:00:00",
    ...parcial,
  };
}

describe("ModalCobroDigital", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    instalarPolyfillDialog();
  });

  afterEach(() => {
    vi.useRealTimers();
    limpiarMockTauri();
  });

  it("bloquea cobro con monto <= 0 sin tramoMixto, oculta QR y no inicia polling", async () => {
    const ctrl = instalarMockTauri(
      {
        consultar_estado_cobro_digital: () => crearCobro({ estado: "aprobado" }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const onAprobado = vi.fn();
    render(
      <ModalCobroDigital
        abierto
        titulo="Cobro digital"
        montoCentavos={0}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={crearCobro({ monto_centavos: 0 })}
        onAprobado={onAprobado}
        onCerrar={() => {}}
      />,
    );

    expect(await screen.findByText("Importe inválido")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Código QR para cobrar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancelar cobro/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Verificar ahora/i })).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(6500);
    });

    expect(ctrl.llamadasDe("consultar_estado_cobro_digital")).toHaveLength(0);
    expect(onAprobado).not.toHaveBeenCalled();
  });

  it("muestra aviso honesto cuando un tramo de pago mixto está vacío", async () => {
    instalarMockTauri({}, { sesion: SESION_ADMIN_MOCK });

    render(
      <ModalCobroDigital
        abierto
        titulo="Cobro con Mercado Pago QR"
        montoCentavos={0}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={null}
        tramoMixto
        onCerrar={() => {}}
      />,
    );

    expect(await screen.findByText("Importe del tramo inválido")).toBeInTheDocument();
    expect(
      screen.getByText(/no se utiliza el total neto de la venta/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Código QR para cobrar/i })).not.toBeInTheDocument();
  });

  it("bloquea montos negativos o NaN", async () => {
    instalarMockTauri({}, { sesion: SESION_ADMIN_MOCK });
    const { rerender } = render(
      <ModalCobroDigital
        abierto
        titulo="Cobro digital"
        montoCentavos={-500}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={null}
        onCerrar={() => {}}
      />,
    );
    expect(await screen.findByText("Importe inválido")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Código QR para cobrar/i })).not.toBeInTheDocument();

    rerender(
      <ModalCobroDigital
        abierto
        titulo="Cobro digital"
        montoCentavos={Number.NaN}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={null}
        onCerrar={() => {}}
      />,
    );
    expect(await screen.findByText("Importe inválido")).toBeInTheDocument();
  });

  it("muestra error real de red en polling, cuenta reintentos y permite reintentar consulta", async () => {
    let llamadas = 0;
    const ctrl = instalarMockTauri(
      {
        consultar_estado_cobro_digital: () => {
          llamadas += 1;
          if (llamadas <= 2) {
            throw new Error("Tiempo de espera agotado con Mercado Pago");
          }
          return crearCobro({ estado: "aprobado" });
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const onAprobado = vi.fn();
    render(
      <ModalCobroDigital
        abierto
        titulo="Cobro con Mercado Pago QR"
        montoCentavos={450000}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={crearCobro()}
        onAprobado={onAprobado}
        onCerrar={() => {}}
      />,
    );

    expect(screen.getByText("Pendiente")).toBeInTheDocument();

    // Primer fallo automático de polling
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });

    expect(await screen.findByText("Pendiente (sin conexión)")).toBeInTheDocument();
    expect(
      screen.getByText(/Tiempo de espera agotado con Mercado Pago/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Reintentos fallidos:/i)).toHaveTextContent("Reintentos fallidos: 1");

    // Segundo fallo manual mediante "Reintentar consulta"
    fireEvent.click(screen.getByRole("button", { name: /Reintentar consulta/i }));
    await waitFor(() =>
      expect(screen.getByText(/Reintentos fallidos:/i)).toHaveTextContent("Reintentos fallidos: 2"),
    );

    // Tercer intento exitoso aprueba el cobro una sola vez
    fireEvent.click(screen.getByRole("button", { name: /Reintentar consulta/i }));
    await waitFor(() => expect(onAprobado).toHaveBeenCalledTimes(1));
    expect(ctrl.llamadasDe("consultar_estado_cobro_digital")).toHaveLength(3);
  });

  it("pide confirmación antes de cerrar un cobro pendiente con X, Cerrar o Escape", async () => {
    const ctrl = instalarMockTauri(
      {
        cancelar_cobro_digital: () => crearCobro({ estado: "cancelado" }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const onCerrar = vi.fn();
    render(
      <ModalCobroDigital
        abierto
        titulo="Cobro con Mercado Pago QR"
        montoCentavos={450000}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={crearCobro()}
        onCerrar={onCerrar}
      />,
    );

    // Cerrar con X no cierra silenciosamente
    fireEvent.click(screen.getByRole("button", { name: /Cerrar cobro digital/i }));
    const confirm1 = await screen.findByRole("dialog", { name: /Hay un cobro pendiente/i });
    expect(onCerrar).not.toHaveBeenCalled();

    // Seguir esperando mantiene el modal abierto
    fireEvent.click(within(confirm1).getByRole("button", { name: /Seguir esperando/i }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Hay un cobro pendiente/i })).not.toBeInTheDocument(),
    );
    expect(onCerrar).not.toHaveBeenCalled();

    // Escape abre confirmación; un segundo Escape cierra solo la confirmación y mantiene abierto el cobro
    fireEvent.keyDown(document, { key: "Escape" });
    await screen.findByRole("dialog", { name: /Hay un cobro pendiente/i });
    expect(onCerrar).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Hay un cobro pendiente/i })).not.toBeInTheDocument(),
    );
    expect(onCerrar).not.toHaveBeenCalled();

    // Evento cancel nativo del <dialog> también abre confirmación sin cerrar silenciosamente
    const dialogPrincipal = screen.getByRole("dialog", { name: /Cobro con Mercado Pago QR/i });
    const cancelEv = new Event("cancel", { cancelable: true });
    act(() => {
      dialogPrincipal.dispatchEvent(cancelEv);
    });
    expect(cancelEv.defaultPrevented).toBe(true);
    const confirm2 = await screen.findByRole("dialog", { name: /Hay un cobro pendiente/i });
    expect(onCerrar).not.toHaveBeenCalled();
    fireEvent.click(within(confirm2).getByRole("button", { name: /Cancelar cobro y cerrar/i }));
    await waitFor(() => expect(ctrl.llamadasDe("cancelar_cobro_digital")).toHaveLength(1));
    expect(ctrl.llamadasDe("cancelar_cobro_digital")[0]?.args).toEqual({
      token: "token-mock-prueba",
      cobroId: 55,
    });
    await waitFor(() => expect(onCerrar).toHaveBeenCalledTimes(1));
  });

  it("si falla cancelarCobroDigital mantiene el modal abierto y ofrece salida explícita", async () => {
    instalarMockTauri(
      {
        cancelar_cobro_digital: () => {
          throw new Error("Sin conexión con el servidor");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const onCerrar = vi.fn();
    render(
      <ModalCobroDigital
        abierto
        titulo="Cobro con Mercado Pago QR"
        montoCentavos={450000}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={crearCobro()}
        onCerrar={onCerrar}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Cerrar$/i }));
    const confirm = await screen.findByRole("dialog", { name: /Hay un cobro pendiente/i });
    fireEvent.click(within(confirm).getByRole("button", { name: /Cancelar cobro y cerrar/i }));

    expect(await screen.findByText(/No se pudo cancelar la orden/i)).toBeInTheDocument();
    expect(screen.getByText(/Sin conexión con el servidor/i)).toBeInTheDocument();
    expect(onCerrar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Cerrar igual \(queda pendiente\)/i }));
    expect(onCerrar).toHaveBeenCalledTimes(1);
  });

  it("cierra directamente sin confirmar cuando no hay cobro activo o ya está aprobado", () => {
    instalarMockTauri({}, { sesion: SESION_ADMIN_MOCK });
    const onCerrar = vi.fn();

    const { rerender } = render(
      <ModalCobroDigital
        abierto
        titulo="Cobro con QR Transferencias 3.0"
        montoCentavos={450000}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={null}
        onCerrar={onCerrar}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Cerrar$/i }));
    expect(onCerrar).toHaveBeenCalledTimes(1);

    rerender(
      <ModalCobroDigital
        abierto
        titulo="Cobro con Mercado Pago QR"
        montoCentavos={450000}
        payload="000201TEST"
        geometria={GEO_QR}
        cobroInicial={crearCobro({ estado: "aprobado" })}
        onCerrar={onCerrar}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Continuar/i }));
    expect(onCerrar).toHaveBeenCalledTimes(2);
  });
});
