/**
 * Fuente única de verdad (SSOT) en frontend para constantes contractuales compartidas con Rust.
 * Todos los valores se leen directamente desde `fixtures/contratos.json`.
 */

import contratos from "../../fixtures/contratos.json";
import type { ModulosRubro } from "./tauri";

export interface DefinicionCondicionIva {
  codigo: string;
  id_arca: number;
  etiqueta: string;
  etiqueta_corta: string;
}

export const ALERTA_IDS_VALIDAS = contratos.alerta_ids_validas as unknown as readonly [
  "turno_dia_anterior",
  "productos_stock_bajo",
  "productos_sin_stock",
  "lotes_por_vencer_30d",
  "lotes_vencidos",
  "respaldo_atrasado_horas",
  "comprobantes_arca_error",
  "cert_arca_vence_dias",
];

export const ALERTA_IDS_SOLO_UI = contratos.alerta_ids_solo_ui as unknown as readonly [
  "preview",
  "actualizacion",
];

export const EVENTOS_ESCANER_MOVIL = contratos.eventos_escaner_movil;
export const EVENTOS_ACTUALIZADOR = contratos.eventos_actualizador;
export const MODOS_CONTEO_MOVIL = contratos.modos_conteo_movil;
export const MOTIVOS_EXPIRACION_ESCANER = contratos.motivos_expiracion_escaner;
export const COLOR_CATEGORIA_DEFAULT = contratos.color_categoria_default;

export const CONDICIONES_IVA: readonly DefinicionCondicionIva[] = contratos.condiciones_iva;

/** Condiciones frente al IVA válidas para el comercio emisor (excluye Consumidor Final). */
export const CONDICIONES_IVA_EMISOR: readonly DefinicionCondicionIva[] = CONDICIONES_IVA.filter(
  (c) => c.codigo !== "consumidor_final",
);

export const LIMITES_PAGINACION = contratos.limites_paginacion;
export const TOPES_NORMATIVOS = contratos.topes_normativos;

export const ESTADOS_COBRO_DIGITAL = contratos.estados_cobro_digital;
export const ESTADOS_ARCA = contratos.estados_arca;
export const ESTADOS_SERIE = contratos.estados_serie;
export const ESTADOS_PRESUPUESTO = contratos.estados_presupuesto;
export const ESTADOS_CONTEO_MOVIL = contratos.estados_conteo_movil;

export const PRESETS_RUBRO: Readonly<Record<string, ModulosRubro>> = contratos.presets_rubro;

/** Clave de respaldo cuando todavía no hay turno/caja activa cargada desde SQLite. */
export const CLAVE_SESION_CARRITO_FALLBACK = "caja-1";

const ALIAS_CONDICION_IVA: Readonly<Record<string, string>> = {
  cf: "consumidor_final",
  ri: "responsable_inscripto",
  responsable_monotributo: "monotributo",
  sujeto_exento: "exento",
};

const ETIQUETAS_IVA_EXTRA: Readonly<Record<string, string>> = {
  no_responsable: "No Responsable",
  no_categorizado: "Sujeto No Categorizado",
  proveedor_exterior: "Proveedor del Exterior",
  cliente_exterior: "Cliente del Exterior",
  iva_no_alcanzado: "IVA No Alcanzado",
};

function normalizarCodigoIva(raw: string): string {
  const limpio = raw.trim().toLowerCase();
  return ALIAS_CONDICION_IVA[limpio] ?? limpio;
}

/** Devuelve la etiqueta larga oficial `es-AR` para una condición frente al IVA. */
export function etiquetaCondicionIvaLarga(raw: string): string | undefined {
  const limpio = raw.trim();
  if (!limpio) return undefined;
  const clave = normalizarCodigoIva(limpio);
  const encontrada = CONDICIONES_IVA.find((c) => c.codigo === clave);
  if (encontrada) return encontrada.etiqueta;
  return ETIQUETAS_IVA_EXTRA[clave] ?? limpio;
}

/** Devuelve la etiqueta compacta `es-AR` para tablas, chips y filtros. */
export function etiquetaCondicionIvaCorta(raw: string): string {
  const limpio = raw.trim();
  if (!limpio) return "";
  const clave = normalizarCodigoIva(limpio);
  const encontrada = CONDICIONES_IVA.find((c) => c.codigo === clave);
  if (encontrada) return encontrada.etiqueta_corta;
  return ETIQUETAS_IVA_EXTRA[clave] ?? limpio.replaceAll("_", " ");
}

/** Resuelve el preset multirubro desde `fixtures/contratos.json` (fallback a `general`). */
export function obtenerPresetRubroLocal(rubro: string): ModulosRubro {
  const preset = PRESETS_RUBRO[rubro];
  if (preset) return { ...preset };
  const general = PRESETS_RUBRO.general ?? {
    rubro_activo: "general",
    mod_variantes: false,
    mod_balanzas_ean13: false,
    mod_lotes_vencimientos: false,
    mod_series_garantia: false,
    mod_listas_precios: false,
    mod_combos_promos: false,
    mod_cuentas_corrientes: true,
    mod_arca_fiscal: false,
  };
  return { ...general, rubro_activo: rubro };
}
