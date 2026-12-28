import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export interface ConfigImpresora {
  tipo_conexion: "navegador" | "tcp" | "spooler";
  ancho_mm: number;
  host_tcp: string;
  puerto_tcp: number;
  nombre_spooler: string;
  abrir_cajon_efectivo: boolean;
  cortar_papel: boolean;
  copias: number;
}

export interface ResumenMedioPago {
  medio_pago_codigo: string;
  cantidad_pagos: number;
  total_centavos: number;
}

export interface ProductoRankingAbc {
  sku: string;
  nombre: string;
  cantidad_milli: number;
  facturacion_centavos: number;
  participacion_bps: number;
  clase_abc: string;
}

export interface AlertaBajoStock {
  producto_id: number;
  sku: string;
  nombre: string;
  stock_milli: number;
  stock_min_milli: number;
}

export interface AlertaVencimiento {
  sku: string;
  nombre: string;
  lote: string;
  vence_el: string;
  cantidad_milli: number;
}

export interface ReportePnl {
  desde: string;
  hasta: string;
  cantidad_ventas: number;
  ventas_brutas_centavos: number;
  devoluciones_centavos: number;
  ventas_netas_centavos: number;
  ticket_promedio_centavos: number;
  cmv_bruto_centavos: number;
  cmv_devuelto_centavos: number;
  cmv_neto_centavos: number;
  utilidad_bruta_centavos: number;
  gastos_operativos_centavos: number;
  resultado_neto_centavos: number;
  margen_bruto_bps: number;
  margen_neto_bps: number;
  inventario_costo_centavos: number;
  inventario_venta_centavos: number;
  medios_pago: ResumenMedioPago[];
  ranking_abc: ProductoRankingAbc[];
  alertas_stock: AlertaBajoStock[];
  alertas_vencimiento: AlertaVencimiento[];
}

export interface ConfigRespaldo {
  automatico_habilitado: boolean;
  frecuencia_horas: number;
  retencion_maxima: number;
  comprimir_gzip: boolean;
  ultimo_respaldo_en: string;
}

export interface ArchivoRespaldo {
  nombre: string;
  ruta: string;
  tamano_bytes: number;
  creado_en: string;
}

export interface BarraEtiqueta {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GeometriaEtiqueta {
  formato: string;
  codigo_mostrado: string;
  width: number;
  height: number;
  bars: BarraEtiqueta[];
  text: string;
  text_x: number;
  text_y: number;
  font_size: number;
  aria_label: string;
}

export async function obtenerConfigImpresora(): Promise<ConfigImpresora> {
  if (!enEntornoTauri()) {
    return {
      tipo_conexion: "navegador",
      ancho_mm: 80,
      host_tcp: "",
      puerto_tcp: 9100,
      nombre_spooler: "",
      abrir_cajon_efectivo: false,
      cortar_papel: true,
      copias: 1,
    };
  }
  return invocarSeguro<ConfigImpresora>("obtener_config_impresora", {
    token: obtenerTokenSesion(),
  });
}

export async function guardarConfigImpresora(cfg: ConfigImpresora): Promise<ConfigImpresora> {
  return invocarSeguro<ConfigImpresora>("guardar_config_impresora", {
    token: obtenerTokenSesion(),
    cfg,
  });
}

export async function imprimirTicketPrueba(): Promise<string> {
  return invocarSeguro<string>("imprimir_ticket_prueba", { token: obtenerTokenSesion() });
}

export async function abrirCajonDinero(): Promise<string> {
  return invocarSeguro<string>("abrir_cajon_dinero", { token: obtenerTokenSesion() });
}

export async function generarEtiquetaGeometria(
  formato: "ean13" | "code128",
  codigo: string,
): Promise<GeometriaEtiqueta> {
  return invocarSeguro<GeometriaEtiqueta>("generar_etiqueta_geometria", {
    token: obtenerTokenSesion(),
    formato,
    codigo,
  });
}

export async function generarReportePnl(desde: string, hasta: string): Promise<ReportePnl | null> {
  if (!enEntornoTauri()) {
    return {
      desde,
      hasta,
      cantidad_ventas: 0,
      ventas_brutas_centavos: 0,
      devoluciones_centavos: 0,
      ventas_netas_centavos: 0,
      ticket_promedio_centavos: 0,
      cmv_bruto_centavos: 0,
      cmv_devuelto_centavos: 0,
      cmv_neto_centavos: 0,
      utilidad_bruta_centavos: 0,
      gastos_operativos_centavos: 0,
      resultado_neto_centavos: 0,
      margen_bruto_bps: 0,
      margen_neto_bps: 0,
      inventario_costo_centavos: 0,
      inventario_venta_centavos: 0,
      medios_pago: [],
      ranking_abc: [],
      alertas_stock: [],
      alertas_vencimiento: [],
    };
  }
  return invocarSeguro<ReportePnl>("generar_reporte_pnl", {
    token: obtenerTokenSesion(),
    desde,
    hasta,
  });
}

export async function obtenerConfigRespaldo(): Promise<ConfigRespaldo> {
  if (!enEntornoTauri()) {
    return {
      automatico_habilitado: true,
      frecuencia_horas: 24,
      retencion_maxima: 15,
      comprimir_gzip: true,
      ultimo_respaldo_en: "",
    };
  }
  return invocarSeguro<ConfigRespaldo>("obtener_config_respaldo", {
    token: obtenerTokenSesion(),
  });
}

export async function guardarConfigRespaldo(cfg: ConfigRespaldo): Promise<ConfigRespaldo> {
  return invocarSeguro<ConfigRespaldo>("guardar_config_respaldo", {
    token: obtenerTokenSesion(),
    cfg,
  });
}

export async function crearRespaldoComprimido(): Promise<ArchivoRespaldo> {
  return invocarSeguro<ArchivoRespaldo>("crear_respaldo_comprimido", {
    token: obtenerTokenSesion(),
  });
}

export async function listarRespaldos(): Promise<ArchivoRespaldo[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ArchivoRespaldo[]>("listar_respaldos", { token: obtenerTokenSesion() });
}
