import { useCallback, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { SegmentedControl } from "./ui/SegmentedControl";
import { usePerfil } from "../lib/ContextoPerfil";
import { formatearCentavosEs } from "../lib/dinero";
import { presupuestoDetalleAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import {
  eliminarPresupuesto,
  guardarCarritoActivo,
  listarPresupuestos,
  obtenerPresupuesto,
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
  const [filtro, setFiltro] = useState<"todos" | "abiertos" | "vencidos" | "convertidos">("todos");
  const [busqueda, setBusqueda] = useState("");
  const [aBorrar, setABorrar] = useState<PresupuestoResumen | null>(null);
  const [vencidoAConvertir, setVencidoAConvertir] = useState<PresupuestoResumen | null>(null);
  const [comprobante, setComprobante] = useState<DatosComprobante | null>(null);
  const [cargandoCompId, setCargandoCompId] = useState<number | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  async function manejarImprimirPresupuesto(p: PresupuestoResumen) {
    if (cargandoCompId !== null) return;
    setCargandoCompId(p.id);
    try {
      const detalle = await obtenerPresupuesto(p.id);
      setComprobante(presupuestoDetalleAComprobante(detalle, perfil));
    } catch (err) {
      toast.error(
        extraerMensajeError(
          err,
          `No se pudo cargar el detalle del presupuesto #${p.id} para imprimir.`,
        ),
      );
    } finally {
      setCargandoCompId(null);
    }
  }

  const cargar = useCallback(async () => {
    try {
      setLista(await listarPresupuestos(filtro === "todos" ? undefined : filtro));
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la lista de presupuestos."),
      });
    }
  }, [filtro]);

  const listaFiltrada = lista.filter((p) => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return true;
    return (
      p.cliente_nombre.toLowerCase().includes(q) ||
      String(p.id).includes(q) ||
      p.vendedor_nombre.toLowerCase().includes(q)
    );
  });

  const filtrosActivos: FiltroActivoResumen[] = [];
  if (filtro !== "todos") {
    filtrosActivos.push({
      clave: "estado",
      etiqueta: filtro.charAt(0).toUpperCase() + filtro.slice(1),
      onQuitar: () => setFiltro("todos"),
    });
  }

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

      <section className="card form-stack">
        <FiltrosColapsables
          ariaLabel="Filtros de presupuestos"
          claveStorage="mostrador_presup_filtros"
          filtrosActivos={filtrosActivos}
          onLimpiarTodo={() => {
            setFiltro("todos");
            setBusqueda("");
          }}
          buscador={
            <input
              type="search"
              aria-label="Buscar presupuesto"
              placeholder="Buscar por # presupuesto, cliente o vendedor…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
          }
        >
          <div className="campo">
            <span>Estado</span>
            <SegmentedControl
              ariaLabel="Estado de presupuestos"
              valor={filtro}
              onChange={(v) => setFiltro(v)}
              opciones={[
                { valor: "todos", etiqueta: "Todos" },
                { valor: "abiertos", etiqueta: "Abiertos" },
                { valor: "vencidos", etiqueta: "Vencidos" },
                { valor: "convertidos", etiqueta: "Convertidos" },
              ]}
            />
          </div>
        </FiltrosColapsables>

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
              {listaFiltrada.length === 0 ? (
                <tr>
                  <td colSpan={7} className="texto-suave">
                    No hay presupuestos para este filtro.
                  </td>
                </tr>
              ) : (
                listaFiltrada.map((p) => (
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
                        disabled={cargandoCompId === p.id}
                        onClick={() => void manejarImprimirPresupuesto(p)}
                      >
                        <Printer size={14} aria-hidden="true" />
                        <span>{cargandoCompId === p.id ? "Cargando…" : "Imprimir"}</span>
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
