/**
 * Modal de gestión de escáneres:
 * - Celular por QR (Vía A HTTPS LAN con certificado local + Vía B HTTP captura nativa sin certificado),
 *   aprobación SAS de 4 dígitos, borradores de conteo rápido y guía de firewall Windows.
 * - Pistola USB / Calibrar (configuración persistida + diagnóstico de ráfaga en vivo).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  Power,
  QrCode,
  RefreshCw,
  ScanBarcode,
  ShieldAlert,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import { CodigoQr } from "../ui/CodigoQr";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { KpiStrip, type KpiItem } from "../ui/KpiStrip";
import { SeccionCard } from "../ui/SeccionCard";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Switch } from "../ui/Switch";
import { TablaDatos } from "../ui/TablaDatos";
import { obtenerIdPanelTab, obtenerIdTab, TabPanel, Tabs } from "../ui/Tabs";
import { useModalAccesible } from "../ui/useModalAccesible";
import { notificar } from "../../lib/avisos";
import { useSesion } from "../../lib/ContextoSesion";
import { formatearMilesimasEs, parsearEnteroNoNegativo } from "../../lib/dinero";
import {
  CONFIG_ESCANER_HID_DEFAULT,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
  type ConfigEscanerHid,
  type StatsRafagaHid,
  type TipoTerminadorHid,
} from "../../lib/escanerHid";
import {
  aplicarConteoMovil,
  aprobarDispositivoEscaner,
  cambiarModoEscanerMovil,
  descartarConteoMovil,
  detenerServidorEscanerMovil,
  ESTADO_ESCANER_VACIO,
  extenderSesionEscanerMovil,
  guardarConfigEscanerHid,
  iniciarServidorEscanerMovil,
  listarConteosMoviles,
  mensajePorMotivoDetencion,
  obtenerComandoFirewallEscaner,
  obtenerConfigEscanerHid,
  obtenerEstadoEscanerMovil,
  revocarDispositivoEscaner,
  suscribirEventosEscanerMovil,
  type ConteoMovilItem,
  type DetencionEscanerInfo,
  type EstadoServidorEscaner,
  type ModoConteoMovil,
  type ModoEscanerMovil,
} from "../../lib/escaner_movil";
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

function formatearDeltaMilli(deltaMilli: number): string {
  if (deltaMilli === 0) return "0";
  const prefijo = deltaMilli > 0 ? "+" : "-";
  return `${prefijo}${formatearMilesimasEs(Math.abs(deltaMilli))}`;
}

export function ModalEscanerMovil({
  abierto,
  tabInicial = "movil",
  motivoDetencion = null,
  onDescartarMotivoDetencion,
  onCambioEstado,
  onCerrar,
}: {
  abierto: boolean;
  tabInicial?: TabModalEscaner | undefined;
  motivoDetencion?: DetencionEscanerInfo | null | undefined;
  onDescartarMotivoDetencion?: (() => void) | undefined;
  onCambioEstado?: ((activo: boolean, segundosRestantes: number | null) => void) | undefined;
  onCerrar: () => void;
}) {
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

  const aplicarEstado = useCallback(
    (res: EstadoServidorEscaner) => {
      const estabaActivo = estadoActivoRef.current;
      estadoActivoRef.current = res.activo;
      if (res.activo) {
        setMotivoLocal(null);
        onDescartarMotivoDetencion?.();
      } else if (estabaActivo) {
        setMotivoLocal({
          motivo: "ttl_expirado",
          mensaje: mensajePorMotivoDetencion("ttl_expirado"),
          en: new Date().toISOString(),
        });
      }
      setEstado(res);
    },
    [onDescartarMotivoDetencion],
  );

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

  return (
    <dialog
      ref={dlgRef}
      className="drawer drawer-derecha drawer-amplio"
      aria-label="Escáner móvil y lector USB"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCerrar();
      }}
    >
      <div className="modal-head">
        <h2>Escáner móvil y lector USB</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Cerrar escáner móvil y lector USB"
          onClick={onCerrar}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="drawer-body form-stack">
        <Tabs<TabModalEscaner>
          ariaLabel="Opciones de escáner"
          baseId={tabsId}
          conPanel
          activa={tab}
          onChange={setTab}
          tabs={[
            {
              id: "movil",
              etiqueta: "Celular por QR",
              icono: <Smartphone size={14} aria-hidden="true" />,
            },
            {
              id: "hid",
              etiqueta: "Pistola USB / Calibrar",
              icono: <ScanBarcode size={14} aria-hidden="true" />,
            },
          ]}
        />

        <TabPanel
          id={obtenerIdPanelTab(tabsId, "movil")}
          labelledBy={obtenerIdTab(tabsId, "movil")}
          oculto={tab !== "movil"}
        >
          <div className="form-stack">
            <SeccionCard
              titulo="Servidor en red local"
              nivelTitulo="h3"
              acciones={
                <div className="toolbar-inline">
                  <BadgeEstado tono={estado.activo ? "ok" : "info"}>
                    {estado.activo ? "Activo" : "Apagado"}
                  </BadgeEstado>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void cargarTodo()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>Actualizar</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${estado.activo ? "btn-peligro" : "btn-primario"}`}
                    disabled={procesando}
                    onClick={() => void manejarIniciarDetener()}
                  >
                    <Power size={14} aria-hidden="true" />
                    <span>{estado.activo ? "Detener servidor" : "Iniciar servidor"}</span>
                  </button>
                </div>
              }
            >
              <div className="form-grid-3">
                <div className="campo">
                  <label htmlFor="esc-modo">Modo de lectura</label>
                  <select
                    id="esc-modo"
                    value={estado.modo}
                    onChange={(e) => void manejarCambioModo(e.target.value as ModoEscanerMovil)}
                  >
                    {MODOS_ESCANER.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.etiqueta} — {m.detalle}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="esc-ip">Red local (IP del equipo)</label>
                  <select
                    id="esc-ip"
                    value={ipSel}
                    disabled={estado.activo}
                    onChange={(e) => setIpSel(e.target.value)}
                  >
                    {estado.interfaces_disponibles.length === 0 ? (
                      <option value="">Detección automática</option>
                    ) : (
                      estado.interfaces_disponibles.map((iface) => (
                        <option key={iface.ip} value={iface.ip}>
                          {iface.ip} ({iface.nombre})
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="esc-ttl">Duración de sesión (min)</label>
                  <input
                    id="esc-ttl"
                    type="number"
                    min={5}
                    max={720}
                    disabled={estado.activo}
                    value={ttlMin}
                    onChange={(e) => setTtlMin(e.target.value)}
                  />
                  <small className="texto-suave">Entre 5 y 720 minutos (hasta 12 horas).</small>
                </div>
              </div>

              {estado.activo && estado.expira_en && (
                <p className="texto-suave">
                  Vigente hasta: <span className="mono">{estado.expira_en}</span>
                </p>
              )}

              {estado.activo &&
                segundosRestantes !== null &&
                segundosRestantes <= 60 && (
                  <div className="alerta warn" role="alert">
                    <div className="acciones-fila justify-between flex-1-min-0">
                      <span>El escáner se corta en {segundosRestantes} s</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primario"
                        disabled={renovando}
                        onClick={() => void manejarExtenderSesion()}
                      >
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>Extender sesión</span>
                      </button>
                    </div>
                  </div>
                )}

              {motivoMostrar && (
                <div className="alerta warn" role="alert">
                  <div className="acciones-fila justify-between flex-1-min-0">
                    <span>{motivoMostrar.mensaje}</span>
                    <div className="acciones-fila resumen-sep-gap">
                      <button
                        type="button"
                        className="btn btn-sm btn-primario"
                        disabled={procesando}
                        onClick={() => void manejarIniciarDetener()}
                      >
                        <QrCode size={13} aria-hidden="true" />
                        <span>Generar QR nuevo</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        aria-label="Ocultar aviso de escáner detenido"
                        onClick={() => {
                          setMotivoLocal(null);
                          onDescartarMotivoDetencion?.();
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </SeccionCard>

            {estado.activo && (
              <div className="grid-12 grid-stretch">
                <section className="card form-stack col-span-6 card-simetrica">
                  <div className="acciones-fila justify-between">
                    <strong>
                      <QrCode size={15} aria-hidden="true" /> Vía A: Cámara en vivo (HTTPS)
                    </strong>
                    <BadgeEstado tono="ok">:{estado.puerto_https}</BadgeEstado>
                  </div>
                  <p className="texto-suave">
                    Recomendada para escaneo continuo. Instalá el certificado local una sola vez en
                    el teléfono.
                  </p>
                  {estado.qr_https && (
                    <div className="qr-preview-centrado">
                      <CodigoQr
                        geometria={estado.qr_https}
                        payload={estado.url_https ?? undefined}
                        tamanoPx={180}
                        ariaLabel="Código QR Vía A HTTPS LAN"
                        mostrarAcciones
                        nombreArchivo="qr-escaner-https.svg"
                      />
                    </div>
                  )}
                  <div className="acciones-fila card-simetrica-foot">
                    {estado.url_cert_crt && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void copiarTexto(estado.url_cert_crt ?? "", "Enlace certificado Android")
                        }
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>Certificado Android (.crt)</span>
                      </button>
                    )}
                    {estado.url_cert_ios && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void copiarTexto(estado.url_cert_ios ?? "", "Enlace perfil iOS")
                        }
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>Perfil iOS (.mobileconfig)</span>
                      </button>
                    )}
                  </div>
                </section>

                <section className="card form-stack col-span-6 card-simetrica">
                  <div className="acciones-fila justify-between">
                    <strong>
                      <QrCode size={15} aria-hidden="true" /> Vía B: Foto rápida (sin certificado)
                    </strong>
                    <BadgeEstado tono="info">:{estado.puerto_http_fallback}</BadgeEstado>
                  </div>
                  <p className="texto-suave">
                    Funciona de inmediato desde cualquier navegador usando la cámara del teléfono
                    para sacar fotos de códigos.
                  </p>
                  {estado.qr_http_fallback && (
                    <div className="qr-preview-centrado">
                      <CodigoQr
                        geometria={estado.qr_http_fallback}
                        payload={estado.url_http_fallback ?? undefined}
                        tamanoPx={180}
                        ariaLabel="Código QR Vía B HTTP sin certificado"
                        mostrarAcciones
                        nombreArchivo="qr-escaner-http.svg"
                      />
                    </div>
                  )}
                  <p className="texto-suave card-simetrica-foot">
                    No requiere instalar certificados en el dispositivo.
                  </p>
                </section>
              </div>
            )}

            <SeccionCard titulo={`Dispositivos vinculados (${estado.dispositivos.length})`} nivelTitulo="h3">
              <TablaDatos
                ariaLabel="Dispositivos móviles vinculados"
                filas={estado.dispositivos}
                obtenerClave={(d) => d.id}
                vacio="Ningún teléfono conectado todavía."
                columnas={[
                  {
                    clave: "nombre",
                    titulo: "Dispositivo",
                    render: (d) => <strong dir="auto">{d.nombre}</strong>,
                  },
                  {
                    clave: "sas",
                    titulo: "Código SAS",
                    tipo: "estado",
                    render: (d) => (
                      <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                        {d.codigo_sas}
                      </BadgeEstado>
                    ),
                  },
                  {
                    clave: "estado",
                    titulo: "Estado",
                    tipo: "estado",
                    render: (d) => (
                      <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                        {d.estado === "aprobado" ? "Aprobado" : "Pendiente"}
                      </BadgeEstado>
                    ),
                  },
                  {
                    clave: "lecturas",
                    titulo: "Lecturas",
                    tipo: "numero",
                    render: (d) => d.lecturas,
                  },
                  {
                    clave: "acciones",
                    titulo: "Acciones",
                    tipo: "acciones",
                    render: (d) => (
                      <div className="acciones-fila">
                        {d.estado === "pendiente" && (
                          <button
                            type="button"
                            className="btn btn-primario btn-sm"
                            onClick={() => void manejarAprobar(d.id)}
                          >
                            <Check size={13} aria-hidden="true" />
                            <span>Aprobar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          title={`Revocar ${d.nombre}`}
                          aria-label={`Revocar ${d.nombre}`}
                          onClick={() => void manejarRevocar(d.id)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            </SeccionCard>

            <SeccionCard
              titulo={`Borradores de conteo rápido (${conteos.length})`}
              nivelTitulo="h3"
              acciones={
                puedeEditarCatalogo && conteos.length > 0 ? (
                  <div className="toolbar-inline">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={procesando}
                      onClick={() => setConfirmarDescarteAbierto(true)}
                    >
                      Descartar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primario btn-sm"
                      disabled={procesando}
                      onClick={manejarAplicarConteos}
                    >
                      Aplicar conteos
                    </button>
                  </div>
                ) : undefined
              }
            >
              {conteos.length > 0 && (
                <div className="toolbar-inline justify-between">
                  {puedeEditarCatalogo && (
                    <div className="campo campo-grow">
                      <label htmlFor="esc-modo-conteo">Modo de aplicación del conteo</label>
                      <select
                        id="esc-modo-conteo"
                        value={modoConteo}
                        onChange={(e) => setModoConteo(e.target.value as ModoConteoMovil)}
                      >
                        <option value="sumar">{DESCRIPCION_MODO_CONTEO.sumar.etiqueta}</option>
                        <option value="fijar">{DESCRIPCION_MODO_CONTEO.fijar.etiqueta}</option>
                      </select>
                    </div>
                  )}
                  {puedeEditarCatalogo && vistaPreviaConteo.length > 0 && (
                    <SegmentedControl<VistaConteos>
                      ariaLabel="Vista de borradores de conteo"
                      valor={vistaConteos}
                      onChange={setVistaConteos}
                      opciones={[
                        { valor: "resumen", etiqueta: "Resumen" },
                        { valor: "detalle", etiqueta: "Detalle" },
                      ]}
                    />
                  )}
                </div>
              )}

              {puedeEditarCatalogo && conteos.length > 0 && (
                <p className="texto-suave">{DESCRIPCION_MODO_CONTEO[modoConteo].detalle}</p>
              )}

              {mostrarResumenConteo ? (
                <TablaDatos
                  ariaLabel="Vista previa de ajuste de stock"
                  filas={vistaPreviaConteo}
                  obtenerClave={(p) => p.productoId}
                  vacio="Sin productos vinculados para previsualizar."
                  columnas={[
                    {
                      clave: "prod",
                      titulo: "Producto",
                      render: (p) => (
                        <div className="acciones-fila resumen-sep-gap">
                          <span>{p.nombre}</span>
                          {p.cantidadFilas > 1 && (
                            <BadgeEstado tono="info">{p.cantidadFilas} lecturas</BadgeEstado>
                          )}
                          {!p.controlaStock && (
                            <BadgeEstado tono="warn">Sin control de stock</BadgeEstado>
                          )}
                          {p.tieneLotesOSeries && (
                            <BadgeEstado tono="warn">Lotes/series</BadgeEstado>
                          )}
                        </div>
                      ),
                    },
                    {
                      clave: "preview",
                      titulo: "Actual → Nuevo",
                      tipo: "numero",
                      render: (p) => {
                        if (!p.controlaStock) {
                          return <span className="texto-suave">Se omite</span>;
                        }
                        const actual =
                          p.stockActualMilli !== null
                            ? formatearMilesimasEs(p.stockActualMilli)
                            : "?";
                        const nuevo =
                          p.stockNuevoMilli !== null
                            ? formatearMilesimasEs(p.stockNuevoMilli)
                            : "?";
                        return `${actual} → ${nuevo}`;
                      },
                    },
                    {
                      clave: "delta",
                      titulo: "Delta",
                      tipo: "numero",
                      render: (p) => {
                        if (!p.controlaStock || p.deltaMilli === null) {
                          return <span className="texto-suave">—</span>;
                        }
                        const tono =
                          p.deltaMilli < 0 || (modoConteo === "fijar" && p.stockNuevoMilli === 0)
                            ? "warn"
                            : "ok";
                        return (
                          <BadgeEstado tono={tono}>
                            <span className="mono">{formatearDeltaMilli(p.deltaMilli)}</span>
                          </BadgeEstado>
                        );
                      },
                    },
                  ]}
                />
              ) : (
                <TablaDatos
                  ariaLabel="Borradores de conteo rápido"
                  filas={conteos}
                  obtenerClave={(c) => c.id}
                  vacio="No hay borradores de conteo pendientes."
                  columnas={[
                    { clave: "cod", titulo: "Código", tipo: "codigo", render: (c) => c.codigo },
                    {
                      clave: "prod",
                      titulo: "Producto",
                      render: (c) => c.nombre_producto || "Sin vincular",
                    },
                    {
                      clave: "cant",
                      titulo: "Cantidad",
                      tipo: "numero",
                      render: (c) => formatearMilesimasEs(c.cantidad_milli),
                    },
                    { clave: "disp", titulo: "Teléfono", render: (c) => c.dispositivo_nombre },
                  ]}
                />
              )}
            </SeccionCard>

            <SeccionCard
              titulo="Ayuda de red local y Firewall de Windows"
              nivelTitulo="h3"
              acciones={<ShieldAlert size={16} aria-hidden="true" />}
            >
              <p className="texto-suave">
                El teléfono y esta computadora deben estar conectados a la misma red Wi-Fi (perfil
                privado). Si el celular no carga el enlace, habilitá los puertos en el Firewall de
                Windows solo para red privada:
              </p>
              {comandoMostrar ? (
                <div className="acciones-fila">
                  <code className="mono-wrap flex-1-min-0">{comandoMostrar}</code>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void copiarTexto(comandoMostrar, "Comando de firewall")}
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>Copiar</span>
                  </button>
                </div>
              ) : (
                <p className="texto-suave">
                  Iniciá el servidor desde la aplicación de escritorio para ver el comando exacto de
                  tu red.
                </p>
              )}
            </SeccionCard>
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(tabsId, "hid")}
          labelledBy={obtenerIdTab(tabsId, "hid")}
          oculto={tab !== "hid"}
        >
          <div className="form-stack">
            <SeccionCard
              titulo="Configuración de pistola USB"
              nivelTitulo="h3"
              acciones={
                <BadgeEstado tono={cfgHid.calibrado ? "ok" : "info"}>
                  {cfgHid.calibrado ? "Calibrada" : "Valores estándar"}
                </BadgeEstado>
              }
            >
              <form className="form-stack" onSubmit={(e) => void manejarGuardarHid(e)}>
                <div className="form-grid-4">
                  <div className="campo">
                    <label htmlFor="hid-prefijo">Prefijo (opcional)</label>
                    <input
                      id="hid-prefijo"
                      type="text"
                      className="mono"
                      placeholder="Ej. #"
                      value={cfgHid.prefijo}
                      onChange={(e) => setCfgHid((p) => ({ ...p, prefijo: e.target.value }))}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-sufijo">Sufijo (opcional)</label>
                    <input
                      id="hid-sufijo"
                      type="text"
                      className="mono"
                      placeholder="Ej. $"
                      value={cfgHid.sufijo}
                      onChange={(e) => setCfgHid((p) => ({ ...p, sufijo: e.target.value }))}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-term">Tecla final</label>
                    <select
                      id="hid-term"
                      value={cfgHid.terminador}
                      onChange={(e) =>
                        setCfgHid((p) => ({
                          ...p,
                          terminador: e.target.value as TipoTerminadorHid,
                        }))
                      }
                    >
                      <option value="ambos">Enter o Tab</option>
                      <option value="enter">Solo Enter</option>
                      <option value="tab">Solo Tab</option>
                    </select>
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-tol">Tolerancia (ms)</label>
                    <input
                      id="hid-tol"
                      type="number"
                      min={20}
                      max={200}
                      value={cfgHid.tolerancia_ms}
                      onChange={(e) =>
                        setCfgHid((p) => ({
                          ...p,
                          tolerancia_ms: parsearEnteroNoNegativo(e.target.value, 200) ?? 65,
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="form-grid-2">
                  <Switch
                    activo={cfgHid.usar_mapa_us}
                    etiqueta="Corregir guiones y barras en teclado español"
                    onChange={(v) => setCfgHid((p) => ({ ...p, usar_mapa_us: v }))}
                  />
                  <Switch
                    activo={cfgHid.sonido_habilitado}
                    etiqueta="Sonido al escanear"
                    onChange={(v) => setCfgHid((p) => ({ ...p, sonido_habilitado: v }))}
                  />
                </div>

                <div className="acciones-fila justify-between">
                  <button type="submit" className="btn btn-primario btn-sm" disabled={procesando}>
                    Guardar configuración
                  </button>
                  <div className="toolbar-inline" role="group" aria-label="Pruebas de sonido">
                    <span className="texto-suave">Sonidos:</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("ok", true)}
                    >
                      <Volume2 size={14} aria-hidden="true" />
                      <span>Tono OK</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("warn", true)}
                    >
                      <span>Tono alerta</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("error", true)}
                    >
                      <span>Tono error</span>
                    </button>
                  </div>
                </div>
              </form>
            </SeccionCard>

            <SeccionCard
              titulo="Prueba y calibración en vivo"
              nivelTitulo="h3"
              subtitulo="Hacé clic en el recuadro y dispará la pistola sobre cualquier código de barras o QR para medir velocidad y prefijos."
            >
              <div className="campo">
                <label htmlFor="hid-prueba-input">Área de prueba</label>
                <input
                  id="hid-prueba-input"
                  type="text"
                  data-scanner-ok="true"
                  placeholder="Escaneá un código acá…"
                  value={pruebaInput}
                  onChange={(e) => setPruebaInput(e.target.value)}
                />
              </div>

              {ultimaStats ? (
                <KpiStrip items={kpisHid} etiqueta="Resultados de la última ráfaga USB" />
              ) : (
                <p className="texto-suave">Todavía no se detectó una ráfaga en esta prueba.</p>
              )}
            </SeccionCard>
          </div>
        </TabPanel>
      </div>

      <DialogoConfirmacion
        abierto={confirmarDescarteAbierto}
        titulo="Descartar borradores de conteo"
        descripcion={`Se descartarán ${conteos.length} ${conteos.length === 1 ? "borrador" : "borradores"} de conteo sin ajustar el stock. Esta acción no se puede deshacer.`}
        etiquetaConfirmar="Descartar borradores"
        etiquetaCancelar="Cancelar"
        peligroso
        procesando={procesando}
        onConfirmar={() => void ejecutarDescartarConteos()}
        onCancelar={() => {
          if (!procesando) setConfirmarDescarteAbierto(false);
        }}
      />

      <DialogoConfirmacion
        abierto={confirmarConteoAbierto}
        titulo="Confirmar ajuste de stock"
        descripcion={resumenRiesgoConteo.descripcion}
        etiquetaConfirmar="Aplicar conteos"
        etiquetaCancelar="Cancelar"
        peligroso={modoConteo === "fijar"}
        procesando={procesando}
        onConfirmar={() => {
          setConfirmarConteoAbierto(false);
          void ejecutarAplicarConteos();
        }}
        onCancelar={() => setConfirmarConteoAbierto(false)}
      />
    </dialog>
  );
}
