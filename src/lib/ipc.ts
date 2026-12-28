/**
 * Capa única (SSOT) de comunicación IPC con Tauri v2.
 *
 * - Evita crashes cuando la interfaz corre en navegador sin runtime Tauri.
 * - Centraliza el token de sesión en `sessionStorage`.
 * - Normaliza errores tipados `{ codigo, mensaje }` provenientes de Rust.
 * - Notifica expiración/revocación de sesión para re-autenticar sin desmontar la vista.
 */

import { invoke } from "@tauri-apps/api/core";

export const CLAVE_TOKEN_SESION = "mostrador_token_sesion";

export interface ErrorMostradorPayload {
  codigo: string;
  mensaje: string;
}

type ManejadorSesionInvalida = (
  codigo: "NO_AUTENTICADO" | "SESION_EXPIRADA",
  mensaje: string,
) => void;

let manejadorSesionInvalida: ManejadorSesionInvalida | null = null;

/** Detecta si la app corre dentro del runtime nativo de Tauri v2. */
export function enEntornoTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function obtenerTokenSesion(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(CLAVE_TOKEN_SESION);
}

export function guardarTokenSesion(token: string): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(CLAVE_TOKEN_SESION, token);
}

export function limpiarTokenSesion(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
}

/** Registra el callback global para abrir el modal de re-autenticación ante sesión inválida. */
export function registrarManejadorSesionInvalida(cb: ManejadorSesionInvalida | null): void {
  manejadorSesionInvalida = cb;
}

/** Verifica si un valor desconocido tiene la forma `{ codigo, mensaje }` de `ErrorMostrador`. */
export function esErrorMostrador(err: unknown): err is ErrorMostradorPayload {
  return (
    typeof err === "object" &&
    err !== null &&
    "codigo" in err &&
    "mensaje" in err &&
    typeof (err as { codigo: unknown }).codigo === "string" &&
    typeof (err as { mensaje: unknown }).mensaje === "string"
  );
}

/** Extrae el mensaje real en español desde un error IPC `{ codigo, mensaje }`, `Error` o texto. */
export function extraerMensajeError(err: unknown, respaldo: string): string {
  if (esErrorMostrador(err) && err.mensaje.trim()) {
    return err.mensaje;
  }
  if (err && typeof err === "object" && "mensaje" in err) {
    const m = String((err as { mensaje: unknown }).mensaje ?? "").trim();
    if (m) return m;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return respaldo;
}

export interface OpcionesInvocar {
  /** Si es `true`, omite el disparador global de re-autenticación (útil en arranque/login). */
  silenciarSesionInvalida?: boolean;
}

/**
 * Invoca un comando Tauri con guard de entorno y manejo uniforme de errores/sesión.
 */
export async function invocarSeguro<T>(
  comando: string,
  args?: Record<string, unknown>,
  opciones?: OpcionesInvocar,
): Promise<T> {
  if (!enEntornoTauri()) {
    const errorSinRuntime: ErrorMostradorPayload = {
      codigo: "SIN_RUNTIME",
      mensaje: "Esta acción requiere ejecutar Mostrador como aplicación de escritorio.",
    };
    throw errorSinRuntime;
  }
  try {
    return await invoke<T>(comando, args);
  } catch (err) {
    if (
      !opciones?.silenciarSesionInvalida &&
      esErrorMostrador(err) &&
      (err.codigo === "NO_AUTENTICADO" || err.codigo === "SESION_EXPIRADA")
    ) {
      manejadorSesionInvalida?.(err.codigo, err.mensaje);
    }
    if (comando !== "registrar_error_front" && !esErrorMostrador(err)) {
      const mensaje = extraerMensajeError(
        err,
        "Error inesperado en la comunicación con el backend.",
      );
      const stack = err instanceof Error && err.stack ? err.stack.slice(0, 4000) : null;
      void invoke("registrar_error_front", {
        token: obtenerTokenSesion(),
        codigo: "IPC_ERROR",
        mensaje,
        stack,
        modulo: "ipc",
      }).catch(() => {
        // Best-effort: si falla el propio registro no se reintenta ni se altera el error original.
      });
    }
    throw err;
  }
}
