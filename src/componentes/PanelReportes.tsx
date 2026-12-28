import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BarChart3, FileSpreadsheet, HardDriveDownload, Printer, RotateCcw } from "lucide-react";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearEnteroEs,
  formatearMilesimasEs,
  formatearTamanoBytesEs,
  hoyArgentinaYmd,
  inicioMesArgentinaYmd,
  parsearEnteroNoNegativo,
  pluralEs,
} from "../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import {
  crearRespaldoComprimido,
  descargarArchivoTexto,
  exportarCsvReporte,
  generarReportePnl,
  guardarConfigRespaldo,
  listarRespaldos,
  obtenerConfigRespaldo,
  restaurarRespaldo,
  type ArchivoRespaldo,
  type ConfigRespaldo,
  type ReportePnl,
} from "../lib/reportes_impresion";

function sumarDiasYmd(ymd: string, deltaDias: number): string {
  const [y = 2026, m = 1, d = 1] = ymd.split("-").map((s) => parsearEnteroNoNegativo(s) ?? 1);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDias));
  return dt.toISOString().slice(0, 10);
}

export function PanelReportes() {
  const { moduloActivo } = usePerfil();
  const { puede } = useSesion();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");
  const puedeBackup = puede("backup.manage");

  const [desde, setDesde] = useState(() => inicioMesArgentinaYmd());
  const [hasta, setHasta] = useState(() => hoyArgentinaYmd());
  const [reporte, setReporte] = useState<ReportePnl | null>(null);
  const [respaldos, setRespaldos] = useState<ArchivoRespaldo[]>([]);
  const [respaldoARestaurar, setRespaldoARestaurar] = useState<ArchivoRespaldo | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [cfgRespaldo, setCfgRespaldo] = useState<ConfigRespaldo>({
    automatico_habilitado: true,
    frecuencia_horas: 24,
    retencion_maxima: 15,
    comprimir_gzip: true,
    ultimo_respaldo_en: "",
    incluir_imagenes: false,
    respaldar_al_cerrar_turno: false,
  });
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargar = useCallback(async () => {
    try {
      const [rep, cfg, lst] = await Promise.all([
        generarReportePnl(desde, hasta),
        obtenerConfigRespaldo(),
        listarRespaldos(),
      ]);
      setReporte(rep);
      setCfgRespaldo(cfg);
      setRespaldos(lst);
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

  function aplicarPreset(preset: "hoy" | "ayer" | "7d" | "mes" | "todo") {
    const hoy = hoyArgentinaYmd();
    if (preset === "hoy") {
      setDesde(hoy);
      setHasta(hoy);
    } else if (preset === "ayer") {
      const ayer = sumarDiasYmd(hoy, -1);
      setDesde(ayer);
      setHasta(ayer);
    } else if (preset === "7d") {
      setDesde(sumarDiasYmd(hoy, -6));
      setHasta(hoy);
    } else if (preset === "mes") {
      setDesde(inicioMesArgentinaYmd());
      setHasta(hoy);
    } else {
      setDesde("2020-01-01");
      setHasta(hoy);
    }
  }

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

  async function manejarCrearRespaldo() {
    setMensaje(null);
    setProcesando(true);
    try {
      const arch = await crearRespaldoComprimido();
      setMensaje({
        tipo: "ok",
        texto: `Respaldo creado: ${arch.nombre} (${formatearTamanoBytesEs(arch.tamano_bytes)}).`,
      });
      await cargar();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo crear el respaldo."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarCfgRespaldo(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const saved = await guardarConfigRespaldo(cfgRespaldo);
      setCfgRespaldo(saved);
      setMensaje({ tipo: "ok", texto: "Configuración de respaldos guardada." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar la configuración de respaldos."),
      });
    }
  }

  async function confirmarRestaurar() {
    if (!respaldoARestaurar) return;
    setProcesando(true);
    try {
      const res = await restaurarRespaldo(respaldoARestaurar.nombre);
      setRespaldoARestaurar(null);
      setMensaje({
        tipo: "ok",
        texto: res.mensaje || "Respaldo restaurado. Reiniciá la aplicación.",
      });
      await cargar();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo restaurar el respaldo."),
      });
    } finally {
      setProcesando(false);
    }
  }

  const maxMedio = reporte
    ? reporte.medios_pago.reduce((m, it) => Math.max(m, it.total_centavos), 1)
    : 1;

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Reportes P&amp;L y Respaldos</h1>
        <p>Estado de resultados real (Ventas netas − CMV − Gastos), alertas operativas y backups.</p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <section className="card no-print form-stack">
        <div className="acciones-fila" role="group" aria-label="Períodos rápidos">
          <button type="button" className="btn btn-sm" onClick={() => aplicarPreset("hoy")}>
            Hoy
          </button>
          <button type="button" className="btn btn-sm" onClick={() => aplicarPreset("ayer")}>
            Ayer
          </button>
          <button type="button" className="btn btn-sm" onClick={() => aplicarPreset("7d")}>
            Últimos 7 días
          </button>
          <button type="button" className="btn btn-sm" onClick={() => aplicarPreset("mes")}>
            Este mes
          </button>
          <button type="button" className="btn btn-sm" onClick={() => aplicarPreset("todo")}>
            Todo
          </button>
        </div>

        <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
          <div className="acciones-fila">
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              Desde
              <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              Hasta
              <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primario" onClick={() => void cargar()}>
              <BarChart3 size={15} aria-hidden="true" /> Actualizar P&amp;L
            </button>
          </div>
          <div className="acciones-fila">
            <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("ventas")}>
              <FileSpreadsheet size={14} aria-hidden="true" /> CSV Ventas
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("stock")}>
              <FileSpreadsheet size={14} aria-hidden="true" /> CSV Stock
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void manejarExportar("pnl")}>
              <FileSpreadsheet size={14} aria-hidden="true" /> CSV P&amp;L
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

          <div className="modulos-grid">
            <section className="card form-stack">
              <h2>Desglose por medio de pago</h2>
              {reporte.medios_pago.length > 0 && (
                <svg
                  viewBox={`0 0 360 ${Math.max(40, reporte.medios_pago.length * 34)}`}
                  width="100%"
                  role="img"
                  aria-label="Gráfico de ventas por medio de pago"
                >
                  {reporte.medios_pago.map((m, i) => {
                    const ancho = Math.max(4, Math.trunc((m.total_centavos / maxMedio) * 180));
                    const y = i * 34 + 6;
                    return (
                      <g key={m.medio_pago_codigo}>
                        <title>
                          {m.medio_pago_codigo}: {formatearCentavosEs(m.total_centavos)}
                        </title>
                        <text x={0} y={y + 14} fontSize={11} fill="var(--ink)">
                          {m.medio_pago_codigo}
                        </text>
                        <rect x={95} y={y + 3} width={ancho} height={15} rx={3} fill="var(--accent)" />
                        <text
                          x={102 + ancho}
                          y={y + 14}
                          fontSize={10.5}
                          fontFamily="monospace"
                          fill="var(--ink)"
                        >
                          {formatearCentavosEs(m.total_centavos)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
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
                        <td>{m.medio_pago_codigo}</td>
                        <td className="mono">{formatearEnteroEs(m.cantidad_pagos)}</td>
                        <td className="mono">{formatearCentavosEs(m.total_centavos)}</td>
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
          </div>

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

      <section className="card no-print">
        <div className="card-head">
          <h2>Respaldos comprimidos (.sqlite.gz)</h2>
          <button
            type="button"
            className="btn btn-primario"
            disabled={!puedeBackup || procesando}
            onClick={() => void manejarCrearRespaldo()}
          >
            <HardDriveDownload size={15} aria-hidden="true" /> Crear respaldo ahora
          </button>
        </div>

        <form className="acciones-fila" onSubmit={(e) => void manejarGuardarCfgRespaldo(e)}>
          <label className="chip">
            <input
              type="checkbox"
              checked={cfgRespaldo.automatico_habilitado}
              disabled={!puedeBackup}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, automatico_habilitado: e.target.checked })
              }
            />{" "}
            Automático
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            Frecuencia (hs)
            <input
              type="number"
              min={1}
              max={720}
              value={cfgRespaldo.frecuencia_horas}
              disabled={!puedeBackup}
              onChange={(e) =>
                setCfgRespaldo({
                  ...cfgRespaldo,
                  frecuencia_horas: parsearEnteroNoNegativo(e.target.value, 720) ?? 24,
                })
              }
            />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            Retención máx.
            <input
              type="number"
              min={1}
              max={200}
              value={cfgRespaldo.retencion_maxima}
              disabled={!puedeBackup}
              onChange={(e) =>
                setCfgRespaldo({
                  ...cfgRespaldo,
                  retencion_maxima: parsearEnteroNoNegativo(e.target.value, 200) ?? 15,
                })
              }
            />
          </label>
          <label className="chip">
            <input
              type="checkbox"
              checked={Boolean(cfgRespaldo.incluir_imagenes)}
              disabled={!puedeBackup}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, incluir_imagenes: e.target.checked })
              }
            />{" "}
            Incluir imágenes
          </label>
          <label className="chip">
            <input
              type="checkbox"
              checked={cfgRespaldo.comprimir_gzip}
              disabled={!puedeBackup}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, comprimir_gzip: e.target.checked })
              }
            />{" "}
            Comprimir gzip
          </label>
          <button type="submit" className="btn btn-sm" disabled={!puedeBackup}>
            Guardar política
          </button>
        </form>

        <div
          className="table-wrap"
          style={{ marginTop: 12 }}
          tabIndex={0}
          role="region"
          aria-label="Respaldos locales"
        >
          <table className="data">
            <thead>
              <tr>
                <th>Archivo</th>
                <th>Tamaño</th>
                <th>Última copia</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {respaldos.map((b) => (
                <tr key={b.nombre}>
                  <td className="mono">{b.nombre}</td>
                  <td className="mono">{formatearTamanoBytesEs(b.tamano_bytes)}</td>
                  <td className="mono">{b.creado_en}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!puedeBackup}
                      onClick={() => setRespaldoARestaurar(b)}
                    >
                      <RotateCcw size={14} aria-hidden="true" /> Restaurar
                    </button>
                  </td>
                </tr>
              ))}
              {respaldos.length === 0 && (
                <tr>
                  <td colSpan={4} className="texto-suave">
                    Aún no hay respaldos guardados en la carpeta local.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <DialogoConfirmacion
        abierto={respaldoARestaurar !== null}
        titulo="Restaurar respaldo"
        descripcion={
          respaldoARestaurar
            ? `Se verificará integridad de "${respaldoARestaurar.nombre}", se guardará una copia previa automática y se cerrarán las sesiones.`
            : ""
        }
        etiquetaConfirmar="Restaurar"
        procesando={procesando}
        onConfirmar={() => void confirmarRestaurar()}
        onCancelar={() => setRespaldoARestaurar(null)}
      />
    </div>
  );
}
