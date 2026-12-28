import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Minus, Pause, Plus, Printer, ShieldCheck, ShoppingCart, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { MiniaturaProducto } from "./catalogo/SelectorImagenProducto";
import { type DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { ModalSupervisor } from "./ModalSupervisor";
import { BadgeEstado } from "./ui/BadgeEstado";
import { Combobox } from "./ui/Combobox";
import { EmptyState } from "./ui/EmptyState";
import { ModalCobroDigital } from "./ui/ModalCobroDigital";
import { MoneyInput } from "./ui/MoneyInput";
import {
  crearIntencionMercadopagoPoint,
  crearOrdenMercadopagoQr,
  generarQrCobro,
  type CobroDigital,
  type GeometriaQr,
} from "../lib/arca";
import {
  guardarProducto,
  listarCategorias,
  listarListasPrecios,
  obtenerImagenDataUrl,
  reproducirBeepEscaner,
  resolverCodigoBarrasPos,
  useEscanerHidGlobal,
  type Categoria,
  type ListaPrecio,
} from "../lib/catalogo";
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
import { imprimirVentaTicket, obtenerComprobanteVenta } from "../lib/reportes_impresion";
import { truncarMedio } from "../lib/soporte";
import { enEntornoTauri } from "../lib/tauri";
import {
  aparcarCarrito,
  confirmarVenta,
  guardarCarritoActivo,
  guardarCliente,
  guardarPresupuesto,
  listarClientes,
  listarMediosPago,
  listarProductosPos,
  obtenerCarritoYEsperas,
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

/**
 * Punto de venta ergonómico `100dvh`:
 * izquierda con buscador `F2`, favoritos/categorías y grilla con miniaturas;
 * derecha con renglones editables en línea y footer fijo (`Total` y `Cobrar (F12)` siempre visibles).
 */
export function PanelPos() {
  const { perfil, moduloActivo } = usePerfil();
  const listasActivas = moduloActivo("mod_listas_precios");
  const { puede } = useSesion();
  const puedeDescuento = puede("pos.discount");
  const puedeAltaRapida = puede("catalog.edit");

  const [busqueda, setBusqueda] = useState("");
  const [soloFavoritos, setSoloFavoritos] = useState(false);
  const [categoriaFiltro, setCategoriaFiltro] = useState<string>("");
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
  } | null>(null);
  const [lineaFlashId, setLineaFlashId] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());

  // Refs para atajos F2 / F4 / F8
  const searchRef = useRef<HTMLInputElement>(null);
  const clienteRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLInputElement>(null);

  // Alta rápida cuando un código escaneado no existe
  const [altaCodigo, setAltaCodigo] = useState<string | null>(null);
  const [altaNombre, setAltaNombre] = useState("");
  const [altaPrecio, setAltaPrecio] = useState("");
  const altaDlgRef = useRef<HTMLDialogElement>(null);

  const lineasRef = useRef<LineaCarrito[]>(lineas);
  lineasRef.current = lineas;

  const descuentoBps = useMemo(() => {
    const parsed = parsearBpsEs(descuentoTexto, false);
    if (parsed === null) return 0;
    return Math.min(10_000, Math.max(0, parsed));
  }, [descuentoTexto]);

  const cargarInicial = useCallback(async () => {
    try {
      const [prods, mps, clis, ce, lsts, cats] = await Promise.all([
        listarProductosPos(),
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
              if (url) setThumbs((prev) => ({ ...prev, [h]: url }));
            })
            .catch(() => {});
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
      toast.error(extraerMensajeError(err, "No se pudo cargar el punto de venta."));
    }
  }, []);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  const productosVisibles = useMemo(() => {
    return productos.filter((p) => {
      if (soloFavoritos && !p.favorito) return false;
      if (categoriaFiltro && !p.nombre.toLowerCase().includes(categoriaFiltro.toLowerCase())) {
        // Solo filtra si no hay búsqueda de servidor por categoría activa.
        return true;
      }
      return true;
    });
  }, [productos, soloFavoritos, categoriaFiltro]);

  const subtotal = useMemo(
    () =>
      lineas.reduce(
        (acc, l) => acc + calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
        0,
      ),
    [lineas],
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
      lineas.reduce(
        (acc, l) =>
          acc +
          calcularIvaIncluido(
            calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
            l.alicuota_iva_bps,
          ),
        0,
      ),
    [lineas],
  );

  const sumaTramosMulti = useMemo(() => {
    if (tramos.length <= 1) return totalNeto;
    return tramos.reduce((acc, t) => acc + (parsearCentavosEs(t.montoTexto) ?? 0), 0);
  }, [tramos, totalNeto]);

  const faltanteMulti = Math.max(0, totalNeto - sumaTramosMulti);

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
        toast.error(extraerMensajeError(err, "No se pudo guardar el ticket."));
      }
    },
    [descuentoBps, clienteId, nota, presupuestoId],
  );

  async function agregarProducto(p: ProductoPos) {
    const actuales = lineasRef.current;
    const existente = actuales.find((l) => l.producto_id === p.id);
    const nuevas = existente
      ? actuales.map((l) =>
          l.linea_id === existente.linea_id
            ? { ...l, cantidad_milli: l.cantidad_milli + p.paso_milli }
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
            cantidad_milli: p.paso_milli,
            precio_unit_centavos: p.precio_centavos,
            precio_orig_centavos: p.precio_centavos,
            costo_unit_centavos: p.costo_centavos,
            alicuota_iva_bps: p.alicuota_iva_bps,
            nota: "",
          },
        ];
    await persistir(nuevas);
  }

  function cambiarCantidadLinea(lineaId: string, deltaMilli: number) {
    const nuevas = lineasRef.current
      .map((l) =>
        l.linea_id === lineaId ? { ...l, cantidad_milli: l.cantidad_milli + deltaMilli } : l,
      )
      .filter((l) => l.cantidad_milli > 0);
    void persistir(nuevas);
  }

  const manejarCodigoEscaneado = useCallback(
    async (codigo: string) => {
      if (!enEntornoTauri()) return;
      try {
        const res = await resolverCodigoBarrasPos(codigo);
        if (!res) {
          reproducirBeepEscaner("error");
          if (puedeAltaRapida) {
            setAltaCodigo(codigo);
            setAltaNombre("");
            setAltaPrecio("");
            toast.info(`Código ${codigo} no encontrado. Podés crearlo ahora.`);
          } else {
            toast.error(`No se encontró un producto para el código “${codigo}”.`);
          }
          return;
        }
        const actuales = lineasRef.current;
        const existente = actuales.find((l) => l.producto_id === res.producto_id);
        const nuevaLineaId =
          existente?.linea_id ?? `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nuevas: LineaCarrito[] = existente
          ? actuales.map((l) =>
              l.linea_id === existente.linea_id
                ? { ...l, cantidad_milli: l.cantidad_milli + res.cantidad_milli }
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
                cantidad_milli: res.cantidad_milli,
                precio_unit_centavos: res.precio_centavos,
                precio_orig_centavos: res.precio_centavos,
                costo_unit_centavos: res.costo_centavos,
                alicuota_iva_bps: res.alicuota_iva_bps,
                nota: "",
              },
            ];
        await persistir(nuevas);
        setLineaFlashId(nuevaLineaId);
        reproducirBeepEscaner("ok");
        window.setTimeout(() => setLineaFlashId(null), 900);
        toast.success(
          `${res.nombre} (+${formatearMilesimasEs(res.cantidad_milli)} ${res.unidad})`,
        );
      } catch (err) {
        reproducirBeepEscaner("error");
        toast.error(extraerMensajeError(err, `Error al leer el código “${codigo}”.`));
      }
    },
    [persistir, puedeAltaRapida],
  );

  useEscanerHidGlobal((codigo) => {
    void manejarCodigoEscaneado(codigo);
  }, true);

  async function manejarBuscar(ev: FormEvent) {
    ev.preventDefault();
    try {
      const res = await listarProductosPos(busqueda);
      setProductos(res);
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo buscar productos."));
    }
  }

  const manejarCobrar = useCallback(async () => {
    if (!enEntornoTauri()) {
      toast.info("El cobro se confirma desde la aplicación de escritorio.");
      return;
    }
    if (lineasRef.current.length === 0) {
      toast.error("Agregá al menos un producto al ticket.");
      return;
    }
    if (descuentoBps > 0 && !puedeDescuento && !tokenAutorizacion) {
      setModalSupAbierto(true);
      toast.info("Necesitás autorización de un supervisor para aplicar el descuento.");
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

    try {
      const venta = await confirmarVenta({
        items: lineasRef.current.map((l) => ({
          producto_id: l.producto_id,
          variante_id: l.variante_id ?? null,
          sku: l.sku,
          nombre: l.nombre,
          variante: l.variante,
          unidad: l.unidad,
          cantidad_milli: l.cantidad_milli,
          precio_unit_centavos: l.precio_unit_centavos,
          costo_unit_centavos: l.costo_unit_centavos,
          alicuota_iva_bps: l.alicuota_iva_bps,
          nota: l.nota,
        })),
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
        toast.warning(
          `Venta #${venta.id} cobrada (${formatearCentavosEs(venta.total_centavos)}). Impresión: ${venta.advertencia_impresion}`,
        );
      } else {
        toast.success(
          `Venta #${venta.id} cobrada: ${formatearCentavosEs(venta.total_centavos)}`,
        );
      }
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo confirmar la venta."));
    }
  }, [
    abonadoCentavos,
    cargarInicial,
    clienteId,
    descuentoBps,
    listaPrecioId,
    listasActivas,
    medios,
    nota,
    perfil,
    presupuestoId,
    puedeDescuento,
    tokenAutorizacion,
    totalNeto,
    tramos,
  ]);

  const manejarAparcar = useCallback(async () => {
    if (!enEntornoTauri() || lineasRef.current.length === 0) return;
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
      toast.success("Ticket dejado en espera.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo dejar el ticket en espera."));
    }
  }, [clienteId, descuentoBps, nota, presupuestoId]);

  const manejarGuardarPresupuesto = useCallback(async () => {
    if (!enEntornoTauri() || lineasRef.current.length === 0) return;
    try {
      await guardarPresupuesto({
        id: null,
        valido_dias: 7,
        cliente_id: clienteId,
        descuento_bps: descuentoBps,
        nota,
        token_autorizacion: tokenAutorizacion,
        items: lineasRef.current.map((l) => ({
          producto_id: l.producto_id,
          sku: l.sku,
          nombre: l.nombre,
          variante: l.variante,
          unidad: l.unidad,
          cantidad_milli: l.cantidad_milli,
          precio_unit_centavos: l.precio_unit_centavos,
          costo_unit_centavos: l.costo_unit_centavos,
          total_linea_centavos: calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
        })),
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      toast.success("Presupuesto guardado.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo guardar el presupuesto."));
    }
  }, [clienteId, descuentoBps, nota, tokenAutorizacion]);

  // Atajos del mostrador: F2, F4, F6, F8, F9, F10, F12
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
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
      } else if (ev.key === "F10" && ultimaVenta) {
        ev.preventDefault();
        setModalCompAbierto(true);
      } else if (ev.key === "F12") {
        ev.preventDefault();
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
      toast.info("Alta rápida de clientes disponible en la aplicación de escritorio.");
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
      toast.success(`Cliente “${creado.nombre}” creado.`);
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo crear el cliente."));
    }
  }

  return (
    <div className="pos-shell">
      {/* Columna izquierda: búsqueda, filtros y grilla scrollable */}
      <section className="pos-izq" aria-label="Catálogo de productos">
        <form onSubmit={(e) => void manejarBuscar(e)} className="acciones-fila" style={{ flexWrap: "nowrap" }}>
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

        <div className="acciones-fila" style={{ gap: 6 }}>
          <button
            type="button"
            className={`chip ${soloFavoritos ? "info" : ""}`}
            aria-pressed={soloFavoritos}
            style={{ cursor: "pointer" }}
            onClick={() => setSoloFavoritos((v) => !v)}
          >
            Favoritos
          </button>
          <button
            type="button"
            className={`chip ${categoriaFiltro === "" && !soloFavoritos ? "info" : ""}`}
            aria-pressed={categoriaFiltro === "" && !soloFavoritos}
            style={{ cursor: "pointer" }}
            onClick={() => {
              setCategoriaFiltro("");
              setSoloFavoritos(false);
            }}
          >
            Todos
          </button>
          {categorias.slice(0, 8).map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chip ${categoriaFiltro === c.nombre ? "info" : ""}`}
              aria-pressed={categoriaFiltro === c.nombre}
              style={{ cursor: "pointer" }}
              onClick={() => setCategoriaFiltro(categoriaFiltro === c.nombre ? "" : c.nombre)}
            >
              {c.nombre}
            </button>
          ))}
        </div>

        <div className="pos-productos-scroll">
          {productosVisibles.length === 0 ? (
            <EmptyState
              icono={<ShoppingCart size={26} />}
              titulo="Todavía no hay productos para mostrar"
              descripcion="Buscá por otro nombre o cargá artículos desde Productos."
            />
          ) : (
            <div className="pos-productos-grid">
              {productosVisibles.map((p) => {
                const sinStock = p.controla_stock && p.stock_milli <= 0;
                const stockBajo = p.controla_stock && p.stock_milli > 0 && p.stock_milli <= 5000;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="pos-prod-card"
                    onClick={() => void agregarProducto(p)}
                  >
                    <MiniaturaProducto
                      src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                      alt={p.imagen_alt || p.nombre}
                      nombre={p.nombre}
                      tamano={40}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="pos-prod-nombre" dir="auto">
                        {p.nombre}
                      </div>
                      <div
                        className="mono sku-wrap"
                        style={{ fontSize: "0.74rem", color: "var(--ink-muted)" }}
                        title={p.sku}
                      >
                        {truncarMedio(p.sku, 16)}
                      </div>
                      <div className="acciones-fila" style={{ justifyContent: "space-between", marginTop: 3, gap: 4 }}>
                        <strong className="mono" style={{ fontSize: "0.9rem" }}>
                          {formatearCentavosEs(p.precio_centavos)}
                        </strong>
                        {sinStock ? (
                          <BadgeEstado tono="err">Sin stock</BadgeEstado>
                        ) : stockBajo ? (
                          <BadgeEstado tono="warn">Bajo</BadgeEstado>
                        ) : null}
                      </div>
                    </div>
                    <Plus size={15} aria-hidden="true" style={{ flexShrink: 0, color: "var(--ink-muted)" }} />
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
                  } catch (err) {
                    toast.error(extraerMensajeError(err, "No se pudo retomar el ticket."));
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
            lineas.map((l) => {
              const subtotalLinea = calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli);
              return (
                <div
                  key={l.linea_id}
                  className={`pos-linea-row ${lineaFlashId === l.linea_id ? "item-recien-agregado" : ""}`}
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
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <strong className="mono" style={{ fontSize: "0.9rem" }}>
                      {formatearCentavosEs(subtotalLinea)}
                    </strong>
                    <div className="pos-linea-controles">
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        aria-label={`Restar uno de ${l.nombre}`}
                        onClick={() => cambiarCantidadLinea(l.linea_id, -1000)}
                      >
                        <Minus size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        aria-label={`Sumar uno de ${l.nombre}`}
                        onClick={() => cambiarCantidadLinea(l.linea_id, 1000)}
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
          <div className="acciones-fila" style={{ flexWrap: "nowrap" }}>
            <div ref={clienteRef} style={{ flex: 1, minWidth: 0 }}>
              <Combobox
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
                  value={descuentoTexto}
                  onChange={(e) => {
                    const txt = e.target.value;
                    setDescuentoTexto(txt);
                    const bps = parsearBpsEs(txt, false);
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

          {listasActivas && listasPrecios.length > 0 && (
            <select
              aria-label="Lista de precios"
              value={listaPrecioId ?? ""}
              onChange={(e) => setListaPrecioId(e.target.value ? Number(e.target.value) : null)}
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
                  onChange={(e) =>
                    setTramos((prev) =>
                      prev.map((x) => (x.id === t.id ? { ...x, codigo: e.target.value } : x)),
                    )
                  }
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
                        placeholder="0,00"
                        valor={t.montoTexto}
                        onChange={(v) =>
                          setTramos((prev) =>
                            prev.map((x) => (x.id === t.id ? { ...x, montoTexto: v } : x)),
                          )
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Quitar medio de pago ${idx + 1}`}
                      onClick={() => setTramos((prev) => prev.filter((x) => x.id !== t.id))}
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
                onClick={() =>
                  setTramos((prev) => [
                    ...prev,
                    {
                      id: `p-${Date.now()}`,
                      codigo: medios[1]?.codigo ?? "qr",
                      montoTexto: "",
                      cuotas: 1,
                      referencia: "",
                    },
                  ])
                }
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
                    onClick={async () => {
                      const tramo = tramos.find((t) =>
                        /qr|mp|mercado|point|transfer/i.test(t.codigo),
                      );
                      if (!tramo) return;
                      const monto =
                        tramos.length === 1
                          ? totalNeto
                          : (parsearCentavosEs(tramo.montoTexto) ?? totalNeto);
                      const ref = `POS-${Date.now()}`;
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
                          });
                        } else {
                          const qr = await generarQrCobro(monto, ref);
                          setCobroModal({
                            titulo: "Cobro con QR Transferencias 3.0",
                            monto,
                            payload: qr.payload,
                            geo: qr.qr_geometria,
                            cobro: null,
                          });
                        }
                      } catch (err) {
                        toast.error(extraerMensajeError(err, "No se pudo generar el cobro digital."));
                      }
                    }}
                  >
                    Generar cobro
                  </button>
                )}
            </div>
          </div>

          <div className="acciones-fila" style={{ gap: 4, flexWrap: "nowrap" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <MoneyInput
                id="pos-abonado"
                placeholder="Abona con…"
                valor={abonadoTexto}
                onChange={setAbonadoTexto}
              />
            </div>
            {billetesRapidos.slice(0, 2).map((monto) => (
              <button
                key={monto}
                type="button"
                className="btn btn-sm mono"
                onClick={() =>
                  setAbonadoTexto(
                    `${Math.trunc(monto / 100)},${String(monto % 100).padStart(2, "0")}`,
                  )
                }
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

          <button
            type="button"
            className="btn btn-primario pos-cobrar-btn"
            onClick={() => void manejarCobrar()}
          >
            Confirmar venta (F12)
          </button>
        </div>

        <div className="pos-shortcuts" aria-hidden="true">
          <span>
            <kbd>F2</kbd> Buscar
          </span>
          <span>
            <kbd>F4</kbd> Cliente
          </span>
          <span>
            <kbd>F6</kbd> Espera
          </span>
          <span>
            <kbd>F8</kbd> Desc.
          </span>
          <span>
            <kbd>F10</kbd> Ticket
          </span>
          <span>
            <kbd>F12</kbd> Cobrar
          </span>
        </div>
      </section>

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
        </div>
        <form
          className="modal-body form-stack"
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!altaCodigo) return;
            const precioC = parsearCentavosEs(altaPrecio);
            const cantCheck = parsearMilesimas("1", false);
            if (!precioC || precioC <= 0 || cantCheck === null) {
              toast.error("Ingresá un precio de venta válido.");
              return;
            }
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
                stock_milli: 0,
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
                },
              ]);
              toast.success(`“${prod.nombre}” creado y sumado al ticket.`);
            } catch (err) {
              toast.error(extraerMensajeError(err, "No se pudo crear el producto."));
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
          <div className="modal-foot" style={{ padding: 0, border: 0 }}>
            <button type="button" className="btn" onClick={() => setAltaCodigo(null)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primario">
              Crear y agregar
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
        onCerrar={() => setCobroModal(null)}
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
          toast.success(`Descuento autorizado por ${res.supervisor_nombre}.`);
        }}
        onCerrar={() => setModalSupAbierto(false)}
      />
    </div>
  );
}
