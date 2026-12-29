//! Procesamiento de la cola ARCA, lotes y simulación local de homologación.

use super::*;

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
                ahora_ar_iso8601(),
                it.id
            ],
        )?;
        procesados += 1;
    }
    Ok(procesados)
}
