import { invoke } from "@tauri-apps/api/core";
import { obtenerTokenSesion } from "./seguridad";
import { enEntornoTauri } from "./tauri";

export interface ConfigArca {
  habilitado: boolean;
  ambiente: "homologacion" | "produccion";
  cuit_emisor: string;
  razon_social: string;
  punto_venta: number;
  condicion_iva: string;
  inicio_actividades: string;
  certificado_cargado: boolean;
  clave_cargada: boolean;
  emitir_nc_automatica: boolean;
}

export interface ItemColaArca {
  id: number;
  venta_id: number | null;
  devolucion_id: number | null;
  tipo_comprobante: number;
  punto_venta: number;
  numero_comprobante: number | null;
  estado: string;
  cae: string;
  cae_vencimiento: string;
  qr_payload: string;
  error_ultimo: string;
  intentos: number;
  creado_en: string;
}

export interface ConfigCobroDigital {
  qr_habilitado: boolean;
  proveedor: string;
  alias_cbu: string;
  nombre_comercio_qr: string;
  ciudad_qr: string;
  mp_habilitado: boolean;
  mp_pos_external_id: string;
  mp_user_id: string;
}

function tok(): string | null {
  return obtenerTokenSesion();
}

export async function obtenerConfigArca(): Promise<ConfigArca> {
  if (!enEntornoTauri()) {
    return {
      habilitado: false,
      ambiente: "homologacion",
      cuit_emisor: "",
      razon_social: "",
      punto_venta: 1,
      condicion_iva: "monotributo",
      inicio_actividades: "",
      certificado_cargado: false,
      clave_cargada: false,
      emitir_nc_automatica: true,
    };
  }
  return invoke<ConfigArca>("obtener_config_arca", { token: tok() });
}

export async function guardarConfigArca(cfg: ConfigArca): Promise<ConfigArca> {
  return invoke<ConfigArca>("guardar_config_arca", { token: tok(), cfg });
}

export async function cargarCredencialArca(
  tipo: "certificado" | "clave",
  contenidoPem: string,
): Promise<ConfigArca> {
  return invoke<ConfigArca>("cargar_credencial_arca", { token: tok(), tipo, contenidoPem });
}

export async function listarColaArca(limite = 100): Promise<ItemColaArca[]> {
  if (!enEntornoTauri()) return [];
  return invoke<ItemColaArca[]>("listar_cola_arca", { token: tok(), limite });
}

export async function procesarColaArca(): Promise<number> {
  return invoke<number>("procesar_cola_arca", { token: tok() });
}

export async function obtenerConfigCobroDigital(): Promise<ConfigCobroDigital> {
  if (!enEntornoTauri()) {
    return {
      qr_habilitado: false,
      proveedor: "transferencia_3_0",
      alias_cbu: "",
      nombre_comercio_qr: "Mostrador",
      ciudad_qr: "Buenos Aires",
      mp_habilitado: false,
      mp_pos_external_id: "",
      mp_user_id: "",
    };
  }
  return invoke<ConfigCobroDigital>("obtener_config_cobro_digital", { token: tok() });
}

export async function guardarConfigCobroDigital(
  cfg: ConfigCobroDigital,
): Promise<ConfigCobroDigital> {
  return invoke<ConfigCobroDigital>("guardar_config_cobro_digital", { token: tok(), cfg });
}

export async function generarQrCobro(montoCentavos: number, referencia: string): Promise<string> {
  return invoke<string>("generar_qr_cobro", { token: tok(), montoCentavos, referencia });
}
