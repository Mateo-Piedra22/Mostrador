/**
 * Cliente IPC y utilidades de tema para `perfil_comercio` (Fase 8).
 *
 * Contratos alineados 1:1 con `src-tauri` (#27) y fallback honesto para vista previa web.
 */

import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export type TemaPreferencia = "papel" | "obsidiana" | "sistema";
export type PaletaPreferida = "ninguna" | "lino" | "argenpos";
export type DensidadUi = "compacta" | "comoda";
export type TamanoTextoUi = "normal" | "grande" | "extra";
export type ToastPosicionUi =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";
export type AnchoTicketPerfil = "58mm" | "80mm" | "a4";

/** Preferencias de interfaz persistidas como fuente única en `perfil_comercio.preferencias_json`. */
export interface PreferenciasUi {
  tema: TemaPreferencia;
  paleta: PaletaPreferida;
  sidebar_colapsada: boolean;
  densidad: DensidadUi;
  tamano_texto: TamanoTextoUi;
  toast_posicion: ToastPosicionUi;
  tabs: Record<string, string>;
  filtros: Record<string, unknown>;
  pos: Record<string, unknown>;
}

export const PREFERENCIAS_UI_DEFAULT: PreferenciasUi = {
  tema: "papel",
  paleta: "ninguna",
  sidebar_colapsada: false,
  densidad: "comoda",
  tamano_texto: "normal",
  toast_posicion: "top-right",
  tabs: {},
  filtros: {},
  pos: {},
};

export interface ParchePreferenciasUi {
  tema?: TemaPreferencia | undefined;
  paleta?: PaletaPreferida | undefined;
  preferencias?: (Partial<PreferenciasUi> & Record<string, unknown>) | undefined;
}

export type FormatoSkuModo =
  | "manual"
  | "secuencial"
  | "categoria"
  | "plantilla"
  | "codigo_barras";

export const CLAVE_TEMA_LOCAL = "mostrador_tema";
export const CLAVE_PALETA_LOCAL = "mostrador_paleta";
export const CLAVE_PREFERENCIAS_UI_LOCAL = "mostrador_preferencias_ui";
export const CLAVE_TEMA_GUARDADO_EN = "mostrador_tema_guardado_en";

export interface PerfilComercio {
  publico?: boolean | undefined;
  actualizado_en?: string | undefined;
  tema_guardado_en?: string | undefined;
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
  condicion_iva: "monotributo",
  ingresos_brutos: "",
  inicio_actividades: "",
  direccion: "",
  telefono: "",
  email: "",
  contacto: "",
  encabezado_ticket: "Comprobante interno no fiscal",
  pie_ticket: "Gracias por su compra",
  politica_cambio: "Cambios dentro de los 30 días presentando este comprobante.",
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
  formato_sku_prefijo: "PROD",
  formato_sku_separador: "-",
  formato_sku_ancho: 4,
  formato_sku_plantilla: "{CAT:3}-{NOM:3}-{NUM}",
  sku_inmutable_impreso: true,
  sku_secuencia: 1,
  redondeo_comercial_centavos: 1000,
  impresion_automatica: false,
  abrir_cajon_efectivo: false,
  copias_ticket: 1,
  copias_a4: 1,
  alerta_suba_costo_bps: 1500,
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

/** Aplica la paleta sobre `document.documentElement.dataset.paleta` en temas claros y oscuros. */
export function aplicarPaletaAlDom(paleta: PaletaPreferida): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (paleta === "ninguna") {
    delete root.dataset.paleta;
    return;
  }
  root.dataset.paleta = paleta;
}

/** Aplica la densidad visual sobre `document.documentElement.dataset.densidad`. */
export function aplicarDensidadAlDom(densidad: DensidadUi): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.densidad = densidad;
}

/** Aplica la escala tipográfica accesible sobre `document.documentElement.dataset.texto`. */
export function aplicarTamanoTextoAlDom(tamano: TamanoTextoUi): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.texto = tamano;
}

function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

/** Valida y completa un objeto parcial de preferencias sin descartar claves auxiliares. */
export function normalizarPreferenciasUi(
  crudo: Record<string, unknown> | PreferenciasUi,
  temaFallback?: TemaPreferencia,
): PreferenciasUi {
  const entrada = crudo as Record<string, unknown>;
  const tema = entrada.tema;
  const paleta = entrada.paleta;
  const densidad = entrada.densidad;
  const tamanoTexto = entrada.tamano_texto;
  const toastPosicion = entrada.toast_posicion;
  return {
    tema:
      tema === "papel" || tema === "obsidiana" || tema === "sistema"
        ? tema
        : (temaFallback ?? PREFERENCIAS_UI_DEFAULT.tema),
    paleta:
      paleta === "ninguna" || paleta === "lino" || paleta === "argenpos"
        ? paleta
        : PREFERENCIAS_UI_DEFAULT.paleta,
    sidebar_colapsada:
      typeof entrada.sidebar_colapsada === "boolean"
        ? entrada.sidebar_colapsada
        : PREFERENCIAS_UI_DEFAULT.sidebar_colapsada,
    densidad:
      densidad === "compacta" || densidad === "comoda"
        ? densidad
        : PREFERENCIAS_UI_DEFAULT.densidad,
    tamano_texto:
      tamanoTexto === "normal" || tamanoTexto === "grande" || tamanoTexto === "extra"
        ? tamanoTexto
        : PREFERENCIAS_UI_DEFAULT.tamano_texto,
    toast_posicion:
      toastPosicion === "top-left" ||
      toastPosicion === "top-center" ||
      toastPosicion === "top-right" ||
      toastPosicion === "bottom-left" ||
      toastPosicion === "bottom-center" ||
      toastPosicion === "bottom-right"
        ? toastPosicion
        : PREFERENCIAS_UI_DEFAULT.toast_posicion,
    tabs: esRegistro(entrada.tabs)
      ? Object.fromEntries(
          Object.entries(entrada.tabs).filter(([, v]) => typeof v === "string") as [string, string][],
        )
      : {},
    filtros: esRegistro(entrada.filtros) ? entrada.filtros : {},
    pos: esRegistro(entrada.pos) ? entrada.pos : {},
  };
}

/** Lee la caché anti-parpadeo de `localStorage`; nunca reemplaza al valor guardado en base. */
export function leerPreferenciasUi(): PreferenciasUi {
  try {
    let crudo: Record<string, unknown> = {};
    const json = window.localStorage.getItem(CLAVE_PREFERENCIAS_UI_LOCAL);
    if (json) {
      const parsed: unknown = JSON.parse(json);
      if (esRegistro(parsed)) {
        crudo = parsed;
      }
    }
    const temaLocal = leerTemaLocal();
    const paletaLocal = window.localStorage.getItem(CLAVE_PALETA_LOCAL);
    return normalizarPreferenciasUi({
      ...crudo,
      tema: temaLocal ?? crudo.tema,
      paleta: paletaLocal ?? crudo.paleta,
    });
  } catch {
    return { ...PREFERENCIAS_UI_DEFAULT };
  }
}

/** Escribe la caché anti-parpadeo solo después de leer o guardar en la base de datos. */
export function guardarPreferenciasUiCache(
  preferencias: PreferenciasUi,
  temaGuardadoEn?: string | null,
): void {
  try {
    const normalizadas = normalizarPreferenciasUi(preferencias);
    window.localStorage.setItem(CLAVE_PREFERENCIAS_UI_LOCAL, JSON.stringify(normalizadas));
    guardarTemaLocal(normalizadas.tema);
    window.localStorage.setItem(CLAVE_PALETA_LOCAL, normalizadas.paleta);
    if (temaGuardadoEn) {
      window.localStorage.setItem(CLAVE_TEMA_GUARDADO_EN, temaGuardadoEn);
    } else {
      window.localStorage.removeItem(CLAVE_TEMA_GUARDADO_EN);
    }
  } catch {
    // En entornos restringidos las preferencias igual se aplican en memoria durante la sesión.
  }
}

/** Extrae las preferencias de interfaz desde un perfil leído de la base de datos. */
export function preferenciasDesdePerfil(perfil: PerfilComercio): PreferenciasUi {
  let crudo: Record<string, unknown> = {};
  if (perfil.preferencias_json) {
    try {
      const parsed: unknown = JSON.parse(perfil.preferencias_json);
      if (esRegistro(parsed)) {
        crudo = parsed;
      }
    } catch {
      // Si el documento heredado está corrupto se aplican los valores por defecto.
    }
  }
  return normalizarPreferenciasUi({ ...crudo, tema: perfil.tema });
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
  const preferencias = preferenciasDesdePerfil(completo);
  aplicarTemaAlDom(preferencias.tema);
  aplicarPaletaAlDom(preferencias.paleta);
  guardarPreferenciasUiCache(preferencias, completo.tema_guardado_en);
  return completo;
}

/** Persiste tema, paleta y preferencias de interfaz con un único comando granular. */
export async function invocarGuardarPreferenciasUi(
  parche: ParchePreferenciasUi,
): Promise<PerfilComercio> {
  const guardado = await invocarSeguro<Partial<PerfilComercio>>("guardar_preferencias_ui", {
    token: obtenerTokenSesion(),
    tema: parche.tema ?? null,
    paleta: parche.paleta ?? null,
    preferencias: parche.preferencias ?? null,
  });
  return { ...PERFIL_PREVIEW_DEFAULT, ...guardado };
}
