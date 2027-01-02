//! Pruebas de regresión Fase 19: aviso previo al corte del escáner móvil, contrato de estado,
//! purga de dispositivos inactivos, limitador de tasa con poda y conteo físico transaccional.

use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, Instant};

use chrono::{Duration as ChronoDuration, Utc};
use rusqlite::Connection;

use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::escaner::servidor::{
    calcular_aviso_en_utc, codigo_estado_sesion, dispositivo_expirado, estado_json,
    purgar_dispositivos, segundos_restantes, sesion_expirada, DispositivoInterno, LimitadorTasa,
    MAX_DISPOSITIVOS,
};
use crate::escaner::{self, ModoConteoMovil, ModoEscanerMovil};
use crate::seguridad;

/// Crea un dispositivo interno de prueba con el instante de última actividad indicado.
fn dispositivo_prueba(id: &str, ultimo_instant: Instant) -> DispositivoInterno {
    DispositivoInterno {
        id: id.to_string(),
        token_dispositivo: format!("tok-{id}"),
        nombre: "Celular".to_string(),
        ip: "192.168.1.50".to_string(),
        aprobado: true,
        codigo_sas: "0000".to_string(),
        lecturas: 0,
        ultima_actividad: String::new(),
        ultimo_instant,
        expira_en_utc: None,
    }
}

/// Crea un producto controlado de stock con el SKU y stock inicial indicados.
fn crear_producto_f19(
    conn: &mut Connection,
    sku: &str,
    stock_milli: i64,
) -> Result<i64, ErrorMostrador> {
    let actor = seguridad::resolver_sesion(conn, None)?;
    let prod = guardar_producto(
        conn,
        &actor,
        &GuardarProductoEntrada {
            id: None,
            sku: sku.to_string(),
            nombre: "Producto conteo".to_string(),
            variante: String::new(),
            marca: String::new(),
            ubicacion: String::new(),
            categoria_id: Some(1),
            proveedor_id: None,
            unidad_id: None,
            alicuota_iva_id: None,
            costo_centavos: Some(10_000),
            precio_centavos: 20_000,
            stock_milli,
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
    Ok(prod.producto.id)
}

#[test]
fn limitador_tasa_limite_ventana_y_poda() {
    let mut lim = LimitadorTasa::nuevo();
    let ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));
    let t0 = Instant::now();

    assert!(lim.permitir_en(ip, "auth", 2, 60, t0));
    assert!(lim.permitir_en(ip, "auth", 2, 60, t0 + Duration::from_secs(10)));
    assert!(!lim.permitir_en(ip, "auth", 2, 60, t0 + Duration::from_secs(20)));
    // Al cumplirse la ventana de 60 s se reinicia el contador.
    assert!(lim.permitir_en(ip, "auth", 2, 60, t0 + Duration::from_secs(61)));

    // Otra IP y otro bucket no comparten cubeta.
    let otra_ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 21));
    assert!(lim.permitir_en(otra_ip, "auth", 2, 60, t0));
    assert!(lim.permitir_en(ip, "lectura:dev1", 2, 60, t0));
    assert_eq!(lim.cantidad_cubetas(), 3);

    // Antes de la retención de 15 min no se poda nada.
    lim.podar(t0 + Duration::from_secs(14 * 60));
    assert_eq!(lim.cantidad_cubetas(), 3);
    // Pasados 18 min desde la última actividad, todas las cubetas se eliminan.
    lim.podar(t0 + Duration::from_secs(18 * 60));
    assert_eq!(lim.cantidad_cubetas(), 0);
}

#[test]
fn sesion_aviso_y_codigos_de_estado() {
    let ahora = Utc::now();
    let expira = ahora + ChronoDuration::minutes(10);
    let aviso = calcular_aviso_en_utc(expira);
    assert_eq!(aviso, expira - ChronoDuration::seconds(60));
    assert_eq!(segundos_restantes(ahora, expira), 600);
    assert_eq!(
        segundos_restantes(expira + ChronoDuration::seconds(5), expira),
        0
    );

    assert_eq!(codigo_estado_sesion(ahora, aviso, expira), "OK");
    assert_eq!(codigo_estado_sesion(aviso, aviso, expira), "AVISO_CORTE");
    assert_eq!(
        codigo_estado_sesion(expira, aviso, expira),
        "SESION_EXPIRADA"
    );
    assert!(sesion_expirada(expira, expira));
    assert!(!sesion_expirada(aviso, expira));

    assert!(dispositivo_expirado(
        ahora,
        Some(ahora - ChronoDuration::seconds(1)),
        expira
    ));
    assert!(!dispositivo_expirado(ahora, None, expira));
    assert!(!dispositivo_expirado(ahora, Some(expira), expira));
}

#[test]
fn contrato_json_estado_incluye_vencimiento_y_codigo() {
    let ahora = Utc::now();
    let expira = ahora + ChronoDuration::minutes(10);
    let aviso = calcular_aviso_en_utc(expira);
    let iso = expira.to_rfc3339();
    let ok = estado_json(
        "aprobado",
        ModoEscanerMovil::ConteoRapido,
        "Kiosco Sur",
        expira,
        aviso,
        ahora,
    );
    assert!(matches!(ok.get("ok"), Some(serde_json::Value::Bool(true))));
    assert_eq!(ok.get("codigo").and_then(|v| v.as_str()), Some("OK"));
    assert_eq!(ok.get("aviso_corte").and_then(|v| v.as_bool()), Some(false));
    assert_eq!(
        ok.get("segundos_restantes").and_then(|v| v.as_i64()),
        Some(600)
    );
    assert_eq!(
        ok.get("modo").and_then(|v| v.as_str()),
        Some("conteo_rapido")
    );
    assert_eq!(ok.get("estado").and_then(|v| v.as_str()), Some("aprobado"));
    assert_eq!(
        ok.get("nombre_comercio").and_then(|v| v.as_str()),
        Some("Kiosco Sur")
    );
    assert_eq!(
        ok.get("expira_en_utc").and_then(|v| v.as_str()),
        Some(iso.as_str())
    );

    let expira_cerca = ahora + ChronoDuration::seconds(30);
    let aviso_cerca = calcular_aviso_en_utc(expira_cerca);
    let aviso_json = estado_json(
        "pendiente",
        ModoEscanerMovil::PosVenta,
        "Kiosco",
        expira_cerca,
        aviso_cerca,
        ahora,
    );
    assert_eq!(
        aviso_json.get("codigo").and_then(|v| v.as_str()),
        Some("AVISO_CORTE")
    );
    assert_eq!(
        aviso_json.get("aviso_corte").and_then(|v| v.as_bool()),
        Some(true)
    );
    assert_eq!(
        aviso_json
            .get("segundos_restantes")
            .and_then(|v| v.as_i64()),
        Some(30)
    );

    let expirada = estado_json(
        "aprobado",
        ModoEscanerMovil::PosVenta,
        "Kiosco",
        expira_cerca,
        aviso_cerca,
        expira_cerca + ChronoDuration::seconds(1),
    );
    assert_eq!(
        expirada.get("codigo").and_then(|v| v.as_str()),
        Some("SESION_EXPIRADA")
    );
    assert_eq!(
        expirada.get("segundos_restantes").and_then(|v| v.as_i64()),
        Some(0)
    );
}

#[test]
fn purga_dispositivos_inactivos_libera_tope() -> Result<(), ErrorMostrador> {
    let ahora = Instant::now() + Duration::from_secs(3600);
    let activo = ahora
        .checked_sub(Duration::from_secs(60))
        .ok_or_else(|| ErrorMostrador::Validacion("Instant sin margen".to_string()))?;
    let inactivo = ahora
        .checked_sub(Duration::from_secs(16 * 60))
        .ok_or_else(|| ErrorMostrador::Validacion("Instant sin margen".to_string()))?;

    let mut dispositivos: Vec<DispositivoInterno> = (0..MAX_DISPOSITIVOS)
        .map(|i| {
            let mut d = if i < 4 {
                dispositivo_prueba(&format!("viejo-{i}"), inactivo)
            } else {
                dispositivo_prueba(&format!("vivo-{i}"), activo)
            };
            // Los primeros 2 viejos están pendientes (sí se purgan); los otros 2 están aprobados (NO se purgan).
            d.aprobado = i >= 2;
            d
        })
        .collect();
    assert_eq!(dispositivos.len(), MAX_DISPOSITIVOS);

    let purgados = purgar_dispositivos(&mut dispositivos, ahora, Duration::from_secs(15 * 60));
    assert_eq!(purgados, 2);
    assert_eq!(dispositivos.len(), MAX_DISPOSITIVOS - 2);
    assert!(dispositivos.iter().all(|d| d.aprobado));
    assert!(dispositivos.iter().any(|d| d.id == "viejo-2"));
    assert!(dispositivos.iter().any(|d| d.id == "viejo-3"));
    Ok(())
}

#[test]
fn conteo_movil_fija_stock_y_descarte_es_transaccional() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let producto_id = crear_producto_f19(conn, "CONTEOS-20", 20_000)?;

        let c1 = escaner::registrar_conteo_movil_idempotente(
            conn,
            "K-1",
            "CONTEOS-20",
            5_000,
            "Celular",
        )?;
        let res = escaner::aplicar_conteo_movil(conn, &actor, &[c1.id], ModoConteoMovil::Fijar)?;
        assert_eq!(res.aplicados, 1);

        let stock: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [producto_id],
            |r| r.get(0),
        )?;
        assert_eq!(stock, 5_000);

        let (tipo, delta, resultante): (String, i64, i64) = conn.query_row(
            "SELECT tipo, delta_milli, stock_resultante_milli
             FROM movimientos_stock WHERE producto_id = ?1 ORDER BY id DESC LIMIT 1",
            [producto_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        assert_eq!(tipo, "ajuste");
        assert_eq!(delta, -15_000);
        assert_eq!(resultante, 5_000);

        let estado: String = conn.query_row(
            "SELECT estado FROM conteos_moviles WHERE id = ?1",
            [c1.id],
            |r| r.get(0),
        )?;
        assert_eq!(estado, "aplicado");

        // El descarte corre en transacción junto con la auditoría y no toca stock.
        let c2 = escaner::registrar_conteo_movil_idempotente(
            conn,
            "K-2",
            "CONTEOS-20",
            7_000,
            "Celular",
        )?;
        let descartados = escaner::descartar_conteo_movil(conn, &actor, &[c2.id])?;
        assert_eq!(descartados, 1);
        let estado2: String = conn.query_row(
            "SELECT estado FROM conteos_moviles WHERE id = ?1",
            [c2.id],
            |r| r.get(0),
        )?;
        assert_eq!(estado2, "descartado");
        let stock2: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [producto_id],
            |r| r.get(0),
        )?;
        assert_eq!(stock2, 5_000);
        let auditorias: i64 = conn.query_row(
            "SELECT COUNT(*) FROM auditoria WHERE accion = 'escaner.descartar_conteo'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(auditorias, 1);
        Ok(())
    })
}

#[test]
fn conteo_movil_sumar_fijar_cero_y_controla_stock() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        assert_eq!(
            ModoConteoMovil::desde_parametro(None)?,
            ModoConteoMovil::Sumar
        );
        assert_eq!(
            ModoConteoMovil::desde_parametro(Some("fijar"))?,
            ModoConteoMovil::Fijar
        );
        assert!(matches!(
            ModoConteoMovil::desde_parametro(Some("reemplazar")),
            Err(ErrorMostrador::Validacion(_))
        ));

        let pid = crear_producto_f19(conn, "STK-50", 50_000)?;
        // Rechaza cantidades negativas.
        assert!(matches!(
            escaner::registrar_conteo_movil_idempotente(conn, "NEG-1", "STK-50", -1_000, "Cel"),
            Err(ErrorMostrador::Validacion(_))
        ));

        // 3 lecturas de 1 unidad sobre stock 50 en modo 'sumar' => 53 (nunca 1).
        let a1 = escaner::registrar_conteo_movil_idempotente(conn, "S-1", "STK-50", 1_000, "Cel")?;
        let a2 = escaner::registrar_conteo_movil_idempotente(conn, "S-2", "STK-50", 1_000, "Cel")?;
        let a3 = escaner::registrar_conteo_movil_idempotente(conn, "S-3", "STK-50", 1_000, "Cel")?;
        assert_eq!(a1.stock_actual_milli, Some(50_000));
        assert!(a1.controla_stock);
        assert!(!a1.tiene_lotes_o_series);

        // Pasar a1.id duplicado no debe duplicar la suma.
        let res_sumar = escaner::aplicar_conteo_movil(
            conn,
            &actor,
            &[a1.id, a2.id, a3.id, a1.id],
            ModoConteoMovil::Sumar,
        )?;
        assert_eq!(res_sumar.aplicados, 3);
        assert_eq!(res_sumar.modo_conteo, "sumar");
        assert_eq!(res_sumar.productos.len(), 1);
        assert_eq!(res_sumar.productos[0].stock_anterior_milli, 50_000);
        assert_eq!(res_sumar.productos[0].stock_nuevo_milli, 53_000);
        assert_eq!(res_sumar.productos[0].delta_milli, 3_000);

        // Restablecer a 50 u. y aplicar 3 lecturas de 1 en 'fijar' => 3 u. (consolidado, nunca 1).
        conn.execute(
            "UPDATE productos SET stock_milli = 50000 WHERE id = ?1",
            [pid],
        )?;
        let f1 = escaner::registrar_conteo_movil_idempotente(conn, "F-1", "STK-50", 1_000, "Cel")?;
        let f2 = escaner::registrar_conteo_movil_idempotente(conn, "F-2", "STK-50", 1_000, "Cel")?;
        let f3 = escaner::registrar_conteo_movil_idempotente(conn, "F-3", "STK-50", 1_000, "Cel")?;
        let res_fijar = escaner::aplicar_conteo_movil(
            conn,
            &actor,
            &[f1.id, f2.id, f3.id],
            ModoConteoMovil::Fijar,
        )?;
        assert_eq!(res_fijar.aplicados, 3);
        assert_eq!(res_fijar.productos[0].stock_nuevo_milli, 3_000);
        assert_eq!(res_fijar.productos[0].delta_milli, -47_000);

        // Permitir 0 en modo 'fijar' y advertir si hay lotes activos.
        conn.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
             VALUES (?1, 'L-1', '2027-06-01', 3000)",
            [pid],
        )?;
        let f0 = escaner::registrar_conteo_movil_idempotente(conn, "F-0", "STK-50", 0, "Cel")?;
        assert_eq!(f0.cantidad_milli, 0);
        assert!(f0.tiene_lotes_o_series);
        let res_cero =
            escaner::aplicar_conteo_movil(conn, &actor, &[f0.id], ModoConteoMovil::Fijar)?;
        assert_eq!(res_cero.aplicados, 1);
        assert_eq!(res_cero.productos[0].stock_nuevo_milli, 0);
        assert_eq!(res_cero.productos[0].delta_milli, -3_000);
        assert!(!res_cero.advertencias.is_empty());

        // Producto sin control de stock: se omite sin tocar stock ni generar Kardex engañoso.
        let pid_sin_ctrl = guardar_producto(
            conn,
            &actor,
            &GuardarProductoEntrada {
                id: None,
                sku: "SERV-1".to_string(),
                nombre: "Servicio sin stock".to_string(),
                variante: String::new(),
                marca: String::new(),
                ubicacion: String::new(),
                categoria_id: Some(1),
                proveedor_id: None,
                unidad_id: None,
                alicuota_iva_id: None,
                costo_centavos: Some(0),
                precio_centavos: 10_000,
                stock_milli: 0,
                stock_min_milli: 0,
                stock_obj_milli: 0,
                controla_stock: false,
                es_pesable: false,
                es_combo: false,
                favorito: false,
                activo: true,
                codigos: Vec::new(),
                variantes: Vec::new(),
                lotes: Vec::new(),
                combo_componentes: Vec::new(),
            },
        )?
        .producto
        .id;
        let sc = escaner::registrar_conteo_movil_idempotente(conn, "SC-1", "SERV-1", 4_000, "Cel")?;
        assert!(!sc.controla_stock);
        let res_sc = escaner::aplicar_conteo_movil(conn, &actor, &[sc.id], ModoConteoMovil::Fijar)?;
        assert_eq!(res_sc.aplicados, 0);
        assert_eq!(res_sc.omitidos_sin_control_stock, 1);
        let movs_sc: i64 = conn.query_row(
            "SELECT COUNT(*) FROM movimientos_stock WHERE producto_id = ?1",
            [pid_sin_ctrl],
            |r| r.get(0),
        )?;
        assert_eq!(movs_sc, 0);

        // La webapp móvil incluye campo de cantidad editable y parser decimal exacto.
        assert!(escaner::webapp_movil::HTML_VIA_A.contains("input-cantidad"));
        assert!(escaner::webapp_movil::HTML_VIA_B.contains("input-cantidad"));
        assert!(escaner::webapp_movil::JS_MOVIL.contains("parsearCantidadMilli"));
        Ok(())
    })
}

#[test]
fn buscar_consulta_precio_resuelve_balanza_variante_y_lista() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = guardar_producto(
            conn,
            &actor,
            &GuardarProductoEntrada {
                id: None,
                sku: "00123".to_string(),
                nombre: "Queso cremoso".to_string(),
                variante: String::new(),
                marca: String::new(),
                ubicacion: String::new(),
                categoria_id: Some(1),
                proveedor_id: None,
                unidad_id: None,
                alicuota_iva_id: None,
                costo_centavos: Some(20_000),
                precio_centavos: 100_000, // $1.000/kg
                stock_milli: 5_000,
                stock_min_milli: 1_000,
                stock_obj_milli: 0,
                controla_stock: true,
                es_pesable: true,
                es_combo: false,
                favorito: false,
                activo: true,
                codigos: Vec::new(),
                variantes: Vec::new(),
                lotes: Vec::new(),
                combo_componentes: Vec::new(),
            },
        )?
        .producto
        .id;
        // Variante activa con extra de $50 (5000 cent.).
        conn.execute(
            "INSERT INTO producto_variantes (producto_id, atributos_json, sku_variante, stock_milli, precio_extra_centavos, activa)
             VALUES (?1, '{\"presentacion\":\"Hormita\"}', 'QUESO-HORMA', 4000, 5000, 1)",
            [pid],
        )?;
        // Lista predeterminada con +10% (1000 bps).
        conn.execute("UPDATE listas_precios SET predeterminada = 0", [])?;
        conn.execute(
            "INSERT INTO listas_precios (codigo, nombre, ajuste_bps, predeterminada, activa)
             VALUES ('PRED', 'Mostrador', 1000, 1, 1)",
            [],
        )?;

        // Variante: ($1.000 + 10%) + $50 = $1.150 = 115000 cent.
        let c_var = escaner::buscar_consulta_precio(conn, "QUESO-HORMA")?;
        assert!(c_var.encontrado);
        assert_eq!(c_var.precio_centavos, 115_000);
        assert!(c_var.variante.contains("Hormita"));

        // Etiqueta EAN-13 balanza peso (prefijo 20, PLU 00123, peso 01500 = 1,5 kg):
        // Precio lista predeterminada = $1.100/kg -> 1,5 kg = $1.650 = 165000 cent.
        let base12 = "200012301500";
        let suma: u32 = base12
            .bytes()
            .enumerate()
            .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 1 } else { 3 })
            .sum();
        let dv = (10 - (suma % 10)) % 10;
        let ean_peso = format!("{base12}{dv}");
        let c_bal = escaner::buscar_consulta_precio(conn, &ean_peso)?;
        assert!(c_bal.encontrado);
        assert_eq!(c_bal.sku, "00123");
        assert_eq!(c_bal.precio_centavos, 165_000);
        Ok(())
    })
}

#[test]
fn tcp_real_preauth_410_rate_limit_extender_y_webapp_r3() -> Result<(), ErrorMostrador> {
    use crate::escaner::servidor::{
        construir_router_prueba, instalar_sesion_prueba, GestorEscanerMovil,
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    // 1. Verificar contrato JS offline-safe en webapp_movil.rs (N-P1-18).
    let js = escaner::webapp_movil::JS_MOVIL;
    assert!(js.contains("var sesionGen = 0;"));
    assert!(js.contains("function fetchApi("));
    assert!(js.contains("gen !== sesionGen"));
    assert!(!js.contains("pendientes.shift()"));

    let rt = tokio::runtime::Runtime::new()
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo iniciar runtime tokio: {e}")))?;

    rt.block_on(async {
        let bd = BaseDatos::en_memoria()?;
        let gestor = GestorEscanerMovil::nuevo();

        // Instalar sesión activa con vencimiento futuro.
        instalar_sesion_prueba(
            &gestor,
            ModoEscanerMovil::ConsultaPrecio,
            Utc::now() + ChronoDuration::minutes(10),
            "tok-valido-r3",
        );

        let router = construir_router_prueba(gestor.clone(), bd.clone())
            .layer(axum::Extension(IpAddr::V4(Ipv4Addr::LOCALHOST)));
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

        async fn enviar_http(addr: std::net::SocketAddr, raw: &str) -> Result<String, ErrorMostrador> {
            let mut stream = TcpStream::connect(addr)
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Connect TCP falló: {e}")))?;
            stream
                .write_all(raw.as_bytes())
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Write TCP falló: {e}")))?;
            let mut buf = vec![0_u8; 4096];
            let n = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf))
                .await
                .map_err(|_| ErrorMostrador::Io("Timeout esperando respuesta pre-auth (¿intentó leer 6 MB?)".to_string()))?
                .map_err(|e| ErrorMostrador::Io(format!("Read TCP falló: {e}")))?;
            Ok(String::from_utf8_lossy(&buf[..n]).to_string())
        }

        // A. /api/decodificar-imagen con Content-Length: 6 MB sin Bearer -> 401 inmediato sin leer body.
        let req_sin_auth_6mb = "POST /api/decodificar-imagen HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 6291456\r\nConnection: close\r\n\r\n";
        let resp_401 = enviar_http(addr, req_sin_auth_6mb).await?;
        assert!(resp_401.starts_with("HTTP/1.1 401"), "Respuesta inesperada: {resp_401}");

        // B. /api/lectura con Bearer inválido y body grande -> 401 inmediato.
        let req_lec_invalido = "POST /api/lectura HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer malo\r\nContent-Length: 4000000\r\nConnection: close\r\n\r\n";
        let resp_lec_401 = enviar_http(addr, req_lec_invalido).await?;
        assert!(resp_lec_401.starts_with("HTTP/1.1 401"), "Respuesta inesperada: {resp_lec_401}");

        // C. /api/estado con token válido -> 200 OK.
        let req_estado_ok = "GET /api/estado HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer tok-valido-r3\r\nConnection: close\r\n\r\n";
        let resp_ok = enviar_http(addr, req_estado_ok).await?;
        assert!(resp_ok.starts_with("HTTP/1.1 200"), "Respuesta inesperada: {resp_ok}");
        assert!(resp_ok.contains("\"codigo\":\"OK\""));

        // D. extender_sesion activa extiende correctamente.
        let ext_ok = gestor.extender_sesion(&bd, Some(30))?;
        assert!(ext_ok.activo);

        // E. /api/estado supera rate-limit tras 120 hits -> 429.
        let mut vio_429 = false;
        for _ in 0..125 {
            let r = enviar_http(addr, req_estado_ok).await?;
            if r.starts_with("HTTP/1.1 429") {
                vio_429 = true;
                break;
            }
        }
        assert!(vio_429, "Se esperaba 429 Too Many Requests en /api/estado");

        // F. Sesión expirada -> 410 SESION_EXPIRADA y extender_sesion falla y la detiene.
        instalar_sesion_prueba(
            &gestor,
            ModoEscanerMovil::ConsultaPrecio,
            Utc::now() - ChronoDuration::seconds(5),
            "tok-expirado-r3",
        );
        let req_exp = "GET /api/estado HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer tok-expirado-r3\r\nConnection: close\r\n\r\n";
        let resp_410 = enviar_http(addr, req_exp).await?;
        assert!(resp_410.starts_with("HTTP/1.1 410"), "Respuesta inesperada: {resp_410}");
        assert!(resp_410.contains("SESION_EXPIRADA"));

        let res_ext_exp = gestor.extender_sesion(&bd, Some(15));
        assert!(matches!(res_ext_exp, Err(ErrorMostrador::SesionExpirada(_))));
        let est_tras = gestor.obtener_estado(&bd)?;
        assert!(!est_tras.activo);

        if stop_tx.send(()).is_err() {
            eprintln!("El servidor de prueba ya estaba detenido.");
        }
        if srv.await.is_err() {
            eprintln!("Fallo cerrando servidor TCP de prueba.");
        }
        Ok(())
    })
}

#[test]
fn http1_builder_real_con_timer_sirve_emparejamiento_sin_panico() -> Result<(), ErrorMostrador> {
    use crate::escaner::servidor::{
        construir_http1_builder, construir_router_bootstrap_prueba, construir_router_prueba,
        instalar_sesion_prueba, GestorEscanerMovil,
    };
    use hyper_util::rt::TokioIo;
    use hyper_util::service::TowerToHyperService;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let rt = tokio::runtime::Runtime::new()
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo iniciar runtime tokio: {e}")))?;

    rt.block_on(async {
        let bd = BaseDatos::en_memoria()?;
        let gestor = GestorEscanerMovil::nuevo();
        instalar_sesion_prueba(
            &gestor,
            ModoEscanerMovil::PosVenta,
            Utc::now() + ChronoDuration::minutes(10),
            "tok-valido-http1",
        );

        let ip_local = IpAddr::V4(Ipv4Addr::LOCALHOST);
        let router_api = construir_router_prueba(gestor.clone(), bd.clone())
            .layer(axum::Extension(ip_local));
        let router_boot = construir_router_bootstrap_prueba(gestor.clone(), bd.clone())
            .layer(axum::Extension(ip_local));

        async fn servir_una_peticion(
            router: axum::Router,
            raw: &str,
        ) -> Result<String, ErrorMostrador> {
            let listener = TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Bind efímero falló: {e}")))?;
            let addr = listener
                .local_addr()
                .map_err(|e| ErrorMostrador::Io(format!("local_addr falló: {e}")))?;
            let srv = tokio::spawn(async move {
                let (stream, _) = listener
                    .accept()
                    .await
                    .map_err(|e| ErrorMostrador::Io(format!("Accept falló: {e}")))?;
                let io = TokioIo::new(stream);
                let svc = TowerToHyperService::new(router);
                let _res = construir_http1_builder().serve_connection(io, svc).await;
                Ok::<(), ErrorMostrador>(())
            });
            let mut client = TcpStream::connect(addr)
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Connect falló: {e}")))?;
            client
                .write_all(raw.as_bytes())
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Write falló: {e}")))?;
            let mut buf = vec![0_u8; 4096];
            let n = tokio::time::timeout(Duration::from_secs(3), client.read(&mut buf))
                .await
                .map_err(|_| ErrorMostrador::Io("Timeout leyendo respuesta HTTP/1.1".to_string()))?
                .map_err(|e| ErrorMostrador::Io(format!("Read falló: {e}")))?;
            let _ = srv.await;
            Ok(String::from_utf8_lossy(&buf[..n]).to_string())
        }

        // 1. Bootstrap HTTP (Vía B, puerto 48732 en producción) debe responder 200 sin pánico por timer.
        let resp_boot = servir_una_peticion(
            router_boot,
            "GET /f HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        )
        .await?;
        assert!(
            resp_boot.starts_with("HTTP/1.1 200"),
            "Bootstrap HTTP falló: {resp_boot}"
        );

        // 2. Emparejamiento real (Vía A, puerto 48731 en producción) debe devolver 200 y código SAS.
        let body = r#"{"token":"tok-maestro-test","nombre_dispositivo":"Celular Test"}"#;
        let req_pair = format!(
            "POST /api/emparejar HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let resp_pair = servir_una_peticion(router_api, &req_pair).await?;
        assert!(
            resp_pair.starts_with("HTTP/1.1 200"),
            "POST /api/emparejar falló: {resp_pair}"
        );
        assert!(
            resp_pair.contains("\"codigo_sas\""),
            "Respuesta sin código SAS: {resp_pair}"
        );

        Ok(())
    })
}
