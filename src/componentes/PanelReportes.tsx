import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BarChart3, HardDriveDownload, Printer } from "lucide-react";
import { formatearCentavosEs } from "../lib/dinero";
import {
  crearRespaldoComprimido,
  generarReportePnl,
  guardarConfigRespaldo,
  listarRespaldos,
  obtenerConfigRespaldo,
  type ArchivoRespaldo,
  type ConfigRespaldo,
  type ReportePnl,
} from "../lib/reportes_impresion";

export function PanelReportes() {
  const hoy = new Date().toISOString().slice(0, 10);
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const [desde, setDesde] = useState(inicioMes);
  const [hasta, setHasta] = useState(hoy);
  const [reporte, setReporte] = useState<ReportePnl | null>(null);
  const [respaldos, setRespaldos] = useState<ArchivoRespaldo[]>([]);
  const [cfgRespaldo, setCfgRespaldo] = useState<ConfigRespaldo>({
    automatico_habilitado: true,
    frecuencia_horas: 24,
    retencion_maxima: 15,
    comprimir_gzip: true,
    ultimo_respaldo_en: "",
  });
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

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
    } catch {
      setMensaje({ tipo: "err", texto: "No se pudo generar el reporte P&L." });
    }
  }, [desde, hasta]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarCrearRespaldo() {
    setMensaje(null);
    try {
      const arch = await crearRespaldoComprimido();
      setMensaje({ tipo: "ok", texto: `Respaldo creado: ${arch.nombre} (${arch.tamano_bytes} bytes).` });
      await cargar();
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "No se pudo crear el respaldo.",
      });
    }
  }

  async function manejarGuardarCfgRespaldo(ev: FormEvent) {
    ev.preventDefault();
    try {
      const saved = await guardarConfigRespaldo(cfgRespaldo);
      setCfgRespaldo(saved);
      setMensaje({ tipo: "ok", texto: "Configuración de respaldos guardada." });
    } catch {
      setMensaje({ tipo: "err", texto: "Error al guardar la configuración de respaldos." });
    }
  }

  return (
    <>
      <div className="encabezado-pagina">
        <h1>Reportes P&amp;L y Respaldos</h1>
        <p>Estado de resultados real (Ventas netas − CMV − Gastos), ranking ABC y backups comprimidos.</p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <section className="card no-print">
        <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
          <div className="acciones-fila">
            <label>
              Desde
              <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </label>
            <label>
              Hasta
              <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primario" onClick={() => void cargar()}>
              <BarChart3 size={15} aria-hidden="true" /> Actualizar P&amp;L
            </button>
          </div>
          <button type="button" className="btn" onClick={() => window.print()}>
            <Printer size={15} aria-hidden="true" /> Imprimir A4
          </button>
        </div>
      </section>

      {reporte && (
        <>
          <section className="metric-grid" aria-label="Indicadores de estado de resultados">
            <div className="metric-cell">
              <div className="metric-lbl">Ventas netas</div>
              <div className="metric-val">{formatearCentavosEs(reporte.ventas_netas_centavos)}</div>
              <div className="metric-sub">
                {reporte.cantidad_ventas} tickets · Dev: {formatearCentavosEs(reporte.devoluciones_centavos)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">CMV neto</div>
              <div className="metric-val">{formatearCentavosEs(reporte.cmv_neto_centavos)}</div>
              <div className="metric-sub">
                Utilidad bruta: {formatearCentavosEs(reporte.utilidad_bruta_centavos)} (
                {(reporte.margen_bruto_bps / 100).toFixed(1)}%)
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Gastos operativos</div>
              <div className="metric-val">{formatearCentavosEs(reporte.gastos_operativos_centavos)}</div>
              <div className="metric-sub">Sin duplicar compras a proveedores</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Resultado neto</div>
              <div className="metric-val">{formatearCentavosEs(reporte.resultado_neto_centavos)}</div>
              <div className="metric-sub">
                Margen neto: {(reporte.margen_neto_bps / 100).toFixed(1)}%
              </div>
            </div>
          </section>

          <div className="modulos-grid">
            <section className="card">
              <h2>Desglose por medio de pago</h2>
              <div className="tabla-wrap">
                <table>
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
                        <td>{m.cantidad_pagos}</td>
                        <td>{formatearCentavosEs(m.total_centavos)}</td>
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

            <section className="card">
              <h2>Valorización de inventario</h2>
              <p>
                A costo: <strong>{formatearCentavosEs(reporte.inventario_costo_centavos)}</strong>
              </p>
              <p>
                A precio de venta:{" "}
                <strong>{formatearCentavosEs(reporte.inventario_venta_centavos)}</strong>
              </p>
              <p className="texto-suave">
                Alertas stock bajo: {reporte.alertas_stock.length} · Lotes por vencer (30 d.):{" "}
                {reporte.alertas_vencimiento.length}
              </p>
            </section>
          </div>

          <section className="card">
            <h2>Ranking ABC de productos</h2>
            <div className="tabla-wrap">
              <table>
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
                        <span className={`chip ${r.clase_abc === "A" ? "ok" : r.clase_abc === "B" ? "info" : ""}`}>
                          {r.clase_abc}
                        </span>
                      </td>
                      <td className="mono">{r.sku}</td>
                      <td>{r.nombre}</td>
                      <td>{(r.cantidad_milli / 1000).toFixed(3)}</td>
                      <td>{formatearCentavosEs(r.facturacion_centavos)}</td>
                      <td>{(r.participacion_bps / 100).toFixed(1)}%</td>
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
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, automatico_habilitado: e.target.checked })
              }
            />{" "}
            Automático
          </label>
          <label>
            Frecuencia (hs)
            <input
              type="number"
              min={1}
              max={720}
              value={cfgRespaldo.frecuencia_horas}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, frecuencia_horas: Number(e.target.value) })
              }
            />
          </label>
          <label>
            Retención máx.
            <input
              type="number"
              min={1}
              max={200}
              value={cfgRespaldo.retencion_maxima}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, retencion_maxima: Number(e.target.value) })
              }
            />
          </label>
          <label className="chip">
            <input
              type="checkbox"
              checked={cfgRespaldo.comprimir_gzip}
              onChange={(e) =>
                setCfgRespaldo({ ...cfgRespaldo, comprimir_gzip: e.target.checked })
              }
            />{" "}
            Comprimir gzip
          </label>
          <button type="submit" className="btn btn-sm">
            Guardar política
          </button>
        </form>

        <div className="tabla-wrap" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Archivo</th>
                <th>Tamaño</th>
                <th>Última copia</th>
              </tr>
            </thead>
            <tbody>
              {respaldos.map((b) => (
                <tr key={b.nombre}>
                  <td className="mono">{b.nombre}</td>
                  <td>{(b.tamano_bytes / 1024).toFixed(1)} KB</td>
                  <td>{b.creado_en}</td>
                </tr>
              ))}
              {respaldos.length === 0 && (
                <tr>
                  <td colSpan={3} className="texto-suave">
                    Aún no hay respaldos guardados en la carpeta local.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
