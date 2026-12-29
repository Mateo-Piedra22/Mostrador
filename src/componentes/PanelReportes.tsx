import { useCallback, useEffect, useState } from "react";
import { BarChart3, FileSpreadsheet, Printer } from "lucide-react";
import { SeccionRespaldos } from "./compartidos/SeccionRespaldos";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { DateRangePicker } from "./ui/DateRangePicker";
import { KpiStrip, type KpiItem } from "./ui/KpiStrip";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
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

function calcularParticipacionBps(montoCentavos: number, totalCentavos: number): number {
  if (totalCentavos <= 0 || montoCentavos <= 0) return 0;
  const monto = BigInt(montoCentavos);
  const total = BigInt(totalCentavos);
  return Number((monto * 10000n + total / 2n) / total);
}

export function PanelReportes() {
  const { moduloActivo } = usePerfil();
  const { puede } = useSesion();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");
  const puedeBackup = puede("backup.manage");

  const [desde, setDesde] = useState(() => inicioMesArgentinaYmd());
  const [hasta, setHasta] = useState(() => hoyArgentinaYmd());
  const [reporte, setReporte] = useState<ReportePnl | null>(null);
  const [cargando, setCargando] = useState(true);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const rep = await generarReportePnl(desde, hasta);
      setReporte(rep);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar el reporte P&L."),
      });
    } finally {
      setCargando(false);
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

  const totalMediosCentavos = reporte
    ? reporte.medios_pago.reduce((acc, m) => acc + m.total_centavos, 0)
    : 0;

  const kpiItems: KpiItem[] = reporte
    ? [
        {
          clave: "ventas-netas",
          etiqueta: "Ventas netas (IVA incluido)",
          valor: formatearCentavosEs(reporte.ventas_netas_centavos),
          detalle: `${formatearEnteroEs(reporte.cantidad_ventas)} ${pluralEs(reporte.cantidad_ventas, "ticket", "tickets")} · Dev: ${formatearCentavosEs(reporte.devoluciones_centavos)} · gestión con IVA incluido`,
        },
        {
          clave: "cmv-neto",
          etiqueta: "CMV neto",
          valor: formatearCentavosEs(reporte.cmv_neto_centavos),
          detalle: `Utilidad bruta: ${formatearCentavosEs(reporte.utilidad_bruta_centavos)} (${formatearBpsEs(reporte.margen_bruto_bps, 1)})`,
        },
        {
          clave: "gastos-operativos",
          etiqueta: "Gastos operativos",
          valor: formatearCentavosEs(reporte.gastos_operativos_centavos),
          detalle: "Sin duplicar compras a proveedores",
        },
        {
          clave: "resultado-neto",
          etiqueta: "Resultado neto",
          valor: formatearCentavosEs(reporte.resultado_neto_centavos),
          detalle: `Margen neto: ${formatearBpsEs(reporte.margen_neto_bps, 1)}`,
          tono: reporte.resultado_neto_centavos < 0 ? "err" : "ok",
        },
      ]
    : [];

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Reportes y copias de seguridad"
        subtitulo="Resumen de ventas netas, costos, gastos, ranking de productos y respaldos."
      />

      {mensaje && (
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <SeccionCard
        titulo="Período y exportación"
        className="no-print"
        acciones={
          <div className="toolbar-inline">
            <button type="button" className="btn btn-primario btn-sm" onClick={() => void cargar()}>
              <BarChart3 size={14} aria-hidden="true" />
              <span>Actualizar reporte</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void manejarExportar("ventas")}
            >
              <FileSpreadsheet size={14} aria-hidden="true" />
              <span>CSV Ventas</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void manejarExportar("stock")}
            >
              <FileSpreadsheet size={14} aria-hidden="true" />
              <span>CSV Stock</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void manejarExportar("pnl")}
            >
              <FileSpreadsheet size={14} aria-hidden="true" />
              <span>CSV Resultados</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => imprimirConModo("reporte-a4")}
            >
              <Printer size={14} aria-hidden="true" />
              <span>Imprimir A4</span>
            </button>
          </div>
        }
      >
        <DateRangePicker
          desde={desde}
          hasta={hasta}
          onChange={(d, h) => {
            setDesde(d);
            setHasta(h);
          }}
        />
      </SeccionCard>

      {cargando && !reporte && (
        <SeccionCard titulo="Generando reporte">
          <Skeleton filas={6} />
        </SeccionCard>
      )}

      {reporte && (
        <>
          <KpiStrip items={kpiItems} etiqueta="Indicadores de estado de resultados" />

          <div className="grid-12">
            <SeccionCard titulo="Desglose por medio de pago" className="col-span-6">
              <TablaDatos
                ariaLabel="Medios de pago"
                filas={reporte.medios_pago}
                obtenerClave={(m) => m.medio_pago_codigo}
                vacio="Sin ventas en el período."
                columnas={[
                  {
                    clave: "medio",
                    titulo: "Medio",
                    render: (m) => etiquetaMedioPago(m.medio_pago_codigo),
                  },
                  {
                    clave: "pagos",
                    titulo: "Pagos",
                    tipo: "numero",
                    render: (m) => formatearEnteroEs(m.cantidad_pagos),
                  },
                  {
                    clave: "participacion",
                    titulo: "Participación",
                    tipo: "numero",
                    ocultarEnMovil: true,
                    render: (m) =>
                      formatearBpsEs(
                        calcularParticipacionBps(m.total_centavos, totalMediosCentavos),
                        1,
                      ),
                  },
                  {
                    clave: "total",
                    titulo: "Total",
                    tipo: "numero",
                    nowrap: true,
                    render: (m) => formatearCentavosEs(m.total_centavos),
                  },
                ]}
              />
            </SeccionCard>

            <SeccionCard titulo="Valorización de inventario" className="col-span-6">
              <div className="form-grid-2">
                <div className="metric-cell">
                  <div className="metric-lbl">A costo</div>
                  <div className="metric-val metric-val-compacta">
                    {formatearCentavosEs(reporte.inventario_costo_centavos)}
                  </div>
                </div>
                <div className="metric-cell">
                  <div className="metric-lbl">A precio de venta</div>
                  <div className="metric-val metric-val-compacta">
                    {formatearCentavosEs(reporte.inventario_venta_centavos)}
                  </div>
                </div>
                <div className="metric-cell">
                  <div className="metric-lbl">Alertas stock bajo</div>
                  <div
                    className={`metric-val metric-val-compacta ${reporte.alertas_stock.length > 0 ? "warn" : "ok"}`}
                  >
                    {formatearEnteroEs(reporte.alertas_stock.length)}
                  </div>
                </div>
                {(lotesActivos || reporte.alertas_vencimiento.length > 0) && (
                  <div className="metric-cell">
                    <div className="metric-lbl">Lotes por vencer (30 d.)</div>
                    <div
                      className={`metric-val metric-val-compacta ${reporte.alertas_vencimiento.length > 0 ? "warn" : "ok"}`}
                    >
                      {formatearEnteroEs(reporte.alertas_vencimiento.length)}
                    </div>
                  </div>
                )}
              </div>
            </SeccionCard>
          </div>

          <SeccionCard titulo="Ranking ABC de productos">
            <TablaDatos
              ariaLabel="Ranking ABC"
              filas={reporte.ranking_abc}
              obtenerClave={(r) => r.sku}
              vacio="Sin datos para ranking ABC."
              columnas={[
                {
                  clave: "clase",
                  titulo: "Clase",
                  tipo: "estado",
                  render: (r) => (
                    <span
                      className={`chip ${r.clase_abc === "A" ? "ok" : r.clase_abc === "B" ? "info" : ""}`}
                    >
                      {r.clase_abc}
                    </span>
                  ),
                },
                {
                  clave: "sku",
                  titulo: "SKU",
                  tipo: "codigo",
                  render: (r) => r.sku,
                },
                {
                  clave: "nombre",
                  titulo: "Producto",
                  render: (r) => <span dir="auto">{r.nombre}</span>,
                },
                {
                  clave: "cantidad",
                  titulo: "Cantidad",
                  tipo: "numero",
                  render: (r) => formatearMilesimasEs(r.cantidad_milli),
                },
                {
                  clave: "facturacion",
                  titulo: "Facturación",
                  tipo: "numero",
                  render: (r) => formatearCentavosEs(r.facturacion_centavos),
                },
                {
                  clave: "participacion",
                  titulo: "Participación",
                  tipo: "numero",
                  render: (r) => formatearBpsEs(r.participacion_bps, 1),
                },
              ]}
            />
          </SeccionCard>

          {reporte.alertas_stock.length > 0 && (
            <SeccionCard titulo={`Alertas de stock bajo (${reporte.alertas_stock.length})`}>
              <TablaDatos
                ariaLabel="Alertas de stock bajo"
                filas={reporte.alertas_stock}
                obtenerClave={(a) => a.producto_id}
                vacio="Sin alertas de stock bajo."
                columnas={[
                  { clave: "sku", titulo: "SKU", tipo: "codigo", render: (a) => a.sku },
                  {
                    clave: "nombre",
                    titulo: "Producto",
                    render: (a) => <span dir="auto">{a.nombre}</span>,
                  },
                  {
                    clave: "stock",
                    titulo: "Stock actual",
                    tipo: "numero",
                    render: (a) => formatearMilesimasEs(a.stock_milli),
                  },
                  {
                    clave: "minimo",
                    titulo: "Mínimo",
                    tipo: "numero",
                    render: (a) => formatearMilesimasEs(a.stock_min_milli),
                  },
                ]}
              />
            </SeccionCard>
          )}

          {(lotesActivos || reporte.alertas_vencimiento.length > 0) &&
            reporte.alertas_vencimiento.length > 0 && (
              <SeccionCard
                titulo={`Lotes próximos a vencer (${reporte.alertas_vencimiento.length})`}
              >
                <TablaDatos
                  ariaLabel="Lotes por vencer"
                  filas={reporte.alertas_vencimiento}
                  obtenerClave={(l, idx) => `${l.sku}-${l.lote}-${idx}`}
                  vacio="Sin lotes próximos a vencer."
                  columnas={[
                    { clave: "sku", titulo: "SKU", tipo: "codigo", render: (l) => l.sku },
                    {
                      clave: "nombre",
                      titulo: "Producto",
                      render: (l) => <span dir="auto">{l.nombre}</span>,
                    },
                    { clave: "lote", titulo: "Lote", tipo: "codigo", render: (l) => l.lote },
                    {
                      clave: "vence",
                      titulo: "Vence el",
                      tipo: "codigo",
                      render: (l) => l.vence_el,
                    },
                    {
                      clave: "cantidad",
                      titulo: "Cantidad",
                      tipo: "numero",
                      render: (l) => formatearMilesimasEs(l.cantidad_milli),
                    },
                  ]}
                />
              </SeccionCard>
            )}
        </>
      )}

      <SeccionRespaldos puedeBackup={puedeBackup} ocultarEnImpresion />
    </div>
  );
}
