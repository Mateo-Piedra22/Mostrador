import { useCallback, useEffect, useState } from "react";
import { BarChart3, FileSpreadsheet, Printer } from "lucide-react";
import { SeccionRespaldos } from "./compartidos/SeccionRespaldos";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { DateRangePicker } from "./ui/DateRangePicker";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearEnteroEs,
  formatearMilesimasEs,
  hoyArgentinaYmd,
  inicioMesArgentinaYmd,
  pluralEs,
} from "../lib/dinero";
import { etiquetaMedioPago } from "../lib/etiquetas";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import {
  descargarArchivoTexto,
  exportarCsvReporte,
  generarReportePnl,
  type ReportePnl,
} from "../lib/reportes_impresion";

export function PanelReportes() {
  const { moduloActivo } = usePerfil();
  const { puede } = useSesion();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");
  const puedeBackup = puede("backup.manage");

  const [desde, setDesde] = useState(() => inicioMesArgentinaYmd());
  const [hasta, setHasta] = useState(() => hoyArgentinaYmd());
  const [reporte, setReporte] = useState<ReportePnl | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargar = useCallback(async () => {
    try {
      const rep = await generarReportePnl(desde, hasta);
      setReporte(rep);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar el reporte P&L."),
      });
    }
  }, [desde, hasta]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarExportar(tipo: "ventas" | "stock" | "pnl") {
    if (!enEntornoTauri()) {
      setMensaje({ tipo: "info", texto: "La exportación CSV requiere la aplicación de escritorio." });
      return;
    }
    try {
      const csv = await exportarCsvReporte(tipo, desde, hasta);
      descargarArchivoTexto(csv.nombre_archivo, csv.contenido_csv);
      setMensaje({ tipo: "ok", texto: `Exportado: ${csv.nombre_archivo}.` });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, `No se pudo exportar CSV de ${tipo}.`),
      });
    }
  }

  const maxMedio = reporte
    ? reporte.medios_pago.reduce((m, it) => Math.max(m, it.total_centavos), 1)
    : 1;

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Reportes y copias de seguridad</h1>
        <p>Resumen de ventas netas, costos, gastos, ranking de productos y respaldos.</p>
      </div>

      {mensaje && (
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <div className="panel-dos-columnas solo-wide">
      <div className="form-stack">
      {reporte && (
        <>
          <section className="metric-grid" aria-label="Indicadores de estado de resultados">
            <div className="metric-cell">
              <div className="metric-lbl">Ventas netas</div>
              <div className="metric-val">{formatearCentavosEs(reporte.ventas_netas_centavos)}</div>
              <div className="metric-sub">
                {formatearEnteroEs(reporte.cantidad_ventas)}{" "}
                {pluralEs(reporte.cantidad_ventas, "ticket", "tickets")} · Dev:{" "}
                {formatearCentavosEs(reporte.devoluciones_centavos)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">CMV neto</div>
              <div className="metric-val">{formatearCentavosEs(reporte.cmv_neto_centavos)}</div>
              <div className="metric-sub">
                Utilidad bruta: {formatearCentavosEs(reporte.utilidad_bruta_centavos)} (
                {formatearBpsEs(reporte.margen_bruto_bps, 1)})
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Gastos operativos</div>
              <div className="metric-val">
                {formatearCentavosEs(reporte.gastos_operativos_centavos)}
              </div>
              <div className="metric-sub">Sin duplicar compras a proveedores</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Resultado neto</div>
              <div
                className="metric-val"
                style={
                  reporte.resultado_neto_centavos < 0 ? { color: "var(--err-text)" } : undefined
                }
              >
                {formatearCentavosEs(reporte.resultado_neto_centavos)}
              </div>
              <div className="metric-sub">
                Margen neto: {formatearBpsEs(reporte.margen_neto_bps, 1)}
              </div>
            </div>
          </section>

          <section className="card form-stack">
            <h2>Desglose por medio de pago</h2>
              {reporte.medios_pago.length > 0 && (
                <div
                  className="barras-reporte-lista"
                  role="list"
                  aria-label="Gráfico de ventas por medio de pago"
                >
                  {reporte.medios_pago.map((m) => {
                    const pct =
                      maxMedio > 0
                        ? Math.max(2, Math.min(100, Math.trunc((m.total_centavos * 100) / maxMedio)))
                        : 0;
                    const label = etiquetaMedioPago(m.medio_pago_codigo);
                    return (
                      <div
                        key={m.medio_pago_codigo}
                        className="barras-reporte-fila"
                        role="listitem"
                        title={`${label}: ${formatearCentavosEs(m.total_centavos)}`}
                      >
                        <span className="barras-reporte-etiqueta">{label}</span>
                        <div className="barras-reporte-pista" aria-hidden="true">
                          <div className="barras-reporte-relleno" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="mono barras-reporte-monto">
                          {formatearCentavosEs(m.total_centavos)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Medios de pago">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Medio</th>
                      <th>Pagos</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reporte.medios_pago.map((m) => (
                      <tr key={m.medio_pago_codigo}>
                        <td>{etiquetaMedioPago(m.medio_pago_codigo)}</td>
                        <td className="mono">{formatearEnteroEs(m.cantidad_pagos)}</td>
                        <td className="mono nowrap">{formatearCentavosEs(m.total_centavos)}</td>
                      </tr>
                    ))}
                    {reporte.medios_pago.length === 0 && (
                      <tr>
                        <td colSpan={3} className="texto-suave">
                          Sin ventas en el período.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
          </section>

          {reporte.alertas_stock.length > 0 && (
            <section className="card">
              <h2>Alertas de stock bajo ({reporte.alertas_stock.length})</h2>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Alertas de stock bajo">
                <table className="data">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Producto</th>
                      <th>Stock actual</th>
                      <th>Mínimo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reporte.alertas_stock.map((a) => (
                      <tr key={a.producto_id}>
                        <td className="mono">{a.sku}</td>
                        <td dir="auto">{a.nombre}</td>
                        <td className="mono">{formatearMilesimasEs(a.stock_milli)}</td>
                        <td className="mono">{formatearMilesimasEs(a.stock_min_milli)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {(lotesActivos || reporte.alertas_vencimiento.length > 0) &&
            reporte.alertas_vencimiento.length > 0 && (
              <section className="card">
                <h2>Lotes próximos a vencer ({reporte.alertas_vencimiento.length})</h2>
                <div className="table-wrap" tabIndex={0} role="region" aria-label="Lotes por vencer">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Producto</th>
                        <th>Lote</th>
                        <th>Vence el</th>
                        <th>Cantidad</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reporte.alertas_vencimiento.map((l, idx) => (
                        <tr key={`${l.sku}-${l.lote}-${idx}`}>
                          <td className="mono">{l.sku}</td>
                          <td dir="auto">{l.nombre}</td>
                          <td className="mono">{l.lote}</td>
                          <td className="mono">{l.vence_el}</td>
                          <td className="mono">{formatearMilesimasEs(l.cantidad_milli)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

          <section className="card">
            <h2>Ranking ABC de productos</h2>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Ranking ABC">
              <table className="data">
                <thead>
                  <tr>
                    <th>Clase</th>
                    <th>SKU</th>
                    <th>Producto</th>
                    <th>Cantidad</th>
                    <th>Facturación</th>
                    <th>Participación</th>
                  </tr>
                </thead>
                <tbody>
                  {reporte.ranking_abc.map((r) => (
                    <tr key={r.sku}>
                      <td>
                        <span
                          className={`chip ${r.clase_abc === "A" ? "ok" : r.clase_abc === "B" ? "info" : ""}`}
                        >
                          {r.clase_abc}
                        </span>
                      </td>
                      <td className="mono">{r.sku}</td>
                      <td dir="auto">{r.nombre}</td>
                      <td className="mono">{formatearMilesimasEs(r.cantidad_milli)}</td>
                      <td className="mono">{formatearCentavosEs(r.facturacion_centavos)}</td>
                      <td className="mono">{formatearBpsEs(r.participacion_bps, 1)}</td>
                    </tr>
                  ))}
                  {reporte.ranking_abc.length === 0 && (
                    <tr>
                      <td colSpan={6} className="texto-suave">
                        Sin datos para ranking ABC.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      </div>

      <div className="form-stack no-print">
        <section className="card no-print form-stack">
          <h2>Período y exportación</h2>
          <DateRangePicker
            desde={desde}
            hasta={hasta}
            onChange={(d, h) => {
              setDesde(d);
              setHasta(h);
            }}
          />
          <div className="form-stack">
            <button type="button" className="btn btn-primario" onClick={() => void cargar()}>
              <BarChart3 size={15} aria-hidden="true" /> Actualizar reporte
            </button>
            <div className="acciones-fila">
              <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("ventas")}>
                <FileSpreadsheet size={14} aria-hidden="true" /> CSV Ventas
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("stock")}>
                <FileSpreadsheet size={14} aria-hidden="true" /> CSV Stock
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("pnl")}>
                <FileSpreadsheet size={14} aria-hidden="true" /> CSV Resultados
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => imprimirConModo("reporte-a4")}
              >
                <Printer size={14} aria-hidden="true" /> Imprimir A4
              </button>
            </div>
          </div>
        </section>

        {reporte && (
          <section className="card form-stack">
            <h2>Valorización de inventario</h2>
            <p>
              A costo:{" "}
              <strong className="mono">
                {formatearCentavosEs(reporte.inventario_costo_centavos)}
              </strong>
            </p>
            <p>
              A precio de venta:{" "}
              <strong className="mono">
                {formatearCentavosEs(reporte.inventario_venta_centavos)}
              </strong>
            </p>
            <p className="texto-suave">
              Alertas stock bajo: {formatearEnteroEs(reporte.alertas_stock.length)}
              {lotesActivos || reporte.alertas_vencimiento.length > 0
                ? ` · Lotes por vencer (30 d.): ${formatearEnteroEs(reporte.alertas_vencimiento.length)}`
                : ""}
            </p>
          </section>
        )}
      </div>
      </div>

      <SeccionRespaldos puedeBackup={puedeBackup} ocultarEnImpresion />
    </div>
  );
}
