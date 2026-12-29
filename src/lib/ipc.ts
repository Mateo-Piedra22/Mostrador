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
export const TIMEOUT_IPC_DEFAULT_MS = 30_000;
export const TIMEOUT_IPC_LARGO_MS = 120_000;

/** Comandos de red, respaldo, impresión o actualización que requieren ventana extendida (0 = sin límite). */
const TIMEOUTS_IPC_POR_COMANDO: Record<string, number> = {
  instalar_actualizacion: 0,
  verificar_actualizacion: TIMEOUT_IPC_LARGO_MS,
  crear_respaldo_comprimido: TIMEOUT_IPC_LARGO_MS,
  restaurar_respaldo: TIMEOUT_IPC_LARGO_MS,
  cerrar_turno: TIMEOUT_IPC_LARGO_MS,
  exportar_diagnostico_soporte: TIMEOUT_IPC_LARGO_MS,
  procesar_cola_arca: TIMEOUT_IPC_LARGO_MS,
  reintentar_item_arca: TIMEOUT_IPC_LARGO_MS,
  crear_orden_mercadopago_qr: TIMEOUT_IPC_LARGO_MS,
  crear_intencion_mercadopago_point: TIMEOUT_IPC_LARGO_MS,
  consultar_estado_cobro_digital: TIMEOUT_IPC_LARGO_MS,
  cancelar_cobro_digital: TIMEOUT_IPC_LARGO_MS,
  imprimir_ticket_prueba: TIMEOUT_IPC_LARGO_MS,
  imprimir_venta_ticket: TIMEOUT_IPC_LARGO_MS,
  imprimir_reporte_z: TIMEOUT_IPC_LARGO_MS,
  abrir_cajon_dinero: TIMEOUT_IPC_LARGO_MS,
  importar_productos_csv: TIMEOUT_IPC_LARGO_MS,
};

export interface ErrorMostradorPayload {
  codigo: string;
  mensaje: string;
}

type ManejadorSesionInvalida = (
  codigo: "NO_AUTENTICADO" | "SESION_EXPIRADA",
  mensaje: string,
) => void;

let manejadorSesionInvalida: ManejadorSesionInvalida | null = null;
let sesionInvalidaNotificada = false;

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
  sesionInvalidaNotificada = false;
  window.sessionStorage.setItem(CLAVE_TOKEN_SESION, token);
}

export function limpiarTokenSesion(): void {
  if (typeof window === "undefined") return;
  sesionInvalidaNotificada = false;
  window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
}

/** Registra el callback global para abrir el modal de re-autenticación ante sesión inválida. */
export function registrarManejadorSesionInvalida(cb: ManejadorSesionInvalida | null): void {
  manejadorSesionInvalida = cb;
  sesionInvalidaNotificada = false;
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
  /** Tiempo máximo de espera en milisegundos (`0` deshabilita el límite). */
  timeoutMs?: number;
}

function invocarConTimeout<T>(
  promesa: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  if (timeoutMs <= 0) return promesa;
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      const errorTimeout: ErrorMostradorPayload = {
        codigo: "TIMEOUT",
        mensaje:
          "La operación tardó demasiado y se canceló la espera. Verificá si se completó antes de reintentar.",
      };
      reject(errorTimeout);
    }, timeoutMs);
    promesa.then(
      (valor) => {
        globalThis.clearTimeout(timer);
        resolve(valor);
      },
      (err: unknown) => {
        globalThis.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Invoca un comando Tauri con guard de entorno, timeout y manejo uniforme de errores/sesión.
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
  const timeoutMs =
    opciones?.timeoutMs ?? TIMEOUTS_IPC_POR_COMANDO[comando] ?? TIMEOUT_IPC_DEFAULT_MS;
  try {
    return await invocarConTimeout(invoke<T>(comando, args), timeoutMs);
  } catch (err) {
    if (
      !opciones?.silenciarSesionInvalida &&
      esErrorMostrador(err) &&
      (err.codigo === "NO_AUTENTICADO" || err.codigo === "SESION_EXPIRADA") &&
      manejadorSesionInvalida &&
      !sesionInvalidaNotificada
    ) {
      sesionInvalidaNotificada = true;
      manejadorSesionInvalida(err.codigo, err.mensaje);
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
