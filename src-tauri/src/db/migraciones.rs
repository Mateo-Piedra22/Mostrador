//! Ejecución idempotente y versionada de migraciones de esquema SQLite.

use std::collections::HashSet;

use rusqlite::Connection;

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Versión de esquema SQLite soportada por esta compilación de Mostrador.
pub const VERSION_ESQUEMA_ACTUAL: i64 = 18;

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

/// Detecta si una base existente requiere aplicar migraciones o ajustes idempotentes (M11).
/// Se usa antes de migrar para crear un respaldo `.sqlite` automático previo.
pub fn hay_migraciones_pendientes(conn: &Connection) -> Result<bool, ErrorMostrador> {
    let tiene_tabla_migraciones: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
        [],
        |r| r.get(0),
    )?;
    let tiene_tablas_usuario: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'",
        [],
        |r| r.get(0),
    )?;
    if tiene_tablas_usuario == 0 {
        return Ok(false);
    }
    if tiene_tabla_migraciones == 0 {
        return Ok(true);
    }
    let version_registrada: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if version_registrada < VERSION_ESQUEMA_ACTUAL {
        return Ok(true);
    }
    let tiene_columna = |tabla: &str, columna: &str| -> Result<bool, ErrorMostrador> {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({tabla})"))?;
        let filas = stmt.query_map([], |fila| fila.get::<_, String>(1))?;
        for nombre in filas {
            if nombre? == columna {
                return Ok(true);
            }
        }
        Ok(false)
    };
    Ok(!tiene_columna("venta_items", "serie_id")?
        || !tiene_columna("presupuesto_items", "variante_id")?
        || !tiene_columna("presupuesto_items", "serie_id")?
        || !tiene_columna("movimientos_stock", "variante_id")?)
}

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
    aplicar_vinculos_items_018(conn)?;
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

/// Aplica la migración 018 de forma idempotente: agrega `serie_id` a `venta_items`,
/// `variante_id` y `serie_id` a `presupuesto_items` (con índices líderes) y registra
/// la versión 18 en `schema_migrations`.
fn aplicar_vinculos_items_018(conn: &mut Connection) -> Result<(), ErrorMostrador> {
    let columnas = |conn: &Connection, tabla: &str| -> Result<HashSet<String>, ErrorMostrador> {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({tabla})"))?;
        let filas = stmt.query_map([], |fila| fila.get::<_, String>(1))?;
        let mut conjunto = HashSet::new();
        for fila in filas {
            conjunto.insert(fila?);
        }
        Ok(conjunto)
    };
    let cols_venta = columnas(conn, "venta_items")?;
    let cols_pres = columnas(conn, "presupuesto_items")?;
    let cols_mov = columnas(conn, "movimientos_stock")?;
    let falta_venta = !cols_venta.is_empty() && !cols_venta.contains("serie_id");
    let falta_pres_var = !cols_pres.is_empty() && !cols_pres.contains("variante_id");
    let falta_pres_serie = !cols_pres.is_empty() && !cols_pres.contains("serie_id");
    let falta_mov_var = !cols_mov.is_empty() && !cols_mov.contains("variante_id");
    let leer_ddl = |tabla: &str| -> Option<String> {
        conn.query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [tabla],
            |r| r.get(0),
        )
        .ok()
    };
    let faltan_checks = leer_ddl("presupuestos")
        .is_some_and(|s| !s.to_ascii_uppercase().contains("CHECK (ESTADO IN"))
        || leer_ddl("cola_arca")
            .is_some_and(|s| !s.to_ascii_uppercase().contains("CHECK (ESTADO IN"));
    let categorias_legadas: i64 = conn.query_row(
        "SELECT COUNT(*) FROM categorias WHERE color NOT LIKE 'var(--cat-%'",
        [],
        |r| r.get(0),
    )?;
    let ya_registrada: i64 = conn.query_row(
        "SELECT COUNT(*) FROM schema_migrations WHERE version = 18",
        [],
        |r| r.get(0),
    )?;
    if !falta_venta
        && !falta_pres_var
        && !falta_pres_serie
        && !falta_mov_var
        && !faltan_checks
        && categorias_legadas == 0
        && ya_registrada > 0
    {
        return Ok(());
    }
    let tx = conn.transaction()?;
    if falta_venta {
        tx.execute(
            "ALTER TABLE venta_items ADD COLUMN serie_id INTEGER REFERENCES producto_series(id) ON DELETE SET NULL",
            [],
        )?;
    }
    if falta_pres_var {
        tx.execute(
            "ALTER TABLE presupuesto_items ADD COLUMN variante_id INTEGER REFERENCES producto_variantes(id) ON DELETE SET NULL",
            [],
        )?;
    }
    if falta_pres_serie {
        tx.execute(
            "ALTER TABLE presupuesto_items ADD COLUMN serie_id INTEGER REFERENCES producto_series(id) ON DELETE SET NULL",
            [],
        )?;
    }
    if falta_mov_var {
        tx.execute(
            "ALTER TABLE movimientos_stock ADD COLUMN variante_id INTEGER REFERENCES producto_variantes(id) ON DELETE SET NULL",
            [],
        )?;
    }
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_venta_items_serie_id ON venta_items(serie_id);
         CREATE INDEX IF NOT EXISTS idx_presupuesto_items_variante_id ON presupuesto_items(variante_id);
         CREATE INDEX IF NOT EXISTS idx_presupuesto_items_serie_id ON presupuesto_items(serie_id);
         CREATE INDEX IF NOT EXISTS idx_movimientos_stock_variante_id ON movimientos_stock(variante_id);",
    )?;
    registrar_version_migracion(&tx, 18, "vinculos_items_series")?;
    tx.commit()?;

    if faltan_checks || categorias_legadas > 0 {
        let fk_estaba_on: i64 = conn.query_row("PRAGMA foreign_keys;", [], |r| r.get(0))?;
        if faltan_checks {
            conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        }
        let resultado = (|| -> Result<(), ErrorMostrador> {
            let tx = conn.transaction()?;
            if faltan_checks {
                tx.execute_batch(
                    "CREATE TABLE presupuestos_nueva (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        fecha TEXT NOT NULL,
                        valido_dias INTEGER NOT NULL DEFAULT 7,
                        vendedor_nombre TEXT NOT NULL DEFAULT 'Mostrador',
                        cliente_id INTEGER,
                        cliente_nombre TEXT NOT NULL DEFAULT 'Consumidor final',
                        subtotal_centavos INTEGER NOT NULL,
                        descuento_bps INTEGER NOT NULL DEFAULT 0,
                        descuento_centavos INTEGER NOT NULL DEFAULT 0,
                        total_centavos INTEGER NOT NULL,
                        estado TEXT NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cerrado', 'convertido')),
                        venta_id_convertida INTEGER,
                        nota TEXT NOT NULL DEFAULT '',
                        FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL,
                        FOREIGN KEY (venta_id_convertida) REFERENCES ventas(id) ON DELETE SET NULL
                    );
                    INSERT INTO presupuestos_nueva
                        (id, fecha, valido_dias, vendedor_nombre, cliente_id, cliente_nombre,
                         subtotal_centavos, descuento_bps, descuento_centavos, total_centavos,
                         estado, venta_id_convertida, nota)
                    SELECT id, fecha, valido_dias, vendedor_nombre, cliente_id, cliente_nombre,
                           subtotal_centavos, descuento_bps, descuento_centavos, total_centavos,
                           estado, venta_id_convertida, nota
                    FROM presupuestos;
                    DROP TABLE presupuestos;
                    ALTER TABLE presupuestos_nueva RENAME TO presupuestos;
                    CREATE INDEX IF NOT EXISTS idx_presupuestos_cliente_id ON presupuestos(cliente_id);
                    CREATE INDEX IF NOT EXISTS idx_presupuestos_venta_id_conv ON presupuestos(venta_id_convertida);

                    CREATE TABLE cola_arca_nueva (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        venta_id INTEGER,
                        devolucion_id INTEGER,
                        tipo_comprobante INTEGER NOT NULL,
                        punto_venta INTEGER NOT NULL,
                        numero_comprobante INTEGER,
                        estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'en_proceso', 'emitido', 'error', 'anulado')),
                        cae TEXT NOT NULL DEFAULT '',
                        cae_vencimiento TEXT NOT NULL DEFAULT '',
                        qr_payload TEXT NOT NULL DEFAULT '',
                        payload_json TEXT NOT NULL,
                        error_ultimo TEXT NOT NULL DEFAULT '',
                        intentos INTEGER NOT NULL DEFAULT 0,
                        creado_en TEXT NOT NULL,
                        actualizado_en TEXT NOT NULL,
                        proximo_reintento_en TEXT,
                        condicion_iva_receptor_id INTEGER NOT NULL DEFAULT 5,
                        doc_tipo INTEGER NOT NULL DEFAULT 99,
                        doc_nro TEXT NOT NULL DEFAULT '0',
                        cbte_asoc_tipo INTEGER,
                        cbte_asoc_pto_vta INTEGER,
                        cbte_asoc_nro INTEGER,
                        observaciones_json TEXT NOT NULL DEFAULT '[]',
                        proceso_id TEXT,
                        lease_expira_en TEXT,
                        FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL,
                        FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON DELETE SET NULL
                    );
                    INSERT INTO cola_arca_nueva
                        (id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante,
                         estado, cae, cae_vencimiento, qr_payload, payload_json, error_ultimo, intentos,
                         creado_en, actualizado_en, proximo_reintento_en, condicion_iva_receptor_id,
                         doc_tipo, doc_nro, cbte_asoc_tipo, cbte_asoc_pto_vta, cbte_asoc_nro,
                         observaciones_json, proceso_id, lease_expira_en)
                    SELECT id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante,
                           estado, cae, cae_vencimiento, qr_payload, payload_json, error_ultimo, intentos,
                           creado_en, actualizado_en, proximo_reintento_en, condicion_iva_receptor_id,
                           doc_tipo, doc_nro, cbte_asoc_tipo, cbte_asoc_pto_vta, cbte_asoc_nro,
                           observaciones_json, proceso_id, lease_expira_en
                    FROM cola_arca;
                    DROP TABLE cola_arca;
                    ALTER TABLE cola_arca_nueva RENAME TO cola_arca;
                    CREATE INDEX IF NOT EXISTS idx_cola_arca_estado ON cola_arca(estado);
                    CREATE INDEX IF NOT EXISTS idx_cola_arca_venta_id ON cola_arca(venta_id);
                    CREATE INDEX IF NOT EXISTS idx_cola_arca_devolucion_id ON cola_arca(devolucion_id);
                    CREATE INDEX IF NOT EXISTS idx_cola_arca_reintento ON cola_arca(estado, proximo_reintento_en);
                    CREATE INDEX IF NOT EXISTS idx_cola_arca_lease ON cola_arca(estado, lease_expira_en);",
                )?;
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
                        "Migración 018 abortada por clave foránea inválida en '{tabla}' hacia '{ref_tabla}'."
                    )));
                }
            }
            if categorias_legadas > 0 {
                tx.execute_batch(
                    "UPDATE categorias
                     SET color = 'var(--cat-' || (CASE lower(trim(color))
                         WHEN 'a' THEN '1' WHEN 'b' THEN '2' WHEN 'c' THEN '3' WHEN 'd' THEN '4'
                         WHEN 'e' THEN '5' WHEN 'f' THEN '6' WHEN 'g' THEN '7' WHEN 'h' THEN '8'
                         ELSE '1' END) || ')'
                     WHERE color NOT LIKE 'var(--cat-%';",
                )?;
            }
            tx.commit()?;
            Ok(())
        })();
        if fk_estaba_on != 0 && faltan_checks {
            if let Err(err_fk) = conn.execute_batch("PRAGMA foreign_keys = ON;") {
                eprintln!("No se pudo reactivar PRAGMA foreign_keys tras migración 018: {err_fk}");
                if resultado.is_ok() {
                    return Err(ErrorMostrador::from(err_fk));
                }
            }
        }
        resultado?;
    }
    Ok(())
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
#[path = "migraciones_tests.rs"]
mod tests;
