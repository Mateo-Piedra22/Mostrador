import { useCallback, useEffect, useState } from "react";
import { RotateCcw, XCircle } from "lucide-react";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { useSesion } from "../lib/ContextoSesion";
import { formatearCentavosEs, formatearMilesimasEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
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

/** Historial de ventas con anulación confirmada y devoluciones parciales prorrateadas. */
export function PanelVentas() {
  const { puede } = useSesion();
  const puedeAnular = puede("sales.void");
  const puedeDevolver = puede("sales.return");
  const puedeVerCosto = puede("catalog.see_cost");

  const [ventas, setVentas] = useState<VentaResumen[]>([]);
  const [devoluciones, setDevoluciones] = useState<DevolucionResumen[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [detalle, setDetalle] = useState<VentaDetalle | null>(null);
  const [seleccion, setSeleccion] = useState<Record<number, boolean>>({});
  const [medioDev, setMedioDev] = useState("efectivo");
  const [reponeStock, setReponeStock] = useState(true);
  const [motivoDev, setMotivoDev] = useState("");
  const [ventaAAnular, setVentaAAnular] = useState<VentaDetalle | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [vs, ds, mps] = await Promise.all([
        listarVentas(),
        listarDevoluciones(),
        listarMediosPago(true),
      ]);
      setVentas(vs);
      setDevoluciones(ds);
      setMedios(mps);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el historial de ventas."),
      });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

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
        <p>Historial unificado, anulación protegida y devoluciones parciales prorrateadas.</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <section className="card" aria-label="Listado de ventas">
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Listado de ventas">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Medios</th>
                <th>Total</th>
                <th>Devuelto</th>
                <th>Estado</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {ventas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="texto-suave">
                    Todavía no hay ventas registradas.
                  </td>
                </tr>
              ) : (
                ventas.map((v) => (
                  <tr key={v.id}>
                    <td className="mono">#{v.id}</td>
                    <td className="mono">{v.fecha}</td>
                    <td dir="auto">{v.cliente_nombre}</td>
                    <td>{v.medios_resumen}</td>
                    <td className="mono">{formatearCentavosEs(v.total_centavos)}</td>
                    <td className="mono">{formatearCentavosEs(v.devuelto_centavos)}</td>
                    <td>
                      <span className={`chip ${v.anulada ? "err" : "ok"}`}>
                        {v.anulada ? "Anulada" : "Válida"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void abrirDetalle(v.id)}
                      >
                        Ver
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {detalle && (
        <section className="card form-stack" aria-label={`Detalle de venta #${detalle.id}`}>
          <div className="card-head">
            <h2>
              Ticket #{detalle.id} · {detalle.cliente_nombre}
            </h2>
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
          </div>

          <div className="table-wrap" tabIndex={0} role="region" aria-label="Ítems de la venta">
            <table className="data">
              <thead>
                <tr>
                  <th>Dev.</th>
                  <th>Producto</th>
                  <th>Vendido</th>
                  <th>Devuelto</th>
                  <th>Precio unit.</th>
                  {puedeVerCosto && <th>Costo unit.</th>}
                </tr>
              </thead>
              <tbody>
                {detalle.items.map((it) => {
                  const disp = it.cantidad_milli - it.devuelto_milli;
                  return (
                    <tr key={it.id}>
                      <td>
                        <input
                          type="checkbox"
                          disabled={disp <= 0 || detalle.anulada || !puedeDevolver}
                          checked={Boolean(seleccion[it.id])}
                          onChange={(e) =>
                            setSeleccion((prev) => ({ ...prev, [it.id]: e.target.checked }))
                          }
                          aria-label={`Seleccionar ${it.nombre} para devolución`}
                        />
                      </td>
                      <td dir="auto">{it.nombre}</td>
                      <td className="mono">{formatearMilesimasEs(it.cantidad_milli)}</td>
                      <td className="mono">{formatearMilesimasEs(it.devuelto_milli)}</td>
                      <td className="mono">{formatearCentavosEs(it.precio_unit_centavos)}</td>
                      {puedeVerCosto && (
                        <td className="mono">
                          {it.costo_unit_centavos === null
                            ? "—"
                            : formatearCentavosEs(it.costo_unit_centavos)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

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
        </section>
      )}

      <section className="card" aria-label="Historial de devoluciones">
        <div className="card-head">
          <h2>Devoluciones recientes ({devoluciones.length})</h2>
        </div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Historial de devoluciones">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Venta</th>
                <th>Fecha</th>
                <th>Medio</th>
                <th>Cant.</th>
                <th>Reembolso</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              {devoluciones.length === 0 ? (
                <tr>
                  <td colSpan={7} className="texto-suave">
                    Sin devoluciones registradas.
                  </td>
                </tr>
              ) : (
                devoluciones.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">#{d.id}</td>
                    <td className="mono">#{d.venta_id}</td>
                    <td className="mono">{d.fecha}</td>
                    <td>{d.medio_pago_nombre}</td>
                    <td className="mono">{formatearMilesimasEs(d.total_milli)}</td>
                    <td className="mono">{formatearCentavosEs(d.reembolso_centavos)}</td>
                    <td>{d.motivo}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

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
