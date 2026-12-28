//! Integración real con Mercado Pago Orders (QR dinámico) y Point (`payment-intents`), con token cifrado en DPAPI (`BE-13`).

use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::arca::cobros_digitales::{self, ConfigCobroDigital};
use crate::arca::qr_matriz::{self, QrGeometria};
use crate::arca::secretos;
use crate::arca::transporte::TransporteHttp;
use crate::arca::wsfe::centavos_a_decimal_arca;
use crate::core::fecha::ahora_ar_iso8601;
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;

const API_MP_BASE: &str = "https://api.mercadopago.com";
const SECRETO_MP_TOKEN: &str = "mp_access_token";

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
pub fn guardar_token_mercadopago(
    conn: &Connection,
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
    conn.execute(
        "INSERT OR IGNORE INTO cobro_digital_config (id, actualizado_en) VALUES (1, ?1)",
        [ahora_ar_iso8601()],
    )?;
    conn.execute(
        "UPDATE cobro_digital_config SET mp_token_configurado = 1, actualizado_en = ?1 WHERE id = 1",
        [ahora_ar_iso8601()],
    )?;
    cobros_digitales::obtener_config_cobro_digital(conn)
}

/// Elimina el Access Token cifrado de Mercado Pago y actualiza el indicador público.
pub fn eliminar_token_mercadopago(
    conn: &Connection,
    dir_datos: &Path,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    secretos::eliminar_secreto(dir_datos, SECRETO_MP_TOKEN)?;
    conn.execute(
        "UPDATE cobro_digital_config SET mp_token_configurado = 0, actualizado_en = ?1 WHERE id = 1",
        [ahora_ar_iso8601()],
    )?;
    cobros_digitales::obtener_config_cobro_digital(conn)
}

fn leer_token_mp(dir_datos: &Path) -> Result<String, ErrorMostrador> {
    secretos::leer_secreto(dir_datos, SECRETO_MP_TOKEN)?.ok_or_else(|| {
        ErrorMostrador::Validacion(
            "Cargá el token de acceso de Mercado Pago en Facturación y Cobros antes de operar."
                .to_string(),
        )
    })
}

fn mapear_estado_mp(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "processed" | "paid" | "approved" | "finished" | "closed" => "aprobado",
        "canceled" | "cancelled" | "abandoned" => "cancelado",
        "expired" => "vencido",
        "rejected" | "failed" | "error" => "rechazado",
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

fn ejecutar_orden_qr_http(
    cfg: &ConfigCobroDigital,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    monto_centavos: i64,
    referencia: &str,
    descripcion: &str,
) -> Result<OrdenQrPersistir, ErrorMostrador> {
    if cfg.mp_pos_external_id.trim().is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Configurá el ID externo de caja (POS) de Mercado Pago antes de generar un QR."
                .to_string(),
        ));
    }
    let token = leer_token_mp(dir_datos)?;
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
    let resp = transporte.request_json("POST", &url, &token, Some(&ext_ref), Some(&body))?;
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
    let estado_raw = val["status"].as_str().unwrap_or("created");
    let estado = mapear_estado_mp(estado_raw);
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
    conn.execute(
        "INSERT INTO cobros_digitales
            (proveedor, external_reference, order_id, venta_id, monto_centavos, estado,
             qr_payload, raw_estado_json, intentos, ultimo_error, expira_en, creado_en, actualizado_en)
         VALUES ('mercadopago_qr', ?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, '', ?8, ?9, ?9)",
        params![
            datos.ext_ref,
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
    let cfg = bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))?;
    let datos = ejecutar_orden_qr_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        referencia,
        descripcion,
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
    let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
    let datos = ejecutar_orden_qr_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        referencia,
        descripcion,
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
) -> Result<(String, Option<String>, String), ErrorMostrador> {
    let device_id = validar_segmento_url_mp(&cfg.mp_point_device_id, "El ID de terminal Point")?;
    let token = leer_token_mp(dir_datos)?;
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
    let resp = transporte.request_json("POST", &url, &token, Some(&ext_ref), Some(&body))?;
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
    conn.execute(
        "INSERT INTO cobros_digitales
            (proveedor, external_reference, order_id, venta_id, monto_centavos, estado,
             qr_payload, raw_estado_json, intentos, ultimo_error, expira_en, creado_en, actualizado_en)
         VALUES ('mercadopago_point', ?1, ?2, ?3, ?4, 'pendiente', '', ?5, 1, '', NULL, ?6, ?6)",
        params![ext_ref, order_id, venta_id, monto_centavos, raw_json, ahora],
    )?;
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
    let cfg = bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))?;
    let (ext_ref, order_id, raw_json) = ejecutar_point_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        referencia,
        descripcion,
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
    let cfg = cobros_digitales::obtener_config_cobro_digital(conn)?;
    let (ext_ref, order_id, raw_json) = ejecutar_point_http(
        &cfg,
        dir_datos,
        transporte,
        monto_centavos,
        referencia,
        descripcion,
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

    let resp = transporte.request_json("GET", &url, &token, None, None)?;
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
    let raw_estado = val["status"]
        .as_str()
        .or_else(|| val["state"].as_str())
        .unwrap_or("open");
    let nuevo_estado = mapear_estado_mp(raw_estado);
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
    let resp = transporte.request_json("DELETE", &url, &token, None, None)?;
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
    conn.execute(
        "UPDATE cobros_digitales SET estado = 'cancelado', ultimo_error = '', actualizado_en = ?1 WHERE id = ?2",
        params![ahora, cobro_id],
    )?;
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
