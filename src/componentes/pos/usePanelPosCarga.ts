/* eslint-disable react-hooks/exhaustive-deps -- refs y setters del modelo son estables (useRef/useState); se conservan las dependencias originales del componente. */

import type { PanelPosEstadoModelo } from "./usePanelPosEstado";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { guardarPosLocal, LIMITE_CATALOGO_POS, type OrdenPos, type VistaPos } from "./posCalculos";

import { type FiltroActivoResumen } from "../ui/FiltrosBar";

import { notificar } from "../../lib/avisos";

import { listarAlicuotasIva, listarCategorias, listarListasPrecios, listarPromociones, listarSeriesProducto, obtenerImagenDataUrl, obtenerProductoDetalle, type Promocion } from "../../lib/catalogo";

import { formatearBpsEs } from "../../lib/dinero";

import { extraerMensajeError } from "../../lib/ipc";

import { escribirVistaEnHash, EVENTO_DATOS_ACTUALIZADOS } from "../../lib/navegacion";

import { enEntornoTauri } from "../../lib/tauri";

import { listarClientes, listarDenominacionesEfectivo, listarMediosPago, listarProductosPos, obtenerCarritoYEsperas, obtenerTurnoActivo, type LineaCarrito, type ProductoPos } from "../../lib/transacciones";

export function usePanelPosCarga(modelo: PanelPosEstadoModelo) {
  const { preferenciasUi, guardarPreferenciasUi, combosActivos, seqCatalogoRef, busqueda, vistaPos, setVistaPos, categoriaFiltroId, setCategoriaFiltroId, ocultarSinStock, setOcultarSinStock, soloBajoStock, setSoloBajoStock, soloCombos, setSoloCombos, soloPesables, setSoloPesables, ordenPos, setOrdenPos, categorias, setCategorias, setAlicuotasIva, setDenominaciones, productos, setProductos, setMedios, setClientes, setListasPrecios, setPromociones, lineas, setLineas, setEsperas, setDescuentoTexto, setClienteId, setNota, setPresupuestoId, setTramos, modalSupAbierto, modalCompAbierto, setModalCompAbierto, cobroModal, confirmarVaciar, esperaABorrar, setThumbs, thumbsPedidosRef, variantesPorProducto, setVariantesPorProducto, variantesPedidosRef, setSeriesPorProducto, seriesPedidosRef, setTurnoActivo, setEstadoTurno, altaCodigo, ventaToastPendiente, setVentaToastPendiente, focoBusquedaPendiente, setFocoBusquedaPendiente, searchRef, descTimerRef, notaTimerRef, notaLineaTimerRef, lineaFlashTimerRef, focoTimerRef, montadoRef, busquedaMontadaRef, lineasRef, claveSesion } = modelo;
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
      const fallosCarga: string[] = [];
      const conAviso = <T,>(promesa: Promise<T>, fallback: T, nombre: string): Promise<T> =>
        promesa.catch(() => {
          fallosCarga.push(nombre);
          return fallback;
        });
      const [prods, mps, clis, ce, lsts, cats, ivas, denoms, promosRes, turnoRes] = await Promise.all([
        listarProductosPos("", LIMITE_CATALOGO_POS, null, ocultarSinStockInicialRef.current),
        listarMediosPago(true),
        listarClientes(),
        obtenerCarritoYEsperas(claveSesion),
        conAviso(listarListasPrecios(), [], "listas de precios"),
        conAviso(listarCategorias(), [], "categorías"),
        conAviso(listarAlicuotasIva(), [], "alícuotas de IVA"),
        conAviso(listarDenominacionesEfectivo(), [], "denominaciones"),
        combosActivos
          ? conAviso(listarPromociones(), [], "promociones")
          : Promise.resolve([] as Promocion[]),
        enEntornoTauri()
          ? obtenerTurnoActivo()
              .then((t) => ({ ok: true as const, turno: t }))
              .catch(() => ({ ok: false as const, turno: null }))
          : Promise.resolve({ ok: false as const, turno: null }),
      ]);
      if (!montadoRef.current) return;
      if (fallosCarga.length > 0) {
        notificar({
          id: "pos-carga-parcial",
          tono: "aviso",
          texto: `No se pudo cargar: ${fallosCarga.join(", ")}. El POS sigue disponible con datos parciales.`,
        });
      }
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
      setPromociones(promosRes);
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
  }, [cargarThumbsDe, claveSesion, combosActivos]);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  // Refresca catálogo, turno y caches de variantes/series ante cambios externos.
  // A3: ignora el evento que emite el propio POS para no duplicar la tormenta IPC.
  useEffect(() => {
    const alActualizar = (ev: Event) => {
      const origen = (ev as CustomEvent<{ origen?: string }>).detail?.origen;
      if (origen === "pos") return;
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
    (p: ProductoPos, lineasActuales: LineaCarrito[], varianteId?: number | null): number | null => {
      if (p.permitir_stock_negativo || !p.controla_stock || p.es_combo) return null;
      if (varianteId != null) {
        const variante = (variantesPorProducto[p.id] ?? []).find((v) => v.id === varianteId);
        if (variante) {
          const enTicket = lineasActuales.reduce(
            (acc, l) =>
              l.producto_id === p.id && l.variante_id === varianteId
                ? acc + l.cantidad_milli
                : acc,
            0,
          );
          return variante.stock_milli - enTicket;
        }
      }
      const enTicket = lineasActuales.reduce(
        (acc, l) =>
          l.producto_id === p.id && !l.variante_id ? acc + l.cantidad_milli : acc,
        0,
      );
      return p.stock_milli - enTicket;
    },
    [variantesPorProducto],
  );

  const lineasConExcesoStock = useMemo(() => {
    const excedidas = new Map<string, number>();
    const acumulado = new Map<string, number>();
    for (const l of lineas) {
      if (l.producto_id === null) continue;
      const p = productosPorId.get(l.producto_id);
      const permitirNeg = p?.permitir_stock_negativo ?? l.permitir_stock_negativo ?? false;
      const controlaStk = p?.controla_stock ?? l.controla_stock ?? false;
      const esCombo = p?.es_combo ?? l.es_combo ?? false;
      let stockMax = p?.stock_milli ?? l.stock_milli;
      if (l.variante_id != null) {
        const varProd = (variantesPorProducto[l.producto_id] ?? []).find(
          (v) => v.id === l.variante_id,
        );
        if (varProd) stockMax = varProd.stock_milli;
      }
      if (permitirNeg || !controlaStk || esCombo || stockMax === undefined) continue;
      const clave = l.variante_id != null ? `${l.producto_id}:v${l.variante_id}` : `${l.producto_id}`;
      const tot = (acumulado.get(clave) ?? 0) + l.cantidad_milli;
      acumulado.set(clave, tot);
      if (tot > stockMax) {
        excedidas.set(l.linea_id, Math.max(0, stockMax));
      }
    }
    return excedidas;
  }, [lineas, productosPorId, variantesPorProducto]);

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

  return { ...modelo, irACaja, persistirPrefPos, cargarThumbsDe, cargarTurno, cargarCatalogoPos, ocultarSinStockInicialRef, cargarInicial, solicitarVariantes, solicitarSeries, hayModalAbierto, productosPorId, cantidadEnTicketPorId, stockRestanteDe, lineasConExcesoStock, conteoPorCategoria, opcionesCategorias, productosVisibles, filtrosActivosPos };
}

export type PanelPosCargaModelo = ReturnType<typeof usePanelPosCarga>;
