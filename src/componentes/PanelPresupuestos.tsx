import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, Plus, Printer, Trash2, X } from "lucide-react";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
import { useModalAccesible } from "./ui/useModalAccesible";
import { usePerfil } from "../lib/ContextoPerfil";
import { formatearBpsEs, formatearCentavosEs, formatearMilesimasEs } from "../lib/dinero";
import { presupuestoDetalleAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import { normalizarTextoBusqueda } from "../lib/soporte";
import {
  consumirFiltroPendiente,
  consumirSeleccionEntidad,
  emitirDatosActualizados,
  EVENTO_APLICAR_FILTRO,
  EVENTO_SELECCIONAR_ENTIDAD,
  type FiltroPendiente,
  type SeleccionEntidadPendiente,
} from "../lib/navegacion";
import {
  aparcarCarrito,
  eliminarPresupuesto,
  guardarCarritoActivo,
  listarPresupuestos,
  obtenerCarritoYEsperas,
  obtenerPresupuesto,
  obtenerTurnoActivo,
  prepararConversionPresupuesto,
  reabrirPresupuesto,
  type EstadoCarrito,
  type PresupuestoDetalle,
  type PresupuestoResumen,
} from "../lib/transacciones";

interface Props {
  onCargadoEnPos: () => void;
  onNuevo?: () => void;
}

/** Listado de presupuestos con vencimiento real, detalle en drawer, impresión X y carga al POS. */
export function PanelPresupuestos({ onCargadoEnPos, onNuevo }: Props) {
  const { perfil } = usePerfil();
  const [cargando, setCargando] = useState(true);
  const [lista, setLista] = useState<PresupuestoResumen[]>([]);
  const [filtro, setFiltro] = useState<"todos" | "abiertos" | "vencidos" | "convertidos">("todos");
  const [busqueda, setBusqueda] = useState("");
  const [aBorrar, setABorrar] = useState<PresupuestoResumen | null>(null);
  const [vencidoAConvertir, setVencidoAConvertir] = useState<PresupuestoResumen | null>(null);
  const [conflictoCarrito, setConflictoCarrito] = useState<{
    presupuesto: PresupuestoResumen;
    refrescarPrecios: boolean;
    forzarVencido: boolean;
    carritoActual: EstadoCarrito;
  } | null>(null);
  const conflictoDlgRef = useRef<HTMLDialogElement>(null);
  const vencidoDlgRef = useRef<HTMLDialogElement>(null);
  const [comprobante, setComprobante] = useState<DatosComprobante | null>(null);
  const [detalleVer, setDetalleVer] = useState<PresupuestoDetalle | null>(null);
  const [cargandoCompId, setCargandoCompId] = useState<number | null>(null);
  const [cargandoVerId, setCargandoVerId] = useState<number | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const abrirPorId = useCallback(async (id: number) => {
    setCargandoVerId(id);
    try {
      const detalle = await obtenerPresupuesto(id);
      setDetalleVer(detalle);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, `No se pudo cargar el detalle del presupuesto #${id}.`),
      });
    } finally {
      setCargandoVerId(null);
    }
  }, []);

  async function manejarVerPresupuesto(p: PresupuestoResumen) {
    if (cargandoVerId !== null) return;
    await abrirPorId(p.id);
  }

  async function manejarImprimirPresupuesto(p: PresupuestoResumen) {
    if (cargandoCompId !== null) return;
    setCargandoCompId(p.id);
    try {
      const detalle = await obtenerPresupuesto(p.id);
      setComprobante(presupuestoDetalleAComprobante(detalle, perfil));
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(
          err,
          `No se pudo cargar el detalle del presupuesto #${p.id} para imprimir.`,
        ),
      });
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
    } finally {
      setCargando(false);
    }
  }, [filtro]);

  const listaFiltrada = lista.filter((p) => {
    const q = normalizarTextoBusqueda(busqueda);
    if (!q) return true;
    return (
      normalizarTextoBusqueda(p.cliente_nombre).includes(q) ||
      String(p.id).includes(q) ||
      normalizarTextoBusqueda(p.vendedor_nombre).includes(q)
    );
  });

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    const pendiente = consumirSeleccionEntidad("presupuesto");
    if (pendiente) {
      void abrirPorId(pendiente.id);
    }
    const filtroPend = consumirFiltroPendiente("presupuestos");
    if (filtroPend) {
      setBusqueda(filtroPend.termino);
    }
    const onSeleccion = (ev: Event) => {
      const det = (ev as CustomEvent<SeleccionEntidadPendiente>).detail;
      if (det?.tipo === "presupuesto") {
        void abrirPorId(det.id);
      }
    };
    const onFiltro = (ev: Event) => {
      const det = (ev as CustomEvent<FiltroPendiente>).detail;
      if (det?.vista === "presupuestos") {
        setBusqueda(det.termino);
      }
    };
    window.addEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
    window.addEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    return () => {
      window.removeEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
      window.removeEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    };
  }, [abrirPorId]);

  useEffect(() => {
    const dlg = conflictoDlgRef.current;
    if (!dlg) return;
    if (conflictoCarrito && !dlg.open) dlg.showModal();
    else if (!conflictoCarrito && dlg.open) dlg.close();
  }, [conflictoCarrito]);

  useEffect(() => {
    const dlg = vencidoDlgRef.current;
    if (!dlg) return;
    if (vencidoAConvertir && !dlg.open) dlg.showModal();
    else if (!vencidoAConvertir && dlg.open) dlg.close();
  }, [vencidoAConvertir]);

  useModalAccesible({
    abierto: conflictoCarrito !== null,
    contenedor: conflictoDlgRef,
    alEscape: () => {
      if (!procesando) setConflictoCarrito(null);
    },
  });

  useModalAccesible({
    abierto: vencidoAConvertir !== null,
    contenedor: vencidoDlgRef,
    alEscape: () => {
      if (!procesando) setVencidoAConvertir(null);
    },
  });

  async function resolverClaveSesionPos(): Promise<string> {
    try {
      const turno = await obtenerTurnoActivo();
      return turno ? `caja-${turno.caja_id}` : "caja-1";
    } catch {
      return "caja-1";
    }
  }

  async function ejecutarConversion(
    p: PresupuestoResumen,
    refrescarPrecios: boolean,
    forzarVencido: boolean,
    aparcarActual: EstadoCarrito | null,
  ) {
    if (procesando) return;
    setProcesando(true);
    try {
      const claveSesion = await resolverClaveSesionPos();
      if (aparcarActual) {
        await aparcarCarrito(`Antes de presupuesto #${p.id}`, aparcarActual, claveSesion);
      }
      const carrito = await prepararConversionPresupuesto(p.id, refrescarPrecios, forzarVencido);
      await guardarCarritoActivo(carrito, claveSesion);
      setVencidoAConvertir(null);
      setConflictoCarrito(null);
      emitirDatosActualizados();
      onCargadoEnPos();
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el presupuesto."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function convertir(p: PresupuestoResumen, refrescarPrecios: boolean) {
    if (procesando) return;
    try {
      const claveSesion = await resolverClaveSesionPos();
      const estado = await obtenerCarritoYEsperas(claveSesion);
      if (estado.activo.lineas.length > 0) {
        setVencidoAConvertir(null);
        setConflictoCarrito({
          presupuesto: p,
          refrescarPrecios,
          forzarVencido: p.vencido,
          carritoActual: estado.activo,
        });
        return;
      }
    } catch {
      // Si no se puede inspeccionar el carrito activo, continuar con la conversión directa.
    }
    await ejecutarConversion(p, refrescarPrecios, p.vencido, null);
  }

  function manejarClickConvertir(p: PresupuestoResumen) {
    if (p.vencido) {
      setVencidoAConvertir(p);
      return;
    }
    // Presupuestos vigentes conservan los precios cotizados sin refrescarlos en silencio.
    void convertir(p, false);
  }

  async function manejarReabrir(id: number) {
    if (procesando) return;
    setProcesando(true);
    try {
      await reabrirPresupuesto(id);
      emitirDatosActualizados();
      await cargar();
      setAviso({ tipo: "ok", texto: `Presupuesto #${id} reabierto.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo reabrir el presupuesto."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarBorrar() {
    if (!aBorrar || procesando) return;
    setProcesando(true);
    try {
      await eliminarPresupuesto(aBorrar.id);
      setABorrar(null);
      emitirDatosActualizados();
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
      <PageHeader
        titulo="Presupuestos"
        subtitulo="Vencimiento real por fecha local, impresión X no fiscal y carga al POS."
        acciones={
          <div className="page-header-accion-stack">
            <button
              type="button"
              className="btn btn-primario btn-sm"
              title="Abre Vender para armar los ítems y guardarlos como presupuesto"
              onClick={() => (onNuevo ? onNuevo() : onCargadoEnPos())}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Nuevo presupuesto</span>
            </button>
            <small className="texto-suave">Se arma desde el carrito de Vender</small>
          </div>
        }
      />

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      <SeccionCard
        titulo={`Listado de presupuestos (${listaFiltrada.length})`}
        subtitulo="Filtrá por estado o buscá por número, cliente o vendedor."
      >
        <div className="toolbar-inline" role="search" aria-label="Filtros de presupuestos">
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
          <input
            type="search"
            className="campo-grow"
            aria-label="Buscar presupuesto"
            placeholder="Buscar por # presupuesto, cliente o vendedor…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>

        {cargando ? (
          <Skeleton filas={6} />
        ) : (
          <TablaDatos
            ariaLabel="Listado de presupuestos"
            filas={listaFiltrada}
            obtenerClave={(p) => p.id}
            vacio="No hay presupuestos para este filtro."
            columnas={[
              { clave: "id", titulo: "#", tipo: "codigo", nowrap: true, render: (p) => `#${p.id}` },
              { clave: "fecha", titulo: "Fecha", tipo: "codigo", nowrap: true, render: (p) => p.fecha },
              {
                clave: "cliente",
                titulo: "Cliente",
                minAncho: "150px",
                render: (p) => <span dir="auto">{p.cliente_nombre}</span>,
              },
              {
                clave: "venc",
                titulo: "Vencimiento",
                nowrap: true,
                ocultarEnMovil: true,
                render: (p) => (
                  <span
                    className={
                      p.dias_restantes !== null && p.dias_restantes < 0
                        ? "texto-peligro"
                        : p.dias_restantes === 0
                          ? "texto-aviso"
                          : undefined
                    }
                  >
                    {p.dias_restantes === null
                      ? "—"
                      : p.dias_restantes > 0
                        ? `En ${p.dias_restantes} días`
                        : p.dias_restantes === 0
                          ? "Vence hoy"
                          : `Vencido hace ${Math.abs(p.dias_restantes)} días`}
                  </span>
                ),
              },
              {
                clave: "total",
                titulo: "Total",
                tipo: "numero",
                render: (p) => formatearCentavosEs(p.total_centavos),
              },
              {
                clave: "estado",
                titulo: "Estado",
                tipo: "estado",
                render: (p) => (
                  <BadgeEstado
                    tono={p.vencido ? "warn" : p.estado === "convertido" ? "ok" : "info"}
                  >
                    {p.vencido
                      ? "Vencido"
                      : p.estado.charAt(0).toUpperCase() + p.estado.slice(1)}
                  </BadgeEstado>
                ),
              },
              {
                clave: "acciones",
                titulo: "Acciones",
                tipo: "acciones",
                render: (p) => (
                  <div className="acciones-fila">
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
                      className="btn btn-sm btn-icon"
                      aria-label={`Ver presupuesto #${p.id}`}
                      title={`Ver presupuesto #${p.id}`}
                      disabled={cargandoVerId === p.id}
                      onClick={() => void manejarVerPresupuesto(p)}
                    >
                      <Eye size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Imprimir presupuesto #${p.id}`}
                      title={`Imprimir presupuesto #${p.id}`}
                      disabled={cargandoCompId === p.id}
                      onClick={() => void manejarImprimirPresupuesto(p)}
                    >
                      <Printer size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Borrar presupuesto #${p.id}`}
                      title={`Borrar presupuesto #${p.id}`}
                      disabled={p.estado === "convertido"}
                      onClick={() => setABorrar(p)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </SeccionCard>

      <Drawer
        abierto={detalleVer !== null}
        lado="derecha"
        ancho="amplio"
        titulo={detalleVer ? `Presupuesto #${detalleVer.resumen.id} · ${detalleVer.resumen.cliente_nombre}` : "Presupuesto"}
        onCerrar={() => setDetalleVer(null)}
      >
        {detalleVer && (
          <div className="form-stack">
            <div className="drawer-acciones-split">
              <span className="texto-suave">
                {detalleVer.cliente_documento ? `Doc.: ${detalleVer.cliente_documento} · ` : ""}
                {detalleVer.cliente_condicion_iva ? detalleVer.cliente_condicion_iva.replaceAll("_", " ") : "Consumidor final"}
              </span>
              <BadgeEstado
                tono={
                  detalleVer.resumen.vencido
                    ? "warn"
                    : detalleVer.resumen.estado === "convertido"
                      ? "ok"
                      : "info"
                }
              >
                {detalleVer.resumen.vencido
                  ? "Vencido"
                  : detalleVer.resumen.estado.charAt(0).toUpperCase() +
                    detalleVer.resumen.estado.slice(1)}
              </BadgeEstado>
            </div>
            <TablaDatos
              ariaLabel="Productos del presupuesto"
              filas={detalleVer.items}
              obtenerClave={(it, idx) => `${it.sku}-${idx}`}
              vacio="Sin productos en este presupuesto."
              columnas={[
                { clave: "sku", titulo: "SKU", tipo: "codigo", nowrap: true, render: (it) => it.sku },
                { clave: "nombre", titulo: "Producto", render: (it) => <span dir="auto">{it.nombre}</span> },
                {
                  clave: "cant",
                  titulo: "Cant.",
                  tipo: "numero",
                  render: (it) => `${formatearMilesimasEs(it.cantidad_milli)} ${it.unidad}`,
                },
                {
                  clave: "precio",
                  titulo: "Precio unit.",
                  tipo: "numero",
                  render: (it) => formatearCentavosEs(it.precio_unit_centavos),
                },
                {
                  clave: "iva",
                  titulo: "IVA",
                  tipo: "numero",
                  render: (it) => formatearBpsEs(it.alicuota_iva_bps),
                },
                {
                  clave: "subtotal",
                  titulo: "Subtotal",
                  tipo: "numero",
                  render: (it) => formatearCentavosEs(it.total_linea_centavos),
                },
              ]}
            />
            <div className="resumen-totales-derecha" aria-label="Totales del presupuesto">
              <div className="resumen-totales-fila">
                <span className="texto-suave">Subtotal</span>
                <span className="mono">{formatearCentavosEs(detalleVer.subtotal_centavos)}</span>
              </div>
              <div className="resumen-totales-fila">
                <span className="texto-suave">Descuento</span>
                <span className="mono">
                  {detalleVer.descuento_centavos > 0
                    ? `-${formatearCentavosEs(detalleVer.descuento_centavos)}`
                    : "Sin desc."}
                </span>
              </div>
              <div className="resumen-totales-fila resumen-totales-total">
                <span>Total</span>
                <span className="mono">{formatearCentavosEs(detalleVer.resumen.total_centavos)}</span>
              </div>
            </div>
            {detalleVer.resumen.nota && (
              <p className="texto-suave">Nota: {detalleVer.resumen.nota}</p>
            )}
            <div className="drawer-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setDetalleVer(null)}
              >
                Cerrar
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setComprobante(presupuestoDetalleAComprobante(detalleVer, perfil));
                  setDetalleVer(null);
                }}
              >
                <Printer size={14} aria-hidden="true" />
                <span>Imprimir</span>
              </button>
              {detalleVer.resumen.estado === "abierto" && (
                <button
                  type="button"
                  className="btn btn-primario"
                  onClick={() => {
                    const res = detalleVer.resumen;
                    setDetalleVer(null);
                    manejarClickConvertir(res);
                  }}
                >
                  Cargar en POS
                </button>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <ModalComprobante
        abierto={comprobante !== null}
        datos={comprobante}
        anchoInicial="a4"
        titulo={comprobante ? `Presupuesto X #${comprobante.id}` : "Presupuesto X"}
        onCerrar={() => setComprobante(null)}
      />

      <dialog
        ref={vencidoDlgRef}
        className="modal"
        aria-labelledby="titulo-pres-vencido"
        onCancel={(e) => {
          e.preventDefault();
          if (!procesando) setVencidoAConvertir(null);
        }}
      >
        {vencidoAConvertir && (
          <>
            <div className="modal-head">
              <h2 id="titulo-pres-vencido">Presupuesto #{vencidoAConvertir.id} vencido</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Cerrar"
                disabled={procesando}
                onClick={() => setVencidoAConvertir(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="modal-body">
              <p className="texto-suave">
                Este presupuesto superó su fecha de vigencia. Elegí si querés mantener los precios
                cotizados originalmente o actualizarlos al valor vigente del catálogo.
              </p>
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn"
                disabled={procesando}
                onClick={() => setVencidoAConvertir(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn"
                disabled={procesando}
                onClick={() => void convertir(vencidoAConvertir, false)}
              >
                Mantener cotizados
              </button>
              <button
                type="button"
                className="btn btn-primario"
                disabled={procesando}
                onClick={() => void convertir(vencidoAConvertir, true)}
              >
                Refrescar precios
              </button>
            </div>
          </>
        )}
      </dialog>

      <dialog
        ref={conflictoDlgRef}
        className="modal"
        aria-labelledby="titulo-conflicto-carrito"
        onCancel={(e) => {
          e.preventDefault();
          if (!procesando) setConflictoCarrito(null);
        }}
      >
        {conflictoCarrito && (
          <>
            <div className="modal-head">
              <h2 id="titulo-conflicto-carrito">Hay una venta en curso en el POS</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Cerrar"
                disabled={procesando}
                onClick={() => setConflictoCarrito(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="modal-body">
              <p className="texto-suave">
                El carrito activo tiene {conflictoCarrito.carritoActual.lineas.length} línea(s).
                Podés aparcarlo en espera antes de cargar el presupuesto #
                {conflictoCarrito.presupuesto.id} o reemplazarlo.
              </p>
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn"
                disabled={procesando}
                onClick={() => setConflictoCarrito(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn"
                disabled={procesando}
                onClick={() =>
                  void ejecutarConversion(
                    conflictoCarrito.presupuesto,
                    conflictoCarrito.refrescarPrecios,
                    conflictoCarrito.forzarVencido,
                    null,
                  )
                }
              >
                Reemplazar carrito
              </button>
              <button
                type="button"
                className="btn btn-primario"
                disabled={procesando}
                onClick={() =>
                  void ejecutarConversion(
                    conflictoCarrito.presupuesto,
                    conflictoCarrito.refrescarPrecios,
                    conflictoCarrito.forzarVencido,
                    conflictoCarrito.carritoActual,
                  )
                }
              >
                Aparcar actual y cargar
              </button>
            </div>
          </>
        )}
      </dialog>

      <DialogoConfirmacion
        abierto={aBorrar !== null}
        peligroso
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
