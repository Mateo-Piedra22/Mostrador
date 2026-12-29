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
use crate::core::fecha::{ahora_ar_iso8601, ahora_local_iso, hoy_ar_naive};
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

#[path = "wsfe_xml.rs"]
mod wsfe_xml;
pub use wsfe_xml::*;
#[path = "wsfe_envio.rs"]
mod wsfe_envio;
pub(crate) use wsfe_envio::*;
#[path = "wsfe_procesamiento.rs"]
mod wsfe_procesamiento;
pub use wsfe_procesamiento::*;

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
    let ahora = ahora_ar_iso8601();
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
    let ahora = ahora_ar_iso8601();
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
    // BED-006 / M1: calcular AlicIva[] real desde las líneas devueltas con fail-closed
    // si falta la alícuota (cero fallback fijo a 21%).
    let mut stmt_dev = conn.prepare(
        "SELECT vi.alicuota_iva_bps, di.monto_centavos
         FROM devolucion_items di
         LEFT JOIN venta_items vi ON vi.id = di.venta_item_id
         WHERE di.devolucion_id = ?1",
    )?;
    let filas_dev = stmt_dev
        .query_map([devolucion_id], |r| {
            Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut lineas_dev = Vec::with_capacity(filas_dev.len());
    for (bps_opt, monto) in filas_dev {
        let Some(bps) = bps_opt else {
            return Err(ErrorMostrador::Validacion(
                "No se pudo determinar la alícuota de IVA de una línea devuelta para emitir la Nota de Crédito."
                    .to_string(),
            ));
        };
        lineas_dev.push((bps, monto));
    }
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
    let ahora = ahora_ar_iso8601();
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

fn validar_cuit_config(cfg: &ConfigArca) -> Result<String, ErrorMostrador> {
    let cuit_norm = validar_cuit_argentino(&cfg.cuit_emisor).map_err(|_| {
        ErrorMostrador::Validacion(
            "Configurá un CUIT emisor válido (Módulo 11) en Facturación antes de emitir comprobantes ARCA.".to_string(),
        )
    })?;
    Ok(cuit_norm.chars().filter(char::is_ascii_digit).collect())
}
