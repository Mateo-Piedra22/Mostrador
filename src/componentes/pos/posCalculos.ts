/**
 * Tipos, cálculos exactos (enteros / `bigint`, sin flotantes) y helpers propios del POS.
 * Mantiene paridad con `src-tauri/src/transacciones/ventas.rs` y `src-tauri/src/core/dinero.rs`.
 */

import { CLAVE_SESION_CARRITO_FALLBACK } from "../../lib/constantes";
import {
  aplicarBpsHalfUp,
  calcularIvaIncluido,
  calcularTotalLinea,
  parsearCentavosEs,
  redondearComercial,
} from "../../lib/dinero";
import type { ListaPrecio, Promocion } from "../../lib/catalogo";
import type {
  DenominacionEfectivo,
  EstadoCarrito,
  LineaCarrito,
  MedioPago,
} from "../../lib/transacciones";

export const LIMITE_CATALOGO_POS = 500;
export const CLAVE_SESION_CARRITO_DEFAULT = CLAVE_SESION_CARRITO_FALLBACK;

export const ESTADO_CARRITO_VACIO: EstadoCarrito = {
  lineas: [],
  descuento_bps: 0,
  cliente_id: null,
  nota: "",
  presupuesto_origen_id: null,
};

export const DENOMINACIONES_RESPALDO_CENTAVOS = [
  100_000,
  200_000,
  500_000,
  1_000_000,
  2_000_000,
] as const;

export type VistaPos = "todos" | "favoritos";
export type OrdenPos = "favoritos" | "nombre" | "precio_asc" | "precio_desc" | "stock_desc";
export type EstadoTurnoPos = "cargando" | "abierta" | "cerrada" | "desconocido";

export interface TramoPagoUi {
  id: string;
  codigo: string;
  montoTexto: string;
  cuotas: number;
  referencia: string;
}

export interface AjusteTramoCalculado {
  id: string;
  codigo: string;
  montoCentavos: number;
  baseNetaCentavos: number;
  ajusteCentavos: number;
  ajusteBps: number;
}

export interface CalculoCobroPos {
  subtotal: number;
  descuentoCentavos: number;
  baseNeta: number;
  ajustesPorTramo: AjusteTramoCalculado[];
  ajustePagoCentavos: number;
  totalNeto: number;
  ivaTotalEstimado: number;
  hayTramoInvalido: boolean;
  sumaPagos: number;
  sumaBaseNeta: number;
  diferenciaBase: number;
  faltanteParaUltimoTramo: number;
  excedenteMulti: number;
  pagoMixtoDescuadrado: boolean;
  hayEfectivo: boolean;
  montoEfectivo: number;
  requiereClientePorMedio: boolean;
}

/** División entera `bigint` con redondeo half-up exacto (`div_redondear_half_up_i128`). */
export function divRedondearHalfUpBigInt(numerador: bigint, denominador: bigint): bigint {
  if (denominador === 0n) return 0n;
  const negativo = (numerador < 0n) !== (denominador < 0n);
  const num = numerador < 0n ? -numerador : numerador;
  const den = denominador < 0n ? -denominador : denominador;
  const cociente = num / den;
  const resto = num % den;
  const mag = resto * 2n >= den ? cociente + 1n : cociente;
  return negativo && mag !== 0n ? -mag : mag;
}

export function quitarClaveDraft(
  mapa: Record<string, string>,
  clave: string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(mapa).filter(([k]) => k !== clave));
}

export function aplicarListaPrecio(precioBase: number, lista: ListaPrecio | null): number {
  if (!lista || lista.ajuste_bps === 0) return precioBase;
  return Math.max(0, precioBase + aplicarBpsHalfUp(precioBase, lista.ajuste_bps));
}

/** Aplica la promoción vigente más favorable al producto (paridad con `ventas.rs`, incluye N×M y combo). */
export function aplicarPromocionesPos(
  precioBaseCentavos: number,
  productoId: number,
  cantidadMilli: number,
  promos: Promocion[],
  hoyYmd: string,
): number {
  let mejor = precioBaseCentavos;
  for (const promo of promos) {
    if (!promo.activa) continue;
    if (promo.desde.trim() && promo.desde > hoyYmd) continue;
    if (promo.hasta.trim() && promo.hasta < hoyYmd) continue;
    let reglas: Record<string, unknown>;
    try {
      const parsed = JSON.parse(promo.reglas_json) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      reglas = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const pid = reglas["producto_id"];
    if (typeof pid !== "number" || Math.trunc(pid) !== productoId) continue;
    let candidato = precioBaseCentavos;
    if (promo.tipo === "precio_fijo" || promo.tipo === "combo") {
      const pf = reglas["precio_centavos"];
      if (typeof pf === "number" && Number.isFinite(pf) && pf >= 0) {
        candidato = Math.trunc(pf);
      } else {
        continue;
      }
    } else if (promo.tipo === "descuento_pct") {
      const bps = reglas["bps"];
      if (typeof bps !== "number" || !Number.isFinite(bps)) continue;
      const bpsSeguro = Math.min(10_000, Math.max(0, Math.trunc(bps)));
      candidato = Math.max(0, precioBaseCentavos - aplicarBpsHalfUp(precioBaseCentavos, bpsSeguro));
    } else if (promo.tipo === "nxm") {
      const lleva = reglas["lleva"];
      const paga = reglas["paga"];
      if (
        typeof lleva !== "number" ||
        typeof paga !== "number" ||
        !Number.isInteger(lleva) ||
        !Number.isInteger(paga) ||
        lleva < 2 ||
        paga < 1 ||
        paga >= lleva ||
        cantidadMilli < lleva * 1000
      ) {
        continue;
      }
      const bpsDescuento = Math.floor(
        (10_000 * (lleva - paga) + Math.floor(lleva / 2)) / lleva,
      );
      candidato = Math.max(
        0,
        precioBaseCentavos - aplicarBpsHalfUp(precioBaseCentavos, Math.min(10_000, bpsDescuento)),
      );
    } else {
      continue;
    }
    if (candidato < mejor) mejor = candidato;
  }
  return mejor;
}

export function leerPosLocal(clave: string): string | null {
  try {
    return window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

export function guardarPosLocal(clave: string, valor: string): void {
  try {
    window.localStorage.setItem(clave, valor);
  } catch {
    // Ignorar errores de cuota o sandbox restringido.
  }
}

export function esCodigoCobroDigital(codigo: string): boolean {
  return /qr|mp|mercado|point|transfer/i.test(codigo);
}

/** Parsea `cuotas_csv` (ej. `"1,3,6,12"`) en enteros únicos ordenados (`>= 1`). */
export function parsearCuotasCsv(csv: string): number[] {
  const valores = new Set<number>();
  for (const parte of csv.split(",")) {
    const limpio = parte.trim();
    if (!/^[0-9]+$/.test(limpio)) continue;
    const n = Number(limpio);
    if (Number.isSafeInteger(n) && n >= 1 && n <= 48) {
      valores.add(n);
    }
  }
  if (valores.size === 0) return [1];
  return Array.from(valores).sort((a, b) => a - b);
}

/** Convierte centavos enteros a formato editable `es-AR` sin separador de miles. */
export function centavosAInputEs(centavos: number): string {
  const seguro = Math.max(0, Math.trunc(centavos));
  const pesos = Math.trunc(seguro / 100);
  const resto = seguro % 100;
  return `${pesos},${String(resto).padStart(2, "0")}`;
}

/** Formatea los atributos JSON de una variante a texto legible compacto. */
export function formatearEtiquetaVariante(atributosJson: string, skuVariante: string): string {
  const limpio = atributosJson.trim();
  if (limpio) {
    try {
      const parsed = JSON.parse(limpio) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const valores = Object.values(parsed)
          .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
          .map((v) => String(v).trim())
          .filter(Boolean);
        if (valores.length > 0) return valores.join(" / ");
      }
    } catch {
      // Si no es JSON válido, usar SKU de variante.
    }
  }
  return skuVariante.trim() || "Variante";
}

/**
 * Calcula subtotal, descuento global, ajuste por medio de pago en pago simple o N-mixto,
 * IVA incluido prorrateado DESPUÉS de descuento y ajuste, vuelto solo sobre efectivo y validaciones.
 * Paridad directa con `src-tauri/src/transacciones/ventas.rs`.
 */
export function calcularCobroPos({
  lineas,
  descuentoBps,
  tramos,
  medios,
  redondeoPesos = 0,
}: {
  lineas: LineaCarrito[];
  descuentoBps: number;
  tramos: TramoPagoUi[];
  medios: MedioPago[];
  redondeoPesos?: number | undefined;
}): CalculoCobroPos {
  const mapaMedios = new Map<string, MedioPago>();
  for (const m of medios) mapaMedios.set(m.codigo, m);

  const subtotal = lineas.reduce(
    (acc, l) => acc + calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
    0,
  );
  const descuentoCentavos = aplicarBpsHalfUp(subtotal, descuentoBps);
  const baseNeta = Math.max(0, subtotal - descuentoCentavos);

  const esSimple = tramos.length <= 1;
  const ajustesPorTramo: AjusteTramoCalculado[] = [];
  let hayTramoInvalido = false;
  let sumaPagos = 0;
  let sumaBaseNeta = 0;
  let ajustePagoCentavos = 0;
  let hayEfectivo = false;
  let montoEfectivo = 0;
  let requiereClientePorMedio = false;

  if (esSimple) {
    const t0 = tramos[0];
    const medio = t0 ? mapaMedios.get(t0.codigo) : undefined;
    const ajusteBps = medio?.ajuste_bps ?? 0;
    ajustePagoCentavos = ajusteBps === 0 ? 0 : aplicarBpsHalfUp(baseNeta, ajusteBps);
    const totalSimple = redondearComercial(
      Math.max(0, baseNeta + ajustePagoCentavos),
      redondeoPesos,
    );
    sumaPagos = totalSimple;
    sumaBaseNeta = baseNeta;
    if (medio?.impacta_caja_fisica) {
      hayEfectivo = true;
      montoEfectivo = totalSimple;
    }
    if (medio?.requiere_cliente) {
      requiereClientePorMedio = true;
    }
    if (t0) {
      ajustesPorTramo.push({
        id: t0.id,
        codigo: t0.codigo,
        montoCentavos: totalSimple,
        baseNetaCentavos: baseNeta,
        ajusteCentavos: ajustePagoCentavos,
        ajusteBps,
      });
    }
  } else {
    for (const t of tramos) {
      const medio = mapaMedios.get(t.codigo);
      const ajusteBps = medio?.ajuste_bps ?? 0;
      const txt = t.montoTexto.trim();
      const parsed = txt === "" ? 0 : parsearCentavosEs(txt);
      if (txt !== "" && parsed === null) {
        hayTramoInvalido = true;
      }
      const monto = parsed !== null && parsed > 0 ? parsed : 0;

      if (medio?.impacta_caja_fisica) {
        hayEfectivo = true;
        montoEfectivo += monto;
      }
      if (medio?.requiere_cliente && monto > 0) {
        requiereClientePorMedio = true;
      }

      let baseTramo = monto;
      let ajusteTramo = 0;
      if (monto > 0 && ajusteBps !== 0) {
        const denom = 10_000n + BigInt(Math.trunc(ajusteBps));
        if (denom <= 0n) {
          hayTramoInvalido = true;
          baseTramo = 0;
          ajusteTramo = 0;
        } else {
          const baseBI = divRedondearHalfUpBigInt(BigInt(monto) * 10_000n, denom);
          baseTramo = Number(baseBI);
          ajusteTramo = monto - baseTramo;
        }
      }

      sumaPagos += monto;
      sumaBaseNeta += baseTramo;
      ajustePagoCentavos += ajusteTramo;
      ajustesPorTramo.push({
        id: t.id,
        codigo: t.codigo,
        montoCentavos: monto,
        baseNetaCentavos: baseTramo,
        ajusteCentavos: ajusteTramo,
        ajusteBps,
      });
    }
  }

  const tolerancia = Math.max(1, tramos.length);
  const diferenciaBase = esSimple ? 0 : baseNeta - sumaBaseNeta;
  const pagoMixtoDescuadrado =
    !esSimple && (hayTramoInvalido || Math.abs(diferenciaBase) > tolerancia);

  const totalNeto = esSimple
    ? sumaPagos
    : redondearComercial(
        !pagoMixtoDescuadrado && sumaPagos > 0
          ? sumaPagos
          : Math.max(0, baseNeta + ajustePagoCentavos),
        redondeoPesos,
      );

  // Calcula el monto exacto necesario en el último tramo considerando su `ajuste_bps`.
  let faltanteParaUltimoTramo = 0;
  if (!esSimple && !hayTramoInvalido && diferenciaBase > tolerancia) {
    const ultimo = ajustesPorTramo[ajustesPorTramo.length - 1];
    if (ultimo) {
      const baseOtras = sumaBaseNeta - ultimo.baseNetaCentavos;
      const baseNecesariaUltimo = Math.max(0, baseNeta - baseOtras);
      const montoNecesarioUltimo =
        baseNecesariaUltimo + aplicarBpsHalfUp(baseNecesariaUltimo, ultimo.ajusteBps);
      faltanteParaUltimoTramo = Math.max(0, montoNecesarioUltimo - ultimo.montoCentavos);
    }
  }

  const excedenteMulti =
    !esSimple && !hayTramoInvalido && diferenciaBase < -tolerancia
      ? Math.max(0, -diferenciaBase)
      : 0;

  // IVA incluido prorrateado por línea DESPUÉS de descuento global y ajuste de medio de pago.
  let ivaTotalEstimado = 0;
  if (subtotal > 0 && totalNeto > 0) {
    for (const l of lineas) {
      const totalLinea = calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli);
      const baseLinea = Number(
        divRedondearHalfUpBigInt(BigInt(totalNeto) * BigInt(totalLinea), BigInt(subtotal)),
      );
      ivaTotalEstimado += calcularIvaIncluido(baseLinea, l.alicuota_iva_bps);
    }
  }

  return {
    subtotal,
    descuentoCentavos,
    baseNeta,
    ajustesPorTramo,
    ajustePagoCentavos,
    totalNeto,
    ivaTotalEstimado,
    hayTramoInvalido,
    sumaPagos,
    sumaBaseNeta,
    diferenciaBase,
    faltanteParaUltimoTramo,
    excedenteMulti,
    pagoMixtoDescuadrado,
    hayEfectivo,
    montoEfectivo,
    requiereClientePorMedio,
  };
}

/**
 * Sugiere importes rápidos de efectivo a partir de las denominaciones activas de SQLite
 * (con respaldo local si la tabla está vacía o en modo vista previa).
 */
export function calcularBilletesRapidos(
  montoEfectivo: number,
  denominaciones: DenominacionEfectivo[],
): number[] {
  if (montoEfectivo <= 0) return [];
  const activas = denominaciones
    .filter((d) => d.activa && d.valor_centavos > 0)
    .map((d) => Math.trunc(d.valor_centavos))
    .sort((a, b) => a - b);
  const base = activas.length > 0 ? activas : [...DENOMINACIONES_RESPALDO_CENTAVOS];

  const sugeridos = new Set<number>([montoEfectivo]);
  for (const denom of base) {
    if (denom <= 0) continue;
    const red = Math.ceil(montoEfectivo / denom) * denom;
    if (red > montoEfectivo) sugeridos.add(red);
    if (denom > montoEfectivo) sugeridos.add(denom);
  }
  return Array.from(sugeridos)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

/** Cola FIFO de promesas para serializar escrituras IPC (`guardarCarritoActivo`) sin carreras. */
export function crearColaSerializada() {
  let cola: Promise<void> = Promise.resolve();
  return {
    encolar(tarea: () => Promise<void>): Promise<void> {
      const ejecucion = cola.catch(() => undefined).then(tarea);
      cola = ejecucion.catch(() => undefined);
      return ejecucion;
    },
  };
}
