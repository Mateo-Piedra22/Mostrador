//! Ejecución idempotente y versionada de migraciones de esquema SQLite.

use rusqlite::Connection;

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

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
];

/// Aplica todas las migraciones pendientes en orden dentro de transacciones atómicas.
pub fn ejecutar_migraciones(conn: &mut Connection) -> Result<usize, ErrorMostrador> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            nombre TEXT NOT NULL,
            aplicada_en TEXT NOT NULL
        );",
    )?;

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

    Ok(aplicadas)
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
