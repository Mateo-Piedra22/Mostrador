import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Minus, Pause, Plus, Printer, ShieldCheck, ShoppingCart, StickyNote, Trash2, X } from "lucide-react";
import { MiniaturaProducto } from "./catalogo/SelectorImagenProducto";
import { type DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { ModalSupervisor } from "./ModalSupervisor";
import { BadgeEstado } from "./ui/BadgeEstado";
import { Combobox } from "./ui/Combobox";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { EmptyState } from "./ui/EmptyState";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { ModalCobroDigital } from "./ui/ModalCobroDigital";
import { MoneyInput } from "./ui/MoneyInput";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { useModalAccesible } from "./ui/useModalAccesible";
import {
  crearIntencionMercadopagoPoint,
  crearOrdenMercadopagoQr,
  generarQrCobro,
  type CobroDigital,
  type GeometriaQr,
} from "../lib/arca";
import { notificar } from "../lib/avisos";
import {
  guardarProducto,
  listarCategorias,
  listarListasPrecios,
  obtenerImagenDataUrl,
  resolverCodigoBarrasPos,
  type Categoria,
  type ListaPrecio,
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
  aplicarBpsHalfUp,
  calcularIvaIncluido,
  calcularTotalLinea,
  formatearBpsEs,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearBpsEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "../lib/dinero";
import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados, EVENTO_DATOS_ACTUALIZADOS } from "../lib/navegacion";
import { imprimirVentaTicket, obtenerComprobanteVenta } from "../lib/reportes_impresion";
import { truncarMedio } from "../lib/soporte";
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
  listarMediosPago,
  listarProductosPos,
  obtenerCarritoYEsperas,
  prepararConversionPresupuesto,
  retomarCarrito,
  type CarritoEspera,
  type ClienteResumen,
  type LineaCarrito,
  type MedioPago,
  type ProductoPos,
} from "../lib/transacciones";

interface TramoPagoUi {
  id: string;
  codigo: string;
  montoTexto: string;
  cuotas: number;
  referencia: string;
}

function quitarClaveDraft(
  mapa: Record<string, string>,
  clave: string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(mapa).filter(([k]) => k !== clave));
}

function aplicarListaPrecio(precioBase: number, lista: ListaPrecio | null): number {
  if (!lista || lista.ajuste_bps === 0) return precioBase;
  return Math.max(0, precioBase + aplicarBpsHalfUp(precioBase, lista.ajuste_bps));
}

function leerPosLocal(clave: string): string | null {
  try {
    return window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function guardarPosLocal(clave: string, valor: string): void {
  try {
    window.localStorage.setItem(clave, valor);
  } catch {
    // Ignorar errores de cuota/sandbox.
  }
}

/**
 * Punto de venta ergonómico `100dvh`:
 * izquierda con buscador `F2`, favoritos/categorías y grilla con miniaturas;
 * derecha con renglones editables en línea y footer fijo (`Total` y `Cobrar (F12)` siempre visibles).
 */
export function PanelPos() {
  const { perfil, moduloActivo, preferenciasUi, guardarPreferenciasUi } = usePerfil();
  const listasActivas = moduloActivo("mod_listas_precios");
  const combosActivos = moduloActivo("mod_combos_promos");
  const balanzaActiva = moduloActivo("mod_balanzas_ean13");
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeDescuento = puede("pos.discount");
  const puedeAltaRapida = puede("catalog.edit");
  const cfgHid = useConfigEscanerHid();
  const colaEscanerRef = useRef(crearColaFifoAsync());

  const [busqueda, setBusqueda] = useState("");
  const [vistaPos, setVistaPos] = useState<"todos" | "favoritos">(() => {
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
  const [ordenPos, setOrdenPos] = useState<
    "favoritos" | "nombre" | "precio_asc" | "precio_desc" | "stock_desc"
  >(() => {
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
    { id: "p-1", codigo: "efectivo", montoTexto: "", cuotas: 1, referencia: "" },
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
  } | null>(null);
  const [confirmarVaciar, setConfirmarVaciar] = useState(false);
  const [notaAbierta, setNotaAbierta] = useState(false);
  const [cantidadesDraft, setCantidadesDraft] = useState<Record<string, string>>({});
  const [lineaFlashId, setLineaFlashId] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());

  // Refs para atajos F2 / F4 / F8 y foco pos-cobro
  const searchRef = useRef<HTMLInputElement>(null);
  const clienteRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const cobrarBtnRef = useRef<HTMLButtonElement>(null);
  const descTimerRef = useRef<number | null>(null);
  const notaTimerRef = useRef<number | null>(null);
  const lineaFlashTimerRef = useRef<number | null>(null);
  const focoTimerRef = useRef<number | null>(null);
  const montadoRef = useRef(true);

  // Alta rápida cuando un código escaneado no existe
  const [altaCodigo, setAltaCodigo] = useState<string | null>(null);
  const [altaNombre, setAltaNombre] = useState("");
  const [altaPrecio, setAltaPrecio] = useState("");
  const [altaStock, setAltaStock] = useState("1");
  const altaDlgRef = useRef<HTMLDialogElement>(null);

  const [cobrando, setCobrando] = useState(false);
  const cobrandoRef = useRef(false);
  const [generandoCobro, setGenerandoCobro] = useState(false);
  const generandoCobroRef = useRef(false);
  const [creandoAlta, setCreandoAlta] = useState(false);
  const creandoAltaRef = useRef(false);
  const busquedaMontadaRef = useRef(false);
  const [vistaMovilPos, setVistaMovilPos] = useState<"catalogo" | "ticket">("catalogo");

  const lineasRef = useRef<LineaCarrito[]>(lineas);
  lineasRef.current = lineas;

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
      if (lineaFlashTimerRef.current !== null) window.clearTimeout(lineaFlashTimerRef.current);
      if (focoTimerRef.current !== null) window.clearTimeout(focoTimerRef.current);
    };
  }, []);

  const persistirPrefPos = useCallback(
    (parche: {
      ocultarSinStock?: boolean;
      ordenPos?: "favoritos" | "nombre" | "precio_asc" | "precio_desc" | "stock_desc";
      vistaPos?: "todos" | "favoritos";
    }) => {
      if (enEntornoTauri()) {
        void guardarPreferenciasUi({
          pos: { ...preferenciasUi.pos, ...parche },
        });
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
  }, [preferenciasUi.pos.ocultarSinStock, preferenciasUi.pos.vistaPos, preferenciasUi.pos.ordenPos]);

  const cargarCatalogoPos = useCallback(
    async (q = busqueda, catIdStr = categoriaFiltroId, ocultar = ocultarSinStock) => {
      try {
        const cid = catIdStr ? Number(catIdStr) : null;
        const prods = await listarProductosPos(q, 500, cid, ocultar);
        setProductos(prods);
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
      } catch (err) {
        notificar({
          id: "pos-catalogo-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo cargar el catálogo."),
        });
      }
    },
    [busqueda, categoriaFiltroId, ocultarSinStock],
  );

  const ocultarSinStockInicialRef = useRef(ocultarSinStock);

  const cargarInicial = useCallback(async () => {
    try {
      const [prods, mps, clis, ce, lsts, cats] = await Promise.all([
        listarProductosPos("", 500, null, ocultarSinStockInicialRef.current),
        listarMediosPago(true),
        listarClientes(),
        obtenerCarritoYEsperas("caja-1"),
        listarListasPrecios().catch(() => []),
        listarCategorias().catch(() => []),
      ]);
      setProductos(prods);
      setMedios(mps);
      setClientes(clis);
      setListasPrecios(lsts);
      setCategorias(cats);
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
      if (mps[0]) {
        const primerCodigo = mps[0].codigo;
        setTramos((prev) =>
          prev.length === 1 && !mps.some((m) => m.codigo === prev[0]?.codigo)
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
  }, []);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  // Refresca el catálogo ante cambios externos (ajuste de stock, compras, conteo móvil).
  useEffect(() => {
    const alActualizar = () => {
      void cargarCatalogoPos(busqueda, categoriaFiltroId, ocultarSinStock);
    };
    window.addEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizar);
    return () => window.removeEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizar);
  }, [busqueda, cargarCatalogoPos, categoriaFiltroId, ocultarSinStock]);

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
        const min = p.stock_min_milli && p.stock_min_milli > 0 ? p.stock_min_milli : 5000;
        if (!p.controla_stock || p.es_combo || p.stock_milli <= 0 || p.stock_milli > min) {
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
      lista.push({
        clave: "bajo",
        etiqueta: "Bajo stock",
        onQuitar: () => setSoloBajoStock(false),
      });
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
      const labels: Record<"nombre" | "precio_asc" | "precio_desc" | "stock_desc", string> = {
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

  const subtotal = useMemo(
    () =>
      lineasConLista.reduce(
        (acc, l) => acc + calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
        0,
      ),
    [lineasConLista],
  );
  const descuentoCentavos = useMemo(
    () => aplicarBpsHalfUp(subtotal, descuentoBps),
    [subtotal, descuentoBps],
  );
  const baseNeta = Math.max(0, subtotal - descuentoCentavos);

  const ajustePagoCentavos = useMemo(() => {
    if (tramos.length !== 1) return 0;
    const medio = medios.find((m) => m.codigo === tramos[0]?.codigo);
    if (!medio || medio.ajuste_bps === 0) return 0;
    return aplicarBpsHalfUp(baseNeta, medio.ajuste_bps);
  }, [tramos, medios, baseNeta]);

  const totalNeto = Math.max(0, baseNeta + ajustePagoCentavos);

  const ivaTotalEstimado = useMemo(
    () =>
      lineasConLista.reduce(
        (acc, l) =>
          acc +
          calcularIvaIncluido(
            calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
            l.alicuota_iva_bps,
          ),
        0,
      ),
    [lineasConLista],
  );

  const hayTramoInvalido = useMemo(() => {
    if (tramos.length <= 1) return false;
    return tramos.some((t) => {
      const txt = t.montoTexto.trim();
      return txt !== "" && parsearCentavosEs(txt) === null;
    });
  }, [tramos]);

  const sumaTramosMulti = useMemo(() => {
    if (tramos.length <= 1) return totalNeto;
    return tramos.reduce((acc, t) => acc + (parsearCentavosEs(t.montoTexto) ?? 0), 0);
  }, [tramos, totalNeto]);

  const diferenciaMulti = totalNeto - sumaTramosMulti;
  const faltanteMulti = Math.max(0, diferenciaMulti);
  const excedenteMulti = Math.max(0, -diferenciaMulti);
  const pagoMixtoDescuadrado =
    tramos.length > 1 && (hayTramoInvalido || diferenciaMulti !== 0);

  const clienteSeleccionado = useMemo(
    () => clientes.find((c) => c.id === clienteId) ?? null,
    [clientes, clienteId],
  );
  const alertaRg5700 =
    arcaActiva && requiereIdentificacionConsumidorFinal(totalNeto, clienteSeleccionado?.documento);

  const abonadoCentavos = useMemo(
    () => (abonadoTexto.trim() ? parsearCentavosEs(abonadoTexto) : null),
    [abonadoTexto],
  );

  const vueltoOFaltante = useMemo(() => {
    if (abonadoCentavos === null) return null;
    return abonadoCentavos - totalNeto;
  }, [abonadoCentavos, totalNeto]);

  const billetesRapidos = useMemo(() => {
    if (totalNeto <= 0) return [];
    const base = [100_000, 200_000, 500_000, 1_000_000, 2_000_000];
    const sugeridos = new Set<number>([totalNeto]);
    for (const step of [50_000, 100_000, 500_000, 1_000_000]) {
      const red = Math.ceil(totalNeto / step) * step;
      if (red > totalNeto) sugeridos.add(red);
    }
    for (const b of base) {
      if (b > totalNeto && sugeridos.size < 4) sugeridos.add(b);
    }
    return Array.from(sugeridos).sort((a, b) => a - b).slice(0, 4);
  }, [totalNeto]);

  const persistir = useCallback(
    async (
      nuevasLineas: LineaCarrito[],
      descBps = descuentoBps,
      cli = clienteId,
      n = nota,
      presId = presupuestoId,
    ) => {
      limpiarIdempotenciaVenta("caja-1");
      lineasRef.current = nuevasLineas;
      setLineas(nuevasLineas);
      try {
        await guardarCarritoActivo({
          lineas: nuevasLineas,
          descuento_bps: descBps,
          cliente_id: cli,
          nota: n,
          presupuesto_origen_id: presId,
        });
      } catch (err) {
        notificar({
          id: "pos-guardar-ticket-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo guardar el ticket."),
        });
      }
    },
    [descuentoBps, clienteId, nota, presupuestoId],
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
    const delta =
      restante !== null && restante < p.paso_milli ? restante : p.paso_milli;
    const existente = actuales.find((l) => l.producto_id === p.id);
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
          l.linea_id !== lineaId && l.producto_id === linea.producto_id ? acc + l.cantidad_milli : acc,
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
    const nuevas =
      maxMilli <= 0
        ? lineasRef.current.filter((l) => l.linea_id !== lineaId)
        : lineasRef.current.map((l) =>
            l.linea_id === lineaId ? { ...l, cantidad_milli: maxMilli } : l,
          );
    void persistir(nuevas);
  }

  const procesarCodigoEscaneado = useCallback(
    async (raw: string) => {
      if (!enEntornoTauri()) return;
      const parsed = parsearCodigoEscaner(raw);
      if (parsed.tipo === "presupuesto") {
        try {
          const carrito = await prepararConversionPresupuesto(parsed.id, false, false);
          await guardarCarritoActivo(carrito);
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
            setAltaNombre("");
            setAltaPrecio("");
            setAltaStock("1");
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
        const existente = actuales.find((l) => l.producto_id === res.producto_id);
        const nuevaLineaId =
          existente?.linea_id ?? `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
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
    [cargarInicial, cfgHid.sonido_habilitado, persistir, productosPorId, puedeAltaRapida],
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
    if (pagoMixtoDescuadrado) {
      notificar({
        id: "pos-pago-descuadrado",
        tono: "error",
        texto: hayTramoInvalido
          ? "Revisá los importes de los medios de pago."
          : excedenteMulti > 0
            ? `Los pagos exceden el total por ${formatearCentavosEs(excedenteMulti)}.`
            : `Falta cubrir ${formatearCentavosEs(faltanteMulti)} en los medios de pago.`,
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
    const pagos =
      tramos.length === 1
        ? [
            {
              medio_pago_codigo: tramos[0]?.codigo ?? "efectivo",
              monto_centavos: totalNeto,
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
    const abonado = abonadoCentavos ?? 0;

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
        clave_sesion_carrito: "caja-1",
        token_autorizacion: tokenAutorizacion,
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      try {
        const dto = await obtenerComprobanteVenta(venta.id);
        setUltimaVenta(comprobanteDtoADatos(dto, "venta"));
      } catch {
        setUltimaVenta(ventaAComprobante(venta, perfil, "venta"));
      }
      await cargarInicial();
      emitirDatosActualizados();
      setAbonadoTexto("");
      setTramos([
        {
          id: "p-1",
          codigo: medios[0]?.codigo ?? "efectivo",
          montoTexto: "",
          cuotas: 1,
          referencia: "",
        },
      ]);
      if (venta.advertencia_impresion) {
        notificar({
          id: "pos-venta-ok",
          tono: "aviso",
          texto: `Venta #${venta.id} cobrada (${formatearCentavosEs(venta.total_centavos)}). Impresión: ${venta.advertencia_impresion}`,
        });
      } else {
        notificar({
          id: "pos-venta-ok",
          tono: "exito",
          texto: `Venta #${venta.id} cobrada: ${formatearCentavosEs(venta.total_centavos)}`,
        });
      }
    } catch (err) {
      notificar({
        id: "pos-venta-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo confirmar la venta."),
      });
    } finally {
      cobrandoRef.current = false;
      setCobrando(false);
    }
  }, [
    abonadoCentavos,
    cargarInicial,
    clienteId,
    descuentoBps,
    errorDescuento,
    excedenteMulti,
    faltanteMulti,
    hayTramoInvalido,
    lineasConExcesoStock,
    listaActiva,
    listaPrecioId,
    listasActivas,
    medios,
    nota,
    pagoMixtoDescuadrado,
    perfil,
    presupuestoId,
    puedeDescuento,
    tokenAutorizacion,
    totalNeto,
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
      const res = await aparcarCarrito("", {
        lineas: lineasRef.current,
        descuento_bps: descuentoBps,
        cliente_id: clienteId,
        nota,
        presupuesto_origen_id: presupuestoId,
      });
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
      setCantidadesDraft({});
      setAbonadoTexto("");
      limpiarIdempotenciaVenta("caja-1");
      notificar({ id: "pos-espera-ok", tono: "exito", texto: "Ticket dejado en espera." });
    } catch (err) {
      notificar({
        id: "pos-espera-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo dejar el ticket en espera."),
      });
    }
  }, [clienteId, descuentoBps, nota, presupuestoId]);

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
        descRef.current?.focus();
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
  }, [manejarAparcar, manejarCobrar, manejarGuardarPresupuesto, ultimaVenta]);

  useEffect(() => {
    const dlg = altaDlgRef.current;
    if (!dlg) return;
    if (altaCodigo !== null && !dlg.open) dlg.showModal();
    if (altaCodigo === null && dlg.open) dlg.close();
  }, [altaCodigo]);

  useEffect(() => {
    const dlg = altaDlgRef.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto: altaCodigo !== null,
    contenedor: altaDlgRef,
    focoInicial: "#alta-rapida-nom",
    alEscape: creandoAlta ? undefined : () => setAltaCodigo(null),
  });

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
      {/* Selector móvil Catálogo / Ticket (< 1024px) */}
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

      {/* Columna izquierda: búsqueda, filtros agrupados colapsables y grilla scrollable */}
      <section className="pos-izq" aria-label="Catálogo de productos">
        <FiltrosColapsables
          ariaLabel="Filtros del catálogo de venta"
          claveStorage="mostrador_pos_filtros_abiertos"
          abiertoPorDefecto={false}
          filtrosActivos={filtrosActivosPos}
          onLimpiarTodo={limpiarFiltrosPos}
          buscador={
            <form
              onSubmit={(e) => void manejarBuscar(e)}
              className="acciones-fila"
              style={{ flexWrap: "nowrap", width: "100%" }}
            >
              <input
                ref={searchRef}
                type="search"
                data-scanner-ok="true"
                autoComplete="off"
                spellCheck={false}
                placeholder="Buscar producto, código o escanear… (F2)"
                aria-label="Buscar producto"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                style={{ flex: 1, minWidth: 0 }}
              />
              <button type="submit" className="btn btn-sm">
                Buscar
              </button>
            </form>
          }
        >
          <div className="campo">
            <label htmlFor="pos-filtro-cat">Categoría</label>
            <Combobox
              id="pos-filtro-cat"
              opciones={opcionesCategorias}
              valor={categoriaFiltroId}
              placeholder="Todas las categorías"
              onChange={(val) => {
                setCategoriaFiltroId(val);
                void cargarCatalogoPos(busqueda, val, ocultarSinStock);
              }}
            />
          </div>
          <div className="campo">
            <span>Vista rápida</span>
            <SegmentedControl
              ariaLabel="Vista de productos"
              valor={vistaPos}
              onChange={(v) => {
                setVistaPos(v);
                persistirPrefPos({ vistaPos: v });
              }}
              opciones={[
                { valor: "todos", etiqueta: "Todos" },
                { valor: "favoritos", etiqueta: "Favoritos" },
              ]}
            />
          </div>
          <Select
            id="pos-filtro-orden"
            etiqueta="Ordenar por"
            value={ordenPos}
            onChange={(e) => {
              const siguiente = e.target.value as
                | "favoritos"
                | "nombre"
                | "precio_asc"
                | "precio_desc"
                | "stock_desc";
              setOrdenPos(siguiente);
              persistirPrefPos({ ordenPos: siguiente });
            }}
            opciones={[
              { valor: "favoritos", etiqueta: "Favoritos primero" },
              { valor: "nombre", etiqueta: "Nombre (A–Z)" },
              { valor: "precio_asc", etiqueta: "Menor precio" },
              { valor: "precio_desc", etiqueta: "Mayor precio" },
              { valor: "stock_desc", etiqueta: "Mayor stock" },
            ]}
          />
          <Switch
            etiqueta="Ocultar sin stock"
            activo={ocultarSinStock}
            onChange={(v) => {
              setOcultarSinStock(v);
              persistirPrefPos({ ocultarSinStock: v });
              void cargarCatalogoPos(busqueda, categoriaFiltroId, v);
            }}
          />
          <Switch
            etiqueta="Solo bajo stock"
            activo={soloBajoStock}
            onChange={setSoloBajoStock}
          />
          {combosActivos && (
            <Switch etiqueta="Solo combos" activo={soloCombos} onChange={setSoloCombos} />
          )}
          {balanzaActiva && (
            <Switch
              etiqueta="Solo pesables"
              activo={soloPesables}
              onChange={setSoloPesables}
            />
          )}
        </FiltrosColapsables>

        <div className="pos-productos-scroll">
          {productosVisibles.length === 0 ? (
            <EmptyState
              icono={<ShoppingCart size={26} />}
              titulo="No hay productos para este filtro"
              descripcion="Probá cambiando la búsqueda o limpiando los filtros."
              accion={
                filtrosActivosPos.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={limpiarFiltrosPos}
                  >
                    Limpiar filtros
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="pos-productos-grid">
              {productosVisibles.map((p) => {
                const restante = stockRestanteDe(p, lineas);
                const sinStockInicial =
                  !p.permitir_stock_negativo &&
                  p.controla_stock &&
                  !p.es_combo &&
                  p.stock_milli <= 0;
                const agotadoEnTicket =
                  !sinStockInicial && restante !== null && restante <= 0;
                const bloqueado = sinStockInicial || agotadoEnTicket;
                const umbralBajo =
                  p.stock_min_milli && p.stock_min_milli > 0 ? p.stock_min_milli : 5000;
                const stockBajo =
                  !sinStockInicial &&
                  !agotadoEnTicket &&
                  p.controla_stock &&
                  !p.es_combo &&
                  (restante ?? p.stock_milli) <= umbralBajo;
                const enTicket = cantidadEnTicketPorId.get(p.id) ?? 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="pos-prod-card"
                    disabled={bloqueado}
                    aria-disabled={bloqueado}
                    title={
                      sinStockInicial
                        ? `${p.nombre}: sin stock disponible.`
                        : agotadoEnTicket
                          ? `${p.nombre}: ya agregaste todo el stock disponible (${formatearMilesimasEs(p.stock_milli)} ${p.unidad}).`
                          : p.nombre
                    }
                    onClick={() => void agregarProducto(p)}
                  >
                    <MiniaturaProducto
                      src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                      alt={p.imagen_alt || p.nombre}
                      nombre={p.nombre}
                      tamano={36}
                    />
                    <div className="pos-prod-body">
                      <div className="pos-prod-nombre" dir="auto" title={p.nombre}>
                        {p.nombre}
                      </div>
                      <div className="pos-prod-meta mono" title={p.sku}>
                        {truncarMedio(p.sku, 10)}
                        {p.controla_stock && !p.es_combo && !sinStockInicial
                          ? ` · ${formatearMilesimasEs(Math.max(0, restante ?? p.stock_milli))} ${p.unidad}`
                          : ""}
                      </div>
                      <div className="pos-prod-pie">
                        <strong className="mono pos-prod-precio">
                          {formatearCentavosEs(
                            aplicarListaPrecio(p.precio_centavos, listaActiva),
                          )}
                        </strong>
                        {sinStockInicial ? (
                          <span className="pos-stk-pill err">Sin stock</span>
                        ) : agotadoEnTicket ? (
                          <span className="pos-stk-pill warn">
                            Tope {formatearMilesimasEs(enTicket)}
                          </span>
                        ) : stockBajo ? (
                          <span className="pos-stk-pill warn">Bajo</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {esperas.length > 0 && (
          <div className="acciones-fila" style={{ paddingTop: 4, borderTop: "1px solid var(--line)" }}>
            <BadgeEstado tono="warn">En espera</BadgeEstado>
            {esperas.map((es) => (
              <button
                key={es.id}
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    const res = await retomarCarrito(es.id);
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
                    setCantidadesDraft({});
                    setAbonadoTexto("");
                    limpiarIdempotenciaVenta("caja-1");
                  } catch (err) {
                    notificar({
                      id: "pos-retomar-error",
                      tono: "error",
                      texto: extraerMensajeError(err, "No se pudo retomar el ticket."),
                    });
                  }
                }}
              >
                {es.etiqueta} ({es.estado.lineas.length})
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Columna derecha: renglones + footer sticky con Total y Cobrar (F12) */}
      <section className="pos-der" aria-label="Ticket actual">
        <div className="pos-ticket-head">
          <div className="acciones-fila" style={{ gap: 6 }}>
            <ShoppingCart size={16} aria-hidden="true" />
            <strong style={{ fontSize: "0.94rem" }}>Ticket ({lineas.length})</strong>
          </div>
          <div className="acciones-fila" style={{ gap: 4 }}>
            <button
              type="button"
              className={`btn btn-ghost btn-sm ${notaAbierta ? "btn-filtros-con-activos" : ""}`}
              title={nota.trim() ? `Nota: ${nota}` : "Agregar nota al ticket"}
              aria-expanded={notaAbierta}
              onClick={() => setNotaAbierta((v) => !v)}
            >
              <StickyNote size={14} aria-hidden="true" />
              <span>Nota</span>
              {nota.trim() && <span className="pos-nota-dot" aria-label="con nota" />}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Vaciar ticket"
              disabled={lineas.length === 0}
              onClick={() => setConfirmarVaciar(true)}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Vaciar</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Dejar en espera (F6)"
              onClick={() => void manejarAparcar()}
            >
              <Pause size={14} aria-hidden="true" />
              <span>Espera</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Guardar presupuesto (F9)"
              onClick={() => void manejarGuardarPresupuesto()}
            >
              <span>Presup.</span>
            </button>
            {ultimaVenta && (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Reimprimir último comprobante (F10)"
                title="Reimprimir último (F10)"
                onClick={() => setModalCompAbierto(true)}
              >
                <Printer size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="pos-ticket-scroll">
          {lineas.length === 0 ? (
            <EmptyState
              titulo="Ticket vacío"
              descripcion="Escaneá un código o tocá un producto para empezar."
            />
          ) : (
            lineasConLista.map((l) => {
              const subtotalLinea = calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli);
              const prod = l.producto_id !== null ? productosPorId.get(l.producto_id) : undefined;
              const restante = prod ? stockRestanteDe(prod, lineas) : null;
              const maxExcedido = lineasConExcesoStock.get(l.linea_id);
              const sinMasStock = restante !== null && restante <= 0;
              const paso = prod && prod.paso_milli > 0 ? prod.paso_milli : 1000;
              const labelRestar =
                paso === 1000
                  ? `Restar uno de ${l.nombre}`
                  : `Restar ${formatearMilesimasEs(paso)} ${l.unidad} de ${l.nombre}`;
              const labelSumar =
                paso === 1000
                  ? `Sumar uno de ${l.nombre}`
                  : `Sumar ${formatearMilesimasEs(paso)} ${l.unidad} de ${l.nombre}`;
              return (
                <div
                  key={l.linea_id}
                  className={`pos-linea-row ${lineaFlashId === l.linea_id ? "item-recien-agregado" : ""} ${maxExcedido !== undefined ? "con-error-stock" : ""}`}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{ fontWeight: 600, fontSize: "0.86rem", overflowWrap: "anywhere" }}
                      dir="auto"
                    >
                      {l.nombre}
                    </div>
                    <div className="mono" style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                      {formatearCentavosEs(l.precio_unit_centavos)} ×{" "}
                      {formatearMilesimasEs(l.cantidad_milli)} {l.unidad}
                      {maxExcedido !== undefined && (
                        <span style={{ color: "var(--err-text)", fontWeight: 600 }}>
                          {" "}
                          · Disp. {formatearMilesimasEs(maxExcedido)}
                        </span>
                      )}
                    </div>
                    {maxExcedido !== undefined && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ marginTop: 4, minHeight: 24, fontSize: "0.72rem" }}
                        onClick={() => ajustarLineaAStock(l.linea_id, maxExcedido)}
                      >
                        {maxExcedido <= 0
                          ? "Quitar (sin stock)"
                          : `Ajustar a ${formatearMilesimasEs(maxExcedido)}`}
                      </button>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <strong className="mono" style={{ fontSize: "0.9rem" }}>
                      {formatearCentavosEs(subtotalLinea)}
                    </strong>
                    <div className="pos-linea-controles">
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        aria-label={labelRestar}
                        onClick={() => cambiarCantidadLinea(l.linea_id, -paso)}
                      >
                        <Minus size={13} aria-hidden="true" />
                      </button>
                      <input
                        type="text"
                        inputMode={prod?.permite_decimales ? "decimal" : "numeric"}
                        className="pos-linea-cant mono"
                        aria-label={`Cantidad de ${l.nombre}`}
                        value={cantidadesDraft[l.linea_id] ?? formatearMilesimasEs(l.cantidad_milli)}
                        onChange={(e) =>
                          setCantidadesDraft((prev) => ({
                            ...prev,
                            [l.linea_id]: e.target.value,
                          }))
                        }
                        onBlur={(e) => fijarCantidadLinea(l.linea_id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          } else if (e.key === "Escape") {
                            setCantidadesDraft((prev) => quitarClaveDraft(prev, l.linea_id));
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        disabled={sinMasStock}
                        title={
                          sinMasStock
                            ? "No queda más stock disponible para agregar."
                            : labelSumar
                        }
                        aria-label={labelSumar}
                        onClick={() => cambiarCantidadLinea(l.linea_id, paso)}
                      >
                        <Plus size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-icon"
                        aria-label={`Quitar ${l.nombre}`}
                        onClick={() =>
                          void persistir(lineasRef.current.filter((x) => x.linea_id !== l.linea_id))
                        }
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="pos-ticket-footer">
          {notaAbierta && (
            <div className="pos-nota-popover">
              <label htmlFor="pos-nota-ticket" style={{ fontSize: "0.76rem", fontWeight: 600 }}>
                Nota del ticket
              </label>
              <input
                id="pos-nota-ticket"
                type="text"
                maxLength={240}
                placeholder="Ej.: envío a domicilio, seña, referencia…"
                value={nota}
                onChange={(e) => {
                  const txt = e.target.value;
                  limpiarIdempotenciaVenta("caja-1");
                  setNota(txt);
                  if (notaTimerRef.current !== null) window.clearTimeout(notaTimerRef.current);
                  notaTimerRef.current = window.setTimeout(() => {
                    void persistir(lineasRef.current, descuentoBps, clienteId, txt);
                  }, 300);
                }}
                onBlur={() => {
                  if (notaTimerRef.current !== null) {
                    window.clearTimeout(notaTimerRef.current);
                    notaTimerRef.current = null;
                  }
                  void persistir(lineasRef.current, descuentoBps, clienteId, nota);
                }}
                style={{ minHeight: 32, fontSize: "0.82rem" }}
              />
            </div>
          )}

          <div className="acciones-fila" style={{ flexWrap: "nowrap" }}>
            <div ref={clienteRef} style={{ flex: 1, minWidth: 0 }}>
              <Combobox
                ariaLabel="Cliente"
                opciones={opcionesClientes}
                valor={clienteId ? String(clienteId) : ""}
                placeholder="Consumidor final (F4)"
                onCrear={(txt) => void crearClienteRapido(txt)}
                onChange={(val) => {
                  const next = val ? Number(val) : null;
                  setClienteId(next);
                  void persistir(lineasRef.current, descuentoBps, next, nota);
                }}
              />
            </div>
            <div className="input-con-boton" style={{ width: 120, flexShrink: 0 }}>
              <div className="input-afijo" style={{ flex: 1 }}>
                <input
                  ref={descRef}
                  type="text"
                  inputMode="decimal"
                  aria-label="Descuento porcentaje"
                  title="Descuento % (F8)"
                  placeholder="0"
                  disabled={!puedeDescuento && !tokenAutorizacion}
                  aria-invalid={errorDescuento ? true : undefined}
                  aria-describedby={errorDescuento ? "pos-desc-err" : undefined}
                  value={descuentoTexto}
                  onChange={(e) => {
                    const txt = e.target.value;
                    limpiarIdempotenciaVenta("caja-1");
                    setDescuentoTexto(txt);
                    if (descTimerRef.current !== null) window.clearTimeout(descTimerRef.current);
                    const limpio = txt.trim();
                    const bps = limpio === "" ? 0 : parsearBpsEs(limpio, false);
                    if (bps !== null && bps <= 10_000) {
                      descTimerRef.current = window.setTimeout(() => {
                        void persistir(lineasRef.current, bps, clienteId, nota);
                      }, 280);
                    }
                  }}
                  onBlur={() => {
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
                  style={{ minHeight: 34, fontSize: "0.84rem", textAlign: "right" }}
                />
                <span className="input-afijo-tag" aria-hidden="true">
                  %
                </span>
              </div>
              {!puedeDescuento && (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  aria-label="Autorizar descuento"
                  onClick={() => setModalSupAbierto(true)}
                >
                  <ShieldCheck size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {errorDescuento && (
            <span id="pos-desc-err" className="texto-err" role="alert">
              {errorDescuento}
            </span>
          )}

          {listasActivas && listasPrecios.length > 0 && (
            <select
              aria-label="Lista de precios"
              value={listaPrecioId ?? ""}
              onChange={(e) => {
                limpiarIdempotenciaVenta("caja-1");
                setListaPrecioId(e.target.value ? Number(e.target.value) : null);
              }}
              style={{ minHeight: 34, fontSize: "0.84rem" }}
            >
              <option value="">Lista base</option>
              {listasPrecios.map((lp) => (
                <option key={lp.id} value={lp.id}>
                  {lp.nombre} ({formatearBpsEs(lp.ajuste_bps, 1)})
                </option>
              ))}
            </select>
          )}

          {autorizadoPor && (
            <small className="texto-suave">Autorizado por {autorizadoPor}.</small>
          )}

          <div className="form-stack" style={{ gap: 4 }}>
            {tramos.map((t, idx) => (
              <div key={t.id} className="acciones-fila" style={{ flexWrap: "nowrap", gap: 4 }}>
                <select
                  aria-label={`Medio de pago ${idx + 1}`}
                  value={t.codigo}
                  style={{ flex: 1, minHeight: 34, fontSize: "0.84rem" }}
                  onChange={(e) => {
                    limpiarIdempotenciaVenta("caja-1");
                    setTramos((prev) =>
                      prev.map((x) => (x.id === t.id ? { ...x, codigo: e.target.value } : x)),
                    );
                  }}
                >
                  {medios.map((m) => (
                    <option key={m.codigo} value={m.codigo}>
                      {m.nombre}
                      {m.ajuste_bps !== 0
                        ? ` (${m.ajuste_bps > 0 ? "+" : ""}${formatearBpsEs(m.ajuste_bps, 1)})`
                        : ""}
                    </option>
                  ))}
                </select>
                {tramos.length > 1 && (
                  <>
                    <div style={{ width: 108 }}>
                      <MoneyInput
                        ariaLabel={`Monto para medio de pago ${idx + 1}`}
                        placeholder="0,00"
                        valor={t.montoTexto}
                        onChange={(v) => {
                          limpiarIdempotenciaVenta("caja-1");
                          setTramos((prev) =>
                            prev.map((x) => (x.id === t.id ? { ...x, montoTexto: v } : x)),
                          );
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Quitar medio de pago ${idx + 1}`}
                      onClick={() => {
                        limpiarIdempotenciaVenta("caja-1");
                        setTramos((prev) => prev.filter((x) => x.id !== t.id));
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            ))}
            <div className="acciones-fila" style={{ justifyContent: "space-between", gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  limpiarIdempotenciaVenta("caja-1");
                  setTramos((prev) => [
                    ...prev,
                    {
                      id: `p-${Date.now()}`,
                      codigo: medios[1]?.codigo ?? "qr",
                      montoTexto: "",
                      cuotas: 1,
                      referencia: "",
                    },
                  ]);
                }}
              >
                + Agregar medio de pago
              </button>
              {tramos.length > 1 && faltanteMulti > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const last = tramos[tramos.length - 1];
                    if (!last) return;
                    const actual = parsearCentavosEs(last.montoTexto) ?? 0;
                    const nuevo = actual + faltanteMulti;
                    const txt = `${Math.trunc(nuevo / 100)},${String(nuevo % 100).padStart(2, "0")}`;
                    limpiarIdempotenciaVenta("caja-1");
                    setTramos((prev) =>
                      prev.map((x) => (x.id === last.id ? { ...x, montoTexto: txt } : x)),
                    );
                  }}
                >
                  Completar resto
                </button>
              )}
              {totalNeto > 0 &&
                tramos.some((t) => /qr|mp|mercado|point|transfer/i.test(t.codigo)) && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={generandoCobro}
                    onClick={async () => {
                      if (generandoCobroRef.current) return;
                      const tramo = tramos.find((t) =>
                        /qr|mp|mercado|point|transfer/i.test(t.codigo),
                      );
                      if (!tramo) return;
                      const monto =
                        tramos.length === 1
                          ? totalNeto
                          : (parsearCentavosEs(tramo.montoTexto) ?? totalNeto);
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
                    }}
                  >
                    {generandoCobro ? "Generando…" : "Generar cobro"}
                  </button>
                )}
            </div>
            {tramos.length > 1 && totalNeto > 0 && (
              <div
                className="acciones-fila"
                role="status"
                style={{
                  justifyContent: "space-between",
                  fontSize: "0.78rem",
                  color: pagoMixtoDescuadrado ? "var(--err-text)" : "var(--ok-text)",
                }}
              >
                <span>
                  {hayTramoInvalido
                    ? "Importe inválido en medio de pago"
                    : excedenteMulti > 0
                      ? "Excede el total"
                      : faltanteMulti > 0
                        ? "Falta asignar"
                        : "Pagos cubiertos"}
                </span>
                {!hayTramoInvalido && (
                  <strong className="mono">
                    {formatearCentavosEs(
                      excedenteMulti > 0 ? excedenteMulti : faltanteMulti > 0 ? faltanteMulti : totalNeto,
                    )}
                  </strong>
                )}
              </div>
            )}
          </div>

          <div className="acciones-fila" style={{ gap: 4, flexWrap: "nowrap" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <MoneyInput
                id="pos-abonado"
                ariaLabel="Abona con"
                placeholder="Abona con…"
                valor={abonadoTexto}
                onChange={(v) => {
                  limpiarIdempotenciaVenta("caja-1");
                  setAbonadoTexto(v);
                }}
              />
            </div>
            {billetesRapidos.slice(0, 2).map((monto) => (
              <button
                key={monto}
                type="button"
                className="btn btn-sm mono"
                onClick={() => {
                  limpiarIdempotenciaVenta("caja-1");
                  setAbonadoTexto(
                    `${Math.trunc(monto / 100)},${String(monto % 100).padStart(2, "0")}`,
                  );
                }}
              >
                {monto === totalNeto ? "Exacto" : formatearCentavosEs(monto).replace(",00", "")}
              </button>
            ))}
          </div>

          {vueltoOFaltante !== null && (
            <div
              className="acciones-fila"
              style={{
                justifyContent: "space-between",
                fontSize: "0.82rem",
                color: vueltoOFaltante < 0 ? "var(--err-text)" : "var(--ok-text)",
              }}
            >
              <span>{vueltoOFaltante < 0 ? "Falta" : "Vuelto"}</span>
              <strong className="mono">{formatearCentavosEs(Math.abs(vueltoOFaltante))}</strong>
            </div>
          )}

          <div className="pos-total-bar">
            <div>
              <div style={{ fontSize: "0.78rem", color: "var(--ink-muted)", fontWeight: 600 }}>
                Total
              </div>
              <div style={{ fontSize: "0.72rem", color: "var(--ink-muted)" }} className="mono">
                IVA incl. {formatearCentavosEs(ivaTotalEstimado)}
                {descuentoCentavos > 0 ? ` · Desc. -${formatearCentavosEs(descuentoCentavos)}` : ""}
                {ajustePagoCentavos !== 0
                  ? ` · Ajuste ${ajustePagoCentavos > 0 ? "+" : ""}${formatearCentavosEs(ajustePagoCentavos)}`
                  : ""}
              </div>
            </div>
            <div className="pos-total-monto">{formatearCentavosEs(totalNeto)}</div>
          </div>

          {alertaRg5700 && (
            <div className="alerta warn" role="alert" style={{ fontSize: "0.78rem", padding: "6px 8px" }}>
              <span>
                Supera $10.000.000 (RG 5700/2025): identificá al cliente con DNI o CUIT antes de
                emitir factura.
              </span>
            </div>
          )}

          <button
            ref={cobrarBtnRef}
            type="button"
            className="btn btn-primario pos-cobrar-btn"
            disabled={
              cobrando ||
              lineasConExcesoStock.size > 0 ||
              Boolean(errorDescuento) ||
              pagoMixtoDescuadrado
            }
            title={
              cobrando
                ? "Confirmando la venta…"
                : errorDescuento
                  ? errorDescuento
                  : pagoMixtoDescuadrado
                    ? "Los medios de pago deben sumar exactamente el total."
                    : lineasConExcesoStock.size > 0
                      ? "Ajustá las cantidades que superan el stock disponible."
                      : "Confirmar venta (F12)"
            }
            onClick={() => void manejarCobrar()}
          >
            {cobrando
              ? "Cobrando…"
              : errorDescuento
                ? "Revisar descuento"
                : pagoMixtoDescuadrado
                  ? "Ajustar medios de pago"
                  : lineasConExcesoStock.size > 0
                    ? "Revisar stock antes de cobrar"
                    : "Confirmar venta (F12)"}
          </button>
        </div>

        <div className="pos-shortcuts" aria-hidden="true">
          <span>
            <kbd>F2</kbd> Buscar
          </span>
          <span className="pos-shortcut-sec">
            <kbd>F4</kbd> Cliente
          </span>
          <span className="pos-shortcut-sec">
            <kbd>F6</kbd> Espera
          </span>
          <span>
            <kbd>F8</kbd> Desc.
          </span>
          <span className="pos-shortcut-sec">
            <kbd>F9</kbd> Presup.
          </span>
          <span>
            <kbd>F10</kbd> Ticket
          </span>
          <span>
            <kbd>F12</kbd> Cobrar
          </span>
        </div>
      </section>

      {/* Barra fija inferior solo en móvil (< 1024px) para que Total y Cobrar estén siempre visibles */}
      <div className="pos-mobile-bar">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "0.72rem", color: "var(--ink-muted)", fontWeight: 600 }}>
            Total ({lineas.length})
          </div>
          <div className="mono" style={{ fontSize: "1.12rem", fontWeight: 800 }}>
            {formatearCentavosEs(totalNeto)}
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
              pagoMixtoDescuadrado
            }
            onClick={() => void manejarCobrar()}
          >
            {cobrando
              ? "Cobrando…"
              : errorDescuento
                ? "Revisar desc."
                : pagoMixtoDescuadrado
                  ? "Ajustar pagos"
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

      <dialog
        ref={altaDlgRef}
        className="modal"
        aria-labelledby="titulo-alta-rapida"
        onCancel={(e) => {
          e.preventDefault();
          setAltaCodigo(null);
        }}
      >
        <div className="modal-head">
          <h2 id="titulo-alta-rapida">Alta rápida de producto</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Cerrar alta rápida"
            disabled={creandoAlta}
            onClick={() => setAltaCodigo(null)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <form
          className="modal-body form-stack"
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!altaCodigo || creandoAltaRef.current) return;
            const precioC = parsearCentavosEs(altaPrecio);
            const stockIniMilli = parsearMilesimas(
              altaStock.trim() === "" ? "1" : altaStock,
              false,
            );
            if (!altaNombre.trim()) {
              notificar({
                id: "pos-alta-nombre",
                tono: "error",
                texto: "Ingresá un nombre para el producto.",
              });
              return;
            }
            if (!precioC || precioC <= 0) {
              notificar({
                id: "pos-alta-precio",
                tono: "error",
                texto: "Ingresá un precio de venta válido.",
              });
              return;
            }
            if (stockIniMilli === null || stockIniMilli < 1000) {
              notificar({
                id: "pos-alta-stock",
                tono: "error",
                texto: "El stock inicial debe ser al menos 1.",
              });
              return;
            }
            creandoAltaRef.current = true;
            setCreandoAlta(true);
            try {
              const guardado = await guardarProducto({
                id: null,
                sku: altaCodigo,
                nombre: altaNombre.trim(),
                variante: "",
                marca: "",
                ubicacion: "",
                categoria_id: null,
                proveedor_id: null,
                unidad_id: null,
                alicuota_iva_id: null,
                costo_centavos: null,
                precio_centavos: precioC,
                stock_milli: stockIniMilli,
                stock_min_milli: 0,
                stock_obj_milli: 0,
                controla_stock: true,
                es_pesable: false,
                es_combo: false,
                favorito: false,
                activo: true,
                codigos: [
                  {
                    id: 0,
                    codigo: altaCodigo,
                    es_principal: true,
                    cantidad_bulto_milli: 1000,
                  },
                ],
                variantes: [],
                lotes: [],
                combo_componentes: [],
              });
              setAltaCodigo(null);
              const prod = guardado.producto;
              const nuevoPos: ProductoPos = {
                id: prod.id,
                sku: prod.sku,
                codigo_barras: altaCodigo,
                nombre: prod.nombre,
                variante: prod.variante,
                unidad: prod.unidad_codigo || "un",
                permite_decimales: false,
                paso_milli: 1000,
                precio_centavos: prod.precio_centavos,
                costo_centavos: prod.costo_centavos,
                stock_milli: prod.stock_milli,
                controla_stock: prod.controla_stock,
                alicuota_iva_bps: prod.alicuota_iva_bps,
                favorito: prod.favorito,
                categoria_id: prod.categoria_id,
                categoria_nombre: prod.categoria_nombre,
                stock_min_milli: prod.stock_min_milli,
                es_combo: prod.es_combo,
                es_pesable: prod.es_pesable,
              };
              setProductos((prev) => [nuevoPos, ...prev.filter((x) => x.id !== prod.id)]);
              await persistir([
                ...lineasRef.current,
                {
                  linea_id: `ln-${Date.now()}`,
                  producto_id: prod.id,
                  sku: prod.sku,
                  nombre: prod.nombre,
                  variante: "",
                  unidad: prod.unidad_codigo || "un",
                  cantidad_milli: 1000,
                  precio_unit_centavos: prod.precio_centavos,
                  precio_orig_centavos: prod.precio_centavos,
                  costo_unit_centavos: prod.costo_centavos,
                  alicuota_iva_bps: prod.alicuota_iva_bps,
                  nota: "",
                  permite_decimales: false,
                  paso_milli: 1000,
                  stock_milli: prod.stock_milli,
                  controla_stock: prod.controla_stock,
                  es_combo: prod.es_combo,
                  permitir_stock_negativo: false,
                },
              ]);
              emitirDatosActualizados();
              notificar({
                id: "pos-alta-ok",
                tono: "exito",
                texto: `“${prod.nombre}” creado y sumado al ticket.`,
              });
            } catch (err) {
              notificar({
                id: "pos-alta-error",
                tono: "error",
                texto: extraerMensajeError(err, "No se pudo crear el producto."),
              });
            } finally {
              creandoAltaRef.current = false;
              setCreandoAlta(false);
            }
          }}
        >
          <p className="texto-suave">
            Código escaneado: <strong className="mono">{altaCodigo}</strong>. Se mantienen los
            productos ya cargados en el ticket.
          </p>
          <div className="campo">
            <label htmlFor="alta-rapida-nom">Nombre</label>
            <input
              id="alta-rapida-nom"
              type="text"
              required
              autoComplete="off"
              value={altaNombre}
              onChange={(e) => setAltaNombre(e.target.value)}
            />
          </div>
          <MoneyInput
            id="alta-rapida-precio"
            etiqueta="Precio de venta"
            valor={altaPrecio}
            onChange={setAltaPrecio}
          />
          <div className="campo">
            <label htmlFor="alta-rapida-stock">Stock inicial</label>
            <input
              id="alta-rapida-stock"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={altaStock}
              onChange={(e) => setAltaStock(e.target.value)}
            />
            <small className="texto-suave">
              Mínimo 1 unidad para poder agregarlo al ticket inmediatamente.
            </small>
          </div>
          <div className="modal-foot" style={{ padding: 0, border: 0 }}>
            <button
              type="button"
              className="btn"
              disabled={creandoAlta}
              onClick={() => setAltaCodigo(null)}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primario" disabled={creandoAlta}>
              {creandoAlta ? "Creando…" : "Crear y agregar"}
            </button>
          </div>
        </form>
      </dialog>

      <ModalCobroDigital
        abierto={cobroModal !== null}
        titulo={cobroModal?.titulo ?? "Cobro digital"}
        montoCentavos={cobroModal?.monto ?? 0}
        payload={cobroModal?.payload ?? ""}
        geometria={cobroModal?.geo ?? null}
        cobroInicial={cobroModal?.cobro ?? null}
        onAprobado={(cobroAprobado) => {
          const tramoDestino = cobroModal?.tramoId;
          if (tramoDestino) {
            limpiarIdempotenciaVenta("caja-1");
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
        onConfirmar={() => {
          setConfirmarVaciar(false);
          setDescuentoTexto("0");
          setClienteId(null);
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
