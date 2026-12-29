//! Integración real WSFEv1 (Factura A/B/C, NC A/B/C, RG 5616 `CondicionIVAReceptorId`, `AlicIva`, `CbtesAsoc`),
//! cola outbox con backoff exponencial y QR oficial ARCA v1 con geometría local.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
use chrono::{Duration, NaiveDate, Utc};
use quick_xml::escape::escape;
use quick_xml::events::Event;
use quick_xml::Reader;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::arca::certificados;
use crate::arca::qr_matriz::{self, QrGeometria};
use crate::arca::transporte::TransporteHttp;
use crate::arca::wsaa;
use crate::core::fecha::{ahora_local_iso, hoy_ar_naive};
use crate::core::validacion::{validar_cuit_argentino, validar_dni_argentino};
use crate::error::ErrorMostrador;

/// Endpoint oficial WSFEv1 de homologación.
pub const URL_WSFE_HOMOLOGACION: &str = "https://wswhomo.afip.gov.ar/wsfev1/service.asmx";
/// Endpoint oficial WSFEv1 de producción.
pub const URL_WSFE_PRODUCCION: &str = "https://servicios1.afip.gov.ar/wsfev1/service.asmx";

/// Duración del lease atómico de un ítem en `cola_arca` (minutos).
const LEASE_ARCA_MINUTOS: i64 = 10;

/// Contador interno para distinguir reclamos concurrentes del mismo proceso.
static CONTADOR_PROCESO_ARCA: AtomicU64 = AtomicU64::new(1);

/// Fecha actual en UTC RFC 3339, mismo formato que `proximo_reintento_en` y `lease_expira_en`.
fn ahora_utc_rfc3339() -> String {
    Utc::now().to_rfc3339()
}

/// Identificador único del reclamo que posee el lease de un ítem de la cola.
fn nuevo_proceso_id() -> String {
    let seq = CONTADOR_PROCESO_ARCA.fetch_add(1, AtomicOrdering::Relaxed);
    format!(
        "pid-{}-t{}-{}",
        std::process::id(),
        Utc::now().timestamp_nanos_opt().unwrap_or(0),
        seq
    )
}

/// Configuración persistente de ARCA (ex-AFIP). Nunca expone la clave privada al frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigArca {
    /// Activa el encolado fiscal en ventas y devoluciones.
    pub habilitado: bool,
    /// Ambiente: `"homologacion"` o `"produccion"`.
    pub ambiente: String,
    /// CUIT emisor (validado Módulo 11).
    pub cuit_emisor: String,
    /// Razón social o nombre comercial.
    pub razon_social: String,
    /// Punto de venta habilitado en ARCA.
    pub punto_venta: i64,
    /// Condición IVA del emisor (`monotributo`, `responsable_inscripto`, `exento`).
    pub condicion_iva: String,
    /// Fecha de inicio de actividades (`YYYY-MM-DD`).
    pub inicio_actividades: String,
    /// Indica si existe certificado X.509 cargado.
    pub certificado_cargado: bool,
    /// Indica si existe clave privada cifrada con DPAPI cargada.
    pub clave_cargada: bool,
    /// Encola Nota de Crédito automáticamente ante devoluciones de ventas facturadas.
    pub emitir_nc_automatica: bool,
    /// Activa el envío automático en segundo plano de comprobantes pendientes.
    #[serde(default)]
    pub emision_automatica: bool,
    /// Fecha de vencimiento `YYYY-MM-DD` extraída del certificado X.509.
    #[serde(default)]
    pub cert_vencimiento: String,
    /// Subject DN extraído del certificado X.509.
    #[serde(default)]
    pub cert_subject: String,
}

impl Default for ConfigArca {
    fn default() -> Self {
        Self {
            habilitado: false,
            ambiente: "homologacion".to_string(),
            cuit_emisor: String::new(),
            razon_social: String::new(),
            punto_venta: 1,
            condicion_iva: "monotributo".to_string(),
            inicio_actividades: String::new(),
            certificado_cargado: false,
            clave_cargada: false,
            emitir_nc_automatica: true,
            emision_automatica: false,
            cert_vencimiento: String::new(),
            cert_subject: String::new(),
        }
    }
}

/// Elemento en la cola outbox offline `cola_arca`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItemColaArca {
    /// ID en cola.
    pub id: i64,
    /// Venta asociada (si es factura).
    pub venta_id: Option<i64>,
    /// Devolución asociada (si es Nota de Crédito).
    pub devolucion_id: Option<i64>,
    /// Tipo de comprobante oficial ARCA (1=FA, 3=NCA, 6=FB, 8=NCB, 11=FC, 13=NCC).
    pub tipo_comprobante: i64,
    /// Punto de venta.
    pub punto_venta: i64,
    /// Número de comprobante asignado por ARCA.
    pub numero_comprobante: Option<i64>,
    /// Estado: `"pendiente"`, `"emitido"`, `"error"` o `"anulado"`.
    pub estado: String,
    /// Código de Autorización Electrónico.
    pub cae: String,
    /// Vencimiento del CAE (`YYYY-MM-DD`).
    pub cae_vencimiento: String,
    /// URL oficial del QR ARCA v1.
    pub qr_payload: String,
    /// Último mensaje de error si lo hubo.
    pub error_ultimo: String,
    /// Cantidad de intentos de envío.
    pub intentos: i64,
    /// Fecha de creación ISO.
    pub creado_en: String,
    /// Próximo reintento programado por backoff exponencial (ISO 8601 UTC).
    pub proximo_reintento_en: Option<String>,
    /// Código `CondicionIVAReceptorId` (RG 5616).
    pub condicion_iva_receptor_id: i64,
    /// Tipo de documento receptor (`80`=CUIT, `96`=DNI, `99`=Sin identificar).
    pub doc_tipo: i64,
    /// Número de documento receptor (solo dígitos).
    pub doc_nro: String,
    /// Tipo de comprobante asociado (NC/ND).
    pub cbte_asoc_tipo: Option<i64>,
    /// Punto de venta del comprobante asociado (NC/ND).
    pub cbte_asoc_pto_vta: Option<i64>,
    /// Número del comprobante asociado (NC/ND).
    pub cbte_asoc_nro: Option<i64>,
    /// Observaciones/errores detallados devueltos por ARCA (JSON).
    pub observaciones_json: String,
    /// Geometría QR local (solo si `qr_payload` no está vacío).
    pub qr_geometria: Option<QrGeometria>,
}

/// Datos mínimos para construir la URL oficial del QR ARCA v1 (sin coma flotante).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatosQrArca {
    /// Versión (siempre `1`).
    pub ver: u8,
    /// Fecha de emisión `YYYY-MM-DD`.
    pub fecha: String,
    /// CUIT emisor sin guiones.
    pub cuit: i64,
    /// Punto de venta.
    #[serde(rename = "ptoVta")]
    pub pto_vta: i64,
    /// Tipo de comprobante oficial.
    #[serde(rename = "tipoCmp")]
    pub tipo_cmp: i64,
    /// Número de comprobante.
    #[serde(rename = "nroCmp")]
    pub nro_cmp: i64,
    /// Importe total en centavos enteros (se serializa como decimal exacto `"importe":1234.50`).
    pub importe_centavos: i64,
    /// Moneda (`"PES"`).
    pub moneda: String,
    /// Cotización (`1`).
    pub ctz: u8,
    /// Tipo de documento receptor (`80=CUIT`, `96=DNI`, `99=Sin identificar`).
    #[serde(rename = "tipoDocRec")]
    pub tipo_doc_rec: i64,
    /// Número de documento receptor.
    #[serde(rename = "nroDocRec")]
    pub nro_doc_rec: i64,
    /// Tipo de código de autorización (`"E"` = CAE).
    #[serde(rename = "tipoCodAut")]
    pub tipo_cod_aut: String,
    /// Número de CAE.
    #[serde(rename = "codAut")]
    pub cod_aut: i64,
}

/// Subtotal agrupado por alícuota para el bloque XML `AlicIva` de WSFEv1.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AlicuotaIvaWsfe {
    /// Código oficial ARCA (`3`=0%, `4`=10,5%, `5`=21%, `6`=27%, `8`=5%, `9`=2,5%).
    pub id: i64,
    /// Base imponible neta en centavos enteros.
    pub base_imp_centavos: i64,
    /// Importe de impuesto IVA en centavos enteros.
    pub importe_centavos: i64,
}

/// Comprobante asociado requerido en Notas de Crédito / Débito (`CbtesAsoc`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComprobanteAsociadoWsfe {
    /// Tipo de comprobante original (1, 6, 11, etc.).
    pub tipo: i64,
    /// Punto de venta original.
    pub pto_vta: i64,
    /// Número de comprobante original.
    pub nro: i64,
}

/// Formatea centavos enteros a cadena decimal invariante `"1234.56"` sin usar flotantes.
#[must_use]
pub fn centavos_a_decimal_arca(centavos: i64) -> String {
    let neg = centavos < 0;
    let abs = centavos.unsigned_abs();
    let pesos = abs / 100;
    let cents = abs % 100;
    if neg {
        format!("-{pesos}.{cents:02}")
    } else {
        format!("{pesos}.{cents:02}")
    }
}

/// Mapea una alícuota en basis points al código oficial de tabla `AlicIva` de ARCA.
#[must_use]
pub fn codigo_alicuota_arca(bps: i64) -> i64 {
    match bps {
        0 => 3,
        250 => 9,
        500 => 8,
        1050 => 4,
        2100 => 5,
        2700 => 6,
        _ => 5,
    }
}

/// Tope legal RG 5700/2025 para emitir a Consumidor Final sin identificar (`$10.000.000`).
pub const TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS: i64 = 1_000_000_000;

/// Mapea la condición frente al IVA del receptor al identificador oficial RG 5616 (`CondicionIVAReceptorId`).
/// Rechaza valores desconocidos en lugar de hacer fallback silencioso a Consumidor Final (`BED-016`).
pub fn condicion_iva_receptor_id(cond_iva: &str) -> Result<i64, ErrorMostrador> {
    match cond_iva.trim().to_ascii_lowercase().as_str() {
        "responsable_inscripto" | "ri" => Ok(1),
        "exento" | "sujeto_exento" => Ok(4),
        "consumidor_final" | "cf" => Ok(5),
        "monotributo" | "responsable_monotributo" => Ok(6),
        "no_categorizado" => Ok(7),
        "proveedor_exterior" => Ok(8),
        "cliente_exterior" => Ok(9),
        "iva_no_alcanzado" => Ok(15),
        otro => Err(ErrorMostrador::Validacion(format!(
            "Condición frente al IVA del receptor no reconocida ('{otro}') para ARCA RG 5616."
        ))),
    }
}

/// Determina automáticamente el tipo de comprobante ARCA (A/B/C o Nota de Crédito A/B/C).
#[must_use]
pub fn determinar_tipo_comprobante(
    cond_iva_emisor: &str,
    cond_iva_cliente: &str,
    doc_cliente_valido_cuit: bool,
    es_nota_credito: bool,
) -> i64 {
    let emisor = cond_iva_emisor.trim().to_lowercase();
    let cliente = cond_iva_cliente.trim().to_lowercase();
    if emisor == "responsable_inscripto" {
        let es_a = doc_cliente_valido_cuit
            && (cliente == "responsable_inscripto" || cliente == "monotributo");
        match (es_a, es_nota_credito) {
            (true, false) => 1,  // Factura A
            (true, true) => 3,   // Nota de Crédito A
            (false, false) => 6, // Factura B
            (false, true) => 8,  // Nota de Crédito B
        }
    } else if es_nota_credito {
        13 // Nota de Crédito C
    } else {
        11 // Factura C
    }
}

/// Calcula el próximo delay de backoff exponencial (`1m`, `5m`, `15m`, `1h`, `6h`).
#[must_use]
pub fn backoff_reintento_minutos(intentos: i64) -> i64 {
    match intentos {
        0 | 1 => 1,
        2 => 5,
        3 => 15,
        4 => 60,
        _ => 360,
    }
}

/// Construye la URL oficial del QR fiscal ARCA (`https://www.arca.gob.ar/fe/qr/?p=<base64>`)
/// serializando `importe` como decimal exacto desde centavos enteros (cero `f64`).
pub fn generar_url_qr_arca(datos: &DatosQrArca) -> Result<String, ErrorMostrador> {
    let importe_dec = centavos_a_decimal_arca(datos.importe_centavos);
    let fecha_esc = serde_json::to_string(&datos.fecha)?;
    let moneda_esc = serde_json::to_string(&datos.moneda)?;
    let tipo_cod_esc = serde_json::to_string(&datos.tipo_cod_aut)?;
    let json = format!(
        "{{\"ver\":{},\"fecha\":{fecha_esc},\"cuit\":{},\"ptoVta\":{},\"tipoCmp\":{},\"nroCmp\":{},\"importe\":{importe_dec},\"moneda\":{moneda_esc},\"ctz\":{},\"tipoDocRec\":{},\"nroDocRec\":{},\"tipoCodAut\":{tipo_cod_esc},\"codAut\":{}}}",
        datos.ver,
        datos.cuit,
        datos.pto_vta,
        datos.tipo_cmp,
        datos.nro_cmp,
        datos.ctz,
        datos.tipo_doc_rec,
        datos.nro_doc_rec,
        datos.cod_aut
    );
    let b64 = BASE64_STD.encode(json.as_bytes());
    Ok(format!("https://www.arca.gob.ar/fe/qr/?p={b64}"))
}

/// Construye el envelope SOAP `FECompUltimoAutorizado`.
#[must_use]
pub fn construir_soap_ultimo_autorizado(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    punto_venta: i64,
    tipo_comprobante: i64,
) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECompUltimoAutorizado><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:PtoVta>{punto_venta}</ar:PtoVta><ar:CbteTipo>{tipo_comprobante}</ar:CbteTipo></ar:FECompUltimoAutorizado></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Construye el envelope SOAP `FECompConsultar` para verificar idempotencia antes de reenviar (`BED-005`).
#[must_use]
pub fn construir_soap_fe_comp_consultar(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    punto_venta: i64,
    tipo_comprobante: i64,
    numero_comprobante: i64,
) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECompConsultar><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:FeCompConsReq><ar:CbteTipo>{tipo_comprobante}</ar:CbteTipo><ar:CbteNro>{numero_comprobante}</ar:CbteNro><ar:PtoVta>{punto_venta}</ar:PtoVta></ar:FeCompConsReq></ar:FECompConsultar></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Resultado estructurado de `FECompConsultar` para distinguir inexistencia real (`602`/`R`)
/// de fallos de transporte, HTTP 5xx, SOAP Fault o respuestas malformadas.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResultadoConsultaArca {
    /// ARCA confirmó que el comprobante ya fue autorizado.
    Aprobado {
        /// Código de autorización electrónico (CAE).
        cae: String,
        /// Vencimiento del CAE (`YYYY-MM-DD`).
        cae_vto: String,
        /// Fecha real del comprobante (`YYYY-MM-DD`) si vino en `<CbteFch>`.
        cbte_fch: Option<String>,
    },
    /// ARCA confirmó explícitamente que el comprobante no existe (`Err 602` o `Resultado = R` sin error de servidor).
    NoExiste,
    /// Respuesta HTTP no exitosa, SOAP Fault, XML inválido u otro error de ARCA: NO reemitir a ciegas.
    Error {
        /// Descripción legible del problema.
        mensaje: String,
    },
}

fn formatear_fecha_arca_yyyymmdd(raw: &str) -> Option<String> {
    let limpio = raw.trim();
    if limpio.len() == 8 && limpio.bytes().all(|b| b.is_ascii_digit()) {
        Some(format!(
            "{}-{}-{}",
            &limpio[0..4],
            &limpio[4..6],
            &limpio[6..8]
        ))
    } else {
        None
    }
}

/// Interpreta una respuesta HTTP/SOAP de `FECompConsultar` con criterio *fail-closed*:
/// solo devuelve [`ResultadoConsultaArca::NoExiste`] ante código `602` o rechazo `R` explícito
/// con HTTP 2xx y XML válido sin `<faultstring>`.
#[must_use]
pub fn interpretar_respuesta_fe_comp_consultar(status: u16, xml: &str) -> ResultadoConsultaArca {
    if status >= 400 {
        let fault = extraer_primer_tag(xml, "faultstring");
        let mensaje = match fault {
            Some(f) => format!("FECompConsultar devolvió HTTP {status} (SOAP Fault): {f}"),
            None => format!("FECompConsultar devolvió HTTP {status}."),
        };
        return ResultadoConsultaArca::Error { mensaje };
    }
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return ResultadoConsultaArca::Error {
            mensaje: format!("Error SOAP de ARCA en FECompConsultar: {fault}"),
        };
    }

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut tag = String::new();
    let mut en_err = false;
    let mut resultado = String::new();
    let mut cae = String::new();
    let mut fch_vto = String::new();
    let mut cbte_fch = String::new();
    let mut err_codes: Vec<String> = Vec::new();
    let mut err_msgs: Vec<String> = Vec::new();
    let mut buf = Vec::new();
    let mut error_xml: Option<String> = None;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == "Err" {
                    en_err = true;
                }
                tag = loc;
            }
            Ok(Event::Text(e)) => {
                let val = e
                    .xml_content(quick_xml::XmlVersion::Implicit1_0)
                    .into_owned();
                if en_err {
                    match tag.as_str() {
                        "Code" => err_codes.push(val.trim().to_string()),
                        "Msg" => err_msgs.push(val.trim().to_string()),
                        _ => {}
                    }
                } else {
                    match tag.as_str() {
                        "Resultado" => resultado = val,
                        "CodAutorizacion" | "CAE" => cae = val,
                        "FchVto" | "CAEFchVto" => fch_vto = val,
                        "CbteFch" => cbte_fch = val,
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == "Err" {
                    en_err = false;
                }
                tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                error_xml = Some(e.to_string());
                break;
            }
            _ => {}
        }
        buf.clear();
    }
    if let Some(err) = error_xml {
        return ResultadoConsultaArca::Error {
            mensaje: format!("XML inválido en respuesta FECompConsultar: {err}"),
        };
    }

    let cae_limpio = cae.trim().to_string();
    if resultado.trim() == "A" && !cae_limpio.is_empty() {
        let vto = formatear_fecha_arca_yyyymmdd(&fch_vto).unwrap_or(fch_vto);
        let fch = formatear_fecha_arca_yyyymmdd(&cbte_fch);
        return ResultadoConsultaArca::Aprobado {
            cae: cae_limpio,
            cae_vto: vto,
            cbte_fch: fch,
        };
    }

    if !err_codes.is_empty() {
        // Código oficial ARCA 602 = "Sin Resultados" (el comprobante realmente no existe).
        if err_codes.iter().all(|c| c == "602") {
            return ResultadoConsultaArca::NoExiste;
        }
        let detalle = err_codes
            .iter()
            .zip(err_msgs.iter().chain(std::iter::repeat(&String::new())))
            .map(|(c, m)| format!("[{c}] {m}").trim().to_string())
            .collect::<Vec<_>>()
            .join("; ");
        return ResultadoConsultaArca::Error {
            mensaje: format!("FECompConsultar devolvió error de ARCA: {detalle}"),
        };
    }

    if resultado.trim() == "R" {
        return ResultadoConsultaArca::NoExiste;
    }

    ResultadoConsultaArca::Error {
        mensaje: "Respuesta ambigua de FECompConsultar (sin CAE, ni código 602, ni resultado R)."
            .to_string(),
    }
}

/// Parsea `FECompConsultarResponse` y devuelve `Some((cae, cae_vto))` si ARCA ya aprobó ese comprobante.
#[must_use]
pub fn parsear_respuesta_fe_comp_consultar(xml: &str) -> Option<(String, String)> {
    match interpretar_respuesta_fe_comp_consultar(200, xml) {
        ResultadoConsultaArca::Aprobado { cae, cae_vto, .. } => Some((cae, cae_vto)),
        _ => None,
    }
}

/// Construye el envelope SOAP `FEParamGetCondicionIvaReceptor` (RG 5616).
#[must_use]
pub fn construir_soap_condiciones_iva_receptor(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    clase_cmp: Option<&str>,
) -> String {
    let clase_tag = clase_cmp
        .map(|c| format!("<ar:ClaseCmp>{}</ar:ClaseCmp>", escape(c)))
        .unwrap_or_default();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FEParamGetCondicionIvaReceptor><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth>{clase_tag}</ar:FEParamGetCondicionIvaReceptor></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Datos para construir un envelope SOAP `FECAESolicitar` conforme a RG 5616 y RG 5614.
#[derive(Debug, Clone)]
pub struct SolicitudFecae<'a> {
    /// Token WSAA.
    pub token: &'a str,
    /// Firma WSAA.
    pub sign: &'a str,
    /// CUIT emisor solo dígitos.
    pub cuit_emisor_digitos: &'a str,
    /// Punto de venta habilitado.
    pub punto_venta: i64,
    /// Tipo de comprobante oficial ARCA.
    pub tipo_comprobante: i64,
    /// Número correlativo del comprobante.
    pub numero_comprobante: i64,
    /// Fecha de emisión `YYYYMMDD`.
    pub fecha_yyyymmdd: &'a str,
    /// Tipo de documento receptor (`80`, `96`, `99`).
    pub doc_tipo: i64,
    /// Número de documento receptor (`0` si `doc_tipo == 99`).
    pub doc_nro: &'a str,
    /// Identificador `CondicionIVAReceptorId` obligatorio (RG 5616).
    pub condicion_iva_receptor_id: i64,
    /// Importe total en centavos enteros.
    pub total_centavos: i64,
    /// Importe de IVA en centavos enteros.
    pub iva_centavos: i64,
    /// Desglose `AlicIva[]` por alícuota (obligatorio en Factura A/B y NC A/B).
    pub alicuotas_iva: Vec<AlicuotaIvaWsfe>,
    /// Comprobantes asociados (obligatorio en NC/ND).
    pub cbtes_asoc: Vec<ComprobanteAsociadoWsfe>,
}

/// Construye el envelope SOAP `FECAESolicitar` completo con `quick-xml` escaping y montos exactos.
#[must_use]
pub fn construir_soap_fecae(req: &SolicitudFecae<'_>) -> String {
    let (neto_centavos, iva_centavos) =
        if !req.alicuotas_iva.is_empty() && !matches!(req.tipo_comprobante, 11 | 13) {
            // Calcular ImpNeto e ImpIVA directamente desde SUM(AlicIva) para evitar descuadres de redondeo.
            let suma_neto = req
                .alicuotas_iva
                .iter()
                .fold(0_i64, |acc, a| acc.saturating_add(a.base_imp_centavos));
            let suma_iva = req
                .alicuotas_iva
                .iter()
                .fold(0_i64, |acc, a| acc.saturating_add(a.importe_centavos));
            (suma_neto, suma_iva)
        } else {
            (
                (req.total_centavos - req.iva_centavos).max(0),
                req.iva_centavos,
            )
        };
    let imp_total = centavos_a_decimal_arca(req.total_centavos);
    let imp_neto = centavos_a_decimal_arca(neto_centavos);
    let imp_iva = centavos_a_decimal_arca(iva_centavos);

    let alic_xml = if !req.alicuotas_iva.is_empty() && !matches!(req.tipo_comprobante, 11 | 13) {
        let inner: String = req
            .alicuotas_iva
            .iter()
            .map(|a| {
                format!(
                    "<ar:AlicIva><ar:Id>{}</ar:Id><ar:BaseImp>{}</ar:BaseImp><ar:Importe>{}</ar:Importe></ar:AlicIva>",
                    a.id,
                    centavos_a_decimal_arca(a.base_imp_centavos),
                    centavos_a_decimal_arca(a.importe_centavos)
                )
            })
            .collect();
        format!("<ar:Iva>{inner}</ar:Iva>")
    } else {
        String::new()
    };

    let cbtes_asoc_xml = if !req.cbtes_asoc.is_empty() {
        let inner: String = req
            .cbtes_asoc
            .iter()
            .map(|c| {
                format!(
                    "<ar:CbteAsoc><ar:Tipo>{}</ar:Tipo><ar:PtoVta>{}</ar:PtoVta><ar:Nro>{}</ar:Nro></ar:CbteAsoc>",
                    c.tipo, c.pto_vta, c.nro
                )
            })
            .collect();
        format!("<ar:CbtesAsoc>{inner}</ar:CbtesAsoc>")
    } else {
        String::new()
    };

    // Factura C (11) y NC C (13) informan ImpIVA = 0.00 e ImpNeto = ImpTotal según especificación ARCA
    let (neto_xml, iva_xml) = if matches!(req.tipo_comprobante, 11 | 13) {
        (imp_total.as_str(), "0.00")
    } else {
        (imp_neto.as_str(), imp_iva.as_str())
    };

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECAESolicitar><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>{}</ar:PtoVta><ar:CbteTipo>{}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest><ar:Concepto>1</ar:Concepto><ar:DocTipo>{}</ar:DocTipo><ar:DocNro>{}</ar:DocNro><ar:CbteDesde>{}</ar:CbteDesde><ar:CbteHasta>{}</ar:CbteHasta><ar:CbteFch>{}</ar:CbteFch><ar:ImpTotal>{imp_total}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>{neto_xml}</ar:ImpNeto><ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpIVA>{iva_xml}</ar:ImpIVA><ar:ImpTrib>0.00</ar:ImpTrib><ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>{}</ar:CondicionIVAReceptorId>{cbtes_asoc_xml}{alic_xml}</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar></soapenv:Body></soapenv:Envelope>",
        escape(req.token),
        escape(req.sign),
        escape(req.cuit_emisor_digitos),
        req.punto_venta,
        req.tipo_comprobante,
        req.doc_tipo,
        escape(req.doc_nro),
        req.numero_comprobante,
        req.numero_comprobante,
        escape(req.fecha_yyyymmdd),
        req.condicion_iva_receptor_id
    )
}

/// Respuesta estructurada de `FECAESolicitar`.
#[derive(Debug, Clone)]
pub struct RespuestaFecae {
    /// Resultado (`"A"` aprobado, `"R"` rechazado).
    pub resultado: String,
    /// Número de CAE si fue aprobado.
    pub cae: String,
    /// Vencimiento del CAE (`YYYY-MM-DD`).
    pub cae_vto: String,
    /// Observaciones informativas.
    pub observaciones: Vec<String>,
    /// Errores reportados por ARCA.
    pub errores: Vec<String>,
}

fn resolver_general_ref(e: &quick_xml::events::BytesRef<'_>, dst: &mut String) {
    if let Some(ch) = e.resolve_char_ref().ok().flatten() {
        dst.push(ch);
    } else {
        match e.as_ref() {
            "lt" => dst.push('<'),
            "gt" => dst.push('>'),
            "amp" => dst.push('&'),
            "quot" => dst.push('"'),
            "apos" => dst.push('\''),
            otro => {
                dst.push('&');
                dst.push_str(otro);
                dst.push(';');
            }
        }
    }
}

fn extraer_primer_tag(xml: &str, tag_local: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut dentro = false;
    let mut acum = String::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) if e.local_name().as_ref() == tag_local => {
                dentro = true;
                acum.clear();
            }
            Ok(Event::Text(e)) if dentro => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                acum.push_str(&decoded);
            }
            Ok(Event::GeneralRef(e)) if dentro => resolver_general_ref(&e, &mut acum),
            Ok(Event::CData(e)) if dentro => acum.push_str(e.as_ref()),
            Ok(Event::End(e)) if e.local_name().as_ref() == tag_local => {
                return Some(acum);
            }
            Ok(Event::Eof) | Err(_) => return None,
            _ => {}
        }
        buf.clear();
    }
}

fn extraer_bloques_code_msg(xml: &str, tag_padre: &str) -> Vec<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut en_padre = false;
    let mut tag_actual = String::new();
    let mut code = String::new();
    let mut msg = String::new();
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == tag_padre {
                    en_padre = true;
                    code.clear();
                    msg.clear();
                } else if en_padre {
                    tag_actual = loc;
                }
            }
            Ok(Event::Text(e)) if en_padre => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                if tag_actual == "Code" {
                    code.push_str(&decoded);
                } else if tag_actual == "Msg" {
                    msg.push_str(&decoded);
                }
            }
            Ok(Event::GeneralRef(e)) if en_padre => {
                if tag_actual == "Code" {
                    resolver_general_ref(&e, &mut code);
                } else if tag_actual == "Msg" {
                    resolver_general_ref(&e, &mut msg);
                }
            }
            Ok(Event::End(e)) => {
                let loc = e.local_name();
                if loc.as_ref() == tag_padre {
                    en_padre = false;
                    if !code.is_empty() || !msg.is_empty() {
                        out.push(format!("[{code}] {msg}").trim().to_string());
                    }
                }
                tag_actual.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Parsea `CbteNro` de la respuesta SOAP `FECompUltimoAutorizado`.
pub fn parsear_ultimo_autorizado(xml: &str) -> Result<i64, ErrorMostrador> {
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return Err(ErrorMostrador::Validacion(format!(
            "Error SOAP de ARCA en FECompUltimoAutorizado: {fault}"
        )));
    }
    let errores = extraer_bloques_code_msg(xml, "Err");
    if let Some(nro_str) = extraer_primer_tag(xml, "CbteNro") {
        let nro = nro_str.trim().parse::<i64>().map_err(|_| {
            ErrorMostrador::Validacion(format!("CbteNro inválido devuelto por ARCA: '{nro_str}'."))
        })?;
        return Ok(nro);
    }
    if !errores.is_empty() {
        return Err(ErrorMostrador::Validacion(format!(
            "FECompUltimoAutorizado rechazado por ARCA: {}",
            errores.join("; ")
        )));
    }
    Err(ErrorMostrador::Validacion(
        "Respuesta inesperada de FECompUltimoAutorizado (sin CbteNro).".to_string(),
    ))
}

/// Parsea el resultado completo de `FECAESolicitar` incluyendo observaciones, errores y `<faultstring>`.
pub fn parsear_respuesta_fecae(xml: &str) -> Result<RespuestaFecae, ErrorMostrador> {
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return Err(ErrorMostrador::Validacion(format!(
            "Error SOAP de ARCA en FECAESolicitar: {fault}"
        )));
    }
    let errores = extraer_bloques_code_msg(xml, "Err");
    let observaciones = extraer_bloques_code_msg(xml, "Obs");
    let resultado = extraer_primer_tag(xml, "Resultado").unwrap_or_else(|| "R".to_string());
    let cae = extraer_primer_tag(xml, "CAE").unwrap_or_default();
    let cae_vto_raw = extraer_primer_tag(xml, "CAEFchVto").unwrap_or_default();
    let cae_vto = if cae_vto_raw.len() == 8 && cae_vto_raw.bytes().all(|b| b.is_ascii_digit()) {
        format!(
            "{}-{}-{}",
            &cae_vto_raw[0..4],
            &cae_vto_raw[4..6],
            &cae_vto_raw[6..8]
        )
    } else {
        cae_vto_raw
    };
    Ok(RespuestaFecae {
        resultado,
        cae,
        cae_vto,
        observaciones,
        errores,
    })
}

/// Parsea las condiciones IVA receptor devueltas por `FEParamGetCondicionIvaReceptor`.
pub fn parsear_condiciones_iva_receptor(xml: &str) -> Vec<(i64, String)> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut en_item = false;
    let mut tag_actual = String::new();
    let mut id_str = String::new();
    let mut desc = String::new();
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == "CondicionIvaReceptor" {
                    en_item = true;
                    id_str.clear();
                    desc.clear();
                } else if en_item {
                    tag_actual = loc;
                }
            }
            Ok(Event::Text(e)) if en_item => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                let val = quick_xml::escape::unescape(&decoded)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| decoded.into_owned());
                if tag_actual == "Id" {
                    id_str = val;
                } else if tag_actual == "Desc" {
                    desc = val;
                }
            }
            Ok(Event::End(e)) => {
                let loc = e.local_name();
                if loc.as_ref() == "CondicionIvaReceptor" {
                    en_item = false;
                    if let Ok(id) = id_str.parse::<i64>() {
                        out.push((id, desc.clone()));
                    }
                }
                tag_actual.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Agrupa líneas `(alicuota_iva_bps, total_linea_centavos)` en `AlicIva[]`
/// y ajusta cualquier diferencia de redondeo en el bucket de mayor peso para que
/// `SUM(BaseImp + Importe) == total_final` exacto ±0¢ (`BED-015`).
pub fn agrupar_alicuotas_exacto(
    lineas: &[(i64, i64)],
    subtotal_base: i64,
    total_final: i64,
) -> Result<Vec<AlicuotaIvaWsfe>, ErrorMostrador> {
    let mut mapa: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    for &(bps, total_linea) in lineas {
        let base_linea = if subtotal_base > 0 {
            let prop = i128::from(total_final) * i128::from(total_linea);
            let red =
                crate::core::dinero::div_redondear_half_up_i128(prop, i128::from(subtotal_base))?;
            i64::try_from(red).unwrap_or(total_linea)
        } else {
            total_linea
        };
        let iva_linea = crate::core::dinero::calcular_iva_incluido(
            crate::core::dinero::Centavos(base_linea),
            crate::core::dinero::PuntosBase(u32::try_from(bps.max(0)).unwrap_or(2100)),
        )?
        .0;
        let neto = base_linea.saturating_sub(iva_linea);
        let id_arca = codigo_alicuota_arca(bps);
        let e = mapa.entry(id_arca).or_insert((0, 0));
        e.0 = e.0.saturating_add(neto);
        e.1 = e.1.saturating_add(iva_linea);
    }

    let mut alicuotas: Vec<AlicuotaIvaWsfe> = mapa
        .into_iter()
        .map(
            |(id, (base_imp_centavos, importe_centavos))| AlicuotaIvaWsfe {
                id,
                base_imp_centavos,
                importe_centavos,
            },
        )
        .collect();

    if !alicuotas.is_empty() {
        let suma: i64 = alicuotas.iter().fold(0_i64, |acc, a| {
            acc.saturating_add(a.base_imp_centavos)
                .saturating_add(a.importe_centavos)
        });
        let diff = total_final.saturating_sub(suma);
        if diff != 0 {
            if let Some(bucket_mayor) = alicuotas
                .iter_mut()
                .max_by_key(|a| a.base_imp_centavos.saturating_add(a.importe_centavos))
            {
                bucket_mayor.base_imp_centavos =
                    bucket_mayor.base_imp_centavos.saturating_add(diff);
            }
        }
    }
    Ok(alicuotas)
}

/// Calcula el desglose `AlicIva[]` agrupado por alícuota para una venta.
fn construir_alicuotas_venta(
    conn: &Connection,
    venta_id: i64,
    total_final: i64,
) -> Result<Vec<AlicuotaIvaWsfe>, ErrorMostrador> {
    let subtotal: i64 = conn.query_row(
        "SELECT subtotal_centavos FROM ventas WHERE id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(
        "SELECT alicuota_iva_bps, total_linea_centavos FROM venta_items WHERE venta_id = ?1",
    )?;
    let rows = stmt
        .query_map([venta_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    agrupar_alicuotas_exacto(&rows, subtotal, total_final)
}

type FilaConfigArca = (
    i64,
    String,
    String,
    String,
    i64,
    String,
    String,
    String,
    String,
    i64,
    i64,
    String,
    String,
);

/// Obtiene la configuración ARCA desde SQLite sin exponer rutas sensibles ni claves.
pub fn obtener_config_arca(conn: &Connection) -> Result<ConfigArca, ErrorMostrador> {
    let row: Option<FilaConfigArca> = conn
        .query_row(
            "SELECT habilitado, ambiente, cuit_emisor, razon_social, punto_venta,
                    condicion_iva, inicio_actividades, ruta_certificado_pem,
                    ruta_clave_privada_pem, emitir_nc_automatica, emision_automatica,
                    cert_vencimiento, cert_subject
             FROM arca_config WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((
            hab,
            amb,
            cuit,
            razon,
            pto,
            cond,
            ini,
            cert,
            key,
            nc,
            auto_em,
            cert_vto,
            cert_subj,
        )) => ConfigArca {
            habilitado: hab != 0,
            ambiente: amb,
            cuit_emisor: cuit,
            razon_social: razon,
            punto_venta: pto,
            condicion_iva: cond,
            inicio_actividades: ini,
            certificado_cargado: !cert.trim().is_empty(),
            clave_cargada: !key.trim().is_empty(),
            emitir_nc_automatica: nc != 0,
            emision_automatica: auto_em != 0,
            cert_vencimiento: cert_vto,
            cert_subject: cert_subj,
        },
        None => ConfigArca::default(),
    })
}

/// Valida la condición frente al IVA del emisor contra la allowlist estricta de ARCA.
fn validar_condicion_iva_emisor(raw: &str) -> Result<&'static str, ErrorMostrador> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "monotributo" => Ok("monotributo"),
        "responsable_inscripto" => Ok("responsable_inscripto"),
        "exento" => Ok("exento"),
        otro => Err(ErrorMostrador::Validacion(format!(
            "Condición frente al IVA del emisor no permitida ('{otro}'). Usá 'monotributo', 'responsable_inscripto' o 'exento'."
        ))),
    }
}

/// Guarda la configuración de ARCA validando ambiente, `condicion_iva` y CUIT emisor (Módulo 11).
pub fn guardar_config_arca(
    conn: &Connection,
    cfg: &ConfigArca,
) -> Result<ConfigArca, ErrorMostrador> {
    if cfg.ambiente != "homologacion" && cfg.ambiente != "produccion" {
        return Err(ErrorMostrador::Validacion(
            "El ambiente ARCA debe ser 'homologacion' o 'produccion'.".to_string(),
        ));
    }
    let condicion_iva = validar_condicion_iva_emisor(&cfg.condicion_iva)?;
    let cuit_raw = cfg.cuit_emisor.trim();
    let cuit = if cuit_raw.is_empty() {
        String::new()
    } else {
        validar_cuit_argentino(cuit_raw)?
    };
    let pto = cfg.punto_venta.clamp(1, 99_999);
    conn.execute(
        "INSERT INTO arca_config
            (id, habilitado, ambiente, cuit_emisor, razon_social, punto_venta,
             condicion_iva, condicion_iva_emisor, inicio_actividades, emitir_nc_automatica,
             emision_automatica, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
            habilitado = excluded.habilitado,
            ambiente = excluded.ambiente,
            cuit_emisor = excluded.cuit_emisor,
            razon_social = excluded.razon_social,
            punto_venta = excluded.punto_venta,
            condicion_iva = excluded.condicion_iva,
            condicion_iva_emisor = excluded.condicion_iva_emisor,
            inicio_actividades = excluded.inicio_actividades,
            emitir_nc_automatica = excluded.emitir_nc_automatica,
            emision_automatica = excluded.emision_automatica,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.habilitado),
            cfg.ambiente,
            cuit,
            cfg.razon_social.trim(),
            pto,
            condicion_iva,
            cfg.inicio_actividades.trim(),
            i64::from(cfg.emitir_nc_automatica),
            i64::from(cfg.emision_automatica),
            ahora_local_iso(),
        ],
    )?;
    obtener_config_arca(conn)
}

/// Cancela comprobantes pendientes/error o `'en_proceso'` sin número reservado de una venta anulada,
/// marca los `'en_proceso'` con número reservado para resolución al volver ARCA, y encola Nota de Crédito
/// si ya tenía CAE (`BE-18`, sin duplicar NC).
pub fn cancelar_o_nc_venta_anulada(conn: &Connection, venta_id: i64) -> Result<(), ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let ahora = ahora_local_iso();
    conn.execute(
        "UPDATE cola_arca
         SET estado = 'anulado',
             proceso_id = NULL,
             lease_expira_en = NULL,
             error_ultimo = 'Venta anulada antes de emisión fiscal',
             actualizado_en = ?1
         WHERE venta_id = ?2
           AND devolucion_id IS NULL
           AND (estado IN ('pendiente', 'error')
                OR (estado = 'en_proceso' AND numero_comprobante IS NULL))",
        params![ahora, venta_id],
    )?;
    // Si un comprobante en vuelo ya reservó número, NO se anula a ciegas: se advierte para que
    // al finalizar la consulta/emisión el worker programe la NC o anule según respuesta real de ARCA.
    conn.execute(
        "UPDATE cola_arca
         SET error_ultimo = 'Venta anulada en curso: pendiente de verificación fiscal para anular o emitir Nota de Crédito',
             actualizado_en = ?1
         WHERE venta_id = ?2
           AND devolucion_id IS NULL
           AND estado = 'en_proceso'
           AND numero_comprobante IS NOT NULL",
        params![ahora, venta_id],
    )?;

    let emitida: Option<(i64, i64, Option<i64>, i64, i64, String)> = conn
        .query_row(
            "SELECT tipo_comprobante, punto_venta, numero_comprobante,
                    condicion_iva_receptor_id, doc_tipo, doc_nro
             FROM cola_arca
             WHERE venta_id = ?1 AND devolucion_id IS NULL AND estado = 'emitido'
             ORDER BY id DESC LIMIT 1",
            [venta_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;

    if let Some((tipo_orig, pto_vta_orig, nro_orig, cond_rec_id, doc_tipo, doc_nro)) = emitida {
        if cfg.emitir_nc_automatica {
            let ya_hay_nc: i64 = conn.query_row(
                "SELECT COUNT(*) FROM cola_arca
                 WHERE venta_id = ?1 AND devolucion_id IS NULL
                   AND cbte_asoc_tipo = ?2 AND cbte_asoc_pto_vta = ?3 AND cbte_asoc_nro = ?4
                   AND estado <> 'anulado'",
                params![venta_id, tipo_orig, pto_vta_orig, nro_orig],
                |r| r.get(0),
            )?;
            if ya_hay_nc > 0 {
                return Ok(());
            }
            let (total, iva): (i64, i64) = conn.query_row(
                "SELECT total_centavos, iva_centavos FROM ventas WHERE id = ?1",
                [venta_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if total <= 0 {
                return Ok(());
            }
            let tipo_nc = match tipo_orig {
                1 => 3,
                6 => 8,
                11 => 13,
                _ => {
                    determinar_tipo_comprobante(&cfg.condicion_iva, "consumidor_final", false, true)
                }
            };
            let alicuotas = construir_alicuotas_venta(conn, venta_id, total)?;
            let payload = serde_json::json!({
                "venta_id": venta_id,
                "motivo": "anulacion_venta",
                "total_centavos": total,
                "iva_centavos": iva,
                "tipo_doc_rec": doc_tipo,
                "nro_doc_rec": doc_nro,
                "condicion_iva_receptor_id": cond_rec_id,
                "alicuotas_iva": alicuotas,
                "cbte_asoc": {
                    "tipo": tipo_orig,
                    "pto_vta": pto_vta_orig,
                    "nro": nro_orig,
                },
                "ambiente": cfg.ambiente,
            })
            .to_string();
            conn.execute(
                "INSERT INTO cola_arca
                    (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json,
                     condicion_iva_receptor_id, doc_tipo, doc_nro, cbte_asoc_tipo,
                     cbte_asoc_pto_vta, cbte_asoc_nro, creado_en, actualizado_en)
                 VALUES (?1, NULL, ?2, ?3, 'pendiente', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
                params![
                    venta_id,
                    tipo_nc,
                    cfg.punto_venta,
                    payload,
                    cond_rec_id,
                    doc_tipo,
                    doc_nro,
                    tipo_orig,
                    pto_vta_orig,
                    nro_orig,
                    ahora
                ],
            )?;
        }
    }
    Ok(())
}

/// Encola una venta confirmada en la outbox offline `cola_arca` con `CondicionIVAReceptorId` y `AlicIva[]`.
pub fn encolar_venta_arca(conn: &Connection, venta_id: i64) -> Result<i64, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let (total, iva, cli_id): (i64, i64, Option<i64>) = conn.query_row(
        "SELECT total_centavos, iva_centavos, cliente_id FROM ventas WHERE id = ?1",
        [venta_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if total <= 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede emitir un comprobante fiscal ARCA por $0,00 o un importe negativo."
                .to_string(),
        ));
    }
    let (cond_cli, doc_cli) = if let Some(cid) = cli_id {
        conn.query_row(
            "SELECT condicion_iva, documento FROM clientes WHERE id = ?1",
            [cid],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .unwrap_or_else(|_| ("consumidor_final".to_string(), String::new()))
    } else {
        ("consumidor_final".to_string(), String::new())
    };
    let doc_es_cuit = !doc_cli.trim().is_empty() && validar_cuit_argentino(&doc_cli).is_ok();
    let doc_es_dni = !doc_es_cuit && validar_dni_argentino(&doc_cli).is_ok();
    let (doc_tipo, doc_nro) = if doc_es_cuit {
        (
            80_i64,
            doc_cli
                .chars()
                .filter(char::is_ascii_digit)
                .collect::<String>(),
        )
    } else if doc_es_dni {
        (
            96_i64,
            doc_cli
                .chars()
                .filter(char::is_ascii_digit)
                .collect::<String>(),
        )
    } else {
        (99_i64, "0".to_string())
    };
    // BED-017: RG 5700/2025 exige identificar al Consumidor Final a partir de $10.000.000.
    if doc_tipo == 99 && total >= TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS {
        return Err(ErrorMostrador::Validacion(
            "Según RG 5700/2025, para facturar $10.000.000 o más a Consumidor Final debés identificar al cliente con DNI o CUIT."
                .to_string(),
        ));
    }
    let cond_rec_id = condicion_iva_receptor_id(&cond_cli)?;
    let tipo_cmp = determinar_tipo_comprobante(&cfg.condicion_iva, &cond_cli, doc_es_cuit, false);
    // RG 5616: Factura B no admite receptores RI (1) ni Monotributo (6); requieren CUIT y Factura A.
    if matches!(tipo_cmp, 6 | 8) && matches!(cond_rec_id, 1 | 6) {
        return Err(ErrorMostrador::Validacion(
            "RG 5616: no se puede emitir Factura B a un Responsable Inscripto o Monotributista. Cargá un CUIT válido del cliente para emitir Factura A."
                .to_string(),
        ));
    }
    let alicuotas = construir_alicuotas_venta(conn, venta_id, total)?;
    let payload = serde_json::json!({
        "venta_id": venta_id,
        "total_centavos": total,
        "iva_centavos": iva,
        "tipo_doc_rec": doc_tipo,
        "nro_doc_rec": doc_nro,
        "condicion_iva_receptor_id": cond_rec_id,
        "alicuotas_iva": alicuotas,
        "ambiente": cfg.ambiente,
    })
    .to_string();
    let ahora = ahora_local_iso();
    conn.execute(
        "INSERT INTO cola_arca
            (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json,
             condicion_iva_receptor_id, doc_tipo, doc_nro, creado_en, actualizado_en)
         VALUES (?1, NULL, ?2, ?3, 'pendiente', ?4, ?5, ?6, ?7, ?8, ?8)",
        params![
            venta_id,
            tipo_cmp,
            cfg.punto_venta,
            payload,
            cond_rec_id,
            doc_tipo,
            doc_nro,
            ahora
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Encola una Nota de Crédito asociada a una devolución vinculando `CbtesAsoc` si la venta tenía CAE.
pub fn encolar_nota_credito_devolucion(
    conn: &Connection,
    devolucion_id: i64,
    venta_id: i64,
) -> Result<i64, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let (reembolso, iva): (i64, i64) = conn.query_row(
        "SELECT reembolso_centavos, iva_centavos FROM devoluciones WHERE id = ?1",
        [devolucion_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    // BED-014: filtrar estrictamente facturas efectivamente emitidas con CAE real.
    let orig: Option<(i64, i64, Option<i64>, i64, i64, String)> = conn
        .query_row(
            "SELECT tipo_comprobante, punto_venta, numero_comprobante,
                    condicion_iva_receptor_id, doc_tipo, doc_nro
             FROM cola_arca
             WHERE venta_id = ?1 AND devolucion_id IS NULL
               AND estado = 'emitido' AND TRIM(cae) <> ''
             ORDER BY id DESC LIMIT 1",
            [venta_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    let Some((tipo_orig, pto_orig, nro_orig, cond_rec_id, doc_tipo, doc_nro)) = orig else {
        return Err(ErrorMostrador::Validacion(
            "No existe una factura ARCA emitida con CAE para esta venta; no se puede encolar la Nota de Crédito."
                .to_string(),
        ));
    };
    let tipo_orig = Some(tipo_orig);
    let pto_orig = Some(pto_orig);
    let tipo_nc = match tipo_orig {
        Some(1) => 3,
        Some(6) => 8,
        Some(11) => 13,
        _ => determinar_tipo_comprobante(&cfg.condicion_iva, "consumidor_final", false, true),
    };
    // BED-006: calcular AlicIva[] real desde las líneas devueltas (cero fallback fijo a 21%).
    let mut stmt_dev = conn.prepare(
        "SELECT COALESCE(vi.alicuota_iva_bps, 2100), di.monto_centavos
         FROM devolucion_items di
         LEFT JOIN venta_items vi ON vi.id = di.venta_item_id
         WHERE di.devolucion_id = ?1",
    )?;
    let lineas_dev = stmt_dev
        .query_map([devolucion_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let alicuotas = if !lineas_dev.is_empty() {
        let base_dev: i64 = lineas_dev
            .iter()
            .fold(0_i64, |acc, (_, m)| acc.saturating_add(*m));
        agrupar_alicuotas_exacto(&lineas_dev, base_dev, reembolso)?
    } else {
        construir_alicuotas_venta(conn, venta_id, reembolso)?
    };
    let payload = serde_json::json!({
        "devolucion_id": devolucion_id,
        "venta_id": venta_id,
        "total_centavos": reembolso,
        "iva_centavos": iva,
        "tipo_doc_rec": doc_tipo,
        "nro_doc_rec": doc_nro,
        "condicion_iva_receptor_id": cond_rec_id,
        "alicuotas_iva": alicuotas,
        "cbte_asoc": {
            "tipo": tipo_orig,
            "pto_vta": pto_orig,
            "nro": nro_orig,
        },
        "ambiente": cfg.ambiente,
    })
    .to_string();
    let ahora = ahora_local_iso();
    conn.execute(
        "INSERT INTO cola_arca
            (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json,
             condicion_iva_receptor_id, doc_tipo, doc_nro, cbte_asoc_tipo,
             cbte_asoc_pto_vta, cbte_asoc_nro, creado_en, actualizado_en)
         VALUES (?1, ?2, ?3, ?4, 'pendiente', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
        params![
            venta_id,
            devolucion_id,
            tipo_nc,
            cfg.punto_venta,
            payload,
            cond_rec_id,
            doc_tipo,
            doc_nro,
            tipo_orig,
            pto_orig,
            nro_orig,
            ahora
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Columnas de `cola_arca` en el orden exacto de [`FilaItemCola`].
const COLUMNAS_COLA_ARCA: &str = "id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante, estado, cae, cae_vencimiento, qr_payload, error_ultimo, intentos, creado_en, proximo_reintento_en, condicion_iva_receptor_id, doc_tipo, doc_nro, cbte_asoc_tipo, cbte_asoc_pto_vta, cbte_asoc_nro, observaciones_json";

type FilaItemCola = (
    i64,
    Option<i64>,
    Option<i64>,
    i64,
    i64,
    Option<i64>,
    String,
    String,
    String,
    String,
    String,
    i64,
    String,
    Option<String>,
    i64,
    i64,
    String,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    String,
);

fn mapear_item_cola(fila: FilaItemCola) -> ItemColaArca {
    let (
        id,
        venta_id,
        devolucion_id,
        tipo_comprobante,
        punto_venta,
        numero_comprobante,
        estado,
        cae,
        cae_vencimiento,
        qr_payload,
        error_ultimo,
        intentos,
        creado_en,
        proximo_reintento_en,
        condicion_iva_receptor_id,
        doc_tipo,
        doc_nro,
        cbte_asoc_tipo,
        cbte_asoc_pto_vta,
        cbte_asoc_nro,
        observaciones_json,
    ) = fila;
    let qr_geometria = if qr_payload.trim().is_empty() {
        None
    } else {
        qr_matriz::generar_qr_svg_geometria(&qr_payload).ok()
    };
    ItemColaArca {
        id,
        venta_id,
        devolucion_id,
        tipo_comprobante,
        punto_venta,
        numero_comprobante,
        estado,
        cae,
        cae_vencimiento,
        qr_payload,
        error_ultimo,
        intentos,
        creado_en,
        proximo_reintento_en,
        condicion_iva_receptor_id,
        doc_tipo,
        doc_nro,
        cbte_asoc_tipo,
        cbte_asoc_pto_vta,
        cbte_asoc_nro,
        observaciones_json,
        qr_geometria,
    }
}

/// Obtiene un elemento puntual de `cola_arca`.
pub fn obtener_item_cola_arca(conn: &Connection, id: i64) -> Result<ItemColaArca, ErrorMostrador> {
    let row: Option<FilaItemCola> = conn
        .query_row(
            "SELECT id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante,
                    estado, cae, cae_vencimiento, qr_payload, error_ultimo, intentos, creado_en,
                    proximo_reintento_en, condicion_iva_receptor_id, doc_tipo, doc_nro,
                    cbte_asoc_tipo, cbte_asoc_pto_vta, cbte_asoc_nro, observaciones_json
             FROM cola_arca WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                    r.get(19)?,
                    r.get(20)?,
                ))
            },
        )
        .optional()?;
    row.map(mapear_item_cola)
        .ok_or_else(|| ErrorMostrador::NoEncontrado(format!("Comprobante en cola #{id}")))
}

/// Lista los comprobantes recientes en la cola outbox `cola_arca`.
pub fn listar_cola_arca(
    conn: &Connection,
    limite: i64,
) -> Result<Vec<ItemColaArca>, ErrorMostrador> {
    let lim = limite.clamp(1, 300);
    let mut stmt = conn.prepare(
        "SELECT id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante,
                estado, cae, cae_vencimiento, qr_payload, error_ultimo, intentos, creado_en,
                proximo_reintento_en, condicion_iva_receptor_id, doc_tipo, doc_nro,
                cbte_asoc_tipo, cbte_asoc_pto_vta, cbte_asoc_nro, observaciones_json
         FROM cola_arca ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([lim], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
            r.get(7)?,
            r.get(8)?,
            r.get(9)?,
            r.get(10)?,
            r.get(11)?,
            r.get(12)?,
            r.get(13)?,
            r.get(14)?,
            r.get(15)?,
            r.get(16)?,
            r.get(17)?,
            r.get(18)?,
            r.get(19)?,
            r.get(20)?,
        ))
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(mapear_item_cola(r?));
    }
    Ok(out)
}

fn registrar_error_con_backoff(
    conn: &Connection,
    id: i64,
    intentos_prev: i64,
    mensaje: &str,
    obs_json: &str,
    proceso_id: &str,
) -> Result<(), ErrorMostrador> {
    let nuevos_intentos = intentos_prev + 1;
    let mins = backoff_reintento_minutos(nuevos_intentos);
    let proximo = (Utc::now() + Duration::minutes(mins)).to_rfc3339();
    // Solo el proceso dueño del lease puede devolver el ítem a 'error' (P0-D).
    conn.execute(
        "UPDATE cola_arca
         SET estado = 'error', error_ultimo = ?1, intentos = ?2,
             proximo_reintento_en = ?3, observaciones_json = ?4,
             proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?5
         WHERE id = ?6 AND proceso_id = ?7 AND estado = 'en_proceso'",
        params![
            mensaje,
            nuevos_intentos,
            proximo,
            obs_json,
            ahora_utc_rfc3339(),
            id,
            proceso_id
        ],
    )?;
    Ok(())
}

pub(crate) struct ItemWsfePreparado {
    pub(crate) item: ItemColaArca,
    total_centavos: i64,
    iva_centavos: i64,
    alicuotas: Vec<AlicuotaIvaWsfe>,
    cbtes_asoc: Vec<ComprobanteAsociadoWsfe>,
}

pub(crate) enum ResultadoItemWsfe {
    Emitido {
        nro_cmp: i64,
        cae: String,
        cae_vto: String,
        qr_url: String,
        obs_json: String,
    },
    Rechazado {
        mensaje: String,
        obs_json: String,
    },
    ErrorUltimoAut {
        mensaje: String,
    },
}

fn preparar_item_wsfe(
    conn: &Connection,
    item: ItemColaArca,
) -> Result<ItemWsfePreparado, ErrorMostrador> {
    let payload_str: String = conn.query_row(
        "SELECT payload_json FROM cola_arca WHERE id = ?1",
        [item.id],
        |r| r.get(0),
    )?;
    let val: serde_json::Value = serde_json::from_str(&payload_str)?;
    let total_centavos = val["total_centavos"].as_i64().unwrap_or(0);
    let iva_centavos = val["iva_centavos"].as_i64().unwrap_or(0);
    let alicuotas: Vec<AlicuotaIvaWsfe> = val
        .get("alicuotas_iva")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();

    let cbtes_asoc = if let (Some(t), Some(p), Some(n)) = (
        item.cbte_asoc_tipo,
        item.cbte_asoc_pto_vta,
        item.cbte_asoc_nro,
    ) {
        vec![ComprobanteAsociadoWsfe {
            tipo: t,
            pto_vta: p,
            nro: n,
        }]
    } else {
        Vec::new()
    };

    Ok(ItemWsfePreparado {
        item,
        total_centavos,
        iva_centavos,
        alicuotas,
        cbtes_asoc,
    })
}

fn construir_qr_emitido(
    cuit_digitos: &str,
    it: &ItemColaArca,
    nro_cmp: i64,
    total_centavos: i64,
    cae: &str,
    fecha_iso: &str,
) -> Result<String, ErrorMostrador> {
    let cuit_num = cuit_digitos.parse::<i64>().map_err(|_| {
        ErrorMostrador::Validacion("CUIT emisor inválido para QR ARCA.".to_string())
    })?;
    let nro_doc_rec = it.doc_nro.parse::<i64>().map_err(|_| {
        ErrorMostrador::Validacion(
            "Número de documento receptor inválido para QR ARCA.".to_string(),
        )
    })?;
    let cae_num = cae
        .trim()
        .parse::<i64>()
        .map_err(|_| ErrorMostrador::Validacion("CAE devuelto por ARCA inválido.".to_string()))?;
    generar_url_qr_arca(&DatosQrArca {
        ver: 1,
        fecha: fecha_iso.to_string(),
        cuit: cuit_num,
        pto_vta: it.punto_venta,
        tipo_cmp: it.tipo_comprobante,
        nro_cmp,
        importe_centavos: total_centavos,
        moneda: "PES".to_string(),
        ctz: 1,
        tipo_doc_rec: it.doc_tipo,
        nro_doc_rec,
        tipo_cod_aut: "E".to_string(),
        cod_aut: cae_num,
    })
}

/// Persiste la reserva del número de comprobante e incrementa `intentos` antes de enviar
/// `FECAESolicitar`, acotada al dueño actual del lease (`proceso_id` y `estado = 'en_proceso'`).
pub(crate) fn reservar_numero_comprobante_sql(
    conn: &Connection,
    id: i64,
    nro_cmp: i64,
    proceso_id: &str,
) -> Result<(), ErrorMostrador> {
    let actualizadas = conn.execute(
        "UPDATE cola_arca
         SET numero_comprobante = ?1,
             intentos = intentos + 1,
             actualizado_en = ?2
         WHERE id = ?3 AND proceso_id = ?4 AND estado = 'en_proceso'",
        params![nro_cmp, ahora_utc_rfc3339(), id, proceso_id],
    )?;
    if actualizadas != 1 {
        return Err(ErrorMostrador::Conflicto(
            "Se perdió el lease de procesamiento del comprobante ARCA antes de reservar el número."
                .to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn ejecutar_item_wsfe_http<F>(
    transporte: &dyn TransporteHttp,
    url_wsfe: &str,
    ta: &wsaa::TicketAccesoWsaa,
    cuit_digitos: &str,
    prep: &ItemWsfePreparado,
    mut guardar_reserva: F,
) -> Result<ResultadoItemWsfe, ErrorMostrador>
where
    F: FnMut(i64, i64) -> Result<(), ErrorMostrador>,
{
    let it = &prep.item;
    if prep.total_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede emitir un comprobante fiscal ARCA por $0,00 o un importe negativo."
                .to_string(),
        ));
    }
    let hoy = hoy_ar_naive();
    let fecha_ymd = hoy.format("%Y%m%d").to_string();
    let fecha_iso = hoy.format("%Y-%m-%d").to_string();

    // BED-005 / N-P0-04: siempre que exista número reservado previo (incluso con intentos = 0
    // tras un timeout o cierre abrupto), consultar FECompConsultar antes de pedir un número nuevo.
    if let Some(nro_prev) = it.numero_comprobante {
        let soap_cons = construir_soap_fe_comp_consultar(
            &ta.token,
            &ta.sign,
            cuit_digitos,
            it.punto_venta,
            it.tipo_comprobante,
            nro_prev,
        );
        let resp_cons = transporte.post_soap(
            url_wsfe,
            "http://ar.gov.afip.dif.FEV1/FECompConsultar",
            &soap_cons,
        )?;
        match interpretar_respuesta_fe_comp_consultar(resp_cons.status, &resp_cons.cuerpo) {
            ResultadoConsultaArca::Aprobado {
                cae: cae_ok,
                cae_vto: cae_vto_ok,
                cbte_fch,
            } => {
                let fecha_qr = cbte_fch.as_deref().unwrap_or(&fecha_iso);
                let qr_url = construir_qr_emitido(
                    cuit_digitos,
                    it,
                    nro_prev,
                    prep.total_centavos,
                    &cae_ok,
                    fecha_qr,
                )?;
                return Ok(ResultadoItemWsfe::Emitido {
                    nro_cmp: nro_prev,
                    cae: cae_ok,
                    cae_vto: cae_vto_ok,
                    qr_url,
                    obs_json: "[]".to_string(),
                });
            }
            ResultadoConsultaArca::NoExiste => {}
            ResultadoConsultaArca::Error { mensaje } => {
                return Err(ErrorMostrador::Io(mensaje));
            }
        }
    }

    // 1. Consultar último comprobante autorizado
    let soap_ult = construir_soap_ultimo_autorizado(
        &ta.token,
        &ta.sign,
        cuit_digitos,
        it.punto_venta,
        it.tipo_comprobante,
    );
    let resp_ult = transporte.post_soap(
        url_wsfe,
        "http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado",
        &soap_ult,
    )?;
    if resp_ult.status >= 400 {
        let mensaje = match extraer_primer_tag(&resp_ult.cuerpo, "faultstring") {
            Some(f) => format!(
                "FECompUltimoAutorizado devolvió HTTP {} (SOAP Fault): {f}",
                resp_ult.status
            ),
            None => format!("FECompUltimoAutorizado devolvió HTTP {}.", resp_ult.status),
        };
        return Ok(ResultadoItemWsfe::ErrorUltimoAut { mensaje });
    }
    let ultimo_nro = match parsear_ultimo_autorizado(&resp_ult.cuerpo) {
        Ok(n) => n,
        Err(err) => {
            return Ok(ResultadoItemWsfe::ErrorUltimoAut {
                mensaje: err.to_string(),
            });
        }
    };
    let nro_cmp = ultimo_nro + 1;
    // Persistir reserva ANTES de enviar FECAESolicitar para garantizar idempotencia ante timeout.
    guardar_reserva(it.id, nro_cmp)?;

    // 2. Enviar FECAESolicitar con CondicionIVAReceptorId (RG 5616), AlicIva y CbtesAsoc
    let soap_cae = construir_soap_fecae(&SolicitudFecae {
        token: &ta.token,
        sign: &ta.sign,
        cuit_emisor_digitos: cuit_digitos,
        punto_venta: it.punto_venta,
        tipo_comprobante: it.tipo_comprobante,
        numero_comprobante: nro_cmp,
        fecha_yyyymmdd: &fecha_ymd,
        doc_tipo: it.doc_tipo,
        doc_nro: &it.doc_nro,
        condicion_iva_receptor_id: it.condicion_iva_receptor_id,
        total_centavos: prep.total_centavos,
        iva_centavos: prep.iva_centavos,
        alicuotas_iva: prep.alicuotas.clone(),
        cbtes_asoc: prep.cbtes_asoc.clone(),
    });
    let resp_cae = transporte.post_soap(
        url_wsfe,
        "http://ar.gov.afip.dif.FEV1/FECAESolicitar",
        &soap_cae,
    )?;
    if resp_cae.status >= 400 {
        let mensaje = match extraer_primer_tag(&resp_cae.cuerpo, "faultstring") {
            Some(f) => format!(
                "FECAESolicitar devolvió HTTP {} (SOAP Fault): {f}",
                resp_cae.status
            ),
            None => format!("FECAESolicitar devolvió HTTP {}.", resp_cae.status),
        };
        return Err(ErrorMostrador::Io(mensaje));
    }
    let parsed = parsear_respuesta_fecae(&resp_cae.cuerpo)?;
    let obs_json = serde_json::to_string(&parsed.observaciones)?;

    if parsed.resultado == "A" && !parsed.cae.trim().is_empty() {
        let qr_url = construir_qr_emitido(
            cuit_digitos,
            it,
            nro_cmp,
            prep.total_centavos,
            parsed.cae.trim(),
            &fecha_iso,
        )?;
        Ok(ResultadoItemWsfe::Emitido {
            nro_cmp,
            cae: parsed.cae.trim().to_string(),
            cae_vto: parsed.cae_vto,
            qr_url,
            obs_json,
        })
    } else {
        let mut motivos = parsed.errores;
        motivos.extend(parsed.observaciones);
        let mensaje = if motivos.is_empty() {
            "ARCA rechazó el comprobante sin detallar código de error.".to_string()
        } else {
            motivos.join(" | ")
        };
        Ok(ResultadoItemWsfe::Rechazado { mensaje, obs_json })
    }
}

pub(crate) fn persistir_resultado_item_wsfe(
    conn: &Connection,
    id: i64,
    intentos_prev: i64,
    ya_incremento_intento: bool,
    proceso_id: &str,
    res: ResultadoItemWsfe,
) -> Result<bool, ErrorMostrador> {
    match res {
        ResultadoItemWsfe::Emitido {
            nro_cmp,
            cae,
            cae_vto,
            qr_url,
            obs_json,
        } => {
            let nuevos_intentos = intentos_prev + 1;
            let n = if ya_incremento_intento {
                conn.execute(
                    "UPDATE cola_arca
                     SET estado = 'emitido', numero_comprobante = ?1, cae = ?2, cae_vencimiento = ?3,
                         qr_payload = ?4, error_ultimo = '', intentos = MAX(intentos, ?5),
                         proximo_reintento_en = NULL, observaciones_json = ?6,
                         proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?7
                     WHERE id = ?8 AND proceso_id = ?9 AND estado = 'en_proceso'",
                    params![
                        nro_cmp,
                        cae,
                        cae_vto,
                        qr_url,
                        nuevos_intentos,
                        obs_json,
                        ahora_utc_rfc3339(),
                        id,
                        proceso_id
                    ],
                )?
            } else {
                conn.execute(
                    "UPDATE cola_arca
                     SET estado = 'emitido', numero_comprobante = ?1, cae = ?2, cae_vencimiento = ?3,
                         qr_payload = ?4, error_ultimo = '', intentos = ?5,
                         proximo_reintento_en = NULL, observaciones_json = ?6,
                         proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?7
                     WHERE id = ?8 AND proceso_id = ?9 AND estado = 'en_proceso'",
                    params![
                        nro_cmp,
                        cae,
                        cae_vto,
                        qr_url,
                        nuevos_intentos,
                        obs_json,
                        ahora_utc_rfc3339(),
                        id,
                        proceso_id
                    ],
                )?
            };
            let ok_emitido = n > 0;
            if ok_emitido {
                // Si la venta fue anulada mientras el comprobante estaba 'en_proceso', programar su NC ahora.
                let venta_anulada_id: Option<i64> = conn
                    .query_row(
                        "SELECT c.venta_id FROM cola_arca c
                         JOIN ventas v ON v.id = c.venta_id
                         WHERE c.id = ?1 AND c.devolucion_id IS NULL AND v.anulada = 1",
                        [id],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(vid) = venta_anulada_id {
                    cancelar_o_nc_venta_anulada(conn, vid)?;
                }
            }
            Ok(ok_emitido)
        }
        ResultadoItemWsfe::Rechazado { mensaje, obs_json } => {
            let venta_anulada: bool = conn.query_row(
                "SELECT EXISTS(
                         SELECT 1 FROM cola_arca c
                         JOIN ventas v ON v.id = c.venta_id
                         WHERE c.id = ?1 AND c.devolucion_id IS NULL AND v.anulada = 1
                     )",
                [id],
                |r| r.get::<_, i64>(0),
            )? != 0;
            if venta_anulada {
                conn.execute(
                    "UPDATE cola_arca
                     SET estado = 'anulado', error_ultimo = ?1, observaciones_json = ?2,
                         proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?3
                     WHERE id = ?4 AND proceso_id = ?5 AND estado = 'en_proceso'",
                    params![
                        format!("Venta anulada y comprobante rechazado por ARCA: {mensaje}"),
                        obs_json,
                        ahora_utc_rfc3339(),
                        id,
                        proceso_id
                    ],
                )?;
            } else {
                registrar_error_con_backoff(
                    conn,
                    id,
                    intentos_prev,
                    &mensaje,
                    &obs_json,
                    proceso_id,
                )?;
            }
            Ok(false)
        }
        ResultadoItemWsfe::ErrorUltimoAut { mensaje } => {
            registrar_error_con_backoff(conn, id, intentos_prev, &mensaje, "[]", proceso_id)?;
            Ok(false)
        }
    }
}

fn necesita_cache_condiciones_iva(conn: &Connection) -> bool {
    let actual: String = conn
        .query_row(
            "SELECT condicion_iva_cache_json FROM arca_config WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    actual.trim().len() <= 4
}

fn consultar_cache_condiciones_iva_http(
    transporte: &dyn TransporteHttp,
    url_wsfe: &str,
    ta: &wsaa::TicketAccesoWsaa,
    cuit_digitos: &str,
) -> Option<String> {
    let soap = construir_soap_condiciones_iva_receptor(&ta.token, &ta.sign, cuit_digitos, None);
    let resp = transporte
        .post_soap(
            url_wsfe,
            "http://ar.gov.afip.dif.FEV1/FEParamGetCondicionIvaReceptor",
            &soap,
        )
        .ok()?;
    let lista = parsear_condiciones_iva_receptor(&resp.cuerpo);
    if lista.is_empty() {
        return None;
    }
    serde_json::to_string(&lista).ok()
}

fn guardar_cache_condiciones_iva(conn: &Connection, json: &str) {
    if let Err(err) = conn.execute(
        "UPDATE arca_config SET condicion_iva_cache_json = ?1 WHERE id = 1",
        [json],
    ) {
        eprintln!("No se pudo guardar cache CondicionIvaReceptor: {err}");
    }
}

/// Recupera leases vencidos al iniciar un ciclo de procesamiento de `cola_arca` (P0-D).
pub(crate) fn recuperar_leases_vencidos_cola_arca(
    conn: &Connection,
) -> Result<usize, ErrorMostrador> {
    let ahora = ahora_utc_rfc3339();
    let n = conn.execute(
        "UPDATE cola_arca
         SET estado = CASE WHEN intentos > 0 THEN 'error' ELSE 'pendiente' END,
             proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?1
         WHERE estado = 'en_proceso'
           AND lease_expira_en IS NOT NULL AND lease_expira_en <= ?1",
        [ahora],
    )?;
    Ok(n)
}

/// Lista los IDs candidatos del ciclo; filtra `proximo_reintento_en <= ahora` antes de `LIMIT 100`
/// para evitar *head-of-line starvation* cuando hay muchos ítems en backoff futuro.
fn listar_ids_candidatos_cola_arca(
    conn: &Connection,
    forzar_reintento_id: Option<i64>,
) -> Result<Vec<i64>, ErrorMostrador> {
    if let Some(target_id) = forzar_reintento_id {
        let item = obtener_item_cola_arca(conn, target_id)?;
        if item.estado == "emitido" || item.estado == "anulado" {
            return Err(ErrorMostrador::Validacion(
                "Solo se pueden reintentar comprobantes pendientes o con error.".to_string(),
            ));
        }
        return Ok(vec![item.id]);
    }
    let ahora = ahora_utc_rfc3339();
    let mut stmt = conn.prepare(
        "SELECT id FROM cola_arca
         WHERE estado = 'pendiente'
            OR (estado = 'error'
                AND (proximo_reintento_en IS NULL
                     OR datetime(proximo_reintento_en) IS NULL
                     OR datetime(proximo_reintento_en) <= datetime(?1)))
         ORDER BY id ASC LIMIT 100",
    )?;
    let filas = stmt.query_map([&ahora], |r| r.get::<_, i64>(0))?;
    let mut ids = Vec::new();
    for f in filas {
        ids.push(f?);
    }
    Ok(ids)
}

/// Reclama un ítem en una única transacción `UPDATE ... RETURNING` y lo prepara para WSFE.
/// Devuelve `None` si otro proceso ya tomó el lease o el ítem no está disponible (P0-D).
pub(crate) fn reclamar_y_preparar_item_cola_arca(
    conn: &mut Connection,
    id: i64,
    forzar: bool,
    proceso_id: &str,
) -> Result<Option<ItemWsfePreparado>, ErrorMostrador> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let ahora = ahora_utc_rfc3339();
    let expira = (Utc::now() + Duration::minutes(LEASE_ARCA_MINUTOS)).to_rfc3339();
    let sql = format!(
        "UPDATE cola_arca
         SET estado = 'en_proceso', proceso_id = ?2, lease_expira_en = ?3, actualizado_en = ?4
         WHERE id = ?1
           AND estado IN ('pendiente', 'error')
           AND (?5 = 1
                OR proximo_reintento_en IS NULL
                OR datetime(proximo_reintento_en) IS NULL
                OR datetime(proximo_reintento_en) <= datetime(?4))
         RETURNING {COLUMNAS_COLA_ARCA}"
    );
    let reclamado: Option<FilaItemCola> = tx
        .query_row(
            &sql,
            params![id, proceso_id, expira, ahora, i64::from(forzar)],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                    r.get(19)?,
                    r.get(20)?,
                ))
            },
        )
        .optional()?;
    let Some(fila) = reclamado else {
        return Ok(None);
    };
    let prep = preparar_item_wsfe(&tx, mapear_item_cola(fila))?;
    tx.commit()?;
    Ok(Some(prep))
}

/// Libera el lease de un ítem devolviéndolo a `'pendiente'` o `'error'` si el dueño sigue siéndolo.
#[cfg(test)]
pub(crate) fn liberar_lease_cola_arca(
    conn: &Connection,
    id: i64,
    proceso_id: &str,
    estado_final: &str,
) -> Result<(), ErrorMostrador> {
    conn.execute(
        "UPDATE cola_arca
         SET estado = ?3, proceso_id = NULL, lease_expira_en = NULL, actualizado_en = ?4
         WHERE id = ?1 AND proceso_id = ?2 AND estado = 'en_proceso'",
        params![id, proceso_id, estado_final, ahora_utc_rfc3339()],
    )?;
    Ok(())
}

fn validar_cuit_config(cfg: &ConfigArca) -> Result<String, ErrorMostrador> {
    let cuit_norm = validar_cuit_argentino(&cfg.cuit_emisor).map_err(|_| {
        ErrorMostrador::Validacion(
            "Configurá un CUIT emisor válido (Módulo 11) en Facturación antes de emitir comprobantes ARCA.".to_string(),
        )
    })?;
    Ok(cuit_norm.chars().filter(char::is_ascii_digit).collect())
}

/// Ejecuta el flujo **real** WSAA + WSFEv1 liberando el `Mutex<Connection>` de SQLite
/// antes de cada operación DPAPI o HTTPS bloqueante (`BED-004`).
pub fn procesar_cola_arca_sin_lock(
    bd: &crate::db::BaseDatos,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    forzar_reintento_id: Option<i64>,
) -> Result<usize, ErrorMostrador> {
    // Fase 1 (lock breve): leer configuración y metadata del TA en caché.
    let (cfg, ta_meta) = bd.con_conexion(|conn| {
        let cfg = obtener_config_arca(conn)?;
        let ta_meta = wsaa::leer_ta_metadata_vigente(conn, &cfg.ambiente)?;
        Ok((cfg, ta_meta))
    })?;
    let cuit_digitos = validar_cuit_config(&cfg)?;

    // Fuera del lock: leer credenciales DPAPI/PEM y resolver o renovar TA vía WSAA HTTPS.
    let (cert_pem, key_pem) = certificados::cargar_credenciales_arca(dir_datos)?;
    let ta = match ta_meta {
        Some((gen, exp)) => wsaa::leer_ta_secretos(dir_datos, &cfg.ambiente, gen, exp)?,
        None => None,
    };
    let ta = match ta {
        Some(vigente) => vigente,
        None => {
            let (url_wsaa, soap_wsaa) =
                wsaa::preparar_solicitud_ta(&cfg.ambiente, &cert_pem, &key_pem)?;
            match wsaa::ejecutar_solicitud_ta(transporte, &url_wsaa, &soap_wsaa, &cfg.ambiente)? {
                wsaa::ResultadoWsaaHttp::YaAutenticado => {
                    let meta_recheck = bd
                        .con_conexion(|conn| wsaa::leer_ta_metadata_vigente(conn, &cfg.ambiente))?;
                    let ta_recheck = match meta_recheck {
                        Some((gen, exp)) => {
                            wsaa::leer_ta_secretos(dir_datos, &cfg.ambiente, gen, exp)?
                        }
                        None => None,
                    };
                    ta_recheck.ok_or_else(|| {
                        ErrorMostrador::Validacion(
                            "ARCA indicó que ya existe un Ticket de Acceso vigente (alreadyAuthenticated). Esperá unos minutos e intentá nuevamente.".to_string(),
                        )
                    })?
                }
                wsaa::ResultadoWsaaHttp::Obtenido(nuevo) => {
                    wsaa::guardar_ta_secretos(dir_datos, &nuevo)?;
                    bd.con_conexion(|conn| wsaa::guardar_ta_metadata(conn, &nuevo))?;
                    nuevo
                }
            }
        }
    };

    let url_wsfe = if cfg.ambiente == "produccion" {
        URL_WSFE_PRODUCCION
    } else {
        URL_WSFE_HOMOLOGACION
    };

    // Fase 2 (lock breve): chequear caché IVA, recuperar leases vencidos y listar candidatos.
    let (falta_cache_iva, candidatos) = bd.con_conexion(|conn| {
        recuperar_leases_vencidos_cola_arca(conn)?;
        Ok((
            necesita_cache_condiciones_iva(conn),
            listar_ids_candidatos_cola_arca(conn, forzar_reintento_id)?,
        ))
    })?;

    // Fuera del lock: refrescar caché de condiciones IVA si estaba vacío.
    if falta_cache_iva {
        if let Some(json) =
            consultar_cache_condiciones_iva_http(transporte, url_wsfe, &ta, &cuit_digitos)
        {
            if let Err(err) = bd.con_conexion(|conn| {
                guardar_cache_condiciones_iva(conn, &json);
                Ok(())
            }) {
                eprintln!("No se pudo persistir cache CondicionIvaReceptor: {err}");
            }
        }
    }

    // Fase 3: reclamar cada ítem con lease atómico, ejecutar HTTPS sin lock y liberar al terminar.
    let mut emitidos = 0_usize;
    for id_candidato in candidatos {
        let proceso_id = nuevo_proceso_id();
        let Some(prep) = bd.con_conexion(|conn| {
            reclamar_y_preparar_item_cola_arca(
                conn,
                id_candidato,
                forzar_reintento_id == Some(id_candidato),
                &proceso_id,
            )
        })?
        else {
            continue;
        };
        let mut ya_incremento_intento = false;
        let res_http = ejecutar_item_wsfe_http(
            transporte,
            url_wsfe,
            &ta,
            &cuit_digitos,
            &prep,
            |id_res, nro_res| {
                bd.con_conexion(|conn| {
                    reservar_numero_comprobante_sql(conn, id_res, nro_res, &proceso_id)
                })?;
                ya_incremento_intento = true;
                Ok(())
            },
        );
        let fue_emitido = match res_http {
            Ok(res) => bd.con_conexion(|conn| {
                persistir_resultado_item_wsfe(
                    conn,
                    prep.item.id,
                    prep.item.intentos,
                    ya_incremento_intento,
                    &proceso_id,
                    res,
                )
            })?,
            Err(err) => {
                let mensaje = err.to_string();
                bd.con_conexion(|conn| {
                    registrar_error_con_backoff(
                        conn,
                        prep.item.id,
                        prep.item.intentos,
                        &mensaje,
                        "[]",
                        &proceso_id,
                    )
                })?;
                if forzar_reintento_id == Some(id_candidato) {
                    return Err(err);
                }
                eprintln!(
                    "Error transitorio en cola ARCA #{}: {mensaje} (se aplicó backoff y continúa el lote)",
                    prep.item.id
                );
                continue;
            }
        };
        if fue_emitido {
            emitidos += 1;
        }
    }
    Ok(emitidos)
}

/// Ejecuta el flujo **real** WSAA + WSFEv1 tanto en `homologacion` como en `produccion`
/// (si faltan certificado, clave cifrada o CUIT válido, falla explícitamente y **nunca** fabrica CAE).
pub fn procesar_cola_arca_con_transporte(
    conn: &mut Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    forzar_reintento_id: Option<i64>,
) -> Result<usize, ErrorMostrador> {
    recuperar_leases_vencidos_cola_arca(conn)?;
    let cfg = obtener_config_arca(conn)?;
    let cuit_digitos = validar_cuit_config(&cfg)?;
    let (cert_pem, key_pem) = certificados::cargar_credenciales_arca(dir_datos)?;

    let ta = wsaa::solicitar_ta_wsaa(
        conn,
        dir_datos,
        transporte,
        &cfg.ambiente,
        &cert_pem,
        &key_pem,
    )?;
    let url_wsfe = if cfg.ambiente == "produccion" {
        URL_WSFE_PRODUCCION
    } else {
        URL_WSFE_HOMOLOGACION
    };

    if necesita_cache_condiciones_iva(conn) {
        if let Some(json) =
            consultar_cache_condiciones_iva_http(transporte, url_wsfe, &ta, &cuit_digitos)
        {
            guardar_cache_condiciones_iva(conn, &json);
        }
    }

    let candidatos = listar_ids_candidatos_cola_arca(conn, forzar_reintento_id)?;
    procesar_lote_wsfe_con_ta(
        conn,
        transporte,
        url_wsfe,
        &ta,
        &cuit_digitos,
        &candidatos,
        forzar_reintento_id,
    )
}

/// Procesa un lote de candidatos `cola_arca` con lease atómico, backoff por ítem y continuación
/// del resto del lote ante errores transitorios (salvo si se forzó un único comprobante).
pub(crate) fn procesar_lote_wsfe_con_ta(
    conn: &mut Connection,
    transporte: &dyn TransporteHttp,
    url_wsfe: &str,
    ta: &wsaa::TicketAccesoWsaa,
    cuit_digitos: &str,
    candidatos: &[i64],
    forzar_reintento_id: Option<i64>,
) -> Result<usize, ErrorMostrador> {
    let mut emitidos = 0_usize;
    for &id_candidato in candidatos {
        let proceso_id = nuevo_proceso_id();
        let Some(prep) = reclamar_y_preparar_item_cola_arca(
            conn,
            id_candidato,
            forzar_reintento_id == Some(id_candidato),
            &proceso_id,
        )?
        else {
            continue;
        };
        let mut ya_incremento_intento = false;
        let res_http = ejecutar_item_wsfe_http(
            transporte,
            url_wsfe,
            ta,
            cuit_digitos,
            &prep,
            |id_res, nro_res| {
                reservar_numero_comprobante_sql(conn, id_res, nro_res, &proceso_id)?;
                ya_incremento_intento = true;
                Ok(())
            },
        );
        let fue_emitido = match res_http {
            Ok(res) => persistir_resultado_item_wsfe(
                conn,
                prep.item.id,
                prep.item.intentos,
                ya_incremento_intento,
                &proceso_id,
                res,
            )?,
            Err(err) => {
                let mensaje = err.to_string();
                registrar_error_con_backoff(
                    conn,
                    prep.item.id,
                    prep.item.intentos,
                    &mensaje,
                    "[]",
                    &proceso_id,
                )?;
                if forzar_reintento_id == Some(id_candidato) {
                    return Err(err);
                }
                eprintln!(
                    "Error transitorio en cola ARCA #{}: {mensaje} (se aplicó backoff y continúa el lote)",
                    prep.item.id
                );
                continue;
            }
        };
        if fue_emitido {
            emitidos += 1;
        }
    }
    Ok(emitidos)
}

/// Calcula cuántos días faltan para el vencimiento del certificado X.509 (`<= 0` = vencido).
#[must_use]
pub fn dias_hasta_vto_certificado(cert_vencimiento: &str) -> Option<i64> {
    let f = NaiveDate::parse_from_str(cert_vencimiento.trim(), "%Y-%m-%d").ok()?;
    Some(f.signed_duration_since(hoy_ar_naive()).num_days())
}

/// Simulación determinista local exclusiva para tests unitarios sin certificados ni red.
#[cfg(test)]
pub fn simular_homologacion_local(conn: &Connection) -> Result<usize, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    if cfg.ambiente == "produccion" {
        return Err(ErrorMostrador::Validacion(
            "La simulación local está prohibida en producción.".to_string(),
        ));
    }
    let pendientes = listar_cola_arca(conn, 100)?
        .into_iter()
        .filter(|it| it.estado == "pendiente" || it.estado == "error")
        .collect::<Vec<_>>();
    let mut procesados = 0_usize;
    let cuit_num: i64 = cfg
        .cuit_emisor
        .chars()
        .filter(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .unwrap_or(20_000_000_001);
    let hoy = hoy_ar_naive();
    let fecha = hoy.format("%Y-%m-%d").to_string();
    let vto_cae = (hoy + Duration::days(10)).format("%Y-%m-%d").to_string();
    for it in pendientes {
        let payload_str: String = conn.query_row(
            "SELECT payload_json FROM cola_arca WHERE id = ?1",
            [it.id],
            |r| r.get(0),
        )?;
        let val: serde_json::Value = serde_json::from_str(&payload_str)?;
        let total_centavos = val["total_centavos"].as_i64().unwrap_or(0);
        let cae_num = 74_000_000_000_000_i64 + it.id;
        let qr_url = generar_url_qr_arca(&DatosQrArca {
            ver: 1,
            fecha: fecha.clone(),
            cuit: cuit_num,
            pto_vta: it.punto_venta,
            tipo_cmp: it.tipo_comprobante,
            nro_cmp: it.id,
            importe_centavos: total_centavos,
            moneda: "PES".to_string(),
            ctz: 1,
            tipo_doc_rec: it.doc_tipo,
            nro_doc_rec: it.doc_nro.parse().unwrap_or(0),
            tipo_cod_aut: "E".to_string(),
            cod_aut: cae_num,
        })?;
        conn.execute(
            "UPDATE cola_arca
             SET estado = 'emitido', numero_comprobante = ?1, cae = ?2, cae_vencimiento = ?3,
                 qr_payload = ?4, error_ultimo = '', intentos = intentos + 1, actualizado_en = ?5
             WHERE id = ?6",
            params![
                it.id,
                cae_num.to_string(),
                vto_cae,
                qr_url,
                ahora_local_iso(),
                it.id
            ],
        )?;
        procesados += 1;
    }
    Ok(procesados)
}
