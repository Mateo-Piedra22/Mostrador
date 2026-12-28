import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { toast } from "sonner";
import {
  Edit3,
  FileSpreadsheet,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Tag,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { truncarMedio } from "../lib/soporte";
import { Combobox } from "./ui/Combobox";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import {
  MiniaturaProducto,
  SelectorImagenProducto,
} from "./catalogo/SelectorImagenProducto";
import {
  ajustarStock,
  aplicarAumentoMasivo,
  eliminarImagenProducto,
  eliminarImagenVariante,
  generarSkusFaltantes,
  guardarCategoria,
  guardarConfigBalanza,
  guardarImagenProducto,
  guardarImagenVariante,
  guardarListaPrecio,
  guardarProducto,
  guardarPromocion,
  guardarSerieProducto,
  importarProductosCsv,
  listarAlicuotasIva,
  listarCategorias,
  listarHistorialPrecios,
  listarKardex,
  listarListasPrecios,
  listarProductosCatalogo,
  listarPromociones,
  listarProveedores,
  listarSeriesProducto,
  listarUnidades,
  obtenerConfigBalanza,
  obtenerImagenDataUrl,
  obtenerProductoDetalle,
  previsualizarAumentoMasivo,
  previsualizarImportacionCsv,
  previsualizarProximoSku,
  type AlicuotaIva,
  type Categoria,
  type CodigoBarras,
  type ConfigBalanza,
  type HistorialPrecioItem,
  type ListaPrecio,
  type LoteProducto,
  type MovimientoStockItem,
  type PreviewImportacionCsv,
  type ProductoCatalogo,
  type ProductoDetalle,
  type Promocion,
  type Proveedor,
  type SerieProducto,
  type UnidadMedida,
  type VarianteProducto,
  type VistaPreviaAumento,
} from "../lib/catalogo";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearCentavosParaInput,
  formatearEnteroEs,
  formatearMilesimasEs,
  parsearBpsEs,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
  parsearMilesimas,
  parsearMilesimasConSigno,
} from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";

type PestanaCatalogo = "productos" | "auxiliares" | "aumentos" | "balanzas" | "csv";

const LIMITE_PAGINA = 250;
const MIMES_IMAGEN_PERMITIDOS = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BYTES_IMAGEN_VARIANTE = 10 * 1024 * 1024;
const MAX_BYTES_CSV = 15 * 1024 * 1024;

export function PanelCatalogo() {
  const { moduloActivo } = usePerfil();
  const variantesActivas = moduloActivo("mod_variantes");
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");
  const seriesActivas = moduloActivo("mod_series_garantia");
  const listasActivas = moduloActivo("mod_listas_precios");
  const combosActivos = moduloActivo("mod_combos_promos");
  const balanzasActivas = moduloActivo("mod_balanzas_ean13");

  const { puede } = useSesion();
  const puedeEditar = puede("catalog.edit");
  const puedeVerCosto = puede("catalog.see_cost");
  const puedeConfig = puede("config.manage");

  const [pestana, setPestana] = useState<PestanaCatalogo>("productos");
  const [busqueda, setBusqueda] = useState("");
  const [soloBajoStock, setSoloBajoStock] = useState(false);
  const [catFiltroId, setCatFiltroId] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState<"todos" | "activos" | "inactivos">("activos");
  const [tipoFiltro, setTipoFiltro] = useState<"todos" | "simple" | "combo" | "pesable">("todos");
  const [soloSinStock, setSoloSinStock] = useState(false);
  const [offset, setOffset] = useState(0);
  const [totalProductos, setTotalProductos] = useState(0);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [unidades, setUnidades] = useState<UnidadMedida[]>([]);
  const [alicuotas, setAlicuotas] = useState<AlicuotaIva[]>([]);
  const [listas, setListas] = useState<ListaPrecio[]>([]);
  const [historial, setHistorial] = useState<HistorialPrecioItem[]>([]);
  const [kardex, setKardex] = useState<MovimientoStockItem[]>([]);
  const [promos, setPromos] = useState<Promocion[]>([]);
  const [balanza, setBalanza] = useState<ConfigBalanza>({
    habilitada: true,
    prefijo_peso: "20",
    prefijo_precio: "21",
    largo_codigo: 5,
    largo_valor: 5,
    decimales_peso: 3,
    decimales_precio: 2,
  });

  // Formulario de alta / edición de producto (detalleOriginal preserva campos no editados — FE-21)
  const [detalleOriginal, setDetalleOriginal] = useState<ProductoDetalle | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [sku, setSku] = useState("");
  const [nombre, setNombre] = useState("");
  const [costoPesos, setCostoPesos] = useState("0");
  const [precioPesos, setPrecioPesos] = useState("0");
  const [stockInicial, setStockInicial] = useState("0");
  const [esPesable, setEsPesable] = useState(false);
  const [catId, setCatId] = useState<string>("");
  const [ivaId, setIvaId] = useState<string>("");
  const [codigos, setCodigos] = useState<CodigoBarras[]>([]);
  const [nuevoCodigo, setNuevoCodigo] = useState("");
  const [nuevoBulto, setNuevoBulto] = useState("1");
  const [variantes, setVariantes] = useState<VarianteProducto[]>([]);
  const [nuevaVarAttr, setNuevaVarAttr] = useState("");
  const [nuevaVarSku, setNuevaVarSku] = useState("");
  const [nuevaVarExtra, setNuevaVarExtra] = useState("0");
  const [lotes, setLotes] = useState<LoteProducto[]>([]);
  const [nuevoLoteCod, setNuevoLoteCod] = useState("");
  const [nuevoLoteVence, setNuevoLoteVence] = useState("");
  const [nuevoLoteCant, setNuevoLoteCant] = useState("1");
  const [series, setSeries] = useState<SerieProducto[]>([]);
  const [nuevaSerie, setNuevaSerie] = useState("");
  const [nuevaGarantiaDias, setNuevaGarantiaDias] = useState("180");

  // Imágenes WebP (caché en memoria por hash)
  const [imgDataUrl, setImgDataUrl] = useState<string | null>(null);
  const [imgAlt, setImgAlt] = useState("");
  const [subiendoImg, setSubiendoImg] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());

  // Importación masiva CSV
  const [csvTexto, setCsvTexto] = useState("");
  const [csvPreview, setCsvPreview] = useState<PreviewImportacionCsv | null>(null);
  const [csvActualizar, setCsvActualizar] = useState(false);
  const [importandoCsv, setImportandoCsv] = useState(false);
  const [confirmarCsvAbierto, setConfirmarCsvAbierto] = useState(false);

  // Ajuste rápido de stock
  const [ajusteDelta, setAjusteDelta] = useState("0");
  const [ajusteMotivo, setAjusteMotivo] = useState("");

  // Auxiliares (soporta edición)
  const [editCatId, setEditCatId] = useState<number | null>(null);
  const [editCatColor, setEditCatColor] = useState("");
  const [nuevaCat, setNuevaCat] = useState("");
  const [editListaId, setEditListaId] = useState(0);
  const [editListaPredeterminada, setEditListaPredeterminada] = useState(false);
  const [editListaActiva, setEditListaActiva] = useState(true);
  const [nuevaListaCod, setNuevaListaCod] = useState("");
  const [nuevaListaNom, setNuevaListaNom] = useState("");
  const [nuevaListaAjustePct, setNuevaListaAjustePct] = useState("0");

  // Aumento masivo
  const [campoAumento, setCampoAumento] = useState<"precio" | "costo">("precio");
  const [catAumentoId, setCatAumentoId] = useState("");
  const [provAumentoId, setProvAumentoId] = useState("");
  const [pctAumento, setPctAumento] = useState("10");
  const [redondeoPesos, setRedondeoPesos] = useState("10");
  const [motivoAumento, setMotivoAumento] = useState("");
  const [previa, setPrevia] = useState<VistaPreviaAumento[]>([]);
  const [confirmarAumentoAbierto, setConfirmarAumentoAbierto] = useState(false);
  const [aplicandoAumento, setAplicandoAumento] = useState(false);

  const prodReqSeqRef = useRef(0);
  const editReqSeqRef = useRef(0);

  // Promociones (soporta edición)
  const [editPromoId, setEditPromoId] = useState(0);
  const [promoNombre, setPromoNombre] = useState("");
  const [promoTipo, setPromoTipo] = useState("nxm");
  const [promoRegla, setPromoRegla] = useState('{"lleva":2,"paga":1}');

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );
  const listaScrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: productos.length,
    getScrollElement: () => listaScrollRef.current,
    estimateSize: () => 56,
    overscan: 6,
    getItemKey: (idx) => productos[idx]?.id ?? idx,
  });

  // Carga estática separada de la búsqueda para evitar 9 IPCs por cada tecla.
  const cargarEstaticos = useCallback(async () => {
    try {
      const [cats, provs, unis, ivas, lsts, hist, prms, bal] = await Promise.all([
        listarCategorias(),
        listarProveedores().catch(() => []),
        listarUnidades(),
        listarAlicuotasIva(),
        listarListasPrecios(),
        listarHistorialPrecios(null, 50),
        listarPromociones(),
        obtenerConfigBalanza(),
      ]);
      setCategorias(cats);
      setProveedores(provs);
      setUnidades(unis);
      setAlicuotas(ivas);
      setListas(lsts);
      setHistorial(hist);
      setPromos(prms);
      setBalanza(bal);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron cargar las tablas auxiliares del catálogo."),
      });
    }
  }, []);

  const cargarProductos = useCallback(async () => {
    const seq = ++prodReqSeqRef.current;
    try {
      const [pagina, kdx] = await Promise.all([
        listarProductosCatalogo(
          busqueda,
          catFiltroId ? Number(catFiltroId) : null,
          estadoFiltro === "activos",
          soloBajoStock,
          LIMITE_PAGINA,
          offset,
        ),
        listarKardex(editId, 30),
      ]);
      if (seq !== prodReqSeqRef.current) return;
      const filtrados = pagina.items.filter((p) => {
        if (estadoFiltro === "inactivos" && p.activo) return false;
        if (soloSinStock && (!p.controla_stock || p.es_combo || p.stock_milli > 0)) return false;
        if (tipoFiltro === "simple" && (p.es_combo || p.es_pesable)) return false;
        if (tipoFiltro === "combo" && !p.es_combo) return false;
        if (tipoFiltro === "pesable" && !p.es_pesable) return false;
        return true;
      });
      setProductos(filtrados);
      setTotalProductos(pagina.total);
      setKardex(kdx);
      for (const p of pagina.items) {
        const h = p.imagen_hash;
        if (h && !thumbsPedidosRef.current.has(h)) {
          thumbsPedidosRef.current.add(h);
          void obtenerImagenDataUrl(h, "thumb")
            .then((url) => {
              if (url) setThumbs((prev) => ({ ...prev, [h]: url }));
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      if (seq !== prodReqSeqRef.current) return;
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el listado de productos."),
      });
    }
  }, [busqueda, catFiltroId, estadoFiltro, soloBajoStock, soloSinStock, tipoFiltro, offset, editId]);

  const cargarTodo = useCallback(async () => {
    await Promise.all([cargarEstaticos(), cargarProductos()]);
  }, [cargarEstaticos, cargarProductos]);

  useEffect(() => {
    void cargarEstaticos();
  }, [cargarEstaticos]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void cargarProductos();
    }, busqueda ? 160 : 0);
    return () => window.clearTimeout(timer);
  }, [cargarProductos, busqueda]);

  function limpiarFormulario() {
    editReqSeqRef.current += 1;
    setDetalleOriginal(null);
    setEditId(null);
    setSku("");
    setNombre("");
    setCostoPesos("0");
    setPrecioPesos("0");
    setStockInicial("0");
    setEsPesable(false);
    setCatId("");
    setIvaId("");
    setCodigos([]);
    setVariantes([]);
    setLotes([]);
    setSeries([]);
    setImgDataUrl(null);
    setImgAlt("");
    setAjusteDelta("0");
    setAjusteMotivo("");
  }

  async function manejarEditarProducto(id: number) {
    const seq = ++editReqSeqRef.current;
    try {
      const det = await obtenerProductoDetalle(id);
      if (seq !== editReqSeqRef.current) return;
      const p = det.producto;
      setDetalleOriginal(det);
      setEditId(p.id);
      setSku(p.sku);
      setNombre(p.nombre);
      setCostoPesos(p.costo_centavos === null ? "" : formatearCentavosParaInput(p.costo_centavos));
      setPrecioPesos(formatearCentavosParaInput(p.precio_centavos));
      setStockInicial(formatearMilesimasEs(p.stock_milli));
      setEsPesable(p.es_pesable);
      setCatId(p.categoria_id ? String(p.categoria_id) : "");
      setIvaId(p.alicuota_iva_id ? String(p.alicuota_iva_id) : "");
      setCodigos(det.codigos);
      setVariantes(det.variantes);
      setLotes(det.lotes);
      setImgAlt(p.imagen_alt ?? "");
      if (p.imagen_hash) {
        const url = await obtenerImagenDataUrl(p.imagen_hash, "full").catch(() => null);
        if (seq !== editReqSeqRef.current) return;
        setImgDataUrl(url);
      } else {
        setImgDataUrl(null);
      }
      if (seriesActivas) {
        const sers = await listarSeriesProducto(p.id).catch(() => []);
        if (seq !== editReqSeqRef.current) return;
        setSeries(sers);
      }
      for (const v of det.variantes) {
        if (v.imagen_hash && !thumbsPedidosRef.current.has(v.imagen_hash)) {
          const vh = v.imagen_hash;
          thumbsPedidosRef.current.add(vh);
          void obtenerImagenDataUrl(vh, "thumb")
            .then((url) => {
              if (url) setThumbs((prev) => ({ ...prev, [vh]: url }));
            })
            .catch(() => {});
        }
      }
      const kdx = await listarKardex(p.id, 30);
      if (seq !== editReqSeqRef.current) return;
      setKardex(kdx);
      setMensaje({ tipo: "info", texto: `Editando ${p.sku} — ${p.nombre}.` });
    } catch (err) {
      if (seq !== editReqSeqRef.current) return;
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el detalle del producto."),
      });
    }
  }

  async function manejarToggleActivo(p: ProductoCatalogo) {
    try {
      const det = await obtenerProductoDetalle(p.id);
      const prod = det.producto;
      await guardarProducto({
        id: prod.id,
        sku: prod.sku,
        nombre: prod.nombre,
        variante: prod.variante,
        marca: prod.marca,
        ubicacion: prod.ubicacion,
        categoria_id: prod.categoria_id,
        proveedor_id: prod.proveedor_id,
        unidad_id: prod.unidad_id,
        alicuota_iva_id: prod.alicuota_iva_id,
        costo_centavos: prod.costo_centavos,
        precio_centavos: prod.precio_centavos,
        stock_milli: prod.stock_milli,
        stock_min_milli: prod.stock_min_milli,
        stock_obj_milli: prod.stock_obj_milli,
        controla_stock: prod.controla_stock,
        es_pesable: prod.es_pesable,
        es_combo: prod.es_combo,
        favorito: prod.favorito,
        activo: !prod.activo,
        codigos: det.codigos,
        variantes: det.variantes,
        lotes: det.lotes,
        combo_componentes: det.combo_componentes,
      });
      setMensaje({
        tipo: "ok",
        texto: `${prod.nombre} ${prod.activo ? "desactivado" : "reactivado"}.`,
      });
      await cargarProductos();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cambiar el estado del producto."),
      });
    }
  }

  async function manejarGenerarSkuSugerido() {
    try {
      const sugerido = await previsualizarProximoSku({
        categoria_id: catId ? Number(catId) : null,
        nombre: nombre || undefined,
      });
      setSku(sugerido);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo sugerir el SKU."),
      });
    }
  }

  async function manejarCsvArchivo(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
      setMensaje({ tipo: "err", texto: "Seleccioná un archivo CSV válido (.csv)." });
      return;
    }
    if (file.size > MAX_BYTES_CSV) {
      setMensaje({ tipo: "err", texto: "El archivo CSV supera el límite permitido de 15 MB." });
      return;
    }
    try {
      const text = await file.text();
      setCsvTexto(text);
      setCsvPreview(null);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer el archivo CSV."),
      });
    }
  }

  async function ejecutarImportacionCsv() {
    if (importandoCsv) return;
    setImportandoCsv(true);
    try {
      const res = await importarProductosCsv(csvTexto, csvActualizar);
      setCsvPreview(null);
      setCsvTexto("");
      setConfirmarCsvAbierto(false);
      setMensaje({
        tipo: "ok",
        texto: `Importación completada: ${res.creados} creados, ${res.actualizados} actualizados, ${res.omitidos} omitidos.`,
      });
      await cargarTodo();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al importar el CSV."),
      });
    } finally {
      setImportandoCsv(false);
    }
  }

  function agregarCodigoLista() {
    const code = nuevoCodigo.trim();
    if (!code) return;
    const bultoMilli = parsearMilesimas(nuevoBulto || "1", false);
    if (bultoMilli === null) {
      setMensaje({ tipo: "err", texto: "Cantidad por bulto inválida." });
      return;
    }
    setCodigos((prev) => [
      ...prev,
      {
        id: 0,
        codigo: code,
        es_principal: prev.length === 0,
        cantidad_bulto_milli: bultoMilli,
      },
    ]);
    setNuevoCodigo("");
    setNuevoBulto("1");
  }

  async function manejarGuardarProducto(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);

    let costoC: number | null = null;
    if (puedeVerCosto && costoPesos.trim() !== "") {
      const parsed = parsearCentavosEs(costoPesos);
      if (parsed === null) {
        setMensaje({ tipo: "err", texto: "El costo ingresado no es válido." });
        return;
      }
      costoC = parsed;
    } else if (!puedeVerCosto && editId !== null) {
      // Sin permiso catalog.see_cost se envía null para que Rust preserve el costo real en DB.
      costoC = null;
    }

    const precioC = parsearCentavosEs(precioPesos);
    if (precioC === null) {
      setMensaje({ tipo: "err", texto: "El precio de venta ingresado no es válido." });
      return;
    }
    const stkMilli = parsearMilesimas(stockInicial || "0", true);
    if (stkMilli === null) {
      setMensaje({ tipo: "err", texto: "El stock inicial no es válido." });
      return;
    }

    const orig = detalleOriginal?.producto ?? null;

    try {
      await guardarProducto({
        id: editId,
        sku,
        nombre,
        // Preserva atributos existentes no editables aún en este formulario (FE-21).
        variante: orig?.variante ?? "",
        marca: orig?.marca ?? "",
        ubicacion: orig?.ubicacion ?? "",
        categoria_id: catId ? Number(catId) : null,
        proveedor_id: orig?.proveedor_id ?? null,
        unidad_id: orig?.unidad_id ?? (unidades[0]?.id ?? null),
        alicuota_iva_id: ivaId ? Number(ivaId) : (alicuotas[0]?.id ?? null),
        costo_centavos: costoC,
        precio_centavos: precioC,
        stock_milli: stkMilli,
        stock_min_milli: orig?.stock_min_milli ?? 0,
        stock_obj_milli: orig?.stock_obj_milli ?? 0,
        controla_stock: orig?.controla_stock ?? true,
        es_pesable: esPesable,
        es_combo: orig?.es_combo ?? false,
        favorito: orig?.favorito ?? false,
        activo: orig?.activo ?? true,
        codigos,
        variantes,
        lotes,
        combo_componentes: detalleOriginal?.combo_componentes ?? [],
      });
      setMensaje({
        tipo: "ok",
        texto: editId ? "Producto actualizado correctamente." : "Producto creado correctamente.",
      });
      limpiarFormulario();
      await cargarTodo();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el producto."),
      });
    }
  }

  async function manejarAjusteStock() {
    if (!editId) return;
    const deltaMilli = parsearMilesimasConSigno(ajusteDelta);
    if (deltaMilli === null || deltaMilli === 0) {
      setMensaje({ tipo: "err", texto: "Ingresá un ajuste de stock distinto de cero." });
      return;
    }
    try {
      const nuevo = await ajustarStock(editId, deltaMilli, ajusteMotivo);
      setStockInicial(formatearMilesimasEs(nuevo));
      setAjusteDelta("0");
      setAjusteMotivo("");
      setMensaje({
        tipo: "ok",
        texto: `Stock ajustado. Nuevo saldo: ${formatearMilesimasEs(nuevo)}.`,
      });
      await cargarTodo();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo ajustar el stock."),
      });
    }
  }

  async function manejarAltaCategoria(ev: FormEvent) {
    ev.preventDefault();
    try {
      const colorExistente =
        editCatId !== null
          ? editCatColor || categorias.find((c) => c.id === editCatId)?.color || ""
          : "";
      const colorToken =
        colorExistente ||
        (typeof document !== "undefined"
          ? getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()
          : "");
      await guardarCategoria({
        id: editCatId,
        nombre: nuevaCat,
        color: colorToken,
        orden: categorias.length,
        activa: true,
      });
      setEditCatId(null);
      setEditCatColor("");
      setNuevaCat("");
      toast.success(editCatId ? "Categoría actualizada." : "Categoría creada.");
      await cargarEstaticos();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la categoría."),
      });
    }
  }

  async function manejarAltaLista(ev: FormEvent) {
    ev.preventDefault();
    const ajusteBps = parsearBpsEs(nuevaListaAjustePct || "0", true);
    if (ajusteBps === null) {
      setMensaje({ tipo: "err", texto: "El porcentaje de ajuste de la lista no es válido." });
      return;
    }
    try {
      const orig = editListaId > 0 ? listas.find((l) => l.id === editListaId) : undefined;
      await guardarListaPrecio({
        id: editListaId,
        codigo: nuevaListaCod,
        nombre: nuevaListaNom,
        ajuste_bps: ajusteBps,
        predeterminada: editListaId > 0 ? (orig?.predeterminada ?? editListaPredeterminada) : false,
        activa: editListaId > 0 ? (orig?.activa ?? editListaActiva) : true,
      });
      setEditListaId(0);
      setEditListaPredeterminada(false);
      setEditListaActiva(true);
      setNuevaListaCod("");
      setNuevaListaNom("");
      setNuevaListaAjustePct("0");
      setMensaje({ tipo: "ok", texto: "Lista de precios guardada." });
      await cargarEstaticos();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la lista de precios."),
      });
    }
  }

  function construirFiltroAumento(motivo: string) {
    const pctBps = parsearBpsEs(pctAumento, true);
    const redondeoC = parsearCentavosEs(redondeoPesos || "0");
    if (pctBps === null) {
      setMensaje({ tipo: "err", texto: "El porcentaje de ajuste no es válido." });
      return null;
    }
    if (redondeoC === null) {
      setMensaje({ tipo: "err", texto: "El múltiplo de redondeo en pesos no es válido." });
      return null;
    }
    return {
      categoria_id: catAumentoId ? Number(catAumentoId) : null,
      proveedor_id: provAumentoId ? Number(provAumentoId) : null,
      campo: campoAumento,
      porcentaje_bps: pctBps,
      redondeo_multiplo_centavos: redondeoC,
      motivo,
    };
  }

  async function manejarPreviaAumento() {
    setMensaje(null);
    const filtro = construirFiltroAumento(motivoAumento || "Vista previa");
    if (!filtro) return;
    try {
      const res = await previsualizarAumentoMasivo(filtro);
      setPrevia(res);
      setMensaje({
        tipo: "info",
        texto: `Vista previa lista: ${formatearEnteroEs(res.length)} producto(s) afectados.`,
      });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar la vista previa."),
      });
    }
  }

  async function manejarAplicarAumento() {
    if (aplicandoAumento) return;
    setMensaje(null);
    const filtro = construirFiltroAumento(motivoAumento);
    if (!filtro) {
      setConfirmarAumentoAbierto(false);
      return;
    }
    setAplicandoAumento(true);
    try {
      const n = await aplicarAumentoMasivo(filtro);
      setConfirmarAumentoAbierto(false);
      setPrevia([]);
      setMotivoAumento("");
      setMensaje({
        tipo: "ok",
        texto: `Aumento masivo aplicado a ${formatearEnteroEs(n)} producto(s).`,
      });
      await cargarTodo();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo aplicar el aumento masivo."),
      });
    } finally {
      setAplicandoAumento(false);
    }
  }

  async function manejarGuardarBalanza(ev: FormEvent) {
    ev.preventDefault();
    try {
      const res = await guardarConfigBalanza(balanza);
      setBalanza(res);
      setMensaje({ tipo: "ok", texto: "Configuración de balanza EAN-13 guardada." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar la configuración de balanza."),
      });
    }
  }

  async function manejarGuardarPromo(ev: FormEvent) {
    ev.preventDefault();
    try {
      await guardarPromocion({
        id: editPromoId,
        nombre: promoNombre,
        tipo: promoTipo,
        reglas_json: promoRegla,
        desde: "",
        hasta: "",
        activa: true,
      });
      setEditPromoId(0);
      setPromoNombre("");
      setMensaje({ tipo: "ok", texto: "Promoción guardada." });
      await cargarEstaticos();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la promoción."),
      });
    }
  }

  return (
    <>
      <div className="encabezado-pagina">
        <h1>Catálogo, Precios y Balanzas</h1>
        <p>
          Productos, códigos de barras, listas de precios, aumentos masivos con historial de
          cambios, promociones y lectura de balanzas.
        </p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <div className="rubros-bar" role="tablist" aria-label="Secciones de catálogo">
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "productos"}
          className={`btn btn-sm ${pestana === "productos" ? "btn-primario" : ""}`}
          onClick={() => setPestana("productos")}
        >
          <Tag size={14} aria-hidden="true" /> Productos ({formatearEnteroEs(totalProductos)})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "auxiliares"}
          className={`btn btn-sm ${pestana === "auxiliares" ? "btn-primario" : ""}`}
          onClick={() => setPestana("auxiliares")}
        >
          Categorías / Listas / IVA
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "aumentos"}
          className={`btn btn-sm ${pestana === "aumentos" ? "btn-primario" : ""}`}
          onClick={() => setPestana("aumentos")}
        >
          <TrendingUp size={14} aria-hidden="true" /> Aumento masivo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "balanzas"}
          className={`btn btn-sm ${pestana === "balanzas" ? "btn-primario" : ""}`}
          onClick={() => setPestana("balanzas")}
        >
          <Scale size={14} aria-hidden="true" /> Balanzas y Promos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "csv"}
          className={`btn btn-sm ${pestana === "csv" ? "btn-primario" : ""}`}
          onClick={() => setPestana("csv")}
        >
          <FileSpreadsheet size={14} aria-hidden="true" /> Importar CSV
        </button>
      </div>

      {pestana === "productos" && (
        <>
          {puedeEditar && (
            <section className="card">
              <div className="card-head">
                <h2>{editId ? `Editar producto #${editId}` : "Alta de producto"}</h2>
                {editId && (
                  <button type="button" className="btn btn-sm" onClick={limpiarFormulario}>
                    Cancelar edición
                  </button>
                )}
              </div>
              <form className="acciones-fila" style={{ alignItems: "flex-end" }} onSubmit={(e) => void manejarGuardarProducto(e)}>
                <div className="campo" style={{ width: 120 }}>
                  <label htmlFor="cat-prod-sku">SKU</label>
                  <input
                    id="cat-prod-sku"
                    type="text"
                    placeholder="ART-0001"
                    aria-label="SKU del producto"
                    spellCheck={false}
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    required
                  />
                </div>
                <div className="campo" style={{ flex: 1, minWidth: 180 }}>
                  <label htmlFor="cat-prod-nom">Nombre</label>
                  <input
                    id="cat-prod-nom"
                    type="text"
                    placeholder="Nombre del artículo"
                    aria-label="Nombre del producto"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    required
                  />
                </div>
                {puedeVerCosto && (
                  <div className="campo" style={{ width: 112 }}>
                    <label htmlFor="cat-prod-costo">Costo ($)</label>
                    <input
                      id="cat-prod-costo"
                      type="text"
                      inputMode="decimal"
                      placeholder="0,00"
                      aria-label="Costo en pesos"
                      value={costoPesos}
                      onChange={(e) => setCostoPesos(e.target.value)}
                    />
                  </div>
                )}
                <div className="campo" style={{ width: 112 }}>
                  <label htmlFor="cat-prod-precio">Precio ($)</label>
                  <input
                    id="cat-prod-precio"
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    aria-label="Precio en pesos"
                    value={precioPesos}
                    onChange={(e) => setPrecioPesos(e.target.value)}
                    required
                  />
                </div>
                <div className="campo" style={{ width: 100 }}>
                  <label htmlFor="cat-prod-stock">Stock</label>
                  <input
                    id="cat-prod-stock"
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    aria-label="Stock inicial"
                    value={stockInicial}
                    onChange={(e) => setStockInicial(e.target.value)}
                    disabled={editId !== null}
                  />
                </div>
                <div className="campo" style={{ minWidth: 140 }}>
                  <label htmlFor="cat-prod-cat">Categoría</label>
                  <select
                    id="cat-prod-cat"
                    aria-label="Categoría"
                    value={catId}
                    onChange={(e) => setCatId(e.target.value)}
                  >
                    <option value="">Sin categoría</option>
                    {categorias.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo" style={{ minWidth: 120 }}>
                  <label htmlFor="cat-prod-iva">IVA</label>
                  <select
                    id="cat-prod-iva"
                    aria-label="IVA"
                    value={ivaId}
                    onChange={(e) => setIvaId(e.target.value)}
                  >
                    <option value="">Por defecto</option>
                    {alicuotas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="chip" style={{ cursor: "pointer", minHeight: 40 }}>
                  <input
                    type="checkbox"
                    checked={esPesable}
                    onChange={(e) => setEsPesable(e.target.checked)}
                  />{" "}
                  Pesable
                </label>
                <button type="submit" className="btn btn-primario">
                  <Plus size={15} aria-hidden="true" /> {editId ? "Actualizar" : "Guardar"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void manejarGenerarSkuSugerido()}
                >
                  <Sparkles size={14} aria-hidden="true" /> Sugerir SKU
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void generarSkusFaltantes()
                      .then((n) => {
                        setMensaje({
                          tipo: "ok",
                          texto: `Se generaron ${n} SKU${n === 1 ? "" : "s"} faltantes.`,
                        });
                        return cargarProductos();
                      })
                      .catch((err) =>
                        setMensaje({
                          tipo: "err",
                          texto: extraerMensajeError(err, "No se pudieron generar los SKUs."),
                        }),
                      )
                  }
                >
                  Completar SKUs
                </button>
              </form>

              {editId !== null && (
                <div style={{ marginTop: 12 }}>
                  <SelectorImagenProducto
                    nombreReferencia={nombre || sku}
                    dataUrl={imgDataUrl}
                    alt={imgAlt}
                    cargando={subiendoImg}
                    onAltChange={setImgAlt}
                    onSeleccionarArchivo={async (base64, _mime, altSug) => {
                      setSubiendoImg(true);
                      try {
                        const res = await guardarImagenProducto(editId, base64, altSug);
                        const dataUrl = await obtenerImagenDataUrl(res.hash, "full");
                        setImgDataUrl(dataUrl);
                        setImgAlt(res.alt);
                        setMensaje({ tipo: "ok", texto: "Imagen WebP optimizada y guardada." });
                        await cargarProductos();
                      } catch (err) {
                        setMensaje({
                          tipo: "err",
                          texto: extraerMensajeError(err, "No se pudo guardar la imagen."),
                        });
                      } finally {
                        setSubiendoImg(false);
                      }
                    }}
                    onQuitar={async () => {
                      setSubiendoImg(true);
                      try {
                        await eliminarImagenProducto(editId);
                        setImgDataUrl(null);
                        setImgAlt("");
                        setMensaje({ tipo: "ok", texto: "Imagen eliminada." });
                        await cargarProductos();
                      } catch (err) {
                        setMensaje({
                          tipo: "err",
                          texto: extraerMensajeError(err, "No se pudo quitar la imagen."),
                        });
                      } finally {
                        setSubiendoImg(false);
                      }
                    }}
                  />
                </div>
              )}

              {variantesActivas && (
                <div className="form-stack" style={{ marginTop: 12 }}>
                  <strong style={{ fontSize: "0.9rem" }}>Variantes (talles / colores / medidas)</strong>
                  <div className="acciones-fila">
                    <input
                      type="text"
                      placeholder='Atributos (ej. Talle M / Negro)'
                      aria-label="Atributos de variante"
                      value={nuevaVarAttr}
                      onChange={(e) => setNuevaVarAttr(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="SKU variante"
                      aria-label="SKU de variante"
                      value={nuevaVarSku}
                      onChange={(e) => setNuevaVarSku(e.target.value)}
                    />
                    <div className="input-afijo" style={{ width: 112 }}>
                      <span className="input-afijo-tag" aria-hidden="true">
                        +$
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        aria-label="Precio extra de variante"
                        value={nuevaVarExtra}
                        onChange={(e) => setNuevaVarExtra(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!nuevaVarAttr.trim()) return;
                        const extraC = parsearCentavosEs(nuevaVarExtra || "0") ?? 0;
                        setVariantes((prev) => [
                          ...prev,
                          {
                            id: 0,
                            atributos_json: JSON.stringify({ etiqueta: nuevaVarAttr.trim() }),
                            sku_variante: nuevaVarSku.trim(),
                            stock_milli: 0,
                            precio_extra_centavos: extraC,
                            activa: true,
                          },
                        ]);
                        setNuevaVarAttr("");
                        setNuevaVarSku("");
                        setNuevaVarExtra("0");
                      }}
                    >
                      Agregar variante
                    </button>
                  </div>
                  {variantes.map((v, idx) => (
                    <div key={`${v.id}-${v.sku_variante}-${idx}`} className="acciones-fila">
                      <MiniaturaProducto
                        src={v.imagen_hash ? thumbs[v.imagen_hash] : undefined}
                        alt={v.imagen_alt || v.sku_variante || "Variante"}
                        nombre={v.sku_variante || "VAR"}
                        tamano={36}
                      />
                      <span className="chip info mono">
                        {v.atributos_json} · {v.sku_variante || "s/SKU"} · +
                        {formatearCentavosEs(v.precio_extra_centavos)}
                      </span>
                      {v.id > 0 && (
                        <>
                          <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                            Foto
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="sr-only"
                              onChange={async (ev) => {
                                const file = ev.target.files?.[0];
                                ev.target.value = "";
                                if (!file) return;
                                if (!MIMES_IMAGEN_PERMITIDOS.has(file.type)) {
                                  setMensaje({
                                    tipo: "err",
                                    texto: "Formato de imagen no permitido. Usá PNG, JPG o WEBP.",
                                  });
                                  return;
                                }
                                if (file.size > MAX_BYTES_IMAGEN_VARIANTE) {
                                  setMensaje({
                                    tipo: "err",
                                    texto: "La imagen supera el tamaño máximo de 10 MB.",
                                  });
                                  return;
                                }
                                try {
                                  const raw = await new Promise<string>((resolve, reject) => {
                                    const reader = new FileReader();
                                    reader.onload = () =>
                                      resolve(
                                        typeof reader.result === "string" ? reader.result : "",
                                      );
                                    reader.onerror = () =>
                                      reject(new Error("No se pudo leer el archivo de imagen."));
                                    reader.readAsDataURL(file);
                                  });
                                  const b64 = raw.includes(",") ? (raw.split(",")[1] ?? "") : raw;
                                  const res = await guardarImagenVariante(
                                    v.id,
                                    b64,
                                    `${nombre} ${v.sku_variante}`.trim(),
                                  );
                                  const url = await obtenerImagenDataUrl(res.hash, "thumb");
                                  if (url) setThumbs((prev) => ({ ...prev, [res.hash]: url }));
                                  setVariantes((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, imagen_hash: res.hash, imagen_alt: res.alt }
                                        : x,
                                    ),
                                  );
                                  setMensaje({ tipo: "ok", texto: "Foto de variante guardada." });
                                } catch (err) {
                                  setMensaje({
                                    tipo: "err",
                                    texto: extraerMensajeError(
                                      err,
                                      "No se pudo guardar la foto de la variante.",
                                    ),
                                  });
                                }
                              }}
                            />
                          </label>
                          {v.imagen_hash && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                void eliminarImagenVariante(v.id)
                                  .then(() =>
                                    setVariantes((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, imagen_hash: "" } : x,
                                      ),
                                    ),
                                  )
                                  .catch((err) =>
                                    setMensaje({
                                      tipo: "err",
                                      texto: extraerMensajeError(err, "No se pudo quitar la foto."),
                                    }),
                                  )
                              }
                            >
                              Quitar foto
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Quitar variante ${v.sku_variante || idx}`}
                        onClick={() => setVariantes((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {lotesActivos && (
                <div className="form-stack" style={{ marginTop: 12 }}>
                  <strong style={{ fontSize: "0.9rem" }}>Lotes y vencimientos (FEFO)</strong>
                  <div className="acciones-fila">
                    <input
                      type="text"
                      placeholder="Código de lote"
                      aria-label="Código de lote"
                      value={nuevoLoteCod}
                      onChange={(e) => setNuevoLoteCod(e.target.value)}
                    />
                    <input
                      type="date"
                      aria-label="Fecha de vencimiento"
                      value={nuevoLoteVence}
                      onChange={(e) => setNuevoLoteVence(e.target.value)}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Cantidad"
                      aria-label="Cantidad del lote"
                      value={nuevoLoteCant}
                      onChange={(e) => setNuevoLoteCant(e.target.value)}
                      style={{ width: 100 }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const cant = parsearMilesimas(nuevoLoteCant, false);
                        if (!nuevoLoteCod.trim() || !cant) return;
                        setLotes((prev) => [
                          ...prev,
                          {
                            id: 0,
                            lote: nuevoLoteCod.trim(),
                            vence_el: nuevoLoteVence,
                            cantidad_milli: cant,
                          },
                        ]);
                        setNuevoLoteCod("");
                        setNuevoLoteVence("");
                        setNuevoLoteCant("1");
                      }}
                    >
                      Agregar lote
                    </button>
                  </div>
                  <div className="acciones-fila">
                    {lotes.map((lt, idx) => (
                      <span key={`${lt.lote}-${idx}`} className="chip info mono">
                        {lt.lote} ({lt.vence_el || "s/vto"}) · {formatearMilesimasEs(lt.cantidad_milli)}
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ minHeight: 24, minWidth: 24, padding: "0 4px", marginLeft: 4 }}
                          aria-label={`Quitar lote ${lt.lote}`}
                          onClick={() => setLotes((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {seriesActivas && editId !== null && (
                <div className="form-stack" style={{ marginTop: 12 }}>
                  <strong style={{ fontSize: "0.9rem" }}>Series y garantías</strong>
                  <div className="acciones-fila">
                    <input
                      type="text"
                      placeholder="N° de serie / IMEI"
                      aria-label="Número de serie o IMEI"
                      value={nuevaSerie}
                      onChange={(e) => setNuevaSerie(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0}
                      max={3650}
                      aria-label="Días de garantía"
                      value={nuevaGarantiaDias}
                      onChange={(e) => setNuevaGarantiaDias(e.target.value)}
                      style={{ width: 100 }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!nuevaSerie.trim()) return;
                        void guardarSerieProducto({
                          producto_id: editId,
                          serie: nuevaSerie.trim(),
                          garantia_dias: parsearEnteroNoNegativo(nuevaGarantiaDias, 3650) ?? 180,
                        })
                          .then((s) => {
                            setSeries((prev) => [s, ...prev]);
                            setNuevaSerie("");
                            setMensaje({ tipo: "ok", texto: `Serie ${s.serie} registrada.` });
                          })
                          .catch((err) =>
                            setMensaje({
                              tipo: "err",
                              texto: extraerMensajeError(err, "No se pudo guardar la serie."),
                            }),
                          );
                      }}
                    >
                      Agregar serie
                    </button>
                  </div>
                  <div className="acciones-fila">
                    {series.map((s) => (
                      <span key={s.id} className="chip info mono">
                        {s.serie} ({s.estado} · {s.garantia_dias}d)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="acciones-fila" style={{ marginTop: 10 }}>
                <input
                  type="text"
                  placeholder="Código de barras / bulto"
                  aria-label="Código de barras adicional"
                  spellCheck={false}
                  value={nuevoCodigo}
                  onChange={(e) => setNuevoCodigo(e.target.value)}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Unid. por bulto"
                  aria-label="Unidades por bulto"
                  value={nuevoBulto}
                  onChange={(e) => setNuevoBulto(e.target.value)}
                />
                <button type="button" className="btn btn-sm" onClick={agregarCodigoLista}>
                  Agregar código
                </button>
                {codigos.map((cb, idx) => (
                  <span key={`${cb.codigo}-${idx}`} className="chip info">
                    {cb.codigo} ×{formatearMilesimasEs(cb.cantidad_bulto_milli)}
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ minHeight: 24, minWidth: 24, padding: "0 4px", marginLeft: 4 }}
                      aria-label={`Quitar código ${cb.codigo}`}
                      onClick={() => setCodigos((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>

              {editId !== null && (
                <div className="acciones-fila" style={{ marginTop: 10 }}>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Delta stock (+/-)"
                    aria-label="Ajuste de stock"
                    value={ajusteDelta}
                    onChange={(e) => setAjusteDelta(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Motivo del ajuste de stock"
                    aria-label="Motivo del ajuste de stock"
                    value={ajusteMotivo}
                    onChange={(e) => setAjusteMotivo(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void manejarAjusteStock()}
                  >
                    Ajustar stock (Kardex)
                  </button>
                </div>
              )}
            </section>
          )}

          <section className="card form-stack">
            <div className="card-head">
              <h2>Listado de productos ({totalProductos})</h2>
            </div>
            <FiltrosColapsables
              ariaLabel="Filtros del catálogo"
              claveStorage="mostrador_catalogo_filtros"
              filtrosActivos={((): FiltroActivoResumen[] => {
                const res: FiltroActivoResumen[] = [];
                if (catFiltroId) {
                  const cat = categorias.find((c) => String(c.id) === catFiltroId);
                  res.push({
                    clave: "cat",
                    etiqueta: cat ? cat.nombre : "Categoría",
                    onQuitar: () => {
                      setCatFiltroId("");
                      setOffset(0);
                    },
                  });
                }
                if (estadoFiltro !== "activos") {
                  res.push({
                    clave: "est",
                    etiqueta: estadoFiltro === "inactivos" ? "Inactivos" : "Activos e inactivos",
                    onQuitar: () => {
                      setEstadoFiltro("activos");
                      setOffset(0);
                    },
                  });
                }
                if (tipoFiltro !== "todos") {
                  res.push({
                    clave: "tipo",
                    etiqueta:
                      tipoFiltro === "combo"
                        ? "Combos"
                        : tipoFiltro === "pesable"
                          ? "Pesables"
                          : "Simples",
                    onQuitar: () => setTipoFiltro("todos"),
                  });
                }
                if (soloBajoStock) {
                  res.push({
                    clave: "bajo",
                    etiqueta: "Bajo stock",
                    onQuitar: () => {
                      setSoloBajoStock(false);
                      setOffset(0);
                    },
                  });
                }
                if (soloSinStock) {
                  res.push({
                    clave: "sin_stock",
                    etiqueta: "Sin stock",
                    onQuitar: () => setSoloSinStock(false),
                  });
                }
                return res;
              })()}
              onLimpiarTodo={() => {
                setCatFiltroId("");
                setEstadoFiltro("activos");
                setTipoFiltro("todos");
                setSoloBajoStock(false);
                setSoloSinStock(false);
                setOffset(0);
              }}
              buscador={
                <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                  <Search size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <input
                    type="search"
                    aria-label="Buscar producto por SKU, nombre o código"
                    placeholder="Buscar SKU, nombre o código…"
                    value={busqueda}
                    onChange={(e) => {
                      setBusqueda(e.target.value);
                      setOffset(0);
                    }}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                </div>
              }
              accionesDerecha={
                <button type="button" className="btn btn-sm" onClick={() => void cargarTodo()}>
                  <RefreshCw size={14} aria-hidden="true" /> Refrescar
                </button>
              }
            >
              <div className="campo">
                <label htmlFor="cat-filtro-cat">Categoría</label>
                <Combobox
                  id="cat-filtro-cat"
                  opciones={[
                    { valor: "", etiqueta: "Todas las categorías" },
                    ...categorias.map((c) => ({ valor: String(c.id), etiqueta: c.nombre })),
                  ]}
                  valor={catFiltroId}
                  placeholder="Todas las categorías"
                  onChange={(val) => {
                    setCatFiltroId(val);
                    setOffset(0);
                  }}
                />
              </div>
              <Select
                id="cat-filtro-estado"
                etiqueta="Estado"
                value={estadoFiltro}
                onChange={(e) => {
                  setEstadoFiltro(e.target.value as "todos" | "activos" | "inactivos");
                  setOffset(0);
                }}
                opciones={[
                  { valor: "activos", etiqueta: "Solo activos" },
                  { valor: "todos", etiqueta: "Activos e inactivos" },
                  { valor: "inactivos", etiqueta: "Solo inactivos" },
                ]}
              />
              <Select
                id="cat-filtro-tipo"
                etiqueta="Tipo de producto"
                value={tipoFiltro}
                onChange={(e) =>
                  setTipoFiltro(e.target.value as "todos" | "simple" | "combo" | "pesable")
                }
                opciones={[
                  { valor: "todos", etiqueta: "Todos" },
                  { valor: "simple", etiqueta: "Simples" },
                  { valor: "combo", etiqueta: "Combos" },
                  { valor: "pesable", etiqueta: "Pesables" },
                ]}
              />
              <Switch
                etiqueta="Solo bajo stock"
                activo={soloBajoStock}
                onChange={(v) => {
                  setSoloBajoStock(v);
                  setOffset(0);
                }}
              />
              <Switch
                etiqueta="Solo sin stock"
                activo={soloSinStock}
                onChange={setSoloSinStock}
              />
            </FiltrosColapsables>
            <div
              ref={listaScrollRef}
              className="lista-virtual-contenedor"
              tabIndex={0}
              role="region"
              aria-label="Listado de productos"
            >
              <div role="table" aria-label="Tabla de productos" style={{ width: "100%" }}>
                <div role="rowgroup">
                  <div
                    className={`virtual-fila-grid virtual-fila-head ${puedeEditar ? "" : "sin-acciones"}`}
                    role="row"
                  >
                    <span role="columnheader">SKU</span>
                    <span role="columnheader">Producto</span>
                    <span role="columnheader" className="virtual-col-desktop">
                      Categoría
                    </span>
                    <span role="columnheader" className="virtual-col-desktop">
                      IVA
                    </span>
                    <span role="columnheader" style={{ textAlign: "right" }}>
                      Precio
                    </span>
                    <span
                      role="columnheader"
                      style={{ textAlign: "right" }}
                      className="virtual-col-desktop"
                    >
                      Stock
                    </span>
                    {puedeEditar && <span role="columnheader">Acciones</span>}
                  </div>
                </div>
                {productos.length === 0 ? (
                  <div role="rowgroup">
                    <div role="row">
                      <div role="cell" className="texto-suave" style={{ padding: 14 }}>
                        Sin productos para mostrar.
                      </div>
                    </div>
                  </div>
                ) : (
                  (() => {
                    const vItems = virtualizer.getVirtualItems();
                    const filas =
                      vItems.length > 0
                        ? vItems
                        : productos.slice(0, 40).map((_p, index) => ({
                            index,
                            start: index * 56,
                            size: 56,
                            key: productos[index]?.id ?? index,
                          }));
                    const totalSize =
                      vItems.length > 0 ? virtualizer.getTotalSize() : filas.length * 56;
                    return (
                      <div
                        role="rowgroup"
                        style={{
                          height: `${totalSize}px`,
                          width: "100%",
                          position: "relative",
                        }}
                      >
                        {filas.map((vr) => {
                          const p = productos[vr.index];
                          if (!p) return null;
                          return (
                            <div
                              key={String(vr.key)}
                              data-index={vr.index}
                              role="row"
                              className={`virtual-fila-grid ${puedeEditar ? "" : "sin-acciones"}`}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                width: "100%",
                                height: `${vr.size}px`,
                                transform: `translateY(${vr.start}px)`,
                              }}
                            >
                              <span role="cell" className="mono sku-wrap" title={p.sku}>
                                {truncarMedio(p.sku, 14)}
                              </span>
                              <div
                                role="cell"
                                dir="auto"
                                className="acciones-fila"
                                style={{ gap: 8, flexWrap: "nowrap", minWidth: 0 }}
                              >
                                <MiniaturaProducto
                                  src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                                  alt={p.imagen_alt || p.nombre}
                                  nombre={p.nombre}
                                  tamano={32}
                                />
                                <span
                                  style={{
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                    minWidth: 0,
                                  }}
                                  title={p.nombre}
                                >
                                  {p.nombre}
                                  {!p.activo && (
                                    <>
                                      {" "}
                                      <span className="chip warn">Inactivo</span>
                                    </>
                                  )}
                                </span>
                              </div>
                              <span role="cell" className="virtual-col-desktop">
                                {p.categoria_nombre || "—"}
                              </span>
                              <span role="cell" className="mono virtual-col-desktop">
                                {formatearBpsEs(p.alicuota_iva_bps, 1)}
                              </span>
                              <strong role="cell" className="mono" style={{ textAlign: "right" }}>
                                {formatearCentavosEs(p.precio_centavos)}
                              </strong>
                              <span
                                role="cell"
                                className="mono virtual-col-desktop"
                                style={{ textAlign: "right" }}
                              >
                                {formatearMilesimasEs(p.stock_milli)} {p.unidad_codigo}
                              </span>
                              {puedeEditar && (
                                <div
                                  role="cell"
                                  className="acciones-fila"
                                  style={{ gap: 4, flexWrap: "nowrap" }}
                                >
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    aria-label={`Editar ${p.nombre}`}
                                    onClick={() => void manejarEditarProducto(p.id)}
                                  >
                                    <Pencil size={13} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    aria-label={`${p.activo ? "Pausar" : "Activar"} ${p.nombre}`}
                                    onClick={() => void manejarToggleActivo(p)}
                                  >
                                    <Power size={13} aria-hidden="true" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>
            </div>
            {totalProductos > LIMITE_PAGINA && (
              <div className="acciones-fila" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - LIMITE_PAGINA))}
                >
                  Anterior
                </button>
                <span className="texto-suave mono">
                  {formatearEnteroEs(offset + 1)}–
                  {formatearEnteroEs(Math.min(offset + productos.length, totalProductos))} de{" "}
                  {formatearEnteroEs(totalProductos)}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={offset + LIMITE_PAGINA >= totalProductos}
                  onClick={() => setOffset(offset + LIMITE_PAGINA)}
                >
                  Siguiente
                </button>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Kardex reciente {editId ? `(Producto #${editId})` : "(Global)"}</h2>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Kardex reciente">
              <table className="data">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>SKU</th>
                    <th>Tipo</th>
                    <th>Delta</th>
                    <th>Resultante</th>
                    <th>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {kardex.map((k) => (
                    <tr key={k.id}>
                      <td className="mono">{k.fecha}</td>
                      <td className="mono">{k.sku}</td>
                      <td>{k.tipo}</td>
                      <td className="mono">{formatearMilesimasEs(k.delta_milli)}</td>
                      <td className="mono">{formatearMilesimasEs(k.stock_resultante_milli)}</td>
                      <td>{k.motivo}</td>
                    </tr>
                  ))}
                  {kardex.length === 0 && (
                    <tr>
                      <td colSpan={6} className="texto-suave">
                        Sin movimientos de stock registrados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {pestana === "auxiliares" && (
        <div className="modulos-grid">
          <section className="card">
            <h2>Categorías ({categorias.length})</h2>
            {puedeEditar && (
              <form className="acciones-fila" onSubmit={(e) => void manejarAltaCategoria(e)}>
                <input
                  type="text"
                  placeholder="Nueva categoría"
                  aria-label="Nombre de nueva categoría"
                  value={nuevaCat}
                  onChange={(e) => setNuevaCat(e.target.value)}
                  required
                />
                <button type="submit" className="btn btn-primario btn-sm">
                  {editCatId !== null ? "Actualizar" : "Agregar"}
                </button>
                {editCatId !== null && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEditCatId(null);
                      setEditCatColor("");
                      setNuevaCat("");
                    }}
                  >
                    Cancelar
                  </button>
                )}
              </form>
            )}
            <ul>
              {categorias.map((c) => (
                <li key={c.id} className="acciones-fila" style={{ marginBottom: 4 }}>
                  <span>{c.nombre}</span>
                  {puedeEditar && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setEditCatId(c.id);
                        setEditCatColor(c.color);
                        setNuevaCat(c.nombre);
                      }}
                    >
                      <Edit3 size={12} aria-hidden="true" /> Editar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h2>
              Listas de precios ({listas.length}){" "}
              {!listasActivas && <span className="chip warn">Módulo desactivado</span>}
            </h2>
            {puedeEditar && (
              <form className="acciones-fila" onSubmit={(e) => void manejarAltaLista(e)}>
                <input
                  type="text"
                  placeholder="Código (ej. may)"
                  aria-label="Código de lista"
                  spellCheck={false}
                  value={nuevaListaCod}
                  onChange={(e) => setNuevaListaCod(e.target.value)}
                  required
                />
                <input
                  type="text"
                  placeholder="Nombre"
                  aria-label="Nombre de lista"
                  value={nuevaListaNom}
                  onChange={(e) => setNuevaListaNom(e.target.value)}
                  required
                />
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="% ajuste"
                  aria-label="Porcentaje de ajuste de la lista"
                  value={nuevaListaAjustePct}
                  onChange={(e) => setNuevaListaAjustePct(e.target.value)}
                />
                <button type="submit" className="btn btn-primario btn-sm">
                  {editListaId > 0 ? "Actualizar" : "Agregar"}
                </button>
                {editListaId > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEditListaId(0);
                      setEditListaPredeterminada(false);
                      setEditListaActiva(true);
                      setNuevaListaCod("");
                      setNuevaListaNom("");
                      setNuevaListaAjustePct("0");
                    }}
                  >
                    Cancelar
                  </button>
                )}
              </form>
            )}
            <ul>
              {listas.map((l) => (
                <li key={l.id} className="acciones-fila" style={{ marginBottom: 4 }}>
                  <span>
                    <strong>{l.nombre}</strong> ({formatearBpsEs(l.ajuste_bps, 1)})
                  </span>
                  {puedeEditar && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setEditListaId(l.id);
                        setEditListaPredeterminada(l.predeterminada);
                        setEditListaActiva(l.activa);
                        setNuevaListaCod(l.codigo);
                        setNuevaListaNom(l.nombre);
                        setNuevaListaAjustePct(String(l.ajuste_bps / 100).replace(".", ","));
                      }}
                    >
                      <Edit3 size={12} aria-hidden="true" /> Editar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h2>Alícuotas IVA (ARCA)</h2>
            <ul>
              {alicuotas.map((a) => (
                <li key={a.id}>
                  Cód. {a.codigo_arca} — <strong>{a.nombre}</strong> (
                  {formatearBpsEs(a.tasa_bps, 1)})
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {pestana === "aumentos" && (
        <>
          <section className="card">
            <h2>Aumento masivo con vista previa</h2>
            <div className="acciones-fila">
              <select
                aria-label="Campo a ajustar"
                value={campoAumento}
                onChange={(e) => {
                  setCampoAumento(e.target.value as "precio" | "costo");
                  setPrevia([]);
                }}
              >
                <option value="precio">Precio de venta</option>
                {puedeVerCosto && <option value="costo">Costo</option>}
              </select>
              <select
                aria-label="Categoría del aumento masivo"
                value={catAumentoId}
                onChange={(e) => {
                  setCatAumentoId(e.target.value);
                  setPrevia([]);
                }}
              >
                <option value="">Todas las categorías</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
              <select
                aria-label="Proveedor del aumento masivo"
                value={provAumentoId}
                onChange={(e) => {
                  setProvAumentoId(e.target.value);
                  setPrevia([]);
                }}
              >
                <option value="">Todos los proveedores</option>
                {proveedores.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.nombre}
                  </option>
                ))}
              </select>
              <input
                type="text"
                inputMode="decimal"
                placeholder="% ajuste"
                aria-label="Porcentaje de ajuste"
                value={pctAumento}
                onChange={(e) => {
                  setPctAumento(e.target.value);
                  setPrevia([]);
                }}
              />
              <input
                type="text"
                inputMode="decimal"
                placeholder="Redondeo $"
                aria-label="Redondeo en pesos"
                value={redondeoPesos}
                onChange={(e) => {
                  setRedondeoPesos(e.target.value);
                  setPrevia([]);
                }}
              />
              <input
                type="text"
                placeholder="Motivo obligatorio"
                aria-label="Motivo del aumento masivo"
                value={motivoAumento}
                onChange={(e) => setMotivoAumento(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                disabled={!puedeEditar || aplicandoAumento}
                onClick={() => void manejarPreviaAumento()}
              >
                Previsualizar
              </button>
              <button
                type="button"
                className="btn btn-primario"
                disabled={
                  !puedeEditar || aplicandoAumento || previa.length === 0 || !motivoAumento.trim()
                }
                onClick={() => setConfirmarAumentoAbierto(true)}
              >
                Aplicar a {formatearEnteroEs(previa.length)}
              </button>
            </div>

            {previa.length > 0 && (
              <div
                className="table-wrap"
                style={{ marginTop: 12 }}
                tabIndex={0}
                role="region"
                aria-label="Vista previa de aumento masivo"
              >
                <table className="data">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Producto</th>
                      <th>Anterior</th>
                      <th>Nuevo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.slice(0, 50).map((it) => (
                      <tr key={it.producto_id}>
                        <td className="mono">{it.sku}</td>
                        <td dir="auto">{it.nombre}</td>
                        <td className="mono">{formatearCentavosEs(it.valor_anterior_centavos)}</td>
                        <td className="mono">
                          <strong>{formatearCentavosEs(it.valor_nuevo_centavos)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Historial reciente de precios</h2>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Historial de precios">
              <table className="data">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>SKU</th>
                    <th>Campo</th>
                    <th>Anterior</th>
                    <th>Nuevo</th>
                    <th>Origen / Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {historial.map((h) => (
                    <tr key={h.id}>
                      <td className="mono">{h.fecha}</td>
                      <td className="mono">{h.sku}</td>
                      <td>{h.campo}</td>
                      <td className="mono">{formatearCentavosEs(h.valor_anterior_centavos)}</td>
                      <td className="mono">{formatearCentavosEs(h.valor_nuevo_centavos)}</td>
                      <td>
                        {h.origen}: {h.motivo}
                      </td>
                    </tr>
                  ))}
                  {historial.length === 0 && (
                    <tr>
                      <td colSpan={6} className="texto-suave">
                        Sin cambios registrados aún.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {pestana === "balanzas" && (
        <div className="modulos-grid">
          <section className="card">
            <h2>
              Configuración de Balanzas EAN-13 (20–29){" "}
              {!balanzasActivas && <span className="chip warn">Desactivado</span>}
            </h2>
            <form onSubmit={(e) => void manejarGuardarBalanza(e)} className="acciones-fila">
              <label className="chip">
                <input
                  type="checkbox"
                  checked={balanza.habilitada}
                  disabled={!puedeConfig}
                  onChange={(e) => setBalanza({ ...balanza, habilitada: e.target.checked })}
                />{" "}
                Habilitada
              </label>
              <label>
                Prefijo peso
                <input
                  type="text"
                  maxLength={2}
                  disabled={!puedeConfig}
                  value={balanza.prefijo_peso}
                  onChange={(e) => setBalanza({ ...balanza, prefijo_peso: e.target.value })}
                />
              </label>
              <label>
                Prefijo precio
                <input
                  type="text"
                  maxLength={2}
                  disabled={!puedeConfig}
                  value={balanza.prefijo_precio}
                  onChange={(e) => setBalanza({ ...balanza, prefijo_precio: e.target.value })}
                />
              </label>
              <label>
                Dígitos código
                <input
                  type="number"
                  min={3}
                  max={7}
                  disabled={!puedeConfig}
                  value={balanza.largo_codigo}
                  onChange={(e) =>
                    setBalanza({
                      ...balanza,
                      largo_codigo: parsearEnteroNoNegativo(e.target.value, 7) ?? 5,
                    })
                  }
                />
              </label>
              <label>
                Dígitos valor
                <input
                  type="number"
                  min={3}
                  max={7}
                  disabled={!puedeConfig}
                  value={balanza.largo_valor}
                  onChange={(e) =>
                    setBalanza({
                      ...balanza,
                      largo_valor: parsearEnteroNoNegativo(e.target.value, 7) ?? 5,
                    })
                  }
                />
              </label>
              <button type="submit" className="btn btn-primario" disabled={!puedeConfig}>
                Guardar reglas
              </button>
            </form>
          </section>

          <section className="card">
            <h2>
              Promociones ({promos.length}){" "}
              {!combosActivos && <span className="chip warn">Desactivado</span>}
            </h2>
            {puedeEditar && (
              <form onSubmit={(e) => void manejarGuardarPromo(e)} className="acciones-fila">
                <input
                  type="text"
                  placeholder="Nombre (ej. 2×1 Alfajores)"
                  aria-label="Nombre de promoción"
                  value={promoNombre}
                  onChange={(e) => setPromoNombre(e.target.value)}
                  required
                />
                <select
                  aria-label="Tipo de promoción"
                  value={promoTipo}
                  onChange={(e) => setPromoTipo(e.target.value)}
                >
                  <option value="nxm">Lleva N paga M</option>
                  <option value="descuento_pct">% Descuento</option>
                  <option value="precio_fijo">Precio fijo</option>
                </select>
                <input
                  type="text"
                  aria-label="Regla JSON de promoción"
                  spellCheck={false}
                  value={promoRegla}
                  onChange={(e) => setPromoRegla(e.target.value)}
                />
                <button type="submit" className="btn btn-primario btn-sm">
                  {editPromoId > 0 ? "Actualizar" : "Guardar"}
                </button>
              </form>
            )}
            <ul>
              {promos.map((p) => (
                <li key={p.id} className="acciones-fila" style={{ marginBottom: 4 }}>
                  <span>
                    <strong>{p.nombre}</strong> · {p.tipo}
                  </span>
                  {puedeEditar && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setEditPromoId(p.id);
                        setPromoNombre(p.nombre);
                        setPromoTipo(p.tipo);
                        setPromoRegla(p.reglas_json);
                      }}
                    >
                      <Edit3 size={12} aria-hidden="true" /> Editar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {pestana === "csv" && (
        <section className="card form-stack">
          <div className="card-head">
            <h2>Importación masiva de productos (CSV / Excel)</h2>
            <label className="btn btn-sm" style={{ cursor: "pointer" }}>
              Cargar archivo .csv
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => void manejarCsvArchivo(e)}
              />
            </label>
          </div>
          <p className="texto-suave">
            Acepta UTF-8 (con o sin BOM) y delimitador <code>;</code> o <code>,</code>. Columnas
            admitidas: <code>sku;nombre;precio;costo;stock;categoria;codigo_barras</code>.
          </p>
          <textarea
            rows={5}
            aria-label="Contenido CSV de productos"
            className="mono"
            placeholder="sku;nombre;precio;costo;stock;categoria&#10;ART-100;Gaseosa 2L;2800;1900;24;Bebidas"
            value={csvTexto}
            onChange={(e) => {
              setCsvTexto(e.target.value);
              setCsvPreview(null);
            }}
          />
          <div className="acciones-fila">
            <label className="check-inline">
              <input
                type="checkbox"
                checked={csvActualizar}
                disabled={importandoCsv}
                onChange={(e) => setCsvActualizar(e.target.checked)}
              />
              <span>Actualizar productos existentes si coincide el SKU</span>
            </label>
            <button
              type="button"
              className="btn"
              disabled={!csvTexto.trim() || importandoCsv}
              onClick={() =>
                void previsualizarImportacionCsv(csvTexto)
                  .then((prev) => {
                    setCsvPreview(prev);
                    setMensaje({
                      tipo: "info",
                      texto: `Vista previa: ${prev.validas} válidas, ${prev.duplicadas} existentes, ${prev.errores.length} errores.`,
                    });
                  })
                  .catch((err) =>
                    setMensaje({
                      tipo: "err",
                      texto: extraerMensajeError(err, "No se pudo analizar el CSV."),
                    }),
                  )
              }
            >
              Previsualizar CSV
            </button>
            <button
              type="button"
              className="btn btn-primario"
              disabled={!puedeEditar || !csvPreview || importandoCsv}
              onClick={() => {
                if (csvActualizar && csvPreview && csvPreview.duplicadas > 0) {
                  setConfirmarCsvAbierto(true);
                  return;
                }
                void ejecutarImportacionCsv();
              }}
            >
              {importandoCsv ? "Importando…" : "Confirmar importación"}
            </button>
          </div>
          {csvPreview && (
            <div className="form-stack">
              <div className="acciones-fila">
                <span className="chip ok">Válidas: {csvPreview.validas}</span>
                <span className="chip info">Duplicadas: {csvPreview.duplicadas}</span>
                <span className={`chip ${csvPreview.errores.length > 0 ? "err" : "ok"}`}>
                  Errores: {csvPreview.errores.length}
                </span>
              </div>
              {csvPreview.errores.length > 0 && (
                <div className="alerta err" role="alert">
                  <span>
                    {csvPreview.errores
                      .slice(0, 5)
                      .map((er) => `Línea ${er.linea}: ${er.mensaje}`)
                      .join(" · ")}
                  </span>
                </div>
              )}
              {csvPreview.muestra.length > 0 && (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Línea</th>
                        <th>SKU</th>
                        <th>Nombre</th>
                        <th>Precio</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {csvPreview.muestra.map((f) => (
                        <tr key={`${f.linea}-${f.sku}`}>
                          <td className="mono">{f.linea}</td>
                          <td className="mono">{f.sku || "(auto)"}</td>
                          <td>{f.nombre}</td>
                          <td className="mono">
                            {f.precio_centavos === null ? "—" : formatearCentavosEs(f.precio_centavos)}
                          </td>
                          <td>{f.estado}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <DialogoConfirmacion
        abierto={confirmarAumentoAbierto}
        titulo="Confirmar aumento masivo"
        descripcion={`Se actualizará el ${campoAumento === "costo" ? "costo" : "precio de venta"} de ${formatearEnteroEs(previa.length)} producto(s) con un ajuste de ${pctAumento}% y redondeo $${redondeoPesos || "0"}. Motivo: ${motivoAumento.trim()}.`}
        etiquetaConfirmar={`Aplicar a ${formatearEnteroEs(previa.length)}`}
        procesando={aplicandoAumento}
        onConfirmar={() => void manejarAplicarAumento()}
        onCancelar={() => setConfirmarAumentoAbierto(false)}
      />

      <DialogoConfirmacion
        abierto={confirmarCsvAbierto}
        titulo="Sobrescribir productos existentes"
        descripcion={`Esta importación actualizará ${formatearEnteroEs(csvPreview?.duplicadas ?? 0)} producto(s) existente(s) cuyo SKU coincide con el CSV. ¿Querés continuar?`}
        etiquetaConfirmar="Sobrescribir e importar"
        procesando={importandoCsv}
        onConfirmar={() => void ejecutarImportacionCsv()}
        onCancelar={() => setConfirmarCsvAbierto(false)}
      />
    </>
  );
}
