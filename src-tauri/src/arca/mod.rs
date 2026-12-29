//! Módulo de facturación electrónica ARCA/AFIP real (WSAA CMS/PKCS#7, WSFEv1 RG 5616/5614, QR v1)
//! y cobros digitales reales (Transferencias 3.0 EMVCo y Mercado Pago Orders/Point) (Fase 10).

pub mod certificados;
pub mod cobros_digitales;
pub mod mercadopago;
pub mod qr_matriz;
pub mod secretos;
pub mod transporte;
pub mod wsaa;
pub mod wsfe;

#[cfg(test)]
mod tests {
    use std::str::FromStr;
    use std::time::Duration as StdDuration;

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
    use cms::content_info::ContentInfo;
    use der::pem::LineEnding;
    use der::{Decode, EncodePem};
    use pkcs8::EncodePrivateKey;
    use rsa::pkcs1v15;
    use rsa::PrivateKey;
    use sha2_11::Sha256;
    use x509_cert::builder::profile::cabf::Root;
    use x509_cert::builder::{Builder, CertificateBuilder};
    use x509_cert::name::Name;
    use x509_cert::serial_number::SerialNumber;
    use x509_cert::spki::SubjectPublicKeyInfoOwned;
    use x509_cert::time::Validity;

    use super::certificados;
    use super::cobros_digitales::{
        crc16_ccitt_false, generar_qr_cobro_con_geometria, normalizar_ascii_emvco,
        ConfigCobroDigital,
    };
    use super::mercadopago::{
        cancelar_cobro_digital, consultar_estado_cobro_digital, crear_intencion_mercadopago_point,
        crear_orden_mercadopago_qr, eliminar_token_mercadopago, guardar_token_mercadopago,
        listar_cobros_digitales,
    };
    use super::qr_matriz::generar_qr_svg_geometria;
    use super::transporte::mock::TransporteMock;
    use super::transporte::RespuestaHttp;
    use super::wsaa::{
        construir_tra_xml, firmar_tra_cms_der, obtener_ta_vigente, parsear_respuesta_wsaa,
        solicitar_ta_wsaa,
    };
    use super::wsfe::{
        backoff_reintento_minutos, centavos_a_decimal_arca, determinar_tipo_comprobante,
        encolar_nota_credito_devolucion, encolar_venta_arca, generar_url_qr_arca,
        guardar_config_arca, listar_cola_arca, procesar_cola_arca_con_transporte, ConfigArca,
        DatosQrArca,
    };
    use crate::db::BaseDatos;
    use crate::reportes::operacion::obtener_alertas_operativas;

    fn temp_dir_unico(prefijo: &str) -> std::path::PathBuf {
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        std::env::temp_dir().join(format!(
            "mostrador_{prefijo}_{}_{nanos}",
            std::process::id()
        ))
    }

    /// Genera en memoria (sin tocar disco ni commitear secretos) un par RSA 2048 + certificado X.509 autofirmado.
    fn generar_cert_y_key_prueba(
        dias_validez: u64,
    ) -> Result<(String, String), Box<dyn std::error::Error>> {
        let mut rng = rand_10::rng();
        let priv_key = PrivateKey::new(&mut rng, 2048)?;
        let signing_key = pkcs1v15::SigningKey::<Sha256>::new(priv_key.clone());
        let pub_key = priv_key.to_public_key();
        let spki = SubjectPublicKeyInfoOwned::from_key(&pub_key)?;

        let subject = Name::from_str("CN=Mostrador Test,O=Mostrador,C=AR")?;
        let serial = SerialNumber::from(42_u32);
        let validity = Validity::from_now(StdDuration::from_secs(dias_validez * 86_400))?;
        let profile = Root::new(true, subject)?;
        let builder = CertificateBuilder::new(profile, serial, validity, spki)?;
        let cert = builder.build(&signing_key)?;

        let cert_pem = cert.to_pem(LineEnding::LF)?;
        let key_pem = priv_key.to_pkcs8_pem(LineEnding::LF)?.to_string();
        Ok((cert_pem, key_pem))
    }

    #[test]
    fn selecciona_comprobante_a_b_c_y_nc() {
        assert_eq!(
            determinar_tipo_comprobante("monotributo", "consumidor_final", false, false),
            11
        );
        assert_eq!(
            determinar_tipo_comprobante("monotributo", "responsable_inscripto", true, true),
            13
        );
        assert_eq!(
            determinar_tipo_comprobante(
                "responsable_inscripto",
                "responsable_inscripto",
                true,
                false
            ),
            1
        );
        assert_eq!(
            determinar_tipo_comprobante("responsable_inscripto", "monotributo", true, true),
            3
        );
        assert_eq!(
            determinar_tipo_comprobante("responsable_inscripto", "consumidor_final", false, false),
            6
        );
        assert_eq!(
            determinar_tipo_comprobante("responsable_inscripto", "consumidor_final", false, true),
            8
        );
        assert_eq!(backoff_reintento_minutos(1), 1);
        assert_eq!(backoff_reintento_minutos(2), 5);
        assert_eq!(backoff_reintento_minutos(3), 15);
        assert_eq!(backoff_reintento_minutos(4), 60);
        assert_eq!(backoff_reintento_minutos(5), 360);
    }

    #[test]
    fn firma_cms_pkcs7_wsaa_cache_y_already_authenticated() -> TestRes {
        let dir = temp_dir_unico("wsaa");
        let (cert_pem, key_pem) = generar_cert_y_key_prueba(15)?;

        let tra = construir_tra_xml(chrono::Utc::now(), 123_456, "wsfe");
        assert!(tra.contains("<service>wsfe</service>"));

        let cms_b64 = firmar_tra_cms_der(&tra, &cert_pem, &key_pem)?;
        let cms_der = BASE64_STD.decode(&cms_b64)?;
        let ci = ContentInfo::from_der(&cms_der)?;
        assert_eq!(ci.content_type, const_oid::db::rfc5911::ID_SIGNED_DATA);

        let bd = BaseDatos::en_memoria()?;
        let soap_ok = r#"<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <loginCmsResponse>
      <loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;TOK-REAL&lt;/token&gt;&lt;sign&gt;SIG-REAL&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;2099-01-01T00:00:00Z&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn>
    </loginCmsResponse>
  </soapenv:Body>
</soapenv:Envelope>"#;

        let mock = TransporteMock::con_respuestas(vec![RespuestaHttp {
            status: 200,
            cuerpo: soap_ok.to_string(),
        }]);

        let ta1 = bd.con_conexion(|conn| {
            solicitar_ta_wsaa(conn, &dir, &mock, "homologacion", &cert_pem, &key_pem)
        })?;
        assert_eq!(ta1.token, "TOK-REAL");
        assert_eq!(ta1.sign, "SIG-REAL");
        assert_eq!(mock.llamadas().len(), 1);

        // Segunda llamada reutiliza caché cifrado (0 llamadas HTTP nuevas)
        let ta2 = bd.con_conexion(|conn| {
            solicitar_ta_wsaa(conn, &dir, &mock, "homologacion", &cert_pem, &key_pem)
        })?;
        assert_eq!(ta2.token, "TOK-REAL");
        assert_eq!(mock.llamadas().len(), 1);

        // SQLite NO guarda token ni sign en texto plano
        let tok_en_bd: String = bd.con_conexion(|conn| {
            Ok(conn.query_row(
                "SELECT token FROM arca_tokens_ta WHERE ambiente = 'homologacion'",
                [],
                |r| r.get(0),
            )?)
        })?;
        assert_eq!(tok_en_bd, "dpapi");
        assert!(bd
            .con_conexion(|conn| obtener_ta_vigente(conn, &dir, "homologacion"))?
            .is_some());

        // Probar parser de fault SOAP
        let err_fault = parsear_respuesta_wsaa(
            "<soapenv:Fault><faultstring>coe.alreadyAuthenticated</faultstring></soapenv:Fault>",
            "homologacion",
        );
        assert!(err_fault.is_err());

        // Probar extracción de metadata X.509 + alerta <= 30 días
        let (_ruta, info) =
            certificados::guardar_credencial_pem(&dir, "arca_cert.pem", &cert_pem, false)?;
        let info = info.ok_or("sin metadata X.509")?;
        assert!(info.subject.contains("Mostrador Test"));
        assert!(!info.vence_el.is_empty());
        bd.con_conexion(|conn| {
            conn.execute(
                "INSERT INTO arca_config (id, cert_vencimiento, actualizado_en) VALUES (1, ?1, '2026-12-28 00:00:00')",
                [&info.vence_el],
            )?;
            conn.execute("UPDATE perfil_comercio SET mod_arca_fiscal = 1 WHERE id = 1", [])?;
            Ok(())
        })?;
        let alertas = bd.con_conexion(|conn| obtener_alertas_operativas(conn))?;
        assert!(alertas.cert_arca_vence_dias.is_some_and(|d| d <= 30));

        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    #[test]
    fn wsfev1_rg5616_aliciva_mixta_cbtes_asoc_rechazo_y_backoff() -> TestRes {
        let dir = temp_dir_unico("wsfe");
        let (cert_pem, key_pem) = generar_cert_y_key_prueba(90)?;
        certificados::guardar_credencial_pem(&dir, "arca_cert.pem", &cert_pem, false)?;
        certificados::guardar_credencial_pem(&dir, "arca_privada.key", &key_pem, true)?;

        let bd = BaseDatos::en_memoria()?;
        let (vid, did) = bd.con_conexion(|conn| {
            guardar_config_arca(
                conn,
                &ConfigArca {
                    habilitado: true,
                    ambiente: "produccion".to_string(),
                    cuit_emisor: "20-11111111-2".to_string(),
                    razon_social: "Comercio RI".to_string(),
                    punto_venta: 4,
                    condicion_iva: "responsable_inscripto".to_string(),
                    inicio_actividades: "2024-01-01".to_string(),
                    certificado_cargado: true,
                    clave_cargada: true,
                    emitir_nc_automatica: true,
                    emision_automatica: false,
                    cert_vencimiento: String::new(),
                    cert_subject: String::new(),
                },
            )?;
            conn.execute(
                "INSERT INTO clientes (nombre, documento, condicion_iva)
                 VALUES ('Cliente SA', '20-11111111-2', 'responsable_inscripto')",
                [],
            )?;
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO ventas (fecha, cliente_id, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                 VALUES ('2026-12-28 12:00:00', ?1, 'Cliente SA', 23150, 23150, 10000, 3150, 0)",
                [cid],
            )?;
            let vid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
                 VALUES (?1, 'A', 'Item 21', 1000, 12100, 5000, 2100, 12100)",
                [vid],
            )?;
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
                 VALUES (?1, 'B', 'Item 10.5', 1000, 11050, 5000, 1050, 11050)",
                [vid],
            )?;
            conn.execute(
                "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, iva_centavos, motivo)
                 VALUES ('2026-12-28 12:10:00', ?1, 'efectivo', 12100, 5000, 2100, 'Garantía')",
                [vid],
            )?;
            let did = conn.last_insert_rowid();
            Ok((vid, did))
        })?;

        let cola_fac_id = bd.con_conexion(|conn| encolar_venta_arca(conn, vid))?;

        let mock = TransporteMock::con_respuestas(vec![
            // 1. WSAA loginCms
            RespuestaHttp {
                status: 200,
                cuerpo: "<loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;T&lt;/token&gt;&lt;sign&gt;S&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;2099-01-01T00:00:00Z&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn>".to_string(),
            },
            // 2. FEParamGetCondicionIvaReceptor
            RespuestaHttp {
                status: 200,
                cuerpo: "<CondicionIvaReceptor><Id>1</Id><Desc>IVA Responsable Inscripto</Desc></CondicionIvaReceptor><CondicionIvaReceptor><Id>5</Id><Desc>Consumidor Final</Desc></CondicionIvaReceptor>".to_string(),
            },
            // 3. FECompUltimoAutorizado (Factura A -> 99)
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECompUltimoAutorizadoResult><CbteNro>99</CbteNro></FECompUltimoAutorizadoResult>".to_string(),
            },
            // 4. FECAESolicitar -> Aprobado
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECAEDetResponse><Resultado>A</Resultado><CAE>74999999999999</CAE><CAEFchVto>20270107</CAEFchVto></FECAEDetResponse>".to_string(),
            },
            // 5. FECompUltimoAutorizado (NC A -> 10)
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECompUltimoAutorizadoResult><CbteNro>10</CbteNro></FECompUltimoAutorizadoResult>".to_string(),
            },
            // 6. FECAESolicitar (NC A) -> Rechazado R con Error 10246
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECAEDetResponse><Resultado>R</Resultado></FECAEDetResponse><Errors><Err><Code>10246</Code><Msg>Condicion IVA receptor invalida</Msg></Err></Errors>".to_string(),
            },
        ]);

        let emitidos_1 =
            bd.con_conexion(|conn| procesar_cola_arca_con_transporte(conn, &dir, &mock, None))?;
        assert_eq!(emitidos_1, 1);

        let calls = mock.llamadas();
        let soap_fecae = &calls[3].cuerpo;
        assert!(soap_fecae.contains("<ar:CondicionIVAReceptorId>1</ar:CondicionIVAReceptorId>"));
        assert!(soap_fecae.contains("<ar:Id>4</ar:Id>")); // 10,5%
        assert!(soap_fecae.contains("<ar:Id>5</ar:Id>")); // 21%
        assert!(soap_fecae.contains("<ar:CbteDesde>100</ar:CbteDesde>"));

        let item_fac =
            bd.con_conexion(|conn| super::wsfe::obtener_item_cola_arca(conn, cola_fac_id))?;
        assert_eq!(item_fac.estado, "emitido");
        assert_eq!(item_fac.numero_comprobante, Some(100));
        assert_eq!(item_fac.cae, "74999999999999");
        assert!(item_fac
            .qr_payload
            .contains("https://www.arca.gob.ar/fe/qr/?p="));
        assert!(item_fac.qr_geometria.is_some());

        // Encolar Nota de Crédito -> debe incluir CbtesAsoc (tipo 1, pto 4, nro 100)
        let nc_id = bd.con_conexion(|conn| encolar_nota_credito_devolucion(conn, did, vid))?;
        let emitidos_2 = bd.con_conexion(|conn| {
            procesar_cola_arca_con_transporte(conn, &dir, &mock, Some(nc_id))
        })?;
        assert_eq!(emitidos_2, 0);

        let calls2 = mock.llamadas();
        let soap_nc = &calls2[5].cuerpo;
        assert!(soap_nc.contains("<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>1</ar:Tipo><ar:PtoVta>4</ar:PtoVta><ar:Nro>100</ar:Nro></ar:CbteAsoc></ar:CbtesAsoc>"));

        let item_nc = bd.con_conexion(|conn| super::wsfe::obtener_item_cola_arca(conn, nc_id))?;
        assert_eq!(item_nc.estado, "error");
        assert!(item_nc.error_ultimo.contains("10246"));
        assert!(item_nc.proximo_reintento_en.is_some());

        let lista = bd.con_conexion(|conn| listar_cola_arca(conn, 10))?;
        assert_eq!(lista.len(), 2);

        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    #[test]
    fn qr_arca_geometria_emvco_y_mercadopago_mock() -> TestRes {
        assert_eq!(centavos_a_decimal_arca(123_450), "1234.50");
        let url = generar_url_qr_arca(&DatosQrArca {
            ver: 1,
            fecha: "2026-12-27".to_string(),
            cuit: 20_111_111_112,
            pto_vta: 1,
            tipo_cmp: 11,
            nro_cmp: 42,
            importe_centavos: 123_450,
            moneda: "PES".to_string(),
            ctz: 1,
            tipo_doc_rec: 99,
            nro_doc_rec: 0,
            tipo_cod_aut: "E".to_string(),
            cod_aut: 74_000_000_000_001,
        })?;
        let geom = generar_qr_svg_geometria(&url)?;
        assert!(geom.size > 20);
        assert!(!geom.rects.is_empty());

        // Transferencias 3.0 EMVCo: CRC-16, normalización ASCII y rechazo de CBU inválido
        assert_eq!(crc16_ccitt_false(b"123456789"), 0x29B1);
        assert_eq!(normalizar_ascii_emvco("Ñandú Córdoba", 25), "Nandu Cordoba");

        let cfg_malo = ConfigCobroDigital {
            qr_habilitado: true,
            cuit_comercio: "20-11111111-2".to_string(),
            cbu_cvu: "0000003100010000000019".to_string(), // DV2 inválido (es 6)
            nombre_comercio_qr: "Ñandú".to_string(),
            ciudad_qr: "Córdoba".to_string(),
            ..ConfigCobroDigital::default()
        };
        assert!(generar_qr_cobro_con_geometria(&cfg_malo, 150_000, "T-1").is_err());

        let cfg_ok = ConfigCobroDigital {
            cbu_cvu: "0000003100010000000016".to_string(), // CVU válido
            ..cfg_malo
        };
        let qr = generar_qr_cobro_con_geometria(&cfg_ok, 150_000, "TICKET-1")?;
        assert!(qr.payload.contains("ar.com.coelsa"));
        assert!(qr.payload.contains("5303032"));
        assert!(qr.payload.contains("54071500.00"));
        assert!(qr.payload.contains("5905Nandu"));
        assert!(qr.payload.contains("6007Cordoba"));
        assert!(qr.qr_geometria.size > 20);

        // Mercado Pago con TransporteMock (nunca expone el token!)
        let dir = temp_dir_unico("mp");
        let bd = BaseDatos::en_memoria()?;
        let cfg_t = bd.con_conexion(|conn| {
            super::cobros_digitales::guardar_config_cobro_digital(
                conn,
                &ConfigCobroDigital {
                    mp_habilitado: true,
                    mp_pos_external_id: "CAJA1".to_string(),
                    mp_point_device_id: "PAX_A910__SMARTPOS1".to_string(),
                    mp_sandbox: true,
                    ..cfg_ok
                },
            )?;
            guardar_token_mercadopago(conn, &dir, "TEST-ACCESS-TOKEN-SECRETO-123")
        })?;
        assert!(cfg_t.mp_token_configurado);
        let cfg_json = serde_json::to_string(&cfg_t)?;
        assert!(!cfg_json.contains("SECRETO"));

        let mock_mp = TransporteMock::con_respuestas(vec![
            RespuestaHttp {
                status: 201,
                cuerpo: r#"{"id":"ORD-1","status":"created","type_response":{"qr_data":"000201MPQRDATA"}}"#.to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: r#"{"id":"ORD-1","status":"processed"}"#.to_string(),
            },
            RespuestaHttp {
                status: 201,
                cuerpo: r#"{"id":"PI-1","state":"OPEN"}"#.to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: r#"{"id":"PI-1","state":"CANCELED"}"#.to_string(),
            },
        ]);

        let orden = bd.con_conexion(|conn| {
            crear_orden_mercadopago_qr(conn, &dir, &mock_mp, 150_050, "REF-QR", "Ticket", None)
        })?;
        assert_eq!(orden.estado, "pendiente");
        assert!(orden.qr_geometria.is_some());
        assert!(mock_mp.llamadas()[0].cuerpo.contains("\"1500.50\""));

        let orden_ok =
            bd.con_conexion(|conn| consultar_estado_cobro_digital(conn, &dir, &mock_mp, orden.id))?;
        assert_eq!(orden_ok.estado, "aprobado");

        let point = bd.con_conexion(|conn| {
            crear_intencion_mercadopago_point(
                conn, &dir, &mock_mp, 150_050, "REF-PT", "Point", None,
            )
        })?;
        assert!(mock_mp.llamadas()[2].cuerpo.contains("150050"));

        let point_canc =
            bd.con_conexion(|conn| cancelar_cobro_digital(conn, &dir, &mock_mp, point.id))?;
        assert_eq!(point_canc.estado, "cancelado");

        let hist = bd.con_conexion(|conn| listar_cobros_digitales(conn, 10))?;
        assert_eq!(hist.len(), 2);

        let sin_tok = bd.con_conexion(|conn| eliminar_token_mercadopago(conn, &dir))?;
        assert!(!sin_tok.mp_token_configurado);

        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    #[test]
    fn bloquea_procesar_cola_arca_sin_certificados_o_cuit() -> TestRes {
        let dir = temp_dir_unico("nocerts");
        let bd = BaseDatos::en_memoria()?;
        let mock = TransporteMock::default();
        bd.con_conexion(|conn| {
            guardar_config_arca(
                conn,
                &ConfigArca {
                    habilitado: true,
                    ambiente: "produccion".to_string(),
                    cuit_emisor: "20-11111111-2".to_string(),
                    razon_social: "Mostrador Prod".to_string(),
                    punto_venta: 1,
                    condicion_iva: "monotributo".to_string(),
                    inicio_actividades: "2025-01-01".to_string(),
                    certificado_cargado: false,
                    clave_cargada: false,
                    emitir_nc_automatica: true,
                    emision_automatica: false,
                    cert_vencimiento: String::new(),
                    cert_subject: String::new(),
                },
            )?;
            let err = procesar_cola_arca_con_transporte(conn, &dir, &mock, None)
                .err()
                .ok_or_else(|| {
                    crate::error::ErrorMostrador::Validacion(
                        "Se esperaba error de certificado.".to_string(),
                    )
                })?;
            assert!(err.to_string().contains("certificado"));
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn certificados_rechaza_path_traversal() {
        let dir = std::env::temp_dir().join("mostrador_certs_traversal_test");
        let pem = "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----";
        assert!(
            super::certificados::guardar_credencial_pem(&dir, "../evil.pem", pem, false).is_err()
        );
        assert!(
            super::certificados::guardar_credencial_pem(&dir, "sub\\evil.pem", pem, false).is_err()
        );
        assert!(super::certificados::guardar_credencial_pem(&dir, "", pem, false).is_err());
    }

    #[test]
    fn fe_comp_consultar_distingue_602_r_de_http500_y_usa_cbte_fch_real() -> TestRes {
        use super::wsfe::{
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
        let ta = super::wsaa::TicketAccesoWsaa {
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
        use super::wsfe::{
            construir_soap_fecae, parsear_respuesta_fecae, parsear_ultimo_autorizado,
            AlicuotaIvaWsfe, SolicitudFecae,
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
        use super::wsfe::{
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
        let ta = super::wsaa::TicketAccesoWsaa {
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
            super::wsaa::guardar_ta_cache(conn, &dir, &ta)?;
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
        use super::transporte::{leer_cuerpo_acotado, validar_url_json_mp, validar_url_soap_arca};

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
        use super::mercadopago::mapear_estado_mp_json;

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
            super::cobros_digitales::guardar_config_cobro_digital(
                conn,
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
}
