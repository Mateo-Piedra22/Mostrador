import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Printer, ReceiptText, RotateCcw, Ticket, X, XCircle } from "lucide-react";
import {
  type AnchoComprobante,
  type DatosComprobante,
} from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./ui/CodigoQr";
import { DateRangePicker } from "./ui/DateRangePicker";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { KpiStrip, type KpiItem } from "./ui/KpiStrip";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Select } from "./ui/Select";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "./ui/Tabs";
import { useModalAccesible } from "./ui/useModalAccesible";
import { listarColaArca, reintentarItemArca, type ItemColaArca } from "../lib/arca";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  calcularTotalLinea,
  formatearBpsEs,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearMilesimas,
} from "../lib/dinero";
import {
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../lib/escanerHid";
import { useConfigEscanerHid } from "../lib/escaner_movil";
import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import {
  consumirFiltroPendiente,
  consumirSeleccionEntidad,
  emitirDatosActualizados,
  EVENTO_APLICAR_FILTRO,
  EVENTO_SELECCIONAR_ENTIDAD,
  type FiltroPendiente,
  type SeleccionEntidadPendiente,
} from "../lib/navegacion";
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

type TabVentas = "ventas" | "devoluciones";

function prorratearBigInt(total: number, parte: number, base: number): number {
  if (base <= 0 || total <= 0 || parte <= 0) return 0;
  const num = BigInt(Math.trunc(total)) * BigInt(Math.trunc(parte));
  const den = BigInt(Math.trunc(base));
  return Number((num * 2n + den) / (den * 2n));
}

/** Historial de ventas con filtros, impresión 58/80/A4, ticket de cambio, anulación y devoluciones. */
export function PanelVentas() {
  const { perfil, moduloActivo } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeAnular = puede("sales.void");
  const puedeDevolver = puede("sales.return");
  const puedeVerCosto = puede("catalog.see_cost");
  const cfgHid = useConfigEscanerHid();

  const [tab, setTab] = useState<TabVentas>("ventas");
  const [cargando, setCargando] = useState(true);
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
  const [cantidadesDev, setCantidadesDev] = useState<Record<number, string>>({});
  const [medioDev, setMedioDev] = useState("");
  const [reponeStock, setReponeStock] = useState(true);
  const [motivoDev, setMotivoDev] = useState("");
  const [confirmarDevAbierto, setConfirmarDevAbierto] = useState(false);
  const [ventaAAnular, setVentaAAnular] = useState<VentaDetalle | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [devolviendo, setDevolviendo] = useState(false);
  const [reintentandoId, setReintentandoId] = useState<number | null>(null);
  const [comprobante, setComprobante] = useState<DatosComprobante | null>(null);
  const [colaArca, setColaArca] = useState<ItemColaArca[]>([]);
  const [qrVenta, setQrVenta] = useState<{ payload: string; geo: GeometriaQr } | null>(null);
  const qrDlgRef = useRef<HTMLDialogElement>(null);
  const mediosRef = useRef<MedioPago[]>([]);
  const [anchoComp, setAnchoComp] = useState<AnchoComprobante>(perfil.ancho_ticket);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  useEffect(() => {
    mediosRef.current = medios;
  }, [medios]);

  useEffect(() => {
    const dlg = qrDlgRef.current;
    if (!dlg) return;
    if (qrVenta && !dlg.open) {
      dlg.showModal();
    } else if (!qrVenta && dlg.open) {
      dlg.close();
    }
  }, [qrVenta]);

  useModalAccesible({
    abierto: qrVenta !== null,
    contenedor: qrDlgRef,
    alEscape: () => setQrVenta(null),
  });

  // Si se cierra el drawer de detalle (p. ej. con Escape), se cierra también el QR asociado.
  useEffect(() => {
    if (detalle === null) setQrVenta(null);
  }, [detalle]);

  const cargar = useCallback(async () => {
    try {
      const [vs, ds, mps, cola] = await Promise.all([
        listarVentas(),
        listarDevoluciones(),
        listarMediosPago(true),
        arcaActiva ? listarColaArca(100).catch(() => []) : Promise.resolve([]),
      ]);
      const mpsOrdenados = [...mps].sort((a, b) => a.orden - b.orden);
      setVentas(vs);
      setDevoluciones(ds);
      setMedios(mpsOrdenados);
      setColaArca(cola);
      const primerActivo = mpsOrdenados.find((m) => m.activo);
      if (primerActivo) {
        setMedioDev((prev) =>
          prev && mpsOrdenados.some((m) => m.activo && m.codigo === prev)
            ? prev
            : primerActivo.codigo,
        );
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el historial de ventas."),
      });
    } finally {
      setCargando(false);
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

  const abrirDetalle = useCallback(async (id: number) => {
    try {
      const det = await obtenerVentaDetalle(id);
      setDetalle(det);
      setSeleccion({});
      setCantidadesDev({});
      setConfirmarDevAbierto(false);
      setMotivoDev("");
      const mpsActivos = mediosRef.current;
      const origCodigo = det.pagos[0]?.medio_pago_codigo;
      if (origCodigo && (mpsActivos.length === 0 || mpsActivos.some((m) => m.codigo === origCodigo))) {
        setMedioDev(origCodigo);
      } else if (mpsActivos[0]) {
        setMedioDev(mpsActivos[0].codigo);
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el detalle de la venta."),
      });
    }
  }, []);

  useEffect(() => {
    const pendiente = consumirSeleccionEntidad("venta");
    if (pendiente) {
      void abrirDetalle(pendiente.id);
    }
    const filtroPend = consumirFiltroPendiente("ventas");
    if (filtroPend) {
      setFiltroQ(filtroPend.termino);
    }
    const onSeleccion = (ev: Event) => {
      const det = (ev as CustomEvent<SeleccionEntidadPendiente>).detail;
      if (det?.tipo === "venta") {
        void abrirDetalle(det.id);
      }
    };
    const onFiltro = (ev: Event) => {
      const det = (ev as CustomEvent<FiltroPendiente>).detail;
      if (det?.vista === "ventas") {
        setFiltroQ(det.termino);
      }
    };
    window.addEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
    window.addEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    return () => {
      window.removeEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
      window.removeEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    };
  }, [abrirDetalle]);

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
    if (!ventaAAnular || anulando) return;
    setAnulando(true);
    try {
      const res = await anularVenta(ventaAAnular.id, motivo || "Anulada desde panel de ventas");
      setDetalle(res);
      setVentaAAnular(null);
      emitirDatosActualizados();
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

  const evaluacionDevolucion = useMemo(() => {
    if (!detalle) {
      return {
        items: [] as Array<{ venta_item_id: number; cantidad_milli: number }>,
        error: null as string | null,
        reembolsoCentavos: 0,
      };
    }
    const items: Array<{ venta_item_id: number; cantidad_milli: number }> = [];
    const devueltoAhora = new Map<number, number>();
    let brutoTotal = 0;

    for (const it of detalle.items) {
      if (!seleccion[it.id]) continue;
      const disp = Math.max(0, it.cantidad_milli - it.devuelto_milli);
      if (disp <= 0) continue;
      const crudo = cantidadesDev[it.id] ?? formatearMilesimasEs(disp);
      const parsed = parsearMilesimas(crudo, false);
      if (parsed === null || parsed > disp) {
        return {
          items: [],
          error: `Ingresá una cantidad válida para devolver de "${it.nombre}" (máximo ${formatearMilesimasEs(disp)} ${it.unidad}).`,
          reembolsoCentavos: 0,
        };
      }
      items.push({ venta_item_id: it.id, cantidad_milli: parsed });
      devueltoAhora.set(it.id, parsed);
      brutoTotal += calcularTotalLinea(it.precio_unit_centavos, parsed);
    }

    if (items.length === 0) {
      return { items: [], error: null, reembolsoCentavos: 0 };
    }

    const saldoDisponible = Math.max(0, detalle.total_centavos - detalle.ya_devuelto_centavos);
    const completaTodo = detalle.items.every(
      (it) => it.devuelto_milli + (devueltoAhora.get(it.id) ?? 0) >= it.cantidad_milli,
    );
    const reembolsoCentavos = completaTodo
      ? saldoDisponible
      : Math.min(
          saldoDisponible,
          prorratearBigInt(detalle.total_centavos, brutoTotal, detalle.subtotal_centavos),
        );
    return { items, error: null, reembolsoCentavos };
  }, [detalle, seleccion, cantidadesDev]);

  function solicitarDevolucion() {
    if (!detalle || devolviendo) return;
    if (evaluacionDevolucion.error) {
      setAviso({ tipo: "err", texto: evaluacionDevolucion.error });
      return;
    }
    if (evaluacionDevolucion.items.length === 0) {
      setAviso({ tipo: "err", texto: "Seleccioná al menos un producto para devolver." });
      return;
    }
    setAviso(null);
    setConfirmarDevAbierto(true);
  }

  async function manejarDevolucion() {
    if (!detalle || devolviendo) return;
    if (evaluacionDevolucion.error) {
      setConfirmarDevAbierto(false);
      setAviso({ tipo: "err", texto: evaluacionDevolucion.error });
      return;
    }
    if (evaluacionDevolucion.items.length === 0) {
      setConfirmarDevAbierto(false);
      setAviso({ tipo: "err", texto: "Seleccioná al menos un producto para devolver." });
      return;
    }
    setDevolviendo(true);
    try {
      const dev = await registrarDevolucion({
        venta_id: detalle.id,
        items: evaluacionDevolucion.items,
        medio_pago_codigo: medioDev,
        repone_stock: reponeStock,
        motivo: motivoDev,
      });
      setConfirmarDevAbierto(false);
      emitirDatosActualizados();
      await abrirDetalle(detalle.id);
      await cargar();
      setAviso({
        tipo: "ok",
        texto: `Devolución #${dev.id} registrada por ${formatearCentavosEs(dev.reembolso_centavos)}.`,
      });
    } catch (err) {
      setConfirmarDevAbierto(false);
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar la devolución."),
      });
    } finally {
      setDevolviendo(false);
    }
  }

  const kpisVentas = useMemo<KpiItem[]>(() => {
    let validas = 0;
    let anuladas = 0;
    let totalVendido = 0;
    let totalDevuelto = 0;
    for (const v of ventas) {
      if (v.anulada) {
        anuladas += 1;
      } else {
        validas += 1;
        totalVendido += v.total_centavos;
      }
      totalDevuelto += v.devuelto_centavos;
    }
    return [
      {
        clave: "validas",
        etiqueta: "Ventas válidas",
        valor: String(validas),
        detalle: anuladas > 0 ? `${anuladas} anulada${anuladas === 1 ? "" : "s"}` : "Sin anulaciones",
        tono: "ok",
      },
      {
        clave: "vendido",
        etiqueta: "Total vendido",
        valor: formatearCentavosEs(totalVendido),
        detalle: "Sobre ventas válidas",
      },
      {
        clave: "devuelto",
        etiqueta: "Total devuelto",
        valor: formatearCentavosEs(totalDevuelto),
        detalle: "Reembolsos acumulados",
        tono: totalDevuelto > 0 ? "warn" : undefined,
      },
      {
        clave: "devs",
        etiqueta: "Devoluciones",
        valor: String(devoluciones.length),
        detalle: "Registros recientes",
      },
    ];
  }, [ventas, devoluciones.length]);

  const baseIdTabs = "ventas-seccion";

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Ventas y Devoluciones"
        subtitulo="Historial unificado, comprobantes 58/80/A4, ticket de cambio, anulación y devoluciones."
      />

      {!detalle && aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      <KpiStrip items={kpisVentas} etiqueta="Resumen de ventas y devoluciones" />

      <Tabs<TabVentas>
        baseId={baseIdTabs}
        conPanel
        ariaLabel="Secciones de ventas y devoluciones"
        activa={tab}
        onChange={setTab}
        tabs={[
          {
            id: "ventas",
            etiqueta: `Ventas (${ventasFiltradas.length})`,
            icono: <ReceiptText size={14} aria-hidden="true" />,
          },
          {
            id: "devoluciones",
            etiqueta: `Devoluciones (${devoluciones.length})`,
            icono: <RotateCcw size={14} aria-hidden="true" />,
          },
        ]}
      />

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "ventas")}
        labelledBy={obtenerIdTab(baseIdTabs, "ventas")}
        oculto={tab !== "ventas"}
      >
        <SeccionCard titulo="Historial de ventas" subtitulo="Filtrá por estado, medio de pago o rango de fechas.">
          {cargando ? (
            <Skeleton filas={6} />
          ) : (
            <>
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
                    className="campo-grow"
                    aria-label="Buscar ventas"
                    placeholder="Buscar por # ticket, cliente, medio o vendedor…"
                    value={filtroQ}
                    onChange={(e) => setFiltroQ(e.target.value)}
                  />
                }
                controlesAnchos={
                  <>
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
                    <DateRangePicker
                      desde={filtroDesde}
                      hasta={filtroHasta}
                      onChange={(d, h) => {
                        setFiltroDesde(d);
                        setFiltroHasta(h);
                      }}
                    />
                  </>
                }
              >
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
              </FiltrosColapsables>

              <TablaDatos
                ariaLabel="Listado de ventas"
                filas={ventasFiltradas}
                obtenerClave={(v) => v.id}
                vacio="Todavía no hay ventas registradas para este filtro."
                columnas={[
                  {
                    clave: "id",
                    titulo: "#",
                    tipo: "codigo",
                    nowrap: true,
                    render: (v) => `#${v.id}`,
                  },
                  {
                    clave: "fecha",
                    titulo: "Fecha",
                    tipo: "codigo",
                    nowrap: true,
                    render: (v) => v.fecha,
                  },
                  {
                    clave: "cliente",
                    titulo: "Cliente",
                    minAncho: "140px",
                    render: (v) => <span dir="auto">{v.cliente_nombre}</span>,
                  },
                  {
                    clave: "medios",
                    titulo: "Medios",
                    ocultarEnMovil: true,
                    render: (v) => v.medios_resumen,
                  },
                  {
                    clave: "total",
                    titulo: "Total",
                    tipo: "numero",
                    render: (v) => formatearCentavosEs(v.total_centavos),
                  },
                  {
                    clave: "devuelto",
                    titulo: "Devuelto",
                    tipo: "numero",
                    ocultarEnMovil: true,
                    render: (v) => formatearCentavosEs(v.devuelto_centavos),
                  },
                  {
                    clave: "estado",
                    titulo: "Estado",
                    tipo: "estado",
                    render: (v) => (
                      <BadgeEstado tono={v.anulada ? "err" : "ok"}>
                        {v.anulada ? "Anulada" : "Válida"}
                      </BadgeEstado>
                    ),
                  },
                  {
                    clave: "accion",
                    titulo: "Acción",
                    tipo: "acciones",
                    render: (v) => (
                      <div className="acciones-fila">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void abrirDetalle(v.id)}
                        >
                          Ver
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            </>
          )}
        </SeccionCard>
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "devoluciones")}
        labelledBy={obtenerIdTab(baseIdTabs, "devoluciones")}
        oculto={tab !== "devoluciones"}
      >
        <SeccionCard
          titulo={`Devoluciones recientes (${devoluciones.length})`}
          subtitulo="Reintegros registrados con impacto en stock y caja."
        >
          {cargando ? (
            <Skeleton filas={5} />
          ) : (
            <TablaDatos
              ariaLabel="Tabla de devoluciones"
              filas={devoluciones}
              obtenerClave={(d) => d.id}
              vacio="Sin devoluciones registradas."
              columnas={[
                { clave: "id", titulo: "#", tipo: "codigo", nowrap: true, render: (d) => `#${d.id}` },
                {
                  clave: "venta",
                  titulo: "Venta",
                  tipo: "codigo",
                  nowrap: true,
                  render: (d) => `#${d.venta_id}`,
                },
                {
                  clave: "fecha",
                  titulo: "Fecha",
                  tipo: "codigo",
                  nowrap: true,
                  render: (d) => d.fecha,
                },
                { clave: "medio", titulo: "Medio", ocultarEnMovil: true, render: (d) => d.medio_pago_nombre },
                {
                  clave: "cant",
                  titulo: "Cant.",
                  tipo: "numero",
                  render: (d) => formatearMilesimasEs(d.total_milli),
                },
                {
                  clave: "reembolso",
                  titulo: "Reembolso",
                  tipo: "numero",
                  render: (d) => formatearCentavosEs(d.reembolso_centavos),
                },
                { clave: "motivo", titulo: "Motivo", render: (d) => d.motivo || "—" },
              ]}
            />
          )}
        </SeccionCard>
      </TabPanel>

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
              <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
                {aviso.texto}
              </AvisoEnLinea>
            )}
            <div className="drawer-acciones-split">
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
                        {!detalle.anulada && itemFiscal.estado !== "emitido" && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={reintentandoId === itemFiscal.id}
                            onClick={() => {
                              if (reintentandoId !== null) return;
                              setReintentandoId(itemFiscal.id);
                              void reintentarItemArca(itemFiscal.id)
                                .then(() => {
                                  emitirDatosActualizados();
                                  setAviso({ tipo: "ok", texto: "Comprobante fiscal reenviado." });
                                  return cargar();
                                })
                                .catch((err) =>
                                  setAviso({
                                    tipo: "err",
                                    texto: extraerMensajeError(err, "No se pudo reintentar la emisión."),
                                  }),
                                )
                                .finally(() => setReintentandoId(null));
                            }}
                          >
                            {reintentandoId === itemFiscal.id ? "Reenviando…" : "Reintentar"}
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
              {!detalle.anulada && puedeAnular && (
                <button
                  type="button"
                  className="btn btn-sm btn-peligro"
                  onClick={() => setVentaAAnular(detalle)}
                >
                  <XCircle size={14} aria-hidden="true" />
                  <span>Anular venta</span>
                </button>
              )}
            </div>

            <div className="metric-grid" aria-label="Resumen económico del comprobante">
              <div className="metric-cell">
                <div className="metric-lbl">Subtotal / Descuento</div>
                <div className="metric-val metric-val-compacta">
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
                <div className="metric-val metric-val-compacta">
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
                <div className="metric-val metric-val-compacta">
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
                  ancho: "48px",
                  render: (it) => {
                    const disp = it.cantidad_milli - it.devuelto_milli;
                    return (
                      <input
                        type="checkbox"
                        disabled={disp <= 0 || detalle.anulada || !puedeDevolver}
                        checked={Boolean(seleccion[it.id])}
                        onChange={(e) => {
                          const marcado = e.target.checked;
                          setSeleccion((prev) => ({ ...prev, [it.id]: marcado }));
                          if (marcado) {
                            setCantidadesDev((prev) => ({
                              ...prev,
                              [it.id]: prev[it.id] ?? formatearMilesimasEs(disp),
                            }));
                          }
                        }}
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
                  tipo: "numero",
                  render: (it) => formatearMilesimasEs(it.cantidad_milli),
                },
                {
                  clave: "devuelto",
                  titulo: "Devuelto",
                  tipo: "numero",
                  render: (it) => formatearMilesimasEs(it.devuelto_milli),
                },
                ...(!detalle.anulada && puedeDevolver
                  ? [
                      {
                        clave: "cant_dev",
                        titulo: "Cant. a devolver",
                        tipo: "numero" as const,
                        ancho: "118px",
                        render: (it: (typeof detalle.items)[number]) => {
                          const disp = Math.max(0, it.cantidad_milli - it.devuelto_milli);
                          const marcado = Boolean(seleccion[it.id]) && disp > 0;
                          return (
                            <input
                              type="text"
                              inputMode="decimal"
                              className="mono"
                              disabled={!marcado}
                              aria-label={`Cantidad a devolver de ${it.nombre}`}
                              value={
                                marcado
                                  ? (cantidadesDev[it.id] ?? formatearMilesimasEs(disp))
                                  : ""
                              }
                              placeholder={disp > 0 ? formatearMilesimasEs(disp) : "0"}
                              onChange={(e) =>
                                setCantidadesDev((prev) => ({
                                  ...prev,
                                  [it.id]: e.target.value,
                                }))
                              }
                            />
                          );
                        },
                      },
                    ]
                  : []),
                {
                  clave: "precio",
                  titulo: "Precio unit.",
                  tipo: "numero",
                  render: (it) => formatearCentavosEs(it.precio_unit_centavos),
                },
                ...(puedeVerCosto
                  ? [
                      {
                        clave: "costo",
                        titulo: "Costo unit.",
                        tipo: "numero" as const,
                        render: (it: (typeof detalle.items)[number]) =>
                          it.costo_unit_centavos === null
                            ? "—"
                            : formatearCentavosEs(it.costo_unit_centavos),
                      },
                    ]
                  : []),
              ]}
            />

            {!detalle.anulada && puedeDevolver && (
              <div className="drawer-seccion">
                <h3 className="drawer-seccion-titulo">Devolución de productos seleccionados</h3>
                <div className="form-grid-3">
                  <div className="campo">
                    <label htmlFor="vta-dev-medio">Medio de reembolso</label>
                    <select
                      id="vta-dev-medio"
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
                  </div>
                  <div className="campo">
                    <label htmlFor="vta-dev-motivo">Motivo de devolución</label>
                    <input
                      id="vta-dev-motivo"
                      type="text"
                      placeholder="Motivo de devolución"
                      aria-label="Motivo de devolución"
                      value={motivoDev}
                      onChange={(e) => setMotivoDev(e.target.value)}
                    />
                  </div>
                  <label className="check-inline">
                    <input
                      type="checkbox"
                      checked={reponeStock}
                      onChange={(e) => setReponeStock(e.target.checked)}
                    />
                    <span>Reponer stock</span>
                  </label>
                </div>
                <div className="resumen-totales-fila">
                  <span className="texto-suave">Reembolso estimado (exacto)</span>
                  <strong className="mono">
                    {evaluacionDevolucion.error
                      ? "Revisar cantidad"
                      : formatearCentavosEs(evaluacionDevolucion.reembolsoCentavos)}
                  </strong>
                </div>
                {evaluacionDevolucion.error && (
                  <AvisoEnLinea tono="err">{evaluacionDevolucion.error}</AvisoEnLinea>
                )}
              </div>
            )}

            <div className="drawer-footer">
              <button type="button" className="btn" onClick={() => setDetalle(null)}>
                Cerrar
              </button>
              {!detalle.anulada && puedeDevolver && (
                <button
                  type="button"
                  className="btn btn-primario"
                  disabled={devolviendo}
                  onClick={solicitarDevolucion}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{devolviendo ? "Registrando…" : "Registrar devolución"}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </Drawer>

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
            <div className="modal-body qr-modal-centro">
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
        abierto={confirmarDevAbierto}
        peligroso={false}
        titulo={detalle ? `Confirmar devolución de venta #${detalle.id}` : "Confirmar devolución"}
        descripcion={`Se devolverán ${evaluacionDevolucion.items.length} ítem(s) por un reembolso estimado de ${formatearCentavosEs(evaluacionDevolucion.reembolsoCentavos)} mediante ${
          medios.find((m) => m.codigo === medioDev)?.nombre ?? medioDev
        }${reponeStock ? ", reponiendo stock" : ", sin reponer stock"}.`}
        etiquetaConfirmar="Confirmar devolución"
        etiquetaCancelar="Cancelar"
        procesando={devolviendo}
        onConfirmar={() => void manejarDevolucion()}
        onCancelar={() => setConfirmarDevAbierto(false)}
      />

      <DialogoConfirmacion
        abierto={ventaAAnular !== null}
        peligroso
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
