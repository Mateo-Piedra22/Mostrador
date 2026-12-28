import { useCallback, useEffect, useState } from "react";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { formatearCentavosEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import {
  eliminarPresupuesto,
  guardarCarritoActivo,
  listarPresupuestos,
  prepararConversionPresupuesto,
  reabrirPresupuesto,
  type PresupuestoResumen,
} from "../lib/transacciones";

interface Props {
  onCargadoEnPos: () => void;
}

/** Listado de presupuestos con vencimiento real, reapertura, confirmación y carga al POS. */
export function PanelPresupuestos({ onCargadoEnPos }: Props) {
  const [lista, setLista] = useState<PresupuestoResumen[]>([]);
  const [filtro, setFiltro] = useState("");
  const [aBorrar, setABorrar] = useState<PresupuestoResumen | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setLista(await listarPresupuestos(filtro || undefined));
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la lista de presupuestos."),
      });
    }
  }, [filtro]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarConvertir(p: PresupuestoResumen) {
    try {
      const carrito = await prepararConversionPresupuesto(p.id, true, p.vencido);
      await guardarCarritoActivo(carrito);
      onCargadoEnPos();
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el presupuesto."),
      });
    }
  }

  async function manejarReabrir(id: number) {
    try {
      await reabrirPresupuesto(id);
      await cargar();
      setAviso({ tipo: "ok", texto: `Presupuesto #${id} reabierto.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo reabrir el presupuesto."),
      });
    }
  }

  async function confirmarBorrar() {
    if (!aBorrar) return;
    setProcesando(true);
    try {
      await eliminarPresupuesto(aBorrar.id);
      setABorrar(null);
      await cargar();
      setAviso({ tipo: "ok", texto: "Presupuesto eliminado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo eliminar el presupuesto."),
      });
    } finally {
      setProcesando(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Presupuestos</h1>
        <p>Vencimiento real por fecha local, reapertura y carga al POS con precios vigentes.</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <div className="acciones-fila">
        {["", "abiertos", "vencidos", "convertidos"].map((est) => (
          <button
            key={est || "todos"}
            type="button"
            className={`btn btn-sm ${filtro === est ? "btn-primario" : ""}`}
            onClick={() => setFiltro(est)}
          >
            {est === "" ? "Todos" : est.charAt(0).toUpperCase() + est.slice(1)}
          </button>
        ))}
      </div>

      <section className="card">
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Listado de presupuestos">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Vencimiento</th>
                <th>Total</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {lista.length === 0 ? (
                <tr>
                  <td colSpan={7} className="texto-suave">
                    No hay presupuestos para este filtro.
                  </td>
                </tr>
              ) : (
                lista.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">#{p.id}</td>
                    <td className="mono">{p.fecha}</td>
                    <td dir="auto">{p.cliente_nombre}</td>
                    <td>
                      {p.dias_restantes === null
                        ? "—"
                        : p.dias_restantes > 0
                          ? `En ${p.dias_restantes} días`
                          : p.dias_restantes === 0
                            ? "Vence hoy"
                            : `Vencido hace ${Math.abs(p.dias_restantes)} días`}
                    </td>
                    <td className="mono">{formatearCentavosEs(p.total_centavos)}</td>
                    <td>
                      <span
                        className={`chip ${p.vencido ? "warn" : p.estado === "convertido" ? "ok" : "info"}`}
                      >
                        {p.vencido
                          ? "Vencido"
                          : p.estado.charAt(0).toUpperCase() + p.estado.slice(1)}
                      </span>
                    </td>
                    <td className="acciones-fila">
                      {p.estado === "abierto" ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primario"
                          onClick={() => void manejarConvertir(p)}
                        >
                          Cargar en POS
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void manejarReabrir(p.id)}
                        >
                          Reabrir
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={p.estado === "convertido"}
                        onClick={() => setABorrar(p)}
                      >
                        Borrar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <DialogoConfirmacion
        abierto={aBorrar !== null}
        titulo={aBorrar ? `Borrar presupuesto #${aBorrar.id}` : "Borrar presupuesto"}
        descripcion={
          aBorrar
            ? `Se eliminará definitivamente el presupuesto de ${aBorrar.cliente_nombre} por ${formatearCentavosEs(aBorrar.total_centavos)}.`
            : ""
        }
        etiquetaConfirmar="Borrar presupuesto"
        procesando={procesando}
        onConfirmar={() => void confirmarBorrar()}
        onCancelar={() => setABorrar(null)}
      />
    </div>
  );
}
