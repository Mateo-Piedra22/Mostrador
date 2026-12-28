//! Capa de persistencia SQLite WAL thread-safe para Mostrador.

pub mod migracion_legacy;
pub mod migraciones;
pub mod semilla;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::backup::Backup;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::db::semilla::ModulosRubro;
use crate::error::ErrorMostrador;

/// Estado de salud e inventario básico de la base de datos.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EstadoSistema {
    /// Versión semántica de la aplicación.
    pub version_app: String,
    /// Versión del esquema SQLite aplicado.
    pub version_esquema: i64,
    /// Ruta completa del archivo SQLite en uso (`Some` solo con permiso `config.manage`).
    pub ruta_bd: Option<String>,
    /// Modo de journal activo (esperado: `wal`).
    pub modo_journal: String,
    /// Resultado de `PRAGMA integrity_check`.
    pub integridad_ok: bool,
    /// Cantidad de productos activos (`Some` solo con sesión válida).
    pub total_productos: Option<i64>,
    /// Cantidad de categorías activas (`Some` solo con sesión válida).
    pub total_categorias: Option<i64>,
    /// Cantidad de clientes activos (`Some` solo con sesión válida).
    pub total_clientes: Option<i64>,
    /// Cantidad de ventas registradas (`Some` solo con sesión válida).
    pub total_ventas: Option<i64>,
    /// Cantidad de medios de pago configurados (`Some` solo con sesión válida).
    pub total_medios_pago: Option<i64>,
    /// Cantidad de alícuotas de IVA cargadas (`Some` solo con sesión válida).
    pub total_alicuotas_iva: Option<i64>,
    /// Perfil multirubro y módulos activos.
    pub modulos: ModulosRubro,
}

/// Contenedor compartido de conexión SQLite protegida por [`Mutex`].
pub struct BaseDatos {
    conn: Mutex<Connection>,
    ruta: PathBuf,
    dir_datos: PathBuf,
}

impl BaseDatos {
    /// Resuelve la carpeta de datos segura (`%LOCALAPPDATA%\Mostrador`, fuera de OneDrive)
    /// o respeta la variable de entorno `MOSTRADOR_DATA_DIR`.
    /// Nunca hace fallback a una carpeta relativa `"data"` para evitar escribir en OneDrive.
    #[must_use]
    pub fn resolver_dir_datos() -> PathBuf {
        if let Ok(custom) = std::env::var("MOSTRADOR_DATA_DIR") {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        if let Some(dirs) = directories::ProjectDirs::from("ar", "Mostrador", "Mostrador") {
            return dirs.data_local_dir().to_path_buf();
        }
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let trimmed = local_app.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed).join("Mostrador");
            }
        }
        std::env::temp_dir().join("Mostrador")
    }

    /// Devuelve la carpeta de datos activa de esta instancia de base de datos.
    #[must_use]
    pub fn dir_datos(&self) -> &Path {
        &self.dir_datos
    }

    /// Abre (o crea) la base SQLite en modo WAL, ejecuta migraciones y siembra maestros.
    pub fn abrir(dir_datos: &Path) -> Result<Self, ErrorMostrador> {
        std::fs::create_dir_all(dir_datos)?;
        let ruta = dir_datos.join("mostrador.db");
        let mut conn = Connection::open(&ruta)?;
        Self::configurar_y_preparar(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            ruta,
            dir_datos: dir_datos.to_path_buf(),
        })
    }

    /// Abre una base de datos en memoria (útil para pruebas unitarias aisladas).
    #[cfg(test)]
    pub fn en_memoria() -> Result<Self, ErrorMostrador> {
        let mut conn = Connection::open_in_memory()?;
        Self::configurar_y_preparar(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            ruta: PathBuf::from(":memory:"),
            dir_datos: PathBuf::from("."),
        })
    }

    fn configurar_y_preparar(conn: &mut Connection) -> Result<(), ErrorMostrador> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        migraciones::ejecutar_migraciones(conn)?;
        semilla::sembrar_maestros(conn)?;
        Ok(())
    }

    /// Ejecuta una operación con acceso exclusivo a la conexión SQLite.
    pub fn con_conexion<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&mut Connection) -> Result<T, ErrorMostrador>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| ErrorMostrador::BaseDatos("Bloqueo interno de conexión.".to_string()))?;
        f(&mut guard)
    }

    /// Crea un respaldo consistente en caliente usando la API `Backup` de SQLite.
    pub fn crear_respaldo_en_caliente(&self) -> Result<PathBuf, ErrorMostrador> {
        let dir_backups = self.dir_datos.join("backups");
        std::fs::create_dir_all(&dir_backups)?;
        let sello = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
        let destino = dir_backups.join(format!("mostrador-{sello}.db"));

        let guard = self
            .conn
            .lock()
            .map_err(|_| ErrorMostrador::BaseDatos("Bloqueo interno de conexión.".to_string()))?;
        let mut dst = Connection::open(&destino)?;
        let respaldo = Backup::new(&guard, &mut dst)?;
        respaldo.run_to_completion(50, Duration::from_millis(5), None)?;
        Ok(destino)
    }

    /// Ejecuta un checkpoint WAL truncado para liberar locks antes de cerrar o actualizar.
    pub fn cerrar_limpiamente(&self) {
        if let Ok(guard) = self.conn.lock() {
            if let Err(err) = guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
                eprintln!("Advertencia al ejecutar checkpoint WAL: {err}");
            }
        }
    }

    /// Recolecta métricas y diagnóstico de salud de la base de datos según privilegios del solicitante.
    pub fn obtener_estado(
        &self,
        version_app: &str,
        mostrar_ruta: bool,
        mostrar_conteos: bool,
    ) -> Result<EstadoSistema, ErrorMostrador> {
        self.con_conexion(|conn| {
            let modo_journal: String = conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))?;
            let check: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
            let version_esquema = migraciones::version_actual(conn)?;
            let (
                total_productos,
                total_categorias,
                total_clientes,
                total_ventas,
                total_medios_pago,
                total_alicuotas_iva,
            ) = if mostrar_conteos {
                (
                    Some(conn.query_row(
                        "SELECT COUNT(*) FROM productos WHERE activo = 1",
                        [],
                        |r| r.get(0),
                    )?),
                    Some(conn.query_row(
                        "SELECT COUNT(*) FROM categorias WHERE activa = 1",
                        [],
                        |r| r.get(0),
                    )?),
                    Some(conn.query_row(
                        "SELECT COUNT(*) FROM clientes WHERE activo = 1",
                        [],
                        |r| r.get(0),
                    )?),
                    Some(conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0))?),
                    Some(conn.query_row(
                        "SELECT COUNT(*) FROM medios_pago WHERE activo = 1",
                        [],
                        |r| r.get(0),
                    )?),
                    Some(conn.query_row(
                        "SELECT COUNT(*) FROM alicuotas_iva WHERE activa = 1",
                        [],
                        |r| r.get(0),
                    )?),
                )
            } else {
                (None, None, None, None, None, None)
            };

            let modulos = conn.query_row(
                "SELECT rubro_activo, mod_variantes, mod_balanzas_ean13, mod_lotes_vencimientos,
                        mod_series_garantia, mod_listas_precios, mod_combos_promos,
                        mod_cuentas_corrientes, mod_arca_fiscal
                 FROM perfil_comercio WHERE id = 1",
                [],
                |r| {
                    Ok(ModulosRubro {
                        rubro_activo: r.get(0)?,
                        mod_variantes: r.get::<_, i64>(1)? != 0,
                        mod_balanzas_ean13: r.get::<_, i64>(2)? != 0,
                        mod_lotes_vencimientos: r.get::<_, i64>(3)? != 0,
                        mod_series_garantia: r.get::<_, i64>(4)? != 0,
                        mod_listas_precios: r.get::<_, i64>(5)? != 0,
                        mod_combos_promos: r.get::<_, i64>(6)? != 0,
                        mod_cuentas_corrientes: r.get::<_, i64>(7)? != 0,
                        mod_arca_fiscal: r.get::<_, i64>(8)? != 0,
                    })
                },
            )?;

            Ok(EstadoSistema {
                version_app: version_app.to_string(),
                version_esquema,
                ruta_bd: if mostrar_ruta {
                    Some(self.ruta.to_string_lossy().to_string())
                } else {
                    None
                },
                modo_journal: modo_journal.to_lowercase(),
                integridad_ok: check.eq_ignore_ascii_case("ok"),
                total_productos,
                total_categorias,
                total_clientes,
                total_ventas,
                total_medios_pago,
                total_alicuotas_iva,
                modulos,
            })
        })
    }

    /// Actualiza el perfil multirubro y sus módulos habilitados en una única conexión.
    pub fn actualizar_modulos_con_conn(
        conn: &Connection,
        modulos: &ModulosRubro,
    ) -> Result<ModulosRubro, ErrorMostrador> {
        let ahora = ahora_local_iso();
        conn.execute(
            "UPDATE perfil_comercio SET
                rubro_activo = ?1,
                mod_variantes = ?2,
                mod_balanzas_ean13 = ?3,
                mod_lotes_vencimientos = ?4,
                mod_series_garantia = ?5,
                mod_listas_precios = ?6,
                mod_combos_promos = ?7,
                mod_cuentas_corrientes = ?8,
                mod_arca_fiscal = ?9,
                actualizado_en = ?10
             WHERE id = 1",
            rusqlite::params![
                modulos.rubro_activo,
                i64::from(modulos.mod_variantes),
                i64::from(modulos.mod_balanzas_ean13),
                i64::from(modulos.mod_lotes_vencimientos),
                i64::from(modulos.mod_series_garantia),
                i64::from(modulos.mod_listas_precios),
                i64::from(modulos.mod_combos_promos),
                i64::from(modulos.mod_cuentas_corrientes),
                i64::from(modulos.mod_arca_fiscal),
                ahora
            ],
        )?;
        Ok(modulos.clone())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn inicializa_esquema_semilla_y_fts5() {
        let db = BaseDatos::en_memoria().unwrap();
        let estado = db.obtener_estado("0.4.0", true, true).unwrap();
        assert!(estado.integridad_ok);
        assert_eq!(estado.version_esquema, 6);
        assert_eq!(estado.total_alicuotas_iva, Some(6));
        assert_eq!(estado.total_medios_pago, Some(6));

        // Verifica trigger FTS5
        db.con_conexion(|conn| {
            conn.execute(
                "INSERT INTO productos (sku, nombre, precio_centavos, actualizado_en)
                 VALUES ('TEST-1', 'Yerba Mate Orgánica', 480000, '2026-12-27 10:00:00')",
                [],
            )?;
            let encontrados: i64 = conn.query_row(
                "SELECT COUNT(*) FROM productos_fts WHERE productos_fts MATCH 'Yerba'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(encontrados, 1);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn migra_fixture_real_mostrador_v7() {
        let json = include_str!("../../../fixtures/legacy_mostrador_v7.json");
        let db = BaseDatos::en_memoria().unwrap();
        let resumen = db
            .con_conexion(|conn| migracion_legacy::migrar_json_legacy(conn, json))
            .unwrap();
        assert_eq!(resumen.schema_origen, 7);
        assert_eq!(resumen.productos, 8);
        assert_eq!(resumen.clientes, 2);
        assert_eq!(resumen.saldo_total_clientes_centavos, 1_250_000);
        assert_eq!(resumen.turnos, 1);

        // Verificar que las categorías y proveedores se vincularon realmente por FK
        let huerfanos: i64 = db
            .con_conexion(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM productos WHERE categoria_id IS NULL",
                    [],
                    |r| r.get(0),
                )?)
            })
            .unwrap();
        assert_eq!(huerfanos, 0);

        // BE-20: reimportar el mismo JSON legacy debe rechazarse para evitar duplicar datos
        let dup = db.con_conexion(|conn| migracion_legacy::migrar_json_legacy(conn, json));
        assert!(dup.is_err());
    }

    #[test]
    fn respaldo_en_caliente_en_archivo_real() {
        let tmp = std::env::temp_dir().join(format!(
            "mostrador_test_bk_{}",
            chrono::Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let db = BaseDatos::abrir(&tmp).unwrap();
        let estado = db.obtener_estado("0.4.0", false, false).unwrap();
        assert_eq!(estado.modo_journal, "wal");
        assert!(estado.integridad_ok);
        assert!(estado.ruta_bd.is_none());
        assert!(estado.total_ventas.is_none());
        let ruta_bk = db.crear_respaldo_en_caliente().unwrap();
        assert!(ruta_bk.exists());
        db.cerrar_limpiamente();
        drop(db);
        if let Err(err) = std::fs::remove_dir_all(&tmp) {
            eprintln!("No se pudo limpiar carpeta temporal de test: {err}");
        }
    }
}
