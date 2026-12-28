/**
 * Utilidad compartida de pruebas Vitest para simular el runtime Tauri v2 (`invoke` + RBAC).
 *
 * Reproduce la forma exacta de error serializada por `src-tauri/src/error.rs`
 * (`{ codigo, mensaje }`) y mantiene un registro auditable de cada llamada IPC.
 */

import { CLAVE_TOKEN_SESION } from "../lib/ipc";
import type { ContextoSesion } from "../lib/seguridad";
import { esAlertaIdBackend, esAlertaIdCritica } from "../lib/soporte";

export type CodigoErrorMostrador =
  | "BASE_DATOS"
  | "VALIDACION"
  | "MONEDA"
  | "MIGRACION"
  | "ACTUALIZADOR"
  | "NO_ENCONTRADO"
  | "PERMISO_DENEGADO"
  | "SESION_EXPIRADA"
  | "NO_AUTENTICADO"
  | "IO"
  | "SERIALIZACION";

export interface ErrorMostradorMock {
  codigo: CodigoErrorMostrador;
  mensaje: string;
}

export interface LlamadaIpc {
  comando: string;
  args: Record<string, unknown> | undefined;
}

export type ManejadorIpc = (
  args: Record<string, unknown> | undefined,
  sesion: ContextoSesion | null,
) => unknown | Promise<unknown>;

/** Crea un error idéntico al payload JSON que devuelve Rust (`ErrorMostrador`). */
export function errorMostrador(
  codigo: CodigoErrorMostrador,
  mensaje: string,
): ErrorMostradorMock {
  return { codigo, mensaje };
}

/** Sesión de administrador con todos los permisos granulares del catálogo oficial. */
export const SESION_ADMIN_MOCK: ContextoSesion = {
  usuario_id: 1,
  usuario_nombre: "Admin Test",
  rol_codigo: "admin",
  rol_nombre: "Administrador",
  seguridad_activa: true,
  permisos: [
    "pos.sell",
    "pos.discount",
    "pos.price_override",
    "sales.view",
    "sales.void",
    "sales.return",
    "quotes.manage",
    "prints.manage",
    "cash.open",
    "cash.close",
    "cash.movement",
    "cash.view_expected",
    "catalog.view",
    "catalog.edit",
    "catalog.see_cost",
    "purchases.manage",
    "suppliers.manage",
    "customers.manage",
    "customers.credit_limit",
    "reports.view",
    "config.manage",
    "users.manage",
    "roles.manage",
    "audit.view",
    "backup.manage",
  ],
};

/** Sesión de cajero restringido sin permisos de costo, anulación, descuento ni administración. */
export const SESION_CAJERO_MOCK: ContextoSesion = {
  usuario_id: 2,
  usuario_nombre: "Lucía Cajera",
  rol_codigo: "cajero",
  rol_nombre: "Cajero",
  seguridad_activa: true,
  permisos: [
    "pos.sell",
    "sales.view",
    "sales.return",
    "prints.manage",
    "cash.open",
    "cash.close",
    "cash.movement",
    "catalog.view",
  ],
};

let manejadoresActivos: Map<string, ManejadorIpc> = new Map();
let llamadasRegistradas: LlamadaIpc[] = [];
let sesionActiva: ContextoSesion | null = null;
let teniaTauriInternals = false;
let valorPrevioInternals: unknown = undefined;

/**
 * Handlers base para comandos transversales que el frontend puede invocar aunque
 * la prueba no los registre explícitamente (reporte de errores, avisos, preferencias).
 */
function tienePermisoAlertaCritica(sesion: ContextoSesion | null): boolean {
  if (!sesion || !sesion.seguridad_activa) return true;
  return sesion.permisos.includes("config.manage") || sesion.permisos.includes("reports.view");
}

const MANEJADORES_BASE: Record<string, ManejadorIpc> = {
  descartar_alerta: (args, sesion) => {
    const id = typeof args?.["id"] === "string" ? args["id"] : "";
    if (!esAlertaIdBackend(id)) {
      throw errorMostrador(
        "VALIDACION",
        `Identificador de alerta inválido: '${id}'.`,
      );
    }
    if (esAlertaIdCritica(id) && !tienePermisoAlertaCritica(sesion)) {
      throw errorMostrador(
        "PERMISO_DENEGADO",
        "Solo usuarios con permiso de configuración o reportes pueden descartar esta alerta crítica.",
      );
    }
    return undefined;
  },
  restaurar_alertas_descartadas: (args, sesion) => {
    const id = typeof args?.["id"] === "string" ? args["id"] : "";
    if (id && !esAlertaIdBackend(id)) {
      throw errorMostrador(
        "VALIDACION",
        `Identificador de alerta inválido: '${id}'.`,
      );
    }
    if (id && esAlertaIdCritica(id) && !tienePermisoAlertaCritica(sesion)) {
      throw errorMostrador(
        "PERMISO_DENEGADO",
        "Solo usuarios con permiso de configuración o reportes pueden restaurar esta alerta crítica.",
      );
    }
    return 0;
  },
  registrar_error_front: () => undefined,
  guardar_preferencias_ui: () => ({}),
  obtener_alertas_operativas: () => ({
    turno_dia_anterior: false,
    turno_abierto_desde: null,
    productos_stock_bajo: 0,
    productos_sin_stock: 0,
    lotes_por_vencer_30d: 0,
    lotes_vencidos: 0,
    respaldo_atrasado_horas: null,
    comprobantes_arca_error: 0,
    cert_arca_vence_dias: null,
    turnos_abiertos_duplicados: 0,
    descartadas: [],
  }),
};

/** Despachador global invocado desde `vi.mock("@tauri-apps/api/core", ...)`. */
export async function invocarMock(
  comando: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  llamadasRegistradas.push({ comando, args });
  const manejador = manejadoresActivos.get(comando);
  if (!manejador) {
    throw errorMostrador(
      "NO_ENCONTRADO",
      `Comando no registrado en el mock: ${comando}`,
    );
  }
  return await manejador(args, sesionActiva);
}

/** Exige un permiso específico dentro de un handler mock para probar flujos RBAC reales. */
export function exigirPermisoMock(sesion: ContextoSesion | null, permiso: string): void {
  if (!sesion) {
    throw errorMostrador("NO_AUTENTICADO", "Iniciá sesión para continuar.");
  }
  if (sesion.seguridad_activa && !sesion.permisos.includes(permiso)) {
    throw errorMostrador(
      "PERMISO_DENEGADO",
      `Permiso denegado: se requiere '${permiso}'.`,
    );
  }
}

export interface ControlMockTauri {
  /** Lista mutable de solo lectura con todas las llamadas IPC realizadas en orden. */
  llamadas: () => readonly LlamadaIpc[];
  /** Devuelve únicamente las llamadas a un comando IPC determinado. */
  llamadasDe: (comando: string) => readonly LlamadaIpc[];
  /** Registra o sobrescribe un manejador para un comando IPC. */
  cuando: (comando: string, handler: ManejadorIpc) => void;
  /** Cambia la sesión activa simulada (`null` = sin sesión). */
  fijarSesion: (sesion: ContextoSesion | null, token?: string) => void;
  /** Limpia el historial de llamadas sin quitar los manejadores registrados. */
  limpiarLlamadas: () => void;
}

/**
 * Instala `__TAURI_INTERNALS__` en `window`, configura la sesión inicial y registra handlers.
 * Llamar en `beforeEach` y emparejar siempre con `limpiarMockTauri()` en `afterEach`.
 */
export function instalarMockTauri(
  handlersIniciales: Record<string, ManejadorIpc> = {},
  opciones?: { sesion?: ContextoSesion | null; token?: string },
): ControlMockTauri {
  const win = window as unknown as Record<string, unknown>;
  if (!("__TAURI_INTERNALS__" in win)) {
    teniaTauriInternals = false;
    valorPrevioInternals = undefined;
  } else if (!teniaTauriInternals) {
    teniaTauriInternals = true;
    valorPrevioInternals = win["__TAURI_INTERNALS__"];
  }
  win["__TAURI_INTERNALS__"] = { mock: true };

  manejadoresActivos = new Map(Object.entries({ ...MANEJADORES_BASE, ...handlersIniciales }));
  llamadasRegistradas = [];

  const sesionInicial = opciones?.sesion ?? null;
  const fijarSesion = (sesion: ContextoSesion | null, token = "token-mock-prueba") => {
    sesionActiva = sesion;
    if (sesion) {
      window.sessionStorage.setItem(CLAVE_TOKEN_SESION, token);
    } else {
      window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
    }
  };
  fijarSesion(sesionInicial, opciones?.token);

  return {
    llamadas: () => llamadasRegistradas,
    llamadasDe: (comando: string) =>
      llamadasRegistradas.filter((c) => c.comando === comando),
    cuando: (comando: string, handler: ManejadorIpc) => {
      manejadoresActivos.set(comando, handler);
    },
    fijarSesion,
    limpiarLlamadas: () => {
      llamadasRegistradas = [];
    },
  };
}

/** Restaura `window.__TAURI_INTERNALS__`, limpia `sessionStorage` y reinicia el mock. */
export function limpiarMockTauri(): void {
  const win = window as unknown as Record<string, unknown>;
  if (teniaTauriInternals) {
    win["__TAURI_INTERNALS__"] = valorPrevioInternals;
  } else {
    delete win["__TAURI_INTERNALS__"];
  }
  teniaTauriInternals = false;
  valorPrevioInternals = undefined;
  manejadoresActivos.clear();
  llamadasRegistradas = [];
  sesionActiva = null;
  window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
}

/**
 * Polyfill mínimo de `<dialog>` (`showModal`/`close`) para `jsdom`, que no implementa
 * el API modal nativo. Dispara el evento `close` al cerrar si estaba abierto.
 */
export function instalarPolyfillDialog(): void {
  if (typeof HTMLDialogElement === "undefined") return;
  if (typeof HTMLDialogElement.prototype.showModal !== "function") {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (typeof HTMLDialogElement.prototype.close !== "function") {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement, returnValue?: string) {
      if (returnValue !== undefined) this.returnValue = returnValue;
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
}
