import type { GeometriaQr } from "../componentes/ui/CodigoQr";
import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export type { GeometriaQr };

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
  emision_automatica?: boolean | undefined;
  cert_vencimiento?: string | undefined;
  cert_subject?: string | undefined;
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
  proximo_reintento_en?: string | null | undefined;
  condicion_iva_receptor_id?: number | undefined;
  doc_tipo?: number | undefined;
  doc_nro?: string | undefined;
  cbte_asoc_tipo?: number | null | undefined;
  cbte_asoc_pto_vta?: number | null | undefined;
  cbte_asoc_nro?: number | null | undefined;
  observaciones_json?: string | undefined;
  qr_geometria?: GeometriaQr | null | undefined;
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
  cuit_comercio?: string | undefined;
  cbu_cvu?: string | undefined;
  mcc?: string | undefined;
  mp_point_device_id?: string | undefined;
  mp_sandbox?: boolean | undefined;
  mp_token_configurado?: boolean | undefined;
}

export interface ResultadoQrCobro {
  payload: string;
  qr_geometria: GeometriaQr;
}

export type ProveedorCobro = "transferencia_3_0" | "mercadopago_qr" | "mercadopago_point";
export type EstadoCobroDigital = "pendiente" | "aprobado" | "rechazado" | "vencido" | "cancelado";

export interface CobroDigital {
  id: number;
  proveedor: ProveedorCobro;
  external_reference: string;
  order_id: string;
  venta_id: number | null;
  monto_centavos: number;
  estado: EstadoCobroDigital;
  qr_payload: string;
  qr_geometria: GeometriaQr | null;
  intentos: number;
  ultimo_error: string;
  expira_en: string | null;
  creado_en: string;
  actualizado_en: string;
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
      emision_automatica: false,
      cert_vencimiento: "",
      cert_subject: "",
    };
  }
  return invocarSeguro<ConfigArca>("obtener_config_arca", { token: obtenerTokenSesion() });
}

export async function guardarConfigArca(cfg: ConfigArca): Promise<ConfigArca> {
  return invocarSeguro<ConfigArca>("guardar_config_arca", { token: obtenerTokenSesion(), cfg });
}

export async function cargarCredencialArca(
  tipo: "certificado" | "clave",
  contenidoPem: string,
): Promise<ConfigArca> {
  return invocarSeguro<ConfigArca>("cargar_credencial_arca", {
    token: obtenerTokenSesion(),
    tipo,
    contenidoPem,
  });
}

export async function listarColaArca(limite = 100): Promise<ItemColaArca[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ItemColaArca[]>("listar_cola_arca", {
    token: obtenerTokenSesion(),
    limite,
  });
}

export async function procesarColaArca(): Promise<number> {
  return invocarSeguro<number>("procesar_cola_arca", { token: obtenerTokenSesion() });
}

export async function reintentarItemArca(id: number): Promise<ItemColaArca> {
  return invocarSeguro<ItemColaArca>("reintentar_item_arca", {
    token: obtenerTokenSesion(),
    id,
  });
}

export async function obtenerConfigCobroDigital(): Promise<ConfigCobroDigital> {
  if (!enEntornoTauri()) {
    return {
      qr_habilitado: false,
      proveedor: "transferencia_3_0",
      alias_cbu: "",
      nombre_comercio_qr: "Mi Comercio",
      ciudad_qr: "Buenos Aires",
      mp_habilitado: false,
      mp_pos_external_id: "",
      mp_user_id: "",
      cuit_comercio: "",
      cbu_cvu: "",
      mcc: "5411",
      mp_point_device_id: "",
      mp_sandbox: true,
      mp_token_configurado: false,
    };
  }
  return invocarSeguro<ConfigCobroDigital>("obtener_config_cobro_digital", {
    token: obtenerTokenSesion(),
  });
}

export async function guardarConfigCobroDigital(
  cfg: ConfigCobroDigital,
): Promise<ConfigCobroDigital> {
  return invocarSeguro<ConfigCobroDigital>("guardar_config_cobro_digital", {
    token: obtenerTokenSesion(),
    cfg,
  });
}

export async function generarQrCobro(
  montoCentavos: number,
  referencia: string,
): Promise<ResultadoQrCobro> {
  return invocarSeguro<ResultadoQrCobro>("generar_qr_cobro", {
    token: obtenerTokenSesion(),
    monto_centavos: montoCentavos,
    referencia,
  });
}

export async function guardarTokenMercadopago(accessToken: string): Promise<ConfigCobroDigital> {
  return invocarSeguro<ConfigCobroDigital>("guardar_token_mercadopago", {
    token: obtenerTokenSesion(),
    access_token: accessToken,
  });
}

export async function eliminarTokenMercadopago(): Promise<ConfigCobroDigital> {
  return invocarSeguro<ConfigCobroDigital>("eliminar_token_mercadopago", {
    token: obtenerTokenSesion(),
  });
}

export async function crearOrdenMercadopagoQr(params: {
  monto_centavos: number;
  referencia: string;
  descripcion: string;
  venta_id?: number | null | undefined;
}): Promise<CobroDigital> {
  return invocarSeguro<CobroDigital>("crear_orden_mercadopago_qr", {
    token: obtenerTokenSesion(),
    monto_centavos: params.monto_centavos,
    referencia: params.referencia,
    descripcion: params.descripcion,
    venta_id: params.venta_id ?? null,
  });
}

export async function crearIntencionMercadopagoPoint(params: {
  monto_centavos: number;
  referencia: string;
  descripcion: string;
  venta_id?: number | null | undefined;
}): Promise<CobroDigital> {
  return invocarSeguro<CobroDigital>("crear_intencion_mercadopago_point", {
    token: obtenerTokenSesion(),
    monto_centavos: params.monto_centavos,
    referencia: params.referencia,
    descripcion: params.descripcion,
    venta_id: params.venta_id ?? null,
  });
}

export async function consultarEstadoCobroDigital(cobroId: number): Promise<CobroDigital> {
  return invocarSeguro<CobroDigital>("consultar_estado_cobro_digital", {
    token: obtenerTokenSesion(),
    cobro_id: cobroId,
  });
}

export async function cancelarCobroDigital(cobroId: number): Promise<CobroDigital> {
  return invocarSeguro<CobroDigital>("cancelar_cobro_digital", {
    token: obtenerTokenSesion(),
    cobro_id: cobroId,
  });
}

export async function listarCobrosDigitales(limite = 50): Promise<CobroDigital[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<CobroDigital[]>("listar_cobros_digitales", {
    token: obtenerTokenSesion(),
    limite,
  });
}
