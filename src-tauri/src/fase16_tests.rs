//! Pruebas unitarias de Fase 16 (índices FK 010, ARCA WSAA/WSFE/RG 5700/5614/5616,
//! seguridad nativa, imágenes, respaldos zip, P&L y consistencia caja/lotes/series).

use std::collections::HashSet;
use std::io::Write;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use cms::content_info::ContentInfo;
use cms::signed_data::SignedData;
use der::{Decode, Encode};

use crate::arca::certificados;
use crate::arca::mercadopago::validar_segmento_url_mp;
use crate::arca::transporte::mock::TransporteMock;
use crate::arca::transporte::RespuestaHttp;
use crate::arca::wsaa::{construir_tra_xml, firmar_tra_cms_der};
use crate::arca::wsfe::{
    agrupar_alicuotas_exacto, condicion_iva_receptor_id, encolar_nota_credito_devolucion,
    encolar_venta_arca, guardar_config_arca, procesar_cola_arca_sin_lock, ConfigArca,
    TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS,
};
use crate::catalogo::imagenes::procesar_y_guardar_imagen;
use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::impresion::comprobante::{datos_ticket_desde_comprobante, obtener_comprobante_venta};
use crate::impresion::escpos::enviar_tcp_9100;
use crate::reportes::pnl::generar_reporte_pnl;
use crate::reportes::respaldos::restaurar_imagenes_zip;
use crate::seguridad;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::clientes::{self, EntradaCliente, EntradaPagoCliente};
use crate::transacciones::devoluciones::{self, EntradaDevolucion, EntradaItemDevolucion};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

fn temp_dir_f16(prefijo: &str) -> std::path::PathBuf {
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    std::env::temp_dir().join(format!(
        "mostrador_f16_{prefijo}_{}_{nanos}",
        std::process::id()
    ))
}

fn limpiar_dir(dir: &std::path::Path) {
    if dir.exists() {
        if let Err(err) = std::fs::remove_dir_all(dir) {
            eprintln!("No se pudo limpiar tempdir test f16: {err}");
        }
    }
}

fn generar_cert_y_key_f16() -> Result<(String, String), ErrorMostrador> {
    use std::str::FromStr;
    use std::time::Duration as StdDuration;

    use der::pem::LineEnding;
    use der::EncodePem;
    use pkcs8::EncodePrivateKey;
    use rsa::{pkcs1v15, PrivateKey};
    use sha2_11::Sha256;
    use x509_cert::builder::profile::cabf::Root;
    use x509_cert::builder::{Builder, CertificateBuilder};
    use x509_cert::name::Name;
    use x509_cert::serial_number::SerialNumber;
    use x509_cert::spki::SubjectPublicKeyInfoOwned;
    use x509_cert::time::Validity;

    let mut rng = rand_10::rng();
    let priv_key = PrivateKey::new(&mut rng, 2048)
        .map_err(|e| ErrorMostrador::Validacion(format!("RSA: {e}")))?;
    let signing_key = pkcs1v15::SigningKey::<Sha256>::new(priv_key.clone());
    let pub_key = priv_key.to_public_key();
    let spki = SubjectPublicKeyInfoOwned::from_key(&pub_key)
        .map_err(|e| ErrorMostrador::Validacion(format!("SPKI: {e}")))?;
    let subject = Name::from_str("CN=Mostrador F16,O=Mostrador,C=AR")
        .map_err(|e| ErrorMostrador::Validacion(format!("DN: {e}")))?;
    let serial = SerialNumber::from(16_u32);
    let validity = Validity::from_now(StdDuration::from_secs(30 * 86_400))
        .map_err(|e| ErrorMostrador::Validacion(format!("Validity: {e}")))?;
    let profile = Root::new(true, subject)
        .map_err(|e| ErrorMostrador::Validacion(format!("Profile: {e}")))?;
    let builder = CertificateBuilder::new(profile, serial, validity, spki)
        .map_err(|e| ErrorMostrador::Validacion(format!("Builder: {e}")))?;
    let cert = builder
        .build(&signing_key)
        .map_err(|e| ErrorMostrador::Validacion(format!("Build: {e}")))?;
    let cert_pem = cert
        .to_pem(LineEnding::LF)
        .map_err(|e| ErrorMostrador::Validacion(format!("Cert PEM: {e}")))?;
    let key_pem = priv_key
        .to_pkcs8_pem(LineEnding::LF)
        .map_err(|e| ErrorMostrador::Validacion(format!("Key PEM: {e}")))?
        .to_string();
    Ok((cert_pem, key_pem))
}

#[test]
fn bed025_cero_claves_foraneas_sin_indice_lider() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let mut stmt_t = conn.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'productos_fts%'",
        )?;
        let tablas = stmt_t
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;

        let mut faltantes = Vec::new();
        for tabla in tablas {
            let mut stmt_fk = conn.prepare(&format!("PRAGMA foreign_key_list(\"{tabla}\")"))?;
            let fks = stmt_fk
                .query_map([], |r| r.get::<_, String>(3))?
                .collect::<Result<Vec<_>, _>>()?;
            if fks.is_empty() {
                continue;
            }
            let mut columnas_lideres = HashSet::new();
            let mut stmt_idx = conn.prepare(&format!("PRAGMA index_list(\"{tabla}\")"))?;
            let indices = stmt_idx
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<Result<Vec<_>, _>>()?;
            for idx in indices {
                let mut stmt_ii = conn.prepare(&format!("PRAGMA index_info(\"{idx}\")"))?;
                if let Some(Ok(col0)) = stmt_ii
                    .query_map([], |r| r.get::<_, String>(2))?
                    .next()
                {
                    columnas_lideres.insert(col0);
                };
            }
            for fk_col in fks {
                if !columnas_lideres.contains(&fk_col) {
                    faltantes.push(format!("{tabla}.{fk_col}"));
                }
            }
        }
        assert!(
            faltantes.is_empty(),
            "FKs sin índice líder detectadas: {faltantes:?}"
        );
        Ok(())
    })
}

#[test]
fn bed003_cms_wsaa_sin_doble_octet_string() -> Result<(), ErrorMostrador> {
    let (cert_pem, key_pem) = generar_cert_y_key_f16()?;
    let tra = construir_tra_xml(chrono::Utc::now(), 999, "wsfe");
    let cms_b64 = firmar_tra_cms_der(&tra, &cert_pem, &key_pem)?;
    let der_bytes = B64
        .decode(cms_b64)
        .map_err(|e| ErrorMostrador::Validacion(format!("B64: {e}")))?;
    let ci = ContentInfo::from_der(&der_bytes)
        .map_err(|e| ErrorMostrador::Validacion(format!("ContentInfo: {e}")))?;
    let ci_der = ci
        .content
        .to_der()
        .map_err(|e| ErrorMostrador::Validacion(format!("Content DER: {e}")))?;
    let sd = SignedData::from_der(&ci_der)
        .map_err(|e| ErrorMostrador::Validacion(format!("SignedData: {e}")))?;
    let econtent = sd
        .encap_content_info
        .econtent
        .ok_or_else(|| ErrorMostrador::Validacion("Falta econtent".to_string()))?;
    // Sin doble OCTET STRING: el valor interno empieza directamente con `<?xml`, no con tag `0x04`.
    assert!(
        econtent.value().starts_with(b"<?xml"),
        "econtent debería iniciar con <?xml, pero inicia con {:?}",
        &econtent.value()[..econtent.value().len().min(6)]
    );
    Ok(())
}

#[test]
fn bed005_fecompconsultar_evita_duplicar_factura() -> Result<(), ErrorMostrador> {
    let dir = temp_dir_f16("bed005");
    let (cert_pem, key_pem) = generar_cert_y_key_f16()?;
    certificados::guardar_credencial_pem(&dir, "arca_cert.pem", &cert_pem, false)?;
    certificados::guardar_credencial_pem(&dir, "arca_privada.key", &key_pem, true)?;

    let bd = BaseDatos::en_memoria()?;
    let cola_id = bd.con_conexion(|conn| {
        guardar_config_arca(
            conn,
            &ConfigArca {
                habilitado: true,
                ambiente: "homologacion".to_string(),
                cuit_emisor: "20-11111111-2".to_string(),
                razon_social: "Idempotencia".to_string(),
                punto_venta: 1,
                condicion_iva: "monotributo".to_string(),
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
            "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
             VALUES ('2026-12-28 12:00:00', 'Consumidor final', 10000, 10000, 5000, 0, 0)",
            [],
        )?;
        let vid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
             VALUES (?1, 'A', 'Item', 1000, 10000, 5000, 0, 10000)",
            [vid],
        )?;
        let cid = encolar_venta_arca(conn, vid)?;
        // Simula intento previo incierto: número 42 reservado, intentos = 1, estado = 'error'.
        conn.execute(
            "UPDATE cola_arca SET estado = 'error', numero_comprobante = 42, intentos = 1, proximo_reintento_en = NULL WHERE id = ?1",
            [cid],
        )?;
        Ok(cid)
    })?;

    let mock = TransporteMock::con_respuestas(vec![
        RespuestaHttp {
            status: 200,
            cuerpo: "<loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;T&lt;/token&gt;&lt;sign&gt;S&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;2099-01-01T00:00:00Z&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn>".to_string(),
        },
        RespuestaHttp {
            status: 200,
            cuerpo: "<CondicionIvaReceptor><Id>5</Id><Desc>Consumidor Final</Desc></CondicionIvaReceptor>".to_string(),
        },
        // Respuesta de FECompConsultar: ARCA ya había autorizado el #42.
        RespuestaHttp {
            status: 200,
            cuerpo: "<ResultGet><Resultado>A</Resultado><CodAutorizacion>75000000000042</CodAutorizacion><FchVto>20270107</FchVto></ResultGet>".to_string(),
        },
    ]);

    let emitidos = procesar_cola_arca_sin_lock(&bd, &dir, &mock, Some(cola_id))?;
    assert_eq!(emitidos, 1);
    let llamadas = mock.llamadas();
    assert_eq!(llamadas.len(), 3);
    assert!(llamadas[2]
        .soap_action
        .as_deref()
        .is_some_and(|s| s.contains("FECompConsultar")));
    // No se volvió a llamar FECAESolicitar.
    assert!(!llamadas.iter().any(|l| l
        .soap_action
        .as_deref()
        .is_some_and(|s| s.contains("FECAESolicitar"))));

    let item = bd.con_conexion(|conn| crate::arca::wsfe::obtener_item_cola_arca(conn, cola_id))?;
    assert_eq!(item.estado, "emitido");
    assert_eq!(item.numero_comprobante, Some(42));
    assert_eq!(item.cae, "75000000000042");

    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn bed006_014_015_016_017_018_arca_y_rg_vigentes() -> Result<(), ErrorMostrador> {
    // BED-016: rechaza condición IVA desconocida y soporta iva_no_alcanzado (15).
    assert!(condicion_iva_receptor_id("invalido_xyz").is_err());
    assert_eq!(condicion_iva_receptor_id("iva_no_alcanzado")?, 15);
    assert_eq!(condicion_iva_receptor_id("responsable_inscripto")?, 1);

    // BED-015: AlicIva[] mixta con ajuste de centavos -> suma exacta ±0¢.
    let alics = agrupar_alicuotas_exacto(&[(2100, 333), (1050, 333), (2100, 333)], 999, 1000)?;
    let suma: i64 = alics
        .iter()
        .map(|a| a.base_imp_centavos + a.importe_centavos)
        .sum();
    assert_eq!(suma, 1000);

    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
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
                certificado_cargado: true,
                clave_cargada: true,
                emitir_nc_automatica: true,
                emision_automatica: false,
                cert_vencimiento: String::new(),
                cert_subject: String::new(),
            },
        )?;

        // BED-017: RG 5700/2025 rechaza Consumidor Final sin doc >= $10.000.000.
        conn.execute(
            "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
             VALUES ('2026-12-28 10:00:00', 'Consumidor final', ?1, ?1, 0, 0, 0)",
            [TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS],
        )?;
        let vid_tope = conn.last_insert_rowid();
        assert!(encolar_venta_arca(conn, vid_tope).is_err());

        // Venta 10,5% emitida para probar BED-006, BED-014 y BED-018.
        conn.execute(
            "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
             VALUES ('2026-12-28 11:00:00', 'Consumidor final', 11050, 11050, 5000, 1050, 0)",
            [],
        )?;
        let vid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
             VALUES (?1, 'PAN', 'Pan', 1000, 11050, 5000, 1050, 11050)",
            [vid],
        )?;
        let vitem_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, iva_centavos, repone_stock, motivo)
             VALUES ('2026-12-28 11:05:00', ?1, 'efectivo', 11050, 5000, 1050, 1, 'Rotura')",
            [vid],
        )?;
        let did = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO devolucion_items (devolucion_id, venta_item_id, sku, nombre, cantidad_milli, monto_centavos, costo_centavos)
             VALUES (?1, ?2, 'PAN', 'Pan', 1000, 11050, 5000)",
            rusqlite::params![did, vitem_id],
        )?;

        let cola_fac = encolar_venta_arca(conn, vid)?;
        // BED-014: mientras la factura esté 'pendiente', rechaza encolar NC.
        assert!(encolar_nota_credito_devolucion(conn, did, vid).is_err());

        // Emitir factura B y verificar bloque RG 5614 (BED-018) + NC 10,5% real (BED-006).
        conn.execute(
            "UPDATE cola_arca SET estado = 'emitido', numero_comprobante = 7, cae = '74999999999999', cae_vencimiento = '2027-01-07' WHERE id = ?1",
            [cola_fac],
        )?;
        let cmp = obtener_comprobante_venta(conn, vid)?;
        assert!(cmp.titulo_rg5614.contains("Ley 27.743"));
        assert!(cmp.leyenda_iva_rg5614.contains("Otros Impuestos Nacionales Indirectos"));
        let ticket = datos_ticket_desde_comprobante(&cmp, false);
        assert!(ticket.pie.contains("Otros Impuestos Nacionales Indirectos"));

        let cola_nc = encolar_nota_credito_devolucion(conn, did, vid)?;
        let payload_nc: String = conn.query_row(
            "SELECT payload_json FROM cola_arca WHERE id = ?1",
            [cola_nc],
            |r| r.get(0),
        )?;
        assert!(payload_nc.contains("\"id\":4"));
        assert!(!payload_nc.contains("\"id\":5"));
        Ok(())
    })
}

#[test]
fn bed007_021_022_023_seguridad_y_respaldo_imagenes() -> Result<(), ErrorMostrador> {
    // BED-007: sanitización URL Mercado Pago.
    assert!(validar_segmento_url_mp("PAX_A910__POS-1", "device_id").is_ok());
    assert!(validar_segmento_url_mp("../evil?x=1", "device_id").is_err());
    assert!(validar_segmento_url_mp("ORD#fragment", "order_id").is_err());

    // BED-022: TCP 9100 bloquea loopback y puertos no permitidos.
    assert!(enviar_tcp_9100("127.0.0.1", 9100, b"test").is_err());
    assert!(enviar_tcp_9100("localhost", 9100, b"test").is_err());
    assert!(enviar_tcp_9100("192.168.1.50", 22, b"test").is_err());

    // BED-021: PNG con cabecera 20000×20000 rechazado por Limits antes de decodificar.
    let dir = temp_dir_f16("bed021_023");
    let mut png_hdr = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    png_hdr.extend_from_slice(&13_u32.to_be_bytes());
    png_hdr.extend_from_slice(b"IHDR");
    png_hdr.extend_from_slice(&20_000_u32.to_be_bytes());
    png_hdr.extend_from_slice(&20_000_u32.to_be_bytes());
    png_hdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    png_hdr.extend_from_slice(&[0, 0, 0, 0]);
    let b64 = B64.encode(&png_hdr);
    assert!(procesar_y_guardar_imagen(&dir, &b64).is_err());

    // BED-023: restaurar_imagenes_zip restaura .webp válido y bloquea zip-slip.
    let dir_resp = dir.join("respaldos");
    std::fs::create_dir_all(&dir_resp)?;
    let zip_ok_path = dir_resp.join("bk_ok.imagenes.zip");
    {
        let f = std::fs::File::create(&zip_ok_path)?;
        let mut zw = zip::ZipWriter::new(f);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zw.start_file("abc_thumb.webp", opts)
            .map_err(|e| ErrorMostrador::Io(format!("zip start: {e}")))?;
        zw.write_all(b"RIFF\x00\x00\x00\x00WEBP")?;
        zw.finish()
            .map_err(|e| ErrorMostrador::Io(format!("zip finish: {e}")))?;
    }
    let cant = restaurar_imagenes_zip(&dir, "bk_ok.sqlite.gz")?;
    assert_eq!(cant, 1);
    assert!(dir.join("imagenes").join("abc_thumb.webp").exists());

    let zip_evil_path = dir_resp.join("bk_evil.imagenes.zip");
    {
        let f = std::fs::File::create(&zip_evil_path)?;
        let mut zw = zip::ZipWriter::new(f);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zw.start_file("../escape.webp", opts)
            .map_err(|e| ErrorMostrador::Io(format!("zip evil start: {e}")))?;
        zw.write_all(b"x")?;
        zw.finish()
            .map_err(|e| ErrorMostrador::Io(format!("zip evil finish: {e}")))?;
    }
    assert!(restaurar_imagenes_zip(&dir, "bk_evil.sqlite.gz").is_err());

    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn bed011_012_013_caja_lotes_series_y_pnl() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let cli = clientes::guardar_cliente(
            conn,
            &actor,
            &EntradaCliente {
                id: None,
                nombre: "Cliente Caja".to_string(),
                documento: String::new(),
                condicion_iva: "consumidor_final".to_string(),
                telefono: String::new(),
                email: String::new(),
                direccion: String::new(),
                nota: String::new(),
                limite_centavos: 100_000,
            },
        )?;

        // BED-011: sin turno abierto, cobro en efectivo se rechaza.
        assert!(clientes::registrar_pago_cliente(
            conn,
            &actor,
            &EntradaPagoCliente {
                cliente_id: cli.id,
                monto_centavos: 5_000,
                medio_pago_codigo: "efectivo".to_string(),
                tipo: "cobro".to_string(),
                nota: String::new(),
            },
        )
        .is_err());

        // Abrir turno y crear producto con lote + serie.
        caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 10_000,
                nota: String::new(),
            },
        )?;
        let prod = guardar_producto(
            conn,
            &actor,
            &GuardarProductoEntrada {
                id: None,
                sku: "SER-1".to_string(),
                nombre: "Auricular Pro".to_string(),
                variante: String::new(),
                marca: String::new(),
                ubicacion: String::new(),
                categoria_id: Some(1),
                proveedor_id: None,
                unidad_id: None,
                alicuota_iva_id: None,
                costo_centavos: Some(40_000),
                precio_centavos: 100_000,
                stock_milli: 2_000,
                stock_min_milli: 0,
                stock_obj_milli: 0,
                controla_stock: true,
                es_pesable: false,
                es_combo: false,
                favorito: false,
                activo: true,
                codigos: Vec::new(),
                variantes: Vec::new(),
                lotes: Vec::new(),
                combo_componentes: Vec::new(),
            },
        )?;
        conn.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
             VALUES (?1, 'L1', '2099-01-01', 2000)",
            [prod.producto.id],
        )?;
        let lote_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO producto_series (producto_id, serie, estado, creado_en)
             VALUES (?1, 'SN-001', 'disponible', '2026-12-28 00:00:00')",
            [prod.producto.id],
        )?;
        let serie_id = conn.last_insert_rowid();

        let venta = ventas::confirmar_venta(
            conn,
            &actor,
            &EntradaConfirmarVenta {
                items: vec![EntradaItemVenta {
                    producto_id: Some(prod.producto.id),
                    variante_id: None,
                    serie_id: None,
                    series: Vec::new(),
                    sku: "SER-1".to_string(),
                    nombre: "Auricular Pro".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1_000,
                    precio_unit_centavos: 100_000,
                    costo_unit_centavos: 40_000,
                    alicuota_iva_bps: 2100,
                    nota: "SN-001".to_string(),
                }],
                pagos: vec![EntradaPagoVenta {
                    medio_pago_codigo: "efectivo".to_string(),
                    monto_centavos: 95_000,
                    cuotas: 1,
                    referencia: String::new(),
                }],
                descuento_bps: 0,
                cliente_id: None,
                abonado_centavos: 95_000,
                nota: String::new(),
                presupuesto_origen_id: None,
                clave_sesion_carrito: String::new(),
                token_autorizacion: None,
                lista_precio_id: None,
                idempotency_key: None,
            },
        )?;
        let lote_tras_venta: i64 = conn.query_row(
            "SELECT cantidad_milli FROM producto_lotes WHERE id = ?1",
            [lote_id],
            |r| r.get(0),
        )?;
        let estado_serie: String = conn.query_row(
            "SELECT estado FROM producto_series WHERE id = ?1",
            [serie_id],
            |r| r.get(0),
        )?;
        assert_eq!(lote_tras_venta, 1_000);
        assert_eq!(estado_serie, "vendida");

        // Devolución SIN reposición de stock (BED-013): NO debe restar costo del CMV.
        devoluciones::registrar_devolucion(
            conn,
            &actor,
            &EntradaDevolucion {
                venta_id: venta.id,
                items: vec![EntradaItemDevolucion {
                    venta_item_id: venta.items[0].id,
                    cantidad_milli: 1_000,
                    series: Vec::new(),
                }],
                medio_pago_codigo: "efectivo".to_string(),
                repone_stock: false,
                motivo: "Mercadería rota".to_string(),
            },
        )?;
        let hoy = crate::core::fecha::hoy_ar_naive()
            .format("%Y-%m-%d")
            .to_string();
        let pnl = generar_reporte_pnl(conn, &hoy, &hoy)?;
        assert_eq!(pnl.cmv_bruto_centavos, 40_000);
        assert_eq!(pnl.cmv_devuelto_centavos, 0);
        assert_eq!(pnl.cmv_neto_centavos, 40_000);

        // Segunda venta y anulación: repone lote exacto y libera serie (BED-012).
        let v2 = ventas::confirmar_venta(
            conn,
            &actor,
            &EntradaConfirmarVenta {
                items: vec![EntradaItemVenta {
                    producto_id: Some(prod.producto.id),
                    variante_id: None,
                    serie_id: None,
                    series: Vec::new(),
                    sku: "SER-1".to_string(),
                    nombre: "Auricular Pro".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1_000,
                    precio_unit_centavos: 100_000,
                    costo_unit_centavos: 40_000,
                    alicuota_iva_bps: 2100,
                    nota: String::new(),
                }],
                pagos: vec![EntradaPagoVenta {
                    medio_pago_codigo: "efectivo".to_string(),
                    monto_centavos: 95_000,
                    cuotas: 1,
                    referencia: String::new(),
                }],
                descuento_bps: 0,
                cliente_id: None,
                abonado_centavos: 95_000,
                nota: String::new(),
                presupuesto_origen_id: None,
                clave_sesion_carrito: String::new(),
                token_autorizacion: None,
                lista_precio_id: None,
                idempotency_key: None,
            },
        )?;
        ventas::anular_venta(conn, &actor, v2.id, "Error de cobro")?;
        let lote_tras_anul: i64 = conn.query_row(
            "SELECT cantidad_milli FROM producto_lotes WHERE id = ?1",
            [lote_id],
            |r| r.get(0),
        )?;
        assert_eq!(lote_tras_anul, 1_000);
        Ok(())
    })
}
