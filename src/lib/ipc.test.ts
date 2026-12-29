import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAVE_TOKEN_SESION,
  enEntornoTauri,
  esErrorMostrador,
  extraerMensajeError,
  guardarTokenSesion,
  invocarSeguro,
  limpiarTokenSesion,
  obtenerTokenSesion,
  registrarManejadorSesionInvalida,
} from "./ipc";
import {
  errorMostrador,
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

afterEach(() => {
  registrarManejadorSesionInvalida(null);
  limpiarMockTauri();
});

describe("lib/ipc (SSOT de comunicación Tauri v2)", () => {
  it("rechaza con SIN_RUNTIME sin romper cuando falta __TAURI_INTERNALS__", async () => {
    expect(enEntornoTauri()).toBe(false);
    await expect(invocarSeguro("listar_ventas")).rejects.toMatchObject({
      codigo: "SIN_RUNTIME",
      mensaje: expect.stringMatching(/aplicación de escritorio/i),
    });
  });

  it("identifica y extrae mensajes desde ErrorMostrador, Error, texto y respaldo", () => {
    const errRust = errorMostrador("VALIDACION", "SKU duplicado en catálogo.");
    expect(esErrorMostrador(errRust)).toBe(true);
    expect(esErrorMostrador(new Error("otro"))).toBe(false);
    expect(esErrorMostrador(null)).toBe(false);

    expect(extraerMensajeError(errRust, "Respaldo")).toBe("SKU duplicado en catálogo.");
    expect(extraerMensajeError({ mensaje: "Solo mensaje" }, "Respaldo")).toBe("Solo mensaje");
    expect(extraerMensajeError(new Error("Fallo de red"), "Respaldo")).toBe("Fallo de red");
    expect(extraerMensajeError("Texto directo", "Respaldo")).toBe("Texto directo");
    expect(extraerMensajeError({ codigo: "VALIDACION", mensaje: "   " }, "Respaldo")).toBe(
      "Respaldo",
    );
    expect(extraerMensajeError(null, "Respaldo")).toBe("Respaldo");
  });

  it("gestiona el token único en sessionStorage", () => {
    expect(obtenerTokenSesion()).toBeNull();
    guardarTokenSesion("tok-123");
    expect(window.sessionStorage.getItem(CLAVE_TOKEN_SESION)).toBe("tok-123");
    expect(obtenerTokenSesion()).toBe("tok-123");
    limpiarTokenSesion();
    expect(obtenerTokenSesion()).toBeNull();
  });

  it("retorna la respuesta del comando IPC cuando corre en Tauri", async () => {
    const mock = instalarMockTauri({
      obtener_ping: () => ({ ok: true }),
    });
    expect(enEntornoTauri()).toBe(true);
    const res = await invocarSeguro<{ ok: boolean }>("obtener_ping", { id: 7 });
    expect(res).toEqual({ ok: true });
    expect(mock.llamadasDe("obtener_ping")).toEqual([
      { comando: "obtener_ping", args: { id: 7 } },
    ]);
  });

  it("dispara el manejador global ante SESION_EXPIRADA y NO_AUTENTICADO con dedup concurrente", async () => {
    const onSesionInvalida = vi.fn();
    registrarManejadorSesionInvalida(onSesionInvalida);
    const mock = instalarMockTauri({
      expirado: () => {
        throw errorMostrador("SESION_EXPIRADA", "Tu sesión venció.");
      },
      sin_auth: () => {
        throw errorMostrador("NO_AUTENTICADO", "Volvé a ingresar.");
      },
      permiso: () => {
        throw errorMostrador("PERMISO_DENEGADO", "Sin permiso.");
      },
    });

    // Dos rechazos concurrentes solo deben disparar el manejador una vez.
    const resultados = await Promise.allSettled([
      invocarSeguro("expirado"),
      invocarSeguro("sin_auth"),
    ]);
    expect(resultados[0]?.status).toBe("rejected");
    expect(resultados[1]?.status).toBe("rejected");
    expect(onSesionInvalida).toHaveBeenCalledTimes(1);
    expect(onSesionInvalida).toHaveBeenCalledWith("SESION_EXPIRADA", "Tu sesión venció.");

    // Al guardar un nuevo token o limpiar sesión se habilita volver a notificar.
    guardarTokenSesion("nuevo-token");
    await expect(invocarSeguro("sin_auth")).rejects.toMatchObject({
      codigo: "NO_AUTENTICADO",
    });
    expect(onSesionInvalida).toHaveBeenCalledTimes(2);
    expect(onSesionInvalida).toHaveBeenLastCalledWith("NO_AUTENTICADO", "Volvé a ingresar.");

    // `silenciarSesionInvalida: true` no debe abrir el modal de re-autenticación
    limpiarTokenSesion();
    onSesionInvalida.mockClear();
    await expect(
      invocarSeguro("sin_auth", undefined, { silenciarSesionInvalida: true }),
    ).rejects.toMatchObject({ codigo: "NO_AUTENTICADO" });
    expect(onSesionInvalida).not.toHaveBeenCalled();

    // Otros errores de dominio tampoco deben dispararlo
    await expect(invocarSeguro("permiso")).rejects.toMatchObject({
      codigo: "PERMISO_DENEGADO",
    });
    expect(onSesionInvalida).not.toHaveBeenCalled();
    expect(mock.llamadas()).toHaveLength(5);
  });

  it("cancela la espera con TIMEOUT cuando el comando excede timeoutMs y permite timeoutMs: 0", async () => {
    vi.useFakeTimers();
    try {
      instalarMockTauri({
        lento: () => new Promise<string>(() => {}),
        rapido_sin_limite: async () => "ok",
      });

      const promesaTimeout = invocarSeguro("lento", undefined, { timeoutMs: 200 });
      const expectativa = expect(promesaTimeout).rejects.toMatchObject({
        codigo: "TIMEOUT",
      });
      await vi.advanceTimersByTimeAsync(250);
      await expectativa;

      await expect(
        invocarSeguro("rapido_sin_limite", undefined, { timeoutMs: 0 }),
      ).resolves.toBe("ok");
    } finally {
      vi.useRealTimers();
    }
  });

  it("registra errores no tipados en registrar_error_front sin alterar el error original ni recursar", async () => {
    const errorCrudo = new Error("Fallo inesperado en bridge");
    const mock = instalarMockTauri({
      operacion_fallida: () => {
        throw errorCrudo;
      },
      registrar_error_front: () => undefined,
    });

    guardarTokenSesion("tok-ipc-err");
    await expect(invocarSeguro("operacion_fallida")).rejects.toBe(errorCrudo);

    const reportes = mock.llamadasDe("registrar_error_front");
    expect(reportes).toHaveLength(1);
    expect(reportes[0]?.args).toMatchObject({
      token: "tok-ipc-err",
      codigo: "IPC_ERROR",
      mensaje: "Fallo inesperado en bridge",
      modulo: "ipc",
    });
    expect(String(reportes[0]?.args?.["stack"] ?? "")).toContain("Fallo inesperado en bridge");

    // Si registrar_error_front falla al reportar, la rama .catch absorbe el error silenciosamente
    mock.limpiarLlamadas();
    mock.cuando("registrar_error_front", () => {
      throw new Error("Log local inaccesible");
    });
    await expect(invocarSeguro("operacion_fallida")).rejects.toBe(errorCrudo);
    expect(mock.llamadasDe("registrar_error_front")).toHaveLength(1);

    // Si registrar_error_front es el comando invocado directamente, no debe recursar
    mock.limpiarLlamadas();
    await expect(invocarSeguro("registrar_error_front")).rejects.toThrow("Log local inaccesible");
    expect(mock.llamadasDe("registrar_error_front")).toHaveLength(1);
  });
});
