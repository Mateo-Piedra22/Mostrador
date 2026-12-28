/**
 * Cliente IPC y suscripción de eventos para el escáner móvil LAN (Vía A HTTPS + Vía B HTTP)
 * y la configuración persistida de pistolas USB HID.
 */

import { useEffect, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { GeometriaQr } from "../componentes/ui/CodigoQr";
import { CONFIG_ESCANER_HID_DEFAULT, type ConfigEscanerHid } from "./escanerHid";
import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export const EVENTO_ESCANER_MOVIL = "escaner-movil://lectura";
export const EVENTO_CONFIG_HID_LOCAL = "mostrador:config-hid-actualizada";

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
  qr_https: GeometriaQr | null;
  qr_http_fallback: GeometriaQr | null;
  modo: ModoEscanerMovil;
  expira_en: string | null;
  dispositivos: DispositivoEscaner[];
  conteos_pendientes: number;
  comando_firewall: string;
}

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
}

export interface ResultadoAplicarConteo {
  aplicados: number;
  omitidos_sin_producto: number;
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

export async function detenerServidorEscanerMovil(): Promise<EstadoServidorEscaner> {
  return invocarSeguro<EstadoServidorEscaner>("detener_servidor_escaner_movil", {
    token: obtenerTokenSesion(),
  });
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

export async function aplicarConteoMovil(ids: number[]): Promise<ResultadoAplicarConteo> {
  return invocarSeguro<ResultadoAplicarConteo>("aplicar_conteo_movil", {
    token: obtenerTokenSesion(),
    ids,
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
    .catch(() => {
      // Sin listener en entornos sin puente de eventos.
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
export function useConfigEscanerHid(): ConfigEscanerHid {
  const [cfg, setCfg] = useState<ConfigEscanerHid>(CONFIG_ESCANER_HID_DEFAULT);

  useEffect(() => {
    let activo = true;
    void obtenerConfigEscanerHid()
      .then((res) => {
        if (activo && res) setCfg(res);
      })
      .catch(() => {});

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
