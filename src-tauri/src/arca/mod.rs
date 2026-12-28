//! Módulo de facturación electrónica ARCA/AFIP (ex-AFIP) y cobros digitales QR/MP (Fase 5).

pub mod certificados;
pub mod cobros_digitales;
pub mod wsaa;
pub mod wsfe;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};

    use super::cobros_digitales::{
        crc16_ccitt_false, generar_payload_qr_cobro, ConfigCobroDigital,
    };
    use super::wsaa::{construir_tra_xml, parsear_respuesta_wsaa};
    use super::wsfe::{
        centavos_a_decimal_arca, determinar_tipo_comprobante, encolar_nota_credito_devolucion,
        encolar_venta_arca, generar_url_qr_arca, guardar_config_arca, listar_cola_arca,
        procesar_cola_arca, ConfigArca, DatosQrArca,
    };
    use crate::db::BaseDatos;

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
    }

    #[test]
    fn genera_qr_arca_y_parsea_wsaa() {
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
        })
        .unwrap();
        let b64 = url
            .strip_prefix("https://www.arca.gob.ar/fe/qr/?p=")
            .unwrap();
        let json = String::from_utf8(BASE64_STD.decode(b64).unwrap()).unwrap();
        assert!(json.contains("\"ptoVta\":1"));
        assert!(json.contains("\"tipoCmp\":11"));
        assert!(json.contains("\"importe\":1234.50"));

        let tra = construir_tra_xml(chrono::Utc::now(), 99, "wsfe");
        assert!(tra.contains("<service>wsfe</service>"));
        let ta = parsear_respuesta_wsaa(
            "<loginTicketResponse><credentials><token>TOK</token><sign>SIG</sign></credentials><header><expirationTime>2099-01-01T00:00:00Z</expirationTime></header></loginTicketResponse>",
            "homologacion",
        )
        .unwrap();
        assert_eq!(ta.token, "TOK");
        assert_eq!(ta.sign, "SIG");
    }

    #[test]
    fn encola_emite_y_genera_nc_y_qr_emvco() {
        let bd = BaseDatos::en_memoria().unwrap();
        bd.con_conexion(|conn| {
            guardar_config_arca(
                conn,
                &ConfigArca {
                    habilitado: true,
                    ambiente: "homologacion".to_string(),
                    cuit_emisor: String::new(),
                    razon_social: "Mostrador Demo".to_string(),
                    punto_venta: 2,
                    condicion_iva: "monotributo".to_string(),
                    inicio_actividades: "2025-01-01".to_string(),
                    certificado_cargado: false,
                    clave_cargada: false,
                    emitir_nc_automatica: true,
                },
            )?;
            conn.execute(
                "INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                 VALUES ('2026-12-27 12:00:00', 50000, 50000, 30000, 0, 0)",
                [],
            )?;
            let vid = conn.last_insert_rowid();
            let _cola_id = encolar_venta_arca(conn, vid)?;

            conn.execute(
                "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, iva_centavos, motivo)
                 VALUES ('2026-12-27 12:05:00', ?1, 'efectivo', 10000, 6000, 0, 'Devolución')",
                [vid],
            )?;
            let did = conn.last_insert_rowid();
            let _nc_id = encolar_nota_credito_devolucion(conn, did, vid)?;

            let proc_n = procesar_cola_arca(conn)?;
            assert_eq!(proc_n, 2);
            let cola = listar_cola_arca(conn, 10)?;
            assert_eq!(cola.len(), 2);
            assert!(cola.iter().all(|c| c.estado == "emitido" && c.qr_payload.contains("arca.gob.ar")));
            Ok(())
        })
        .unwrap();

        // Vector estándar CRC-16/CCITT-FALSE ("123456789" -> 0x29B1)
        assert_eq!(crc16_ccitt_false(b"123456789"), 0x29B1);
        let qr = generar_payload_qr_cobro(
            &ConfigCobroDigital {
                qr_habilitado: true,
                alias_cbu: "mostrador.demo.mp".to_string(),
                nombre_comercio_qr: "Mostrador".to_string(),
                ciudad_qr: "Buenos Aires".to_string(),
                ..ConfigCobroDigital::default()
            },
            150_000,
            "TICKET-1",
        )
        .unwrap();
        assert!(qr.contains("5303032")); // ARS
        assert!(qr.contains("54071500.00"));
        assert!(qr.len() > 40);
    }

    #[test]
    fn bloquea_procesar_cola_arca_en_produccion_sin_fabricar_cae() {
        let bd = BaseDatos::en_memoria().unwrap();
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
                },
            )?;
            conn.execute(
                "INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
                 VALUES ('2026-12-28 10:00:00', 25000, 25000, 15000, 0, 0)",
                [],
            )?;
            let vid = conn.last_insert_rowid();
            let _cola_id = encolar_venta_arca(conn, vid)?;

            // Sin certificados: debe rechazar sin emitir CAE ficticio
            let err_sin = procesar_cola_arca(conn).unwrap_err();
            assert!(err_sin.to_string().contains("producción"));

            // Incluso con certificado y clave cargados: debe seguir rechazando hasta Fase 10
            conn.execute(
                "UPDATE arca_config SET ruta_certificado_pem = 'C:/fake/cert.pem', ruta_clave_privada_pem = 'C:/fake/key.pem' WHERE id = 1",
                [],
            )?;
            let err_con = procesar_cola_arca(conn).unwrap_err();
            assert!(err_con.to_string().contains("producción"));
            assert!(err_con.to_string().contains("Fase 10"));

            let cola = listar_cola_arca(conn, 10)?;
            assert_eq!(cola.len(), 1);
            assert_eq!(cola[0].estado, "pendiente");
            assert!(cola[0].cae.is_empty());
            assert!(cola[0].numero_comprobante.is_none());

            // BE-18: al anular la venta pendiente se cancela en cola_arca
            super::wsfe::cancelar_o_nc_venta_anulada(conn, vid)?;
            let cola2 = listar_cola_arca(conn, 10)?;
            assert_eq!(cola2[0].estado, "anulado");
            Ok(())
        })
        .unwrap();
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
}
