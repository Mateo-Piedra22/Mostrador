import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { type AnchoComprobante, type DatosComprobante } from "./comprobantes/ComprobanteImprimible";

import { type GeometriaQr } from "./ui/CodigoQr";

import { type FiltroActivoResumen } from "./ui/FiltrosBar";

import { type KpiItem } from "./ui/KpiStrip";

import { useModalAccesible } from "./ui/useModalAccesible";

import { listarColaArca, type ItemColaArca } from "../lib/arca";

import { usePerfil } from "../lib/ContextoPerfil";

import { useSesion } from "../lib/ContextoSesion";

import { calcularTotalLinea, formatearCentavosEs, formatearMilesimasEs, parsearMilesimas } from "../lib/dinero";

import { parsearCodigoEscaner, reproducirBeepEscaner, useEscanerHidGlobal } from "../lib/escanerHid";

import { useConfigEscanerHid } from "../lib/escaner_movil";

import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";

import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";

import { normalizarTextoBusqueda } from "../lib/soporte";

import { consumirFiltroPendiente, consumirSeleccionEntidad, emitirDatosActualizados, EVENTO_APLICAR_FILTRO, EVENTO_SELECCIONAR_ENTIDAD, type FiltroPendiente, type SeleccionEntidadPendiente } from "../lib/navegacion";

import { obtenerComprobanteVenta } from "../lib/reportes_impresion";

import { anularVenta, listarDevoluciones, listarMediosPago, listarVentas, obtenerVentaDetalle, registrarDevolucion, type DevolucionResumen, type MedioPago, type VentaDetalle, type VentaResumen } from "../lib/transacciones";

type TabVentas = "ventas" | "devoluciones";

function prorratearBigInt(total: number, parte: number, base: number): number {
  if (base <= 0 || total <= 0 || parte <= 0) return 0;
  const num = BigInt(Math.trunc(total)) * BigInt(Math.trunc(parte));
  const den = BigInt(Math.trunc(base));
  return Number((num * 2n + den) / (den * 2n));
}

export function usePanelVentas() {
  const { perfil, moduloActivo } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeAnular = puede("sales.void");
  const puedeDevolver = puede("sales.return");
  const puedeVerCosto = puede("catalog.see_cost");
  const cfgHid = useConfigEscanerHid();

  const [tab, setTab] = useState<TabVentas>("ventas");
  const [cargando, setCargando] = useState(true);
  const [limiteDevoluciones, setLimiteDevoluciones] = useState(50);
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
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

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
      let falloColaArca = false;
      const colaPromesa = arcaActiva
        ? listarColaArca(100).catch(() => {
            falloColaArca = true;
            return [];
          })
        : Promise.resolve([]);
      const [vs, ds, mps, cola] = await Promise.all([
        listarVentas(),
        listarDevoluciones(limiteDevoluciones),
        listarMediosPago(true),
        colaPromesa,
      ]);
      const mpsOrdenados = [...mps].sort((a, b) => a.orden - b.orden);
      setVentas(vs);
      setDevoluciones(ds);
      setMedios(mpsOrdenados);
      setColaArca(cola);
      if (falloColaArca) {
        setAviso({
          tipo: "info",
          texto:
            "No se pudo cargar la cola fiscal ARCA; el historial de ventas sigue disponible.",
        });
      }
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
  }, [arcaActiva, limiteDevoluciones]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const ventasFiltradas = useMemo(() => {
    const q = normalizarTextoBusqueda(filtroQ);
    const medioNorm = normalizarTextoBusqueda(filtroMedio);
    return ventas.filter((v) => {
      if (filtroEstado === "validas" && v.anulada) return false;
      if (filtroEstado === "anuladas" && !v.anulada) return false;
      const fechaYmd = v.fecha.slice(0, 10);
      if (filtroDesde && fechaYmd < filtroDesde) return false;
      if (filtroHasta && fechaYmd > filtroHasta) return false;
      if (
        filtroMedio &&
        !normalizarTextoBusqueda(v.medios_resumen).includes(medioNorm)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        String(v.id).includes(q) ||
        normalizarTextoBusqueda(v.cliente_nombre).includes(q) ||
        normalizarTextoBusqueda(v.medios_resumen).includes(q) ||
        normalizarTextoBusqueda(v.vendedor_nombre).includes(q)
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

  return { perfil, moduloActivo, arcaActiva, puede, puedeAnular, puedeDevolver, puedeVerCosto, cfgHid, tab, setTab, cargando, setCargando, limiteDevoluciones, setLimiteDevoluciones, ventas, setVentas, devoluciones, setDevoluciones, medios, setMedios, detalle, setDetalle, filtroQ, setFiltroQ, filtroEstado, setFiltroEstado, filtroDesde, setFiltroDesde, filtroHasta, setFiltroHasta, filtroMedio, setFiltroMedio, seleccion, setSeleccion, cantidadesDev, setCantidadesDev, medioDev, setMedioDev, reponeStock, setReponeStock, motivoDev, setMotivoDev, confirmarDevAbierto, setConfirmarDevAbierto, ventaAAnular, setVentaAAnular, anulando, setAnulando, devolviendo, setDevolviendo, reintentandoId, setReintentandoId, comprobante, setComprobante, colaArca, setColaArca, qrVenta, setQrVenta, qrDlgRef, mediosRef, anchoComp, setAnchoComp, aviso, setAviso, cargar, ventasFiltradas, filtrosActivosVentas, abrirDetalle, abrirComprobante, confirmarAnulacion, evaluacionDevolucion, solicitarDevolucion, manejarDevolucion, kpisVentas, baseIdTabs };
}

export type PanelVentasModelo = ReturnType<typeof usePanelVentas>;
