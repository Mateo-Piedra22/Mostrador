//! Preparación y persistencia de ítems individuales de la cola ARCA (WSAA + WSFEv1).

use super::*;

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

pub(crate) fn preparar_item_wsfe(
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

pub(crate) fn construir_qr_emitido(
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
    // La fecha del comprobante se toma de la venta/encolado; ARCA admite hasta 5 días de antigüedad.
    let fecha_comprobante =
        NaiveDate::parse_from_str(it.creado_en.get(..10).unwrap_or(""), "%Y-%m-%d").unwrap_or(hoy);
    let antiguedad_dias = hoy.signed_duration_since(fecha_comprobante).num_days();
    if antiguedad_dias > 5 {
        return Err(ErrorMostrador::Validacion(
            "El comprobante en cola tiene más de 5 días de antigüedad; no puede emitirse en ARCA. Anulalo y reemití la venta."
                .to_string(),
        ));
    }
    let fecha_ymd = fecha_comprobante.format("%Y%m%d").to_string();
    let fecha_iso = fecha_comprobante.format("%Y-%m-%d").to_string();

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

pub(crate) fn necesita_cache_condiciones_iva(conn: &Connection) -> bool {
    let actual: String = conn
        .query_row(
            "SELECT condicion_iva_cache_json FROM arca_config WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    actual.trim().len() <= 4
}

pub(crate) fn consultar_cache_condiciones_iva_http(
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

pub(crate) fn guardar_cache_condiciones_iva(conn: &Connection, json: &str) {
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
pub(crate) fn listar_ids_candidatos_cola_arca(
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
