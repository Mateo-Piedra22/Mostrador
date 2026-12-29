use super::*;

#[test]
fn fe_comp_consultar_distingue_602_r_de_http500_y_usa_cbte_fch_real() -> TestRes {
    use super::super::wsfe::{
        ejecutar_item_wsfe_http, interpretar_respuesta_fe_comp_consultar,
        reclamar_y_preparar_item_cola_arca, ResultadoConsultaArca, ResultadoItemWsfe,
        URL_WSFE_HOMOLOGACION,
    };

    assert_eq!(
        interpretar_respuesta_fe_comp_consultar(
            200,
            "<Errors><Err><Code>602</Code><Msg>Sin Resultados</Msg></Err></Errors>"
        ),
        ResultadoConsultaArca::NoExiste
    );
    assert_eq!(
        interpretar_respuesta_fe_comp_consultar(
            200,
            "<ResultGet><Resultado>R</Resultado></ResultGet>"
        ),
        ResultadoConsultaArca::NoExiste
    );
    assert!(matches!(
        interpretar_respuesta_fe_comp_consultar(500, "<soap:Fault><faultstring>Caida AFIP</faultstring></soap:Fault>"),
        ResultadoConsultaArca::Error { ref mensaje } if mensaje.contains("Caida AFIP")
    ));
    assert!(matches!(
        interpretar_respuesta_fe_comp_consultar(200, "<xml-roto"),
        ResultadoConsultaArca::Error { .. }
    ));
    assert!(matches!(
        interpretar_respuesta_fe_comp_consultar(
            200,
            "<Errors><Err><Code>1000</Code><Msg>Fallo interno</Msg></Err></Errors>"
        ),
        ResultadoConsultaArca::Error { .. }
    ));
    assert_eq!(
            interpretar_respuesta_fe_comp_consultar(
                200,
                "<ResultGet><Resultado>A</Resultado><CodAutorizacion>75000000000099</CodAutorizacion><FchVto>20270125</FchVto><CbteFch>20261115</CbteFch></ResultGet>"
            ),
            ResultadoConsultaArca::Aprobado {
                cae: "75000000000099".to_string(),
                cae_vto: "2027-01-25".to_string(),
                cbte_fch: Some("2026-11-15".to_string()),
            }
        );

    let bd = BaseDatos::en_memoria()?;
    let cid = bd.con_conexion(|conn| {
            let ahora = chrono::Utc::now().to_rfc3339();
            conn.execute(
                "INSERT INTO cola_arca
                    (tipo_comprobante, punto_venta, numero_comprobante, estado, intentos,
                     doc_tipo, doc_nro, condicion_iva_receptor_id, payload_json, creado_en, actualizado_en)
                 VALUES (11, 1, 77, 'pendiente', 1, 99, '0', 5,
                         '{\"total_centavos\":10000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1)",
                [&ahora],
            )?;
            Ok(conn.last_insert_rowid())
        })?;
    let prep = bd
        .con_conexion(|conn| reclamar_y_preparar_item_cola_arca(conn, cid, false, "p1"))?
        .ok_or("no reclamó")?;
    let ta = super::super::wsaa::TicketAccesoWsaa {
        ambiente: "homologacion".to_string(),
        token: "T".to_string(),
        sign: "S".to_string(),
        generado_en: "2026-12-28T00:00:00Z".to_string(),
        expira_en: "2099-01-01T00:00:00Z".to_string(),
    };

    // HTTP 500 en FECompConsultar aborta con error y NO llama FECAESolicitar.
    let mock_500 = TransporteMock::con_respuestas(vec![RespuestaHttp {
        status: 500,
        cuerpo: "<faultstring>Servicio no disponible</faultstring>".to_string(),
    }]);
    let res_500 = ejecutar_item_wsfe_http(
        &mock_500,
        URL_WSFE_HOMOLOGACION,
        &ta,
        "20111111112",
        &prep,
        |_, _| {
            Err(crate::error::ErrorMostrador::Validacion(
                "no debía reservar".to_string(),
            ))
        },
    );
    assert!(res_500.is_err());
    assert_eq!(mock_500.llamadas().len(), 1);

    // QR recuperado usa CbteFch real ("2026-11-15").
    let mock_ok = TransporteMock::con_respuestas(vec![RespuestaHttp {
            status: 200,
            cuerpo: "<ResultGet><Resultado>A</Resultado><CodAutorizacion>75000000000077</CodAutorizacion><FchVto>20261125</FchVto><CbteFch>20261115</CbteFch></ResultGet>".to_string(),
        }]);
    let res_ok = ejecutar_item_wsfe_http(
        &mock_ok,
        URL_WSFE_HOMOLOGACION,
        &ta,
        "20111111112",
        &prep,
        |_, _| {
            Err(crate::error::ErrorMostrador::Validacion(
                "no debía reservar".to_string(),
            ))
        },
    )?;
    match res_ok {
        ResultadoItemWsfe::Emitido { qr_url, .. } => {
            let b64 = qr_url.split("?p=").nth(1).ok_or("QR sin payload base64")?;
            let dec = BASE64_STD.decode(b64)?;
            let txt = String::from_utf8(dec)?;
            assert!(txt.contains("\"fecha\":\"2026-11-15\""));
        }
        _ => return Err("Se esperaba ResultadoItemWsfe::Emitido".into()),
    }
    Ok(())
}

#[test]
fn wsfe_sum_aliciva_rg5616_cero_faultstring_y_allowlist() -> TestRes {
    use super::super::wsfe::{
        construir_soap_fecae, parsear_respuesta_fecae, parsear_ultimo_autorizado, AlicuotaIvaWsfe,
        SolicitudFecae,
    };

    // ImpNeto e ImpIVA provienen de SUM(AlicIva) incluso si los campos globales difieren 1¢.
    let xml = construir_soap_fecae(&SolicitudFecae {
        token: "T",
        sign: "S",
        cuit_emisor_digitos: "20111111112",
        punto_venta: 1,
        tipo_comprobante: 6,
        numero_comprobante: 10,
        fecha_yyyymmdd: "20261228",
        doc_tipo: 99,
        doc_nro: "0",
        condicion_iva_receptor_id: 5,
        total_centavos: 12_100,
        iva_centavos: 2_099, // intencionalmente desfasado 1¢
        alicuotas_iva: vec![AlicuotaIvaWsfe {
            id: 5,
            base_imp_centavos: 10_000,
            importe_centavos: 2_100,
        }],
        cbtes_asoc: Vec::new(),
    });
    assert!(xml.contains("<ar:ImpNeto>100.00</ar:ImpNeto>"));
    assert!(xml.contains("<ar:ImpIVA>21.00</ar:ImpIVA>"));

    // Parser SOAP <faultstring>.
    let err_u = parsear_ultimo_autorizado(
        "<soap:Fault><faultstring>Token expirado</faultstring></soap:Fault>",
    )
    .err()
    .ok_or("se esperaba error")?;
    assert!(err_u.to_string().contains("Token expirado"));
    let err_f = parsear_respuesta_fecae(
        "<soap:Fault><faultstring>Error SOAP WSFE</faultstring></soap:Fault>",
    )
    .err()
    .ok_or("se esperaba error")?;
    assert!(err_f.to_string().contains("Error SOAP WSFE"));

    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
            // Allowlist estricta de condicion_iva emisor.
            let cfg_mala = ConfigArca {
                condicion_iva: "desconocido".to_string(),
                ..ConfigArca::default()
            };
            assert!(guardar_config_arca(conn, &cfg_mala).is_err());

            guardar_config_arca(
                conn,
                &ConfigArca {
                    habilitado: true,
                    ambiente: "homologacion".to_string(),
                    cuit_emisor: "20-11111111-2".to_string(),
                    razon_social: "RI SA".to_string(),
                    punto_venta: 1,
                    condicion_iva: "responsable_inscripto".to_string(),
                    inicio_actividades: "2024-01-01".to_string(),
                    certificado_cargado: false,
                    clave_cargada: false,
                    emitir_nc_automatica: true,
                    emision_automatica: false,
                    cert_vencimiento: String::new(),
                    cert_subject: String::new(),
                },
            )?;

            // Venta $0,00 bloqueada.
            conn.execute(
                "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                 VALUES ('2026-12-28 12:00:00', 'Consumidor final', 0, 0, 0, 0, 0)",
                [],
            )?;
            let vid_cero = conn.last_insert_rowid();
            assert!(encolar_venta_arca(conn, vid_cero).is_err());

            // RG 5616: Factura B no admite RI/Monotributo sin CUIT válido.
            conn.execute(
                "INSERT INTO clientes (nombre, documento, condicion_iva)
                 VALUES ('Sin Cuit RI', '', 'responsable_inscripto')",
                [],
            )?;
            let cid_ri = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO ventas (fecha, cliente_id, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                 VALUES ('2026-12-28 12:01:00', ?1, 'Sin Cuit RI', 12100, 12100, 5000, 2100, 0)",
                [cid_ri],
            )?;
            let vid_b_invalida = conn.last_insert_rowid();
            assert!(encolar_venta_arca(conn, vid_b_invalida).is_err());
            Ok(())
        })?;
    Ok(())
}

#[test]
fn cola_arca_sin_starvation_y_manejo_en_proceso_al_anular() -> TestRes {
    use super::super::wsfe::{
        cancelar_o_nc_venta_anulada, persistir_resultado_item_wsfe, procesar_lote_wsfe_con_ta,
        reclamar_y_preparar_item_cola_arca, ResultadoItemWsfe, URL_WSFE_HOMOLOGACION,
    };

    let bd = BaseDatos::en_memoria()?;
    let (vid_con_nro, id_pendiente_106, id_sin_nro, id_con_nro) =
            bd.con_conexion(|conn| {
                guardar_config_arca(
                    conn,
                    &ConfigArca {
                        habilitado: true,
                        ambiente: "homologacion".to_string(),
                        cuit_emisor: "20-11111111-2".to_string(),
                        razon_social: "Mono".to_string(),
                        punto_venta: 1,
                        condicion_iva: "monotributo".to_string(),
                        inicio_actividades: "2024-01-01".to_string(),
                        certificado_cargado: false,
                        clave_cargada: false,
                        emitir_nc_automatica: true,
                        emision_automatica: false,
                        cert_vencimiento: String::new(),
                        cert_subject: String::new(),
                    },
                )?;
                let futuro = (chrono::Utc::now() + chrono::Duration::hours(6)).to_rfc3339();
                let ahora = chrono::Utc::now().to_rfc3339();
                for _ in 0..105 {
                    conn.execute(
                        "INSERT INTO cola_arca
                            (tipo_comprobante, punto_venta, estado, proximo_reintento_en, payload_json, creado_en, actualizado_en)
                         VALUES (11, 1, 'error', ?1, '{\"total_centavos\":1000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?2, ?2)",
                        rusqlite::params![&futuro, &ahora],
                    )?;
                }
                conn.execute(
                    "INSERT INTO cola_arca
                        (tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
                     VALUES (11, 1, 'pendiente', '{\"total_centavos\":1000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1)",
                    [&ahora],
                )?;
                let id_pend = conn.last_insert_rowid();

                // Venta anulada con ítem 'en_proceso' SIN número reservado -> se anula de inmediato.
                conn.execute(
                    "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                     VALUES ('2026-12-28 12:00:00', 'CF', 10000, 10000, 0, 0, 1)",
                    [],
                )?;
                let v1 = conn.last_insert_rowid();
                let c1 = encolar_venta_arca(conn, v1)?;
                conn.execute(
                    "UPDATE cola_arca SET estado = 'en_proceso', proceso_id = 'w1', lease_expira_en = ?1 WHERE id = ?2",
                    rusqlite::params![&futuro, c1],
                )?;
                cancelar_o_nc_venta_anulada(conn, v1)?;

                // Venta anulada con ítem 'en_proceso' CON número reservado -> al volver 'emitido' programa NC.
                conn.execute(
                    "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                     VALUES ('2026-12-28 12:05:00', 'CF', 10000, 10000, 0, 0, 1)",
                    [],
                )?;
                let v2 = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
                     VALUES (?1, 'X', 'Prod', 1000, 10000, 0, 0, 10000)",
                    [v2],
                )?;
                let c2 = encolar_venta_arca(conn, v2)?;
                conn.execute(
                    "UPDATE cola_arca SET estado = 'en_proceso', numero_comprobante = 55, proceso_id = 'w2', lease_expira_en = ?1 WHERE id = ?2",
                    rusqlite::params![&futuro, c2],
                )?;
                cancelar_o_nc_venta_anulada(conn, v2)?;
                Ok((v2, id_pend, c1, c2))
            })?;

    let (est_c1, est_c2): (String, String) = bd.con_conexion(|conn| {
        Ok((
            conn.query_row(
                "SELECT estado FROM cola_arca WHERE id = ?1",
                [id_sin_nro],
                |r| r.get(0),
            )?,
            conn.query_row(
                "SELECT estado FROM cola_arca WHERE id = ?1",
                [id_con_nro],
                |r| r.get(0),
            )?,
        ))
    })?;
    assert_eq!(est_c1, "anulado");
    assert_eq!(est_c2, "en_proceso");

    // Cuando c2 resuelve 'emitido', automáticamente queda encolada su NC.
    bd.con_conexion(|conn| {
            let emitido = persistir_resultado_item_wsfe(
                conn,
                id_con_nro,
                0,
                true,
                "w2",
                ResultadoItemWsfe::Emitido {
                    nro_cmp: 55,
                    cae: "74000000000055".to_string(),
                    cae_vto: "2027-01-10".to_string(),
                    qr_url: String::new(),
                    obs_json: "[]".to_string(),
                },
            )?;
            assert!(emitido);
            let nc_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM cola_arca WHERE venta_id = ?1 AND tipo_comprobante = 13 AND estado = 'pendiente'",
                [vid_con_nro],
                |r| r.get(0),
            )?;
            assert_eq!(nc_count, 1);
            Ok(())
        })?;

    // Sin starvation: el ítem 106 ('pendiente') se procesa aunque haya 105 'error' futuros delante.
    let mock = TransporteMock::con_respuestas(vec![
            RespuestaHttp {
                status: 200,
                cuerpo: "<CondicionIvaReceptor><Id>5</Id><Desc>Consumidor Final</Desc></CondicionIvaReceptor>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<CbteNro>1</CbteNro>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<Resultado>A</Resultado><CAE>74000000000106</CAE><CAEFchVto>20270110</CAEFchVto>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<CbteNro>10</CbteNro>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<Resultado>A</Resultado><CAE>74000000000109</CAE><CAEFchVto>20270110</CAEFchVto>".to_string(),
            },
        ]);
    let ta = super::super::wsaa::TicketAccesoWsaa {
        ambiente: "homologacion".to_string(),
        token: "T".to_string(),
        sign: "S".to_string(),
        generado_en: "2026-12-28T00:00:00Z".to_string(),
        expira_en: "2099-01-01T00:00:00Z".to_string(),
    };
    let dir = temp_dir_unico("starvation");
    let (cert_pem, key_pem) = generar_cert_y_key_prueba(30)?;
    certificados::guardar_par_credenciales_pem(&dir, &cert_pem, &key_pem)?;
    let emitidos = bd.con_conexion(|conn| {
        // Reutilizar el TA vigente via procesar_cola_arca_con_transporte ejercita listar_ids_candidatos_cola_arca.
        super::super::wsaa::guardar_ta_cache(conn, &dir, &ta)?;
        procesar_cola_arca_con_transporte(conn, &dir, &mock, None)
    })?;
    // Se emiten tanto id_pendiente_106 como la NC pendiente de vid_con_nro (si alcanza el mock).
    assert!(emitidos >= 1);
    let est_106: String = bd.con_conexion(|conn| {
        Ok(conn.query_row(
            "SELECT estado FROM cola_arca WHERE id = ?1",
            [id_pendiente_106],
            |r| r.get(0),
        )?)
    })?;
    assert_eq!(est_106, "emitido");
    // Limpiar variables no usadas y confirmar helper compilado.
    let _ = (
        reclamar_y_preparar_item_cola_arca,
        procesar_lote_wsfe_con_ta,
        URL_WSFE_HOMOLOGACION,
    );
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    Ok(())
}

#[test]
fn certificados_par_criptografico_y_transporte_allowlist() -> TestRes {
    use super::super::transporte::{
        leer_cuerpo_acotado, validar_url_json_mp, validar_url_soap_arca,
    };

    let (cert_a, key_a) = generar_cert_y_key_prueba(30)?;
    let (cert_b, key_b) = generar_cert_y_key_prueba(30)?;

    assert!(certificados::verificar_par_certificado_clave(&cert_a, &key_a).is_ok());
    assert!(certificados::verificar_par_certificado_clave(&cert_a, &key_b).is_err());
    assert!(firmar_tra_cms_der("<tra/>", &cert_a, &key_b).is_err());

    let dir = temp_dir_unico("keypair");
    assert!(certificados::guardar_par_credenciales_pem(&dir, &cert_a, &key_b).is_err());
    assert!(certificados::guardar_par_credenciales_pem(&dir, &cert_b, &key_b).is_ok());
    certificados::guardar_credencial_pem(&dir, "arca_cert.pem", &cert_a, false)?;
    assert!(certificados::cargar_credenciales_arca(&dir).is_err());
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }

    // Allowlist estricta de URLs ARCA y Mercado Pago.
    assert!(validar_url_soap_arca("https://wswhomo.afip.gov.ar/wsfev1/service.asmx").is_ok());
    assert!(
        validar_url_soap_arca("https://servicios1.afip.gov.ar:443/wsfev1/service.asmx").is_ok()
    );
    assert!(validar_url_soap_arca("http://wswhomo.afip.gov.ar/wsfev1/service.asmx").is_err());
    assert!(validar_url_soap_arca("https://evil.example/wsfev1").is_err());
    assert!(validar_url_soap_arca("https://wswhomo.afip.gov.ar@evil.example/").is_err());
    assert!(validar_url_soap_arca("https://wswhomo.afip.gov.ar:8443/wsfev1").is_err());
    assert!(validar_url_json_mp("https://api.mercadopago.com/v1/orders").is_ok());
    assert!(validar_url_json_mp("https://api.mercadopago.com.evil.com/v1/orders").is_err());
    assert!(validar_url_json_mp("http://api.mercadopago.com/v1/orders").is_err());

    // Cota de tamaño de respuesta HTTP.
    let chico = leer_cuerpo_acotado(std::io::Cursor::new(b"hola"), 10, "ARCA")?;
    assert_eq!(chico, "hola");
    assert!(leer_cuerpo_acotado(std::io::Cursor::new(b"01234567890"), 10, "ARCA").is_err());
    Ok(())
}

#[test]
fn mercadopago_payment_status_idempotencia_previa_y_proteccion_aprobado() -> TestRes {
    use super::super::mercadopago::mapear_estado_mp_json;

    // Nunca aprobar FINISHED si payment.status fue rechazado, cancelado o falta.
    assert_eq!(
        mapear_estado_mp_json(&serde_json::json!({"state": "FINISHED"})),
        "pendiente"
    );
    assert_eq!(
        mapear_estado_mp_json(&serde_json::json!({
            "state": "FINISHED",
            "payment": { "status": "rejected" }
        })),
        "rechazado"
    );
    assert_eq!(
        mapear_estado_mp_json(&serde_json::json!({
            "state": "FINISHED",
            "payment": { "status": "cancelled" }
        })),
        "cancelado"
    );
    assert_eq!(
        mapear_estado_mp_json(&serde_json::json!({
            "state": "FINISHED",
            "payment": { "status": "approved" }
        })),
        "aprobado"
    );
    assert_eq!(
        mapear_estado_mp_json(&serde_json::json!({
            "status": "processed",
            "transactions": { "payments": [{ "status": "rejected" }] }
        })),
        "rechazado"
    );

    let dir = temp_dir_unico("mp_f7");
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor_t = crate::seguridad::resolver_sesion(conn, None)?;
        super::super::cobros_digitales::guardar_config_cobro_digital(
            conn,
            &actor_t,
            &ConfigCobroDigital {
                mp_habilitado: true,
                mp_pos_external_id: "CAJA1".to_string(),
                mp_point_device_id: "PAX_1".to_string(),
                mp_sandbox: true,
                ..ConfigCobroDigital::default()
            },
        )?;
        guardar_token_mercadopago(conn, &dir, "TEST-ACCESS-TOKEN-SECRETO-F7")?;
        Ok(())
    })?;

    let mock = TransporteMock::con_respuestas(vec![
            RespuestaHttp {
                status: 201,
                cuerpo: r#"{"id":"ORD-F7","status":"processed","transactions":{"payments":[{"status":"approved"}]},"type_response":{"qr_data":"000201QR"}}"#.to_string(),
            },
        ]);

    let c1 = bd.con_conexion(|conn| {
        crear_orden_mercadopago_qr(conn, &dir, &mock, 50_000, "REF-IDEMP-1", "Compra", None)
    })?;
    assert_eq!(c1.estado, "aprobado");
    assert_eq!(mock.llamadas().len(), 1);

    // Idempotencia: misma referencia y monto devuelve el existente SIN hacer POST HTTP.
    let c1_dup = bd.con_conexion(|conn| {
        crear_orden_mercadopago_qr(conn, &dir, &mock, 50_000, "REF-IDEMP-1", "Compra", None)
    })?;
    assert_eq!(c1_dup.id, c1.id);
    assert_eq!(mock.llamadas().len(), 1);

    // Misma referencia y distinto monto falla con Conflicto SIN hacer POST HTTP.
    let c1_conf = bd.con_conexion(|conn| {
        crear_orden_mercadopago_qr(conn, &dir, &mock, 99_999, "REF-IDEMP-1", "Compra", None)
    });
    assert!(matches!(
        c1_conf,
        Err(crate::error::ErrorMostrador::Conflicto(_))
    ));
    assert_eq!(mock.llamadas().len(), 1);

    // Nunca sobrescribir 'aprobado' al cancelar (ni hacer DELETE HTTP).
    let canc = bd.con_conexion(|conn| cancelar_cobro_digital(conn, &dir, &mock, c1.id));
    assert!(matches!(
        canc,
        Err(crate::error::ErrorMostrador::Conflicto(_))
    ));
    assert_eq!(mock.llamadas().len(), 1);

    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    Ok(())
}
