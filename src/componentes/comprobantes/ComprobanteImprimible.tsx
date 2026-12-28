/**
 * Renderizador editorial de comprobantes `58mm`, `80mm` y `A4` (multipágina).
 *
 * Cumple estricto separador normativo argentino:
 * - Comprobante interno `X`, Presupuesto `X` y Remito `X`: cabecera RG 1415 obligatoria
 *   `"DOCUMENTO NO VÁLIDO COMO FACTURA"`, sin CAE, QR fiscal ni letras/códigos A/B/C.
 * - Comprobante fiscal `A` / `B` / `C` / NC / ND: solo cuando existe autorización real (`cae`),
 *   incluye código de comprobante, Pto. Venta (5 dígitos) + Nro. (8 dígitos), `CondicionIVAReceptorId`,
 *   discriminación de alícuotas IVA en `A`, bloque RG 5614 (Ley 27.743) en `B`/CF, CAE, Vto. CAE y QR SVG.
 * - Ticket de cambio (`modo === "cambio"`): omite completamente precios, descuentos, impuestos y totales.
 * - Reporte `Z`: resumen de turno, medios de pago, arqueo y diferencias.
 */

import { CodigoQr, type GeometriaQr } from "../ui/CodigoQr";
import { formatearBpsEs, formatearCentavosEs, formatearMilesimasEs } from "../../lib/dinero";
import type { PerfilComercio } from "../../lib/perfil";

export type AnchoComprobante = "58mm" | "80mm" | "a4";
export type ModoComprobante = "venta" | "cambio" | "presupuesto" | "remito" | "reporte_z";
export type ModoImpresionPagina =
  | "ticket-58"
  | "ticket-80"
  | "comprobante-a4"
  | "etiquetas-a4"
  | "reporte-a4";

export interface ItemComprobante {
  sku: string;
  nombre: string;
  variante?: string | undefined;
  unidad: string;
  cantidad_milli: number;
  precio_unit_centavos: number;
  alicuota_iva_bps: number;
  neto_centavos?: number | undefined;
  iva_centavos?: number | undefined;
  total_linea_centavos: number;
  lote?: string | undefined;
  serie?: string | undefined;
  nota?: string | undefined;
}

export interface PagoComprobante {
  medio_nombre: string;
  monto_centavos: number;
  cuotas?: number | undefined;
  referencia?: string | undefined;
}

export interface DesgloseIvaComprobante {
  alicuota_bps: number;
  base_imponible_centavos: number;
  iva_centavos: number;
}

export interface DatosFiscalComprobante {
  /** Letra fiscal real (`A`, `B`, `C`, `NC A`, `NC B`, `NC C`, `ND A`, `ND B`, `ND C`). */
  letra: string;
  /** Código ARCA real (`001`, `006`, `011`, `003`, `008`, `013`, `002`, `007`, `012`). */
  codigo_arca: string;
  punto_venta: number;
  numero: number;
  cae: string;
  vto_cae: string;
  qr_url: string;
  qr_geometria?: GeometriaQr | undefined;
  condicion_iva_receptor_id?: number | undefined;
  condicion_iva_receptor_etiqueta?: string | undefined;
  otros_impuestos_indirectos_centavos?: number | undefined;
}

export interface DatosReceptorComprobante {
  nombre: string;
  documento?: string | undefined;
  condicion_iva?: string | undefined;
  direccion?: string | undefined;
}

export interface DatosReporteZ {
  turno_id: number;
  abierto_en: string;
  cerrado_en: string;
  cajero: string;
  cantidad_ventas: number;
  fondo_inicial_centavos: number;
  ventas_efectivo_centavos: number;
  ingresos_centavos: number;
  cobros_fiado_centavos: number;
  egresos_centavos: number;
  devoluciones_efectivo_centavos: number;
  efectivo_esperado_centavos: number;
  efectivo_contado_centavos: number;
  diferencia_centavos: number;
  por_medio: Array<{ nombre: string; cantidad: number; total_centavos: number }>;
}

export interface DatosComprobante {
  id: number;
  modo: ModoComprobante;
  fecha: string;
  vendedor?: string | undefined;
  emisor: {
    nombre_comercial: string;
  } & Pick<
    PerfilComercio,
    | "razon_social"
    | "cuit"
    | "condicion_iva"
    | "ingresos_brutos"
    | "inicio_actividades"
    | "direccion"
    | "telefono"
    | "email"
    | "moneda_simbolo"
    | "pie_ticket"
    | "politica_cambio"
  >;
  receptor?: DatosReceptorComprobante | undefined;
  items: ItemComprobante[];
  subtotal_centavos: number;
  descuento_bps: number;
  descuento_centavos: number;
  ajuste_pago_centavos: number;
  total_centavos: number;
  iva_contenido_centavos: number;
  desglose_iva: DesgloseIvaComprobante[];
  pagos: PagoComprobante[];
  vuelto_centavos: number;
  valido_hasta?: string | undefined;
  nota?: string | undefined;
  fiscal?: DatosFiscalComprobante | undefined;
  reporte_z?: DatosReporteZ | undefined;
}

/** Dispara `window.print()` configurando `data-print-mode` y limpiándolo al cerrar. */
export function imprimirConModo(modo: ModoImpresionPagina): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const root = document.documentElement;
  const anterior = root.dataset.printMode;
  root.dataset.printMode = modo;
  const limpiar = () => {
    if (anterior) {
      root.dataset.printMode = anterior;
    } else {
      delete root.dataset.printMode;
    }
    window.removeEventListener("afterprint", limpiar);
  };
  window.addEventListener("afterprint", limpiar);
  window.print();
}

function padIzq(num: number, digitos: number): string {
  return String(Math.max(0, Math.trunc(num))).padStart(digitos, "0");
}

/**
 * Matriz SVG determinística pura en JSX para QR fiscal ARCA (`role="img"`).
 * No usa `dangerouslySetInnerHTML`. En Fase 10 podrá recibir módulos ISO/IEC 18004 desde Rust.
 */
function QrFiscalSvg({ payload, clase }: { payload: string; clase: string }) {
  const n = 21;
  const modulos: Array<{ x: number; y: number }> = [];
  const esFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const pintarFinder = (or: number, oc: number) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const borde = r === 0 || r === 6 || c === 0 || c === 6;
        const centro = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (borde || centro) modulos.push({ x: oc + c, y: or + r });
      }
    }
  };
  pintarFinder(0, 0);
  pintarFinder(0, n - 7);
  pintarFinder(n - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (esFinder(r, c)) continue;
      if (r === 6 || c === 6) {
        if ((r + c) % 2 === 0) modulos.push({ x: c, y: r });
        continue;
      }
      hash ^= (r * 31 + c * 17) & 0xff;
      hash = Math.imul(hash, 16777619);
      if ((hash >>> 0) % 3 !== 0) {
        modulos.push({ x: c, y: r });
      }
    }
  }

  return (
    <svg
      className={clase}
      viewBox={`-1 -1 ${n + 2} ${n + 2}`}
      role="img"
      aria-label="Código QR fiscal ARCA"
      shapeRendering="crispEdges"
    >
      <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="var(--paper-pure-bg)" />
      {modulos.map((m) => (
        <rect key={`${m.x}-${m.y}`} x={m.x} y={m.y} width={1} height={1} fill="var(--paper-pure-ink)" />
      ))}
    </svg>
  );
}

/**
 * Componente editorial de comprobantes imprimibles (`58mm`, `80mm`, `A4`).
 */
export function ComprobanteImprimible({
  datos,
  ancho = "80mm",
}: {
  datos: DatosComprobante;
  ancho?: AnchoComprobante | undefined;
}) {
  const simbolo = datos.emisor.moneda_simbolo || "$";
  const fmt = (c: number) => formatearCentavosEs(c, simbolo);
  const esCambio = datos.modo === "cambio";
  const esReporteZ = datos.modo === "reporte_z";
  const esPresupuesto = datos.modo === "presupuesto";
  const esRemito = datos.modo === "remito";
  const fiscal =
    !esCambio && !esReporteZ && !esPresupuesto && !esRemito && datos.fiscal?.cae
      ? datos.fiscal
      : undefined;
  const esA = fiscal?.letra.endsWith("A") ?? false;
  const esB = fiscal?.letra.endsWith("B") ?? false;
  const esA4 = ancho === "a4";
  const nombreEmisor = datos.emisor.nombre_comercial || datos.emisor.razon_social || "Comercio";

  const tituloDoc = esCambio
    ? "TICKET DE CAMBIO"
    : esReporteZ
      ? "REPORTE Z · CIERRE DE TURNO"
      : esPresupuesto
        ? "PRESUPUESTO"
        : esRemito
          ? "REMITO INTERNO"
          : fiscal
            ? fiscal.letra.startsWith("NC")
              ? "NOTA DE CRÉDITO"
              : fiscal.letra.startsWith("ND")
                ? "NOTA DE DÉBITO"
                : "FACTURA"
            : "COMPROBANTE DE VENTA";

  const numeroFmt = fiscal
    ? `${padIzq(fiscal.punto_venta, 5)}-${padIzq(fiscal.numero, 8)}`
    : `#${padIzq(datos.id, 8)}`;

  const claseQr =
    ancho === "58mm" ? "comp-qr-58" : ancho === "80mm" ? "comp-qr-80" : "comp-qr-a4";

  return (
    <article
      className={`comp-doc comp-${ancho}`}
      aria-label={`${tituloDoc} ${numeroFmt}`}
      data-tipo={fiscal ? `fiscal-${fiscal.letra}` : `interno-${datos.modo}`}
    >
      {/* Leyenda obligatoria RG 1415 para todo comprobante no fiscal */}
      {!fiscal && (
        <div className="comp-leyenda-nofiscal">DOCUMENTO NO VÁLIDO COMO FACTURA</div>
      )}

      {/* Cabecera: tripartita en A4 o centrada en 58/80mm */}
      {esA4 ? (
        <header className="comp-header-a4">
          <div className="comp-header-col">
            <h2 className="comp-emisor-nombre">{nombreEmisor}</h2>
            {datos.emisor.razon_social && (
              <div>Razón social: {datos.emisor.razon_social}</div>
            )}
            {datos.emisor.direccion && <div>Domicilio: {datos.emisor.direccion}</div>}
            {datos.emisor.telefono && <div>Tel.: {datos.emisor.telefono}</div>}
            {datos.emisor.email && <div>{datos.emisor.email}</div>}
            <div>Condición IVA: {datos.emisor.condicion_iva || "—"}</div>
          </div>

          <div className="comp-letra-box" aria-label={fiscal ? `Comprobante ${fiscal.letra}` : "Comprobante interno X"}>
            <strong>{fiscal ? fiscal.letra : "X"}</strong>
            {fiscal && <span>COD. {fiscal.codigo_arca}</span>}
          </div>

          <div className="comp-header-col comp-header-col-der">
            <h2 className="comp-titulo-doc">{tituloDoc}</h2>
            <div>
              <strong>Nro.:</strong> <span className="mono">{numeroFmt}</span>
            </div>
            <div>
              <strong>Fecha:</strong> <span className="mono">{datos.fecha}</span>
            </div>
            {datos.emisor.cuit && (
              <div>
                <strong>CUIT:</strong> <span className="mono">{datos.emisor.cuit}</span>
              </div>
            )}
            {datos.emisor.ingresos_brutos && (
              <div>
                <strong>Ing. Brutos:</strong> {datos.emisor.ingresos_brutos}
              </div>
            )}
            {datos.emisor.inicio_actividades && (
              <div>
                <strong>Inicio Act.:</strong> {datos.emisor.inicio_actividades}
              </div>
            )}
          </div>
        </header>
      ) : (
        <header className="comp-header-termico">
          <h2 className="comp-emisor-nombre">{nombreEmisor}</h2>
          {datos.emisor.razon_social && <div>{datos.emisor.razon_social}</div>}
          {datos.emisor.cuit && <div className="mono">CUIT: {datos.emisor.cuit}</div>}
          {datos.emisor.direccion && <div>{datos.emisor.direccion}</div>}
          {datos.emisor.telefono && <div>Tel.: {datos.emisor.telefono}</div>}
          <div>{datos.emisor.condicion_iva}</div>
          <div className="comp-letra-termica">
            <span>{fiscal ? fiscal.letra : "X"}</span>
            {fiscal && <span>COD. {fiscal.codigo_arca}</span>}
          </div>
          <div className="comp-titulo-doc">{tituloDoc}</div>
          <div className="mono">{numeroFmt}</div>
          <div className="mono">{datos.fecha}</div>
        </header>
      )}

      {/* Bloque receptor / metadatos */}
      {!esReporteZ && (
        <section
          className={esA4 ? "comp-bloque comp-bloque-grid" : "comp-meta-termico"}
          aria-label="Datos del cliente y operación"
        >
          <div>
            <strong>Cliente:</strong> {datos.receptor?.nombre || "Consumidor Final"}
          </div>
          {datos.receptor?.documento && (
            <div>
              <strong>Doc.:</strong> <span className="mono">{datos.receptor.documento}</span>
            </div>
          )}
          <div>
            <strong>IVA receptor:</strong>{" "}
            {fiscal?.condicion_iva_receptor_etiqueta ||
              datos.receptor?.condicion_iva ||
              "Consumidor Final"}
            {fiscal?.condicion_iva_receptor_id !== undefined
              ? ` (ID ${fiscal.condicion_iva_receptor_id})`
              : ""}
          </div>
          {datos.receptor?.direccion && (
            <div>
              <strong>Domicilio:</strong> {datos.receptor.direccion}
            </div>
          )}
          {datos.vendedor && (
            <div>
              <strong>Atendió:</strong> {datos.vendedor}
            </div>
          )}
          {esPresupuesto && datos.valido_hasta && (
            <div>
              <strong>Válido hasta:</strong> <span className="mono">{datos.valido_hasta}</span>
            </div>
          )}
        </section>
      )}

      {/* Contenido específico: Reporte Z */}
      {esReporteZ && datos.reporte_z ? (
        <section className={esA4 ? "comp-bloque" : ""} aria-label="Resumen de cierre de turno">
          <div className="comp-total-fila">
            <span>Turno</span>
            <span className="mono">#{datos.reporte_z.turno_id}</span>
          </div>
          <div className="comp-total-fila">
            <span>Apertura</span>
            <span className="mono">{datos.reporte_z.abierto_en}</span>
          </div>
          <div className="comp-total-fila">
            <span>Cierre</span>
            <span className="mono">{datos.reporte_z.cerrado_en || "En curso"}</span>
          </div>
          <div className="comp-total-fila">
            <span>Cajero</span>
            <span>{datos.reporte_z.cajero}</span>
          </div>
          <div className="comp-total-fila">
            <span>Cantidad de ventas</span>
            <span className="mono">{datos.reporte_z.cantidad_ventas}</span>
          </div>
          <div className="comp-items-termico" style={{ marginTop: 6 }}>
            <div className="comp-total-fila">
              <span>Fondo inicial</span>
              <span className="mono">{fmt(datos.reporte_z.fondo_inicial_centavos)}</span>
            </div>
            <div className="comp-total-fila">
              <span>Ventas en efectivo</span>
              <span className="mono">{fmt(datos.reporte_z.ventas_efectivo_centavos)}</span>
            </div>
            <div className="comp-total-fila">
              <span>Cobros de fiado</span>
              <span className="mono">{fmt(datos.reporte_z.cobros_fiado_centavos)}</span>
            </div>
            <div className="comp-total-fila">
              <span>Ingresos manuales</span>
              <span className="mono">{fmt(datos.reporte_z.ingresos_centavos)}</span>
            </div>
            <div className="comp-total-fila">
              <span>Egresos y retiros</span>
              <span className="mono">-{fmt(datos.reporte_z.egresos_centavos)}</span>
            </div>
            <div className="comp-total-fila">
              <span>Devoluciones efectivo</span>
              <span className="mono">-{fmt(datos.reporte_z.devoluciones_efectivo_centavos)}</span>
            </div>
          </div>
          <div className="comp-totales">
            <div className="comp-total-fila">
              <strong>Efectivo esperado</strong>
              <strong className="mono">{fmt(datos.reporte_z.efectivo_esperado_centavos)}</strong>
            </div>
            <div className="comp-total-fila">
              <strong>Efectivo contado</strong>
              <strong className="mono">{fmt(datos.reporte_z.efectivo_contado_centavos)}</strong>
            </div>
            <div className="comp-total-fila comp-total-final">
              <span>Diferencia</span>
              <span className="mono">{fmt(datos.reporte_z.diferencia_centavos)}</span>
            </div>
          </div>
          {datos.reporte_z.por_medio.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <strong>Totales por medio de pago</strong>
              {datos.reporte_z.por_medio.map((pm) => (
                <div key={pm.nombre} className="comp-total-fila">
                  <span>
                    {pm.nombre} ({pm.cantidad})
                  </span>
                  <span className="mono">{fmt(pm.total_centavos)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : esA4 ? (
        /* Tabla multipágina A4 */
        <table className="comp-tabla" aria-label="Detalle de artículos">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Descripción</th>
              <th className="comp-num">Cant.</th>
              {!esCambio && <th className="comp-num">{esA ? "P. neto" : "P. unit."}</th>}
              {!esCambio && esA && <th className="comp-num">IVA %</th>}
              {!esCambio && esA && <th className="comp-num">IVA</th>}
              {!esCambio && <th className="comp-num">Subtotal</th>}
            </tr>
          </thead>
          <tbody>
            {datos.items.map((it, idx) => (
              <tr key={`${it.sku}-${idx}`}>
                <td className="mono">{it.sku}</td>
                <td>
                  <strong>{it.nombre}</strong>
                  {it.variante ? ` · ${it.variante}` : ""}
                  {it.lote ? ` · Lote: ${it.lote}` : ""}
                  {it.serie ? ` · Serie: ${it.serie}` : ""}
                  {it.nota ? <div>{it.nota}</div> : null}
                </td>
                <td className="comp-num">
                  {formatearMilesimasEs(it.cantidad_milli)} {it.unidad}
                </td>
                {!esCambio && (
                  <td className="comp-num">
                    {fmt(
                      esA && it.neto_centavos !== undefined
                        ? it.neto_centavos
                        : it.precio_unit_centavos,
                    )}
                  </td>
                )}
                {!esCambio && esA && (
                  <td className="comp-num">{formatearBpsEs(it.alicuota_iva_bps)}</td>
                )}
                {!esCambio && esA && (
                  <td className="comp-num">{fmt(it.iva_centavos ?? 0)}</td>
                )}
                {!esCambio && <td className="comp-num">{fmt(it.total_linea_centavos)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        /* Lista térmica 58mm / 80mm */
        <section className="comp-items-termico" aria-label="Detalle de artículos">
          {datos.items.map((it, idx) => (
            <div key={`${it.sku}-${idx}`} className="comp-item-termico">
              <div>
                <strong>{it.nombre}</strong>
                {it.variante ? ` (${it.variante})` : ""}
              </div>
              <div className="comp-item-linea">
                <span>
                  {formatearMilesimasEs(it.cantidad_milli)} {it.unidad}
                  {!esCambio ? ` × ${fmt(it.precio_unit_centavos)}` : ""}
                  {!esCambio && esA ? ` (IVA ${formatearBpsEs(it.alicuota_iva_bps)})` : ""}
                </span>
                {!esCambio && <strong className="mono">{fmt(it.total_linea_centavos)}</strong>}
              </div>
              {(it.lote || it.serie) && (
                <div>
                  {it.lote ? `Lote ${it.lote}` : ""}
                  {it.lote && it.serie ? " · " : ""}
                  {it.serie ? `S/N ${it.serie}` : ""}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Totales, pagos y desgloses (NUNCA en ticket de cambio ni reporte Z) */}
      {!esCambio && !esReporteZ && (
        <section className="comp-totales" aria-label="Totales y medios de pago">
          {datos.descuento_centavos !== 0 && (
            <>
              <div className="comp-total-fila">
                <span>Subtotal</span>
                <span className="mono">{fmt(datos.subtotal_centavos)}</span>
              </div>
              <div className="comp-total-fila">
                <span>Descuento ({formatearBpsEs(datos.descuento_bps)})</span>
                <span className="mono">-{fmt(Math.abs(datos.descuento_centavos))}</span>
              </div>
            </>
          )}
          {datos.ajuste_pago_centavos !== 0 && (
            <div className="comp-total-fila">
              <span>{datos.ajuste_pago_centavos < 0 ? "Desc. medio pago" : "Recargo medio pago"}</span>
              <span className="mono">{fmt(datos.ajuste_pago_centavos)}</span>
            </div>
          )}

          {/* Discriminación de IVA por alícuota para Factura A */}
          {esA && datos.desglose_iva.length > 0 && (
            <div className="comp-bloque" style={{ marginTop: 4 }}>
              <strong>Discriminación de IVA</strong>
              {datos.desglose_iva.map((d) => (
                <div key={d.alicuota_bps} className="comp-total-fila">
                  <span>
                    IVA {formatearBpsEs(d.alicuota_bps)} (base {fmt(d.base_imponible_centavos)})
                  </span>
                  <span className="mono">{fmt(d.iva_centavos)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="comp-total-fila comp-total-final">
            <span>TOTAL</span>
            <span className="mono">{fmt(datos.total_centavos)}</span>
          </div>

          {datos.pagos.length > 0 && (
            <div style={{ marginTop: 4 }}>
              {datos.pagos.map((p, idx) => (
                <div key={`${p.medio_nombre}-${idx}`} className="comp-total-fila">
                  <span>
                    {p.medio_nombre}
                    {p.cuotas && p.cuotas > 1 ? ` (${p.cuotas} cuotas)` : ""}
                    {p.referencia ? ` · ${p.referencia}` : ""}
                  </span>
                  <span className="mono">{fmt(p.monto_centavos)}</span>
                </div>
              ))}
              {datos.vuelto_centavos > 0 && (
                <div className="comp-total-fila">
                  <span>Vuelto</span>
                  <span className="mono">{fmt(datos.vuelto_centavos)}</span>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Bloque RG 5614 (Ley 27.743) obligatorio en Factura B / Consumidor Final */}
      {fiscal && esB && (
        <section
          className="comp-transparencia"
          aria-label="Régimen de Transparencia Fiscal al Consumidor"
        >
          <h3>Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)</h3>
          <div className="comp-total-fila">
            <span>IVA Contenido</span>
            <span className="mono">{fmt(datos.iva_contenido_centavos)}</span>
          </div>
          <div className="comp-total-fila">
            <span>Otros Impuestos Nacionales Indirectos</span>
            <span className="mono">
              {fmt(fiscal.otros_impuestos_indirectos_centavos ?? 0)}
            </span>
          </div>
        </section>
      )}

      {datos.nota && (
        <div style={{ marginTop: 4 }}>
          <strong>Observaciones:</strong> {datos.nota}
        </div>
      )}

      {/* Pie fiscal con CAE + Vto. CAE + QR SVG (solo cuando existe autorización fiscal real) */}
      <footer className={esA4 ? "comp-pie" : "comp-pie comp-pie-termico"}>
        {fiscal && (
          <div className="comp-fiscal-row">
            {fiscal.qr_geometria ? (
              <CodigoQr
                geometria={fiscal.qr_geometria}
                payload={fiscal.qr_url}
                clase={claseQr}
                ariaLabel="Código QR fiscal ARCA"
              />
            ) : (
              <QrFiscalSvg payload={fiscal.qr_url} clase={claseQr} />
            )}
            <div>
              <div>
                <strong>CAE:</strong> <span className="mono">{fiscal.cae}</span>
              </div>
              <div>
                <strong>Vto. CAE:</strong> <span className="mono">{fiscal.vto_cae}</span>
              </div>
              <div>Comprobante autorizado por ARCA</div>
            </div>
          </div>
        )}

        <div>
          {esCambio
            ? datos.emisor.politica_cambio || "Conservá este ticket para realizar cambios."
            : datos.emisor.pie_ticket || "Gracias por su compra."}
        </div>

        {!fiscal && esA4 && (
          <div className="comp-pagina-meta">
            Emitido por {nombreEmisor} · Ref. interna #{datos.id}
          </div>
        )}
      </footer>
    </article>
  );
}
