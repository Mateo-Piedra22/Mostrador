//! Pruebas de regresión Fase 19: integridad operativa (P1-14 / P1-16 / P2-06 / P0-B).
//!
//! Cubren atomicidad de caja + turno único por caja, restauración fallida que deja la conexión
//! operativa, FEFO con lotes insuficientes, devolución con dos líneas del mismo producto,
//! ventana deslizante de sesión, login con Argon2id fuera del lock, idempotencia/reintentos/
//! sandbox de Mercado Pago y purga de datos históricos.

use std::path::{Path, PathBuf};

use chrono::{Duration, Utc};
use rusqlite::{params, Connection};

use crate::arca::cobros_digitales::{self, ConfigCobroDigital};
use crate::arca::mercadopago::{self, guardar_token_mercadopago};
use crate::arca::transporte::mock::TransporteMock;
use crate::arca::transporte::RespuestaHttp;
use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::core::fecha::{ahora_local_iso, offset_argentina};
use crate::db::{self, BaseDatos};
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ConfigSeguridad, EntradaUsuario};
use crate::transacciones::caja::{
    self, EntradaAbrirTurno, EntradaCerrarTurno, EntradaMovimientoCaja,
};
use crate::transacciones::devoluciones::{self, EntradaDevolucion, EntradaItemDevolucion};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

fn temp_dir_unico(prefijo: &str) -> PathBuf {
    let nanos = Utc::now().timestamp_nanos_opt().unwrap_or(0);
    std::env::temp_dir().join(format!(
        "mostrador_f19_{prefijo}_{}_{nanos}",
        std::process::id()
    ))
}

fn limpiar_dir(dir: &Path) {
    if dir.exists() {
        if let Err(err) = std::fs::remove_dir_all(dir) {
            eprintln!("No se pudo limpiar directorio temporal de prueba f19: {err}");
        }
    }
}

fn base_con_turno() -> Result<BaseDatos, ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 10_000,
                nota: String::new(),
            },
        )?;
        Ok(())
    })?;
    Ok(bd)
}

fn crear_producto(
    conn: &mut Connection,
    sku: &str,
    nombre: &str,
    stock_milli: i64,
) -> Result<i64, ErrorMostrador> {
    let actor = seguridad::resolver_sesion(conn, None)?;
    let prod = guardar_producto(
        conn,
        &actor,
        &GuardarProductoEntrada {
            id: None,
            sku: sku.to_string(),
            nombre: nombre.to_string(),
            variante: String::new(),
            marca: String::new(),
            ubicacion: String::new(),
            categoria_id: Some(1),
            proveedor_id: None,
            unidad_id: None,
            alicuota_iva_id: None,
            costo_centavos: Some(40_000),
            precio_centavos: 100_000,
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

fn entrada_venta(
    producto_id: i64,
    sku: &str,
    nombre: &str,
    cantidades: &[i64],
) -> EntradaConfirmarVenta {
    let items = cantidades
        .iter()
        .map(|&cantidad_milli| EntradaItemVenta {
            producto_id: Some(producto_id),
            variante_id: None,
            serie_id: None,
            series: Vec::new(),
            sku: sku.to_string(),
            nombre: nombre.to_string(),
            variante: String::new(),
            unidad: "u.".to_string(),
            cantidad_milli,
            precio_unit_centavos: 100_000,
            costo_unit_centavos: 40_000,
            alicuota_iva_bps: 2100,
            nota: String::new(),
        })
        .collect();
    let bruto_centavos: i64 = cantidades.iter().map(|&c| 100_i64.saturating_mul(c)).sum();
    // El medio `efectivo` sembrado aplica -500 bps (5% de descuento).
    let total_centavos = i64::try_from((i128::from(bruto_centavos) * 9_500 + 5_000) / 10_000)
        .unwrap_or(bruto_centavos);
    EntradaConfirmarVenta {
        items,
        pagos: vec![EntradaPagoVenta {
            medio_pago_codigo: "efectivo".to_string(),
            monto_centavos: total_centavos,
            cuotas: 1,
            referencia: String::new(),
        }],
        descuento_bps: 0,
        cliente_id: None,
        abonado_centavos: total_centavos,
        nota: String::new(),
        presupuesto_origen_id: None,
        clave_sesion_carrito: String::new(),
        token_autorizacion: None,
        lista_precio_id: None,
        idempotency_key: None,
    }
}

fn contar(conn: &Connection, sql: &str) -> Result<i64, ErrorMostrador> {
    Ok(conn.query_row(sql, [], |r| r.get(0))?)
}

fn stock_producto(conn: &Connection, producto_id: i64) -> Result<i64, ErrorMostrador> {
    Ok(conn.query_row(
        "SELECT stock_milli FROM productos WHERE id = ?1",
        [producto_id],
        |r| r.get(0),
    )?)
}

#[test]
fn caja_abrir_movimiento_anular_y_cierre_atomicos_con_turno_unico_por_caja(
) -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let turno = caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 10_000,
                nota: "Apertura f19".to_string(),
            },
        )?;
        assert!(turno.abierto);
        let caja_id = turno.caja_id;

        // Segundo turno abierto en la misma caja: rechazo de dominio y del índice único.
        let segundo = caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 5_000,
                nota: String::new(),
            },
        );
        assert!(matches!(segundo, Err(ErrorMostrador::Validacion(_))));
        let insert_duplicado = conn.execute(
            "INSERT INTO turnos_caja (caja_id, abierto_en, abierto)
             VALUES (?1, '2026-12-28 00:00:00', 1)",
            [caja_id],
        );
        assert!(insert_duplicado.is_err());

        // Movimiento manual y anulación dentro de transacciones.
        let con_mov = caja::registrar_movimiento_caja(
            conn,
            &actor,
            &EntradaMovimientoCaja {
                tipo: "ingreso".to_string(),
                concepto: "Aporte de caja".to_string(),
                monto_centavos: 5_000,
            },
        )?;
        let mov_id = con_mov.movimientos.first().map(|m| m.id).ok_or_else(|| {
            ErrorMostrador::BaseDatos("Movimiento recién creado ausente.".to_string())
        })?;
        let anulado = caja::anular_movimiento_caja(conn, &actor, mov_id)?;
        assert!(anulado
            .movimientos
            .iter()
            .any(|m| m.id == mov_id && m.anulado));

        // Movimiento inválido no deja filas ni auditoría parcial.
        let movs_antes = contar(conn, "SELECT COUNT(*) FROM movimientos_caja")?;
        let falla = caja::registrar_movimiento_caja(
            conn,
            &actor,
            &EntradaMovimientoCaja {
                tipo: "invalido".to_string(),
                concepto: "No debe guardarse".to_string(),
                monto_centavos: 100,
            },
        );
        assert!(falla.is_err());
        assert_eq!(
            contar(conn, "SELECT COUNT(*) FROM movimientos_caja")?,
            movs_antes
        );

        // Cierre atómico con contado directo.
        let cerrado = caja::cerrar_turno(
            conn,
            &actor,
            &EntradaCerrarTurno {
                contado_centavos: Some(10_000),
                denominaciones: Vec::new(),
                nota_cierre: "Cierre f19".to_string(),
            },
        )?;
        assert!(!cerrado.abierto);
        assert_eq!(cerrado.contado_centavos, 10_000);
        assert_eq!(cerrado.diferencia_centavos, Some(0));

        // Auditoría completa de las 4 operaciones exitosas (la fallida no auditó).
        let aud = contar(
            conn,
            "SELECT COUNT(*) FROM auditoria WHERE accion IN
                ('caja_abrir','caja_movimiento','caja_movimiento_anular','caja_cerrar')",
        )?;
        assert_eq!(aud, 4);
        Ok(())
    })
}

#[test]
fn restore_fallido_revierte_archivo_y_deja_conexion_operativa() -> Result<(), ErrorMostrador> {
    let dir = temp_dir_unico("restore_fail");
    let bd = BaseDatos::abrir(&dir)?;
    let pid = bd.con_conexion(|conn| crear_producto(conn, "REST-1", "Producto Restore", 5_000))?;

    // Respaldo con integrity_check OK y foreign_key_check OK, pero con migraciones marcadas
    // como aplicadas sobre un esquema vacío: al abrirlo falla `configurar_y_preparar`.
    let respaldos = dir.join("respaldos");
    std::fs::create_dir_all(&respaldos)?;
    let malo = respaldos.join("malo.sqlite");
    {
        let conn = Connection::open(&malo)?;
        conn.execute_batch(
            "CREATE TABLE schema_migrations (
                version INTEGER PRIMARY KEY,
                nombre TEXT NOT NULL,
                aplicada_en TEXT NOT NULL
            );",
        )?;
        for v in 1..=11_i64 {
            conn.execute(
                "INSERT INTO schema_migrations (version, nombre, aplicada_en)
                 VALUES (?1, 'marcada', '2026-01-01 00:00:00')",
                [v],
            )?;
        }
    }

    let res = bd.restaurar_respaldo("malo.sqlite");
    assert!(res.is_err());

    // La conexión quedó asignada a una base válida con los datos originales.
    bd.con_conexion(|conn| {
        let existe = contar(
            conn,
            &format!("SELECT COUNT(*) FROM productos WHERE id = {pid}"),
        )?;
        assert_eq!(existe, 1);
        let integridad: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
        assert!(integridad.eq_ignore_ascii_case("ok"));
        Ok(())
    })?;
    let backup_ok = bd.crear_respaldo_en_caliente()?;
    assert!(backup_ok.exists());

    bd.cerrar_limpiamente();
    drop(bd);
    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn fefo_lotes_insuficientes_falla_y_revierte_stock() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto(conn, "FEFO-1", "Producto con lote", 5_000)?;
        conn.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
             VALUES (?1, 'L-UNO', '2099-01-01', 1_000)",
            [pid],
        )?;

        let entrada = entrada_venta(pid, "FEFO-1", "Producto con lote", &[2_000]);
        let resultado = ventas::confirmar_venta(conn, &actor, &entrada);
        assert!(matches!(resultado, Err(ErrorMostrador::Validacion(_))));

        assert_eq!(stock_producto(conn, pid)?, 5_000);
        let lote: i64 = conn.query_row(
            "SELECT cantidad_milli FROM producto_lotes WHERE producto_id = ?1",
            [pid],
            |r| r.get(0),
        )?;
        assert_eq!(lote, 1_000);
        assert_eq!(contar(conn, "SELECT COUNT(*) FROM ventas")?, 0);

        // Un producto sin lotes cargados sigue vendiéndose normalmente.
        let pid_sin_lotes = crear_producto(conn, "FEFO-2", "Sin lotes", 5_000)?;
        let venta_ok = ventas::confirmar_venta(
            conn,
            &actor,
            &entrada_venta(pid_sin_lotes, "FEFO-2", "Sin lotes", &[1_000]),
        )?;
        assert_eq!(venta_ok.items.len(), 1);
        assert_eq!(stock_producto(conn, pid_sin_lotes)?, 4_000);
        Ok(())
    })
}

#[test]
fn devolucion_dos_lineas_mismo_producto_restaura_stock_relativo() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto(conn, "DEV-1", "Producto devolución", 5_000)?;
        let venta = ventas::confirmar_venta(
            conn,
            &actor,
            &entrada_venta(pid, "DEV-1", "Producto devolución", &[1_000, 1_000]),
        )?;
        assert_eq!(stock_producto(conn, pid)?, 3_000);
        assert_eq!(venta.items.len(), 2);

        let items = venta
            .items
            .iter()
            .map(|it| EntradaItemDevolucion {
                venta_item_id: it.id,
                cantidad_milli: 1_000,
                series: Vec::new(),
            })
            .collect();
        let dev = devoluciones::registrar_devolucion(
            conn,
            &actor,
            &EntradaDevolucion {
                venta_id: venta.id,
                items,
                medio_pago_codigo: "efectivo".to_string(),
                repone_stock: true,
                motivo: "Devolución completa".to_string(),
            },
        )?;
        assert_eq!(dev.total_milli, 2_000);
        assert_eq!(stock_producto(conn, pid)?, 5_000);

        let mut stmt = conn.prepare(
            "SELECT stock_resultante_milli FROM movimientos_stock
             WHERE producto_id = ?1 AND tipo = 'devolucion'
             ORDER BY id ASC",
        )?;
        let kardex = stmt
            .query_map([pid], |r| r.get::<_, i64>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        assert_eq!(kardex, vec![4_000, 5_000]);
        Ok(())
    })
}

#[test]
fn sesion_renueva_ventana_solo_tras_un_minuto_y_login_sin_lock() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let admin = seguridad::resolver_sesion(conn, None)?;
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
            &admin,
            &EntradaUsuario {
                id: Some(admin_id),
                nombre: "Mostrador".to_string(),
                rol_id: admin_rol,
                pin: Some("4826".to_string()),
                activo: true,
            },
        )?;
        seguridad::actualizar_config_seguridad(
            conn,
            &admin,
            &ConfigSeguridad {
                seguridad_activa: true,
                sesion_ttl_min: 60,
                max_intentos_login: 5,
                bloqueo_login_min: 5,
            },
        )?;
        Ok(())
    })?;

    // PIN incorrecto falla con Argon2id fuera del lock; PIN correcto emite sesión.
    assert!(seguridad::iniciar_sesion_sin_lock(&bd, "Mostrador", "000000").is_err());
    let login = seguridad::iniciar_sesion_sin_lock(&bd, "Mostrador", "4826")?;
    let hash = seguridad::crypto::hashear_token_sesion(&login.token);

    let ahora_dt = Utc::now().with_timezone(&offset_argentina()).naive_local();
    let formato = "%Y-%m-%d %H:%M:%S";
    let hace_30s = (ahora_dt - Duration::seconds(30))
        .format(formato)
        .to_string();
    let hace_2min = (ahora_dt - Duration::minutes(2))
        .format(formato)
        .to_string();
    let sentinel = "2099-01-01 00:00:00".to_string();

    bd.con_conexion(|conn| {
        conn.execute(
            "UPDATE sesiones SET ultimo_uso_en = ?1, expira_en = ?2 WHERE token_hash = ?3",
            params![&hace_30s, &sentinel, &hash],
        )?;
        let ctx = seguridad::resolver_sesion(conn, Some(&login.token))?;
        assert_eq!(ctx.usuario_nombre, "Mostrador");
        let (ult, exp): (String, String) = conn.query_row(
            "SELECT ultimo_uso_en, expira_en FROM sesiones WHERE token_hash = ?1",
            [&hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        // Dentro de 1 minuto no se reescribe la sesión en cada IPC.
        assert_eq!(ult, hace_30s);
        assert_eq!(exp, sentinel);

        conn.execute(
            "UPDATE sesiones SET ultimo_uso_en = ?1 WHERE token_hash = ?2",
            params![&hace_2min, &hash],
        )?;
        let _ = seguridad::resolver_sesion(conn, Some(&login.token))?;
        let (ult2, exp2): (String, String) = conn.query_row(
            "SELECT ultimo_uso_en, expira_en FROM sesiones WHERE token_hash = ?1",
            [&hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_ne!(ult2, hace_2min);
        assert_ne!(exp2, sentinel);
        Ok(())
    })
}

fn preparar_mp(dir: &Path) -> Result<BaseDatos, ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor_t = seguridad::resolver_sesion(conn, None)?;
        cobros_digitales::guardar_config_cobro_digital(
            conn,
            &actor_t,
            &ConfigCobroDigital {
                mp_habilitado: true,
                mp_pos_external_id: "CAJA1".to_string(),
                mp_point_device_id: "PAX_A910__SMARTPOS1".to_string(),
                mp_sandbox: true,
                ..ConfigCobroDigital::default()
            },
        )?;
        Ok(())
    })?;
    guardar_token_mercadopago(&bd, dir, "TEST-ACCESS-TOKEN-SECRETO-123")?;
    Ok(bd)
}

#[test]
fn mercado_pago_sandbox_en_produccion_rechaza_orden_sin_http() -> Result<(), ErrorMostrador> {
    let dir = temp_dir_unico("mp_sandbox");
    let bd = preparar_mp(&dir)?;
    bd.con_conexion(|conn| {
        conn.execute(
            "INSERT INTO arca_config (id, ambiente, actualizado_en)
             VALUES (1, 'produccion', ?1)
             ON CONFLICT(id) DO UPDATE SET ambiente = 'produccion', actualizado_en = excluded.actualizado_en",
            [ahora_local_iso()],
        )?;
        Ok(())
    })?;
    let mock = TransporteMock::default();
    let res = mercadopago::crear_orden_mercadopago_qr_sin_lock(
        &bd, &dir, &mock, 150_050, "REF-SB", "Ticket", None,
    );
    assert!(matches!(res, Err(ErrorMostrador::Validacion(_))));
    assert!(mock.llamadas().is_empty());
    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn mercado_pago_idempotencia_por_referencia_y_reintentos_http() -> Result<(), ErrorMostrador> {
    let dir = temp_dir_unico("mp_idem");
    let bd = preparar_mp(&dir)?;

    // Dos órdenes con la misma referencia: solo una fila y se devuelve el cobro existente.
    let mock_dup = TransporteMock::con_respuestas(vec![
        RespuestaHttp {
            status: 201,
            cuerpo:
                r#"{"id":"ORD-DUP-1","status":"created","type_response":{"qr_data":"000201DUP"}}"#
                    .to_string(),
        },
        RespuestaHttp {
            status: 201,
            cuerpo:
                r#"{"id":"ORD-DUP-2","status":"created","type_response":{"qr_data":"000201DUP2"}}"#
                    .to_string(),
        },
    ]);
    bd.con_conexion(|conn| {
        let a = mercadopago::crear_orden_mercadopago_qr(
            conn, &dir, &mock_dup, 150_050, "REF-DUP", "Ticket", None,
        )?;
        let b = mercadopago::crear_orden_mercadopago_qr(
            conn, &dir, &mock_dup, 150_050, "REF-DUP", "Ticket", None,
        )?;
        assert_eq!(a.id, b.id);
        assert_eq!(
            contar(
                conn,
                "SELECT COUNT(*) FROM cobros_digitales WHERE external_reference = 'REF-DUP'"
            )?,
            1
        );
        Ok(())
    })?;

    // Reintentos ante 500 y 429 con backoff, preservando la idempotencia.
    let mock_retry = TransporteMock::con_respuestas(vec![
        RespuestaHttp {
            status: 500,
            cuerpo: "error interno".to_string(),
        },
        RespuestaHttp {
            status: 429,
            cuerpo: "rate limit".to_string(),
        },
        RespuestaHttp {
            status: 201,
            cuerpo:
                r#"{"id":"ORD-RETRY","status":"created","type_response":{"qr_data":"000201RT"}}"#
                    .to_string(),
        },
    ]);
    let orden = bd.con_conexion(|conn| {
        mercadopago::crear_orden_mercadopago_qr(
            conn,
            &dir,
            &mock_retry,
            150_050,
            "REF-RETRY",
            "Ticket",
            None,
        )
    })?;
    assert_eq!(orden.estado, "pendiente");
    assert_eq!(mock_retry.llamadas().len(), 3);

    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn migracion_013_y_purga_de_datos_historicos() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        // Tabla de logging local creada por migración 013.
        conn.execute(
            "INSERT INTO registro_errores (origen, codigo, mensaje, contexto, creado_en)
             VALUES ('test', 'E1', 'Error de prueba', '{}', ?1)",
            [ahora_local_iso()],
        )?;
        assert_eq!(contar(conn, "SELECT COUNT(*) FROM registro_errores")?, 1);

        let admin_id: i64 = conn.query_row(
            "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
            [],
            |r| r.get(0),
        )?;
        let ahora_dt = Utc::now().with_timezone(&offset_argentina()).naive_local();
        let formato = "%Y-%m-%d %H:%M:%S";
        let hace_100 = (ahora_dt - Duration::days(100))
            .format(formato)
            .to_string();
        let hace_10 = (ahora_dt - Duration::days(10))
            .format(formato)
            .to_string();
        let hace_40 = (ahora_dt - Duration::days(40))
            .format(formato)
            .to_string();

        conn.execute(
            "INSERT INTO sesiones (token_hash, usuario_id, creada_en, expira_en, revocada, ultimo_uso_en)
             VALUES ('vieja', ?1, ?2, ?2, 0, ?2)",
            params![admin_id, &hace_100],
        )?;
        conn.execute(
            "INSERT INTO sesiones (token_hash, usuario_id, creada_en, expira_en, revocada, ultimo_uso_en)
             VALUES ('reciente', ?1, ?2, '2099-01-01 00:00:00', 0, ?2)",
            params![admin_id, &hace_10],
        )?;
        conn.execute(
            "INSERT INTO intentos_login (usuario_nombre, exitoso, fecha) VALUES ('old', 0, ?1)",
            [&hace_40],
        )?;
        conn.execute(
            "INSERT INTO intentos_login (usuario_nombre, exitoso, fecha) VALUES ('new', 1, ?1)",
            [&hace_10],
        )?;

        db::purgar_datos_historicos(conn)?;

        let ses_viejas: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sesiones WHERE token_hash = 'vieja'",
            [],
            |r| r.get(0),
        )?;
        let ses_recientes: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sesiones WHERE token_hash = 'reciente'",
            [],
            |r| r.get(0),
        )?;
        let intentos_viejos: i64 = conn.query_row(
            "SELECT COUNT(*) FROM intentos_login WHERE usuario_nombre = 'old'",
            [],
            |r| r.get(0),
        )?;
        let intentos_nuevos: i64 = conn.query_row(
            "SELECT COUNT(*) FROM intentos_login WHERE usuario_nombre = 'new'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(ses_viejas, 0);
        assert_eq!(ses_recientes, 1);
        assert_eq!(intentos_viejos, 0);
        assert_eq!(intentos_nuevos, 1);
        Ok(())
    })
}

#[test]
fn respaldos_anti_bomb_rotacion_prefijos_y_parseo_fecha() -> Result<(), ErrorMostrador> {
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    let dir = temp_dir_unico("respaldos_r2b");
    let dir_resp = dir.join("respaldos");
    std::fs::create_dir_all(&dir_resp)?;

    // 1. Gzip cuyo contenido descomprimido supera el límite: debe rechazarse.
    let ruta_bomb = dir_resp.join("mostrador_20261228_120000_000.sqlite.gz");
    {
        let f = std::fs::File::create(&ruta_bomb)?;
        let mut enc = GzEncoder::new(f, Compression::default());
        enc.write_all(&vec![b'A'; 4096])?;
        enc.finish()?;
    }
    let err_bomb = crate::reportes::respaldos::preparar_archivo_restauracion_con_limite(
        &dir,
        "mostrador_20261228_120000_000.sqlite.gz",
        1024,
    );
    assert!(matches!(err_bomb, Err(ErrorMostrador::Validacion(_))));

    // 2. Parseo con strip_prefix("pre_update_") y strip_suffix(".sqlite.gz").
    let fecha_pre = crate::reportes::respaldos::extraer_fecha_iso_respaldo(
        "pre_update_20261228_143025_123.sqlite.gz",
        &ruta_bomb,
    );
    assert_eq!(fecha_pre, "2026-12-28T14:30:25-03:00");

    // 3. Rotación independiente de pre_restore_ y pre_update_ (conserva los últimos 5).
    for i in 1..=7 {
        std::fs::write(
            dir_resp.join(format!("pre_restore_20261228_12000{i}_000.sqlite.gz")),
            b"ok",
        )?;
        std::fs::write(
            dir_resp.join(format!("pre_update_20261228_12000{i}_000.sqlite.gz")),
            b"ok",
        )?;
    }
    crate::reportes::respaldos::aplicar_retencion_prefijo(&dir_resp, "pre_restore_", 5);
    crate::reportes::respaldos::aplicar_retencion_prefijo(&dir_resp, "pre_update_", 5);
    let cant_pre_restore = std::fs::read_dir(&dir_resp)?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("pre_restore_"))
        .count();
    let cant_pre_update = std::fs::read_dir(&dir_resp)?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("pre_update_"))
        .count();
    assert_eq!(cant_pre_restore, 5);
    assert_eq!(cant_pre_update, 5);

    // 4. Restauración exitosa invalida la caché de integridad.
    let bd = BaseDatos::abrir(&dir)?;
    let _ = bd.obtener_estado(env!("CARGO_PKG_VERSION"), true, true)?;
    let bk =
        bd.con_conexion(|conn| crate::reportes::respaldos::crear_respaldo_comprimido(conn, &dir))?;
    let res = bd.restaurar_respaldo(&bk.nombre)?;
    assert!(res.restaurado);
    let estado = bd.obtener_estado(env!("CARGO_PKG_VERSION"), true, true)?;
    assert!(estado.integridad_ok);
    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn arca_bloquea_produccion_con_mp_sandbox_y_mp_conflicto_monto() -> Result<(), ErrorMostrador> {
    let dir = temp_dir_unico("arca_mp_r2b");
    std::fs::create_dir_all(&dir)?;
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor_t = seguridad::resolver_sesion(conn, None)?;
        cobros_digitales::guardar_config_cobro_digital(
            conn,
            &actor_t,
            &ConfigCobroDigital {
                mp_habilitado: true,
                mp_sandbox: true,
                mp_pos_external_id: "CAJA1".to_string(),
                ..ConfigCobroDigital::default()
            },
        )?;
        assert!(matches!(
            crate::comandos::arca::validar_arca_sin_mp_sandbox(conn, "produccion"),
            Err(ErrorMostrador::Validacion(_))
        ));
        assert!(crate::comandos::arca::validar_arca_sin_mp_sandbox(conn, "homologacion").is_ok());

        // Misma external_reference con monto distinto devuelve CONFLICTO.
        conn.execute(
            "INSERT INTO cobros_digitales
                (proveedor, external_reference, order_id, monto_centavos, estado,
                 qr_payload, raw_estado_json, intentos, ultimo_error, creado_en, actualizado_en)
             VALUES ('mercadopago_qr', 'REF-DUP-1', 'ORD-1', 10000, 'pendiente',
                     'qr', '{}', 1, '', '2026-12-28T00:00:00-03:00', '2026-12-28T00:00:00-03:00')",
            [],
        )?;
        let actor_t = seguridad::resolver_sesion(conn, None)?;
        cobros_digitales::guardar_config_cobro_digital(
            conn,
            &actor_t,
            &ConfigCobroDigital {
                mp_habilitado: true,
                mp_sandbox: false,
                mp_pos_external_id: "CAJA1".to_string(),
                ..ConfigCobroDigital::default()
            },
        )?;
        guardar_token_mercadopago(&mut *conn, &dir, "APP_USR-prod-token-valido-123")?;
        let tr = TransporteMock::con_respuestas(vec![RespuestaHttp {
            status: 201,
            cuerpo: "{\"id\":\"ORD-2\",\"status\":\"created\",\"type_response\":{\"qr_data\":\"000201\"}}".to_string(),
        }]);
        let res_conflicto = mercadopago::crear_orden_mercadopago_qr(
            conn,
            &dir,
            &tr,
            25_000,
            "REF-DUP-1",
            "Cobro distinto",
            None,
        );
        assert!(matches!(res_conflicto, Err(ErrorMostrador::Conflicto(_))));
        Ok(())
    })?;
    limpiar_dir(&dir);
    Ok(())
}

#[test]
fn ventas_rechaza_subpago_de_5_pesos_y_abonado_negativo() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto(conn, "PAG-ESTRIC", "Producto pago estricto", 10_000)?;

        // Subpago de $5 (500 cent.) debe rechazarse incluso con redondeo_pesos = 10.
        let mut subpago = entrada_venta(pid, "PAG-ESTRIC", "Producto pago estricto", &[1_000]);
        subpago.pagos[0].monto_centavos -= 500;
        subpago.abonado_centavos = subpago.pagos[0].monto_centavos;
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor, &subpago),
            Err(ErrorMostrador::Validacion(_))
        ));

        // Abonado negativo debe rechazarse explícitamente.
        let mut neg = entrada_venta(pid, "PAG-ESTRIC", "Producto pago estricto", &[1_000]);
        neg.abonado_centavos = -100;
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor, &neg),
            Err(ErrorMostrador::Validacion(_))
        ));
        Ok(())
    })
}
