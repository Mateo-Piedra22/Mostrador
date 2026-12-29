import { useEffect, useRef, useState, type FormEvent } from "react";

import { type OpcionCombobox } from "../ui/Combobox";

import { notificar } from "../../lib/avisos";

import { ajustarStock, guardarImagenProducto, guardarProducto, listarProductosCatalogo, obtenerProductoDetalle, previsualizarProximoSku, type AlicuotaIva, type Categoria, type CodigoBarras, type ComponenteCombo, type LoteProducto, type ProductoDetalle, type Proveedor, type SerieProducto, type UnidadMedida, type VarianteProducto } from "../../lib/catalogo";

import { formatearCentavosEs, formatearCentavosParaInput, formatearMilesimasEs, parsearCentavosEs, parsearEnteroNoNegativo, parsearMilesimas, parsearMilesimasConSigno } from "../../lib/dinero";

import { extraerMensajeError } from "../../lib/ipc";

import { emitirDatosActualizados } from "../../lib/navegacion";

type TabDrawerProducto = "general" | "precios" | "variantes" | "lotes" | "imagen";

function formatearAtributosVariante(attrJson: string): string {
  try {
    const obj = JSON.parse(attrJson) as unknown;
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const rec = obj as Record<string, unknown>;
      if (typeof rec["etiqueta"] === "string" && rec["etiqueta"].trim()) {
        return rec["etiqueta"].trim();
      }
      const partes = Object.entries(rec)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
        .map(([k, v]) => `${k}: ${String(v)}`);
      if (partes.length > 0) return partes.join(" / ");
    }
  } catch {
    // Si no es JSON válido, devolver texto plano legible.
  }
  return attrJson || "Sin atributos";
}

function idDesdeTexto(valor: string): number | null {
  const n = parsearEnteroNoNegativo(valor.trim());
  return n && n > 0 ? n : null;
}

export type DrawerProductoProps = {
  abierto: boolean;
  editId: number | null;
  detalleOriginal: ProductoDetalle | null;
  imgInicialUrl: string | null;
  codigoEscaneadoInicial?: string | null | undefined;
  imagenPendienteBase64?: string | null | undefined;
  seriesIniciales: SerieProducto[];
  categorias: Categoria[];
  proveedores: Proveedor[];
  unidades: UnidadMedida[];
  alicuotas: AlicuotaIva[];
  puedeVerCosto: boolean;
  variantesActivas: boolean;
  lotesActivos: boolean;
  seriesActivas: boolean;
  combosActivos: boolean;
  thumbs: Record<string, string>;
  onActualizarThumb: (hash: string, url: string) => void;
  onQuitarImagenPendiente?: (() => void) | undefined;
  onGuardado: (
    mensajeOk: string,
    opciones?: { mantenerFormulario?: boolean | undefined },
  ) => Promise<void>;
  onAvisoError?: ((mensajeErr: string) => void) | undefined;
  onCerrar: () => void;
};

export function useDrawerProducto(props: DrawerProductoProps) {
  const {
  abierto,
  editId,
  detalleOriginal,
  imgInicialUrl,
  codigoEscaneadoInicial,
  imagenPendienteBase64,
  seriesIniciales,
  categorias,
  proveedores,
  unidades,
  alicuotas,
  puedeVerCosto,
  variantesActivas,
  lotesActivos,
  seriesActivas,
  combosActivos,
  thumbs,
  onActualizarThumb,
  onQuitarImagenPendiente,
  onGuardado,
  onAvisoError,
  onCerrar,
} = props;
  const [tab, setTab] = useState<TabDrawerProducto>("general");
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Campos generales
  const [sku, setSku] = useState("");
  const [nombre, setNombre] = useState("");
  const [marca, setMarca] = useState("");
  const [varianteTxt, setVarianteTxt] = useState("");
  const [ubicacion, setUbicacion] = useState("");
  const [catId, setCatId] = useState("");
  const [provId, setProvId] = useState("");
  const [unidadId, setUnidadId] = useState("");
  const [ivaId, setIvaId] = useState("");
  const [esPesable, setEsPesable] = useState(false);
  const [favorito, setFavorito] = useState(false);
  const [activo, setActivo] = useState(true);

  // Precios y stock
  const [costoPesos, setCostoPesos] = useState("0");
  const [precioPesos, setPrecioPesos] = useState("0");
  const [stockInicial, setStockInicial] = useState("0");
  const [stockMin, setStockMin] = useState("0");
  const [stockObj, setStockObj] = useState("0");
  const [controlaStock, setControlaStock] = useState(true);
  const [ajusteDelta, setAjusteDelta] = useState("0");
  const [ajusteMotivo, setAjusteMotivo] = useState("");

  // Códigos y variantes
  const [codigos, setCodigos] = useState<CodigoBarras[]>([]);
  const [nuevoCodigo, setNuevoCodigo] = useState("");
  const [nuevoBulto, setNuevoBulto] = useState("1");
  const [variantes, setVariantes] = useState<VarianteProducto[]>([]);
  const [nuevaVarAttr, setNuevaVarAttr] = useState("");
  const [nuevaVarSku, setNuevaVarSku] = useState("");
  const [nuevaVarExtra, setNuevaVarExtra] = useState("0");

  // Lotes, series y combos
  const [lotes, setLotes] = useState<LoteProducto[]>([]);
  const [nuevoLoteCod, setNuevoLoteCod] = useState("");
  const [nuevoLoteVence, setNuevoLoteVence] = useState("");
  const [nuevoLoteCant, setNuevoLoteCant] = useState("1");
  const [series, setSeries] = useState<SerieProducto[]>([]);
  const [nuevaSerie, setNuevaSerie] = useState("");
  const [nuevaGarantiaDias, setNuevaGarantiaDias] = useState("180");
  const [esCombo, setEsCombo] = useState(false);
  const [comboComponentes, setComboComponentes] = useState<ComponenteCombo[]>([]);
  const [comboEtiquetas, setComboEtiquetas] = useState<Record<number, string>>({});
  const [compBusq, setCompBusq] = useState("");
  const [compOpciones, setCompOpciones] = useState<OpcionCombobox[]>([]);
  const [compSelId, setCompSelId] = useState("");
  const [compCant, setCompCant] = useState("1");
  const compSeqRef = useRef(0);

  // Imagen
  const [imgDataUrl, setImgDataUrl] = useState<string | null>(null);
  const [imgAlt, setImgAlt] = useState("");
  const [subiendoImg, setSubiendoImg] = useState(false);

  // Evita resetear el formulario ante refrescos de fondo (ajuste de stock, imagen o catálogos auxiliares).
  const sesionFormInitRef = useRef<string | null>(null);
  const comboHidratadosRef = useRef<Set<number>>(new Set());

  // Inicializar estado únicamente al abrir el drawer o cambiar el producto editado.
  useEffect(() => {
    if (!abierto) {
      sesionFormInitRef.current = null;
      return;
    }
    const claveActual =
      editId !== null ? `edit:${editId}:${detalleOriginal?.producto.id ?? "pend"}` : `nuevo:${codigoEscaneadoInicial ?? ""}`;
    if (sesionFormInitRef.current === claveActual) return;
    sesionFormInitRef.current = claveActual;
    comboHidratadosRef.current = new Set();

    setTab("general");
    setErrorForm(null);
    setAjusteDelta("0");
    setAjusteMotivo("");
    setCompSelId("");
    setCompCant("1");
    setCompBusq("");
    setComboEtiquetas({});

    if (editId !== null && detalleOriginal) {
      const p = detalleOriginal.producto;
      setSku(p.sku);
      setNombre(p.nombre);
      setMarca(p.marca);
      setVarianteTxt(p.variante);
      setUbicacion(p.ubicacion);
      setCatId(p.categoria_id ? String(p.categoria_id) : "");
      setProvId(p.proveedor_id ? String(p.proveedor_id) : "");
      setUnidadId(p.unidad_id ? String(p.unidad_id) : "");
      setIvaId(p.alicuota_iva_id ? String(p.alicuota_iva_id) : "");
      setEsPesable(p.es_pesable);
      setFavorito(p.favorito);
      setActivo(p.activo);
      setCostoPesos(p.costo_centavos === null ? "" : formatearCentavosParaInput(p.costo_centavos));
      setPrecioPesos(formatearCentavosParaInput(p.precio_centavos));
      setStockInicial(formatearMilesimasEs(p.stock_milli));
      setStockMin(formatearMilesimasEs(p.stock_min_milli));
      setStockObj(formatearMilesimasEs(p.stock_obj_milli));
      setControlaStock(p.controla_stock);
      setCodigos(detalleOriginal.codigos);
      setVariantes(detalleOriginal.variantes);
      setLotes(detalleOriginal.lotes);
      setSeries(seriesIniciales);
      setEsCombo(p.es_combo);
      setComboComponentes(detalleOriginal.combo_componentes);
      setImgDataUrl(imgInicialUrl);
      setImgAlt(p.imagen_alt ?? "");
    } else {
      setSku("");
      setNombre("");
      setMarca("");
      setVarianteTxt("");
      setUbicacion("");
      setCatId("");
      setProvId("");
      setUnidadId(unidades[0] ? String(unidades[0].id) : "");
      setIvaId(alicuotas[0] ? String(alicuotas[0].id) : "");
      setEsPesable(false);
      setFavorito(false);
      setActivo(true);
      setCostoPesos("0");
      setPrecioPesos("0");
      setStockInicial("0");
      setStockMin("0");
      setStockObj("0");
      setControlaStock(true);
      setCodigos(
        codigoEscaneadoInicial
          ? [{ id: 0, codigo: codigoEscaneadoInicial, es_principal: true, cantidad_bulto_milli: 1000 }]
          : [],
      );
      setVariantes([]);
      setLotes([]);
      setSeries([]);
      setEsCombo(false);
      setComboComponentes([]);
      setImgDataUrl(
        imagenPendienteBase64 ? `data:image/jpeg;base64,${imagenPendienteBase64}` : null,
      );
      setImgAlt("");
    }
  }, [
    abierto,
    editId,
    detalleOriginal,
    imgInicialUrl,
    codigoEscaneadoInicial,
    imagenPendienteBase64,
    seriesIniciales,
    unidades,
    alicuotas,
  ]);

  // Hidrata nombres y SKUs reales de los componentes de un combo existente.
  useEffect(() => {
    if (!abierto || !esCombo || comboComponentes.length === 0) return;
    const faltantes = comboComponentes
      .map((c) => c.componente_producto_id)
      .filter((id) => !comboEtiquetas[id] && !comboHidratadosRef.current.has(id));
    if (faltantes.length === 0) return;
    for (const id of faltantes) comboHidratadosRef.current.add(id);

    let activo = true;
    void Promise.allSettled(faltantes.map((id) => obtenerProductoDetalle(id))).then((resultados) => {
      if (!activo) return;
      const nuevas: Record<number, string> = {};
      resultados.forEach((r, idx) => {
        const id = faltantes[idx];
        if (id !== undefined && r.status === "fulfilled") {
          const p = r.value.producto;
          nuevas[id] = p.sku ? `${p.sku} — ${p.nombre}` : p.nombre;
        }
      });
      if (Object.keys(nuevas).length > 0) {
        setComboEtiquetas((prev) => ({ ...prev, ...nuevas }));
      }
    });
    return () => {
      activo = false;
    };
  }, [abierto, esCombo, comboComponentes, comboEtiquetas]);

  // Búsqueda en servidor de componentes para combos (sin tope local).
  useEffect(() => {
    if (!abierto || tab !== "lotes" || (!combosActivos && !esCombo)) return;
    const seq = ++compSeqRef.current;
    const timer = window.setTimeout(() => {
      void listarProductosCatalogo(compBusq.trim(), null, true, false, 30, 0)
        .then((pag) => {
          if (seq !== compSeqRef.current) return;
          const opts: OpcionCombobox[] = pag.items
            .filter((it) => it.id !== editId && !it.es_combo)
            .map((it) => ({
              valor: String(it.id),
              etiqueta: it.nombre,
              subtexto: it.sku,
              etiquetaExtra: formatearCentavosEs(it.precio_centavos),
            }));
          setCompOpciones(opts);
        })
        .catch(() => {
          if (seq === compSeqRef.current) setCompOpciones([]);
        });
    }, compBusq.trim() ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [abierto, tab, combosActivos, esCombo, compBusq, editId]);

  async function manejarSugerirSku() {
    try {
      const sugerido = await previsualizarProximoSku({
        categoria_id: idDesdeTexto(catId),
        nombre: nombre || undefined,
        marca: marca || undefined,
      });
      setSku(sugerido);
    } catch (err) {
      setErrorForm(extraerMensajeError(err, "No se pudo sugerir el SKU."));
    }
  }

  function agregarCodigoLista() {
    const code = nuevoCodigo.trim();
    if (!code) return;
    const bultoMilli = parsearMilesimas(nuevoBulto || "1", false);
    if (bultoMilli === null) {
      setErrorForm("Cantidad por bulto inválida.");
      return;
    }
    setErrorForm(null);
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

  function agregarComponenteCombo() {
    const pid = idDesdeTexto(compSelId);
    const cantMilli = parsearMilesimas(compCant || "1", false);
    if (!pid) {
      setErrorForm("Seleccioná un producto componente para el combo.");
      return;
    }
    if (!cantMilli || cantMilli <= 0) {
      setErrorForm("Ingresá una cantidad positiva para el componente.");
      return;
    }
    const opt = compOpciones.find((o) => o.valor === compSelId);
    if (opt) {
      const etiqueta = opt.subtexto ? `${opt.subtexto} — ${opt.etiqueta}` : opt.etiqueta;
      setComboEtiquetas((prev) => ({ ...prev, [pid]: etiqueta }));
    }
    setComboComponentes((prev) => {
      const idx = prev.findIndex((c) => c.componente_producto_id === pid);
      if (idx >= 0) {
        return prev.map((c, i) =>
          i === idx ? { ...c, cantidad_milli: c.cantidad_milli + cantMilli } : c,
        );
      }
      return [...prev, { componente_producto_id: pid, cantidad_milli: cantMilli }];
    });
    setCompSelId("");
    setCompCant("1");
    setErrorForm(null);
  }

  async function manejarAjusteStock() {
    if (!editId) return;
    const deltaMilli = parsearMilesimasConSigno(ajusteDelta);
    if (deltaMilli === null || deltaMilli === 0) {
      setErrorForm("Ingresá un ajuste de stock distinto de cero.");
      return;
    }
    setErrorForm(null);
    try {
      const nuevo = await ajustarStock(editId, deltaMilli, ajusteMotivo);
      setStockInicial(formatearMilesimasEs(nuevo));
      setAjusteDelta("0");
      setAjusteMotivo("");
      notificar({
        id: "producto-ajuste-ok",
        tono: "exito",
        texto: `Stock ajustado. Nuevo saldo: ${formatearMilesimasEs(nuevo)}.`,
      });
      emitirDatosActualizados();
      await onGuardado(`Stock actualizado a ${formatearMilesimasEs(nuevo)}.`, {
        mantenerFormulario: true,
      });
    } catch (err) {
      setErrorForm(extraerMensajeError(err, "No se pudo ajustar el stock."));
    }
  }

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    if (guardando) return;
    setErrorForm(null);

    if (!sku.trim()) {
      setTab("general");
      setErrorForm("Ingresá el SKU del producto.");
      return;
    }
    if (!nombre.trim()) {
      setTab("general");
      setErrorForm("Ingresá el nombre del producto.");
      return;
    }

    let costoC: number | null = null;
    if (puedeVerCosto && costoPesos.trim() !== "") {
      const parsed = parsearCentavosEs(costoPesos);
      if (parsed === null) {
        setTab("precios");
        setErrorForm("El costo ingresado no es válido.");
        return;
      }
      costoC = parsed;
    } else if (!puedeVerCosto && editId !== null) {
      costoC = null;
    }

    const precioC = parsearCentavosEs(precioPesos);
    if (precioC === null) {
      setTab("precios");
      setErrorForm("El precio de venta ingresado no es válido.");
      return;
    }
    const stkMilli = parsearMilesimas(stockInicial || "0", true);
    if (stkMilli === null) {
      setTab("precios");
      setErrorForm("El stock inicial no es válido.");
      return;
    }
    const stkMinMilli = parsearMilesimas(stockMin || "0", true);
    if (stkMinMilli === null) {
      setTab("precios");
      setErrorForm("El stock mínimo no es válido.");
      return;
    }
    const stkObjMilli = parsearMilesimas(stockObj || "0", true);
    if (stkObjMilli === null) {
      setTab("precios");
      setErrorForm("El stock objetivo no es válido.");
      return;
    }
    const varSinSku = variantes.find((v) => !v.sku_variante.trim());
    if (varSinSku) {
      setTab("variantes");
      setErrorForm(
        `La variante "${formatearAtributosVariante(varSinSku.atributos_json)}" requiere un SKU obligatorio (no se permiten variantes sin SKU).`,
      );
      return;
    }

    setGuardando(true);
    try {
      const guardado = await guardarProducto({
        id: editId,
        sku: sku.trim(),
        nombre: nombre.trim(),
        variante: varianteTxt.trim(),
        marca: marca.trim(),
        ubicacion: ubicacion.trim(),
        categoria_id: idDesdeTexto(catId),
        proveedor_id: idDesdeTexto(provId),
        unidad_id: idDesdeTexto(unidadId) ?? (unidades[0]?.id ?? null),
        alicuota_iva_id: idDesdeTexto(ivaId) ?? (alicuotas[0]?.id ?? null),
        costo_centavos: costoC,
        precio_centavos: precioC,
        stock_milli: stkMilli,
        stock_min_milli: stkMinMilli,
        stock_obj_milli: stkObjMilli,
        controla_stock: controlaStock,
        es_pesable: esPesable,
        es_combo: esCombo,
        favorito,
        activo,
        codigos,
        variantes,
        lotes,
        combo_componentes: esCombo ? comboComponentes : [],
      });
      if (imagenPendienteBase64 && guardado.producto.id > 0) {
        try {
          await guardarImagenProducto(guardado.producto.id, imagenPendienteBase64, nombre.trim());
        } catch (errImg) {
          const detalleImg = extraerMensajeError(
            errImg,
            "No se pudo guardar la foto capturada desde el móvil.",
          );
          onAvisoError?.(
            `Producto guardado, pero falló la imagen: ${detalleImg}`,
          );
          notificar({
            id: "producto-imagen-movil-err",
            tono: "aviso",
            texto: `Producto guardado, pero falló la imagen: ${detalleImg}`,
          });
        }
      }
      const msg = editId ? "Producto actualizado correctamente." : "Producto creado correctamente.";
      emitirDatosActualizados();
      await onGuardado(msg);
      onCerrar();
    } catch (err) {
      setErrorForm(extraerMensajeError(err, "No se pudo guardar el producto."));
    } finally {
      setGuardando(false);
    }
  }

  const baseIdTabs = "drawer-producto";

  return { tab, setTab, errorForm, setErrorForm, guardando, setGuardando, sku, setSku, nombre, setNombre, marca, setMarca, varianteTxt, setVarianteTxt, ubicacion, setUbicacion, catId, setCatId, provId, setProvId, unidadId, setUnidadId, ivaId, setIvaId, esPesable, setEsPesable, favorito, setFavorito, activo, setActivo, costoPesos, setCostoPesos, precioPesos, setPrecioPesos, stockInicial, setStockInicial, stockMin, setStockMin, stockObj, setStockObj, controlaStock, setControlaStock, ajusteDelta, setAjusteDelta, ajusteMotivo, setAjusteMotivo, codigos, setCodigos, nuevoCodigo, setNuevoCodigo, nuevoBulto, setNuevoBulto, variantes, setVariantes, nuevaVarAttr, setNuevaVarAttr, nuevaVarSku, setNuevaVarSku, nuevaVarExtra, setNuevaVarExtra, lotes, setLotes, nuevoLoteCod, setNuevoLoteCod, nuevoLoteVence, setNuevoLoteVence, nuevoLoteCant, setNuevoLoteCant, series, setSeries, nuevaSerie, setNuevaSerie, nuevaGarantiaDias, setNuevaGarantiaDias, esCombo, setEsCombo, comboComponentes, setComboComponentes, comboEtiquetas, setComboEtiquetas, compBusq, setCompBusq, compOpciones, setCompOpciones, compSelId, setCompSelId, compCant, setCompCant, compSeqRef, imgDataUrl, setImgDataUrl, imgAlt, setImgAlt, subiendoImg, setSubiendoImg, sesionFormInitRef, comboHidratadosRef, manejarSugerirSku, agregarCodigoLista, agregarComponenteCombo, manejarAjusteStock, manejarGuardar, baseIdTabs, abierto, editId, detalleOriginal, imgInicialUrl, codigoEscaneadoInicial, imagenPendienteBase64, seriesIniciales, categorias, proveedores, unidades, alicuotas, puedeVerCosto, variantesActivas, lotesActivos, seriesActivas, combosActivos, thumbs, onActualizarThumb, onQuitarImagenPendiente, onGuardado, onAvisoError, onCerrar };
}

export type DrawerProductoModelo = ReturnType<typeof useDrawerProducto>;
