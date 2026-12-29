use super::*;
use crate::db::BaseDatos;

#[test]
fn preferencias_ui_normaliza_sin_perder_claves_existentes() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        conn.execute(
            "UPDATE perfil_comercio SET preferencias_json = ?1 WHERE id = 1",
            [r#"{"atajos":true,"paleta":"lino"}"#],
        )?;
        aplicar_preferencias_ui(conn)?;
        let cambios_antes = conn.total_changes();
        conn.execute_batch(include_str!("sql/012_preferencias_ui.sql"))?;
        assert_eq!(
            conn.total_changes(),
            cambios_antes,
            "012_preferencias_ui.sql no debe reescribir filas ya normalizadas"
        );
        aplicar_preferencias_ui(conn)?;
        let json: String = conn.query_row(
            "SELECT preferencias_json FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let doc: serde_json::Value =
            serde_json::from_str(&json).map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
        assert_eq!(doc["atajos"], true);
        assert_eq!(doc["paleta"], "lino");
        assert_eq!(doc["tema"], "papel");
        assert_eq!(doc["sidebar_colapsada"], false);
        assert_eq!(doc["densidad"], "comoda");
        assert_eq!(doc["toast_posicion"], "top-right");
        assert_eq!(doc["tabs"], serde_json::json!({}));
        assert_eq!(doc["filtros"], serde_json::json!({}));
        assert_eq!(doc["pos"], serde_json::json!({}));

        conn.execute(
            "UPDATE perfil_comercio SET preferencias_json = ?1 WHERE id = 1",
            [r#"{"sidebar_colapsada":true,"densidad":"compacta","tabs":{"ventas":"todo"}}"#],
        )?;
        aplicar_preferencias_ui(conn)?;
        let json2: String = conn.query_row(
            "SELECT preferencias_json FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let doc2: serde_json::Value =
            serde_json::from_str(&json2).map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
        assert_eq!(doc2["sidebar_colapsada"], true);
        assert_eq!(doc2["densidad"], "compacta");
        assert_eq!(doc2["tabs"]["ventas"], "todo");
        Ok(())
    })
}

#[test]
fn migraciones_r1_actualizan_ventas_idempotencia_y_conteos_cero() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
            // Simular tablas legacy creadas antes de R1.
            conn.execute_batch(
                "DROP TABLE IF EXISTS ventas_idempotencia;
                 CREATE TABLE ventas_idempotencia (
                     clave TEXT PRIMARY KEY,
                     venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
                     creado_en TEXT NOT NULL
                 );
                 DROP TABLE IF EXISTS conteos_moviles;
                 CREATE TABLE conteos_moviles (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     idempotency_key TEXT NOT NULL UNIQUE,
                     codigo TEXT NOT NULL,
                     producto_id INTEGER,
                     sku TEXT NOT NULL DEFAULT '',
                     nombre_producto TEXT NOT NULL DEFAULT '',
                     cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
                     dispositivo_nombre TEXT NOT NULL DEFAULT '',
                     estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aplicado', 'descartado')),
                     creado_en TEXT NOT NULL,
                     actualizado_en TEXT NOT NULL,
                     FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
                 );
                 INSERT INTO conteos_moviles
                     (idempotency_key, codigo, cantidad_milli, creado_en, actualizado_en)
                 VALUES ('LEG-1', 'SKU-LEG', 2000, '2026-01-01 00:00:00', '2026-01-01 00:00:00');",
            )?;

            aplicar_integridad_idempotencia_columnas(conn)?;
            aplicar_conteos_moviles_permite_cero(conn)?;
            // Segunda pasada idempotente.
            aplicar_integridad_idempotencia_columnas(conn)?;
            aplicar_conteos_moviles_permite_cero(conn)?;

            let cols: HashSet<String> = {
                let mut stmt = conn.prepare("PRAGMA table_info(ventas_idempotencia)")?;
                let filas = stmt.query_map([], |r| r.get::<_, String>(1))?;
                let mut set = HashSet::new();
                for f in filas {
                    set.insert(f?);
                }
                set
            };
            assert!(cols.contains("usuario_id"));
            assert!(cols.contains("payload_hash"));

            conn.execute(
                "INSERT INTO conteos_moviles
                     (idempotency_key, codigo, cantidad_milli, creado_en, actualizado_en)
                 VALUES ('LEG-0', 'SKU-CERO', 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00')",
                [],
            )?;
            let total_filas: i64 =
                conn.query_row("SELECT COUNT(*) FROM conteos_moviles", [], |r| r.get(0))?;
            assert_eq!(total_filas, 2);
            Ok(())
        })
}

#[test]
fn migraciones_012_a_015_registran_version_15_y_013_tolera_turnos_duplicados(
) -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
            assert_eq!(version_actual(conn)?, VERSION_ESQUEMA_ACTUAL);
            for ver in 12..=15_i64 {
                let existe: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM schema_migrations WHERE version = ?1",
                    [ver],
                    |r| r.get(0),
                )?;
                assert_eq!(existe, 1);
            }

            // Simular base heredada con 2 turnos abiertos en la misma caja antes de crear el índice único.
            conn.execute_batch(
                "DROP INDEX IF EXISTS uq_turnos_caja_abierto;
                 INSERT INTO turnos_caja (caja_id, abierto_en, abierto)
                 VALUES (1, '2026-01-01 09:00:00', 1), (1, '2026-01-01 10:00:00', 1);",
            )?;
            aplicar_integridad_operativa(conn)?;
            let hay_indice_dup: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'uq_turnos_caja_abierto'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(hay_indice_dup, 0);
            let logs_dup: i64 = conn.query_row(
                "SELECT COUNT(*) FROM registro_errores WHERE codigo = 'TURNOS_DUPLICADOS_013'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(logs_dup, 1);

            // Al cerrar el turno duplicado y reejecutar, el índice único se crea automáticamente.
            conn.execute(
                "UPDATE turnos_caja SET abierto = 0 WHERE abierto_en = '2026-01-01 09:00:00'",
                [],
            )?;
            aplicar_integridad_operativa(conn)?;
            let hay_indice_ok: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'uq_turnos_caja_abierto'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(hay_indice_ok, 1);
            Ok(())
        })
}

#[test]
fn migracion_017_migra_desde_016_preserva_datos_restringe_fks_y_checks(
) -> Result<(), ErrorMostrador> {
    let mut conn = Connection::open_in_memory()?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    ejecutar_migraciones(&mut conn)?;
    crate::db::semilla::sembrar_maestros(&conn)?;

    // Simular esquema 016 con datos reales antes de aplicar 017.
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
    conn.execute_batch(
            "DELETE FROM schema_migrations WHERE version = 17;
             DROP TABLE IF EXISTS proveedor_movimientos;
             CREATE TABLE proveedor_movimientos (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 proveedor_id INTEGER NOT NULL,
                 fecha TEXT NOT NULL,
                 tipo TEXT NOT NULL,
                 referencia_id INTEGER,
                 monto_centavos INTEGER NOT NULL,
                 nota TEXT NOT NULL DEFAULT '',
                 FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE CASCADE
             );
             DROP TABLE IF EXISTS movimientos_stock;
             CREATE TABLE movimientos_stock (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 fecha TEXT NOT NULL,
                 producto_id INTEGER NOT NULL,
                 sku TEXT NOT NULL,
                 producto_nombre TEXT NOT NULL,
                 tipo TEXT NOT NULL,
                 delta_milli INTEGER NOT NULL,
                 stock_resultante_milli INTEGER NOT NULL,
                 motivo TEXT NOT NULL DEFAULT '',
                 referencia_id INTEGER,
                 usuario_id INTEGER,
                 FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
                 FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
             );
             DROP TABLE IF EXISTS historial_precios;
             CREATE TABLE historial_precios (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 fecha TEXT NOT NULL,
                 producto_id INTEGER NOT NULL,
                 sku TEXT NOT NULL,
                 producto_nombre TEXT NOT NULL,
                 campo TEXT NOT NULL,
                 valor_anterior_centavos INTEGER NOT NULL,
                 valor_nuevo_centavos INTEGER NOT NULL,
                 origen TEXT NOT NULL,
                 motivo TEXT NOT NULL DEFAULT '',
                 usuario_id INTEGER,
                 usuario_nombre TEXT NOT NULL DEFAULT 'sistema',
                 FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
                 FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
             );
             DROP TABLE IF EXISTS producto_series;
             CREATE TABLE producto_series (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 producto_id INTEGER NOT NULL,
                 variante_id INTEGER,
                 serie TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 estado TEXT NOT NULL DEFAULT 'disponible',
                 venta_id INTEGER,
                 garantia_dias INTEGER NOT NULL DEFAULT 180 CHECK (garantia_dias >= 0),
                 nota TEXT NOT NULL DEFAULT '',
                 creado_en TEXT NOT NULL,
                 FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
                 FOREIGN KEY (variante_id) REFERENCES producto_variantes(id) ON DELETE SET NULL,
                 FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL
             );
             DROP TABLE IF EXISTS venta_pagos;
             CREATE TABLE venta_pagos (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 venta_id INTEGER NOT NULL,
                 medio_pago_codigo TEXT NOT NULL,
                 monto_centavos INTEGER NOT NULL,
                 cuotas INTEGER NOT NULL DEFAULT 1,
                 referencia TEXT NOT NULL DEFAULT '',
                 FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE
             );
             DROP TABLE IF EXISTS devoluciones;
             CREATE TABLE devoluciones (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 fecha TEXT NOT NULL,
                 venta_id INTEGER NOT NULL,
                 turno_id INTEGER,
                 usuario_id INTEGER,
                 cliente_id INTEGER,
                 medio_pago_codigo TEXT NOT NULL,
                 reembolso_centavos INTEGER NOT NULL,
                 costo_centavos INTEGER NOT NULL,
                 iva_centavos INTEGER NOT NULL DEFAULT 0,
                 repone_stock INTEGER NOT NULL DEFAULT 1,
                 motivo TEXT NOT NULL,
                 FOREIGN KEY (venta_id) REFERENCES ventas(id),
                 FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL,
                 FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
                 FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL
             );
             INSERT INTO proveedores (nombre) VALUES ('Prov 017');
             INSERT INTO productos (sku, nombre, precio_centavos, actualizado_en)
                 VALUES ('SKU-017', 'Prod 017', 10000, '2026-12-28 00:00:00');
             INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos)
                 VALUES ('2026-12-28 00:00:00', 10000, 10000, 5000);
             INSERT INTO proveedor_movimientos (proveedor_id, fecha, tipo, monto_centavos)
                 VALUES (1, '2026-12-28 00:00:00', 'compra', 5000);
             INSERT INTO movimientos_stock (fecha, producto_id, sku, producto_nombre, tipo, delta_milli, stock_resultante_milli)
                 VALUES ('2026-12-28 00:00:00', 1, 'SKU-017', 'Prod 017', 'ajuste', 1000, 1000);
             INSERT INTO historial_precios (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos, valor_nuevo_centavos, origen)
                 VALUES ('2026-12-28 00:00:00', 1, 'SKU-017', 'Prod 017', 'precio', 9000, 10000, 'manual');
             INSERT INTO producto_series (producto_id, serie, estado, creado_en)
                 VALUES (1, 'SN-017', 'disponible', '2026-12-28 00:00:00');
             INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (1, 'efectivo', 10000, 1);
             INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, repone_stock, motivo)
                 VALUES ('2026-12-28 00:01:00', 1, 'efectivo', 10000, 5000, 1, 'Prueba');",
        )?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;

    // Ejecutar 017 dos veces (idempotente).
    aplicar_integridad_restricciones(&mut conn)?;
    aplicar_integridad_restricciones(&mut conn)?;

    assert_eq!(version_actual(&conn)?, 18);
    for tabla in [
        "proveedor_movimientos",
        "movimientos_stock",
        "historial_precios",
        "producto_series",
        "venta_pagos",
        "devoluciones",
    ] {
        let cant: i64 =
            conn.query_row(&format!("SELECT COUNT(*) FROM {tabla}"), [], |r| r.get(0))?;
        assert_eq!(cant, 1, "Se esperaba preservar 1 fila en {tabla}");
    }

    // ON DELETE RESTRICT impide borrar entidades con historial.
    assert!(conn
        .execute("DELETE FROM proveedores WHERE id = 1", [])
        .is_err());
    assert!(conn
        .execute("DELETE FROM productos WHERE id = 1", [])
        .is_err());
    assert!(conn
        .execute("DELETE FROM medios_pago WHERE codigo = 'efectivo'", [])
        .is_err());

    // CHECKs y FK medio_pago_codigo rechazan valores inválidos.
    assert!(conn
        .execute(
            "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (1, 'inexistente', 1000, 1)",
            [],
        )
        .is_err());
    assert!(conn
        .execute(
            "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (1, 'efectivo', 1000, 0)",
            [],
        )
        .is_err());
    assert!(conn
        .execute(
            "INSERT INTO producto_series (producto_id, serie, estado, creado_en)
                 VALUES (1, 'SN-BAD', 'inventado', '2026-12-28 00:00:00')",
            [],
        )
        .is_err());
    assert!(conn
            .execute(
                "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, repone_stock, motivo)
                 VALUES ('2026-12-28 00:02:00', 1, 'efectivo', 100, 0, 2, 'Mal flag')",
                [],
            )
            .is_err());
    assert!(conn
            .execute(
                "INSERT INTO historial_precios (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos, valor_nuevo_centavos, origen)
                 VALUES ('2026-12-28 00:02:00', 1, 'SKU-017', 'Prod 017', 'precio', 100, -1, 'manual')",
                [],
            )
            .is_err());
    Ok(())
}
