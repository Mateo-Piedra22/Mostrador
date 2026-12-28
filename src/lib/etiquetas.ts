/**
 * Diccionario único de etiquetas legibles `es-AR` para enums internos de la base de datos.
 * Evita mostrar códigos técnicos crudos (`qr`, `cobro_fiado`, `responsable_inscripto`) en la UI.
 */

const MEDIOS_PAGO: Record<string, string> = {
  efectivo: "Efectivo",
  transferencia: "Transferencia",
  banco: "Transferencia bancaria",
  qr: "QR / Billetera",
  mercado_pago: "Mercado Pago",
  mercadopago: "Mercado Pago",
  mercadopago_qr: "Mercado Pago QR",
  mercadopago_point: "Mercado Pago Point",
  debito: "Débito",
  tarjeta_debito: "Tarjeta Débito",
  credito: "Crédito",
  tarjeta_credito: "Tarjeta Crédito",
  fiado: "Cuenta corriente",
  cuenta_corriente: "Cuenta corriente",
};

const CONDICIONES_IVA: Record<string, string> = {
  consumidor_final: "Cons. Final",
  responsable_inscripto: "Resp. Inscripto",
  monotributo: "Monotributo",
  responsable_monotributo: "Monotributo",
  exento: "Exento",
};

const TIPOS_MOV_CAJA: Record<string, string> = {
  apertura: "Apertura",
  ingreso: "Ingreso",
  egreso: "Egreso",
  retiro: "Retiro",
  cobro_fiado: "Cobro cta. cte.",
  devolucion: "Devolución",
  anulacion: "Anulación",
  pago_proveedor: "Pago proveedor",
};

/** Traduce un código de medio de pago a etiqueta legible `es-AR`. */
export function etiquetaMedioPago(codigo: string): string {
  const clave = codigo.trim().toLowerCase();
  return MEDIOS_PAGO[clave] ?? codigo.replaceAll("_", " ");
}

/** Traduce un código de condición IVA a etiqueta compacta `es-AR`. */
export function etiquetaCondicionIva(codigo: string): string {
  const clave = codigo.trim().toLowerCase();
  return CONDICIONES_IVA[clave] ?? codigo.replaceAll("_", " ");
}

/** Traduce un tipo de movimiento de caja a etiqueta legible `es-AR`. */
export function etiquetaMovimientoCaja(tipo: string): string {
  const clave = tipo.trim().toLowerCase();
  return TIPOS_MOV_CAJA[clave] ?? tipo.replaceAll("_", " ");
}
