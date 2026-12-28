import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, RefreshCw, Scale, Search, Tag, Trash2, TrendingUp } from "lucide-react";
import {
  ajustarStock,
  aplicarAumentoMasivo,
  guardarCategoria,
  guardarConfigBalanza,
  guardarListaPrecio,
  guardarProducto,
  guardarPromocion,
  listarAlicuotasIva,
  listarCategorias,
  listarHistorialPrecios,
  listarKardex,
  listarListasPrecios,
  listarProductosCatalogo,
  listarPromociones,
  listarUnidades,
  obtenerConfigBalanza,
  obtenerProductoDetalle,
  previsualizarAumentoMasivo,
  type AlicuotaIva,
  type Categoria,
  type CodigoBarras,
  type ConfigBalanza,
  type HistorialPrecioItem,
  type ListaPrecio,
  type LoteProducto,
  type MovimientoStockItem,
  type ProductoCatalogo,
  type ProductoDetalle,
  type Promocion,
  type UnidadMedida,
  type VarianteProducto,
  type VistaPreviaAumento,
} from "../lib/catalogo";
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

type PestanaCatalogo = "productos" | "auxiliares" | "aumentos" | "balanzas";

const LIMITE_PAGINA = 50;

export function PanelCatalogo() {
  const { puede } = useSesion();
  const puedeEditar = puede("catalog.edit");
  const puedeVerCosto = puede("catalog.see_cost");
  const puedeConfig = puede("config.manage");

  const [pestana, setPestana] = useState<PestanaCatalogo>("productos");
  const [busqueda, setBusqueda] = useState("");
  const [soloBajoStock, setSoloBajoStock] = useState(false);
  const [offset, setOffset] = useState(0);
  const [totalProductos, setTotalProductos] = useState(0);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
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
  const [lotes, setLotes] = useState<LoteProducto[]>([]);

  // Ajuste rápido de stock
  const [ajusteDelta, setAjusteDelta] = useState("0");
  const [ajusteMotivo, setAjusteMotivo] = useState("");

  // Auxiliares
  const [nuevaCat, setNuevaCat] = useState("");
  const [nuevaListaCod, setNuevaListaCod] = useState("");
  const [nuevaListaNom, setNuevaListaNom] = useState("");
  const [nuevaListaAjustePct, setNuevaListaAjustePct] = useState("0");

  // Aumento masivo
  const [campoAumento, setCampoAumento] = useState<"precio" | "costo">("precio");
  const [pctAumento, setPctAumento] = useState("10");
  const [redondeoPesos, setRedondeoPesos] = useState("10");
  const [motivoAumento, setMotivoAumento] = useState("");
  const [previa, setPrevia] = useState<VistaPreviaAumento[]>([]);

  // Promociones
  const [promoNombre, setPromoNombre] = useState("");
  const [promoTipo, setPromoTipo] = useState("nxm");
  const [promoRegla, setPromoRegla] = useState('{"lleva":2,"paga":1}');

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargarTodo = useCallback(async () => {
    try {
      const [pagina, cats, unis, ivas, lsts, hist, prms, bal, kdx] = await Promise.all([
        listarProductosCatalogo(busqueda, null, false, soloBajoStock, LIMITE_PAGINA, offset),
        listarCategorias(),
        listarUnidades(),
        listarAlicuotasIva(),
        listarListasPrecios(),
        listarHistorialPrecios(null, 50),
        listarPromociones(),
        obtenerConfigBalanza(),
        listarKardex(editId, 30),
      ]);
      setProductos(pagina.items);
      setTotalProductos(pagina.total);
      setCategorias(cats);
      setUnidades(unis);
      setAlicuotas(ivas);
      setListas(lsts);
      setHistorial(hist);
      setPromos(prms);
      setBalanza(bal);
      setKardex(kdx);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el catálogo."),
      });
    }
  }, [busqueda, soloBajoStock, offset, editId]);

  useEffect(() => {
    void cargarTodo();
  }, [cargarTodo]);

  function limpiarFormulario() {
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
    setAjusteDelta("0");
    setAjusteMotivo("");
  }

  async function manejarEditarProducto(id: number) {
    try {
      const det = await obtenerProductoDetalle(id);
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
      const kdx = await listarKardex(p.id, 30);
      setKardex(kdx);
      setMensaje({ tipo: "info", texto: `Editando ${p.sku} — ${p.nombre}.` });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el detalle del producto."),
      });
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
      await guardarCategoria({
        id: null,
        nombre: nuevaCat,
        color: "#1D4ED8",
        orden: categorias.length,
        activa: true,
      });
      setNuevaCat("");
      setMensaje({ tipo: "ok", texto: "Categoría creada." });
      await cargarTodo();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo crear la categoría."),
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
      await guardarListaPrecio({
        id: 0,
        codigo: nuevaListaCod,
        nombre: nuevaListaNom,
        ajuste_bps: ajusteBps,
        predeterminada: false,
        activa: true,
      });
      setNuevaListaCod("");
      setNuevaListaNom("");
      setNuevaListaAjustePct("0");
      setMensaje({ tipo: "ok", texto: "Lista de precios guardada." });
      await cargarTodo();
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
      categoria_id: null,
      proveedor_id: null,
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
    setMensaje(null);
    const filtro = construirFiltroAumento(motivoAumento);
    if (!filtro) return;
    try {
      const n = await aplicarAumentoMasivo(filtro);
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
        id: 0,
        nombre: promoNombre,
        tipo: promoTipo,
        reglas_json: promoRegla,
        desde: "",
        hasta: "",
        activa: true,
      });
      setPromoNombre("");
      setMensaje({ tipo: "ok", texto: "Promoción guardada." });
      await cargarTodo();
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
          Productos multirubro, multi-código/bulto, kardex, listas de precios, aumentos masivos con
          historial inmutable, promociones y parser EAN-13 configurable.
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
              <form className="acciones-fila" onSubmit={(e) => void manejarGuardarProducto(e)}>
                <input
                  type="text"
                  placeholder="SKU"
                  aria-label="SKU del producto"
                  spellCheck={false}
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  required
                />
                <input
                  type="text"
                  placeholder="Nombre"
                  aria-label="Nombre del producto"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  required
                />
                {puedeVerCosto && (
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Costo $"
                    aria-label="Costo en pesos"
                    value={costoPesos}
                    onChange={(e) => setCostoPesos(e.target.value)}
                  />
                )}
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Precio $"
                  aria-label="Precio en pesos"
                  value={precioPesos}
                  onChange={(e) => setPrecioPesos(e.target.value)}
                  required
                />
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Stock inicial"
                  aria-label="Stock inicial"
                  value={stockInicial}
                  onChange={(e) => setStockInicial(e.target.value)}
                  disabled={editId !== null}
                />
                <select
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
                <select aria-label="IVA" value={ivaId} onChange={(e) => setIvaId(e.target.value)}>
                  <option value="">IVA por defecto</option>
                  {alicuotas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nombre}
                    </option>
                  ))}
                </select>
                <label className="chip" style={{ cursor: "pointer" }}>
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
              </form>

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

          <section className="card">
            <div className="card-head">
              <h2>Listado de productos</h2>
              <div className="acciones-fila">
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Buscar producto por SKU, nombre o código"
                    placeholder="Buscar SKU, nombre o código…"
                    value={busqueda}
                    onChange={(e) => {
                      setBusqueda(e.target.value);
                      setOffset(0);
                    }}
                  />
                </div>
                <label className="chip" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={soloBajoStock}
                    onChange={(e) => {
                      setSoloBajoStock(e.target.checked);
                      setOffset(0);
                    }}
                  />{" "}
                  Bajo stock
                </label>
                <button type="button" className="btn btn-sm" onClick={() => void cargarTodo()}>
                  <RefreshCw size={14} aria-hidden="true" /> Refrescar
                </button>
              </div>
            </div>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Listado de productos">
              <table className="data">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Producto</th>
                    <th>Categoría</th>
                    <th>IVA</th>
                    {puedeVerCosto && <th>Costo</th>}
                    <th>Precio</th>
                    <th>Stock</th>
                    {puedeEditar && <th>Acciones</th>}
                  </tr>
                </thead>
                <tbody>
                  {productos.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">{p.sku}</td>
                      <td dir="auto">
                        {p.nombre} {p.es_pesable && <span className="chip info">kg</span>}
                      </td>
                      <td>{p.categoria_nombre || "—"}</td>
                      <td className="mono">{formatearBpsEs(p.alicuota_iva_bps, 1)}</td>
                      {puedeVerCosto && (
                        <td className="mono">
                          {p.costo_centavos === null ? "—" : formatearCentavosEs(p.costo_centavos)}
                        </td>
                      )}
                      <td className="mono">
                        <strong>{formatearCentavosEs(p.precio_centavos)}</strong>
                      </td>
                      <td className="mono">
                        {formatearMilesimasEs(p.stock_milli)} {p.unidad_codigo}
                      </td>
                      {puedeEditar && (
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void manejarEditarProducto(p.id)}
                          >
                            <Pencil size={13} aria-hidden="true" /> Editar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {productos.length === 0 && (
                    <tr>
                      <td
                        colSpan={5 + (puedeVerCosto ? 1 : 0) + (puedeEditar ? 1 : 0)}
                        className="texto-suave"
                      >
                        Sin productos para mostrar.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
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
                  Agregar
                </button>
              </form>
            )}
            <ul>
              {categorias.map((c) => (
                <li key={c.id}>{c.nombre}</li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h2>Listas de precios ({listas.length})</h2>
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
                  Agregar
                </button>
              </form>
            )}
            <ul>
              {listas.map((l) => (
                <li key={l.id}>
                  <strong>{l.nombre}</strong> ({formatearBpsEs(l.ajuste_bps, 1)})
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
                onChange={(e) => setCampoAumento(e.target.value as "precio" | "costo")}
              >
                <option value="precio">Precio de venta</option>
                {puedeVerCosto && <option value="costo">Costo</option>}
              </select>
              <input
                type="text"
                inputMode="decimal"
                placeholder="% ajuste"
                aria-label="Porcentaje de ajuste"
                value={pctAumento}
                onChange={(e) => setPctAumento(e.target.value)}
              />
              <input
                type="text"
                inputMode="decimal"
                placeholder="Redondeo $"
                aria-label="Redondeo en pesos"
                value={redondeoPesos}
                onChange={(e) => setRedondeoPesos(e.target.value)}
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
                disabled={!puedeEditar}
                onClick={() => void manejarPreviaAumento()}
              >
                Previsualizar
              </button>
              <button
                type="button"
                className="btn btn-primario"
                disabled={!puedeEditar || previa.length === 0 || !motivoAumento.trim()}
                onClick={() => void manejarAplicarAumento()}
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
            <h2>Configuración de Balanzas EAN-13 (20–29)</h2>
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
            <h2>Promociones ({promos.length})</h2>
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
                  Guardar
                </button>
              </form>
            )}
            <ul>
              {promos.map((p) => (
                <li key={p.id}>
                  <strong>{p.nombre}</strong> · {p.tipo}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}
