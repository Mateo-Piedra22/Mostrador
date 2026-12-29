//! Integración real con Mercado Pago Orders (QR dinámico) y Point (`payment-intents`), con token cifrado en DPAPI (`BE-13`).

use std::path::Path;
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::arca::cobros_digitales::{self, ConfigCobroDigital};
use crate::arca::qr_matriz::{self, QrGeometria};
use crate::arca::secretos;
use crate::arca::transporte::{RespuestaHttp, TransporteHttp};
use crate::arca::wsfe::centavos_a_decimal_arca;
use crate::core::fecha::ahora_ar_iso8601;
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;

const API_MP_BASE: &str = "https://api.mercadopago.com";
const SECRETO_MP_TOKEN: &str = "mp_access_token";
const MAX_REINTENTOS_HTTP: usize = 2;
const BACKOFF_REINTENTO_MS: [u64; MAX_REINTENTOS_HTTP] = [200, 1_000];

/// Acceso abstracto a una conexión SQLite: permite operar con `&BaseDatos` (liberando el
/// `Mutex<Connection>` durante DPAPI/red) o con una `&Connection` ya abierta en tests.
pub trait AccesoConexion {
    /// Ejecuta `f` con una conexión SQLite válida.
    fn con_conexion_bd<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&Connection) -> Result<T, ErrorMostrador>;
}

impl AccesoConexion for &BaseDatos {
    fn con_conexion_bd<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&Connection) -> Result<T, ErrorMostrador>,
    {
        (*self).con_conexion(|conn| f(conn))
    }
}

impl AccesoConexion for &Connection {
    fn con_conexion_bd<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&Connection) -> Result<T, ErrorMostrador>,
    {
        f(self)
    }
}

impl AccesoConexion for &mut Connection {
    fn con_conexion_bd<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&Connection) -> Result<T, ErrorMostrador>,
    {
        f(self)
    }
}

/// Registro persistido de un cobro digital (QR Transferencias 3.0, Mercado Pago QR o Point).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CobroDigital {
    /// Identificador único en SQLite.
    pub id: i64,
    /// Proveedor: `"transferencia_3_0"`, `"mercadopago_qr"` o `"mercadopago_point"`.
    pub proveedor: String,
    /// Referencia externa única (`X-Idempotency-Key` / `external_reference`).
    pub external_reference: String,
    /// ID remoto de orden o intención en Mercado Pago.
    pub order_id: Option<String>,
    /// Venta vinculada (si corresponde).
    pub venta_id: Option<i64>,
    /// Monto en centavos enteros.
    pub monto_centavos: i64,
    /// Estado: `"pendiente"`, `"aprobado"`, `"rechazado"`, `"vencido"` o `"cancelado"`.
    pub estado: String,
    /// Payload QR devuelto por el proveedor (si aplica).
    pub qr_payload: String,
    /// Geometría QR local lista para `<CodigoQr />` (si `qr_payload` no está vacío).
    pub qr_geometria: Option<QrGeometria>,
    /// Cantidad de consultas/intentos realizados.
    pub intentos: i64,
    /// Último error legible (vacío si no hubo).
    pub ultimo_error: String,
    /// Fecha/hora ISO de vencimiento (si el proveedor la informa).
    pub expira_en: Option<String>,
    /// Fecha/hora ISO de creación.
    pub creado_en: String,
    /// Fecha/hora ISO de última actualización.
    pub actualizado_en: String,
}

/// Guarda el Access Token de Mercado Pago cifrado con DPAPI (nunca en SQLite en texto plano).
///
/// La operación DPAPI (PowerShell) se ejecuta **fuera** del `Mutex<Connection>` cuando se pasa
/// `&BaseDatos`; el lock solo se toma brevemente para el `UPDATE` de SQLite (`P1-14`).
pub fn guardar_token_mercadopago<A: AccesoConexion>(
    bd: A,
    dir_datos: &Path,
    access_token: &str,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let limpio = access_token.trim();
    if limpio.len() < 12 {
        return Err(ErrorMostrador::Validacion(
            "El token de acceso de Mercado Pago parece inválido o demasiado corto.".to_string(),
        ));
    }
    secretos::guardar_secreto(dir_datos, SECRETO_MP_TOKEN, limpio)?;
    bd.con_conexion_bd(|conn| {
        conn.execute(
            "INSERT OR IGNORE INTO cobro_digital_config (id, actualizado_en) VALUES (1, ?1)",
            [ahora_ar_iso8601()],
        )?;
        conn.execute(
            "UPDATE cobro_digital_config SET mp_token_configurado = 1, actualizado_en = ?1 WHERE id = 1",
            [ahora_ar_iso8601()],
        )?;
        cobros_digitales::obtener_config_cobro_digital(conn)
    })
}

/// Elimina el Access Token cifrado de Mercado Pago y actualiza el indicador público.
///
/// La eliminación del secreto en disco ocurre **fuera** del `Mutex<Connection>` (`P1-14`).
pub fn eliminar_token_mercadopago<A: AccesoConexion>(
    bd: A,
    dir_datos: &Path,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    secretos::eliminar_secreto(dir_datos, SECRETO_MP_TOKEN)?;
    bd.con_conexion_bd(|conn| {
        conn.execute(
            "UPDATE cobro_digital_config SET mp_token_configurado = 0, actualizado_en = ?1 WHERE id = 1",
            [ahora_ar_iso8601()],
        )?;
        cobros_digitales::obtener_config_cobro_digital(conn)
    })
}

fn leer_token_mp(dir_datos: &Path) -> Result<String, ErrorMostrador> {
    secretos::leer_secreto(dir_datos, SECRETO_MP_TOKEN)?.ok_or_else(|| {
        ErrorMostrador::Validacion(
            "Cargá el token de acceso de Mercado Pago en Facturación y Cobros antes de operar."
                .to_string(),
        )
    })
}

fn metodo_reintentable(metodo: &str, idempotency_key: Option<&str>) -> bool {
    matches!(
        metodo.to_ascii_uppercase().as_str(),
        "GET" | "HEAD" | "DELETE"
    ) || idempotency_key.is_some_and(|k| !k.trim().is_empty())
}

/// Envía una solicitud JSON con hasta 2 reintentos (backoff 200 ms / 1 s) solo ante error de
/// conexión/timeout (`ErrorMostrador::Io`), HTTP 429 o 5xx, preservando la clave de idempotencia.
fn request_json_con_reintentos(
    transporte: &dyn TransporteHttp,
    metodo: &str,
    url: &str,
    bearer_token: &str,
    idempotency_key: Option<&str>,
    cuerpo_json: Option<&str>,
) -> Result<RespuestaHttp, ErrorMostrador> {
    let puede_reintentar = metodo_reintentable(metodo, idempotency_key);
    let mut intento = 0_usize;
    loop {
        let resultado =
            transporte.request_json(metodo, url, bearer_token, idempotency_key, cuerpo_json);
        let reintentable = match &resultado {
            Ok(resp) => resp.status == 429 || resp.status >= 500,
            Err(ErrorMostrador::Io(_)) => true,
            Err(_) => false,
        };
        if !reintentable || !puede_reintentar || intento >= MAX_REINTENTOS_HTTP {
            return resultado;
        }
        let espera_ms = BACKOFF_REINTENTO_MS.get(intento).copied().unwrap_or(1_000);
        intento += 1;
        std::thread::sleep(Duration::from_millis(espera_ms));
    }
}

fn validar_mp_sandbox(
    cfg: &ConfigCobroDigital,
    ambiente_produccion: bool,
) -> Result<(), ErrorMostrador> {
    if cfg.mp_sandbox && ambiente_produccion {
        return Err(ErrorMostrador::Validacion(
            "Mercado Pago está en modo sandbox y ARCA está en producción: desactivá 'sandbox' en Facturación y Cobros antes de crear cobros reales.".to_string(),
        ));
    }
    Ok(())
}

fn mapear_estado_pago_mp(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "approved" | "accredited" | "processed" | "paid" => Some("aprobado"),
        "rejected" | "failed" | "error" | "charged_back" => Some("rechazado"),
        "canceled" | "cancelled" | "abandoned" | "refunded" => Some("cancelado"),
        "expired" => Some("vencido"),
        "pending" | "in_process" | "in_mediation" | "authorized" | "action_required" => {
            Some("pendiente")
        }
        _ => None,
    }
}

/// Mapea el estado real de una orden o intención Point de Mercado Pago inspeccionando
/// `payment.status` y `transactions.payments[].status` antes de confiar en `FINISHED`/`closed`.
pub(crate) fn mapear_estado_mp_json(val: &serde_json::Value) -> &'static str {
    let raw_estado = val["status"]
        .as_str()
        .or_else(|| val["state"].as_str())
        .unwrap_or("open")
        .trim()
        .to_ascii_lowercase();

    match raw_estado.as_str() {
        "canceled" | "cancelled" | "abandoned" => return "cancelado",
        "expired" => return "vencido",
        "rejected" | "failed" | "error" => return "rechazado",
        _ => {}
    }

    // 1. Mercado Pago Point: `payment.status` refleja el resultado real del cobro.
    if let Some(pago) = val.get("payment").filter(|v| v.is_object()) {
        if let Some(st) = pago.get("status").and_then(|v| v.as_str()) {
            return mapear_estado_pago_mp(st).unwrap_or("pendiente");
        }
        // Si existe el objeto `payment` sin estado explícito y `state == FINISHED`, no aprobar a ciegas.
        if matches!(raw_estado.as_str(), "finished" | "closed") {
            return "pendiente";
        }
    }

    // 2. Mercado Pago Orders v1: inspeccionar `transactions.payments[].status`.
    if let Some(pagos) = val["transactions"]["payments"].as_array() {
        if !pagos.is_empty() {
            let mut vio_aprobado = false;
            let mut vio_rechazado = false;
            let mut vio_cancelado = false;
            let mut vio_vencido = false;
            let mut vio_pendiente = false;
            for p in pagos {
                let st = p["status"].as_str().unwrap_or("");
                match mapear_estado_pago_mp(st) {
                    Some("aprobado") => vio_aprobado = true,
                    Some("rechazado") => vio_rechazado = true,
                    Some("cancelado") => vio_cancelado = true,
                    Some("vencido") => vio_vencido = true,
                    _ => vio_pendiente = true,
                }
            }
            if vio_pendiente {
                return "pendiente";
            }
            if vio_aprobado {
                // Pagos mixtos (aprobado + rechazado/cancelado/vencido) no se aprueban automáticamente.
                if vio_rechazado || vio_cancelado || vio_vencido {
                    return "pendiente";
                }
                return "aprobado";
            }
            if vio_rechazado {
                return "rechazado";
            }
            if vio_cancelado {
                return "cancelado";
            }
            if vio_vencido {
                return "vencido";
            }
            return "pendiente";
        }
    }

    // 3. Sin detalle de pago anidado: nunca aprobar `FINISHED`/`closed` sin confirmación de pago.
    match raw_estado.as_str() {
        "processed" | "paid" | "approved" => "aprobado",
        _ => "pendiente",
    }
}

fn normalizar_external_ref(ref_raw: &str) -> String {
    let base: String = ref_raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(40)
        .collect();
    if base.is_empty() {
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        format!("MST-{nanos}")
    } else {
        base
    }
}

type FilaCobroDb = (
    i64,
    String,
    String,
    Option<String>,
    Option<i64>,
    i64,
    String,
    String,
    i64,
    String,
    Option<String>,
    String,
    String,
);

fn construir_cobro(fila: FilaCobroDb) -> CobroDigital {
    let (
        id,
        proveedor,
        external_reference,
        order_id,
        venta_id,
        monto_centavos,
        estado,
        qr_payload,
        intentos,
        ultimo_error,
        expira_en,
        creado_en,
        actualizado_en,
    ) = fila;
    let qr_geometria = if qr_payload.trim().is_empty() {
        None
    } else {
        qr_matriz::generar_qr_svg_geometria(&qr_payload).ok()
    };
    CobroDigital {
        id,
        proveedor,
        external_reference,
        order_id,
        venta_id,
        monto_centavos,
        estado,
        qr_payload,
        qr_geometria,
        intentos,
        ultimo_error,
        expira_en,
        creado_en,
        actualizado_en,
    }
}

/// Obtiene un cobro digital por su ID.
pub fn obtener_cobro_digital(conn: &Connection, id: i64) -> Result<CobroDigital, ErrorMostrador> {
    let row: Option<FilaCobroDb> = conn
        .query_row(
            "SELECT id, proveedor, external_reference, order_id, venta_id, monto_centavos,
                    estado, qr_payload, intentos, ultimo_error, expira_en, creado_en, actualizado_en
             FROM cobros_digitales WHERE id = ?1",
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
                ))
            },
        )
        .optional()?;
    row.map(construir_cobro)
        .ok_or_else(|| ErrorMostrador::NoEncontrado(format!("Cobro digital #{id}")))
}

/// Obtiene un cobro digital por su referencia externa única.
fn obtener_cobro_por_referencia(
    conn: &Connection,
    external_reference: &str,
) -> Result<CobroDigital, ErrorMostrador> {
    let row: Option<FilaCobroDb> = conn
        .query_row(
            "SELECT id, proveedor, external_reference, order_id, venta_id, monto_centavos,
                    estado, qr_payload, intentos, ultimo_error, expira_en, creado_en, actualizado_en
             FROM cobros_digitales WHERE external_reference = ?1",
            [external_reference],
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
    row.map(construir_cobro).ok_or_else(|| {
        ErrorMostrador::NoEncontrado(format!(
            "Cobro digital con referencia '{external_reference}'"
        ))
    })
}

/// Lista los últimos cobros digitales registrados.
pub fn listar_cobros_digitales(
    conn: &Connection,
    limite: i64,
) -> Result<Vec<CobroDigital>, ErrorMostrador> {
    let lim = limite.clamp(1, 200);
    let mut stmt = conn.prepare(
        "SELECT id, proveedor, external_reference, order_id, venta_id, monto_centavos,
                estado, qr_payload, intentos, ultimo_error, expira_en, creado_en, actualizado_en
         FROM cobros_digitales ORDER BY id DESC LIMIT ?1",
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
        ))
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(construir_cobro(r?));
    }
    Ok(out)
}

struct OrdenQrPersistir {
    ext_ref: String,
    order_id: Option<String>,
    qr_payload: String,
    estado: &'static str,
    raw_json: String,
    expira_en: Option<String>,
}

pub(crate) fn validar_token_ambiente_mp(
    token: &str,
    ambiente_produccion: bool,
    mp_sandbox: bool,
) -> Result<(), ErrorMostrador> {
    let limpio = token.trim();
    if ambiente_produccion && limpio.starts_with("TEST-") {
        return Err(ErrorMostrador::Validacion(
            "El Access Token de Mercado Pago es de prueba (TEST-) y ARCA está configurado en producción. Cargá un token productivo antes de cobrar."
                .to_string(),
        ));
    }
    if mp_sandbox && limpio.starts_with("APP_USR-") {
        return Err(ErrorMostrador::Validacion(
            "Mercado Pago está en modo sandbox pero el token cargado es productivo (APP_USR-). Cargá un token de prueba (TEST-) o desactivá sandbox antes de cobrar."
                .to_string(),
        ));
    }
    Ok(())
}

#[path = "mercadopago_cobros.rs"]
mod mercadopago_cobros;
pub use mercadopago_cobros::*;
