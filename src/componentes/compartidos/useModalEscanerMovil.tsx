import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";

import { type KpiItem } from "../ui/KpiStrip";

import { useModalAccesible } from "../ui/useModalAccesible";

import { notificar } from "../../lib/avisos";

import { useSesion } from "../../lib/ContextoSesion";

import { parsearEnteroNoNegativo } from "../../lib/dinero";

import { CONFIG_ESCANER_HID_DEFAULT, reproducirBeepEscaner, useEscanerHidGlobal, type ConfigEscanerHid, type StatsRafagaHid } from "../../lib/escanerHid";

import { aplicarConteoMovil, aprobarDispositivoEscaner, cambiarModoEscanerMovil, descartarConteoMovil, detenerServidorEscanerMovil, ESTADO_ESCANER_VACIO, extenderSesionEscanerMovil, guardarConfigEscanerHid, iniciarServidorEscanerMovil, listarConteosMoviles, mensajePorMotivoDetencion, obtenerComandoFirewallEscaner, obtenerConfigEscanerHid, obtenerEstadoEscanerMovil, revocarDispositivoEscaner, suscribirEventosEscanerMovil, type ConteoMovilItem, type DetencionEscanerInfo, type EstadoServidorEscaner, type ModoConteoMovil, type ModoEscanerMovil } from "../../lib/escaner_movil";

import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";

type TabModalEscaner = "movil" | "hid";

type VistaConteos = "resumen" | "detalle";

const MODOS_ESCANER: Array<{ id: ModoEscanerMovil; etiqueta: string; detalle: string }> = [
  { id: "pos_venta", etiqueta: "Venta POS", detalle: "Suma productos al ticket actual" },
  {
    id: "consulta_precio",
    etiqueta: "Consulta",
    detalle: "Muestra precio y stock (sin costos)",
  },
  {
    id: "conteo_rapido",
    etiqueta: "Conteo rápido",
    detalle: "Guarda borradores antes de ajustar stock",
  },
  {
    id: "alta_catalogo",
    etiqueta: "Alta catálogo",
    detalle: "Envía código y foto opcional al catálogo",
  },
];

const DESCRIPCION_MODO_CONTEO: Record<ModoConteoMovil, { etiqueta: string; detalle: string }> = {
  sumar: {
    etiqueta: "Sumar al stock actual",
    detalle:
      "Suma todas las lecturas al stock existente de cada producto. Recomendado para ingresos o rondas parciales.",
  },
  fijar: {
    etiqueta: "Fijar stock contado",
    detalle:
      "Reemplaza el stock actual por la suma total contada por producto. Permite fijar en 0 cuando no queda stock.",
  },
};

interface VistaPreviaConteoProducto {
  productoId: number;
  sku: string;
  nombre: string;
  cantidadFilas: number;
  totalContadoMilli: number;
  stockActualMilli: number | null;
  stockNuevoMilli: number | null;
  deltaMilli: number | null;
  controlaStock: boolean;
  tieneLotesOSeries: boolean;
}

export type ModalEscanerMovilProps = {
  abierto: boolean;
  tabInicial?: TabModalEscaner | undefined;
  motivoDetencion?: DetencionEscanerInfo | null | undefined;
  onDescartarMotivoDetencion?: (() => void) | undefined;
  onCambioEstado?: ((activo: boolean, segundosRestantes: number | null) => void) | undefined;
  onCerrar: () => void;
};

export function useModalEscanerMovil(props: ModalEscanerMovilProps) {
  const {
  abierto,
  tabInicial = "movil",
  motivoDetencion = null,
  onDescartarMotivoDetencion,
  onCambioEstado,
  onCerrar,
} = props;
  const tabsId = useId();
  const { puede } = useSesion();
  const puedeEditarCatalogo = puede("catalog.edit");

  const dlgRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<TabModalEscaner>(tabInicial);
  const [vistaConteos, setVistaConteos] = useState<VistaConteos>("resumen");
  const [estado, setEstado] = useState<EstadoServidorEscaner>(ESTADO_ESCANER_VACIO);
  const [conteos, setConteos] = useState<ConteoMovilItem[]>([]);
  const [modoConteo, setModoConteo] = useState<ModoConteoMovil>("sumar");
  const [confirmarConteoAbierto, setConfirmarConteoAbierto] = useState(false);
  const [confirmarDescarteAbierto, setConfirmarDescarteAbierto] = useState(false);
  const [ipSel, setIpSel] = useState("");
  const [ttlMin, setTtlMin] = useState("240");
  const [firewallCmd, setFirewallCmd] = useState("");
  const [procesando, setProcesando] = useState(false);
  const [renovando, setRenovando] = useState(false);
  const [motivoLocal, setMotivoLocal] = useState<DetencionEscanerInfo | null>(null);
  const [ahoraMs, setAhoraMs] = useState(() => Date.now());
  const estadoActivoRef = useRef(false);
  const pollingEnVueloRef = useRef(false);
  const seqCargaRef = useRef(0);

  // Configuración HID y lectura de prueba en vivo
  const [cfgHid, setCfgHid] = useState<ConfigEscanerHid>(CONFIG_ESCANER_HID_DEFAULT);
  const [ultimaStats, setUltimaStats] = useState<StatsRafagaHid | null>(null);
  const [pruebaInput, setPruebaInput] = useState("");

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (abierto && !dlg.open) {
      setTab(tabInicial);
      dlg.showModal();
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
  }, [abierto, tabInicial]);

  useEffect(() => {
    const dlg = dlgRef.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto,
    contenedor: dlgRef,
    alEscape: onCerrar,
  });

  const onDescartarMotivoRef = useRef(onDescartarMotivoDetencion);
  useEffect(() => {
    onDescartarMotivoRef.current = onDescartarMotivoDetencion;
  }, [onDescartarMotivoDetencion]);

  const aplicarEstado = useCallback((res: EstadoServidorEscaner) => {
    const estabaActivo = estadoActivoRef.current;
    estadoActivoRef.current = res.activo;
    if (res.activo) {
      setMotivoLocal(null);
      onDescartarMotivoRef.current?.();
    } else if (estabaActivo) {
      setMotivoLocal({
        motivo: "ttl_expirado",
        mensaje: mensajePorMotivoDetencion("ttl_expirado"),
        en: new Date().toISOString(),
      });
    }
    setEstado(res);
  }, []);

  const marcarExpirado = useCallback((motivo = "ttl_expirado", mensaje?: string) => {
    estadoActivoRef.current = false;
    setEstado(ESTADO_ESCANER_VACIO);
    setMotivoLocal({
      motivo,
      mensaje: mensajePorMotivoDetencion(motivo, mensaje),
      en: new Date().toISOString(),
    });
  }, []);

  const cargarTodo = useCallback(async () => {
    const seq = ++seqCargaRef.current;
    const [estRes, cntRes, hidRes, fwRes] = await Promise.allSettled([
      obtenerEstadoEscanerMovil(),
      listarConteosMoviles(true),
      obtenerConfigEscanerHid(),
      obtenerComandoFirewallEscaner(),
    ]);
    if (seqCargaRef.current !== seq) return;
    if (estRes.status === "fulfilled") {
      aplicarEstado(estRes.value);
      setIpSel((prev) => prev || estRes.value.ip_lan || estRes.value.interfaces_disponibles[0]?.ip || "");
      if (estRes.value.comando_firewall) setFirewallCmd(estRes.value.comando_firewall);
    }
    if (cntRes.status === "fulfilled") setConteos(cntRes.value);
    if (hidRes.status === "fulfilled") setCfgHid(hidRes.value);
    if (fwRes.status === "fulfilled" && fwRes.value) setFirewallCmd(fwRes.value);
  }, [aplicarEstado]);

  useEffect(() => {
    if (!abierto) return;
    void cargarTodo();
  }, [abierto, cargarTodo]);

  // Refresco liviano sin solapar requests mientras el servidor móvil está encendido y el modal abierto.
  useEffect(() => {
    if (!abierto || !estado.activo || !enEntornoTauri()) return;
    let activo = true;
    const id = window.setInterval(() => {
      if (pollingEnVueloRef.current) return;
      pollingEnVueloRef.current = true;
      void Promise.allSettled([obtenerEstadoEscanerMovil(), listarConteosMoviles(true)])
        .then(([estRes, cntRes]) => {
          if (!activo) return;
          if (estRes.status === "fulfilled") aplicarEstado(estRes.value);
          if (cntRes.status === "fulfilled") setConteos(cntRes.value);
        })
        .finally(() => {
          pollingEnVueloRef.current = false;
        });
    }, 3500);
    return () => {
      activo = false;
      pollingEnVueloRef.current = false;
      window.clearInterval(id);
    };
  }, [abierto, estado.activo, aplicarEstado]);

  // Suscripción local a los eventos de vencimiento (refuerzo de la suscripción global).
  useEffect(() => {
    if (!abierto || !enEntornoTauri()) return;
    let activo = true;
    let limpiar: (() => void) | null = null;
    void suscribirEventosEscanerMovil({
      onExpirado: (payload) => {
        if (activo) marcarExpirado(payload.motivo, payload.mensaje);
      },
    })
      .then((fn) => {
        if (activo) limpiar = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      activo = false;
      limpiar?.();
    };
  }, [abierto, marcarExpirado]);

  const expiraMs = estado.expira_en
    ? Date.parse(estado.expira_en.replace(" ", "T"))
    : Number.NaN;
  const segundosRestantes = Number.isNaN(expiraMs)
    ? null
    : Math.max(0, Math.ceil((expiraMs - ahoraMs) / 1000));
  const enVentanaAviso = segundosRestantes !== null && segundosRestantes <= 60;
  const segundosVisibles = enVentanaAviso ? segundosRestantes : null;

  // Solo activa el ticker de 1 Hz en los últimos 60 s visibles; antes programa un único timeout.
  useEffect(() => {
    if (!abierto || !estado.activo || Number.isNaN(expiraMs)) return;
    const msRestantes = expiraMs - Date.now();
    if (msRestantes <= 60_000) {
      setAhoraMs(Date.now());
      const id = window.setInterval(() => setAhoraMs(Date.now()), 1000);
      return () => window.clearInterval(id);
    }
    const espera = msRestantes - 60_000;
    const timeoutId = window.setTimeout(() => setAhoraMs(Date.now()), Math.max(100, espera));
    return () => window.clearTimeout(timeoutId);
  }, [abierto, estado.activo, expiraMs, enVentanaAviso]);

  useEffect(() => {
    onCambioEstado?.(estado.activo, estado.activo ? segundosVisibles : null);
  }, [estado.activo, onCambioEstado, segundosVisibles]);

  // Escucha activa dentro del calibrador (ignora la pausa por `<dialog open>`).
  useEscanerHidGlobal(
    () => {
      reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
    },
    {
      activo: abierto && tab === "hid",
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
      pausarConDialogo: false,
      minLongitud: 1,
      onStats: (st) => {
        setUltimaStats(st);
        setPruebaInput("");
      },
    },
  );

  async function manejarIniciarDetener() {
    if (procesando) return;
    setProcesando(true);
    try {
      if (estado.activo) {
        const res = await detenerServidorEscanerMovil();
        estadoActivoRef.current = false;
        setMotivoLocal(null);
        onDescartarMotivoDetencion?.();
        setEstado(res);
        notificar({ id: "escaner-detenido", tono: "info", texto: "Escáner móvil detenido." });
      } else {
        const ttlCrudo = parsearEnteroNoNegativo(ttlMin, 100_000) ?? 240;
        const ttl = Math.min(720, Math.max(5, ttlCrudo));
        const res = await iniciarServidorEscanerMovil({
          ipLan: ipSel || null,
          modo: estado.modo,
          ttlMin: ttl,
        });
        aplicarEstado(res);
        setAhoraMs(Date.now());
        if (res.comando_firewall) setFirewallCmd(res.comando_firewall);
        notificar({
          id: "escaner-iniciado",
          tono: "exito",
          texto: "Servidor de escáner móvil iniciado en la red local.",
        });
      }
    } catch (err) {
      notificar({
        id: "escaner-estado-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo cambiar el estado del servidor móvil."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarExtenderSesion() {
    if (renovando) return;
    setRenovando(true);
    try {
      const res = await extenderSesionEscanerMovil();
      aplicarEstado(res);
      setAhoraMs(Date.now());
      notificar({
        id: "escaner-extendido",
        tono: "exito",
        texto: "Sesión del escáner extendida.",
      });
    } catch (err) {
      notificar({
        id: "escaner-extender-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo extender la sesión del escáner."),
      });
    } finally {
      setRenovando(false);
    }
  }

  async function manejarCambioModo(modo: ModoEscanerMovil) {
    if (!estado.activo) {
      setEstado((prev) => ({ ...prev, modo }));
      return;
    }
    try {
      const res = await cambiarModoEscanerMovil(modo);
      aplicarEstado(res);
      notificar({
        id: "escaner-modo",
        tono: "exito",
        texto: `Modo actualizado a ${MODOS_ESCANER.find((m) => m.id === modo)?.etiqueta ?? modo}.`,
      });
    } catch (err) {
      notificar({
        id: "escaner-modo-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo cambiar el modo del escáner."),
      });
    }
  }

  async function manejarAprobar(id: string) {
    try {
      const res = await aprobarDispositivoEscaner(id);
      aplicarEstado(res);
      notificar({ id: "escaner-aprobar", tono: "exito", texto: "Dispositivo aprobado." });
    } catch (err) {
      notificar({
        id: "escaner-aprobar-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo aprobar el dispositivo."),
      });
    }
  }

  async function manejarRevocar(id: string) {
    try {
      const res = await revocarDispositivoEscaner(id);
      aplicarEstado(res);
      notificar({
        id: "escaner-revocar",
        tono: "info",
        texto: "Acceso del dispositivo revocado.",
      });
    } catch (err) {
      notificar({
        id: "escaner-revocar-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo revocar el dispositivo."),
      });
    }
  }

  const vistaPreviaConteo = useMemo<VistaPreviaConteoProducto[]>(() => {
    const mapa = new Map<number, VistaPreviaConteoProducto>();
    for (const c of conteos) {
      if (c.producto_id == null) continue;
      const existente = mapa.get(c.producto_id);
      if (existente) {
        existente.cantidadFilas += 1;
        existente.totalContadoMilli += c.cantidad_milli;
        existente.tieneLotesOSeries = existente.tieneLotesOSeries || Boolean(c.tiene_lotes_o_series);
        if (existente.stockActualMilli === null && c.stock_actual_milli !== undefined) {
          existente.stockActualMilli = c.stock_actual_milli;
        }
        if (c.controla_stock === false) existente.controlaStock = false;
      } else {
        mapa.set(c.producto_id, {
          productoId: c.producto_id,
          sku: c.sku,
          nombre: c.nombre_producto || c.sku || c.codigo,
          cantidadFilas: 1,
          totalContadoMilli: c.cantidad_milli,
          stockActualMilli: c.stock_actual_milli ?? null,
          stockNuevoMilli: null,
          deltaMilli: null,
          controlaStock: c.controla_stock ?? true,
          tieneLotesOSeries: Boolean(c.tiene_lotes_o_series),
        });
      }
    }
    return Array.from(mapa.values()).map((item) => {
      if (!item.controlaStock) {
        return { ...item, stockNuevoMilli: item.stockActualMilli, deltaMilli: 0 };
      }
      if (item.stockActualMilli === null) {
        return {
          ...item,
          stockNuevoMilli: modoConteo === "fijar" ? item.totalContadoMilli : null,
          deltaMilli: modoConteo === "sumar" ? item.totalContadoMilli : null,
        };
      }
      const stockNuevoMilli =
        modoConteo === "fijar"
          ? item.totalContadoMilli
          : item.stockActualMilli + item.totalContadoMilli;
      return {
        ...item,
        stockNuevoMilli,
        deltaMilli: stockNuevoMilli - item.stockActualMilli,
      };
    });
  }, [conteos, modoConteo]);

  const resumenRiesgoConteo = useMemo(() => {
    const fijaACero = vistaPreviaConteo.filter(
      (p) => p.controlaStock && modoConteo === "fijar" && p.stockNuevoMilli === 0,
    );
    const cambiosGrandes = vistaPreviaConteo.filter((p) => {
      if (!p.controlaStock || p.deltaMilli === null || p.stockActualMilli === null) return false;
      const absDelta = Math.abs(p.deltaMilli);
      return (
        absDelta >= 100_000 ||
        (p.stockActualMilli > 0 && absDelta * 2 >= p.stockActualMilli && absDelta >= 10_000)
      );
    });
    const conLotesOSeries = vistaPreviaConteo.filter(
      (p) => p.controlaStock && p.tieneLotesOSeries,
    );
    const motivos: string[] = [];
    if (fijaACero.length > 0) {
      motivos.push(
        `se fijará stock en 0 para ${fijaACero.length} ${fijaACero.length === 1 ? "producto" : "productos"}`,
      );
    }
    if (cambiosGrandes.length > 0) {
      motivos.push(
        `hay cambios grandes de stock en ${cambiosGrandes.length} ${cambiosGrandes.length === 1 ? "producto" : "productos"}`,
      );
    }
    if (conLotesOSeries.length > 0) {
      motivos.push(
        `${conLotesOSeries.length} ${conLotesOSeries.length === 1 ? "producto usa" : "productos usan"} lotes o números de serie`,
      );
    }
    return {
      requiereConfirmacion: motivos.length > 0,
      descripcion:
        motivos.length > 0
          ? `Al aplicar en modo «${DESCRIPCION_MODO_CONTEO[modoConteo].etiqueta}», ${motivos.join("; ")}. ¿Querés continuar?`
          : "",
    };
  }, [modoConteo, vistaPreviaConteo]);

  async function ejecutarAplicarConteos() {
    const ids = conteos.map((c) => c.id);
    if (ids.length === 0) return;
    setProcesando(true);
    try {
      const res = await aplicarConteoMovil(ids, modoConteo);
      const partes = [
        `Conteos aplicados (${DESCRIPCION_MODO_CONTEO[modoConteo].etiqueta.toLowerCase()}): ${res.aplicados}.`,
      ];
      if (res.omitidos_sin_producto > 0) {
        partes.push(`Omitidos sin producto: ${res.omitidos_sin_producto}.`);
      }
      if ((res.omitidos_sin_control_stock ?? 0) > 0) {
        partes.push(`Sin control de stock: ${res.omitidos_sin_control_stock}.`);
      }
      notificar({ id: "escaner-conteo-aplicado", tono: "exito", texto: partes.join(" ") });
      for (const [idx, adv] of (res.advertencias ?? []).entries()) {
        notificar({ id: `escaner-conteo-adv-${idx}`, tono: "aviso", texto: adv });
      }
      await cargarTodo();
    } catch (err) {
      notificar({
        id: "escaner-conteo-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudieron aplicar los conteos móviles."),
      });
    } finally {
      setProcesando(false);
    }
  }

  function manejarAplicarConteos() {
    if (conteos.length === 0) return;
    if (resumenRiesgoConteo.requiereConfirmacion) {
      setConfirmarConteoAbierto(true);
      return;
    }
    void ejecutarAplicarConteos();
  }

  async function ejecutarDescartarConteos() {
    const ids = conteos.map((c) => c.id);
    if (ids.length === 0 || procesando) return;
    setProcesando(true);
    try {
      const n = await descartarConteoMovil(ids);
      setConfirmarDescarteAbierto(false);
      notificar({
        id: "escaner-conteo-descartado",
        tono: "info",
        texto: `Se descartaron ${n} borrador(es) de conteo.`,
      });
      await cargarTodo();
    } catch (err) {
      notificar({
        id: "escaner-conteo-descartar-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudieron descartar los conteos."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarHid(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
    setProcesando(true);
    try {
      const guardado = await guardarConfigEscanerHid({
        ...cfgHid,
        calibrado: cfgHid.calibrado || ultimaStats !== null,
      });
      setCfgHid(guardado);
      notificar({
        id: "escaner-hid-guardado",
        tono: "exito",
        texto: "Configuración de pistola USB guardada.",
      });
    } catch (err) {
      notificar({
        id: "escaner-hid-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración del lector."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function copiarTexto(texto: string, etiqueta: string) {
    try {
      await navigator.clipboard.writeText(texto);
      notificar({
        id: "escaner-copiado",
        tono: "exito",
        texto: `${etiqueta} copiado al portapapeles.`,
      });
    } catch {
      notificar({
        id: "escaner-copiar-error",
        tono: "error",
        texto: `No se pudo copiar ${etiqueta.toLowerCase()}.`,
      });
    }
  }

  const comandoMostrar = firewallCmd || estado.comando_firewall;
  const motivoMostrar = !estado.activo ? (motivoLocal ?? motivoDetencion) : null;
  const mostrarResumenConteo =
    puedeEditarCatalogo && vistaPreviaConteo.length > 0 && vistaConteos === "resumen";

  const kpisHid: KpiItem[] = ultimaStats
    ? [
        {
          clave: "crudo",
          etiqueta: "Código crudo",
          valor: <span className="detalle-wrap">{ultimaStats.codigoCrudo}</span>,
          compacta: true,
        },
        {
          clave: "mapeado",
          etiqueta: "Código interpretado",
          valor: <span className="detalle-wrap">{ultimaStats.codigoMapeado}</span>,
          compacta: true,
        },
        {
          clave: "vel",
          etiqueta: "Velocidad",
          valor: `${ultimaStats.velocidadMsPorChar} ms/car.`,
          compacta: true,
        },
        {
          clave: "term",
          etiqueta: "Terminador / Prefijo",
          valor: `${ultimaStats.terminador} · ${ultimaStats.prefijoDetectado || "ninguno"}${
            ultimaStats.sufijoDetectado ? ` / ${ultimaStats.sufijoDetectado}` : ""
          }`,
          compacta: true,
        },
      ]
    : [];

  return { tabsId, puede, puedeEditarCatalogo, dlgRef, tab, setTab, vistaConteos, setVistaConteos, estado, setEstado, conteos, setConteos, modoConteo, setModoConteo, confirmarConteoAbierto, setConfirmarConteoAbierto, confirmarDescarteAbierto, setConfirmarDescarteAbierto, ipSel, setIpSel, ttlMin, setTtlMin, firewallCmd, setFirewallCmd, procesando, setProcesando, renovando, setRenovando, motivoLocal, setMotivoLocal, ahoraMs, setAhoraMs, estadoActivoRef, pollingEnVueloRef, seqCargaRef, cfgHid, setCfgHid, ultimaStats, setUltimaStats, pruebaInput, setPruebaInput, aplicarEstado, marcarExpirado, cargarTodo, expiraMs, segundosRestantes, enVentanaAviso, segundosVisibles, manejarIniciarDetener, manejarExtenderSesion, manejarCambioModo, manejarAprobar, manejarRevocar, vistaPreviaConteo, resumenRiesgoConteo, ejecutarAplicarConteos, manejarAplicarConteos, ejecutarDescartarConteos, manejarGuardarHid, copiarTexto, comandoMostrar, motivoMostrar, mostrarResumenConteo, kpisHid, abierto, tabInicial, motivoDetencion, onDescartarMotivoDetencion, onCambioEstado, onCerrar };
}

export type ModalEscanerMovilModelo = ReturnType<typeof useModalEscanerMovil>;
