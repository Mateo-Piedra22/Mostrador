//! Pruebas de integración de Fase 9 (alertas operativas reales, `Ctrl+K` con RBAC y diagnóstico sin secretos).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::core::fecha::ahora_local_iso;
use crate::db::BaseDatos;
use crate::reportes::operacion::{
    buscar_rapido_global, exportar_diagnostico_soporte, obtener_alertas_operativas,
};
use crate::seguridad;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::clientes::{self, EntradaCliente};
use crate::transacciones::presupuestos::{self, EntradaPresupuesto, PresupuestoItem};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

#[test]
fn alertas_operativas_reportan_estado_real_sin_falsos_ok() {
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    // Sin respaldos todavía y sin turno
    let a0 = bd
        .con_conexion(|conn| obtener_alertas_operativas(conn))
        .unwrap();
    assert!(!a0.turno_dia_anterior);
    assert_eq!(a0.turno_abierto_desde, None);
    assert_eq!(a0.respaldo_atrasado_horas, Some(0));
    assert_eq!(a0.comprobantes_arca_error, 0);

    // Crear turno de ayer, producto sin stock, producto stock bajo, lote vencido, lote por vencer y error ARCA
    bd.con_conexion(|conn| {
        let t = caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 10_000,
                nota: String::new(),
            },
        )?;
        conn.execute(
            "UPDATE turnos_caja SET abierto_en = '2020-01-01 08:00:00' WHERE id = ?1",
            [t.id],
        )?;
        conn.execute(
            "INSERT INTO productos (sku, nombre, precio_centavos, stock_milli, stock_min_milli, controla_stock, activo, actualizado_en)
             VALUES ('ZERO-1', 'Sin Stock', 1000, 0, 2000, 1, 1, ?1)",
            [ahora_local_iso()],
        )?;
        let pid_bajo = {
            conn.execute(
                "INSERT INTO productos (sku, nombre, precio_centavos, stock_milli, stock_min_milli, controla_stock, activo, actualizado_en)
                 VALUES ('LOW-1', 'Stock Bajo', 1000, 1000, 2000, 1, 1, ?1)",
                [ahora_local_iso()],
            )?;
            conn.last_insert_rowid()
        };
        let manana = (crate::core::fecha::hoy_ar_naive() + chrono::Duration::days(5))
            .format("%Y-%m-%d")
            .to_string();
        conn.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli) VALUES (?1, 'VENC', '2020-01-01', 1000)",
            [pid_bajo],
        )?;
        conn.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli) VALUES (?1, 'PROX', ?2, 1000)",
            rusqlite::params![pid_bajo, manana],
        )?;
        conn.execute(
            "INSERT INTO cola_arca (tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
             VALUES (11, 1, 'error', '{}', ?1, ?1)",
            [ahora_local_iso()],
        )?;
        Ok(())
    })
    .unwrap();

    // Con mod_arca_fiscal desactivado, comprobantes_arca_error debe ser 0
    let a1 = bd
        .con_conexion(|conn| obtener_alertas_operativas(conn))
        .unwrap();
    assert!(a1.turno_dia_anterior);
    assert_eq!(
        a1.turno_abierto_desde.as_deref(),
        Some("2020-01-01 08:00:00")
    );
    assert_eq!(a1.productos_sin_stock, 1);
    assert_eq!(a1.productos_stock_bajo, 1);
    assert_eq!(a1.lotes_vencidos, 1);
    assert_eq!(a1.lotes_por_vencer_30d, 1);
    assert_eq!(a1.comprobantes_arca_error, 0);

    // Al activar mod_arca_fiscal, informa el comprobante en error
    bd.con_conexion(|conn| {
        conn.execute(
            "UPDATE perfil_comercio SET mod_arca_fiscal = 1 WHERE id = 1",
            [],
        )?;
        Ok(())
    })
    .unwrap();
    let a2 = bd
        .con_conexion(|conn| obtener_alertas_operativas(conn))
        .unwrap();
    assert_eq!(a2.comprobantes_arca_error, 1);
}

#[test]
fn buscar_rapido_global_respeta_rbac_y_enmascara_costos() {
    let bd = BaseDatos::en_memoria().unwrap();
    let (admin, cajero_solo_pos) = bd
        .con_conexion(|conn| {
            let adm_init = seguridad::resolver_sesion(conn, None)?;
            let admin_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |r| {
                    r.get(0)
                })?;
            let admin_id: i64 = conn.query_row(
                "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
                [],
                |r| r.get(0),
            )?;
            seguridad::guardar_usuario(
                conn,
                &adm_init,
                &seguridad::EntradaUsuario {
                    id: Some(admin_id),
                    nombre: "Mostrador".to_string(),
                    rol_id: admin_rol,
                    pin: Some("123456".to_string()),
                    activo: true,
                },
            )?;
            let rol_pos = seguridad::guardar_rol(
                conn,
                &adm_init,
                &seguridad::EntradaRol {
                    id: None,
                    codigo: "solo_pos".to_string(),
                    nombre: "Solo POS".to_string(),
                    descripcion: String::new(),
                    permisos: vec!["pos.sell".to_string()],
                },
            )?;
            seguridad::guardar_usuario(
                conn,
                &adm_init,
                &seguridad::EntradaUsuario {
                    id: None,
                    nombre: "CajeroMin".to_string(),
                    rol_id: rol_pos.id,
                    pin: Some("2468".to_string()),
                    activo: true,
                },
            )?;
            seguridad::actualizar_config_seguridad(
                conn,
                &adm_init,
                &seguridad::ConfigSeguridad {
                    seguridad_activa: true,
                    sesion_ttl_min: 60,
                    max_intentos_login: 5,
                    bloqueo_login_min: 5,
                },
            )?;
            let a = seguridad::iniciar_sesion(conn, "Mostrador", "123456")?.sesion;
            let c = seguridad::iniciar_sesion(conn, "CajeroMin", "2468")?.sesion;
            Ok((a, c))
        })
        .unwrap();

    bd.con_conexion(|conn| {
        let p = guardar_producto(
            conn,
            &admin,
            &GuardarProductoEntrada {
                id: None,
                sku: "MATE-01".to_string(),
                nombre: "Mate Imperial".to_string(),
                variante: String::new(),
                marca: "Pampa".to_string(),
                ubicacion: String::new(),
                categoria_id: Some(1),
                proveedor_id: None,
                unidad_id: None,
                alicuota_iva_id: None,
                costo_centavos: Some(100_000),
                precio_centavos: 200_000,
                stock_milli: 10_000,
                stock_min_milli: 0,
                stock_obj_milli: 0,
                controla_stock: true,
                es_pesable: false,
                es_combo: false,
                favorito: true,
                activo: true,
                codigos: Vec::new(),
                variantes: Vec::new(),
                lotes: Vec::new(),
                combo_componentes: Vec::new(),
            },
        )?;
        conn.execute(
            "UPDATE medios_pago SET ajuste_bps = 0 WHERE codigo = 'efectivo'",
            [],
        )?;
        caja::abrir_turno(
            conn,
            &admin,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 0,
                nota: String::new(),
            },
        )?;
        let cli = clientes::guardar_cliente(
            conn,
            &admin,
            &EntradaCliente {
                id: None,
                nombre: "Mateo Pérez".to_string(),
                documento: String::new(),
                condicion_iva: "consumidor_final".to_string(),
                telefono: String::new(),
                email: String::new(),
                direccion: String::new(),
                nota: String::new(),
                limite_centavos: 0,
            },
        )?;
        ventas::confirmar_venta(
            conn,
            &admin,
            &EntradaConfirmarVenta {
                items: vec![EntradaItemVenta {
                    producto_id: Some(p.producto.id),
                    variante_id: None,
                    sku: "MATE-01".to_string(),
                    nombre: "Mate Imperial".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1_000,
                    precio_unit_centavos: 200_000,
                    costo_unit_centavos: 100_000,
                    alicuota_iva_bps: 2100,
                    nota: String::new(),
                }],
                pagos: vec![EntradaPagoVenta {
                    medio_pago_codigo: "efectivo".to_string(),
                    monto_centavos: 200_000,
                    cuotas: 1,
                    referencia: String::new(),
                }],
                descuento_bps: 0,
                cliente_id: Some(cli.id),
                abonado_centavos: 200_000,
                nota: String::new(),
                presupuesto_origen_id: None,
                clave_sesion_carrito: String::new(),
                token_autorizacion: None,
                lista_precio_id: None,
            },
        )?;
        presupuestos::guardar_presupuesto(
            conn,
            &admin,
            &EntradaPresupuesto {
                id: None,
                cliente_id: Some(cli.id),
                valido_dias: 7,
                descuento_bps: 0,
                nota: "Pedido Mate".to_string(),
                items: vec![PresupuestoItem {
                    producto_id: Some(p.producto.id),
                    sku: "MATE-01".to_string(),
                    nombre: "Mate Imperial".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1_000,
                    precio_unit_centavos: 200_000,
                    costo_unit_centavos: Some(100_000),
                    alicuota_iva_bps: 2100,
                    total_linea_centavos: 200_000,
                }],
                token_autorizacion: None,
            },
        )?;
        Ok(())
    })
    .unwrap();

    // Admin ve las 4 secciones con costos
    let res_admin = bd
        .con_conexion(|conn| buscar_rapido_global(conn, &admin, "Mate", Some(10)))
        .unwrap();
    assert_eq!(res_admin.productos.len(), 1);
    assert_eq!(res_admin.productos[0].costo_centavos, Some(100_000));
    assert_eq!(res_admin.clientes.len(), 1);
    assert_eq!(res_admin.ventas.len(), 1);
    assert_eq!(res_admin.presupuestos.len(), 1);

    // Cajero solo_pos NO ve ventas ni presupuestos y tiene costo_centavos en None
    let res_cajero = bd
        .con_conexion(|conn| buscar_rapido_global(conn, &cajero_solo_pos, "Mate", Some(10)))
        .unwrap();
    assert_eq!(res_cajero.productos.len(), 1);
    assert_eq!(res_cajero.productos[0].costo_centavos, None);
    assert_eq!(res_cajero.clientes.len(), 1);
    assert!(res_cajero.ventas.is_empty());
    assert!(res_cajero.presupuestos.is_empty());
}

#[test]
fn exportar_diagnostico_soporte_no_filtra_secretos_ni_hashes() {
    let bd = BaseDatos::en_memoria().unwrap();
    bd.con_conexion(|conn| {
        let adm = seguridad::resolver_sesion(conn, None)?;
        let admin_rol: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |r| {
                r.get(0)
            })?;
        let admin_id: i64 = conn.query_row(
            "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
            [],
            |r| r.get(0),
        )?;
        seguridad::guardar_usuario(
            conn,
            &adm,
            &seguridad::EntradaUsuario {
                id: Some(admin_id),
                nombre: "Mostrador".to_string(),
                rol_id: admin_rol,
                pin: Some("987654".to_string()),
                activo: true,
            },
        )?;
        Ok(())
    })
    .unwrap();

    let diag = exportar_diagnostico_soporte(&bd, "0.4.0").unwrap();
    assert!(diag.nombre_archivo.ends_with(".json"));
    let parsed: serde_json::Value = serde_json::from_str(&diag.contenido_json).unwrap();
    assert_eq!(parsed["version_app"], "0.4.0");
    assert_eq!(parsed["version_esquema"], 10);
    assert_eq!(parsed["integridad_ok"], true);
    assert!(parsed["alertas_operativas"].is_object());
    assert!(parsed["respaldos"].is_object());

    let lower = diag.contenido_json.to_lowercase();
    for prohibido in [
        "pin_hash",
        "argon2",
        "token_hash",
        "987654",
        ".key",
        ".pem",
        "private",
        "secret",
    ] {
        assert!(
            !lower.contains(prohibido),
            "Diagnóstico filtró cadena prohibida: {prohibido}"
        );
    }
}
