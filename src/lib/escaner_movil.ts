/**
 * Cliente IPC y suscripción de eventos para el escáner móvil LAN (Vía A HTTPS + Vía B HTTP)
 * y la configuración persistida de pistolas USB HID.
 */

import { useEffect, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { GeometriaQr } from "../componentes/ui/CodigoQr";
import { notificar } from "./avisos";
import { CONFIG_ESCANER_HID_DEFAULT, type ConfigEscanerHid } from "./escanerHid";
import { enEntornoTauri, extraerMensajeError, invocarSeguro, obtenerTokenSesion } from "./ipc";
import { registrarErrorFront } from "./soporte";

export const EVENTO_ESCANER_MOVIL = "escaner-movil://lectura";
export const EVENTO_ESCANER_POR_VENCER = "escaner-movil://por-vencer";
export const EVENTO_ESCANER_EXPIRADO = "escaner-movil://expirado";
export const EVENTO_CONFIG_HID_LOCAL = "mostrador:config-hid-actualizada";

export type MotivoExpiracionEscaner =
  | "ttl_expirado"
  | "sesion_cerrada"
  | "respaldo_restaurado"
  | "actualizacion"
  | "manual";

export interface EventoPorVencerEscaner {
  expira_en_utc: string;
  segundos_restantes: number;
  modo: string;
  nombre_comercio: string;
}

export interface EventoExpiradoEscaner {
  motivo: MotivoExpiracionEscaner | string;
  mensaje?: string | undefined;
}

export interface DetencionEscanerInfo {
  motivo: MotivoExpiracionEscaner | string;
  mensaje: string;
  en: string;
}

/** Traduce el código de detención del escáner móvil a un mensaje claro en español. */
export function mensajePorMotivoDetencion(
  motivo: string,
  mensajeExplicito?: string | null,
): string {
  const limpio = mensajeExplicito?.trim();
  if (limpio) return limpio;
  switch (motivo) {
    case "ttl_expirado":
      return "La sesión del escáner venció. Generá un QR nuevo para volver a conectar el celular.";
    case "sesion_cerrada":
      return "El escáner móvil se detuvo al cerrar la sesión.";
    case "respaldo_restaurado":
      return "El escáner móvil se detuvo al restaurar un respaldo.";
    case "actualizacion":
      return "El escáner móvil se detuvo para aplicar una actualización.";
    case "manual":
      return "El servidor del escáner móvil fue detenido manualmente.";
    default:
      return "El escáner móvil se detuvo. Generá un QR nuevo para volver a conectar el celular.";
  }
}

export type ModoEscanerMovil =
  | "pos_venta"
  | "consulta_precio"
  | "conteo_rapido"
  | "alta_catalogo";

export interface LecturaEscanerMovil {
  idempotency_key: string;
  codigo: string;
  modo: ModoEscanerMovil;
  cantidad_milli: number;
  dispositivo_id: string;
  dispositivo_nombre: string;
  imagen_base64: string | null;
  recibido_en: string;
  /** Datos opcionales de consulta de precio si el emisor los incluye en el payload. */
  precio_centavos?: number | null | undefined;
  nombre_producto?: string | null | undefined;
  sku?: string | null | undefined;
  stock_estado?: string | null | undefined;
}

export interface InterfazLan {
  nombre: string;
  ip: string;
}

export interface DispositivoEscaner {
  id: string;
  nombre: string;
  ip: string;
  estado: "pendiente" | "aprobado";
  codigo_sas: string;
  conectado: boolean;
  lecturas: number;
  ultima_actividad: string;
}

export interface EstadoServidorEscaner {
  activo: boolean;
  ip_lan: string | null;
  interfaces_disponibles: InterfazLan[];
  puerto_https: number;
  puerto_http_fallback: number;
  url_https: string | null;
  url_http_fallback: string | null;
  url_cert_crt: string | null;
  url_cert_ios: string | null;
  ca_huella_sha256?: string | undefined;
  qr_https: GeometriaQr | null;
  qr_http_fallback: GeometriaQr | null;
  modo: ModoEscanerMovil;
  expira_en: string | null;
  dispositivos: DispositivoEscaner[];
  conteos_pendientes: number;
  comando_firewall: string;
}

export const MODOS_CONTEO_MOVIL = ["fijar", "sumar"] as const;
export type ModoConteoMovil = (typeof MODOS_CONTEO_MOVIL)[number];

export interface ConteoMovilItem {
  id: number;
  idempotency_key: string;
  codigo: string;
  producto_id: number | null;
  sku: string;
  nombre_producto: string;
  cantidad_milli: number;
  dispositivo_nombre: string;
  estado: "pendiente" | "aplicado" | "descartado";
  creado_en: string;
  stock_actual_milli?: number | null | undefined;
  controla_stock?: boolean | undefined;
  tiene_lotes_o_series?: boolean | undefined;
}

export interface ResumenProductoConteo {
  producto_id: number;
  sku: string;
  nombre: string;
  stock_anterior_milli: number;
  stock_nuevo_milli: number;
  delta_milli: number;
  cantidad_filas: number;
  tiene_lotes_o_series: boolean;
}

export interface ResultadoAplicarConteo {
  aplicados: number;
  omitidos_sin_producto: number;
  omitidos_sin_control_stock?: number | undefined;
  modo_conteo?: ModoConteoMovil | string | undefined;
  productos?: ResumenProductoConteo[] | undefined;
  advertencias?: string[] | undefined;
}

export const ESTADO_ESCANER_VACIO: EstadoServidorEscaner = {
  activo: false,
  ip_lan: null,
  interfaces_disponibles: [],
  puerto_https: 48731,
  puerto_http_fallback: 48732,
  url_https: null,
  url_http_fallback: null,
  url_cert_crt: null,
  url_cert_ios: null,
  ca_huella_sha256: "",
  qr_https: null,
  qr_http_fallback: null,
  modo: "pos_venta",
  expira_en: null,
  dispositivos: [],
  conteos_pendientes: 0,
  comando_firewall: "",
};

export async function obtenerConfigEscanerHid(): Promise<ConfigEscanerHid> {
  if (!enEntornoTauri()) return CONFIG_ESCANER_HID_DEFAULT;
  return invocarSeguro<ConfigEscanerHid>("obtener_config_escaner_hid", {
    token: obtenerTokenSesion(),
  });
}

export async function guardarConfigEscanerHid(cfg: ConfigEscanerHid): Promise<ConfigEscanerHid> {
  const guardado = await invocarSeguro<ConfigEscanerHid>("guardar_config_escaner_hid", {
    token: obtenerTokenSesion(),
    cfg,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ConfigEscanerHid>(EVENTO_CONFIG_HID_LOCAL, { detail: guardado }));
  }
  return guardado;
}

export async function obtenerEstadoEscanerMovil(): Promise<EstadoServidorEscaner> {
  if (!enEntornoTauri()) return ESTADO_ESCANER_VACIO;
  return invocarSeguro<EstadoServidorEscaner>("obtener_estado_escaner_movil", {
    token: obtenerTokenSesion(),
  });
}

export async function iniciarServidorEscanerMovil(params: {
  ipLan?: string | null | undefined;
  modo: ModoEscanerMovil;
  ttlMin?: number | null | undefined;
}): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("iniciar_servidor_escaner_movil", {
    token: obtenerTokenSesion(),
    ipLan: params.ipLan ?? null,
    modo: params.modo,
    ttlMin: params.ttlMin ?? null,
  });
}

export async function detenerServidorEscanerMovil(opciones?: {
  silenciarSesionInvalida?: boolean;
}): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>(
    "detener_servidor_escaner_movil",
    {
      token: obtenerTokenSesion(),
    },
    opciones,
  );
}

export async function extenderSesionEscanerMovil(
  minutos?: number | null,
): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("extender_sesion_escaner_movil", {
    token: obtenerTokenSesion(),
    minutos: minutos ?? null,
  });
}

/**
 * Suscribe a los avisos de vencimiento de la sesión del escáner móvil.
 * Devuelve la función de limpieza (`unlisten`); fuera de Tauri es un no-op seguro.
 */
export async function suscribirEventosEscanerMovil(handlers: {
  onPorVencer?: (payload: EventoPorVencerEscaner) => void;
  onExpirado?: (payload: EventoExpiradoEscaner) => void;
  onError?: (err: unknown) => void;
}): Promise<() => void> {
  if (!enEntornoTauri()) return () => {};
  let cancelado = false;
  const limpiezas: UnlistenFn[] = [];

  const registrar = async <T,>(evento: string, cb?: (payload: T) => void) => {
    if (!cb) return;
    const fn = await listen<T>(evento, (ev) => {
      if (!cancelado && ev.payload) cb(ev.payload);
    });
    if (cancelado) fn();
    else limpiezas.push(fn);
  };

  try {
    await Promise.all([
      registrar<EventoPorVencerEscaner>(EVENTO_ESCANER_POR_VENCER, handlers.onPorVencer),
      registrar<EventoExpiradoEscaner>(EVENTO_ESCANER_EXPIRADO, handlers.onExpirado),
    ]);
  } catch (err) {
    handlers.onError?.(err);
    void registrarErrorFront({
      codigo: "ESCANER_EVENTOS_ERROR",
      mensaje: extraerMensajeError(err, "No se pudo suscribir a los eventos del escáner móvil."),
      stack: err instanceof Error ? err.stack : undefined,
      modulo: "escaner_movil",
    });
  }

  return () => {
    cancelado = true;
    while (limpiezas.length > 0) {
      limpiezas.pop()?.();
    }
  };
}

export async function cambiarModoEscanerMovil(
  modo: ModoEscanerMovil,
): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("cambiar_modo_escaner_movil", {
    token: obtenerTokenSesion(),
    modo,
  });
}

export async function aprobarDispositivoEscaner(
  dispositivoId: string,
): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("aprobar_dispositivo_escaner", {
    token: obtenerTokenSesion(),
    dispositivoId,
  });
}

export async function revocarDispositivoEscaner(
  dispositivoId: string,
): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("revocar_dispositivo_escaner", {
    token: obtenerTokenSesion(),
    dispositivoId,
  });
}

export async function listarConteosMoviles(
  soloPendientes: boolean | null = true,
): Promise<ConteoMovilItem[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ConteoMovilItem[]>("listar_conteos_moviles", {
    token: obtenerTokenSesion(),
    soloPendientes,
  });
}

export async function aplicarConteoMovil(
  ids: number[],
  modoConteo: ModoConteoMovil,
): Promise<ResultadoAplicarConteo> {
  return invocarSeguro<ResultadoAplicarConteo>("aplicar_conteo_movil", {
    token: obtenerTokenSesion(),
    ids,
    modoConteo,
  });
}

export async function descartarConteoMovil(ids: number[]): Promise<number> {
  return invocarSeguro<number>("descartar_conteo_movil", {
    token: obtenerTokenSesion(),
    ids,
  });
}

export async function obtenerComandoFirewallEscaner(): Promise<string> {
  if (!enEntornoTauri()) return "";
  return invocarSeguro<string>("obtener_comando_firewall_escaner", {
    token: obtenerTokenSesion(),
  });
}

/** Suscribe a lecturas enviadas desde teléfonos emparejados (solo en runtime de escritorio). */
export function suscribirLecturasMoviles(
  callback: (lectura: LecturaEscanerMovil) => void,
): () => void {
  if (!enEntornoTauri()) return () => {};
  let cancelado = false;
  let unlisten: UnlistenFn | null = null;

  void listen<LecturaEscanerMovil>(EVENTO_ESCANER_MOVIL, (ev) => {
    if (!cancelado && ev.payload) {
      callback(ev.payload);
    }
  })
    .then((fn) => {
      if (cancelado) fn();
      else unlisten = fn;
    })
    .catch((err) => {
      void registrarErrorFront({
        codigo: "ESCANER_LECTURAS_ERROR",
        mensaje: extraerMensajeError(err, "No se pudo suscribir a las lecturas del escáner móvil."),
        stack: err instanceof Error ? err.stack : undefined,
        modulo: "escaner_movil",
      });
    });

  return () => {
    cancelado = true;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
  };
}

/** Mantiene sincronizada la configuración HID persistida con los componentes activos. */
let avisoErrorConfigHidEmitido = false;

/** Reinicia la marca de aviso de error HID (tras éxito de carga o cierre de sesión). */
export function resetearAvisoErrorConfigHid(): void {
  avisoErrorConfigHidEmitido = false;
}

export function useConfigEscanerHid(): ConfigEscanerHid {
  const [cfg, setCfg] = useState<ConfigEscanerHid>(CONFIG_ESCANER_HID_DEFAULT);

  useEffect(() => {
    let activo = true;
    void obtenerConfigEscanerHid()
      .then((res) => {
        if (activo && res) {
          avisoErrorConfigHidEmitido = false;
          setCfg(res);
        }
      })
      .catch(() => {
        if (activo && !avisoErrorConfigHidEmitido) {
          avisoErrorConfigHidEmitido = true;
          notificar({
            id: "escaner-hid-config-error",
            tono: "error",
            texto:
              "No se pudo cargar la configuración del lector USB; se usan valores por defecto.",
          });
        }
      });

    const onCambio = (ev: Event) => {
      const detalle = (ev as CustomEvent<ConfigEscanerHid>).detail;
      if (detalle) setCfg(detalle);
    };
    window.addEventListener(EVENTO_CONFIG_HID_LOCAL, onCambio);
    return () => {
      activo = false;
      window.removeEventListener(EVENTO_CONFIG_HID_LOCAL, onCambio);
    };
  }, []);

  return cfg;
}
