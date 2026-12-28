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
  return invocarSeguro<AlertasOperativas>("obtener_alertas_operativas", {
    token: obtenerTokenSesion(),
  });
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
