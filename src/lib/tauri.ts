/**
 * Capa tipada de comunicación IPC con el backend Rust (Tauri v2).
 */

import { invoke } from "@tauri-apps/api/core";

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
  ruta_bd: string;
  modo_journal: string;
  integridad_ok: boolean;
  total_productos: number;
  total_categorias: number;
  total_clientes: number;
  total_ventas: number;
  total_medios_pago: number;
  total_alicuotas_iva: number;
  modulos: ModulosRubro;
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
}

/** Detecta si la app corre dentro del runtime nativo de Tauri v2. */
export function enEntornoTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function obtenerEstadoSistema(): Promise<EstadoSistema> {
  if (!enEntornoTauri()) {
    return {
      version_app: "0.4.0",
      version_esquema: 1,
      ruta_bd: "Vista previa web (sin runtime Tauri)",
      modo_journal: "wal",
      integridad_ok: true,
      total_productos: 0,
      total_categorias: 1,
      total_clientes: 0,
      total_ventas: 0,
      total_medios_pago: 6,
      total_alicuotas_iva: 6,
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
  return invoke<EstadoSistema>("obtener_estado_sistema");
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
  return invoke<ModulosRubro>("obtener_preset_rubro", { rubro });
}

export async function actualizarModulosRubro(modulos: ModulosRubro): Promise<ModulosRubro> {
  if (!enEntornoTauri()) {
    return modulos;
  }
  const token =
    typeof window !== "undefined" ? window.sessionStorage.getItem("mostrador_token_sesion") : null;
  return invoke<ModulosRubro>("actualizar_modulos_rubro", { token, modulos });
}

export async function migrarDesdeLegacyJson(rawJson: string): Promise<ResumenMigracionLegacy> {
  const token =
    typeof window !== "undefined" ? window.sessionStorage.getItem("mostrador_token_sesion") : null;
  return invoke<ResumenMigracionLegacy>("migrar_desde_legacy_json", { token, rawJson });
}

export async function crearRespaldoManual(): Promise<string> {
  const token =
    typeof window !== "undefined" ? window.sessionStorage.getItem("mostrador_token_sesion") : null;
  return invoke<string>("crear_respaldo_manual", { token });
}

export async function verificarActualizacion(): Promise<EstadoActualizacion> {
  if (!enEntornoTauri()) {
    return {
      version_actual: "0.4.0",
      disponible: false,
      version_nueva: null,
      fecha: null,
      notas: null,
      mensaje: "Verificación de actualizaciones disponible en la aplicación de escritorio.",
    };
  }
  return invoke<EstadoActualizacion>("verificar_actualizacion");
}

export async function instalarActualizacion(): Promise<string> {
  return invoke<string>("instalar_actualizacion");
}
