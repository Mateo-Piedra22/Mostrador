import { useMemo, useRef, useState } from "react";

import { type DatosComprobante } from "../comprobantes/ComprobanteImprimible";

import { CLAVE_SESION_CARRITO_DEFAULT, crearColaSerializada, leerPosLocal, type EstadoTurnoPos, type OrdenPos, type TramoPagoUi, type VistaPos } from "./posCalculos";

import { type CobroDigital, type GeometriaQr } from "../../lib/arca";

import { type TonoAviso } from "../../lib/avisos";

import { type AlicuotaIva, type Categoria, type ListaPrecio, type Promocion, type SerieProducto, type VarianteProducto } from "../../lib/catalogo";

import { crearColaFifoAsync } from "../../lib/escanerHid";

import { useConfigEscanerHid } from "../../lib/escaner_movil";

import { usePerfil } from "../../lib/ContextoPerfil";

import { useSesion } from "../../lib/ContextoSesion";

import { parsearBpsEs } from "../../lib/dinero";

import { enEntornoTauri } from "../../lib/tauri";

import { type CarritoEspera, type ClienteResumen, type DenominacionEfectivo, type LineaCarrito, type MedioPago, type ProductoPos, type TurnoCaja } from "../../lib/transacciones";

interface ToastPostVentaPendiente {
  tono: TonoAviso;
  texto: string;
}

export function usePanelPosEstado() {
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
  const [promociones, setPromociones] = useState<Promocion[]>([]);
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

  return { perfil, moduloActivo, preferenciasUi, guardarPreferenciasUi, listasActivas, combosActivos, balanzaActiva, arcaActiva, variantesActivas, seriesActivas, cuentasCorrientesActivas, puede, puedeDescuento, puedeAltaRapida, cfgHid, colaEscanerRef, colaGuardadoRef, seqCatalogoRef, enTauri, busqueda, setBusqueda, vistaPos, setVistaPos, categoriaFiltroId, setCategoriaFiltroId, ocultarSinStock, setOcultarSinStock, soloBajoStock, setSoloBajoStock, soloCombos, setSoloCombos, soloPesables, setSoloPesables, ordenPos, setOrdenPos, categorias, setCategorias, alicuotasIva, setAlicuotasIva, denominaciones, setDenominaciones, productos, setProductos, medios, setMedios, clientes, setClientes, listasPrecios, setListasPrecios, promociones, setPromociones, listaPrecioId, setListaPrecioId, lineas, setLineas, esperas, setEsperas, descuentoTexto, setDescuentoTexto, clienteId, setClienteId, nota, setNota, presupuestoId, setPresupuestoId, tramos, setTramos, abonadoTexto, setAbonadoTexto, tokenAutorizacion, setTokenAutorizacion, autorizadoPor, setAutorizadoPor, modalSupAbierto, setModalSupAbierto, ultimaVenta, setUltimaVenta, modalCompAbierto, setModalCompAbierto, cobroModal, setCobroModal, confirmarVaciar, setConfirmarVaciar, esperaABorrar, setEsperaABorrar, notaAbierta, setNotaAbierta, cantidadesDraft, setCantidadesDraft, lineaFlashId, setLineaFlashId, thumbs, setThumbs, thumbsPedidosRef, variantesPorProducto, setVariantesPorProducto, variantesPedidosRef, seriesPorProducto, setSeriesPorProducto, seriesPedidosRef, turnoActivo, setTurnoActivo, estadoTurno, setEstadoTurno, altaCodigo, setAltaCodigo, ventaToastPendiente, setVentaToastPendiente, focoBusquedaPendiente, setFocoBusquedaPendiente, searchRef, clienteRef, descRef, cobrarBtnRef, descTimerRef, notaTimerRef, notaLineaTimerRef, lineaFlashTimerRef, focoTimerRef, montadoRef, cobrando, setCobrando, cobrandoRef, generandoCobro, setGenerandoCobro, generandoCobroRef, busquedaMontadaRef, vistaMovilPos, setVistaMovilPos, lineasRef, claveSesion, errorDescuento, descuentoBps };
}

export type PanelPosEstadoModelo = ReturnType<typeof usePanelPosEstado>;
