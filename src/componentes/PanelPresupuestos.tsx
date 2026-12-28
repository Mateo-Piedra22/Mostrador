import { useCallback, useEffect, useState } from "react";
import { Eye, Plus, Printer } from "lucide-react";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { SegmentedControl } from "./ui/SegmentedControl";
import { TablaDatos } from "./ui/TablaDatos";
import { usePerfil } from "../lib/ContextoPerfil";
import { formatearBpsEs, formatearCentavosEs, formatearMilesimasEs } from "../lib/dinero";
import { presupuestoDetalleAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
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
  eliminarPresupuesto,
  guardarCarritoActivo,
  listarPresupuestos,
  obtenerPresupuesto,
  prepararConversionPresupuesto,
  reabrirPresupuesto,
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
  const [lista, setLista] = useState<PresupuestoResumen[]>([]);
  const [filtro, setFiltro] = useState<"todos" | "abiertos" | "vencidos" | "convertidos">("todos");
  const [busqueda, setBusqueda] = useState("");
  const [aBorrar, setABorrar] = useState<PresupuestoResumen | null>(null);
  const [vencidoAConvertir, setVencidoAConvertir] = useState<PresupuestoResumen | null>(null);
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

  async function convertir(p: PresupuestoResumen, refrescarPrecios: boolean) {
    if (procesando) return;
    setProcesando(true);
    try {
      const carrito = await prepararConversionPresupuesto(p.id, refrescarPrecios, p.vencido);
      await guardarCarritoActivo(carrito);
      setVencidoAConvertir(null);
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

  function manejarClickConvertir(p: PresupuestoResumen) {
    if (p.vencido) {
      setVencidoAConvertir(p);
      return;
    }
    void convertir(p, true);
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
      <div className="encabezado-pagina acciones-fila" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>Presupuestos</h1>
          <p>Vencimiento real por fecha local, impresión X no fiscal y carga al POS.</p>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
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
      </div>

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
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

        <TablaDatos
          ariaLabel="Listado de presupuestos"
          filas={listaFiltrada}
          obtenerClave={(p) => p.id}
          vacio="No hay presupuestos para este filtro."
          columnas={[
            { clave: "id", titulo: "#", render: (p) => <span className="mono nowrap">#{p.id}</span> },
            { clave: "fecha", titulo: "Fecha", render: (p) => <span className="mono nowrap">{p.fecha}</span> },
            { clave: "cliente", titulo: "Cliente", render: (p) => <span dir="auto">{p.cliente_nombre}</span> },
            {
              clave: "venc",
              titulo: "Vencimiento",
              render: (p) => (
                <span
                  className="nowrap"
                  style={
                    p.dias_restantes !== null && p.dias_restantes < 0
                      ? { color: "var(--err-text)", fontWeight: 600 }
                      : p.dias_restantes === 0
                        ? { color: "var(--warn-text)", fontWeight: 600 }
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
              alineacion: "right",
              render: (p) => <span className="mono nowrap">{formatearCentavosEs(p.total_centavos)}</span>,
            },
            {
              clave: "estado",
              titulo: "Estado",
              render: (p) => (
                <span
                  className={`chip ${p.vencido ? "warn" : p.estado === "convertido" ? "ok" : "info"}`}
                >
                  {p.vencido
                    ? "Vencido"
                    : p.estado.charAt(0).toUpperCase() + p.estado.slice(1)}
                </span>
              ),
            },
            {
              clave: "acciones",
              titulo: "Acciones",
              render: (p) => (
                <div className="acciones-fila">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Ver presupuesto #${p.id}`}
                    disabled={cargandoVerId === p.id}
                    onClick={() => void manejarVerPresupuesto(p)}
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>{cargandoVerId === p.id ? "Cargando…" : "Ver"}</span>
                  </button>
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
                </div>
              ),
            },
          ]}
        />
      </section>

      <Drawer
        abierto={detalleVer !== null}
        lado="derecha"
        ancho="amplio"
        titulo={detalleVer ? `Presupuesto #${detalleVer.resumen.id} · ${detalleVer.resumen.cliente_nombre}` : "Presupuesto"}
        onCerrar={() => setDetalleVer(null)}
      >
        {detalleVer && (
          <div className="form-stack">
            <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
              <span className="texto-suave">
                {detalleVer.cliente_documento ? `Doc.: ${detalleVer.cliente_documento} · ` : ""}
                {detalleVer.cliente_condicion_iva ? detalleVer.cliente_condicion_iva.replaceAll("_", " ") : "Consumidor final"}
              </span>
              <div className="acciones-fila">
                <button
                  type="button"
                  className="btn btn-sm"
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
                    className="btn btn-sm btn-primario"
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
            <TablaDatos
              ariaLabel="Productos del presupuesto"
              filas={detalleVer.items}
              obtenerClave={(it, idx) => `${it.sku}-${idx}`}
              vacio="Sin productos en este presupuesto."
              columnas={[
                { clave: "sku", titulo: "SKU", render: (it) => <span className="mono nowrap">{it.sku}</span> },
                { clave: "nombre", titulo: "Producto", render: (it) => <span dir="auto">{it.nombre}</span> },
                {
                  clave: "cant",
                  titulo: "Cant.",
                  alineacion: "right",
                  render: (it) => (
                    <span className="mono nowrap">
                      {formatearMilesimasEs(it.cantidad_milli)} {it.unidad}
                    </span>
                  ),
                },
                {
                  clave: "precio",
                  titulo: "Precio unit.",
                  alineacion: "right",
                  render: (it) => <span className="mono nowrap">{formatearCentavosEs(it.precio_unit_centavos)}</span>,
                },
                {
                  clave: "iva",
                  titulo: "IVA",
                  alineacion: "right",
                  render: (it) => <span className="mono nowrap">{formatearBpsEs(it.alicuota_iva_bps)}</span>,
                },
                {
                  clave: "subtotal",
                  titulo: "Subtotal",
                  alineacion: "right",
                  render: (it) => <span className="mono nowrap">{formatearCentavosEs(it.total_linea_centavos)}</span>,
                },
              ]}
            />
            <div className="metric-grid">
              <div className="metric-cell">
                <div className="metric-lbl">Subtotal</div>
                <div className="metric-val" style={{ fontSize: "1.05rem" }}>
                  {formatearCentavosEs(detalleVer.subtotal_centavos)}
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-lbl">Descuento</div>
                <div className="metric-val" style={{ fontSize: "1.05rem" }}>
                  {detalleVer.descuento_centavos > 0
                    ? `-${formatearCentavosEs(detalleVer.descuento_centavos)}`
                    : "Sin desc."}
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-lbl">Total</div>
                <div className="metric-val" style={{ fontSize: "1.1rem" }}>
                  {formatearCentavosEs(detalleVer.resumen.total_centavos)}
                </div>
              </div>
            </div>
            {detalleVer.resumen.nota && (
              <p className="texto-suave">Nota: {detalleVer.resumen.nota}</p>
            )}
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
