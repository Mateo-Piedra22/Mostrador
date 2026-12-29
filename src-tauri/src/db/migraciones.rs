//! Ejecución idempotente y versionada de migraciones de esquema SQLite.

use std::collections::HashSet;

use rusqlite::Connection;

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Versión de esquema SQLite soportada por esta compilación de Mostrador.
pub const VERSION_ESQUEMA_ACTUAL: i64 = 17;

/// Definición de una migración embebida en el binario.
struct Migracion {
    version: i64,
    nombre: &'static str,
    sql: &'static str,
}

const MIGRACIONES: &[Migracion] = &[
    Migracion {
        version: 1,
        nombre: "esquema_inicial_multirubro_arca",
        sql: include_str!("sql/001_esquema_inicial.sql"),
    },
    Migracion {
        version: 2,
        nombre: "seguridad_sesiones_y_auditoria",
        sql: include_str!("sql/002_seguridad_y_sesiones.sql"),
    },
    Migracion {
        version: 3,
        nombre: "catalogo_precios_y_balanza",
        sql: include_str!("sql/003_catalogo_precios_historial.sql"),
    },
    Migracion {
        version: 4,
        nombre: "impresion_y_respaldos",
        sql: include_str!("sql/004_impresion_y_respaldos.sql"),
    },
    Migracion {
        version: 5,
        nombre: "arca_y_cobros_digitales",
        sql: include_str!("sql/005_arca_y_cobros_digitales.sql"),
    },
    Migracion {
        version: 6,
        nombre: "integridad_y_ley25326",
        sql: include_str!("sql/006_integridad_y_ley25326.sql"),
    },
    Migracion {
        version: 7,
        nombre: "perfil_imagenes_sku_series",
        sql: include_str!("sql/007_perfil_imagenes_sku_series.sql"),
    },
    Migracion {
        version: 8,
        nombre: "arca_y_mercadopago_real",
        sql: include_str!("sql/008_arca_y_mercadopago_real.sql"),
    },
    Migracion {
        version: 9,
        nombre: "escaner_movil_conteos",
        sql: include_str!("sql/009_escaner_movil.sql"),
    },
    Migracion {
        version: 10,
        nombre: "indices_y_integridad",
        sql: include_str!("sql/010_indices_y_integridad.sql"),
    },
    Migracion {
        version: 11,
        nombre: "integridad_idempotencia",
        sql: include_str!("sql/011_integridad_idempotencia.sql"),
    },
];

/// Aplica todas las migraciones pendientes en orden dentro de transacciones atómicas.
/// Rechaza abrir bases creadas por una versión más nueva de la aplicación.
pub fn ejecutar_migraciones(conn: &mut Connection) -> Result<usize, ErrorMostrador> {
    let user_ver: i64 = conn.query_row("PRAGMA user_version;", [], |r| r.get(0))?;
    if user_ver > VERSION_ESQUEMA_ACTUAL {
        return Err(ErrorMostrador::BaseDatos(format!(
            "La base de datos requiere una versión más nueva de Mostrador (esquema {user_ver}, soportado {VERSION_ESQUEMA_ACTUAL})."
        )));
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            nombre TEXT NOT NULL,
            aplicada_en TEXT NOT NULL
        );",
    )?;
    let ver_reg = version_actual(conn)?;
    if ver_reg > VERSION_ESQUEMA_ACTUAL {
        return Err(ErrorMostrador::BaseDatos(format!(
            "La base de datos tiene migraciones más nuevas (versión {ver_reg}, soportada {VERSION_ESQUEMA_ACTUAL}). Actualizá Mostrador antes de abrirla."
        )));
    }

    let mut aplicadas = 0_usize;
    for mig in MIGRACIONES {
        let ya_existe: i64 = conn.query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = ?1",
            [mig.version],
            |row| row.get(0),
        )?;
        if ya_existe > 0 {
            continue;
        }
        let tx = conn.transaction()?;
        tx.execute_batch(mig.sql)?;
        tx.execute(
            "INSERT INTO schema_migrations (version, nombre, aplicada_en) VALUES (?1, ?2, ?3)",
            rusqlite::params![mig.version, mig.nombre, ahora_local_iso()],
        )?;
        tx.commit()?;
        aplicadas += 1;
    }

    aplicar_preferencias_ui(conn)?;
    aplicar_integridad_operativa(conn)?;
    aplicar_alertas_descartadas(conn)?;
    aplicar_usuario_preferencias(conn)?;
    aplicar_integridad_idempotencia_columnas(conn)?;
    aplicar_conteos_moviles_permite_cero(conn)?;
    aplicar_snapshot_y_fks(conn)?;
    aplicar_integridad_restricciones(conn)?;
    conn.execute_batch(&format!("PRAGMA user_version = {VERSION_ESQUEMA_ACTUAL};"))?;
    Ok(aplicadas)
}

/// Registra de forma idempotente una versión aplicada en `schema_migrations`.
fn registrar_version_migracion(
    conn: &Connection,
    version: i64,
    nombre: &str,
) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT OR IGNORE INTO schema_migrations (version, nombre, aplicada_en)
         VALUES (?1, ?2, ?3)",
        rusqlite::params![version, nombre, ahora_local_iso()],
    )?;
    Ok(())
}

/// Cuenta cuántas cajas tienen más de un turno abierto en simultáneo.
pub fn contar_cajas_con_turnos_duplicados(conn: &Connection) -> Result<i64, ErrorMostrador> {
    let cant: i64 = conn.query_row(
        "SELECT COUNT(*) FROM (
            SELECT caja_id FROM turnos_caja WHERE abierto = 1 GROUP BY caja_id HAVING COUNT(*) > 1
        )",
        [],
        |r| r.get(0),
    )?;
    Ok(cant)
}

/// Agrega de forma idempotente `usuario_id` y `payload_hash` a `ventas_idempotencia`
/// para bases creadas antes de R1 (N-P0-03), sin alterar `schema_migrations`.
fn aplicar_integridad_idempotencia_columnas(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let columnas: HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(ventas_idempotencia)")?;
        let filas = stmt.query_map([], |fila| fila.get::<_, String>(1))?;
        let mut conjunto = HashSet::new();
        for fila in filas {
            conjunto.insert(fila?);
        }
        conjunto
    };
    if columnas.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction()?;
    if !columnas.contains("usuario_id") {
        tx.execute(
            "ALTER TABLE ventas_idempotencia ADD COLUMN usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL",
            [],
        )?;
    }
    if !columnas.contains("payload_hash") {
        tx.execute(
            "ALTER TABLE ventas_idempotencia ADD COLUMN payload_hash TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    tx.execute(
        "CREATE INDEX IF NOT EXISTS idx_ventas_idempotencia_usuario_id ON ventas_idempotencia(usuario_id)",
        [],
    )?;
    tx.commit()?;
    Ok(())
}

/// Permite `cantidad_milli = 0` en `conteos_moviles` para conteos físicos reales (N-P0-02).
///
/// Solo reconstruye la tabla si el DDL vigente todavía conserva `cantidad_milli > 0`.
fn aplicar_conteos_moviles_permite_cero(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let ddl: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'conteos_moviles'",
            [],
            |r| r.get(0),
        )
        .ok();
    let Some(sql_actual) = ddl else {
        return Ok(());
    };
    if !sql_actual.contains("cantidad_milli > 0") {
        return Ok(());
    }
    let tx = conn.transaction()?;
    tx.execute_batch(
        "CREATE TABLE conteos_moviles_nueva (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            idempotency_key TEXT NOT NULL UNIQUE,
            codigo TEXT NOT NULL,
            producto_id INTEGER,
            sku TEXT NOT NULL DEFAULT '',
            nombre_producto TEXT NOT NULL DEFAULT '',
            cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli >= 0),
            dispositivo_nombre TEXT NOT NULL DEFAULT '',
            estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aplicado', 'descartado')),
            creado_en TEXT NOT NULL,
            actualizado_en TEXT NOT NULL,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
        );
        INSERT INTO conteos_moviles_nueva
            (id, idempotency_key, codigo, producto_id, sku, nombre_producto, cantidad_milli,
             dispositivo_nombre, estado, creado_en, actualizado_en)
        SELECT id, idempotency_key, codigo, producto_id, sku, nombre_producto, cantidad_milli,
               dispositivo_nombre, estado, creado_en, actualizado_en
        FROM conteos_moviles;
        DROP TABLE conteos_moviles;
        ALTER TABLE conteos_moviles_nueva RENAME TO conteos_moviles;
        CREATE INDEX IF NOT EXISTS idx_conteos_moviles_estado_id ON conteos_moviles(estado, id DESC);
        CREATE INDEX IF NOT EXISTS idx_conteos_moviles_producto_id ON conteos_moviles(producto_id);",
    )?;
    tx.commit()?;
    Ok(())
}

/// Aplica de forma idempotente y segura la migración 013 (tabla `registro_errores`,
/// índices de purga e índice único `uq_turnos_caja_abierto`) registrando la versión 13.
///
/// Si una base histórica ya posee dos o más turnos abiertos en la misma caja, evita fallar
/// en el arranque (`exit(1)` mudo): registra el conflicto en `registro_errores`, deja
/// constancia en stderr y omite crear `uq_turnos_caja_abierto` hasta que se cierren los
/// duplicados. En aperturas posteriores, vuelve a intentar crearlo automáticamente.
fn aplicar_integridad_operativa(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let tx = conn.transaction()?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS registro_errores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            origen TEXT NOT NULL,
            codigo TEXT NOT NULL DEFAULT '',
            mensaje TEXT NOT NULL,
            contexto TEXT NOT NULL DEFAULT '',
            creado_en TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_registro_errores_fecha ON registro_errores(creado_en);
        CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expira_en);
        CREATE INDEX IF NOT EXISTS idx_intentos_login_fecha ON intentos_login(fecha);",
    )?;
    let duplicados = contar_cajas_con_turnos_duplicados(&tx)?;
    if duplicados == 0 {
        tx.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_turnos_caja_abierto
                 ON turnos_caja(caja_id) WHERE abierto = 1;",
        )?;
    } else {
        let detalle = format!(
            "Se detectaron {duplicados} caja(s) con múltiples turnos abiertos. Cerrá los turnos duplicados para activar la restricción única de turno por caja."
        );
        eprintln!("Advertencia migración 013: {detalle}");
        crate::logging::registrar_error_db(
            &tx,
            "migracion",
            "TURNOS_DUPLICADOS_013",
            &detalle,
            "013_integridad_operativa",
        )?;
    }
    registrar_version_migracion(&tx, 13, "integridad_operativa")?;
    tx.commit()?;
    Ok(())
}

/// Aplica de forma idempotente la migración 014 (`alertas_descartadas` e índices)
/// y registra la versión 14 en `schema_migrations`.
fn aplicar_alertas_descartadas(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let tx = conn.transaction()?;
    tx.execute_batch(include_str!("sql/014_alertas_descartadas.sql"))?;
    registrar_version_migracion(&tx, 14, "alertas_descartadas")?;
    tx.commit()?;
    Ok(())
}

/// Aplica de forma idempotente la migración 015 (`usuario_preferencias`) y registra la versión 15.
fn aplicar_usuario_preferencias(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let tx = conn.transaction()?;
    tx.execute_batch(include_str!("sql/015_usuario_preferencias.sql"))?;
    registrar_version_migracion(&tx, 15, "usuario_preferencias")?;
    tx.commit()?;
    Ok(())
}

/// Asegura las columnas de preferencias de interfaz, normaliza `preferencias_json` sin perder
/// claves y registra la versión 12 en `schema_migrations`.
fn aplicar_preferencias_ui(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let columnas: HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(perfil_comercio)")?;
        let filas = stmt.query_map([], |fila| fila.get::<_, String>(1))?;
        let mut conjunto = HashSet::new();
        for fila in filas {
            conjunto.insert(fila?);
        }
        conjunto
    };
    let tx = conn.transaction()?;
    if !columnas.contains("preferencias_json") {
        tx.execute(
            "ALTER TABLE perfil_comercio ADD COLUMN preferencias_json TEXT NOT NULL DEFAULT '{}'",
            [],
        )?;
    }
    if !columnas.contains("tema_guardado_en") {
        tx.execute(
            "ALTER TABLE perfil_comercio ADD COLUMN tema_guardado_en TEXT",
            [],
        )?;
    }
    tx.execute_batch(include_str!("sql/012_preferencias_ui.sql"))?;
    registrar_version_migracion(&tx, 12, "preferencias_ui")?;
    tx.commit()?;
    Ok(())
}

/// Aplica de forma idempotente la migración 016 (N-P2-18 + N-P3-05):
/// - Agrega `componentes_snapshot_json TEXT` a `venta_items` para restaurar la receta vendida.
/// - Reconstruye `venta_item_lotes` (`producto_id` y `lote_id` con `ON DELETE RESTRICT`)
///   y `cliente_movimientos` (`cliente_id` con `ON DELETE RESTRICT`) verificando
///   `PRAGMA foreign_key_check` antes de confirmar.
fn aplicar_snapshot_y_fks(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let columnas_vi: HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(venta_items)")?;
        let filas = stmt.query_map([], |fila| fila.get::<_, String>(1))?;
        let mut set = HashSet::new();
        for fila in filas {
            set.insert(fila?);
        }
        set
    };
    let falta_snapshot =
        !columnas_vi.is_empty() && !columnas_vi.contains("componentes_snapshot_json");

    let ddl_vil: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'venta_item_lotes'",
            [],
            |r| r.get(0),
        )
        .ok();
    let reconstruir_vil = ddl_vil.as_deref().is_some_and(|sql| {
        let upper = sql.to_ascii_uppercase();
        upper.contains("REFERENCES PRODUCTOS(ID) ON DELETE CASCADE")
            || upper.contains("REFERENCES PRODUCTO_LOTES(ID) ON DELETE CASCADE")
    });

    let ddl_cm: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cliente_movimientos'",
            [],
            |r| r.get(0),
        )
        .ok();
    let reconstruir_cm = ddl_cm.as_deref().is_some_and(|sql| {
        sql.to_ascii_uppercase()
            .contains("REFERENCES CLIENTES(ID) ON DELETE CASCADE")
    });

    if !falta_snapshot && !reconstruir_vil && !reconstruir_cm {
        let tx = conn.transaction()?;
        registrar_version_migracion(&tx, 16, "snapshot_y_fks")?;
        tx.commit()?;
        return Ok(());
    }

    // SQLite exige cambiar `foreign_keys` fuera de una transacción activa.
    let fk_estaba_on: i64 = conn.query_row("PRAGMA foreign_keys;", [], |r| r.get(0))?;
    if reconstruir_vil || reconstruir_cm {
        conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
    }

    let resultado = (|| -> Result<(), ErrorMostrador> {
        let tx = conn.transaction()?;
        if falta_snapshot {
            tx.execute(
                "ALTER TABLE venta_items ADD COLUMN componentes_snapshot_json TEXT",
                [],
            )?;
        }
        if reconstruir_vil {
            tx.execute_batch(
                "CREATE TABLE venta_item_lotes_nueva (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    venta_id INTEGER NOT NULL,
                    producto_id INTEGER NOT NULL,
                    lote_id INTEGER NOT NULL,
                    cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
                    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
                    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT,
                    FOREIGN KEY (lote_id) REFERENCES producto_lotes(id) ON DELETE RESTRICT
                );
                INSERT INTO venta_item_lotes_nueva (id, venta_id, producto_id, lote_id, cantidad_milli)
                SELECT id, venta_id, producto_id, lote_id, cantidad_milli FROM venta_item_lotes;
                DROP TABLE venta_item_lotes;
                ALTER TABLE venta_item_lotes_nueva RENAME TO venta_item_lotes;
                CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_venta_id ON venta_item_lotes(venta_id);
                CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_producto_id ON venta_item_lotes(producto_id);
                CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_lote_id ON venta_item_lotes(lote_id);",
            )?;
        }
        if reconstruir_cm {
            tx.execute_batch(
                "CREATE TABLE cliente_movimientos_nueva (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    cliente_id INTEGER NOT NULL,
                    fecha TEXT NOT NULL,
                    tipo TEXT NOT NULL,
                    referencia_id INTEGER,
                    monto_centavos INTEGER NOT NULL,
                    medio_pago_codigo TEXT NOT NULL DEFAULT '',
                    nota TEXT NOT NULL DEFAULT '',
                    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT
                );
                INSERT INTO cliente_movimientos_nueva
                    (id, cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
                SELECT id, cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota
                FROM cliente_movimientos;
                DROP TABLE cliente_movimientos;
                ALTER TABLE cliente_movimientos_nueva RENAME TO cliente_movimientos;
                CREATE INDEX IF NOT EXISTS idx_cliente_mov_cliente ON cliente_movimientos(cliente_id, fecha);",
            )?;
        }
        let mut stmt_fk = tx.prepare("PRAGMA foreign_key_check;")?;
        let fk_err: Option<String> = stmt_fk
            .query_map([], |r| r.get::<_, String>(0))?
            .next()
            .transpose()?;
        drop(stmt_fk);
        if let Some(tabla) = fk_err {
            return Err(ErrorMostrador::BaseDatos(format!(
                "Migración 016 abortada por clave foránea inválida en '{tabla}'."
            )));
        }
        registrar_version_migracion(&tx, 16, "snapshot_y_fks")?;
        tx.commit()?;
        Ok(())
    })();

    if (reconstruir_vil || reconstruir_cm) && fk_estaba_on != 0 {
        if let Err(err_fk) = conn.execute_batch("PRAGMA foreign_keys = ON;") {
            eprintln!("No se pudo reactivar PRAGMA foreign_keys tras migración 016: {err_fk}");
            if resultado.is_ok() {
                return Err(ErrorMostrador::from(err_fk));
            }
        }
    }
    resultado
}

/// Aplica de forma idempotente la migración 017 (Fase F7) ejecutando el script SSOT
/// `sql/017_integridad_restricciones.sql`:
/// - Reemplaza `ON DELETE CASCADE` peligrosos por `ON DELETE RESTRICT` en
///   `proveedor_movimientos`, `movimientos_stock`, `historial_precios` y `producto_series`.
/// - Agrega FKs `medio_pago_codigo -> medios_pago(codigo) ON DELETE RESTRICT` con índice líder
///   en `venta_pagos` y `devoluciones`.
/// - Agrega restricciones `CHECK` faltantes preservando datos, índices y triggers.
fn aplicar_integridad_restricciones(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let ya_registrada: i64 = conn.query_row(
        "SELECT COUNT(*) FROM schema_migrations WHERE version = 17",
        [],
        |r| r.get(0),
    )?;
    let leer_ddl = |tabla: &str| -> Option<String> {
        conn.query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [tabla],
            |r| r.get(0),
        )
        .ok()
    };
    let requiere_017 = ya_registrada == 0
        || leer_ddl("proveedor_movimientos").is_some_and(|s| {
            s.to_ascii_uppercase()
                .contains("REFERENCES PROVEEDORES(ID) ON DELETE CASCADE")
        })
        || leer_ddl("movimientos_stock").is_some_and(|s| {
            s.to_ascii_uppercase()
                .contains("REFERENCES PRODUCTOS(ID) ON DELETE CASCADE")
        })
        || leer_ddl("historial_precios").is_some_and(|s| {
            s.to_ascii_uppercase()
                .contains("REFERENCES PRODUCTOS(ID) ON DELETE CASCADE")
        })
        || leer_ddl("producto_series").is_some_and(|s| {
            let u = s.to_ascii_uppercase();
            u.contains("REFERENCES PRODUCTOS(ID) ON DELETE CASCADE")
                || !u.contains("CHECK (ESTADO IN")
        })
        || leer_ddl("venta_pagos").is_some_and(|s| {
            let u = s.to_ascii_uppercase();
            !u.contains("REFERENCES MEDIOS_PAGO(CODIGO)") || !u.contains("CHECK (CUOTAS >= 1)")
        })
        || leer_ddl("devoluciones").is_some_and(|s| {
            let u = s.to_ascii_uppercase();
            !u.contains("REFERENCES MEDIOS_PAGO(CODIGO)")
                || !u.contains("CHECK (REPONE_STOCK IN (0, 1))")
        });

    if !requiere_017 {
        return Ok(());
    }

    let fk_estaba_on: i64 = conn.query_row("PRAGMA foreign_keys;", [], |r| r.get(0))?;
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;

    let resultado = (|| -> Result<(), ErrorMostrador> {
        let tx = conn.transaction()?;
        tx.execute_batch(include_str!("sql/017_integridad_restricciones.sql"))?;
        let mut stmt_fk = tx.prepare("PRAGMA foreign_key_check;")?;
        let fk_err: Option<(String, String)> = stmt_fk
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(2).unwrap_or_default(),
                ))
            })?
            .next()
            .transpose()?;
        drop(stmt_fk);
        if let Some((tabla, ref_tabla)) = fk_err {
            return Err(ErrorMostrador::BaseDatos(format!(
                "Migración 017 abortada por clave foránea inválida en '{tabla}' hacia '{ref_tabla}'."
            )));
        }
        registrar_version_migracion(&tx, 17, "integridad_restricciones")?;
        tx.commit()?;
        Ok(())
    })();

    if fk_estaba_on != 0 {
        if let Err(err_fk) = conn.execute_batch("PRAGMA foreign_keys = ON;") {
            eprintln!("No se pudo reactivar PRAGMA foreign_keys tras migración 017: {err_fk}");
            if resultado.is_ok() {
                return Err(ErrorMostrador::from(err_fk));
            }
        }
    }
    resultado
}

/// Versión actual del esquema registrada en la base de datos.
pub fn version_actual(conn: &Connection) -> Result<i64, ErrorMostrador> {
    let ver: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?;
    Ok(ver)
}

#[cfg(test)]
mod tests {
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
            let doc: serde_json::Value = serde_json::from_str(&json)
                .map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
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
            let doc2: serde_json::Value = serde_json::from_str(&json2)
                .map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
            assert_eq!(doc2["sidebar_colapsada"], true);
            assert_eq!(doc2["densidad"], "compacta");
            assert_eq!(doc2["tabs"]["ventas"], "todo");
            Ok(())
        })
    }

    #[test]
    fn migraciones_r1_actualizan_ventas_idempotencia_y_conteos_cero() -> Result<(), ErrorMostrador>
    {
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

        assert_eq!(version_actual(&conn)?, 17);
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
}
