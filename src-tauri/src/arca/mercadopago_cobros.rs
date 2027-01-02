//! Ordenes QR, Point, consulta de estado y cancelacion de cobros Mercado Pago.

use super::*;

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
    validar_token_ambiente_mp(&token, ambiente_produccion, cfg.mp_sandbox)?;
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
    validar_token_ambiente_mp(&token, ambiente_produccion, cfg.mp_sandbox)?;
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

    let val: serde_json::Value = match serde_json::from_str(&resp.cuerpo) {
        Ok(v) => v,
        Err(err) => {
            return Ok(ResultadoConsultaEstado::ErrorHttp {
                mensaje: format!("Respuesta no JSON de Mercado Pago: {err}"),
            });
        }
    };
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
                 WHERE id = ?4 AND estado NOT IN ('aprobado', 'cancelado', 'rechazado', 'vencido')",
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
