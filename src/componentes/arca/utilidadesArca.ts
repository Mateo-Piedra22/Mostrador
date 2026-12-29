/**
 * Utilidades puras compartidas por las pestañas de facturación ARCA y cobros digitales.
 */

import type { TonoEstado } from "../ui/BadgeEstado";
import { TOPES_NORMATIVOS } from "../../lib/constantes";
import { hoyArgentinaYmd, parsearEnteroNoNegativo } from "../../lib/dinero";

export type PestanaArca =
  | "cola"
  | "config"
  | "certificados"
  | "transferencias"
  | "mercadopago"
  | "cobros";

export function nombreComprobante(tipo: number): string {
  switch (tipo) {
    case 1:
      return "Factura A";
    case 3:
      return "NC A";
    case 6:
      return "Factura B";
    case 8:
      return "NC B";
    case 11:
      return "Factura C";
    case 13:
      return "NC C";
    default:
      return `Cmp ${tipo}`;
  }
}

export function tonoCola(estado: string): TonoEstado {
  if (estado === "emitido" || estado === "aprobado") return "ok";
  if (estado === "error" || estado === "rechazado") return "err";
  return "warn";
}

function diasHastaFechaYmd(fechaYmd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fechaYmd.trim());
  if (!m) return null;
  const hoy = /^(\d{4})-(\d{2})-(\d{2})/.exec(hoyArgentinaYmd());
  if (!hoy) return null;
  const msVenc = Date.UTC(
    parsearEnteroNoNegativo(m[1] ?? "") ?? 0,
    (parsearEnteroNoNegativo(m[2] ?? "") ?? 1) - 1,
    parsearEnteroNoNegativo(m[3] ?? "") ?? 1,
  );
  const msHoy = Date.UTC(
    parsearEnteroNoNegativo(hoy[1] ?? "") ?? 0,
    (parsearEnteroNoNegativo(hoy[2] ?? "") ?? 1) - 1,
    parsearEnteroNoNegativo(hoy[3] ?? "") ?? 1,
  );
  return Math.trunc((msVenc - msHoy) / 86_400_000);
}

export function estadoVencimientoCert(fechaYmd: string): { tono: TonoEstado; texto: string } {
  const dias = diasHastaFechaYmd(fechaYmd);
  if (dias === null) return { tono: "info", texto: `Vence el ${fechaYmd}` };
  if (dias < 0) return { tono: "err", texto: `Vencido el ${fechaYmd}` };
  const { critico, aviso } = TOPES_NORMATIVOS.umbrales_cert_arca_dias;
  if (dias <= critico) {
    return {
      tono: "err",
      texto: `Vence en ${dias} ${dias === 1 ? "día" : "días"} (${fechaYmd})`,
    };
  }
  if (dias <= aviso) return { tono: "warn", texto: `Vence en ${dias} días (${fechaYmd})` };
  return { tono: "ok", texto: `Vigente hasta ${fechaYmd}` };
}

export function etiquetaProveedor(p: string): string {
  if (p === "transferencia_3_0") return "Transferencias 3.0";
  if (p === "mercadopago_qr") return "Mercado Pago QR";
  if (p === "mercadopago_point") return "Mercado Pago Point";
  return p;
}
