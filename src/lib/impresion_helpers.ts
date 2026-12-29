/**
 * Conversores puros desde DTOs de backend (`ComprobanteVentaDto`, `VentaDetalle`, `TurnoCaja`,
 * `PresupuestoDetalle`) hacia `DatosComprobante` editorial imprimible.
 */

import type {
  DatosComprobante,
  ItemComprobante,
} from "../componentes/comprobantes/ComprobanteImprimible";
import { calcularIvaIncluido, parsearEnteroNoNegativo } from "./dinero";
import type { PerfilComercio } from "./perfil";
import type { ComprobanteVentaDto } from "./reportes_impresion";
import type { PresupuestoDetalle, TurnoCaja, VentaDetalle } from "./transacciones";

const ETIQUETAS_CONDICION_IVA: Record<string, string> = {
  consumidor_final: "Consumidor Final",
  cf: "Consumidor Final",
  responsable_inscripto: "Responsable Inscripto",
  ri: "Responsable Inscripto",
  monotributo: "Responsable Monotributo",
  responsable_monotributo: "Responsable Monotributo",
  exento: "IVA Sujeto Exento",
  sujeto_exento: "IVA Sujeto Exento",
  no_responsable: "No Responsable",
  no_categorizado: "Sujeto No Categorizado",
  proveedor_exterior: "Proveedor del Exterior",
  cliente_exterior: "Cliente del Exterior",
  iva_no_alcanzado: "IVA No Alcanzado",
};

/** Convierte un código de condición frente al IVA del backend en etiqueta legible `es-AR`. */
export function formatearCondicionIva(raw: string): string | undefined {
  const limpio = raw.trim();
  if (!limpio) return undefined;
  return ETIQUETAS_CONDICION_IVA[limpio.toLowerCase()] ?? limpio;
}

function calcularFechaVencimientoEs(fecha: string, validoDias: number): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha.trim());
  if (!m) return undefined;
  const anio = parsearEnteroNoNegativo(m[1] ?? "");
  const mes = parsearEnteroNoNegativo(m[2] ?? "");
  const dia = parsearEnteroNoNegativo(m[3] ?? "");
  if (anio === null || mes === null || dia === null || mes < 1 || mes > 12 || dia < 1 || dia > 31) {
    return undefined;
  }
  const venc = new Date(Date.UTC(anio, mes - 1, dia + Math.max(0, Math.trunc(validoDias))));
  const dd = String(venc.getUTCDate()).padStart(2, "0");
  const mm = String(venc.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = String(venc.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

function emisorDesdePerfil(perfil: PerfilComercio): DatosComprobante["emisor"] {
  return {
    nombre_comercial: perfil.nombre_comercio,
    razon_social: perfil.razon_social,
    cuit: perfil.cuit,
    condicion_iva: formatearCondicionIva(perfil.condicion_iva) ?? "",
    ingresos_brutos: perfil.ingresos_brutos,
    inicio_actividades: perfil.inicio_actividades,
    direccion: perfil.direccion,
    telefono: perfil.telefono,
    email: perfil.email,
    moneda_simbolo: perfil.moneda_simbolo || "$",
    pie_ticket: perfil.pie_ticket,
    politica_cambio: perfil.politica_cambio,
  };
}

/** Convierte el DTO estructurado `obtener_comprobante_venta` (X o fiscal real). */
export function comprobanteDtoADatos(
  dto: ComprobanteVentaDto,
  modo: "venta" | "cambio" | "remito" = "venta",
): DatosComprobante {
  const items: ItemComprobante[] = dto.items.map((it) => {
    const iva = calcularIvaIncluido(it.total_linea_centavos, it.alicuota_iva_bps);
    return {
      sku: it.sku,
      nombre: it.nombre,
      variante: it.variante || undefined,
      unidad: it.unidad,
      cantidad_milli: it.cantidad_milli,
      precio_unit_centavos: it.precio_unit_centavos,
      alicuota_iva_bps: it.alicuota_iva_bps,
      neto_centavos: it.total_linea_centavos - iva,
      iva_centavos: iva,
      total_linea_centavos: it.total_linea_centavos,
      lote: it.lote || undefined,
      serie: it.series.length > 0 ? it.series.join(", ") : undefined,
      nota: it.nota || undefined,
    };
  });

  const esFiscalReal = dto.es_fiscal && Boolean(dto.cae);
  const [ptoRaw = "1", nroRaw = String(dto.venta_id)] = dto.numero_formateado.split("-");
  const codigoPorTipo: Record<string, string> = {
    A: "001",
    B: "006",
    C: "011",
    NCA: "003",
    NCB: "008",
    NCC: "013",
  };
  const letraPorTipo: Record<string, string> = {
    A: "A",
    B: "B",
    C: "C",
    NCA: "NC A",
    NCB: "NC B",
    NCC: "NC C",
  };

  return {
    id: dto.venta_id,
    modo,
    fecha: dto.fecha,
    vendedor: dto.vendedor_nombre || undefined,
    emisor: {
      nombre_comercial: dto.emisor.nombre_comercio,
      razon_social: dto.emisor.razon_social,
      cuit: dto.emisor.cuit,
      condicion_iva: formatearCondicionIva(dto.emisor.condicion_iva) ?? "",
      ingresos_brutos: dto.emisor.ingresos_brutos,
      inicio_actividades: dto.emisor.inicio_actividades,
      direccion: dto.emisor.direccion,
      telefono: dto.emisor.telefono,
      email: dto.emisor.email,
      moneda_simbolo: dto.emisor.moneda_simbolo || "$",
      pie_ticket: dto.emisor.pie_ticket,
      politica_cambio: dto.emisor.politica_cambio,
    },
    receptor: {
      nombre: dto.cliente.nombre || "Consumidor Final",
      documento: dto.cliente.documento || undefined,
      condicion_iva: formatearCondicionIva(dto.cliente.condicion_iva),
      direccion: dto.cliente.direccion || undefined,
    },
    items,
    subtotal_centavos: dto.subtotal_centavos,
    descuento_bps: dto.descuento_bps,
    descuento_centavos: dto.descuento_centavos,
    ajuste_pago_centavos: dto.ajuste_pago_centavos,
    total_centavos: dto.total_centavos,
    iva_contenido_centavos: dto.iva_total_centavos,
    desglose_iva: dto.desglose_iva.map((d) => ({
      alicuota_bps: d.alicuota_bps,
      base_imponible_centavos: d.base_imponible_centavos,
      iva_centavos: d.iva_centavos,
    })),
    pagos: dto.pagos.map((p) => ({
      medio_nombre: p.medio_pago_nombre,
      monto_centavos: p.monto_centavos,
      cuotas: p.cuotas > 1 ? p.cuotas : undefined,
      referencia: p.referencia || undefined,
    })),
    vuelto_centavos: dto.vuelto_centavos,
    nota: dto.nota || undefined,
    fiscal: esFiscalReal
      ? {
          letra: letraPorTipo[dto.tipo] ?? dto.tipo,
          codigo_arca: codigoPorTipo[dto.tipo] ?? "",
          punto_venta: parsearEnteroNoNegativo(ptoRaw) ?? 1,
          numero: parsearEnteroNoNegativo(nroRaw) ?? dto.venta_id,
          cae: dto.cae,
          vto_cae: dto.cae_vencimiento,
          qr_url: dto.qr_url,
          qr_geometria: dto.qr_geometria ?? undefined,
          condicion_iva_receptor_etiqueta: formatearCondicionIva(dto.cliente.condicion_iva),
          otros_impuestos_indirectos_centavos: dto.otros_impuestos_indirectos_centavos ?? 0,
        }
      : undefined,
  };
}

/** Fallback local: construye un comprobante `X` o ticket de cambio desde `VentaDetalle`. */
export function ventaAComprobante(
  venta: VentaDetalle,
  perfil: PerfilComercio,
  modo: "venta" | "cambio" | "remito" = "venta",
): DatosComprobante {
  const items: ItemComprobante[] = venta.items.map((it) => {
    const iva = calcularIvaIncluido(it.total_linea_centavos, it.alicuota_iva_bps);
    return {
      sku: it.sku,
      nombre: it.nombre,
      variante: it.variante || undefined,
      unidad: it.unidad,
      cantidad_milli: it.cantidad_milli,
      precio_unit_centavos: it.precio_unit_centavos,
      alicuota_iva_bps: it.alicuota_iva_bps,
      neto_centavos: it.total_linea_centavos - iva,
      iva_centavos: iva,
      total_linea_centavos: it.total_linea_centavos,
      nota: it.nota || undefined,
    };
  });

  const mapaIva = new Map<number, { base: number; iva: number }>();
  for (const it of items) {
    const prev = mapaIva.get(it.alicuota_iva_bps) ?? { base: 0, iva: 0 };
    const iva = it.iva_centavos ?? 0;
    mapaIva.set(it.alicuota_iva_bps, {
      base: prev.base + (it.total_linea_centavos - iva),
      iva: prev.iva + iva,
    });
  }

  return {
    id: venta.id,
    modo,
    fecha: venta.fecha,
    vendedor: venta.vendedor_nombre || undefined,
    emisor: emisorDesdePerfil(perfil),
    receptor: {
      nombre: venta.cliente_nombre || "Consumidor Final",
    },
    items,
    subtotal_centavos: venta.subtotal_centavos,
    descuento_bps: venta.descuento_bps,
    descuento_centavos: venta.descuento_centavos,
    ajuste_pago_centavos: venta.ajuste_pago_centavos,
    total_centavos: venta.total_centavos,
    iva_contenido_centavos: venta.iva_centavos,
    desglose_iva: Array.from(mapaIva.entries()).map(([alicuota_bps, d]) => ({
      alicuota_bps,
      base_imponible_centavos: d.base,
      iva_centavos: d.iva,
    })),
    pagos: venta.pagos.map((p) => ({
      medio_nombre: p.medio_pago_nombre,
      monto_centavos: p.monto_centavos,
      cuotas: p.cuotas > 1 ? p.cuotas : undefined,
      referencia: p.referencia || undefined,
    })),
    vuelto_centavos: venta.vuelto_centavos,
    nota: venta.nota || undefined,
  };
}

/** Construye un Presupuesto `X` imprimible (RG 1415) con ítems, IVA y cliente reales. */
export function presupuestoDetalleAComprobante(
  detalle: PresupuestoDetalle,
  perfil: PerfilComercio,
): DatosComprobante {
  const p = detalle.resumen;
  const items: ItemComprobante[] = detalle.items.map((it) => {
    const iva = calcularIvaIncluido(it.total_linea_centavos, it.alicuota_iva_bps);
    return {
      sku: it.sku,
      nombre: it.nombre,
      variante: it.variante || undefined,
      unidad: it.unidad,
      cantidad_milli: it.cantidad_milli,
      precio_unit_centavos: it.precio_unit_centavos,
      alicuota_iva_bps: it.alicuota_iva_bps,
      neto_centavos: it.total_linea_centavos - iva,
      iva_centavos: iva,
      total_linea_centavos: it.total_linea_centavos,
    };
  });

  const mapaIva = new Map<number, { base: number; iva: number }>();
  let ivaTotal = 0;
  for (const it of items) {
    const iva = it.iva_centavos ?? 0;
    ivaTotal += iva;
    const prev = mapaIva.get(it.alicuota_iva_bps) ?? { base: 0, iva: 0 };
    mapaIva.set(it.alicuota_iva_bps, {
      base: prev.base + (it.total_linea_centavos - iva),
      iva: prev.iva + iva,
    });
  }

  return {
    id: p.id,
    modo: "presupuesto",
    fecha: p.fecha,
    vendedor: p.vendedor_nombre || undefined,
    emisor: emisorDesdePerfil(perfil),
    receptor: {
      nombre: p.cliente_nombre || "Consumidor Final",
      documento: detalle.cliente_documento || undefined,
      condicion_iva: formatearCondicionIva(detalle.cliente_condicion_iva),
      direccion: detalle.cliente_direccion || undefined,
    },
    items,
    subtotal_centavos: detalle.subtotal_centavos,
    descuento_bps: detalle.descuento_bps,
    descuento_centavos: detalle.descuento_centavos,
    ajuste_pago_centavos: 0,
    total_centavos: p.total_centavos,
    iva_contenido_centavos: ivaTotal,
    desglose_iva: Array.from(mapaIva.entries()).map(([alicuota_bps, d]) => ({
      alicuota_bps,
      base_imponible_centavos: d.base,
      iva_centavos: d.iva,
    })),
    pagos: [],
    vuelto_centavos: 0,
    valido_hasta: calcularFechaVencimientoEs(p.fecha, p.valido_dias),
    nota: p.nota || undefined,
  };
}

/** Construye un Reporte `Z` imprimible usando únicamente los datos reales de `TurnoCaja`. */
export function turnoAReporteZ(turno: TurnoCaja, perfil: PerfilComercio): DatosComprobante {
  const esperado = turno.esperado_centavos ?? 0;
  const contado = turno.contado_centavos;
  const dif = turno.diferencia_centavos ?? contado - esperado;

  return {
    id: turno.id,
    modo: "reporte_z",
    fecha: turno.cerrado_en ?? turno.abierto_en,
    emisor: emisorDesdePerfil(perfil),
    items: [],
    subtotal_centavos: 0,
    descuento_bps: 0,
    descuento_centavos: 0,
    ajuste_pago_centavos: 0,
    total_centavos: contado,
    iva_contenido_centavos: 0,
    desglose_iva: [],
    pagos: [],
    vuelto_centavos: 0,
    reporte_z: {
      turno_id: turno.id,
      abierto_en: turno.abierto_en,
      cerrado_en: turno.cerrado_en ?? "",
      cajero: turno.usuario_nombre?.trim() || "Sin asignar",
      cantidad_ventas: turno.totales.cantidad_ventas,
      fondo_inicial_centavos: turno.fondo_inicial_centavos,
      ventas_efectivo_centavos: turno.totales.ventas_efectivo_centavos ?? 0,
      ingresos_centavos: turno.totales.ingresos_centavos ?? 0,
      cobros_fiado_centavos: turno.totales.cobros_fiado_centavos ?? 0,
      egresos_centavos: turno.totales.egresos_centavos ?? 0,
      devoluciones_efectivo_centavos: turno.totales.devoluciones_efectivo_centavos ?? null,
      efectivo_esperado_centavos: esperado,
      efectivo_contado_centavos: contado,
      diferencia_centavos: dif,
      por_medio: turno.totales.por_medio.map((pm) => ({
        nombre: pm.medio_nombre,
        cantidad: pm.cantidad_pagos ?? null,
        total_centavos: pm.monto_centavos ?? 0,
      })),
    },
  };
}
