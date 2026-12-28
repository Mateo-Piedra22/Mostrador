import { afterEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import {
  EVENTO_ESCANER_EXPIRADO,
  mensajePorMotivoDetencion,
  suscribirEventosEscanerMovil,
} from "./escaner_movil";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

afterEach(() => {
  vi.mocked(listen).mockReset();
  limpiarMockTauri();
});

describe("lib/escaner_movil (R3)", () => {
  it("traduce todos los motivos canónicos de detención en español claro", () => {
    expect(mensajePorMotivoDetencion("ttl_expirado")).toMatch(/venció/i);
    expect(mensajePorMotivoDetencion("sesion_cerrada")).toMatch(/cerrar la sesión/i);
    expect(mensajePorMotivoDetencion("respaldo_restaurado")).toMatch(/respaldo/i);
    expect(mensajePorMotivoDetencion("actualizacion")).toMatch(/actualización/i);
    expect(mensajePorMotivoDetencion("manual")).toMatch(/manualmente/i);
    expect(mensajePorMotivoDetencion("manual", "Mensaje del servidor.")).toBe(
      "Mensaje del servidor.",
    );
  });

  it("propaga y registra errores de suscripción en lugar de tragarlos silenciosamente", async () => {
    const ctrl = instalarMockTauri(
      { registrar_error_front: () => undefined },
      { sesion: SESION_ADMIN_MOCK },
    );
    const falla = new Error("Puente de eventos bloqueado");
    vi.mocked(listen).mockRejectedValue(falla);
    const onError = vi.fn();

    const limpiar = await suscribirEventosEscanerMovil({
      onExpirado: vi.fn(),
      onError,
    });

    expect(onError).toHaveBeenCalledWith(falla);
    expect(ctrl.llamadasDe("registrar_error_front")).toHaveLength(1);
    expect(ctrl.llamadasDe("registrar_error_front")[0]?.args).toMatchObject({
      codigo: "ESCANER_EVENTOS_ERROR",
      mensaje: "Puente de eventos bloqueado",
      modulo: "escaner_movil",
    });
    expect(vi.mocked(listen)).toHaveBeenCalledWith(EVENTO_ESCANER_EXPIRADO, expect.any(Function));
    limpiar();
  });
});
