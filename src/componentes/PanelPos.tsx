import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { type DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalSupervisor } from "./ModalSupervisor";
import { ModalAltaRapidaPos } from "./pos/ModalAltaRapidaPos";
import { PosCatalogo } from "./pos/PosCatalogo";
import { PosFooterCobro } from "./pos/PosFooterCobro";
import { PosTicketHeader, PosTicketLineas } from "./pos/PosTicket";
import {
  aplicarListaPrecio,
  calcularBilletesRapidos,
  calcularCobroPos,
  centavosAInputEs,
  CLAVE_SESION_CARRITO_DEFAULT,
  crearColaSerializada,
  esCodigoCobroDigital,
  ESTADO_CARRITO_VACIO,
  formatearEtiquetaVariante,
  guardarPosLocal,
  leerPosLocal,
  LIMITE_CATALOGO_POS,
  quitarClaveDraft,
  type EstadoTurnoPos,
  type OrdenPos,
  type TramoPagoUi,
  type VistaPos,
} from "./pos/posCalculos";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { type FiltroActivoResumen } from "./ui/FiltrosBar";
import { ModalCobroDigital } from "./ui/ModalCobroDigital";
import {
  crearIntencionMercadopagoPoint,
  crearOrdenMercadopagoQr,
  generarQrCobro,
  type CobroDigital,
  type GeometriaQr,
} from "../lib/arca";
import { notificar, type TonoAviso } from "../lib/avisos";
import {
  listarAlicuotasIva,
  listarCategorias,
  listarListasPrecios,
  listarSeriesProducto,
  obtenerImagenDataUrl,
  obtenerProductoDetalle,
  resolverCodigoBarrasPos,
  type AlicuotaIva,
  type Categoria,
  type ListaPrecio,
  type SerieProducto,
  type VarianteProducto,
} from "../lib/catalogo";
import {
  crearColaFifoAsync,
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../lib/escanerHid";
import { suscribirLecturasMoviles, useConfigEscanerHid } from "../lib/escaner_movil";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearBpsEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "../lib/dinero";
import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import {
  emitirDatosActualizados,
  escribirVistaEnHash,
  EVENTO_DATOS_ACTUALIZADOS,
} from "../lib/navegacion";
import { imprimirVentaTicket, obtenerComprobanteVenta } from "../lib/reportes_impresion";
import { enEntornoTauri } from "../lib/tauri";
import { requiereIdentificacionConsumidorFinal } from "../lib/validacion";
import {
  aparcarCarrito,
  confirmarVenta,
  guardarCarritoActivo,
  guardarCliente,
  guardarPresupuesto,
  limpiarIdempotenciaVenta,
  listarClientes,
  listarDenominacionesEfectivo,
  listarMediosPago,
  listarProductosPos,
  obtenerCarritoYEsperas,
  obtenerTurnoActivo,
  prepararConversionPresupuesto,
  retomarCarrito,
  type CarritoEspera,
  type ClienteResumen,
  type DenominacionEfectivo,
  type LineaCarrito,
  type MedioPago,
  type ProductoPos,
  type TurnoCaja,
} from "../lib/transacciones";
import { calcularTotalLinea } from "../lib/dinero";

interface ToastPostVentaPendiente {
  tono: TonoAviso;
  texto: string;
}

/**
 * Punto de venta ergonómico `100dvh` con 2 columnas reales desde `960px`:
 * catálogo y tickets en espera a la izquierda; renglones editables, estado de caja
 * y footer fijo (`Total` y `Confirmar venta (F12)`) a la derecha.
 */
export function PanelPos() {
  const { perfil, moduloActivo, preferenciasUi, guardarPreferenciasUi } = usePerfil();
  const listasActivas = moduloActivo("mod_listas_precios");
  const combosActivos = moduloActivo("mod_combos_promos");
  const balanzaActiva = moduloActivo("mod_balanzas_ean13");
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const variantesActivas = moduloActivo("mod_variantes");
  const seriesActivas = moduloActivo("mod_series_garantia");
  const cuentasCorrientesActivas = moduloActivo("mod_cuentas_corrientes");
  const { puede } = useSesion();
  const puedeDescuento = puede("pos.discount");
  const puedeAltaRapida = puede("catalog.edit");
  const cfgHid = useConfigEscanerHid();
  const colaEscanerRef = useRef(crearColaFifoAsync());
  const colaGuardadoRef = useRef(crearColaSerializada());
  const seqCatalogoRef = useRef(0);
  const enTauri = enEntornoTauri();

  const [busqueda, setBusqueda] = useState("");
  const [vistaPos, setVistaPos] = useState<VistaPos>(() => {
    const pref = preferenciasUi.pos.vistaPos;
    if (pref === "todos" || pref === "favoritos") return pref;
    const local = leerPosLocal("mostrador_pos_vista");
    return local === "favoritos" ? "favoritos" : "todos";
  });
  const [categoriaFiltroId, setCategoriaFiltroId] = useState<string>("");
  const [ocultarSinStock, setOcultarSinStock] = useState<boolean>(() => {
    if (typeof preferenciasUi.pos.ocultarSinStock === "boolean") {
      return preferenciasUi.pos.ocultarSinStock;
    }
    const raw = leerPosLocal("mostrador_pos_ocultar_sin_stock");
    return raw === null ? true : raw === "1";
  });
  const [soloBajoStock, setSoloBajoStock] = useState(false);
  const [soloCombos, setSoloCombos] = useState(false);
  const [soloPesables, setSoloPesables] = useState(false);
  const [ordenPos, setOrdenPos] = useState<OrdenPos>(() => {
    const pref = preferenciasUi.pos.ordenPos;
    if (
      pref === "favoritos" ||
      pref === "nombre" ||
      pref === "precio_asc" ||
      pref === "precio_desc" ||
      pref === "stock_desc"
    ) {
      return pref;
    }
    const local = leerPosLocal("mostrador_pos_orden");
    if (
      local === "favoritos" ||
      local === "nombre" ||
      local === "precio_asc" ||
      local === "precio_desc" ||
      local === "stock_desc"
    ) {
      return local;
    }
    return "favoritos";
  });

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [alicuotasIva, setAlicuotasIva] = useState<AlicuotaIva[]>([]);
  const [denominaciones, setDenominaciones] = useState<DenominacionEfectivo[]>([]);
  const [productos, setProductos] = useState<ProductoPos[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [listasPrecios, setListasPrecios] = useState<ListaPrecio[]>([]);
  const [listaPrecioId, setListaPrecioId] = useState<number | null>(null);
  const [lineas, setLineas] = useState<LineaCarrito[]>([]);
  const [esperas, setEsperas] = useState<CarritoEspera[]>([]);
  const [descuentoTexto, setDescuentoTexto] = useState("0");
  const [clienteId, setClienteId] = useState<number | null>(null);
  const [nota, setNota] = useState("");
  const [presupuestoId, setPresupuestoId] = useState<number | null>(null);
  const [tramos, setTramos] = useState<TramoPagoUi[]>([
    { id: "p-1", codigo: "", montoTexto: "", cuotas: 1, referencia: "" },
  ]);
  const [abonadoTexto, setAbonadoTexto] = useState("");
  const [tokenAutorizacion, setTokenAutorizacion] = useState<string | null>(null);
  const [autorizadoPor, setAutorizadoPor] = useState<string | null>(null);
  const [modalSupAbierto, setModalSupAbierto] = useState(false);
  const [ultimaVenta, setUltimaVenta] = useState<DatosComprobante | null>(null);
  const [modalCompAbierto, setModalCompAbierto] = useState(false);
  const [cobroModal, setCobroModal] = useState<{
    titulo: string;
    monto: number;
    payload: string;
    geo: GeometriaQr | null;
    cobro: CobroDigital | null;
    tramoId?: string;
    tramoMixto?: boolean;
  } | null>(null);
  const [confirmarVaciar, setConfirmarVaciar] = useState(false);
  const [esperaABorrar, setEsperaABorrar] = useState<CarritoEspera | null>(null);
  const [notaAbierta, setNotaAbierta] = useState(false);
  const [cantidadesDraft, setCantidadesDraft] = useState<Record<string, string>>({});
  const [lineaFlashId, setLineaFlashId] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());
  const [variantesPorProducto, setVariantesPorProducto] = useState<
    Record<number, VarianteProducto[]>
  >({});
  const variantesPedidosRef = useRef<Set<number>>(new Set());
  const [seriesPorProducto, setSeriesPorProducto] = useState<Record<number, SerieProducto[]>>({});
  const seriesPedidosRef = useRef<Set<number>>(new Set());

  const [turnoActivo, setTurnoActivo] = useState<TurnoCaja | null>(null);
  const [estadoTurno, setEstadoTurno] = useState<EstadoTurnoPos>(() =>
    enTauri ? "cargando" : "desconocido",
  );
  const [altaCodigo, setAltaCodigo] = useState<string | null>(null);
  const [ventaToastPendiente, setVentaToastPendiente] = useState<ToastPostVentaPendiente | null>(
    null,
  );
  const [focoBusquedaPendiente, setFocoBusquedaPendiente] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const clienteRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const cobrarBtnRef = useRef<HTMLButtonElement>(null);
  const descTimerRef = useRef<number | null>(null);
  const notaTimerRef = useRef<number | null>(null);
  const notaLineaTimerRef = useRef<number | null>(null);
  const lineaFlashTimerRef = useRef<number | null>(null);
  const focoTimerRef = useRef<number | null>(null);
  const montadoRef = useRef(true);

  const [cobrando, setCobrando] = useState(false);
  const cobrandoRef = useRef(false);
  const [generandoCobro, setGenerandoCobro] = useState(false);
  const generandoCobroRef = useRef(false);
  const busquedaMontadaRef = useRef(false);
  const [vistaMovilPos, setVistaMovilPos] = useState<"catalogo" | "ticket">("catalogo");

  const lineasRef = useRef<LineaCarrito[]>(lineas);
  lineasRef.current = lineas;

  const claveSesion = turnoActivo ? `caja-${turnoActivo.caja_id}` : CLAVE_SESION_CARRITO_DEFAULT;

  const errorDescuento = useMemo(() => {
    const limpio = descuentoTexto.trim();
    if (!limpio) return null;
    const parsed = parsearBpsEs(limpio, false);
    if (parsed === null) return "Ingresá un porcentaje válido (ej. 10 o 5,5).";
    if (parsed > 10_000) return "El descuento no puede superar el 100%.";
    return null;
  }, [descuentoTexto]);

  const descuentoBps = useMemo(() => {
    const limpio = descuentoTexto.trim();
    if (!limpio) return 0;
    const parsed = parsearBpsEs(limpio, false);
    if (parsed === null || parsed > 10_000) return 0;
    return Math.max(0, parsed);
  }, [descuentoTexto]);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (descTimerRef.current !== null) window.clearTimeout(descTimerRef.current);
      if (notaTimerRef.current !== null) window.clearTimeout(notaTimerRef.current);
      if (notaLineaTimerRef.current !== null) window.clearTimeout(notaLineaTimerRef.current);
      if (lineaFlashTimerRef.current !== null) window.clearTimeout(lineaFlashTimerRef.current);
      if (focoTimerRef.current !== null) window.clearTimeout(focoTimerRef.current);
    };
  }, []);

  const irACaja = useCallback(() => {
    escribirVistaEnHash("caja");
  }, []);

  const persistirPrefPos = useCallback(
    (parche: {
      ocultarSinStock?: boolean;
      ordenPos?: OrdenPos;
      vistaPos?: VistaPos;
    }) => {
      if (enEntornoTauri()) {
        void guardarPreferenciasUi({ pos: { ...preferenciasUi.pos, ...parche } });
        return;
      }
      if (parche.ocultarSinStock !== undefined) {
        guardarPosLocal("mostrador_pos_ocultar_sin_stock", parche.ocultarSinStock ? "1" : "0");
      }
      if (parche.ordenPos !== undefined) {
        guardarPosLocal("mostrador_pos_orden", parche.ordenPos);
      }
      if (parche.vistaPos !== undefined) {
        guardarPosLocal("mostrador_pos_vista", parche.vistaPos);
      }
    },
    [guardarPreferenciasUi, preferenciasUi.pos],
  );

  // Sincroniza preferencias POS cuando llegan desde la base del usuario en Tauri.
  useEffect(() => {
    if (!enEntornoTauri()) return;
    if (typeof preferenciasUi.pos.ocultarSinStock === "boolean") {
      setOcultarSinStock(preferenciasUi.pos.ocultarSinStock);
    }
    const v = preferenciasUi.pos.vistaPos;
    if (v === "todos" || v === "favoritos") setVistaPos(v);
    const o = preferenciasUi.pos.ordenPos;
    if (
      o === "favoritos" ||
      o === "nombre" ||
      o === "precio_asc" ||
      o === "precio_desc" ||
      o === "stock_desc"
    ) {
      setOrdenPos(o);
    }
  }, [
    preferenciasUi.pos.ocultarSinStock,
    preferenciasUi.pos.vistaPos,
    preferenciasUi.pos.ordenPos,
  ]);

  const cargarThumbsDe = useCallback((prods: ProductoPos[]) => {
    for (const p of prods) {
      if (p.imagen_hash && !thumbsPedidosRef.current.has(p.imagen_hash)) {
        const h = p.imagen_hash;
        thumbsPedidosRef.current.add(h);
        void obtenerImagenDataUrl(h, "thumb")
          .then((url) => {
            if (url && montadoRef.current) setThumbs((prev) => ({ ...prev, [h]: url }));
          })
          .catch(() => {
            thumbsPedidosRef.current.delete(h);
          });
      }
    }
  }, []);

  const cargarTurno = useCallback(async () => {
    if (!enEntornoTauri()) {
      setTurnoActivo(null);
      setEstadoTurno("desconocido");
      return;
    }
    try {
      const turno = await obtenerTurnoActivo();
      if (!montadoRef.current) return;
      setTurnoActivo(turno);
      setEstadoTurno(turno?.abierto ? "abierta" : "cerrada");
    } catch {
      if (!montadoRef.current) return;
      setEstadoTurno("desconocido");
    }
  }, []);

  const cargarCatalogoPos = useCallback(
    async (q = busqueda, catIdStr = categoriaFiltroId, ocultar = ocultarSinStock) => {
      const seq = ++seqCatalogoRef.current;
      try {
        const cid = catIdStr ? Number(catIdStr) : null;
        const prods = await listarProductosPos(q, LIMITE_CATALOGO_POS, cid, ocultar);
        if (!montadoRef.current || seq !== seqCatalogoRef.current) return;
        setProductos(prods);
        cargarThumbsDe(prods);
      } catch (err) {
        if (!montadoRef.current || seq !== seqCatalogoRef.current) return;
        notificar({
          id: "pos-catalogo-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo cargar el catálogo."),
        });
      }
    },
    [busqueda, cargarThumbsDe, categoriaFiltroId, ocultarSinStock],
  );

  const ocultarSinStockInicialRef = useRef(ocultarSinStock);

  const cargarInicial = useCallback(async () => {
    const seq = ++seqCatalogoRef.current;
    try {
      const [prods, mps, clis, ce, lsts, cats, ivas, denoms, turnoRes] = await Promise.all([
        listarProductosPos("", LIMITE_CATALOGO_POS, null, ocultarSinStockInicialRef.current),
        listarMediosPago(true),
        listarClientes(),
        obtenerCarritoYEsperas(claveSesion),
        listarListasPrecios().catch(() => []),
        listarCategorias().catch(() => []),
        listarAlicuotasIva().catch(() => []),
        listarDenominacionesEfectivo().catch(() => []),
        enEntornoTauri()
          ? obtenerTurnoActivo()
              .then((t) => ({ ok: true as const, turno: t }))
              .catch(() => ({ ok: false as const, turno: null }))
          : Promise.resolve({ ok: false as const, turno: null }),
      ]);
      if (!montadoRef.current) return;
      if (seq === seqCatalogoRef.current) {
        setProductos(prods);
        cargarThumbsDe(prods);
      }
      const mpsOrdenados = [...mps].sort((a, b) => a.orden - b.orden);
      setMedios(mpsOrdenados);
      setClientes(clis);
      setListasPrecios(lsts);
      setCategorias(cats);
      setAlicuotasIva(ivas);
      setDenominaciones(denoms);
      if (enEntornoTauri()) {
        if (turnoRes.ok) {
          setTurnoActivo(turnoRes.turno);
          setEstadoTurno(turnoRes.turno?.abierto ? "abierta" : "cerrada");
        } else {
          setEstadoTurno("desconocido");
        }
      }
      setLineas(ce.activo.lineas);
      lineasRef.current = ce.activo.lineas;
      setEsperas(ce.esperas);
      setDescuentoTexto(
        ce.activo.descuento_bps === 0
          ? "0"
          : formatearBpsEs(ce.activo.descuento_bps, 2).replace("%", ""),
      );
      setClienteId(ce.activo.cliente_id);
      setNota(ce.activo.nota);
      setPresupuestoId(ce.activo.presupuesto_origen_id);
      const primerMedio = mpsOrdenados.find((m) => m.activo) ?? mpsOrdenados[0];
      if (primerMedio) {
        const primerCodigo = primerMedio.codigo;
        setTramos((prev) =>
          prev.length === 1 && (!prev[0]?.codigo || !mpsOrdenados.some((m) => m.codigo === prev[0]?.codigo))
            ? [{ id: "p-1", codigo: primerCodigo, montoTexto: "", cuotas: 1, referencia: "" }]
            : prev,
        );
      }
    } catch (err) {
      notificar({
        id: "pos-carga-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo cargar el punto de venta."),
      });
    }
  }, [cargarThumbsDe, claveSesion]);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  // Refresca catálogo, turno y caches de variantes/series ante cambios externos.
  useEffect(() => {
    const alActualizar = () => {
      variantesPedidosRef.current.clear();
      seriesPedidosRef.current.clear();
      void cargarCatalogoPos(busqueda, categoriaFiltroId, ocultarSinStock);
      void cargarTurno();
    };
    window.addEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizar);
    return () => window.removeEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizar);
  }, [busqueda, cargarCatalogoPos, cargarTurno, categoriaFiltroId, ocultarSinStock]);

  // Búsqueda reactiva con debounce corto sin obligar a presionar Enter.
  useEffect(() => {
    if (!busquedaMontadaRef.current) {
      busquedaMontadaRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void cargarCatalogoPos(busqueda, categoriaFiltroId, ocultarSinStock);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [busqueda, cargarCatalogoPos, categoriaFiltroId, ocultarSinStock]);

  const solicitarVariantes = useCallback((productoId: number) => {
    if (!enEntornoTauri() || variantesPedidosRef.current.has(productoId)) return;
    variantesPedidosRef.current.add(productoId);
    void obtenerProductoDetalle(productoId)
      .then((det) => {
        if (!montadoRef.current) return;
        setVariantesPorProducto((prev) => ({ ...prev, [productoId]: det.variantes }));
      })
      .catch(() => {
        variantesPedidosRef.current.delete(productoId);
      });
  }, []);

  const solicitarSeries = useCallback((productoId: number) => {
    if (!enEntornoTauri() || seriesPedidosRef.current.has(productoId)) return;
    seriesPedidosRef.current.add(productoId);
    void listarSeriesProducto(productoId)
      .then((lista) => {
        if (!montadoRef.current) return;
        const disponibles = lista.filter((s) => s.estado === "disponible");
        setSeriesPorProducto((prev) => ({ ...prev, [productoId]: disponibles }));
      })
      .catch(() => {
        seriesPedidosRef.current.delete(productoId);
      });
  }, []);

  // Dispara el toast post-venta (con CTA "Imprimir (F10)") y foco a búsqueda solo sin modales abiertos.
  const hayModalAbierto =
    modalSupAbierto ||
    modalCompAbierto ||
    altaCodigo !== null ||
    cobroModal !== null ||
    confirmarVaciar ||
    esperaABorrar !== null;

  useEffect(() => {
    if (hayModalAbierto || !ventaToastPendiente) return;
    const pendiente = ventaToastPendiente;
    setVentaToastPendiente(null);
    notificar({
      id: "pos-venta-ok",
      tono: pendiente.tono,
      texto: pendiente.texto,
      accion: {
        etiqueta: "Imprimir (F10)",
        onClick: () => setModalCompAbierto(true),
      },
    });
    if (focoBusquedaPendiente) {
      setFocoBusquedaPendiente(false);
      if (focoTimerRef.current !== null) window.clearTimeout(focoTimerRef.current);
      focoTimerRef.current = window.setTimeout(() => {
        searchRef.current?.focus();
        focoTimerRef.current = null;
      }, 0);
    }
  }, [focoBusquedaPendiente, hayModalAbierto, ventaToastPendiente]);

  const productosPorId = useMemo(() => {
    const mapa = new Map<number, ProductoPos>();
    for (const p of productos) mapa.set(p.id, p);
    return mapa;
  }, [productos]);

  const cantidadEnTicketPorId = useMemo(() => {
    const mapa = new Map<number, number>();
    for (const l of lineas) {
      if (l.producto_id !== null) {
        mapa.set(l.producto_id, (mapa.get(l.producto_id) ?? 0) + l.cantidad_milli);
      }
    }
    return mapa;
  }, [lineas]);

  const stockRestanteDe = useCallback(
    (p: ProductoPos, lineasActuales: LineaCarrito[]): number | null => {
      if (p.permitir_stock_negativo || !p.controla_stock || p.es_combo) return null;
      const enTicket = lineasActuales.reduce(
        (acc, l) => (l.producto_id === p.id ? acc + l.cantidad_milli : acc),
        0,
      );
      return p.stock_milli - enTicket;
    },
    [],
  );

  const lineasConExcesoStock = useMemo(() => {
    const excedidas = new Map<string, number>();
    const acumulado = new Map<number, number>();
    for (const l of lineas) {
      if (l.producto_id === null) continue;
      const p = productosPorId.get(l.producto_id);
      const permitirNeg = p?.permitir_stock_negativo ?? l.permitir_stock_negativo ?? false;
      const controlaStk = p?.controla_stock ?? l.controla_stock ?? false;
      const esCombo = p?.es_combo ?? l.es_combo ?? false;
      const stockMax = p?.stock_milli ?? l.stock_milli;
      if (permitirNeg || !controlaStk || esCombo || stockMax === undefined) continue;
      const tot = (acumulado.get(l.producto_id) ?? 0) + l.cantidad_milli;
      acumulado.set(l.producto_id, tot);
      if (tot > stockMax) {
        excedidas.set(l.linea_id, Math.max(0, stockMax));
      }
    }
    return excedidas;
  }, [lineas, productosPorId]);

  const conteoPorCategoria = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of productos) {
      if (p.categoria_id != null) {
        m.set(p.categoria_id, (m.get(p.categoria_id) ?? 0) + 1);
      }
    }
    return m;
  }, [productos]);

  const opcionesCategorias = useMemo(
    () => [
      { valor: "", etiqueta: "Todas las categorías" },
      ...categorias.map((c) => {
        const cant = conteoPorCategoria.get(c.id);
        return {
          valor: String(c.id),
          etiqueta: c.nombre,
          etiquetaExtra: cant !== undefined ? String(cant) : undefined,
        };
      }),
    ],
    [categorias, conteoPorCategoria],
  );

  const productosVisibles = useMemo(() => {
    const filtrados = productos.filter((p) => {
      if (vistaPos === "favoritos" && !p.favorito) return false;
      if (categoriaFiltroId && String(p.categoria_id ?? "") !== categoriaFiltroId) return false;
      if (
        ocultarSinStock &&
        !p.permitir_stock_negativo &&
        p.controla_stock &&
        !p.es_combo &&
        p.stock_milli <= 0
      ) {
        return false;
      }
      if (soloBajoStock) {
        const min = p.stock_min_milli ?? 0;
        if (!p.controla_stock || p.es_combo || p.stock_milli <= 0 || min <= 0 || p.stock_milli > min) {
          return false;
        }
      }
      if (soloCombos && !p.es_combo) return false;
      if (soloPesables && !p.es_pesable) return false;
      return true;
    });
    const ordenados = [...filtrados];
    ordenados.sort((a, b) => {
      switch (ordenPos) {
        case "nombre":
          return a.nombre.localeCompare(b.nombre, "es-AR");
        case "precio_asc":
          return a.precio_centavos - b.precio_centavos;
        case "precio_desc":
          return b.precio_centavos - a.precio_centavos;
        case "stock_desc":
          return b.stock_milli - a.stock_milli;
        default:
          if (a.favorito !== b.favorito) return a.favorito ? -1 : 1;
          return a.nombre.localeCompare(b.nombre, "es-AR");
      }
    });
    return ordenados;
  }, [
    productos,
    vistaPos,
    categoriaFiltroId,
    ocultarSinStock,
    soloBajoStock,
    soloCombos,
    soloPesables,
    ordenPos,
  ]);

  const filtrosActivosPos = useMemo<FiltroActivoResumen[]>(() => {
    const lista: FiltroActivoResumen[] = [];
    if (vistaPos === "favoritos") {
      lista.push({
        clave: "vista",
        etiqueta: "Favoritos",
        onQuitar: () => {
          setVistaPos("todos");
          persistirPrefPos({ vistaPos: "todos" });
        },
      });
    }
    if (categoriaFiltroId) {
      const cat = categorias.find((c) => String(c.id) === categoriaFiltroId);
      lista.push({
        clave: "cat",
        etiqueta: cat ? cat.nombre : "Categoría",
        onQuitar: () => {
          setCategoriaFiltroId("");
          void cargarCatalogoPos(busqueda, "", ocultarSinStock);
        },
      });
    }
    if (soloBajoStock) {
      lista.push({ clave: "bajo", etiqueta: "Bajo stock", onQuitar: () => setSoloBajoStock(false) });
    }
    if (soloCombos) {
      lista.push({ clave: "combos", etiqueta: "Combos", onQuitar: () => setSoloCombos(false) });
    }
    if (soloPesables) {
      lista.push({
        clave: "pesables",
        etiqueta: "Pesables",
        onQuitar: () => setSoloPesables(false),
      });
    }
    if (!ocultarSinStock) {
      lista.push({
        clave: "ver_sin_stock",
        etiqueta: "Incluye sin stock",
        onQuitar: () => {
          setOcultarSinStock(true);
          persistirPrefPos({ ocultarSinStock: true });
          void cargarCatalogoPos(busqueda, categoriaFiltroId, true);
        },
      });
    }
    if (ordenPos !== "favoritos") {
      const labels: Record<Exclude<OrdenPos, "favoritos">, string> = {
        nombre: "Nombre A–Z",
        precio_asc: "Menor precio",
        precio_desc: "Mayor precio",
        stock_desc: "Mayor stock",
      };
      lista.push({
        clave: "orden",
        etiqueta: `Orden: ${labels[ordenPos]}`,
        onQuitar: () => {
          setOrdenPos("favoritos");
          persistirPrefPos({ ordenPos: "favoritos" });
        },
      });
    }
    return lista;
  }, [
    busqueda,
    cargarCatalogoPos,
    categoriaFiltroId,
    categorias,
    ocultarSinStock,
    ordenPos,
    persistirPrefPos,
    soloBajoStock,
    soloCombos,
    soloPesables,
    vistaPos,
  ]);

  function limpiarFiltrosPos() {
    setVistaPos("todos");
    setCategoriaFiltroId("");
    setSoloBajoStock(false);
    setSoloCombos(false);
    setSoloPesables(false);
    setOcultarSinStock(true);
    setOrdenPos("favoritos");
    persistirPrefPos({ vistaPos: "todos", ocultarSinStock: true, ordenPos: "favoritos" });
    void cargarCatalogoPos(busqueda, "", true);
  }

  const listaActiva = useMemo(
    () =>
      listasActivas && listaPrecioId !== null
        ? (listasPrecios.find((lp) => lp.id === listaPrecioId) ?? null)
        : null,
    [listasActivas, listaPrecioId, listasPrecios],
  );

  const lineasConLista = useMemo(
    () =>
      lineas.map((l) => {
        const base = l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
        const ajustado = aplicarListaPrecio(base, listaActiva);
        return ajustado === l.precio_unit_centavos
          ? l
          : { ...l, precio_unit_centavos: ajustado };
      }),
    [lineas, listaActiva],
  );

  const calculo = useMemo(
    () =>
      calcularCobroPos({
        lineas: lineasConLista,
        descuentoBps,
        tramos,
        medios,
      }),
    [descuentoBps, lineasConLista, medios, tramos],
  );

  const clienteSeleccionado = useMemo(
    () => clientes.find((c) => c.id === clienteId) ?? null,
    [clientes, clienteId],
  );
  const alertaRg5700 =
    arcaActiva &&
    requiereIdentificacionConsumidorFinal(calculo.totalNeto, clienteSeleccionado?.documento);
  const faltaClienteRequerido = calculo.requiereClientePorMedio && clienteId === null;

  const abonadoCentavos = useMemo(
    () => (abonadoTexto.trim() ? parsearCentavosEs(abonadoTexto) : null),
    [abonadoTexto],
  );

  const vueltoOFaltante = useMemo(() => {
    if (!calculo.hayEfectivo || calculo.montoEfectivo <= 0 || abonadoCentavos === null) {
      return null;
    }
    return abonadoCentavos - calculo.montoEfectivo;
  }, [abonadoCentavos, calculo.hayEfectivo, calculo.montoEfectivo]);

  const billetesRapidos = useMemo(
    () =>
      calculo.hayEfectivo
        ? calcularBilletesRapidos(calculo.montoEfectivo, denominaciones)
        : [],
    [calculo.hayEfectivo, calculo.montoEfectivo, denominaciones],
  );

  const persistir = useCallback(
    async (
      nuevasLineas: LineaCarrito[],
      descBps = descuentoBps,
      cli = clienteId,
      n = nota,
      presId = presupuestoId,
    ) => {
      limpiarIdempotenciaVenta(claveSesion);
      lineasRef.current = nuevasLineas;
      setLineas(nuevasLineas);
      const snapshot = {
        lineas: nuevasLineas,
        descuento_bps: descBps,
        cliente_id: cli,
        nota: n,
        presupuesto_origen_id: presId,
      };
      await colaGuardadoRef.current.encolar(async () => {
        try {
          await guardarCarritoActivo(snapshot, claveSesion);
        } catch (err) {
          if (!montadoRef.current) return;
          notificar({
            id: "pos-guardar-ticket-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo guardar el ticket."),
          });
        }
      });
    },
    [claveSesion, clienteId, descuentoBps, nota, presupuestoId],
  );

  async function agregarProducto(p: ProductoPos) {
    const actuales = lineasRef.current;
    const restante = stockRestanteDe(p, actuales);
    if (restante !== null) {
      if (p.stock_milli <= 0) {
        reproducirBeepEscaner("error");
        notificar({
          id: "pos-sin-stock",
          tono: "error",
          texto: `Sin stock disponible de “${p.nombre}”.`,
        });
        return;
      }
      if (restante <= 0) {
        reproducirBeepEscaner("error");
        notificar({
          id: "pos-tope-stock",
          tono: "aviso",
          texto: `Ya agregaste todo el stock disponible de “${p.nombre}” (${formatearMilesimasEs(p.stock_milli)} ${p.unidad}).`,
        });
        return;
      }
    }
    const delta = restante !== null && restante < p.paso_milli ? restante : p.paso_milli;
    const existente = actuales.find((l) => l.producto_id === p.id && !l.variante_id);
    if (existente) {
      setCantidadesDraft((prev) =>
        existente.linea_id in prev ? quitarClaveDraft(prev, existente.linea_id) : prev,
      );
    }
    const nuevas = existente
      ? actuales.map((l) =>
          l.linea_id === existente.linea_id
            ? {
                ...l,
                cantidad_milli: l.cantidad_milli + delta,
                permite_decimales: p.permite_decimales,
                paso_milli: p.paso_milli,
                stock_milli: p.stock_milli,
                controla_stock: p.controla_stock,
                es_combo: p.es_combo,
                permitir_stock_negativo: p.permitir_stock_negativo,
              }
            : l,
        )
      : [
          ...actuales,
          {
            linea_id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            producto_id: p.id,
            sku: p.sku,
            nombre: p.nombre,
            variante: p.variante,
            unidad: p.unidad,
            cantidad_milli: delta,
            precio_unit_centavos: p.precio_centavos,
            precio_orig_centavos: p.precio_centavos,
            costo_unit_centavos: p.costo_centavos,
            alicuota_iva_bps: p.alicuota_iva_bps,
            nota: "",
            permite_decimales: p.permite_decimales,
            paso_milli: p.paso_milli,
            stock_milli: p.stock_milli,
            controla_stock: p.controla_stock,
            es_combo: p.es_combo,
            permitir_stock_negativo: p.permitir_stock_negativo,
          },
        ];
    if (restante !== null && delta < p.paso_milli) {
      notificar({
        id: "pos-ultimo-stock",
        tono: "aviso",
        texto: `Se agregó el último stock disponible de “${p.nombre}” (${formatearMilesimasEs(delta)} ${p.unidad}).`,
      });
    }
    await persistir(nuevas);
  }

  function cambiarCantidadLinea(lineaId: string, deltaMilli: number) {
    setCantidadesDraft((prev) => (lineaId in prev ? quitarClaveDraft(prev, lineaId) : prev));
    const linea = lineasRef.current.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    let deltaEfectivo = deltaMilli;
    if (deltaMilli > 0 && linea.producto_id !== null) {
      const prod = productosPorId.get(linea.producto_id);
      const permitirNeg = prod?.permitir_stock_negativo ?? linea.permitir_stock_negativo ?? false;
      const controlaStk = prod?.controla_stock ?? linea.controla_stock ?? false;
      const esCombo = prod?.es_combo ?? linea.es_combo ?? false;
      const stockTotal = prod?.stock_milli ?? linea.stock_milli;
      if (!permitirNeg && controlaStk && !esCombo && stockTotal !== undefined) {
        const enTicket = lineasRef.current.reduce(
          (acc, l) => (l.producto_id === linea.producto_id ? acc + l.cantidad_milli : acc),
          0,
        );
        const restante = stockTotal - enTicket;
        if (restante <= 0) {
          notificar({
            id: "pos-max-stock",
            tono: "aviso",
            texto: `Stock máximo alcanzado para “${linea.nombre}” (${formatearMilesimasEs(stockTotal)} ${linea.unidad}).`,
          });
          return;
        }
        if (deltaMilli > restante) {
          deltaEfectivo = restante;
          notificar({
            id: "pos-ajuste-stock",
            tono: "aviso",
            texto: `Ajustado al stock disponible de “${linea.nombre}” (${formatearMilesimasEs(stockTotal)} ${linea.unidad}).`,
          });
        }
      }
    }
    const nuevas = lineasRef.current
      .map((l) =>
        l.linea_id === lineaId ? { ...l, cantidad_milli: l.cantidad_milli + deltaEfectivo } : l,
      )
      .filter((l) => l.cantidad_milli > 0);
    void persistir(nuevas);
  }

  function fijarCantidadLinea(lineaId: string, entradaTexto: string) {
    setCantidadesDraft((prev) => quitarClaveDraft(prev, lineaId));
    const linea = lineasRef.current.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    const prod = linea.producto_id !== null ? productosPorId.get(linea.producto_id) : undefined;
    const cantMilli = parsearMilesimas(entradaTexto, false);
    if (cantMilli === null) {
      notificar({
        id: "pos-cant-invalida",
        tono: "error",
        texto: "Ingresá una cantidad válida mayor a cero.",
      });
      return;
    }
    const permiteDecimales = prod?.permite_decimales ?? linea.permite_decimales ?? false;
    if (!permiteDecimales && cantMilli % 1000 !== 0) {
      notificar({
        id: "pos-solo-enteros",
        tono: "error",
        texto: `“${linea.nombre}” solo admite unidades enteras.`,
      });
      return;
    }
    let cantFinal = cantMilli;
    const permitirNeg = prod?.permitir_stock_negativo ?? linea.permitir_stock_negativo ?? false;
    const controlaStk = prod?.controla_stock ?? linea.controla_stock ?? false;
    const esCombo = prod?.es_combo ?? linea.es_combo ?? false;
    const stockTotal = prod?.stock_milli ?? linea.stock_milli;
    if (!permitirNeg && controlaStk && !esCombo && stockTotal !== undefined) {
      const otras = lineasRef.current.reduce(
        (acc, l) =>
          l.linea_id !== lineaId && l.producto_id === linea.producto_id
            ? acc + l.cantidad_milli
            : acc,
        0,
      );
      const maxDisponible = Math.max(0, stockTotal - otras);
      if (maxDisponible <= 0) {
        notificar({
          id: "pos-sin-stock",
          tono: "error",
          texto: `Sin stock disponible para “${linea.nombre}”.`,
        });
        return;
      }
      if (cantFinal > maxDisponible) {
        cantFinal = maxDisponible;
        notificar({
          id: "pos-ajuste-stock",
          tono: "aviso",
          texto: `Cantidad ajustada al stock disponible de “${linea.nombre}” (${formatearMilesimasEs(maxDisponible)} ${linea.unidad}).`,
        });
      }
    }
    if (cantFinal === linea.cantidad_milli) return;
    const nuevas = lineasRef.current.map((l) =>
      l.linea_id === lineaId ? { ...l, cantidad_milli: cantFinal } : l,
    );
    void persistir(nuevas);
  }

  function ajustarLineaAStock(lineaId: string, maxMilli: number) {
    setCantidadesDraft((prev) => (lineaId in prev ? quitarClaveDraft(prev, lineaId) : prev));
    const nuevas =
      maxMilli <= 0
        ? lineasRef.current.filter((l) => l.linea_id !== lineaId)
        : lineasRef.current.map((l) =>
            l.linea_id === lineaId ? { ...l, cantidad_milli: maxMilli } : l,
          );
    void persistir(nuevas);
  }

  function cambiarNotaLinea(lineaId: string, notaNueva: string) {
    limpiarIdempotenciaVenta(claveSesion);
    const nuevas = lineasRef.current.map((l) =>
      l.linea_id === lineaId ? { ...l, nota: notaNueva } : l,
    );
    lineasRef.current = nuevas;
    setLineas(nuevas);
    if (notaLineaTimerRef.current !== null) window.clearTimeout(notaLineaTimerRef.current);
    notaLineaTimerRef.current = window.setTimeout(() => {
      notaLineaTimerRef.current = null;
      void persistir(lineasRef.current);
    }, 300);
  }

  function seleccionarVarianteLinea(lineaId: string, variante: VarianteProducto | null) {
    const actuales = lineasRef.current;
    const linea = actuales.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    const prod = linea.producto_id !== null ? productosPorId.get(linea.producto_id) : undefined;
    const precioBase = prod?.precio_centavos ?? linea.precio_orig_centavos;
    const precioConVar = variante
      ? Math.max(0, precioBase + variante.precio_extra_centavos)
      : precioBase;
    const etiquetaVar = variante
      ? formatearEtiquetaVariante(variante.atributos_json, variante.sku_variante)
      : (prod?.variante ?? "");
    const nuevas = actuales.map((l) =>
      l.linea_id === lineaId
        ? {
            ...l,
            variante_id: variante?.id ?? null,
            variante: etiquetaVar,
            precio_orig_centavos: precioConVar,
            precio_unit_centavos: precioConVar,
            stock_milli: variante ? variante.stock_milli : (prod?.stock_milli ?? l.stock_milli),
          }
        : l,
    );
    void persistir(nuevas);
  }

  const procesarCodigoEscaneado = useCallback(
    async (raw: string) => {
      if (!enEntornoTauri()) return;
      if (estadoTurno === "cerrada") {
        notificar({
          id: "pos-turno-cerrado-aviso",
          tono: "aviso",
          texto: "Caja cerrada: abrí un turno en Caja antes de cobrar.",
          accion: { etiqueta: "Abrir caja", onClick: irACaja },
        });
      }
      const parsed = parsearCodigoEscaner(raw);
      if (parsed.tipo === "presupuesto") {
        try {
          const carrito = await prepararConversionPresupuesto(parsed.id, false, false);
          await colaGuardadoRef.current.encolar(() => guardarCarritoActivo(carrito, claveSesion));
          setListaPrecioId(null);
          setTokenAutorizacion(null);
          setAutorizadoPor(null);
          setAbonadoTexto("");
          setCantidadesDraft({});
          await cargarInicial();
          reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
          notificar({
            id: "pos-presupuesto-cargado",
            tono: "exito",
            texto: `Presupuesto #${parsed.id} cargado en el ticket.`,
          });
        } catch (err) {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          notificar({
            id: "pos-presupuesto-error",
            tono: "error",
            texto: extraerMensajeError(err, `No se pudo cargar el presupuesto #${parsed.id}.`),
          });
        }
        return;
      }
      if (parsed.tipo === "venta") {
        reproducirBeepEscaner("warn", cfgHid.sonido_habilitado);
        notificar({
          id: "pos-ticket-detectado",
          tono: "info",
          texto: `Ticket #${parsed.id} detectado. Abrilo desde la sección Ventas.`,
        });
        return;
      }
      if (parsed.tipo === "qr_arca") {
        reproducirBeepEscaner("warn", cfgHid.sonido_habilitado);
        const cuit = parsed.datos?.["cuit"];
        notificar({
          id: "pos-qr-arca",
          tono: "info",
          texto: cuit
            ? `QR fiscal ARCA leído (CUIT ${String(cuit)}).`
            : "QR fiscal ARCA detectado.",
        });
        return;
      }
      const codigo = parsed.tipo === "gs1" ? (parsed.gtin ?? parsed.raw) : parsed.codigo;
      try {
        const res = await resolverCodigoBarrasPos(codigo);
        if (!res) {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          if (puedeAltaRapida) {
            setAltaCodigo(codigo);
            notificar({
              id: "pos-codigo-no-encontrado",
              tono: "info",
              texto: `Código ${codigo} no encontrado. Podés crearlo ahora.`,
            });
          } else {
            notificar({
              id: "pos-codigo-no-encontrado",
              tono: "error",
              texto: `No se encontró un producto para el código “${codigo}”.`,
            });
          }
          return;
        }
        const actuales = lineasRef.current;
        const prodEnMemoria = productosPorId.get(res.producto_id);
        const permitirNeg =
          res.permitir_stock_negativo ?? prodEnMemoria?.permitir_stock_negativo ?? false;
        const controlaStk = res.controla_stock ?? prodEnMemoria?.controla_stock ?? true;
        const esCombo = res.es_combo ?? prodEnMemoria?.es_combo ?? false;
        const stockTotal = res.stock_milli ?? prodEnMemoria?.stock_milli ?? null;
        let cantidadSumar = res.cantidad_milli;
        let avisoStockBajo = false;
        if (!permitirNeg && controlaStk && !esCombo && stockTotal !== null) {
          const enTicket = actuales.reduce(
            (acc, l) => (l.producto_id === res.producto_id ? acc + l.cantidad_milli : acc),
            0,
          );
          const restante = stockTotal - enTicket;
          if (restante <= 0) {
            reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
            notificar({
              id: "pos-sin-stock",
              tono: "error",
              texto:
                stockTotal <= 0
                  ? `Sin stock disponible de “${res.nombre}”.`
                  : `Ya agregaste todo el stock disponible de “${res.nombre}” (${formatearMilesimasEs(stockTotal)} ${res.unidad}).`,
            });
            return;
          }
          if (cantidadSumar > restante) {
            cantidadSumar = restante;
            avisoStockBajo = true;
            notificar({
              id: "pos-ultimo-stock",
              tono: "aviso",
              texto: `Se agregó el último stock disponible de “${res.nombre}” (${formatearMilesimasEs(restante)} ${res.unidad}).`,
            });
          } else if (
            prodEnMemoria &&
            (prodEnMemoria.stock_min_milli ?? 0) > 0 &&
            restante - cantidadSumar <= (prodEnMemoria.stock_min_milli ?? 0)
          ) {
            avisoStockBajo = true;
          }
        }
        const existente = actuales.find((l) => l.producto_id === res.producto_id && !l.variante_id);
        const nuevaLineaId =
          existente?.linea_id ?? `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (existente) {
          setCantidadesDraft((prev) =>
            existente.linea_id in prev ? quitarClaveDraft(prev, existente.linea_id) : prev,
          );
        }
        const notaLinea =
          parsed.tipo === "gs1" && (parsed.lote || parsed.vencimiento)
            ? `Lote ${parsed.lote ?? "—"}${parsed.vencimiento ? ` · Vto ${parsed.vencimiento}` : ""}`
            : "";
        const nuevas: LineaCarrito[] = existente
          ? actuales.map((l) =>
              l.linea_id === existente.linea_id
                ? {
                    ...l,
                    cantidad_milli: l.cantidad_milli + cantidadSumar,
                    permite_decimales: prodEnMemoria?.permite_decimales ?? l.permite_decimales,
                    paso_milli: prodEnMemoria?.paso_milli ?? l.paso_milli,
                    stock_milli: stockTotal ?? l.stock_milli,
                    controla_stock: controlaStk,
                    es_combo: esCombo,
                    permitir_stock_negativo: permitirNeg,
                  }
                : l,
            )
          : [
              ...actuales,
              {
                linea_id: nuevaLineaId,
                producto_id: res.producto_id,
                sku: res.sku,
                nombre: res.nombre,
                variante: res.variante,
                unidad: res.unidad,
                cantidad_milli: cantidadSumar,
                precio_unit_centavos: res.precio_centavos,
                precio_orig_centavos: res.precio_centavos,
                costo_unit_centavos: res.costo_centavos,
                alicuota_iva_bps: res.alicuota_iva_bps,
                nota: notaLinea,
                permite_decimales: prodEnMemoria?.permite_decimales,
                paso_milli: prodEnMemoria?.paso_milli ?? res.cantidad_milli,
                stock_milli: stockTotal ?? undefined,
                controla_stock: controlaStk,
                es_combo: esCombo,
                permitir_stock_negativo: permitirNeg,
              },
            ];
        await persistir(nuevas);
        setLineaFlashId(nuevaLineaId);
        reproducirBeepEscaner(avisoStockBajo ? "warn" : "ok", cfgHid.sonido_habilitado);
        if (lineaFlashTimerRef.current !== null) {
          window.clearTimeout(lineaFlashTimerRef.current);
        }
        lineaFlashTimerRef.current = window.setTimeout(() => {
          setLineaFlashId(null);
          lineaFlashTimerRef.current = null;
        }, 900);
        notificar({
          id: "pos-codigo-agregado",
          tono: "exito",
          texto: `${res.nombre} (+${formatearMilesimasEs(cantidadSumar)} ${res.unidad})${notaLinea ? ` · ${notaLinea}` : ""}`,
        });
      } catch (err) {
        reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
        notificar({
          id: "pos-codigo-error",
          tono: "error",
          texto: extraerMensajeError(err, `Error al leer el código “${codigo}”.`),
        });
      }
    },
    [
      cargarInicial,
      cfgHid.sonido_habilitado,
      claveSesion,
      estadoTurno,
      irACaja,
      persistir,
      productosPorId,
      puedeAltaRapida,
    ],
  );

  const manejarCodigoEscaneado = useCallback(
    (codigo: string) => {
      void colaEscanerRef.current.encolar(() => procesarCodigoEscaneado(codigo));
    },
    [procesarCodigoEscaneado],
  );

  useEscanerHidGlobal(manejarCodigoEscaneado, {
    activo: true,
    prefijo: cfgHid.prefijo,
    sufijo: cfgHid.sufijo,
    terminador: cfgHid.terminador,
    maxIntervaloMs: cfgHid.tolerancia_ms,
    usarMapaUs: cfgHid.usar_mapa_us,
  });

  useEffect(
    () =>
      suscribirLecturasMoviles((lectura) => {
        if (lectura.modo === "pos_venta") {
          manejarCodigoEscaneado(lectura.codigo);
        }
      }),
    [manejarCodigoEscaneado],
  );

  async function manejarBuscar(ev: FormEvent) {
    ev.preventDefault();
    await cargarCatalogoPos(busqueda, categoriaFiltroId, ocultarSinStock);
  }

  const manejarGenerarCobroDigital = useCallback(
    async (tramoId: string) => {
      if (generandoCobroRef.current) return;
      if (enEntornoTauri() && estadoTurno === "cerrada") {
        notificar({
          id: "pos-cobro-caja-cerrada",
          tono: "error",
          texto: "Abrí un turno de caja antes de generar un cobro digital.",
          accion: { etiqueta: "Abrir caja", onClick: irACaja },
        });
        return;
      }
      const tramo = tramos.find((t) => t.id === tramoId && esCodigoCobroDigital(t.codigo));
      if (!tramo) return;

      const monto =
        tramos.length === 1 ? calculo.totalNeto : parsearCentavosEs(tramo.montoTexto);
      if (monto === null || monto <= 0) {
        notificar({
          id: "pos-cobro-monto-vacio",
          tono: "error",
          texto:
            tramos.length > 1
              ? "Ingresá un monto mayor a cero en el tramo digital antes de generar el cobro."
              : "El total debe ser mayor a cero para generar el cobro digital.",
        });
        return;
      }

      const ref = `POS-${Date.now()}`;
      generandoCobroRef.current = true;
      setGenerandoCobro(true);
      try {
        if (tramo.codigo.includes("point")) {
          const cobro = await crearIntencionMercadopagoPoint({
            monto_centavos: monto,
            referencia: ref,
            descripcion: "Venta en mostrador",
          });
          setCobroModal({
            titulo: "Cobro con Mercado Pago Point",
            monto,
            payload: cobro.qr_payload,
            geo: cobro.qr_geometria,
            cobro,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        } else if (tramo.codigo.includes("mercado") || tramo.codigo.includes("mp")) {
          const cobro = await crearOrdenMercadopagoQr({
            monto_centavos: monto,
            referencia: ref,
            descripcion: "Venta en mostrador",
          });
          setCobroModal({
            titulo: "Cobro con Mercado Pago QR",
            monto,
            payload: cobro.qr_payload,
            geo: cobro.qr_geometria,
            cobro,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        } else {
          const qr = await generarQrCobro(monto, ref);
          setCobroModal({
            titulo: "Cobro con QR Transferencias 3.0",
            monto,
            payload: qr.payload,
            geo: qr.qr_geometria,
            cobro: null,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        }
      } catch (err) {
        notificar({
          id: "pos-cobro-digital-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo generar el cobro digital."),
        });
      } finally {
        generandoCobroRef.current = false;
        setGenerandoCobro(false);
      }
    },
    [calculo.totalNeto, estadoTurno, irACaja, tramos],
  );

  const manejarCobrar = useCallback(async () => {
    if (cobrandoRef.current) return;
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-cobro",
        tono: "info",
        texto: "El cobro se confirma desde la aplicación de escritorio.",
      });
      return;
    }
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-ticket-vacio",
        tono: "error",
        texto: "Agregá al menos un producto al ticket.",
      });
      return;
    }
    if (lineasConExcesoStock.size > 0) {
      notificar({
        id: "pos-exceso-stock",
        tono: "error",
        texto: "Hay productos en el ticket que superan el stock disponible. Ajustalos antes de cobrar.",
      });
      return;
    }
    if (errorDescuento) {
      notificar({ id: "pos-error-desc", tono: "error", texto: errorDescuento });
      descRef.current?.focus();
      return;
    }
    if (calculo.pagoMixtoDescuadrado) {
      notificar({
        id: "pos-pago-descuadrado",
        tono: "error",
        texto: calculo.hayTramoInvalido
          ? "Revisá los importes de los medios de pago."
          : calculo.excedenteMulti > 0
            ? `Los pagos exceden el total por ${formatearCentavosEs(calculo.excedenteMulti)}.`
            : `Falta cubrir ${formatearCentavosEs(calculo.faltanteParaUltimoTramo)} en los medios de pago.`,
      });
      return;
    }
    if (faltaClienteRequerido) {
      notificar({
        id: "pos-requiere-cliente",
        tono: "error",
        texto: !cuentasCorrientesActivas
          ? "El módulo de Cuentas Corrientes está desactivado en Configuración."
          : "Seleccioná un cliente para cobrar con este medio de pago.",
      });
      clienteRef.current?.querySelector("input")?.focus();
      return;
    }
    if (
      calculo.hayEfectivo &&
      calculo.montoEfectivo > 0 &&
      abonadoCentavos !== null &&
      abonadoCentavos > 0 &&
      abonadoCentavos < calculo.montoEfectivo
    ) {
      notificar({
        id: "pos-efectivo-insuficiente",
        tono: "error",
        texto: "El efectivo abonado no cubre la porción en efectivo.",
      });
      return;
    }
    if (descuentoBps > 0 && !puedeDescuento && !tokenAutorizacion) {
      setModalSupAbierto(true);
      notificar({
        id: "pos-auth-desc",
        tono: "info",
        texto: "Necesitás autorización de un supervisor para aplicar el descuento.",
      });
      return;
    }

    if (descTimerRef.current !== null) {
      window.clearTimeout(descTimerRef.current);
      descTimerRef.current = null;
    }
    if (notaTimerRef.current !== null) {
      window.clearTimeout(notaTimerRef.current);
      notaTimerRef.current = null;
    }
    if (notaLineaTimerRef.current !== null) {
      window.clearTimeout(notaLineaTimerRef.current);
      notaLineaTimerRef.current = null;
    }

    const codigoPrincipal = tramos[0]?.codigo || medios[0]?.codigo || "";
    if (tramos.length === 1 && !codigoPrincipal) {
      notificar({
        id: "pos-sin-medio-pago",
        tono: "error",
        texto: "No hay medios de pago activos configurados.",
      });
      return;
    }
    const pagos =
      tramos.length === 1
        ? [
            {
              medio_pago_codigo: codigoPrincipal,
              monto_centavos: calculo.totalNeto,
              cuotas: tramos[0]?.cuotas ?? 1,
              referencia: tramos[0]?.referencia ?? "",
            },
          ]
        : tramos.map((t) => ({
            medio_pago_codigo: t.codigo,
            monto_centavos: parsearCentavosEs(t.montoTexto) ?? 0,
            cuotas: t.cuotas,
            referencia: t.referencia,
          }));
    const abonado = calculo.hayEfectivo ? (abonadoCentavos ?? 0) : 0;

    cobrandoRef.current = true;
    setCobrando(true);
    try {
      const venta = await confirmarVenta({
        items: lineasRef.current.map((l) => {
          const base = l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
          return {
            producto_id: l.producto_id,
            variante_id: l.variante_id ?? null,
            sku: l.sku,
            nombre: l.nombre,
            variante: l.variante,
            unidad: l.unidad,
            cantidad_milli: l.cantidad_milli,
            precio_unit_centavos: aplicarListaPrecio(base, listaActiva),
            costo_unit_centavos: l.costo_unit_centavos,
            alicuota_iva_bps: l.alicuota_iva_bps,
            nota: l.nota,
          };
        }),
        pagos,
        descuento_bps: descuentoBps,
        cliente_id: clienteId,
        lista_precio_id: listasActivas ? listaPrecioId : null,
        abonado_centavos: abonado,
        nota,
        presupuesto_origen_id: presupuestoId,
        clave_sesion_carrito: claveSesion,
        token_autorizacion: tokenAutorizacion,
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      setListaPrecioId(null);
      setCantidadesDraft({});
      setAbonadoTexto("");
      setNotaAbierta(false);
      setTramos([
        {
          id: "p-1",
          codigo: medios[0]?.codigo ?? "",
          montoTexto: "",
          cuotas: 1,
          referencia: "",
        },
      ]);
      try {
        const dto = await obtenerComprobanteVenta(venta.id);
        setUltimaVenta(comprobanteDtoADatos(dto, "venta"));
      } catch {
        setUltimaVenta(ventaAComprobante(venta, perfil, "venta"));
      }
      await cargarInicial();
      emitirDatosActualizados();
      setFocoBusquedaPendiente(true);
      setVentaToastPendiente(
        venta.advertencia_impresion
          ? {
              tono: "aviso",
              texto: `Venta #${venta.id} cobrada (${formatearCentavosEs(venta.total_centavos)}). Impresión: ${venta.advertencia_impresion}`,
            }
          : {
              tono: "exito",
              texto: `Venta #${venta.id} cobrada: ${formatearCentavosEs(venta.total_centavos)}`,
            },
      );
    } catch (err) {
      notificar({
        id: "pos-venta-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo confirmar la venta."),
        accion:
          estadoTurno === "cerrada" ? { etiqueta: "Abrir caja", onClick: irACaja } : undefined,
      });
    } finally {
      cobrandoRef.current = false;
      setCobrando(false);
    }
  }, [
    abonadoCentavos,
    calculo,
    cargarInicial,
    claveSesion,
    clienteId,
    cuentasCorrientesActivas,
    descuentoBps,
    errorDescuento,
    estadoTurno,
    faltaClienteRequerido,
    irACaja,
    lineasConExcesoStock,
    listaActiva,
    listaPrecioId,
    listasActivas,
    medios,
    nota,
    perfil,
    presupuestoId,
    puedeDescuento,
    tokenAutorizacion,
    tramos,
  ]);

  const manejarAparcar = useCallback(async () => {
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-espera-vacio",
        tono: "info",
        texto: "Agregá productos antes de dejar un ticket en espera.",
      });
      return;
    }
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-espera",
        tono: "info",
        texto: "Dejar tickets en espera está disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      const res = await aparcarCarrito(
        "",
        {
          lineas: lineasRef.current,
          descuento_bps: descuentoBps,
          cliente_id: clienteId,
          nota,
          presupuesto_origen_id: presupuestoId,
        },
        claveSesion,
      );
      lineasRef.current = res.activo.lineas;
      setLineas(res.activo.lineas);
      setEsperas(res.esperas);
      setDescuentoTexto(
        res.activo.descuento_bps === 0
          ? "0"
          : formatearBpsEs(res.activo.descuento_bps, 2).replace("%", ""),
      );
      setClienteId(res.activo.cliente_id);
      setNota(res.activo.nota);
      setNotaAbierta(false);
      setPresupuestoId(res.activo.presupuesto_origen_id);
      setListaPrecioId(null);
      setCantidadesDraft({});
      setAbonadoTexto("");
      limpiarIdempotenciaVenta(claveSesion);
      notificar({ id: "pos-espera-ok", tono: "exito", texto: "Ticket dejado en espera." });
    } catch (err) {
      notificar({
        id: "pos-espera-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo dejar el ticket en espera."),
      });
    }
  }, [claveSesion, clienteId, descuentoBps, nota, presupuestoId]);

  const manejarRetomarEspera = useCallback(
    async (esperaId: number) => {
      try {
        const res = await retomarCarrito(esperaId, claveSesion);
        lineasRef.current = res.activo.lineas;
        setLineas(res.activo.lineas);
        setEsperas(res.esperas);
        setDescuentoTexto(
          res.activo.descuento_bps === 0
            ? "0"
            : formatearBpsEs(res.activo.descuento_bps, 2).replace("%", ""),
        );
        setClienteId(res.activo.cliente_id);
        setNota(res.activo.nota);
        setNotaAbierta(Boolean(res.activo.nota.trim()));
        setPresupuestoId(res.activo.presupuesto_origen_id);
        setListaPrecioId(null);
        setCantidadesDraft({});
        setAbonadoTexto("");
        limpiarIdempotenciaVenta(claveSesion);
      } catch (err) {
        notificar({
          id: "pos-retomar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo retomar el ticket."),
        });
      }
    },
    [claveSesion],
  );

  // Descarta una espera usando comandos IPC existentes preservando el ticket activo sin pérdidas.
  const manejarDescartarEspera = useCallback(
    async (espera: CarritoEspera) => {
      try {
        const teniaActivo = lineasRef.current.length > 0;
        const idsPrevios = new Set(esperas.map((e) => e.id));
        const res1 = await retomarCarrito(espera.id, claveSesion);
        let resFinal = res1;

        await colaGuardadoRef.current.encolar(() =>
          guardarCarritoActivo(ESTADO_CARRITO_VACIO, claveSesion),
        );

        if (teniaActivo) {
          const autoEspera = res1.esperas.find((e) => !idsPrevios.has(e.id));
          if (autoEspera) {
            resFinal = await retomarCarrito(autoEspera.id, claveSesion);
          }
        } else {
          resFinal = { activo: ESTADO_CARRITO_VACIO, esperas: res1.esperas };
        }

        lineasRef.current = resFinal.activo.lineas;
        setLineas(resFinal.activo.lineas);
        setEsperas(resFinal.esperas);
        setDescuentoTexto(
          resFinal.activo.descuento_bps === 0
            ? "0"
            : formatearBpsEs(resFinal.activo.descuento_bps, 2).replace("%", ""),
        );
        setClienteId(resFinal.activo.cliente_id);
        setNota(resFinal.activo.nota);
        setNotaAbierta(Boolean(resFinal.activo.nota.trim()));
        setPresupuestoId(resFinal.activo.presupuesto_origen_id);
        setCantidadesDraft({});
        limpiarIdempotenciaVenta(claveSesion);
        notificar({
          id: "pos-espera-borrada",
          tono: "info",
          texto: `Ticket en espera “${espera.etiqueta}” descartado.`,
        });
      } catch (err) {
        notificar({
          id: "pos-espera-borrar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo descartar el ticket en espera."),
        });
      }
    },
    [claveSesion, esperas],
  );

  const manejarGuardarPresupuesto = useCallback(async () => {
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-presup-vacio",
        tono: "info",
        texto: "Agregá productos antes de guardar un presupuesto.",
      });
      return;
    }
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-presup",
        tono: "info",
        texto: "Guardar presupuestos está disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      await guardarPresupuesto({
        id: null,
        valido_dias: 7,
        cliente_id: clienteId,
        descuento_bps: descuentoBps,
        nota,
        token_autorizacion: tokenAutorizacion,
        items: lineasRef.current.map((l) => {
          const base = l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
          const precioUnit = aplicarListaPrecio(base, listaActiva);
          return {
            producto_id: l.producto_id,
            sku: l.sku,
            nombre: l.nombre,
            variante: l.variante,
            unidad: l.unidad,
            cantidad_milli: l.cantidad_milli,
            precio_unit_centavos: precioUnit,
            costo_unit_centavos: l.costo_unit_centavos,
            alicuota_iva_bps: l.alicuota_iva_bps,
            total_linea_centavos: calcularTotalLinea(precioUnit, l.cantidad_milli),
          };
        }),
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      emitirDatosActualizados();
      notificar({ id: "pos-presup-ok", tono: "exito", texto: "Presupuesto guardado." });
    } catch (err) {
      notificar({
        id: "pos-presup-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar el presupuesto."),
      });
    }
  }, [clienteId, descuentoBps, listaActiva, nota, tokenAutorizacion]);

  // Atajos del mostrador: F2, F4, F6, F8, F9, F10, F12
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (ev.key === "F2") {
        ev.preventDefault();
        searchRef.current?.focus();
      } else if (ev.key === "F4") {
        ev.preventDefault();
        clienteRef.current?.querySelector("input")?.focus();
      } else if (ev.key === "F6") {
        ev.preventDefault();
        void manejarAparcar();
      } else if (ev.key === "F8") {
        ev.preventDefault();
        if (!puedeDescuento && !tokenAutorizacion) {
          setModalSupAbierto(true);
        } else {
          descRef.current?.focus();
        }
      } else if (ev.key === "F9") {
        ev.preventDefault();
        void manejarGuardarPresupuesto();
      } else if (ev.key === "F10") {
        ev.preventDefault();
        if (ultimaVenta) {
          setModalCompAbierto(true);
        } else {
          notificar({
            id: "pos-sin-ticket",
            tono: "info",
            texto: "Todavía no hay un comprobante reciente para reimprimir.",
          });
        }
      } else if (ev.key === "F12") {
        ev.preventDefault();
        if (cobrandoRef.current) return;
        void manejarCobrar();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    manejarAparcar,
    manejarCobrar,
    manejarGuardarPresupuesto,
    puedeDescuento,
    tokenAutorizacion,
    ultimaVenta,
  ]);

  const opcionesClientes = useMemo(
    () =>
      clientes.map((c) => ({
        valor: String(c.id),
        etiqueta: c.nombre,
        subtexto: c.documento || undefined,
        etiquetaExtra: c.saldo_centavos > 0 ? formatearCentavosEs(c.saldo_centavos) : undefined,
      })),
    [clientes],
  );

  async function crearClienteRapido(nombreNuevo: string) {
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-cliente",
        tono: "info",
        texto: "Alta rápida de clientes disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      const creado = await guardarCliente({
        id: null,
        nombre: nombreNuevo,
        documento: "",
        condicion_iva: "consumidor_final",
        telefono: "",
        email: "",
        direccion: "",
        nota: "",
        limite_centavos: 0,
      });
      setClientes((prev) => [...prev, creado]);
      setClienteId(creado.id);
      void persistir(lineasRef.current, descuentoBps, creado.id, nota);
      notificar({
        id: "pos-cliente-creado",
        tono: "exito",
        texto: `Cliente “${creado.nombre}” creado.`,
      });
    } catch (err) {
      notificar({
        id: "pos-cliente-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo crear el cliente."),
      });
    }
  }

  return (
    <div className={`pos-shell movil-${vistaMovilPos}`}>
      <div className="pos-mobile-tabs" role="tablist" aria-label="Vista del punto de venta">
        <button
          type="button"
          role="tab"
          aria-selected={vistaMovilPos === "catalogo"}
          className={`btn btn-sm ${vistaMovilPos === "catalogo" ? "btn-primario" : ""}`}
          onClick={() => setVistaMovilPos("catalogo")}
        >
          Catálogo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={vistaMovilPos === "ticket"}
          className={`btn btn-sm ${vistaMovilPos === "ticket" ? "btn-primario" : ""}`}
          onClick={() => setVistaMovilPos("ticket")}
        >
          Ticket ({lineas.length})
        </button>
      </div>

      <PosCatalogo
        searchRef={searchRef}
        busqueda={busqueda}
        onBusquedaChange={setBusqueda}
        onBuscarSubmit={(e) => void manejarBuscar(e)}
        categoriaFiltroId={categoriaFiltroId}
        opcionesCategorias={opcionesCategorias}
        onCategoriaChange={(val) => {
          setCategoriaFiltroId(val);
          void cargarCatalogoPos(busqueda, val, ocultarSinStock);
        }}
        vistaPos={vistaPos}
        onVistaPosChange={(v) => {
          setVistaPos(v);
          persistirPrefPos({ vistaPos: v });
        }}
        ordenPos={ordenPos}
        onOrdenPosChange={(siguiente) => {
          setOrdenPos(siguiente);
          persistirPrefPos({ ordenPos: siguiente });
        }}
        ocultarSinStock={ocultarSinStock}
        onOcultarSinStockChange={(v) => {
          setOcultarSinStock(v);
          persistirPrefPos({ ocultarSinStock: v });
          void cargarCatalogoPos(busqueda, categoriaFiltroId, v);
        }}
        soloBajoStock={soloBajoStock}
        onSoloBajoStockChange={setSoloBajoStock}
        combosActivos={combosActivos}
        soloCombos={soloCombos}
        onSoloCombosChange={setSoloCombos}
        balanzaActiva={balanzaActiva}
        soloPesables={soloPesables}
        onSoloPesablesChange={setSoloPesables}
        filtrosActivosPos={filtrosActivosPos}
        onLimpiarFiltros={limpiarFiltrosPos}
        totalCatalogoCargado={productos.length}
        productosVisibles={productosVisibles}
        lineas={lineas}
        cantidadEnTicketPorId={cantidadEnTicketPorId}
        thumbs={thumbs}
        listaActiva={listaActiva}
        stockRestanteDe={stockRestanteDe}
        onAgregarProducto={(p) => void agregarProducto(p)}
        esperas={esperas}
        onRetomarEspera={(id) => void manejarRetomarEspera(id)}
        onSolicitarBorrarEspera={(es) => setEsperaABorrar(es)}
      />

      <section className="pos-der" aria-label="Ticket actual">
        <PosTicketHeader
          cantidadLineas={lineas.length}
          estadoTurno={estadoTurno}
          enTauri={enTauri}
          turnoId={turnoActivo?.id ?? null}
          notaAbierta={notaAbierta}
          tieneNota={Boolean(nota.trim())}
          puedeReimprimir={ultimaVenta !== null}
          onAbrirCaja={irACaja}
          onToggleNota={() => setNotaAbierta((v) => !v)}
          onVaciar={() => setConfirmarVaciar(true)}
          onAparcar={() => void manejarAparcar()}
          onGuardarPresupuesto={() => void manejarGuardarPresupuesto()}
          onReimprimir={() => setModalCompAbierto(true)}
        />

        <PosTicketLineas
          lineas={lineas}
          lineasConLista={lineasConLista}
          productosPorId={productosPorId}
          lineasConExcesoStock={lineasConExcesoStock}
          cantidadesDraft={cantidadesDraft}
          lineaFlashId={lineaFlashId}
          variantesActivas={variantesActivas}
          seriesActivas={seriesActivas}
          variantesPorProducto={variantesPorProducto}
          seriesPorProducto={seriesPorProducto}
          onSolicitarVariantes={solicitarVariantes}
          onSolicitarSeries={solicitarSeries}
          stockRestanteDe={stockRestanteDe}
          onCambiarCantidad={cambiarCantidadLinea}
          onDraftCantidadChange={(id, val) =>
            setCantidadesDraft((prev) => ({ ...prev, [id]: val }))
          }
          onFijarCantidad={fijarCantidadLinea}
          onDescartarDraftCantidad={(id) =>
            setCantidadesDraft((prev) => quitarClaveDraft(prev, id))
          }
          onAjustarAStock={ajustarLineaAStock}
          onEliminarLinea={(id) => {
            setCantidadesDraft((prev) => (id in prev ? quitarClaveDraft(prev, id) : prev));
            void persistir(lineasRef.current.filter((x) => x.linea_id !== id));
          }}
          onCambiarNotaLinea={cambiarNotaLinea}
          onSeleccionarVarianteLinea={seleccionarVarianteLinea}
        />

        <PosFooterCobro
          clienteRef={clienteRef}
          descRef={descRef}
          cobrarBtnRef={cobrarBtnRef}
          notaAbierta={notaAbierta}
          nota={nota}
          onNotaChange={(txt) => {
            limpiarIdempotenciaVenta(claveSesion);
            setNota(txt);
            if (notaTimerRef.current !== null) window.clearTimeout(notaTimerRef.current);
            notaTimerRef.current = window.setTimeout(() => {
              notaTimerRef.current = null;
              void persistir(lineasRef.current, descuentoBps, clienteId, txt);
            }, 300);
          }}
          onNotaBlur={() => {
            if (notaTimerRef.current !== null) {
              window.clearTimeout(notaTimerRef.current);
              notaTimerRef.current = null;
            }
            void persistir(lineasRef.current, descuentoBps, clienteId, nota);
          }}
          opcionesClientes={opcionesClientes}
          clienteId={clienteId}
          onCrearClienteRapido={(txt) => void crearClienteRapido(txt)}
          onClienteChange={(next) => {
            setClienteId(next);
            void persistir(lineasRef.current, descuentoBps, next, nota);
          }}
          descuentoTexto={descuentoTexto}
          puedeDescuento={puedeDescuento}
          tokenAutorizacion={tokenAutorizacion}
          autorizadoPor={autorizadoPor}
          errorDescuento={errorDescuento}
          onDescuentoChange={(txt) => {
            limpiarIdempotenciaVenta(claveSesion);
            setDescuentoTexto(txt);
            if (descTimerRef.current !== null) window.clearTimeout(descTimerRef.current);
            const limpio = txt.trim();
            const bps = limpio === "" ? 0 : parsearBpsEs(limpio, false);
            if (bps !== null && bps <= 10_000) {
              descTimerRef.current = window.setTimeout(() => {
                descTimerRef.current = null;
                void persistir(lineasRef.current, bps, clienteId, nota);
              }, 280);
            }
          }}
          onDescuentoBlur={() => {
            if (descTimerRef.current !== null) {
              window.clearTimeout(descTimerRef.current);
              descTimerRef.current = null;
            }
            const limpio = descuentoTexto.trim();
            const bps = limpio === "" ? 0 : parsearBpsEs(limpio, false);
            if (bps !== null && bps <= 10_000) {
              void persistir(lineasRef.current, bps, clienteId, nota);
            }
          }}
          onAbrirSupervisor={() => setModalSupAbierto(true)}
          listasActivas={listasActivas}
          listasPrecios={listasPrecios}
          listaPrecioId={listaPrecioId}
          onListaPrecioChange={(id) => {
            limpiarIdempotenciaVenta(claveSesion);
            setListaPrecioId(id);
          }}
          tramos={tramos}
          medios={medios}
          calculo={calculo}
          onCambiarCodigoTramo={(tramoId, codigo) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, codigo, cuotas: 1 } : x)),
            );
          }}
          onCambiarMontoTramo={(tramoId, montoTexto) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, montoTexto } : x)),
            );
          }}
          onCambiarCuotasTramo={(tramoId, cuotas) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => prev.map((x) => (x.id === tramoId ? { ...x, cuotas } : x)));
          }}
          onCambiarReferenciaTramo={(tramoId, referencia) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, referencia } : x)),
            );
          }}
          onEliminarTramo={(tramoId) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => prev.filter((x) => x.id !== tramoId));
          }}
          onAgregarTramo={() => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => [
              ...prev,
              {
                id: `p-${Date.now()}`,
                codigo: medios[1]?.codigo ?? medios[0]?.codigo ?? "qr",
                montoTexto: "",
                cuotas: 1,
                referencia: "",
              },
            ]);
          }}
          onCompletarResto={() => {
            const last = tramos[tramos.length - 1];
            if (!last || calculo.faltanteParaUltimoTramo <= 0) return;
            const actual = parsearCentavosEs(last.montoTexto) ?? 0;
            const nuevo = actual + calculo.faltanteParaUltimoTramo;
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === last.id ? { ...x, montoTexto: centavosAInputEs(nuevo) } : x)),
            );
          }}
          generandoCobro={generandoCobro}
          onGenerarCobroDigital={(tramoId) => void manejarGenerarCobroDigital(tramoId)}
          abonadoTexto={abonadoTexto}
          abonadoCentavos={abonadoCentavos}
          vueltoOFaltante={vueltoOFaltante}
          billetesRapidos={billetesRapidos}
          onAbonadoChange={(v) => {
            limpiarIdempotenciaVenta(claveSesion);
            setAbonadoTexto(v);
          }}
          alertaRg5700={alertaRg5700}
          faltaClienteRequerido={faltaClienteRequerido}
          cuentasCorrientesActivas={cuentasCorrientesActivas}
          enTauri={enTauri}
          estadoTurno={estadoTurno}
          onAbrirCaja={irACaja}
          cobrando={cobrando}
          hayExcesoStock={lineasConExcesoStock.size > 0}
          onCobrar={() => void manejarCobrar()}
        />
      </section>

      <div className="pos-mobile-bar">
        <div className="pos-flex-1-min0">
          <div className="pos-mobile-bar-etiqueta">Total ({lineas.length})</div>
          <div className="mono pos-mobile-bar-monto">
            {formatearCentavosEs(calculo.totalNeto)}
          </div>
        </div>
        {vistaMovilPos === "catalogo" ? (
          <button
            type="button"
            className="btn btn-primario btn-sm"
            onClick={() => setVistaMovilPos("ticket")}
          >
            Ver ticket / Cobrar
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primario btn-sm"
            disabled={
              cobrando ||
              lineasConExcesoStock.size > 0 ||
              lineas.length === 0 ||
              Boolean(errorDescuento) ||
              calculo.pagoMixtoDescuadrado ||
              faltaClienteRequerido
            }
            onClick={() => void manejarCobrar()}
          >
            {cobrando
              ? "Cobrando…"
              : errorDescuento
                ? "Revisar desc."
                : calculo.pagoMixtoDescuadrado
                  ? "Ajustar pagos"
                  : faltaClienteRequerido
                    ? "Elegir cliente"
                    : "Cobrar"}
          </button>
        )}
      </div>

      <ModalComprobante
        abierto={modalCompAbierto}
        datos={ultimaVenta}
        anchoInicial={perfil.ancho_ticket}
        titulo={ultimaVenta ? `Comprobante #${ultimaVenta.id}` : "Comprobante"}
        onCerrar={() => setModalCompAbierto(false)}
        onImprimirDirecto={
          enEntornoTauri() && ultimaVenta
            ? (ancho, esCambio) => imprimirVentaTicket(ultimaVenta.id, ancho, esCambio)
            : undefined
        }
      />

      <ModalAltaRapidaPos
        codigo={altaCodigo}
        categorias={categorias}
        alicuotasIva={alicuotasIva}
        onCerrar={() => setAltaCodigo(null)}
        onCreado={async (nuevoPos) => {
          setProductos((prev) => [nuevoPos, ...prev.filter((x) => x.id !== nuevoPos.id)]);
          await persistir([
            ...lineasRef.current,
            {
              linea_id: `ln-${Date.now()}`,
              producto_id: nuevoPos.id,
              sku: nuevoPos.sku,
              nombre: nuevoPos.nombre,
              variante: "",
              unidad: nuevoPos.unidad,
              cantidad_milli: 1000,
              precio_unit_centavos: nuevoPos.precio_centavos,
              precio_orig_centavos: nuevoPos.precio_centavos,
              costo_unit_centavos: nuevoPos.costo_centavos,
              alicuota_iva_bps: nuevoPos.alicuota_iva_bps,
              nota: "",
              permite_decimales: false,
              paso_milli: 1000,
              stock_milli: nuevoPos.stock_milli,
              controla_stock: nuevoPos.controla_stock,
              es_combo: nuevoPos.es_combo,
              permitir_stock_negativo: false,
            },
          ]);
          emitirDatosActualizados();
          notificar({
            id: "pos-alta-ok",
            tono: "exito",
            texto: `“${nuevoPos.nombre}” creado y sumado al ticket.`,
          });
        }}
      />

      <ModalCobroDigital
        abierto={cobroModal !== null}
        titulo={cobroModal?.titulo ?? "Cobro digital"}
        montoCentavos={cobroModal?.monto ?? 0}
        payload={cobroModal?.payload ?? ""}
        geometria={cobroModal?.geo ?? null}
        cobroInicial={cobroModal?.cobro ?? null}
        tramoMixto={cobroModal?.tramoMixto}
        onAprobado={(cobroAprobado) => {
          const tramoDestino = cobroModal?.tramoId;
          if (tramoDestino) {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) =>
                x.id === tramoDestino
                  ? {
                      ...x,
                      referencia: cobroAprobado.external_reference || String(cobroAprobado.id),
                    }
                  : x,
              ),
            );
          }
          notificar({
            id: "pos-cobro-aprobado",
            tono: "exito",
            texto: `Pago digital aprobado (${formatearCentavosEs(cobroAprobado.monto_centavos)}). Listo para confirmar la venta.`,
          });
          setCobroModal(null);
          if (focoTimerRef.current !== null) window.clearTimeout(focoTimerRef.current);
          focoTimerRef.current = window.setTimeout(() => {
            cobrarBtnRef.current?.focus();
            focoTimerRef.current = null;
          }, 0);
        }}
        onCerrar={() => setCobroModal(null)}
      />

      <DialogoConfirmacion
        abierto={confirmarVaciar}
        titulo="Vaciar ticket"
        descripcion={`Se quitarán ${lineas.length} ${lineas.length === 1 ? "producto" : "productos"} del ticket actual.`}
        etiquetaConfirmar="Vaciar ticket"
        peligroso
        onConfirmar={() => {
          setConfirmarVaciar(false);
          setDescuentoTexto("0");
          setClienteId(null);
          setListaPrecioId(null);
          setTokenAutorizacion(null);
          setAutorizadoPor(null);
          setNota("");
          setNotaAbierta(false);
          setPresupuestoId(null);
          setAbonadoTexto("");
          setCantidadesDraft({});
          void persistir([], 0, null, "", null);
          notificar({ id: "pos-ticket-vaciado", tono: "info", texto: "Ticket vaciado." });
        }}
        onCancelar={() => setConfirmarVaciar(false)}
      />

      <DialogoConfirmacion
        abierto={esperaABorrar !== null}
        titulo="Descartar ticket en espera"
        descripcion={
          esperaABorrar
            ? `Se eliminará “${esperaABorrar.etiqueta}” (${esperaABorrar.estado.lineas.length} ${esperaABorrar.estado.lineas.length === 1 ? "producto" : "productos"}).`
            : ""
        }
        etiquetaConfirmar="Descartar espera"
        peligroso
        onConfirmar={() => {
          const objetivo = esperaABorrar;
          setEsperaABorrar(null);
          if (objetivo) void manejarDescartarEspera(objetivo);
        }}
        onCancelar={() => setEsperaABorrar(null)}
      />

      <ModalSupervisor
        abierto={modalSupAbierto}
        permiso="pos.discount"
        titulo="Autorizar descuento"
        descripcion="Ingresá las credenciales de un supervisor para habilitar el descuento en este ticket."
        onAutorizado={(res) => {
          setTokenAutorizacion(res.token_autorizacion);
          setAutorizadoPor(res.supervisor_nombre);
          setModalSupAbierto(false);
          notificar({
            id: "pos-auth-ok",
            tono: "exito",
            texto: `Descuento autorizado por ${res.supervisor_nombre}.`,
          });
        }}
        onCerrar={() => setModalSupAbierto(false)}
      />
    </div>
  );
}
