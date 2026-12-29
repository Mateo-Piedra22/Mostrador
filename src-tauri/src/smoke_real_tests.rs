//! Smoke E2E real sobre backend Tauri + SQLite en disco temporal (sin mocks, sin `:memory:`):
//! arranque, migraciones 001–018, venta, anulación, respaldo cifrado y reapertura.

use std::fs;

use rusqlite::params;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::reportes::cifrado_respaldo::MAGIC;
use crate::reportes::respaldos;
use crate::seguridad;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

#[test]
fn smoke_real_backend_sqlite_temporal_flujo_completo() -> Result<(), ErrorMostrador> {
    let dir = std::env::temp_dir().join(format!(
        "mostrador_smoke_real_{}_{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    fs::create_dir_all(&dir)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear temporal: {e}")))?;

    let resultado = (|| -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::abrir(&dir)?;
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            caja::abrir_turno(
                conn,
                &actor,
                &EntradaAbrirTurno {
                    fondo_inicial_centavos: 0,
                    nota: String::new(),
                },
            )?;
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('SMOKE-1', 'Producto smoke', 50000, 100000, 5000, 1, '2026-12-29 10:00:00')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            let entrada = EntradaConfirmarVenta {
                items: vec![EntradaItemVenta {
                    producto_id: Some(pid),
                    variante_id: None,
                    serie_id: None,
                    series: Vec::new(),
                    sku: "SMOKE-1".to_string(),
                    nombre: "Producto smoke".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1000,
                    precio_unit_centavos: 100000,
                    costo_unit_centavos: 50000,
                    alicuota_iva_bps: 2100,
                    nota: String::new(),
                }],
                pagos: vec![EntradaPagoVenta {
                    medio_pago_codigo: "qr".to_string(),
                    monto_centavos: 100000,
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
            };
            let venta = ventas::confirmar_venta(conn, &actor, &entrada)?;
            let stock_vendido: i64 =
                conn.query_row("SELECT stock_milli FROM productos WHERE id = ?1", [pid], |r| {
                    r.get(0)
                })?;
            assert_eq!(stock_vendido, 4000);
            ventas::anular_venta(conn, &actor, venta.id, "Smoke de anulación")?;
            let stock_anulado: i64 =
                conn.query_row("SELECT stock_milli FROM productos WHERE id = ?1", [pid], |r| {
                    r.get(0)
                })?;
            assert_eq!(stock_anulado, 5000);
            conn.execute(
                "INSERT INTO presupuesto_items
                    (presupuesto_id, producto_id, variante_id, serie_id, sku, nombre, variante, unidad,
                     cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
                 VALUES (1, ?1, NULL, NULL, 'SMOKE-1', 'Producto smoke', '', 'u.', 1000, 100000, 50000, 2100, 100000)",
                params![pid],
            ).ok();
            Ok(())
        })?;

        bd.con_conexion(|conn| {
            let estado_invalido = conn.execute(
                "INSERT INTO presupuestos (fecha, subtotal_centavos, total_centavos, estado)
                 VALUES ('2026-12-29', 1000, 1000, 'invalido')",
                [],
            );
            assert!(
                estado_invalido.is_err(),
                "presupuestos.estado debe tener CHECK"
            );
            let cola_invalida = conn.execute(
                "INSERT INTO cola_arca (tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
                 VALUES (6, 1, 'invalido', '{}', '2026-12-29T10:00:00-03:00', '2026-12-29T10:00:00-03:00')",
                [],
            );
            assert!(cola_invalida.is_err(), "cola_arca.estado debe tener CHECK");
            conn.execute(
                "UPDATE categorias SET color = 'a' WHERE id = (SELECT MIN(id) FROM categorias)",
                [],
            )?;
            Ok(())
        })?;
        let respaldo = respaldos::crear_respaldo_comprimido_sin_lock_con_passphrase(
            &bd,
            &dir,
            Some("clave-smoke"),
        )?;
        let bytes = fs::read(dir.join("respaldos").join(&respaldo.nombre))
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer respaldo smoke: {e}")))?;
        assert!(bytes.starts_with(MAGIC), "El respaldo debe estar cifrado");
        drop(bd);

        let reabierta = BaseDatos::abrir(&dir)?;
        reabierta.con_conexion(|conn| {
            let ventas_n: i64 = conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0))?;
            assert_eq!(ventas_n, 1);
            let col_venta: i64 = conn.query_row(
                "SELECT COUNT(*) FROM pragma_table_info('venta_items') WHERE name = 'serie_id'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(col_venta, 1);
            let col_pres: i64 = conn.query_row(
                "SELECT COUNT(*) FROM pragma_table_info('presupuesto_items') WHERE name = 'variante_id'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(col_pres, 1);
            let color_migrado: String = conn.query_row(
                "SELECT color FROM categorias WHERE id = (SELECT MIN(id) FROM categorias)",
                [],
                |r| r.get(0),
            )?;
            assert!(
                color_migrado.starts_with("var(--cat-"),
                "La categoría legada debe migrar a token var(--cat-*)"
            );
            Ok(())
        })?;
        Ok(())
    })();

    if let Err(err) = fs::remove_dir_all(&dir) {
        eprintln!("No se pudo limpiar temporal smoke real: {err}");
    }
    resultado
}
