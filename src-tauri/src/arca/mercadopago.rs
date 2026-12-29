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
            let mut vio_rechazado = false;
            let mut vio_cancelado = false;
            let mut vio_vencido = false;
            let mut vio_pendiente = false;
            for p in pagos {
                let st = p["status"].as_str().unwrap_or("");
                match mapear_estado_pago_mp(st) {
                    Some("aprobado") => return "aprobado",
                    Some("rechazado") => vio_rechazado = true,
                    Some("cancelado") => vio_cancelado = true,
                    Some("vencido") => vio_vencido = true,
                    _ => vio_pendiente = true,
                }
            }
            if vio_pendiente {
                return "pendiente";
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

fn validar_token_ambiente_mp(token: &str, ambiente_produccion: bool) -> Result<(), ErrorMostrador> {
    if ambiente_produccion && token.trim().starts_with("TEST-") {
        return Err(ErrorMostrador::Validacion(
            "El Access Token de Mercado Pago es de prueba (TEST-) y ARCA está configurado en producción. Cargá un token productivo antes de cobrar."
                .to_string(),
        ));
    }
    Ok(())
}

fn buscar_cobro_existente_con_monto(
    conn: &Connection,
    ext_ref: &str,
    monto_centavos: i64,
) -> Result<Option<CobroDigital>, ErrorMostrador> {
    match obtener_cobro_por_referencia(conn, ext_ref) {
        Ok(existente) => {
            if existente.monto_centavos != monto_centavos {
                return Err(ErrorMostrador::Conflicto(format!(
                    "Ya existe un cobro digital con la referencia '{ext_ref}' por un monto distinto ({} cent. vs {} cent.).",
                    existente.monto_centavos, monto_centavos
                )));
            }
            Ok(Some(existente))
        }
        Err(ErrorMostrador::NoEncontrado(_)) => Ok(None),
        Err(err) => Err(err),
    }
}

fn validar_monto_cobro_existente(
    conn: &Connection,
    ext_ref: &str,
    monto_centavos: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    let existente = obtener_cobro_por_referencia(conn, ext_ref)?;
    if existente.monto_centavos != monto_centavos {
        return Err(ErrorMostrador::Conflicto(format!(
            "Ya existe un cobro digital con la referencia '{ext_ref}' por un monto distinto ({} cent. vs {} cent.).",
            existente.monto_centavos, monto_centavos
        )));
    }
    Ok(existente)
}

fn ejecutar_orden_qr_http(
    cfg: &ConfigCobroDigital,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    ambiente_produccion: bool,
) -> Result<OrdenQrPersistir, ErrorMostrador> {
    if cfg.mp_pos_external_id.trim().is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Configurá el ID externo de caja (POS) de Mercado Pago antes de generar un QR."
                .to_string(),
        ));
    }
    let token = leer_token_mp(dir_datos)?;
    validar_token_ambiente_mp(&token, ambiente_produccion)?;
    let ext_ref = normalizar_external_ref(referencia);
    let monto_dec = centavos_a_decimal_arca(monto_centavos);
    let desc = if descripcion.trim().is_empty() {
        "Compra en mostrador"
    } else {
        descripcion.trim()
    };

    let body = serde_json::json!({
        "type": "qr",
        "total_amount": monto_dec,
        "description": desc,
        "external_reference": ext_ref,
        "config": {
            "qr": {
                "external_pos_id": cfg.mp_pos_external_id.trim(),
                "mode": "dynamic"
            }
        },
        "transactions": {
            "payments": [
                { "amount": monto_dec }
            ]
        }
    })
    .to_string();

    let url = format!("{API_MP_BASE}/v1/orders");
    let resp = request_json_con_reintentos(
        transporte,
        "POST",
        &url,
        &token,
        Some(&ext_ref),
        Some(&body),
    )?;
    if resp.status >= 400 {
        return Err(ErrorMostrador::Validacion(format!(
            "Mercado Pago rechazó la orden QR (HTTP {}): {}",
            resp.status,
            resp.cuerpo.chars().take(240).collect::<String>()
        )));
    }

    let val: serde_json::Value = serde_json::from_str(&resp.cuerpo).map_err(|e| {
        ErrorMostrador::Validacion(format!("Respuesta JSON inválida de Mercado Pago: {e}"))
    })?;
    let order_id = val["id"].as_str().map(str::to_string);
    let qr_payload = val["type_response"]["qr_data"]
        .as_str()
        .or_else(|| val["qr_data"].as_str())
        .unwrap_or("")
        .to_string();
    let estado = mapear_estado_mp_json(&val);
    let expira_en = val["expiration_time"].as_str().map(str::to_string);

    Ok(OrdenQrPersistir {
        ext_ref,
        order_id,
        qr_payload,
        estado,
        raw_json: resp.cuerpo,
        expira_en,
    })
}

fn persistir_orden_qr(
    conn: &Connection,
    monto_centavos: i64,
    venta_id: Option<i64>,
    datos: OrdenQrPersistir,
) -> Result<CobroDigital, ErrorMostrador> {
    let ahora = ahora_ar_iso8601();
    let filas = conn.execute(
        "INSERT INTO cobros_digitales
            (proveedor, external_reference, order_id, venta_id, monto_centavos, estado,
             qr_payload, raw_estado_json, intentos, ultimo_error, expira_en, creado_en, actualizado_en)
         VALUES ('mercadopago_qr', ?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, '', ?8, ?9, ?9)
         ON CONFLICT(external_reference) DO NOTHING",
        params![
            &datos.ext_ref,
            datos.order_id,
            venta_id,
            monto_centavos,
            datos.estado,
            datos.qr_payload,
            datos.raw_json,
            datos.expira_en,
            ahora
        ],
    )?;
    if filas == 0 {
        return validar_monto_cobro_existente(conn, &datos.ext_ref, monto_centavos);
    }
    obtener_cobro_digital(conn, conn.last_insert_rowid())
}

/// Crea una orden QR dinámica real en Mercado Pago Orders liberando el `Mutex<Connection>` durante HTTPS (`BED-004`).
pub fn crear_orden_mercadopago_qr_sin_lock(
    bd: &BaseDatos,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto del cobro debe ser mayor a cero.".to_string(),
        ));
    }
    let ext_ref = normalizar_external_ref(referencia);
    let (cfg, ambiente_produccion, existente) = bd.con_conexion(|conn| {
        if let Some(prev) = buscar_cobro_existente_con_monto(conn, &ext_ref, monto_centavos)? {
            let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
            return Ok((cfg, false, Some(prev)));
        }
        let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
        let arca = crate::arca::wsfe::obtener_config_arca(conn)?;
        Ok((cfg, arca.ambiente.eq_ignore_ascii_case("produccion"), None))
    })?;
    if let Some(cobro) = existente {
        return Ok(cobro);
    }
    validar_mp_sandbox(&cfg, ambiente_produccion)?;
    let datos = ejecutar_orden_qr_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        &ext_ref,
        descripcion,
        ambiente_produccion,
    )?;
    bd.con_conexion(|conn| persistir_orden_qr(conn, monto_centavos, venta_id, datos))
}

/// Crea una orden QR dinámica real en Mercado Pago Orders (`POST /v1/orders`) sin floats.
pub fn crear_orden_mercadopago_qr(
    conn: &Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto del cobro debe ser mayor a cero.".to_string(),
        ));
    }
    let ext_ref = normalizar_external_ref(referencia);
    if let Some(prev) = buscar_cobro_existente_con_monto(conn, &ext_ref, monto_centavos)? {
        return Ok(prev);
    }
    let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
    let arca = crate::arca::wsfe::obtener_config_arca(conn)?;
    let ambiente_produccion = arca.ambiente.eq_ignore_ascii_case("produccion");
    validar_mp_sandbox(&cfg, ambiente_produccion)?;
    let datos = ejecutar_orden_qr_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        &ext_ref,
        descripcion,
        ambiente_produccion,
    )?;
    persistir_orden_qr(conn, monto_centavos, venta_id, datos)
}

/// Valida un segmento de ruta para URLs de Mercado Pago (`[A-Za-z0-9_-]{1,80}`, `BED-007`).
pub fn validar_segmento_url_mp(valor: &str, etiqueta: &str) -> Result<String, ErrorMostrador> {
    let limpio = valor.trim();
    if limpio.is_empty()
        || limpio.len() > 80
        || !limpio
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Err(ErrorMostrador::Validacion(format!(
            "{etiqueta} contiene caracteres no permitidos (solo letras, números, '-' y '_')."
        )));
    }
    Ok(limpio.to_string())
}

fn ejecutar_point_http(
    cfg: &ConfigCobroDigital,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    ambiente_produccion: bool,
) -> Result<(String, Option<String>, String), ErrorMostrador> {
    let device_id = validar_segmento_url_mp(&cfg.mp_point_device_id, "El ID de terminal Point")?;
    let token = leer_token_mp(dir_datos)?;
    validar_token_ambiente_mp(&token, ambiente_produccion)?;
    let ext_ref = normalizar_external_ref(referencia);
    let desc = if descripcion.trim().is_empty() {
        "Venta en terminal Point"
    } else {
        descripcion.trim()
    };

    // La API Point de Mercado Pago recibe `amount` en centavos enteros.
    let body = serde_json::json!({
        "amount": monto_centavos,
        "description": desc,
        "additional_info": {
            "external_reference": ext_ref,
            "print_on_terminal": true
        }
    })
    .to_string();

    let url = format!("{API_MP_BASE}/point/integration-api/devices/{device_id}/payment-intents");
    let resp = request_json_con_reintentos(
        transporte,
        "POST",
        &url,
        &token,
        Some(&ext_ref),
        Some(&body),
    )?;
    if resp.status >= 400 {
        return Err(ErrorMostrador::Validacion(format!(
            "Mercado Pago Point rechazó la intención (HTTP {}): {}",
            resp.status,
            resp.cuerpo.chars().take(240).collect::<String>()
        )));
    }

    let val: serde_json::Value = serde_json::from_str(&resp.cuerpo).map_err(|e| {
        ErrorMostrador::Validacion(format!(
            "Respuesta JSON inválida de Mercado Pago Point: {e}"
        ))
    })?;
    let order_id = val["id"].as_str().map(str::to_string);
    Ok((ext_ref, order_id, resp.cuerpo))
}

fn persistir_point(
    conn: &Connection,
    monto_centavos: i64,
    venta_id: Option<i64>,
    ext_ref: String,
    order_id: Option<String>,
    raw_json: String,
) -> Result<CobroDigital, ErrorMostrador> {
    let ahora = ahora_ar_iso8601();
    let filas = conn.execute(
        "INSERT INTO cobros_digitales
            (proveedor, external_reference, order_id, venta_id, monto_centavos, estado,
             qr_payload, raw_estado_json, intentos, ultimo_error, expira_en, creado_en, actualizado_en)
         VALUES ('mercadopago_point', ?1, ?2, ?3, ?4, 'pendiente', '', ?5, 1, '', NULL, ?6, ?6)
         ON CONFLICT(external_reference) DO NOTHING",
        params![&ext_ref, order_id, venta_id, monto_centavos, raw_json, ahora],
    )?;
    if filas == 0 {
        return validar_monto_cobro_existente(conn, &ext_ref, monto_centavos);
    }
    obtener_cobro_digital(conn, conn.last_insert_rowid())
}

/// Crea una intención de cobro Point liberando el `Mutex<Connection>` durante HTTPS (`BED-004`).
pub fn crear_intencion_mercadopago_point_sin_lock(
    bd: &BaseDatos,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto del cobro debe ser mayor a cero.".to_string(),
        ));
    }
    let ext_ref = normalizar_external_ref(referencia);
    let (cfg, ambiente_produccion, existente) = bd.con_conexion(|conn| {
        if obtener_cobro_por_referencia(conn, &ext_ref).is_ok() {
            let validado = validar_monto_cobro_existente(conn, &ext_ref, monto_centavos)?;
            let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
            return Ok((cfg, false, Some(validado)));
        }
        let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
        let arca = crate::arca::wsfe::obtener_config_arca(conn)?;
        Ok((cfg, arca.ambiente.eq_ignore_ascii_case("produccion"), None))
    })?;
    if let Some(cobro) = existente {
        return Ok(cobro);
    }
    validar_mp_sandbox(&cfg, ambiente_produccion)?;
    let (ext_ref, order_id, raw_json) = ejecutar_point_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        &ext_ref,
        descripcion,
        ambiente_produccion,
    )?;
    bd.con_conexion(|conn| {
        persistir_point(conn, monto_centavos, venta_id, ext_ref, order_id, raw_json)
    })
}

/// Crea una intención de cobro real en una terminal Mercado Pago Point (`payment-intents`).
pub fn crear_intencion_mercadopago_point(
    conn: &Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto del cobro debe ser mayor a cero.".to_string(),
        ));
    }
    let ext_ref = normalizar_external_ref(referencia);
    if let Some(prev) = buscar_cobro_existente_con_monto(conn, &ext_ref, monto_centavos)? {
        return Ok(prev);
    }
    let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
    let arca = crate::arca::wsfe::obtener_config_arca(conn)?;
    let ambiente_produccion = arca.ambiente.eq_ignore_ascii_case("produccion");
    validar_mp_sandbox(&cfg, ambiente_produccion)?;
    let (ext_ref, order_id, raw_json) = ejecutar_point_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        &ext_ref,
        descripcion,
        ambiente_produccion,
    )?;
    persistir_point(conn, monto_centavos, venta_id, ext_ref, order_id, raw_json)
}

enum ResultadoConsultaEstado {
    ErrorHttp {
        mensaje: String,
    },
    Actualizado {
        nuevo_estado: &'static str,
        raw_json: String,
    },
}

fn ejecutar_consulta_estado_http(
    actual: &CobroDigital,
    order_id: &str,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
) -> Result<ResultadoConsultaEstado, ErrorMostrador> {
    let order_seg = validar_segmento_url_mp(order_id, "El identificador de orden de Mercado Pago")?;
    let token = leer_token_mp(dir_datos)?;
    let url = if actual.proveedor == "mercadopago_point" {
        format!("{API_MP_BASE}/point/integration-api/payment-intents/{order_seg}")
    } else {
        format!("{API_MP_BASE}/v1/orders/{order_seg}")
    };

    let resp = request_json_con_reintentos(transporte, "GET", &url, &token, None, None)?;
    if resp.status >= 400 {
        let mensaje = format!(
            "Error consultando estado (HTTP {}): {}",
            resp.status,
            resp.cuerpo.chars().take(200).collect::<String>()
        );
        return Ok(ResultadoConsultaEstado::ErrorHttp { mensaje });
    }

    let val: serde_json::Value =
        serde_json::from_str(&resp.cuerpo).unwrap_or(serde_json::Value::Null);
    let nuevo_estado = mapear_estado_mp_json(&val);
    Ok(ResultadoConsultaEstado::Actualizado {
        nuevo_estado,
        raw_json: resp.cuerpo,
    })
}

fn persistir_consulta_estado(
    conn: &Connection,
    cobro_id: i64,
    res: ResultadoConsultaEstado,
) -> Result<CobroDigital, ErrorMostrador> {
    let ahora = ahora_ar_iso8601();
    match res {
        ResultadoConsultaEstado::ErrorHttp { mensaje } => {
            conn.execute(
                "UPDATE cobros_digitales SET intentos = intentos + 1, ultimo_error = ?1, actualizado_en = ?2 WHERE id = ?3",
                params![mensaje, ahora, cobro_id],
            )?;
        }
        ResultadoConsultaEstado::Actualizado {
            nuevo_estado,
            raw_json,
        } => {
            conn.execute(
                "UPDATE cobros_digitales
                 SET estado = ?1, raw_estado_json = ?2, intentos = intentos + 1, ultimo_error = '', actualizado_en = ?3
                 WHERE id = ?4",
                params![nuevo_estado, raw_json, ahora, cobro_id],
            )?;
        }
    }
    obtener_cobro_digital(conn, cobro_id)
}

/// Consulta el estado real en Mercado Pago liberando el `Mutex<Connection>` durante HTTPS (`BED-004`).
pub fn consultar_estado_cobro_digital_sin_lock(
    bd: &BaseDatos,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    let actual = bd.con_conexion(|conn| obtener_cobro_digital(conn, cobro_id))?;
    if actual.proveedor == "transferencia_3_0" {
        return Ok(actual);
    }
    let Some(order_id) = actual.order_id.as_deref() else {
        return Ok(actual);
    };
    let res = ejecutar_consulta_estado_http(&actual, order_id, dir_datos, transporte)?;
    bd.con_conexion(|conn| persistir_consulta_estado(conn, cobro_id, res))
}

/// Consulta el estado real de una orden QR o intención Point en Mercado Pago y actualiza SQLite.
pub fn consultar_estado_cobro_digital(
    conn: &Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    let actual = obtener_cobro_digital(conn, cobro_id)?;
    if actual.proveedor == "transferencia_3_0" {
        return Ok(actual);
    }
    let Some(order_id) = actual.order_id.as_deref() else {
        return Ok(actual);
    };
    let res = ejecutar_consulta_estado_http(&actual, order_id, dir_datos, transporte)?;
    persistir_consulta_estado(conn, cobro_id, res)
}

fn ejecutar_cancelacion_http(
    proveedor: &str,
    order_id: &str,
    point_device_id: &str,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
) -> Result<(), ErrorMostrador> {
    let order_seg = validar_segmento_url_mp(order_id, "El identificador de orden de Mercado Pago")?;
    let token = leer_token_mp(dir_datos)?;
    let url = if proveedor == "mercadopago_point" {
        let device_seg = validar_segmento_url_mp(point_device_id, "El ID de terminal Point")?;
        format!(
            "{API_MP_BASE}/point/integration-api/devices/{device_seg}/payment-intents/{order_seg}"
        )
    } else {
        format!("{API_MP_BASE}/v1/orders/{order_seg}")
    };
    let resp = request_json_con_reintentos(transporte, "DELETE", &url, &token, None, None)?;
    if resp.status >= 400 && resp.status != 404 {
        return Err(ErrorMostrador::Validacion(format!(
            "No se pudo cancelar en Mercado Pago (HTTP {}): {}",
            resp.status,
            resp.cuerpo.chars().take(200).collect::<String>()
        )));
    }
    Ok(())
}

fn persistir_cancelacion(conn: &Connection, cobro_id: i64) -> Result<CobroDigital, ErrorMostrador> {
    let ahora = ahora_ar_iso8601();
    let filas = conn.execute(
        "UPDATE cobros_digitales
         SET estado = 'cancelado', ultimo_error = '', actualizado_en = ?1
         WHERE id = ?2 AND estado <> 'aprobado'",
        params![ahora, cobro_id],
    )?;
    if filas == 0 {
        let actual = obtener_cobro_digital(conn, cobro_id)?;
        if actual.estado == "aprobado" {
            return Err(ErrorMostrador::Conflicto(
                "No se puede cancelar un cobro digital que ya fue aprobado.".to_string(),
            ));
        }
        return Ok(actual);
    }
    obtener_cobro_digital(conn, cobro_id)
}

/// Cancela un cobro digital liberando el `Mutex<Connection>` durante HTTPS (`BED-004`).
pub fn cancelar_cobro_digital_sin_lock(
    bd: &BaseDatos,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    let (actual, point_device_id) = bd.con_conexion(|conn| {
        let actual = obtener_cobro_digital(conn, cobro_id)?;
        if actual.estado == "aprobado" {
            return Err(ErrorMostrador::Conflicto(
                "No se puede cancelar un cobro digital que ya fue aprobado.".to_string(),
            ));
        }
        let device_id = if actual.proveedor == "mercadopago_point" && actual.order_id.is_some() {
            cobros_digitales::obtener_config_cobro_digital(conn)?.mp_point_device_id
        } else {
            String::new()
        };
        Ok((actual, device_id))
    })?;
    if let (Some(order_id), true) = (
        actual.order_id.as_deref(),
        actual.proveedor.starts_with("mercadopago_"),
    ) {
        ejecutar_cancelacion_http(
            &actual.proveedor,
            order_id,
            &point_device_id,
            dir_datos,
            transporte,
        )?;
    }
    bd.con_conexion(|conn| persistir_cancelacion(conn, cobro_id))
}

/// Cancela una orden QR o intención Point en Mercado Pago y la marca como `'cancelado'`.
pub fn cancelar_cobro_digital(
    conn: &Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    let actual = obtener_cobro_digital(conn, cobro_id)?;
    if actual.estado == "aprobado" {
        return Err(ErrorMostrador::Conflicto(
            "No se puede cancelar un cobro digital que ya fue aprobado.".to_string(),
        ));
    }
    if let (Some(order_id), true) = (
        actual.order_id.as_deref(),
        actual.proveedor.starts_with("mercadopago_"),
    ) {
        let device_id = if actual.proveedor == "mercadopago_point" {
            cobros_digitales::obtener_config_cobro_digital(conn)?.mp_point_device_id
        } else {
            String::new()
        };
        ejecutar_cancelacion_http(
            &actual.proveedor,
            order_id,
            &device_id,
            dir_datos,
            transporte,
        )?;
    }
    persistir_cancelacion(conn, cobro_id)
}
