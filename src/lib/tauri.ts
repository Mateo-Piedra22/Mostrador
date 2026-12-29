/**
 * Capa tipada de comunicación IPC con el backend Rust (Tauri v2) para sistema, rubros y actualizaciones.
 */

import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";
import { registrarErrorFront } from "./soporte";
import { VERSION_APP } from "./version";

export { enEntornoTauri };

export const EVENTO_ACTUALIZACION_PROGRESO = "actualizacion://progreso";

export type FaseActualizacion = "respaldo" | "descargando" | "instalando" | "reiniciando";

export interface ProgresoActualizacion {
  fase: FaseActualizacion;
  bytes_descargados: number;
  bytes_total: number | null;
  porcentaje: number | null;
}

export interface SeccionChangelog {
  titulo: string;
  items: string[];
}

export interface EntradaChangelog {
  version: string;
  fecha: string;
  resumen: string | null;
  secciones: SeccionChangelog[];
}

export interface ModulosRubro {
  rubro_activo: string;
  mod_variantes: boolean;
  mod_balanzas_ean13: boolean;
  mod_lotes_vencimientos: boolean;
  mod_series_garantia: boolean;
  mod_listas_precios: boolean;
  mod_combos_promos: boolean;
  mod_cuentas_corrientes: boolean;
  mod_arca_fiscal: boolean;
}

export interface EstadoSistema {
  version_app: string;
  version_esquema: number;
  ruta_bd: string | null;
  modo_journal: string;
  integridad_ok: boolean | null;
  total_productos: number | null;
  total_categorias: number | null;
  total_clientes: number | null;
  total_ventas: number | null;
  total_medios_pago: number | null;
  total_alicuotas_iva: number | null;
  modulos: ModulosRubro;
  en_vista_previa?: boolean;
}

export interface ResumenMigracionLegacy {
  schema_origen: number;
  categorias: number;
  usuarios: number;
  proveedores: number;
  productos: number;
  clientes: number;
  turnos: number;
  ventas: number;
  saldo_total_clientes_centavos: number;
  total_stock_productos_milli: number;
}

export interface EstadoActualizacion {
  version_actual: string;
  disponible: boolean;
  version_nueva: string | null;
  fecha: string | null;
  notas: string | null;
  mensaje: string;
  error?: string | null | undefined;
}

export async function obtenerEstadoSistema(): Promise<EstadoSistema> {
  if (!enEntornoTauri()) {
    return {
      version_app: VERSION_APP,
      version_esquema: 0,
      ruta_bd: null,
      modo_journal: "preview",
      integridad_ok: null,
      total_productos: null,
      total_categorias: null,
      total_clientes: null,
      total_ventas: null,
      total_medios_pago: null,
      total_alicuotas_iva: null,
      en_vista_previa: true,
      modulos: {
        rubro_activo: "general",
        mod_variantes: false,
        mod_balanzas_ean13: false,
        mod_lotes_vencimientos: false,
        mod_series_garantia: false,
        mod_listas_precios: false,
        mod_combos_promos: false,
        mod_cuentas_corrientes: true,
        mod_arca_fiscal: false,
      },
    };
  }
  return invocarSeguro<EstadoSistema>(
    "obtener_estado_sistema",
    { token: obtenerTokenSesion() },
    { silenciarSesionInvalida: true },
  );
}

export async function obtenerPresetRubro(rubro: string): Promise<ModulosRubro> {
  if (!enEntornoTauri()) {
    return {
      rubro_activo: rubro,
      mod_variantes: rubro === "indumentaria" || rubro === "ferreteria" || rubro === "electronica",
      mod_balanzas_ean13: rubro === "almacen_fiambreria" || rubro === "dietetica_farmacia",
      mod_lotes_vencimientos:
        rubro === "kiosco" || rubro === "almacen_fiambreria" || rubro === "dietetica_farmacia",
      mod_series_garantia: rubro === "electronica",
      mod_listas_precios:
        rubro === "almacen_fiambreria" ||
        rubro === "indumentaria" ||
        rubro === "ferreteria" ||
        rubro === "electronica",
      mod_combos_promos:
        rubro === "kiosco" ||
        rubro === "almacen_fiambreria" ||
        rubro === "indumentaria" ||
        rubro === "dietetica_farmacia",
      mod_cuentas_corrientes: true,
      mod_arca_fiscal: false,
    };
  }
  return invocarSeguro<ModulosRubro>("obtener_preset_rubro", { rubro });
}

export async function actualizarModulosRubro(modulos: ModulosRubro): Promise<ModulosRubro> {
  if (!enEntornoTauri()) {
    return modulos;
  }
  return invocarSeguro<ModulosRubro>("actualizar_modulos_rubro", {
    token: obtenerTokenSesion(),
    modulos,
  });
}

export async function migrarDesdeLegacyJson(rawJson: string): Promise<ResumenMigracionLegacy> {
  return invocarSeguro<ResumenMigracionLegacy>("migrar_desde_legacy_json", {
    token: obtenerTokenSesion(),
    rawJson,
  });
}

export async function crearRespaldoManual(): Promise<string> {
  return invocarSeguro<string>("crear_respaldo_manual", { token: obtenerTokenSesion() });
}

export async function verificarActualizacion(): Promise<EstadoActualizacion> {
  if (!enEntornoTauri()) {
    return {
      version_actual: VERSION_APP,
      disponible: false,
      version_nueva: null,
      fecha: null,
      notas: null,
      mensaje: "Verificación de actualizaciones disponible en la aplicación de escritorio.",
    };
  }
  return invocarSeguro<EstadoActualizacion>("verificar_actualizacion", {
    token: obtenerTokenSesion(),
  });
}

export async function instalarActualizacion(versionEsperada?: string | null): Promise<string> {
  return invocarSeguro<string>("instalar_actualizacion", {
    token: obtenerTokenSesion(),
    versionEsperada: versionEsperada ?? null,
  });
}

/** Obtiene el historial local de cambios embebido desde `CHANGELOG.md`. */
export async function obtenerHistorialCambios(): Promise<EntradaChangelog[]> {
  if (!enEntornoTauri()) {
    return [];
  }
  return invocarSeguro<EntradaChangelog[]>("obtener_historial_cambios");
}

/** Suscribe al evento de progreso en vivo de descarga e instalación de actualizaciones. */
export function suscribirProgresoActualizacion(
  callback: (progreso: ProgresoActualizacion) => void,
): () => void {
  if (!enEntornoTauri()) return () => {};
  let cancelado = false;
  let unlisten: UnlistenFn | null = null;

  void listen<ProgresoActualizacion>(EVENTO_ACTUALIZACION_PROGRESO, (ev) => {
    if (!cancelado && ev.payload) {
      callback(ev.payload);
    }
  })
    .then((fn) => {
      if (cancelado) fn();
      else unlisten = fn;
    })
    .catch((err) => {
      void registrarErrorFront({
        codigo: "ACTUALIZADOR_PROGRESO_ERROR",
        mensaje:
          err instanceof Error
            ? err.message
            : "No se pudo suscribir al progreso de actualización.",
        stack: err instanceof Error ? err.stack : undefined,
        modulo: "actualizador",
      });
    });

  return () => {
    cancelado = true;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
  };
}
