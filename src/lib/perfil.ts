/**
 * Cliente IPC y utilidades de tema para `perfil_comercio` (Fase 8).
 *
 * Contratos alineados 1:1 con `src-tauri` (#27) y fallback honesto para vista previa web.
 */

import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export type TemaPreferencia = "papel" | "obsidiana" | "sistema";
export type AnchoTicketPerfil = "58mm" | "80mm" | "a4";

export type FormatoSkuModo =
  | "manual"
  | "secuencial"
  | "categoria"
  | "plantilla"
  | "codigo_barras";

export const CLAVE_TEMA_LOCAL = "mostrador_tema";

export interface PerfilComercio {
  publico?: boolean | undefined;
  actualizado_en?: string | undefined;
  nombre_comercio: string;
  subtitulo: string;
  rubro_activo: string;
  razon_social: string;
  cuit: string;
  condicion_iva: string;
  ingresos_brutos: string;
  inicio_actividades: string;
  direccion: string;
  telefono: string;
  email: string;
  contacto: string;
  encabezado_ticket: string;
  pie_ticket: string;
  politica_cambio: string;
  ancho_ticket: AnchoTicketPerfil;
  moneda_simbolo: string;
  tema: TemaPreferencia;
  mod_variantes: boolean;
  mod_balanzas_ean13: boolean;
  mod_lotes_vencimientos: boolean;
  mod_series_garantia: boolean;
  mod_listas_precios: boolean;
  mod_combos_promos: boolean;
  mod_cuentas_corrientes: boolean;
  mod_arca_fiscal: boolean;
  formato_sku_modo: FormatoSkuModo;
  formato_sku_prefijo: string;
  formato_sku_separador: string;
  formato_sku_ancho: number;
  formato_sku_plantilla: string;
  sku_inmutable_impreso: boolean;
  sku_secuencia: number;
  redondeo_comercial_centavos: number;
  impresion_automatica: boolean;
  abrir_cajon_efectivo: boolean;
  copias_ticket: number;
  copias_a4: number;
  alerta_suba_costo_bps: number;
  codepage_escpos: number;
  preferencias_json: string;
  onboarding_completado: boolean;
}

export const PERFIL_PREVIEW_DEFAULT: PerfilComercio = {
  publico: false,
  nombre_comercio: "Mi Comercio (Vista previa)",
  subtitulo: "Punto de venta local",
  rubro_activo: "general",
  razon_social: "",
  cuit: "",
  condicion_iva: "Responsable Monotributo",
  ingresos_brutos: "",
  inicio_actividades: "",
  direccion: "",
  telefono: "",
  email: "",
  contacto: "",
  encabezado_ticket: "",
  pie_ticket: "Gracias por su compra.",
  politica_cambio: "Cambios dentro de los 30 días con este ticket y producto sin uso.",
  ancho_ticket: "80mm",
  moneda_simbolo: "$",
  tema: "papel",
  mod_variantes: false,
  mod_balanzas_ean13: false,
  mod_lotes_vencimientos: false,
  mod_series_garantia: false,
  mod_listas_precios: false,
  mod_combos_promos: false,
  mod_cuentas_corrientes: true,
  mod_arca_fiscal: false,
  formato_sku_modo: "secuencial",
  formato_sku_prefijo: "ART",
  formato_sku_separador: "-",
  formato_sku_ancho: 4,
  formato_sku_plantilla: "{CAT}-{NOM:3}-{SEQ}",
  sku_inmutable_impreso: true,
  sku_secuencia: 1,
  redondeo_comercial_centavos: 1000,
  impresion_automatica: false,
  abrir_cajon_efectivo: false,
  copias_ticket: 1,
  copias_a4: 1,
  alerta_suba_costo_bps: 1000,
  codepage_escpos: 19,
  preferencias_json: "{}",
  onboarding_completado: false,
};

/** Lee la preferencia de tema guardada localmente para evitar parpadeos al iniciar. */
export function leerTemaLocal(): TemaPreferencia | null {
  try {
    const val = window.localStorage.getItem(CLAVE_TEMA_LOCAL);
    if (val === "papel" || val === "obsidiana" || val === "sistema") {
      return val;
    }
    return null;
  } catch {
    return null;
  }
}

/** Persiste la preferencia de tema en `localStorage` sin fallar si el storage está bloqueado. */
export function guardarTemaLocal(tema: TemaPreferencia): void {
  try {
    window.localStorage.setItem(CLAVE_TEMA_LOCAL, tema);
  } catch {
    // En entornos restringidos el tema igual se aplica en memoria durante la sesión.
  }
}

/** Resuelve `"sistema"` al tema efectivo (`"papel"` o `"obsidiana"`). */
export function resolverTemaEfectivo(tema: TemaPreferencia): "papel" | "obsidiana" {
  if (tema !== "sistema") return tema;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "obsidiana" : "papel";
  }
  return "papel";
}

/** Aplica el tema efectivo sobre `document.documentElement.dataset.theme` y `<meta name="theme-color">`. */
export function aplicarTemaAlDom(tema: TemaPreferencia): "papel" | "obsidiana" {
  const efectivo = resolverTemaEfectivo(tema);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = efectivo;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const tokenColor = getComputedStyle(document.documentElement)
        .getPropertyValue("--bg")
        .trim();
      if (tokenColor) {
        meta.setAttribute("content", tokenColor);
      }
    }
  }
  return efectivo;
}

/** Obtiene el perfil comercial (sin sesión devuelve versión pública mínima en Tauri). */
export async function obtenerPerfilComercio(): Promise<PerfilComercio> {
  if (!enEntornoTauri()) {
    const temaLocal = leerTemaLocal();
    return {
      ...PERFIL_PREVIEW_DEFAULT,
      tema: temaLocal ?? PERFIL_PREVIEW_DEFAULT.tema,
    };
  }
  const token = obtenerTokenSesion();
  const perfil = await invocarSeguro<Partial<PerfilComercio>>("obtener_perfil_comercio", {
    token: token || null,
  });
  return {
    ...PERFIL_PREVIEW_DEFAULT,
    ...perfil,
  };
}

/** Guarda la configuración comercial completa en SQLite (`config.manage`). */
export async function guardarPerfilComercio(perfil: PerfilComercio): Promise<PerfilComercio> {
  if (!enEntornoTauri()) {
    guardarTemaLocal(perfil.tema);
    aplicarTemaAlDom(perfil.tema);
    return perfil;
  }
  const guardado = await invocarSeguro<Partial<PerfilComercio>>("guardar_perfil_comercio", {
    token: obtenerTokenSesion(),
    perfil,
  });
  const completo: PerfilComercio = { ...PERFIL_PREVIEW_DEFAULT, ...guardado };
  guardarTemaLocal(completo.tema);
  aplicarTemaAlDom(completo.tema);
  return completo;
}
