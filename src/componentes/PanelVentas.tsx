import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Printer, RotateCcw, Ticket, X, XCircle } from "lucide-react";
import {
  type AnchoComprobante,
  type DatosComprobante,
} from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { BadgeEstado } from "./ui/BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./ui/CodigoQr";
import { DateRangePicker } from "./ui/DateRangePicker";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Select } from "./ui/Select";
import { TablaDatos } from "./ui/TablaDatos";
import { listarColaArca, reintentarItemArca, type ItemColaArca } from "../lib/arca";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import { formatearBpsEs, formatearCentavosEs, formatearMilesimasEs } from "../lib/dinero";
import {
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../lib/escanerHid";
import { useConfigEscanerHid } from "../lib/escaner_movil";
import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import { imprimirVentaTicket, obtenerComprobanteVenta } from "../lib/reportes_impresion";
import {
  anularVenta,
  listarDevoluciones,
  listarMediosPago,
  listarVentas,
  obtenerVentaDetalle,
  registrarDevolucion,
  type DevolucionResumen,
  type MedioPago,
  type VentaDetalle,
  type VentaResumen,
} from "../lib/transacciones";

/** Historial de ventas con filtros, impresión 58/80/A4, ticket de cambio, anulación y devoluciones. */
export function PanelVentas() {
  const { perfil, moduloActivo } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeAnular = puede("sales.void");
  const puedeDevolver = puede("sales.return");
  const puedeVerCosto = puede("catalog.see_cost");
  const cfgHid = useConfigEscanerHid();

  const [ventas, setVentas] = useState<VentaResumen[]>([]);
  const [devoluciones, setDevoluciones] = useState<DevolucionResumen[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [detalle, setDetalle] = useState<VentaDetalle | null>(null);
  const [filtroQ, setFiltroQ] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<"todas" | "validas" | "anuladas">("todas");
  const [filtroDesde, setFiltroDesde] = useState("");
  const [filtroHasta, setFiltroHasta] = useState("");
  const [filtroMedio, setFiltroMedio] = useState("");
  const [seleccion, setSeleccion] = useState<Record<number, boolean>>({});
  const [medioDev, setMedioDev] = useState("efectivo");
  const [reponeStock, setReponeStock] = useState(true);
  const [motivoDev, setMotivoDev] = useState("");
  const [ventaAAnular, setVentaAAnular] = useState<VentaDetalle | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [comprobante, setComprobante] = useState<DatosComprobante | null>(null);
  const [colaArca, setColaArca] = useState<ItemColaArca[]>([]);
  const [qrVenta, setQrVenta] = useState<{ payload: string; geo: GeometriaQr } | null>(null);
  const qrDlgRef = useRef<HTMLDialogElement>(null);
  const [anchoComp, setAnchoComp] = useState<AnchoComprobante>(perfil.ancho_ticket);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  useEffect(() => {
    const dlg = qrDlgRef.current;
    if (!dlg) return;
    if (qrVenta && !dlg.open) {
      dlg.showModal();
    } else if (!qrVenta && dlg.open) {
      dlg.close();
    }
  }, [qrVenta]);

  const cargar = useCallback(async () => {
    try {
      const [vs, ds, mps, cola] = await Promise.all([
        listarVentas(),
        listarDevoluciones(),
        listarMediosPago(true),
        arcaActiva ? listarColaArca(100).catch(() => []) : Promise.resolve([]),
      ]);
      setVentas(vs);
      setDevoluciones(ds);
      setMedios(mps);
      setColaArca(cola);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el historial de ventas."),
      });
    }
  }, [arcaActiva]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const ventasFiltradas = useMemo(() => {
    const q = filtroQ.trim().toLowerCase();
    return ventas.filter((v) => {
      if (filtroEstado === "validas" && v.anulada) return false;
      if (filtroEstado === "anuladas" && !v.anulada) return false;
      const fechaYmd = v.fecha.slice(0, 10);
      if (filtroDesde && fechaYmd < filtroDesde) return false;
      if (filtroHasta && fechaYmd > filtroHasta) return false;
      if (filtroMedio && !v.medios_resumen.toLowerCase().includes(filtroMedio.toLowerCase())) {
        return false;
      }
      if (!q) return true;
      return (
        String(v.id).includes(q) ||
        v.cliente_nombre.toLowerCase().includes(q) ||
        v.medios_resumen.toLowerCase().includes(q) ||
        v.vendedor_nombre.toLowerCase().includes(q)
      );
    });
  }, [ventas, filtroQ, filtroEstado, filtroDesde, filtroHasta, filtroMedio]);

  const filtrosActivosVentas = useMemo<FiltroActivoResumen[]>(() => {
    const arr: FiltroActivoResumen[] = [];
    if (filtroEstado !== "todas") {
      arr.push({
        clave: "est",
        etiqueta: filtroEstado === "validas" ? "Válidas" : "Anuladas",
        onQuitar: () => setFiltroEstado("todas"),
      });
    }
    if (filtroMedio) {
      arr.push({
        clave: "medio",
        etiqueta: filtroMedio,
        onQuitar: () => setFiltroMedio(""),
      });
    }
    if (filtroDesde || filtroHasta) {
      arr.push({
        clave: "rango",
        etiqueta: `${filtroDesde || "…"} → ${filtroHasta || "…"}`,
        onQuitar: () => {
          setFiltroDesde("");
          setFiltroHasta("");
        },
      });
    }
    return arr;
  }, [filtroDesde, filtroEstado, filtroHasta, filtroMedio]);

  async function abrirDetalle(id: number) {
    try {
      const det = await obtenerVentaDetalle(id);
      setDetalle(det);
      setSeleccion({});
      setMotivoDev("");
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el detalle de la venta."),
      });
    }
  }

  useEscanerHidGlobal(
    (codigo) => {
      const parsed = parsearCodigoEscaner(codigo);
      if (parsed.tipo === "venta") {
        reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
        void abrirDetalle(parsed.id);
      } else {
        setFiltroQ(parsed.raw);
      }
    },
    {
      activo: true,
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
    },
  );

  async function abrirComprobante(v: VentaDetalle, modo: "venta" | "cambio") {
    setAnchoComp(perfil.ancho_ticket);
    if (enEntornoTauri()) {
      try {
        const dto = await obtenerComprobanteVenta(v.id);
        setComprobante(comprobanteDtoADatos(dto, modo));
        return;
      } catch {
        // Fallback local desde VentaDetalle para no bloquear la reimpresión.
      }
    }
    setComprobante(ventaAComprobante(v, perfil, modo));
  }

  async function confirmarAnulacion(motivo: string) {
    if (!ventaAAnular) return;
    setAnulando(true);
    try {
      const res = await anularVenta(ventaAAnular.id, motivo || "Anulada desde panel de ventas");
      setDetalle(res);
      setVentaAAnular(null);
      await cargar();
      setAviso({ tipo: "ok", texto: `Venta #${res.id} anulada y stock restaurado.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo anular la venta."),
      });
    } finally {
      setAnulando(false);
    }
  }

  async function manejarDevolucion() {
    if (!detalle) return;
    const items = detalle.items
      .filter((it) => seleccion[it.id] && it.cantidad_milli > it.devuelto_milli)
      .map((it) => ({
        venta_item_id: it.id,
        cantidad_milli: it.cantidad_milli - it.devuelto_milli,
      }));
    if (items.length === 0) {
      setAviso({ tipo: "err", texto: "Seleccioná al menos un producto para devolver." });
      return;
    }
    try {
      const dev = await registrarDevolucion({
        venta_id: detalle.id,
        items,
        medio_pago_codigo: medioDev,
        repone_stock: reponeStock,
        motivo: motivoDev,
      });
      await abrirDetalle(detalle.id);
      await cargar();
      setAviso({
        tipo: "ok",
        texto: `Devolución #${dev.id} registrada por ${formatearCentavosEs(dev.reembolso_centavos)}.`,
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar la devolución."),
      });
    }
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Ventas y Devoluciones</h1>
        <p>Historial unificado, comprobantes 58/80/A4, ticket de cambio, anulación y devoluciones.</p>
      </div>

      {!detalle && aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <section className="card form-stack" aria-labelledby="titulo-filtros-ventas">
        <h2 id="titulo-filtros-ventas" className="sr-only">
          Filtros de ventas
        </h2>
        <FiltrosColapsables
          ariaLabel="Filtros de ventas"
          claveStorage="mostrador_ventas_filtros"
          filtrosActivos={filtrosActivosVentas}
          onLimpiarTodo={() => {
            setFiltroEstado("todas");
            setFiltroMedio("");
            setFiltroDesde("");
            setFiltroHasta("");
          }}
          buscador={
            <input
              id="vta-buscar"
              type="search"
              aria-label="Buscar ventas"
              placeholder="Buscar por # ticket, cliente, medio o vendedor…"
              value={filtroQ}
              onChange={(e) => setFiltroQ(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
          }
        >
          <div className="campo">
            <span>Estado</span>
            <SegmentedControl
              ariaLabel="Estado de ventas"
              valor={filtroEstado}
              onChange={(v) => setFiltroEstado(v)}
              opciones={[
                { valor: "todas", etiqueta: "Todas" },
                { valor: "validas", etiqueta: "Válidas" },
                { valor: "anuladas", etiqueta: "Anuladas" },
              ]}
            />
          </div>
          <Select
            id="vta-medio"
            etiqueta="Medio de pago"
            value={filtroMedio}
            onChange={(e) => setFiltroMedio(e.target.value)}
            opciones={[
              { valor: "", etiqueta: "Todos" },
              ...medios.map((m) => ({ valor: m.nombre, etiqueta: m.nombre })),
            ]}
          />
          <div style={{ gridColumn: "span 2", minWidth: 0 }}>
            <DateRangePicker
              desde={filtroDesde}
              hasta={filtroHasta}
              onChange={(d, h) => {
                setFiltroDesde(d);
                setFiltroHasta(h);
              }}
            />
          </div>
        </FiltrosColapsables>

        <TablaDatos
          ariaLabel="Listado de ventas"
          filas={ventasFiltradas}
          obtenerClave={(v) => v.id}
          vacio="Todavía no hay ventas registradas para este filtro."
          columnas={[
            { clave: "id", titulo: "#", render: (v) => <span className="mono">#{v.id}</span> },
            { clave: "fecha", titulo: "Fecha", render: (v) => <span className="mono">{v.fecha}</span> },
            { clave: "cliente", titulo: "Cliente", render: (v) => <span dir="auto">{v.cliente_nombre}</span> },
            { clave: "medios", titulo: "Medios", render: (v) => v.medios_resumen },
            {
              clave: "total",
              titulo: "Total",
              alineacion: "right",
              render: (v) => <span className="mono">{formatearCentavosEs(v.total_centavos)}</span>,
            },
            {
              clave: "devuelto",
              titulo: "Devuelto",
              alineacion: "right",
              render: (v) => <span className="mono">{formatearCentavosEs(v.devuelto_centavos)}</span>,
            },
            {
              clave: "estado",
              titulo: "Estado",
              render: (v) => (
                <BadgeEstado tono={v.anulada ? "err" : "ok"}>
                  {v.anulada ? "Anulada" : "Válida"}
                </BadgeEstado>
              ),
            },
            {
              clave: "accion",
              titulo: "Acción",
              render: (v) => (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void abrirDetalle(v.id)}
                >
                  Ver
                </button>
              ),
            },
          ]}
        />
      </section>

      <Drawer
        abierto={detalle !== null}
        lado="derecha"
        ancho="amplio"
        titulo={detalle ? `Ticket #${detalle.id} · ${detalle.cliente_nombre}` : "Detalle de venta"}
        onCerrar={() => setDetalle(null)}
      >
        {detalle && (
          <div
            className="form-stack"
            role="region"
            aria-label={`Detalle de venta #${detalle.id}`}
          >
            {aviso && (
              <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
                <span>{aviso.texto}</span>
              </div>
            )}
            <div className="acciones-fila">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void abrirComprobante(detalle, "venta")}
              >
                <Printer size={14} aria-hidden="true" />
                <span>Reimprimir</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void abrirComprobante(detalle, "cambio")}
              >
                <Ticket size={14} aria-hidden="true" />
                <span>Ticket de cambio</span>
              </button>
              {!detalle.anulada && puedeAnular && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setVentaAAnular(detalle)}
                >
                  <XCircle size={14} aria-hidden="true" />
                  <span>Anular venta</span>
                </button>
              )}
              {arcaActiva &&
                (() => {
                  const itemFiscal = colaArca.find((it) => it.venta_id === detalle.id);
                  if (!itemFiscal) return null;
                  return (
                    <>
                      <BadgeEstado
                        tono={
                          itemFiscal.estado === "emitido"
                            ? "ok"
                            : itemFiscal.estado === "error"
                              ? "err"
                              : "warn"
                        }
                      >
                        Fiscal: {itemFiscal.estado}
                      </BadgeEstado>
                      {itemFiscal.estado !== "emitido" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void reintentarItemArca(itemFiscal.id)
                              .then(() => {
                                setAviso({ tipo: "ok", texto: "Comprobante fiscal reenviado." });
                                return cargar();
                              })
                              .catch((err) =>
                                setAviso({
                                  tipo: "err",
                                  texto: extraerMensajeError(err, "No se pudo reintentar la emisión."),
                                }),
                              )
                          }
                        >
                          Reintentar
                        </button>
                      )}
                      {itemFiscal.qr_geometria && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            setQrVenta({
                              payload: itemFiscal.qr_payload,
                              geo: itemFiscal.qr_geometria as GeometriaQr,
                            })
                          }
                        >
                          Ver QR
                        </button>
                      )}
                    </>
                  );
                })()}
            </div>

            <div className="metric-grid" aria-label="Resumen económico del comprobante">
              <div className="metric-cell">
                <div className="metric-lbl">Subtotal / Descuento</div>
                <div className="metric-val" style={{ fontSize: "1.05rem" }}>
                  {formatearCentavosEs(detalle.subtotal_centavos)}
                </div>
                <div className="metric-sub">
                  {detalle.descuento_centavos !== 0
                    ? `Desc. (${formatearBpsEs(detalle.descuento_bps)}): -${formatearCentavosEs(Math.abs(detalle.descuento_centavos))}`
                    : "Sin descuento"}
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-lbl">Ajuste medio / IVA incl.</div>
                <div className="metric-val" style={{ fontSize: "1.05rem" }}>
                  {detalle.ajuste_pago_centavos !== 0
                    ? formatearCentavosEs(detalle.ajuste_pago_centavos)
                    : "Sin ajuste"}
                </div>
                <div className="metric-sub">
                  {detalle.ajuste_pago_etiqueta || "Sin ajuste"} · IVA:{" "}
                  {formatearCentavosEs(detalle.iva_centavos)}
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-lbl">Total / Abonado / Vuelto</div>
                <div className="metric-val" style={{ fontSize: "1.05rem" }}>
                  {formatearCentavosEs(detalle.total_centavos)}
                </div>
                <div className="metric-sub">
                  Abonado: {formatearCentavosEs(detalle.abonado_centavos)} · Vuelto:{" "}
                  {formatearCentavosEs(detalle.vuelto_centavos)}
                </div>
              </div>
            </div>

            {detalle.pagos.length > 0 && (
              <div className="acciones-fila">
                {detalle.pagos.map((p) => (
                  <span key={p.id} className="chip info">
                    {p.medio_pago_nombre}
                    {p.cuotas > 1 ? ` (${p.cuotas}c)` : ""}: {formatearCentavosEs(p.monto_centavos)}
                  </span>
                ))}
              </div>
            )}

            <TablaDatos
              ariaLabel="Ítems de la venta"
              filas={detalle.items}
              obtenerClave={(it) => it.id}
              columnas={[
                {
                  clave: "dev",
                  titulo: "Dev.",
                  render: (it) => {
                    const disp = it.cantidad_milli - it.devuelto_milli;
                    return (
                      <input
                        type="checkbox"
                        disabled={disp <= 0 || detalle.anulada || !puedeDevolver}
                        checked={Boolean(seleccion[it.id])}
                        onChange={(e) =>
                          setSeleccion((prev) => ({ ...prev, [it.id]: e.target.checked }))
                        }
                        aria-label={`Seleccionar ${it.nombre} para devolución`}
                      />
                    );
                  },
                },
                {
                  clave: "nombre",
                  titulo: "Producto",
                  render: (it) => <span dir="auto">{it.nombre}</span>,
                },
                {
                  clave: "vendido",
                  titulo: "Vendido",
                  alineacion: "right",
                  render: (it) => (
                    <span className="mono nowrap">{formatearMilesimasEs(it.cantidad_milli)}</span>
                  ),
                },
                {
                  clave: "devuelto",
                  titulo: "Devuelto",
                  alineacion: "right",
                  render: (it) => (
                    <span className="mono nowrap">{formatearMilesimasEs(it.devuelto_milli)}</span>
                  ),
                },
                {
                  clave: "precio",
                  titulo: "Precio unit.",
                  alineacion: "right",
                  render: (it) => (
                    <span className="mono nowrap">{formatearCentavosEs(it.precio_unit_centavos)}</span>
                  ),
                },
                ...(puedeVerCosto
                  ? [
                      {
                        clave: "costo",
                        titulo: "Costo unit.",
                        alineacion: "right" as const,
                        render: (it: (typeof detalle.items)[number]) => (
                          <span className="mono nowrap">
                            {it.costo_unit_centavos === null
                              ? "—"
                              : formatearCentavosEs(it.costo_unit_centavos)}
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />

            {!detalle.anulada && puedeDevolver && (
              <div className="acciones-fila">
                <select
                  aria-label="Medio de reembolso"
                  value={medioDev}
                  onChange={(e) => setMedioDev(e.target.value)}
                >
                  {medios.map((m) => (
                    <option key={m.codigo} value={m.codigo}>
                      {m.nombre}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Motivo de devolución"
                  aria-label="Motivo de devolución"
                  value={motivoDev}
                  onChange={(e) => setMotivoDev(e.target.value)}
                />
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={reponeStock}
                    onChange={(e) => setReponeStock(e.target.checked)}
                  />
                  <span>Reponer stock</span>
                </label>
                <button
                  type="button"
                  className="btn btn-primario btn-sm"
                  onClick={() => void manejarDevolucion()}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Registrar devolución</span>
                </button>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <section className="card" aria-labelledby="titulo-devoluciones">
        <div className="card-head">
          <h2 id="titulo-devoluciones">Devoluciones recientes ({devoluciones.length})</h2>
        </div>
        <TablaDatos
          ariaLabel="Tabla de devoluciones"
          filas={devoluciones}
          obtenerClave={(d) => d.id}
          vacio="Sin devoluciones registradas."
          columnas={[
            { clave: "id", titulo: "#", render: (d) => <span className="mono nowrap">#{d.id}</span> },
            {
              clave: "venta",
              titulo: "Venta",
              render: (d) => <span className="mono nowrap">#{d.venta_id}</span>,
            },
            { clave: "fecha", titulo: "Fecha", render: (d) => <span className="mono nowrap">{d.fecha}</span> },
            { clave: "medio", titulo: "Medio", render: (d) => d.medio_pago_nombre },
            {
              clave: "cant",
              titulo: "Cant.",
              alineacion: "right",
              render: (d) => <span className="mono nowrap">{formatearMilesimasEs(d.total_milli)}</span>,
            },
            {
              clave: "reembolso",
              titulo: "Reembolso",
              alineacion: "right",
              render: (d) => (
                <span className="mono nowrap">{formatearCentavosEs(d.reembolso_centavos)}</span>
              ),
            },
            { clave: "motivo", titulo: "Motivo", render: (d) => d.motivo },
          ]}
        />
      </section>

      <ModalComprobante
        abierto={comprobante !== null}
        datos={comprobante}
        anchoInicial={anchoComp}
        titulo={comprobante ? `Comprobante #${comprobante.id}` : "Comprobante"}
        onCerrar={() => setComprobante(null)}
        onImprimirDirecto={
          enEntornoTauri() && comprobante
            ? (ancho, esCambio) => imprimirVentaTicket(comprobante.id, ancho, esCambio)
            : undefined
        }
      />

      <dialog
        ref={qrDlgRef}
        className="modal"
        aria-labelledby="titulo-qr-fiscal-venta"
        onCancel={(e) => {
          e.preventDefault();
          setQrVenta(null);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setQrVenta(null);
        }}
      >
        {qrVenta && (
          <>
            <div className="modal-head">
              <h2 id="titulo-qr-fiscal-venta">Código QR fiscal</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Cerrar"
                title="Cerrar código QR fiscal"
                onClick={() => setQrVenta(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="modal-body" style={{ display: "flex", justifyContent: "center" }}>
              <CodigoQr
                geometria={qrVenta.geo}
                payload={qrVenta.payload}
                tamanoPx={220}
                ariaLabel="Código QR fiscal de la venta"
                mostrarAcciones
              />
            </div>
          </>
        )}
      </dialog>

      <DialogoConfirmacion
        abierto={ventaAAnular !== null}
        titulo={ventaAAnular ? `Anular venta #${ventaAAnular.id}` : "Anular venta"}
        descripcion={
          ventaAAnular
            ? `Se anulará el ticket por ${formatearCentavosEs(ventaAAnular.total_centavos)} y se restaurará el stock correspondiente.`
            : ""
        }
        etiquetaConfirmar="Anular venta"
        mostrarMotivo
        motivoObligatorio
        motivoPlaceholder="Ej.: error al registrar el medio de pago"
        procesando={anulando}
        onConfirmar={(motivo) => void confirmarAnulacion(motivo)}
        onCancelar={() => setVentaAAnular(null)}
      />
    </div>
  );
}
