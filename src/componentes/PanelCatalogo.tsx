/**
 * Panel principal de catálogo, precios, stock virtualizado y balanzas.
 * El alta y edición de productos viven en `DrawerProducto` (`<Drawer ancho="amplio">`).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { FileSpreadsheet, History, Scale, Tag, TrendingUp } from "lucide-react";
import { DrawerProducto } from "./catalogo/DrawerProducto";
import { TabAuxiliares } from "./catalogo/TabAuxiliares";
import { TabAumentos } from "./catalogo/TabAumentos";
import { TabBalanzasPromos } from "./catalogo/TabBalanzasPromos";
import { TabImportacionCsv } from "./catalogo/TabImportacionCsv";
import { LIMITE_PAGINA_CATALOGO, TabProductos } from "./catalogo/TabProductos";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { TablaDatos } from "./ui/TablaDatos";
import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "./ui/Tabs";
import {
  generarSkusFaltantes,
  guardarProducto,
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
  resolverCodigoBarrasPos,
  type AlicuotaIva,
  type Categoria,
  type ConfigBalanza,
  type HistorialPrecioItem,
  type ListaPrecio,
  type MovimientoStockItem,
  type ProductoCatalogo,
  type ProductoDetalle,
  type Promocion,
  type Proveedor,
  type SerieProducto,
  type UnidadMedida,
} from "../lib/catalogo";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import { formatearEnteroEs, formatearMilesimasEs, parsearEnteroNoNegativo } from "../lib/dinero";
import {
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../lib/escanerHid";
import { suscribirLecturasMoviles, useConfigEscanerHid } from "../lib/escaner_movil";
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

type PestanaCatalogo = "productos" | "auxiliares" | "aumentos" | "balanzas" | "kardex" | "csv";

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

  // Estado del Drawer de alta/edición con guard de secuencia ante clics rápidos A -> B.
  const [drawerAbierto, setDrawerAbierto] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [detalleOriginal, setDetalleOriginal] = useState<ProductoDetalle | null>(null);
  const [imgDrawerUrl, setImgDrawerUrl] = useState<string | null>(null);
  const [codigoEscaneado, setCodigoEscaneado] = useState<string | null>(null);
  const [imagenPendienteB64, setImagenPendienteB64] = useState<string | null>(null);
  const [seriesDrawer, setSeriesDrawer] = useState<SerieProducto[]>([]);
  const cfgHid = useConfigEscanerHid();

  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());
  const prodReqSeqRef = useRef(0);
  const editReqSeqRef = useRef(0);

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const registrarThumb = useCallback((hash: string, url: string) => {
    setThumbs((prev) => ({ ...prev, [hash]: url }));
  }, []);

  const cargarEstaticos = useCallback(async () => {
    const [cats, provs, unis, ivas, lsts, hist, prms, bal] = await Promise.allSettled([
      listarCategorias(),
      listarProveedores(),
      listarUnidades(),
      listarAlicuotasIva(),
      listarListasPrecios(),
      listarHistorialPrecios(null, 50),
      listarPromociones(),
      obtenerConfigBalanza(),
    ]);
    if (cats.status === "fulfilled") setCategorias(cats.value);
    if (provs.status === "fulfilled") setProveedores(provs.value);
    if (unis.status === "fulfilled") setUnidades(unis.value);
    if (ivas.status === "fulfilled") setAlicuotas(ivas.value);
    if (lsts.status === "fulfilled") setListas(lsts.value);
    if (hist.status === "fulfilled") setHistorial(hist.value);
    if (prms.status === "fulfilled") setPromos(prms.value);
    if (bal.status === "fulfilled") setBalanza(bal.value);
    if (cats.status === "rejected" && unis.status === "rejected") {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(
          cats.reason,
          "No se pudieron cargar las tablas auxiliares del catálogo.",
        ),
      });
    }
  }, []);

  const cargarProductos = useCallback(async () => {
    const seq = ++prodReqSeqRef.current;
    try {
      const catNum = parsearEnteroNoNegativo(catFiltroId.trim());
      const [pagina, kdx] = await Promise.all([
        listarProductosCatalogo(
          busqueda,
          catNum && catNum > 0 ? catNum : null,
          estadoFiltro === "activos",
          soloBajoStock,
          LIMITE_PAGINA_CATALOGO,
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
              if (url) registrarThumb(h, url);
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
  }, [
    busqueda,
    catFiltroId,
    estadoFiltro,
    soloBajoStock,
    soloSinStock,
    tipoFiltro,
    offset,
    editId,
    registrarThumb,
  ]);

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

  function abrirNuevoProducto() {
    editReqSeqRef.current += 1;
    setEditId(null);
    setDetalleOriginal(null);
    setImgDrawerUrl(null);
    setCodigoEscaneado(null);
    setImagenPendienteB64(null);
    setSeriesDrawer([]);
    setDrawerAbierto(true);
  }

  function cerrarDrawer() {
    editReqSeqRef.current += 1;
    setDrawerAbierto(false);
    setEditId(null);
    setDetalleOriginal(null);
    setImgDrawerUrl(null);
    setCodigoEscaneado(null);
    setImagenPendienteB64(null);
    setSeriesDrawer([]);
  }

  const manejarEditarProducto = useCallback(
    async (id: number) => {
      const seq = ++editReqSeqRef.current;
      try {
        const det = await obtenerProductoDetalle(id);
        if (seq !== editReqSeqRef.current) return;
        const p = det.producto;
        let imgUrl: string | null = null;
        if (p.imagen_hash) {
          imgUrl = await obtenerImagenDataUrl(p.imagen_hash, "full").catch(() => null);
          if (seq !== editReqSeqRef.current) return;
        }
        let sers: SerieProducto[] = [];
        if (seriesActivas) {
          try {
            sers = await listarSeriesProducto(p.id);
          } catch (err) {
            sers = [];
            setMensaje({
              tipo: "err",
              texto: extraerMensajeError(
                err,
                "No se pudieron cargar las series; el producto se abre sin series visibles.",
              ),
            });
          }
          if (seq !== editReqSeqRef.current) return;
        }
        for (const v of det.variantes) {
          if (v.imagen_hash && !thumbsPedidosRef.current.has(v.imagen_hash)) {
            const vh = v.imagen_hash;
            thumbsPedidosRef.current.add(vh);
            void obtenerImagenDataUrl(vh, "thumb")
              .then((url) => {
                if (url) registrarThumb(vh, url);
              })
              .catch(() => {});
          }
        }
        const kdx = await listarKardex(p.id, 30);
        if (seq !== editReqSeqRef.current) return;
        setEditId(p.id);
        setDetalleOriginal(det);
        setImgDrawerUrl(imgUrl);
        setSeriesDrawer(sers);
        setKardex(kdx);
        setDrawerAbierto(true);
      } catch (err) {
        if (seq !== editReqSeqRef.current) return;
        setMensaje({
          tipo: "err",
          texto: extraerMensajeError(err, "No se pudo cargar el detalle del producto."),
        });
      }
    },
    [seriesActivas, registrarThumb],
  );

  useEffect(() => {
    const pendiente = consumirSeleccionEntidad("producto");
    if (pendiente) {
      setPestana("productos");
      void manejarEditarProducto(pendiente.id);
    }
    const filtroPend = consumirFiltroPendiente("productos");
    if (filtroPend) {
      setPestana("productos");
      setBusqueda(filtroPend.termino);
      setOffset(0);
    }
    const onSeleccion = (ev: Event) => {
      const det = (ev as CustomEvent<SeleccionEntidadPendiente>).detail;
      if (det?.tipo === "producto") {
        setPestana("productos");
        void manejarEditarProducto(det.id);
      }
    };
    const onFiltro = (ev: Event) => {
      const det = (ev as CustomEvent<FiltroPendiente>).detail;
      if (det?.vista === "productos") {
        setPestana("productos");
        setBusqueda(det.termino);
        setOffset(0);
      }
    };
    window.addEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
    window.addEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    return () => {
      window.removeEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
      window.removeEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    };
  }, [manejarEditarProducto]);

  const procesarCodigoCatalogo = useCallback(
    async (raw: string, imagenB64?: string | null) => {
      const parsed = parsearCodigoEscaner(raw);
      const cod =
        parsed.tipo === "gs1"
          ? (parsed.gtin ?? parsed.raw)
          : parsed.tipo === "codigo"
            ? parsed.codigo
            : parsed.raw;
      if (!enEntornoTauri()) {
        setBusqueda(cod);
        return;
      }
      try {
        const res = await resolverCodigoBarrasPos(cod);
        if (res && puedeEditar) {
          reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
          await manejarEditarProducto(res.producto_id);
          return;
        }
      } catch {
        // Si no existe o falla la resolución rápida, se abre el alta pre-cargada.
      }
      if (puedeEditar) {
        reproducirBeepEscaner("warn", cfgHid.sonido_habilitado);
        setEditId(null);
        setDetalleOriginal(null);
        setImgDrawerUrl(null);
        setCodigoEscaneado(cod);
        setImagenPendienteB64(imagenB64 ?? null);
        setSeriesDrawer([]);
        setDrawerAbierto(true);
        setMensaje({
          tipo: "info",
          texto: `Código ${cod} listo para alta de producto.`,
        });
      } else {
        setBusqueda(cod);
      }
    },
    [cfgHid.sonido_habilitado, puedeEditar, manejarEditarProducto],
  );

  useEscanerHidGlobal(
    (cod) => {
      void procesarCodigoCatalogo(cod, null);
    },
    {
      activo: pestana === "productos" && !drawerAbierto,
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
    },
  );

  useEffect(
    () =>
      suscribirLecturasMoviles((lectura) => {
        if (lectura.modo === "alta_catalogo") {
          void procesarCodigoCatalogo(lectura.codigo, lectura.imagen_base64);
        }
      }),
    [procesarCodigoCatalogo],
  );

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
      emitirDatosActualizados();
      await cargarProductos();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cambiar el estado del producto."),
      });
    }
  }

  function manejarCompletarSkus() {
    void generarSkusFaltantes()
      .then((n) => {
        setMensaje({
          tipo: "ok",
          texto: `Se generaron ${n} SKU${n === 1 ? "" : "s"} faltantes.`,
        });
        emitirDatosActualizados();
        return cargarProductos();
      })
      .catch((err) =>
        setMensaje({
          tipo: "err",
          texto: extraerMensajeError(err, "No se pudieron generar los SKUs."),
        }),
      );
  }

  const baseIdTabs = "catalogo-seccion";

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Catálogo, Precios y Balanzas"
        subtitulo="Productos, códigos de barras, listas de precios, aumentos masivos con historial, promociones y balanzas."
      />

      {mensaje && (
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <Tabs<PestanaCatalogo>
        baseId={baseIdTabs}
        conPanel
        ariaLabel="Secciones de catálogo"
        activa={pestana}
        onChange={setPestana}
        tabs={[
          {
            id: "productos",
            etiqueta: `Productos (${formatearEnteroEs(totalProductos)})`,
            icono: <Tag size={14} aria-hidden="true" />,
          },
          { id: "auxiliares", etiqueta: "Categorías / Listas / IVA" },
          {
            id: "aumentos",
            etiqueta: "Aumento masivo",
            icono: <TrendingUp size={14} aria-hidden="true" />,
          },
          {
            id: "balanzas",
            etiqueta: "Balanzas y Promos",
            icono: <Scale size={14} aria-hidden="true" />,
          },
          {
            id: "kardex",
            etiqueta: `Kardex (${kardex.length})`,
            icono: <History size={14} aria-hidden="true" />,
          },
          {
            id: "csv",
            etiqueta: "Importar CSV",
            icono: <FileSpreadsheet size={14} aria-hidden="true" />,
          },
        ]}
      />

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "productos")}
        labelledBy={obtenerIdTab(baseIdTabs, "productos")}
        oculto={pestana !== "productos"}
      >
        <TabProductos
          productos={productos}
          totalProductos={totalProductos}
          categorias={categorias}
          thumbs={thumbs}
          puedeEditar={puedeEditar}
          busqueda={busqueda}
          catFiltroId={catFiltroId}
          estadoFiltro={estadoFiltro}
          tipoFiltro={tipoFiltro}
          soloBajoStock={soloBajoStock}
          soloSinStock={soloSinStock}
          offset={offset}
          onChangeBusqueda={setBusqueda}
          onChangeCatFiltro={setCatFiltroId}
          onChangeEstadoFiltro={setEstadoFiltro}
          onChangeTipoFiltro={setTipoFiltro}
          onChangeSoloBajoStock={setSoloBajoStock}
          onChangeSoloSinStock={setSoloSinStock}
          onLimpiarFiltros={() => {
            setCatFiltroId("");
            setEstadoFiltro("activos");
            setTipoFiltro("todos");
            setSoloBajoStock(false);
            setSoloSinStock(false);
            setOffset(0);
          }}
          onChangeOffset={setOffset}
          onRefrescar={() => void cargarTodo()}
          onCompletarSkus={manejarCompletarSkus}
          onNuevoProducto={abrirNuevoProducto}
          onEditarProducto={(id) => void manejarEditarProducto(id)}
          onToggleActivo={(p) => void manejarToggleActivo(p)}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "auxiliares")}
        labelledBy={obtenerIdTab(baseIdTabs, "auxiliares")}
        oculto={pestana !== "auxiliares"}
      >
        <TabAuxiliares
          categorias={categorias}
          listas={listas}
          alicuotas={alicuotas}
          listasActivas={listasActivas}
          puedeEditar={puedeEditar}
          onRecargar={cargarEstaticos}
          onMensaje={setMensaje}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "aumentos")}
        labelledBy={obtenerIdTab(baseIdTabs, "aumentos")}
        oculto={pestana !== "aumentos"}
      >
        <TabAumentos
          categorias={categorias}
          proveedores={proveedores}
          historial={historial}
          puedeEditar={puedeEditar}
          puedeVerCosto={puedeVerCosto}
          onRecargarTodo={cargarTodo}
          onMensaje={setMensaje}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "balanzas")}
        labelledBy={obtenerIdTab(baseIdTabs, "balanzas")}
        oculto={pestana !== "balanzas"}
      >
        <TabBalanzasPromos
          balanza={balanza}
          onChangeBalanza={setBalanza}
          promos={promos}
          balanzasActivas={balanzasActivas}
          combosActivos={combosActivos}
          puedeConfig={puedeConfig}
          puedeEditar={puedeEditar}
          onRecargarEstaticos={cargarEstaticos}
          onMensaje={setMensaje}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "kardex")}
        labelledBy={obtenerIdTab(baseIdTabs, "kardex")}
        oculto={pestana !== "kardex"}
      >
        <SeccionCard
          titulo={`Kardex reciente ${editId ? `(Producto #${editId})` : "(Global)"}`}
          subtitulo="Movimientos de inventario más recientes con saldo resultante."
        >
          <TablaDatos
            ariaLabel="Kardex reciente"
            filas={kardex}
            obtenerClave={(k) => k.id}
            vacio="Sin movimientos de stock registrados."
            columnas={[
              { clave: "fecha", titulo: "Fecha", tipo: "codigo", nowrap: true, render: (k) => k.fecha },
              { clave: "sku", titulo: "SKU", tipo: "codigo", nowrap: true, render: (k) => k.sku },
              { clave: "tipo", titulo: "Tipo", tipo: "estado", render: (k) => k.tipo },
              {
                clave: "delta",
                titulo: "Delta",
                tipo: "numero",
                render: (k) => formatearMilesimasEs(k.delta_milli),
              },
              {
                clave: "resultante",
                titulo: "Resultante",
                tipo: "numero",
                render: (k) => formatearMilesimasEs(k.stock_resultante_milli),
              },
              { clave: "motivo", titulo: "Motivo", render: (k) => k.motivo },
            ]}
          />
        </SeccionCard>
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "csv")}
        labelledBy={obtenerIdTab(baseIdTabs, "csv")}
        oculto={pestana !== "csv"}
      >
        <TabImportacionCsv
          puedeEditar={puedeEditar}
          onRecargarTodo={cargarTodo}
          onMensaje={setMensaje}
        />
      </TabPanel>

      <DrawerProducto
        abierto={drawerAbierto}
        editId={editId}
        detalleOriginal={detalleOriginal}
        imgInicialUrl={imgDrawerUrl}
        codigoEscaneadoInicial={codigoEscaneado}
        imagenPendienteBase64={imagenPendienteB64}
        seriesIniciales={seriesDrawer}
        categorias={categorias}
        proveedores={proveedores}
        unidades={unidades}
        alicuotas={alicuotas}
        puedeVerCosto={puedeVerCosto}
        variantesActivas={variantesActivas}
        lotesActivos={lotesActivos}
        seriesActivas={seriesActivas}
        combosActivos={combosActivos}
        thumbs={thumbs}
        onActualizarThumb={registrarThumb}
        onQuitarImagenPendiente={() => setImagenPendienteB64(null)}
        onGuardado={async (msg, opciones) => {
          setMensaje({ tipo: "ok", texto: msg });
          emitirDatosActualizados();
          if (opciones?.mantenerFormulario) {
            await cargarProductos();
          } else {
            await cargarTodo();
          }
        }}
        onAvisoError={(msg) => setMensaje({ tipo: "err", texto: msg })}
        onCerrar={cerrarDrawer}
      />
    </div>
  );
}
