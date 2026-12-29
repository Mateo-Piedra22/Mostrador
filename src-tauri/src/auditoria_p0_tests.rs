//! Pruebas de regresión del Bloque P0 de la auditoría v0.8.0
//! (A1, A2, A4, M1, M2, M3 y M6).

use chrono::{Duration as ChronoDuration, Utc};
use rusqlite::{params, Connection};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::arca::mercadopago::validar_token_ambiente_mp;
use crate::arca::wsfe::{
    codigo_alicuota_arca, construir_soap_fecae, encolar_nota_credito_devolucion, AlicuotaIvaWsfe,
    SolicitudFecae,
};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::escaner::servidor::{
    construir_router_bootstrap_prueba, instalar_sesion_prueba, GestorEscanerMovil,
};
use crate::escaner::ModoEscanerMovil;
use crate::seguridad::ContextoSesion;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::carritos::{
    self, aparcar_carrito, descartar_espera, guardar_carrito_activo, EstadoCarrito,
};
use crate::transacciones::presupuestos::{self, EntradaPresupuesto, PresupuestoItem};
use crate::transacciones::ventas::{
    self, consumo_combo_milli, suma_controlada, EntradaConfirmarVenta, EntradaItemVenta,
    EntradaPagoVenta,
};

fn actor_base() -> ContextoSesion {
    ContextoSesion {
        usuario_id: 1,
        usuario_nombre: "Tester".to_string(),
        rol_codigo: "admin".to_string(),
        rol_nombre: "Administrador".to_string(),
        permisos: vec![
            "pos.sell".to_string(),
            "pos.discount".to_string(),
            "pos.price_override".to_string(),
            "sales.view".to_string(),
            "quotes.manage".to_string(),
            "cash.open".to_string(),
        ],
        seguridad_activa: false,
    }
}

fn crear_producto(
    conn: &Connection,
    sku: &str,
    precio: i64,
    stock: i64,
    controla_stock: bool,
) -> Result<i64, ErrorMostrador> {
    conn.execute(
        "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
         VALUES (?1, ?1, ?2, ?3, ?4, ?5, '2026-12-29 10:00:00')",
        params![
            sku,
            precio / 2,
            precio,
            stock,
            i64::from(controla_stock)
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

fn abrir_turno_base(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let actor = actor_base();
    caja::abrir_turno(
        conn,
        &actor,
        &EntradaAbrirTurno {
            fondo_inicial_centavos: 0,
            nota: String::new(),
        },
    )?;
    Ok(())
}

fn entrada_venta_simple(
    producto_id: Option<i64>,
    sku: &str,
    cantidad_milli: i64,
    precio: i64,
) -> EntradaConfirmarVenta {
    let total = i64::try_from(i128::from(precio) * i128::from(cantidad_milli) / 1000).unwrap_or(0);
    EntradaConfirmarVenta {
        items: vec![EntradaItemVenta {
            producto_id,
            variante_id: None,
            serie_id: None,
            series: Vec::new(),
            sku: sku.to_string(),
            nombre: "Producto prueba".to_string(),
            variante: String::new(),
            unidad: "u.".to_string(),
            cantidad_milli,
            precio_unit_centavos: precio,
            costo_unit_centavos: precio / 2,
            alicuota_iva_bps: 2100,
            nota: String::new(),
        }],
        pagos: vec![EntradaPagoVenta {
            medio_pago_codigo: "qr".to_string(),
            monto_centavos: total,
            cuotas: 1,
            referencia: String::new(),
        }],
        descuento_bps: 0,
        cliente_id: None,
        abonado_centavos: 0,
        nota: String::new(),
        presupuesto_origen_id: None,
        clave_sesion_carrito: String::new(),
        token_autorizacion: None,
        lista_precio_id: None,
        idempotency_key: None,
    }
}

async fn enviar_http(addr: std::net::SocketAddr, raw: &str) -> Result<String, ErrorMostrador> {
    let mut stream = TcpStream::connect(addr)
        .await
        .map_err(|e| ErrorMostrador::Io(format!("Connect TCP falló: {e}")))?;
    stream
        .write_all(raw.as_bytes())
        .await
        .map_err(|e| ErrorMostrador::Io(format!("Write TCP falló: {e}")))?;
    let mut buf = vec![0_u8; 8192];
    let n = tokio::time::timeout(std::time::Duration::from_secs(3), stream.read(&mut buf))
        .await
        .map_err(|_| ErrorMostrador::Io("Timeout esperando respuesta HTTP".to_string()))?
        .map_err(|e| ErrorMostrador::Io(format!("Read TCP falló: {e}")))?;
    Ok(String::from_utf8_lossy(&buf[..n]).to_string())
}

#[test]
fn a1_http_bootstrap_no_expone_api_ni_descarga_ca_sin_token() -> Result<(), ErrorMostrador> {
    let rt = tokio::runtime::Runtime::new()
        .map_err(|e| ErrorMostrador::Io(format!("Runtime tokio falló: {e}")))?;
    rt.block_on(async {
        let bd = BaseDatos::en_memoria()?;
        let gestor = GestorEscanerMovil::nuevo();
        instalar_sesion_prueba(
            &gestor,
            ModoEscanerMovil::PosVenta,
            Utc::now() + ChronoDuration::minutes(10),
            "tok-valido-bootstrap",
        );
        let router = construir_router_bootstrap_prueba(gestor.clone(), bd.clone()).layer(
            axum::Extension(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)),
        );
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| ErrorMostrador::Io(format!("Bind efímero falló: {e}")))?;
        let addr = listener
            .local_addr()
            .map_err(|e| ErrorMostrador::Io(format!("local_addr falló: {e}")))?;
        let (stop_tx, mut stop_rx) = tokio::sync::oneshot::channel::<()>();
        let srv = tokio::spawn(async move {
            let make_svc = router.into_make_service_with_connect_info::<std::net::SocketAddr>();
            let server = axum::serve(listener, make_svc);
            tokio::select! {
                _ = server => {}
                _ = &mut stop_rx => {}
            }
        });

        // Nunca expone el router API completo en HTTP plano.
        let resp_api = enviar_http(
            addr,
            "GET /api/estado HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(resp_api.starts_with("HTTP/1.1 404"), "API expuesta en HTTP: {resp_api}");

        let resp_api_lec = enviar_http(
            addr,
            "POST /api/lectura HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(resp_api_lec.starts_with("HTTP/1.1 404"), "Ruta lectura expuesta: {resp_api_lec}");

        // La descarga de CA sin token se rechaza explícitamente.
        let resp_ca_sin = enviar_http(
            addr,
            "GET /cert.crt HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(resp_ca_sin.starts_with("HTTP/1.1 403"), "CA descargada sin token: {resp_ca_sin}");

        // Con token de emparejamiento se descarga e incluye huella SHA-256.
        let resp_ca_ok = enviar_http(
            addr,
            "GET /cert.crt?t=tok-maestro-test HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(resp_ca_ok.starts_with("HTTP/1.1 200"), "Respuesta CA inesperada: {resp_ca_ok}");
        assert!(resp_ca_ok.to_ascii_lowercase().contains("x-mostrador-ca-sha256:"));

        // El bootstrap muestra la huella SHA-256 visible.
        let resp_home = enviar_http(
            addr,
            "GET /f HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(resp_home.starts_with("HTTP/1.1 200"));
        assert!(resp_home.contains("huella-ca"));

        let _ = stop_tx.send(());
        let _ = srv.await;
        Ok(())
    })
}

#[test]
fn a2_descartar_espera_es_atomico_y_preserva_activo() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let activo_json = serde_json::json!({
            "lineas": [{
                "linea_id": "l-activa",
                "producto_id": null,
                "sku": "ACT",
                "nombre": "Activo",
                "variante": "",
                "unidad": "u.",
                "cantidad_milli": 1000,
                "precio_unit_centavos": 1000,
                "precio_orig_centavos": 1000,
                "alicuota_iva_bps": 2100,
                "nota": ""
            }],
            "descuento_bps": 0,
            "cliente_id": null,
            "nota": "",
            "presupuesto_origen_id": null
        });
        let activo: EstadoCarrito = serde_json::from_value(activo_json)?;
        guardar_carrito_activo(conn, "caja-1", &activo)?;
        let en_espera = EstadoCarrito {
            lineas: vec![crate::transacciones::carritos::LineaCarrito {
                linea_id: "l-espera".to_string(),
                producto_id: None,
                variante_id: None,
                serie_id: None,
                serie: String::new(),
                sku: "ESP".to_string(),
                nombre: "Espera".to_string(),
                variante: String::new(),
                unidad: "u.".to_string(),
                cantidad_milli: 1000,
                precio_unit_centavos: 500,
                precio_orig_centavos: 500,
                costo_unit_centavos: None,
                alicuota_iva_bps: 2100,
                nota: String::new(),
            }],
            ..EstadoCarrito::default()
        };
        let con_espera = aparcar_carrito(conn, "caja-2", "Ticket B", &en_espera)?;
        let id_espera = con_espera
            .esperas
            .first()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta espera creada".to_string()))?
            .id;
        let tras = descartar_espera(conn, "caja-2", id_espera)?;
        assert!(tras.esperas.is_empty());
        let activo_guardado = carritos::obtener_carrito_y_esperas(conn, "caja-1")?.activo;
        assert_eq!(activo_guardado.lineas.len(), 1);
        assert_eq!(activo_guardado.lineas[0].linea_id, "l-activa");
        Ok(())
    })
}

#[test]
fn a4_variante_serie_y_presupuesto_respetan_contrato() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        abrir_turno_base(conn)?;
        let actor = actor_base();
        let pid = crear_producto(conn, "SER-1", 10_000, 10_000, true)?;
        conn.execute(
            "INSERT INTO producto_variantes (producto_id, atributos_json, sku_variante, stock_milli, activa)
             VALUES (?1, '{\"talle\":\"M\"}', 'SER-1-M', 1000, 1)",
            [pid],
        )?;
        let vid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO producto_series (producto_id, serie, estado, creado_en)
             VALUES (?1, 'SN-001', 'disponible', '2026-12-29 10:00:00'), (?1, 'SN-002', 'disponible', '2026-12-29 10:00:00')",
            [pid],
        )?;
        let sid1: i64 = conn.query_row(
            "SELECT id FROM producto_series WHERE serie = 'SN-001'",
            [],
            |r| r.get(0),
        )?;
        let sid2: i64 = conn.query_row(
            "SELECT id FROM producto_series WHERE serie = 'SN-002'",
            [],
            |r| r.get(0),
        )?;

        // La validación de stock por variante rechaza 1500 milli aunque el padre tenga 10000.
        let mut v_var = entrada_venta_simple(Some(pid), "SER-1-M", 1500, 10_000);
        v_var.items[0].variante_id = Some(vid);
        let pagos = v_var.pagos.clone();
        v_var.pagos[0].monto_centavos = 15_000;
        assert!(ventas::confirmar_venta(conn, &actor, &v_var).is_err());

        // Venta con serie explícita guardada en `serie_id` sin tocar la nota libre.
        let mut v_serie = entrada_venta_simple(Some(pid), "SER-1", 1000, 10_000);
        v_serie.items[0].serie_id = Some(sid1);
        v_serie.items[0].nota = "Nota real de renglón".to_string();
        let det = ventas::confirmar_venta(conn, &actor, &v_serie)?;
        let (serie_id_db, nota_db): (Option<i64>, String) = conn.query_row(
            "SELECT serie_id, nota FROM venta_items WHERE venta_id = ?1",
            [det.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(serie_id_db, Some(sid1));
        assert_eq!(nota_db, "Nota real de renglón");
        let estado_s1: String = conn.query_row(
            "SELECT estado FROM producto_series WHERE id = ?1",
            [sid1],
            |r| r.get(0),
        )?;
        let estado_s2: String = conn.query_row(
            "SELECT estado FROM producto_series WHERE id = ?1",
            [sid2],
            |r| r.get(0),
        )?;
        assert_eq!(estado_s1, "vendida");
        assert_eq!(estado_s2, "disponible");
        let _ = pagos;

        // Serie inexistente solicitada por texto: error explícito, sin FIFO silencioso.
        let mut v_inexistente = entrada_venta_simple(Some(pid), "SER-1", 1000, 10_000);
        v_inexistente.items[0].series = vec!["NO-EXISTE".to_string()];
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor, &v_inexistente),
            Err(ErrorMostrador::Validacion(_))
        ));

        // Presupuesto conserva variante_id/serie_id y la conversión los devuelve al carrito.
        let pres = presupuestos::guardar_presupuesto(
            conn,
            &actor,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: String::new(),
                token_autorizacion: None,
                items: vec![PresupuestoItem {
                    producto_id: Some(pid),
                    variante_id: Some(vid),
                    serie_id: Some(sid2),
                    sku: "SER-1-M".to_string(),
                    nombre: "Producto prueba".to_string(),
                    variante: "talle: M".to_string(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1000,
                    precio_unit_centavos: 10_000,
                    costo_unit_centavos: Some(5000),
                    alicuota_iva_bps: 2100,
                    total_linea_centavos: 10_000,
                }],
            },
        )?;
        assert_eq!(pres.items[0].variante_id, Some(vid));
        assert_eq!(pres.items[0].serie_id, Some(sid2));
        let carrito =
            presupuestos::preparar_conversion_presupuesto(conn, &actor, pres.resumen.id, false, false)?;
        assert_eq!(carrito.lineas[0].variante_id, Some(vid));
        assert_eq!(carrito.lineas[0].serie_id, Some(sid2));
        assert_eq!(carrito.lineas[0].serie, "SN-002");
        Ok(())
    })
}

#[test]
fn m1_alicuota_fail_closed_e_impopex_real() -> Result<(), ErrorMostrador> {
    assert!(codigo_alicuota_arca(1234).is_err());
    assert_eq!(codigo_alicuota_arca(2100)?, 5);
    assert_eq!(codigo_alicuota_arca(0)?, 3);

    let req = SolicitudFecae {
        token: "t",
        sign: "s",
        cuit_emisor_digitos: "20111111112",
        punto_venta: 1,
        tipo_comprobante: 1,
        numero_comprobante: 7,
        fecha_yyyymmdd: "20261229",
        doc_tipo: 80,
        doc_nro: "20111111112",
        condicion_iva_receptor_id: 1,
        total_centavos: 22_100,
        iva_centavos: 2_100,
        alicuotas_iva: vec![
            AlicuotaIvaWsfe {
                id: 3,
                base_imp_centavos: 10_000,
                importe_centavos: 0,
            },
            AlicuotaIvaWsfe {
                id: 5,
                base_imp_centavos: 10_000,
                importe_centavos: 2_100,
            },
        ],
        cbtes_asoc: Vec::new(),
    };
    let xml = construir_soap_fecae(&req);
    assert!(
        xml.contains("<ar:ImpOpEx>100.00</ar:ImpOpEx>"),
        "XML: {xml}"
    );
    assert!(
        xml.contains("<ar:ImpNeto>100.00</ar:ImpNeto>"),
        "XML: {xml}"
    );
    assert!(xml.contains("<ar:ImpIVA>21.00</ar:ImpIVA>"), "XML: {xml}");
    assert_eq!(xml.matches("<ar:AlicIva>").count(), 1);

    // `encolar_nota_credito_devolucion` falla cerrado si falta alícuota en la línea devuelta.
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        conn.execute(
            "INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos)
             VALUES ('2026-12-29 10:00:00', 10000, 10000, 5000)",
            [],
        )?;
        let vid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO cola_arca (venta_id, tipo_comprobante, punto_venta, numero_comprobante, estado, cae, payload_json, creado_en, actualizado_en, condicion_iva_receptor_id, doc_tipo, doc_nro)
             VALUES (?1, 6, 1, 1, 'emitido', 'CAE123', '{}', '2026-12-29 10:00:00', '2026-12-29 10:00:00', 5, 99, '0')",
            [vid],
        )?;
        conn.execute(
            "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, repone_stock, motivo)
             VALUES ('2026-12-29 10:05:00', ?1, 'qr', 1000, 500, 1, 'Prueba')",
            [vid],
        )?;
        let did = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO devolucion_items (devolucion_id, venta_item_id, producto_id, sku, nombre, cantidad_milli, monto_centavos, costo_centavos)
             VALUES (?1, NULL, NULL, 'X', 'Item sin alícuota', 1000, 1000, 500)",
            [did],
        )?;
        assert!(matches!(
            encolar_nota_credito_devolucion(conn, did, vid),
            Err(ErrorMostrador::Validacion(_))
        ));
        Ok(())
    })
}

#[test]
fn m2_overflow_explicito_en_suma_y_combo() {
    assert!(suma_controlada(i64::MAX, 1, "total").is_err());
    assert!(consumo_combo_milli(i64::MAX, 2_000, "C").is_err());
}

#[test]
fn m3_item_libre_requiere_precio_positivo_y_override() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        abrir_turno_base(conn)?;
        let actor = actor_base();

        let mut v_cero = entrada_venta_simple(None, "LIBRE-0", 1000, 0);
        v_cero.pagos[0].monto_centavos = 0;
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor, &v_cero),
            Err(ErrorMostrador::Validacion(_))
        ));

        let sin_permiso = ContextoSesion {
            usuario_id: 1,
            usuario_nombre: "Cajero".to_string(),
            rol_codigo: "cajero".to_string(),
            rol_nombre: "Cajero".to_string(),
            permisos: vec!["pos.sell".to_string(), "pos.discount".to_string()],
            seguridad_activa: true,
        };
        let v_libre = entrada_venta_simple(None, "LIBRE-1", 1000, 10_000);
        assert!(matches!(
            ventas::confirmar_venta(conn, &sin_permiso, &v_libre),
            Err(ErrorMostrador::PermisoDenegado(_))
        ));

        let con_permiso = ContextoSesion {
            permisos: vec!["pos.sell".to_string(), "pos.price_override".to_string()],
            ..sin_permiso
        };
        let venta = ventas::confirmar_venta(conn, &con_permiso, &v_libre)?;
        assert_eq!(venta.total_centavos, 10_000);
        Ok(())
    })
}

#[test]
fn m6_mercadopago_rechaza_token_live_en_sandbox() {
    assert!(validar_token_ambiente_mp("APP_USR-123", false, true).is_err());
    assert!(validar_token_ambiente_mp("TEST-123", true, false).is_err());
    assert!(validar_token_ambiente_mp("APP_USR-123", true, false).is_ok());
    assert!(validar_token_ambiente_mp("TEST-123", false, true).is_ok());
}
