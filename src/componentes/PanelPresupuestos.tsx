import { useCallback, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { usePerfil } from "../lib/ContextoPerfil";
import { formatearCentavosEs } from "../lib/dinero";
import { presupuestoResumenAComprobante } from "../lib/impresion_helpers";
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

/** Listado de presupuestos con vencimiento real, impresión X, confirmación al vencer y carga al POS. */
export function PanelPresupuestos({ onCargadoEnPos }: Props) {
  const { perfil } = usePerfil();
  const [lista, setLista] = useState<PresupuestoResumen[]>([]);
  const [filtro, setFiltro] = useState("");
  const [aBorrar, setABorrar] = useState<PresupuestoResumen | null>(null);
  const [vencidoAConvertir, setVencidoAConvertir] = useState<PresupuestoResumen | null>(null);
  const [comprobante, setComprobante] = useState<DatosComprobante | null>(null);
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

  async function convertir(p: PresupuestoResumen, refrescarPrecios: boolean) {
    try {
      const carrito = await prepararConversionPresupuesto(p.id, refrescarPrecios, p.vencido);
      await guardarCarritoActivo(carrito);
      setVencidoAConvertir(null);
      onCargadoEnPos();
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el presupuesto."),
      });
    }
  }

  function manejarClickConvertir(p: PresupuestoResumen) {
    if (p.vencido) {
      setVencidoAConvertir(p);
      return;
    }
    void convertir(p, true);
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
        <p>Vencimiento real por fecha local, impresión X no fiscal y carga al POS.</p>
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
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Imprimir presupuesto #${p.id}`}
                        onClick={() => setComprobante(presupuestoResumenAComprobante(p, perfil))}
                      >
                        <Printer size={14} aria-hidden="true" />
                        <span>Imprimir</span>
                      </button>
                      {p.estado === "abierto" ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primario"
                          onClick={() => manejarClickConvertir(p)}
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

      <ModalComprobante
        abierto={comprobante !== null}
        datos={comprobante}
        anchoInicial="a4"
        titulo={comprobante ? `Presupuesto X #${comprobante.id}` : "Presupuesto X"}
        onCerrar={() => setComprobante(null)}
      />

      <DialogoConfirmacion
        abierto={vencidoAConvertir !== null}
        titulo={
          vencidoAConvertir
            ? `Presupuesto #${vencidoAConvertir.id} vencido`
            : "Presupuesto vencido"
        }
        descripcion="Este presupuesto superó su fecha de vigencia. ¿Querés actualizar los precios al valor vigente del catálogo antes de cargarlo al POS?"
        etiquetaConfirmar="Sí, refrescar precios"
        etiquetaCancelar="Cancelar"
        onConfirmar={() => {
          if (vencidoAConvertir) void convertir(vencidoAConvertir, true);
        }}
        onCancelar={() => setVencidoAConvertir(null)}
      />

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
