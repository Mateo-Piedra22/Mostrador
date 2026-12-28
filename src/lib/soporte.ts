/**
 * Clientes IPC de Fase 9: alertas operativas reales, búsqueda rápida global (`Ctrl+K`)
 * y exportación de diagnóstico de soporte (sin secretos ni hashes).
 */

import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";
import type {
  ClienteResumen,
  PresupuestoResumen,
  ProductoPos,
  VentaResumen,
} from "./transacciones";

export const ALERTA_IDS_VALIDAS = [
  "turno_dia_anterior",
  "productos_stock_bajo",
  "productos_sin_stock",
  "lotes_por_vencer_30d",
  "lotes_vencidos",
  "respaldo_atrasado_horas",
  "comprobantes_arca_error",
  "cert_arca_vence_dias",
] as const;

export const ALERTA_IDS_SOLO_UI = ["preview", "actualizacion"] as const;

export const ALERTA_IDS_CRITICAS = [
  "cert_arca_vence_dias",
  "comprobantes_arca_error",
  "respaldo_atrasado_horas",
  "turno_dia_anterior",
] as const;

export type AlertaIdBackend = (typeof ALERTA_IDS_VALIDAS)[number];
export type AlertaIdSoloUi = (typeof ALERTA_IDS_SOLO_UI)[number];
export type AlertaIdCritica = (typeof ALERTA_IDS_CRITICAS)[number];
export type AlertaId = AlertaIdBackend | AlertaIdSoloUi;

/** Verifica si un identificador corresponde a una alerta persistible en SQLite. */
export function esAlertaIdBackend(id: string): id is AlertaIdBackend {
  return (ALERTA_IDS_VALIDAS as readonly string[]).includes(id);
}

/** Verifica si un identificador corresponde a una alerta exclusiva de la interfaz. */
export function esAlertaIdSoloUi(id: string): id is AlertaIdSoloUi {
  return (ALERTA_IDS_SOLO_UI as readonly string[]).includes(id);
}

/** Verifica si un identificador corresponde a una alerta crítica que exige RBAC elevado. */
export function esAlertaIdCritica(id: string): id is AlertaIdCritica {
  return (ALERTA_IDS_CRITICAS as readonly string[]).includes(id);
}

export interface AlertaDescartadaInfo {
  id: string;
  clave_entidad: string;
  descartada_en: string;
  reaparecer_en: string | null;
  motivo: string | null;
}

export interface AlertasOperativas {
  turno_dia_anterior: boolean;
  turno_abierto_desde: string | null;
  productos_stock_bajo: number;
  productos_sin_stock: number;
  lotes_por_vencer_30d: number;
  lotes_vencidos: number;
  respaldo_atrasado_horas: number | null;
  comprobantes_arca_error: number;
  cert_arca_vence_dias?: number | null | undefined;
  turnos_abiertos_duplicados?: number | undefined;
  descartadas?: AlertaDescartadaInfo[] | undefined;
}

export interface OpcionesDescartarAlerta {
  claveEntidad?: string | undefined;
  horasSnooze?: number | undefined;
  motivo?: string | undefined;
}

export interface DatosErrorFront {
  codigo: string;
  mensaje: string;
  stack?: string | undefined;
  modulo?: string | undefined;
}

export interface ResultadosBusquedaGlobal {
  productos: ProductoPos[];
  clientes: ClienteResumen[];
  ventas: VentaResumen[];
  presupuestos: PresupuestoResumen[];
}

export interface ArchivoDiagnosticoExportado {
  nombre_archivo: string;
  contenido_json: string;
}

const ALERTAS_PREVIEW: AlertasOperativas = {
  turno_dia_anterior: false,
  turno_abierto_desde: null,
  productos_stock_bajo: 0,
  productos_sin_stock: 0,
  lotes_por_vencer_30d: 0,
  lotes_vencidos: 0,
  respaldo_atrasado_horas: null,
  comprobantes_arca_error: 0,
  cert_arca_vence_dias: null,
  descartadas: [],
};

/** Normaliza texto para búsqueda insensible a mayúsculas y tildes. */
export function normalizarTextoBusqueda(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Trunca códigos largos conservando inicio y final (`ART-…-9942`). */
export function truncarMedio(texto: string, max = 18): string {
  if (texto.length <= max || max < 6) return texto;
  const inicio = Math.ceil((max - 1) * 0.55);
  const fin = max - 1 - inicio;
  return `${texto.slice(0, inicio)}…${texto.slice(texto.length - fin)}`;
}

/** Obtiene alertas operativas reales del negocio (sin estados técnicos ficticios). */
export async function obtenerAlertasOperativas(): Promise<AlertasOperativas> {
  if (!enEntornoTauri()) return ALERTAS_PREVIEW;
  const res = await invocarSeguro<AlertasOperativas>("obtener_alertas_operativas", {
    token: obtenerTokenSesion(),
  });
  return {
    ...res,
    descartadas: Array.isArray(res.descartadas) ? res.descartadas : [],
  };
}

/** Descarta un aviso operativo por el plazo indicado (o hasta que reaparezca la condición). */
export async function descartarAlerta(
  id: AlertaIdBackend,
  opciones?: OpcionesDescartarAlerta,
): Promise<void> {
  await invocarSeguro<undefined>("descartar_alerta", {
    token: obtenerTokenSesion(),
    id,
    claveEntidad: opciones?.claveEntidad ?? null,
    horasSnooze: opciones?.horasSnooze ?? null,
    motivo: opciones?.motivo ?? null,
  });
}

/** Restaura una alerta puntual `(id, claveEntidad)` o todas las gestionables por el rol. */
export async function restaurarAlertasDescartadas(
  id?: string,
  claveEntidad?: string,
): Promise<number> {
  const res = await invocarSeguro<number>("restaurar_alertas_descartadas", {
    token: obtenerTokenSesion(),
    id: id ?? null,
    claveEntidad: claveEntidad ?? null,
  });
  return typeof res === "number" ? res : 0;
}

/** Registra un error de interfaz en el log local del equipo. Nunca interrumpe la UI. */
export async function registrarErrorFront(datos: DatosErrorFront): Promise<void> {
  if (!enEntornoTauri()) return;
  try {
    await invocarSeguro<undefined>("registrar_error_front", {
      token: obtenerTokenSesion(),
      codigo: datos.codigo,
      mensaje: datos.mensaje,
      stack: datos.stack ?? null,
      modulo: datos.modulo ?? null,
    });
  } catch {
    // Best-effort: el reporte de errores nunca debe romper ni bloquear la interfaz.
  }
}

/** Busca en una sola llamada en productos, clientes, ventas y presupuestos según permisos. */
export async function buscarRapidoGlobal(
  q: string,
  limite = 6,
): Promise<ResultadosBusquedaGlobal> {
  if (!enEntornoTauri() || !q.trim()) {
    return { productos: [], clientes: [], ventas: [], presupuestos: [] };
  }
  return invocarSeguro<ResultadosBusquedaGlobal>("buscar_rapido_global", {
    token: obtenerTokenSesion(),
    q: q.trim(),
    limite,
  });
}

/** Genera un informe JSON de diagnóstico técnico sin secretos ni claves privadas (`config.manage`). */
export async function exportarDiagnosticoSoporte(): Promise<ArchivoDiagnosticoExportado> {
  return invocarSeguro<ArchivoDiagnosticoExportado>("exportar_diagnostico_soporte", {
    token: obtenerTokenSesion(),
  });
}
