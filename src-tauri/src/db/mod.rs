//! Capa de persistencia SQLite WAL thread-safe para Mostrador.

pub mod migracion_legacy;
pub mod migraciones;
pub mod perfil;
pub mod semilla;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, offset_argentina};
use crate::db::semilla::ModulosRubro;
use crate::error::ErrorMostrador;
use crate::reportes::respaldos::{self, ResultadoRestauracion};

/// Caché del resultado de `PRAGMA integrity_check` con TTL para no ejecutarlo en cada IPC.
static CACHE_INTEGRIDAD: Mutex<Option<(PathBuf, Instant, String)>> = Mutex::new(None);
/// Tiempo de vigencia del resultado cacheado de integridad (10 minutos).
const TTL_INTEGRIDAD: Duration = Duration::from_secs(600);

/// Invalida la caché global de `PRAGMA integrity_check` (p.ej. tras restaurar un respaldo).
pub fn invalidar_cache_integridad() {
    if let Ok(mut cache) = CACHE_INTEGRIDAD.lock() {
        *cache = None;
    }
}

/// Copia un archivo de forma atómica (`temporal + sync_all + rename`) para evitar truncamientos.
fn copiar_archivo_atomico(origen: &Path, destino: &Path) -> Result<(), std::io::Error> {
    use std::io::Write;
    let tmp = destino.with_extension("sqlite.tmp_rb");
    {
        let mut src = std::fs::File::open(origen)?;
        let mut dst = std::fs::File::create(&tmp)?;
        std::io::copy(&mut src, &mut dst)?;
        dst.flush()?;
        dst.sync_all()?;
    }
    std::fs::rename(&tmp, destino).inspect_err(|_| {
        if let Err(rm_err) = std::fs::remove_file(&tmp) {
            eprintln!("No se pudo limpiar temporal de copia atómica: {rm_err}");
        }
    })
}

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
#[derive(Clone)]
pub struct BaseDatos {
    conn: Arc<Mutex<Connection>>,
    ruta: PathBuf,
    dir_datos: PathBuf,
    /// Se activa solo si falla la reapertura del archivo real y del rollback tras restaurar;
    /// impide operar accidentalmente sobre el placeholder en memoria.
    base_desconectada: Arc<AtomicBool>,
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

    /// Devuelve la ruta del archivo SQLite activo (`:memory:` en pruebas en memoria).
    #[must_use]
    pub fn ruta_bd(&self) -> &Path {
        &self.ruta
    }

    /// Abre (o crea) la base SQLite en modo WAL, ejecuta migraciones y siembra maestros.
    pub fn abrir(dir_datos: &Path) -> Result<Self, ErrorMostrador> {
        std::fs::create_dir_all(dir_datos)?;
        let ruta = dir_datos.join("mostrador.db");
        let mut conn = Connection::open(&ruta)?;
        Self::configurar_y_preparar(&mut conn, Some(dir_datos))?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            ruta,
            dir_datos: dir_datos.to_path_buf(),
            base_desconectada: Arc::new(AtomicBool::new(false)),
        })
    }

    /// Abre una base de datos en memoria (útil para pruebas unitarias aisladas).
    #[cfg(test)]
    pub fn en_memoria() -> Result<Self, ErrorMostrador> {
        let mut conn = Connection::open_in_memory()?;
        Self::configurar_y_preparar(&mut conn, None)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            ruta: PathBuf::from(":memory:"),
            dir_datos: PathBuf::from("."),
            base_desconectada: Arc::new(AtomicBool::new(false)),
        })
    }

    fn configurar_y_preparar(
        conn: &mut Connection,
        dir_respaldo_pre_migracion: Option<&Path>,
    ) -> Result<(), ErrorMostrador> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        if let Some(dir) = dir_respaldo_pre_migracion {
            let ruta_main: String = conn
                .query_row("PRAGMA database_list;", [], |r| r.get(2))
                .unwrap_or_default();
            let es_archivo = !ruta_main.trim().is_empty() && ruta_main != ":memory:";
            if es_archivo && migraciones::hay_migraciones_pendientes(conn)? {
                respaldos::crear_respaldo_pre_migracion(conn, dir)?;
            }
        }
        migraciones::ejecutar_migraciones(conn)?;
        semilla::sembrar_maestros(conn)?;
        Ok(())
    }

    /// Ejecuta una operación con acceso exclusivo a la conexión SQLite.
    pub fn con_conexion<T, F>(&self, f: F) -> Result<T, ErrorMostrador>
    where
        F: FnOnce(&mut Connection) -> Result<T, ErrorMostrador>,
    {
        if self.base_desconectada.load(AtomicOrdering::Acquire) {
            return Err(ErrorMostrador::BaseDatos(
                "La base de datos quedó desconectada tras un fallo crítico de restauración. Cerrá y volvé a abrir Mostrador.".to_string(),
            ));
        }
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| ErrorMostrador::BaseDatos("Bloqueo interno de conexión.".to_string()))?;
        if self.base_desconectada.load(AtomicOrdering::Acquire) {
            return Err(ErrorMostrador::BaseDatos(
                "La base de datos quedó desconectada tras un fallo crítico de restauración. Cerrá y volvé a abrir Mostrador.".to_string(),
            ));
        }
        f(&mut guard)
    }

    /// Crea un respaldo consistente en caliente unificado en `<dir_datos>/respaldos/`
    /// sin retener el `Mutex<Connection>` durante el backup ni la compresión (`P1-14`).
    pub fn crear_respaldo_en_caliente(&self) -> Result<PathBuf, ErrorMostrador> {
        let arch = respaldos::crear_respaldo_comprimido_sin_lock(self, &self.dir_datos)?;
        Ok(PathBuf::from(arch.ruta))
    }

    /// Restaura atómicamente un respaldo validado con `PRAGMA integrity_check` (`BE-15`).
    ///
    /// Crea antes un respaldo automático `pre_restore_*`, reemplaza `mostrador.db`
    /// cerrando/reabriendo la conexión dentro del `Mutex` sin `panic!` y revoca sesiones.
    pub fn restaurar_respaldo(
        &self,
        nombre_archivo: &str,
    ) -> Result<ResultadoRestauracion, ErrorMostrador> {
        self.restaurar_respaldo_con_passphrase(nombre_archivo, None)
    }

    /// Restaura un respaldo cifrado (DPAPI local o contraseña portable; M10).
    pub fn restaurar_respaldo_con_passphrase(
        &self,
        nombre_archivo: &str,
        passphrase: Option<&str>,
    ) -> Result<ResultadoRestauracion, ErrorMostrador> {
        if self.ruta == Path::new(":memory:") {
            return Err(ErrorMostrador::Validacion(
                "No se puede restaurar sobre una base en memoria.".to_string(),
            ));
        }

        respaldos::con_lock_respaldos(|| {
            self.restaurar_respaldo_interno(nombre_archivo, passphrase)
        })
    }

    fn restaurar_respaldo_interno(
        &self,
        nombre_archivo: &str,
        passphrase: Option<&str>,
    ) -> Result<ResultadoRestauracion, ErrorMostrador> {
        let ruta_temp = respaldos::preparar_archivo_restauracion_con_passphrase(
            &self.dir_datos,
            nombre_archivo,
            passphrase,
        )?;

        let mut guard = self
            .conn
            .lock()
            .map_err(|_| ErrorMostrador::BaseDatos("Bloqueo interno de conexión.".to_string()))?;

        let respaldo_previo = match respaldos::crear_respaldo_con_prefijo(
            &mut guard,
            &self.dir_datos,
            "pre_restore",
            false,
            false,
        ) {
            Ok(arch) => arch.nombre,
            Err(err) => {
                if let Err(rm_err) = std::fs::remove_file(&ruta_temp) {
                    eprintln!("No se pudo limpiar temporal de restauración: {rm_err}");
                }
                return Err(err);
            }
        };

        if let Err(err) = guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
            eprintln!("Advertencia al ejecutar checkpoint WAL previo a restauración: {err}");
        }

        // Liberar conexión activa reemplazándola temporalmente por una en memoria (cero unsafe).
        // El placeholder NUNCA queda asignado al finalizar: cualquier error revierte el archivo
        // y reasigna `*guard` a una conexión válida sobre el rollback (`P1-16`).
        let placeholder = Connection::open_in_memory()?;
        let conexion_anterior = std::mem::replace(&mut *guard, placeholder);
        drop(conexion_anterior);

        let wal_path = PathBuf::from(format!("{}-wal", self.ruta.display()));
        let shm_path = PathBuf::from(format!("{}-shm", self.ruta.display()));
        let rollback_path = self
            .dir_datos
            .join("respaldos")
            .join("rollback_actual.sqlite");
        let mut rollback_creado = false;

        let resultado: Result<Connection, ErrorMostrador> = (|| {
            if self.ruta.exists() {
                copiar_archivo_atomico(&self.ruta, &rollback_path).map_err(|e| {
                    ErrorMostrador::Io(format!(
                        "No se pudo resguardar base actual antes de restaurar: {e}"
                    ))
                })?;
                rollback_creado = true;
            }
            if wal_path.exists() {
                std::fs::remove_file(&wal_path).map_err(|err| {
                    ErrorMostrador::Io(format!(
                        "No se pudo eliminar el archivo WAL previo; restauración abortada para proteger la base: {err}"
                    ))
                })?;
            }
            if shm_path.exists() {
                std::fs::remove_file(&shm_path).map_err(|err| {
                    ErrorMostrador::Io(format!(
                        "No se pudo eliminar el archivo SHM previo; restauración abortada para proteger la base: {err}"
                    ))
                })?;
            }

            // Intentar rename atómico; si cruza volumen, copia atómica y eliminar temporal
            let swap_res = std::fs::rename(&ruta_temp, &self.ruta).or_else(|_| {
                copiar_archivo_atomico(&ruta_temp, &self.ruta)?;
                if let Err(rm_err) = std::fs::remove_file(&ruta_temp) {
                    eprintln!("No se pudo eliminar temporal tras copia: {rm_err}");
                }
                Ok::<(), std::io::Error>(())
            });
            if let Err(err) = swap_res {
                return Err(ErrorMostrador::Io(format!(
                    "No se pudo reemplazar la base de datos: {err}"
                )));
            }

            let mut nueva = Connection::open(&self.ruta)?;
            Self::configurar_y_preparar(&mut nueva, None)?;
            crate::seguridad::revocar_todas_las_sesiones(&nueva)?;
            Ok(nueva)
        })();

        let nueva_conn = match resultado {
            Ok(conn) => {
                if rollback_path.exists() {
                    if let Err(rm_err) = std::fs::remove_file(&rollback_path) {
                        eprintln!("No se pudo eliminar copia rollback temporal: {rm_err}");
                    }
                }
                conn
            }
            Err(err) => {
                invalidar_cache_integridad();
                // Revertir al archivo anterior de forma atómica si el reemplazo/apertura falló
                if rollback_creado && rollback_path.exists() {
                    if let Err(rb_err) = copiar_archivo_atomico(&rollback_path, &self.ruta) {
                        crate::logging::escribir_log_archivo(
                            &self.dir_datos,
                            "FATAL",
                            "respaldos",
                            &format!("Error crítico revirtiendo base: {rb_err}"),
                        );
                    }
                }
                // Limpiar WAL/SHM residuales de la base restaurada fallida
                if wal_path.exists() {
                    if let Err(wal_err) = std::fs::remove_file(&wal_path) {
                        eprintln!("No se pudo limpiar WAL tras fallo de restauración: {wal_err}");
                    }
                }
                if shm_path.exists() {
                    if let Err(shm_err) = std::fs::remove_file(&shm_path) {
                        eprintln!("No se pudo limpiar SHM tras fallo de restauración: {shm_err}");
                    }
                }
                if ruta_temp.exists() {
                    if let Err(tmp_err) = std::fs::remove_file(&ruta_temp) {
                        eprintln!("No se pudo limpiar temporal de restauración: {tmp_err}");
                    }
                }

                // Reabrir una conexión válida sobre la base revertida; nunca silenciar fallo total
                let reabierta = Connection::open(&self.ruta)
                    .map_err(ErrorMostrador::from)
                    .and_then(|mut c| {
                        Self::configurar_y_preparar(&mut c, None)?;
                        Ok(c)
                    });
                match reabierta {
                    Ok(c) => {
                        *guard = c;
                        self.base_desconectada.store(false, AtomicOrdering::Release);
                    }
                    Err(err_reabrir) => {
                        let msg_crit = format!(
                            "Error crítico reabriendo base tras restauración fallida: {err_reabrir}"
                        );
                        crate::logging::escribir_log_archivo(
                            &self.dir_datos,
                            "FATAL",
                            "respaldos",
                            &msg_crit,
                        );
                        match Connection::open(&self.ruta) {
                            Ok(c) => {
                                *guard = c;
                                self.base_desconectada.store(false, AtomicOrdering::Release);
                            }
                            Err(err_open) => {
                                crate::logging::escribir_log_archivo(
                                    &self.dir_datos,
                                    "FATAL",
                                    "respaldos",
                                    &format!("Error abriendo base tras rollback: {err_open}"),
                                );
                                // Baja: nunca asignar al guard una conexión a otra ruta distinta de `self.ruta`.
                                // Si la reapertura directa falla, reintentar copiando el rollback sobre la ruta activa.
                                if rollback_creado && rollback_path.exists() {
                                    if let Err(rb_err) =
                                        copiar_archivo_atomico(&rollback_path, &self.ruta)
                                    {
                                        crate::logging::escribir_log_archivo(
                                            &self.dir_datos,
                                            "FATAL",
                                            "respaldos",
                                            &format!("Error restaurando rollback sobre la base activa: {rb_err}"),
                                        );
                                    } else if let Ok(mut c) = Connection::open(&self.ruta) {
                                        if Self::configurar_y_preparar(&mut c, None).is_ok() {
                                            *guard = c;
                                            self.base_desconectada
                                                .store(false, AtomicOrdering::Release);
                                        } else {
                                            self.base_desconectada
                                                .store(true, AtomicOrdering::Release);
                                        }
                                    } else {
                                        self.base_desconectada.store(true, AtomicOrdering::Release);
                                    }
                                } else {
                                    self.base_desconectada.store(true, AtomicOrdering::Release);
                                }
                                if self.base_desconectada.load(AtomicOrdering::Acquire) {
                                    return Err(ErrorMostrador::BaseDatos(
                                        "No se pudo reabrir la base de datos tras el fallo de restauración. Cerrá Mostrador y restaurá manualmente desde la carpeta de respaldos.".to_string(),
                                    ));
                                }
                            }
                        }
                    }
                }
                return Err(err);
            }
        };
        *guard = nueva_conn;
        self.base_desconectada.store(false, AtomicOrdering::Release);
        drop(guard);
        invalidar_cache_integridad();

        let advertencia_img = match respaldos::restaurar_imagenes_zip_con_passphrase(
            &self.dir_datos,
            nombre_archivo,
            passphrase,
        ) {
            Ok(_) => None,
            Err(err) => {
                let msg = format!("Advertencia al restaurar imágenes asociadas al respaldo: {err}");
                crate::logging::escribir_log_archivo(&self.dir_datos, "WARN", "respaldos", &msg);
                Some(msg)
            }
        };

        let mensaje = match advertencia_img {
            None => "Respaldo restaurado y verificado correctamente. Reiniciá Mostrador e iniciá sesión nuevamente.".to_string(),
            Some(adv) => format!("Base restaurada correctamente, pero hubo un inconveniente con las imágenes: {adv}"),
        };

        Ok(ResultadoRestauracion {
            restaurado: true,
            requiere_reinicio: true,
            respaldo_previo,
            mensaje,
        })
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
    ///
    /// `PRAGMA integrity_check` se sirve desde una caché con TTL de 10 minutos para evitar
    /// bloquear el `Mutex<Connection>` en cada refresco. Usar [`Self::obtener_estado_con_verificacion`]
    /// con `verificar_integridad = true` para forzar un chequeo completo.
    pub fn obtener_estado(
        &self,
        version_app: &str,
        mostrar_ruta: bool,
        mostrar_conteos: bool,
    ) -> Result<EstadoSistema, ErrorMostrador> {
        self.obtener_estado_con_verificacion(version_app, mostrar_ruta, mostrar_conteos, false)
    }

    /// Igual que [`Self::obtener_estado`], permitiendo forzar `PRAGMA integrity_check` bajo lock.
    pub fn obtener_estado_con_verificacion(
        &self,
        version_app: &str,
        mostrar_ruta: bool,
        mostrar_conteos: bool,
        verificar_integridad: bool,
    ) -> Result<EstadoSistema, ErrorMostrador> {
        self.con_conexion(|conn| {
            let modo_journal: String = conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))?;
            let check = self.obtener_check_integridad(conn, verificar_integridad)?;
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

    /// Obtiene el resultado de `PRAGMA integrity_check` desde caché (TTL 10 min) o lo ejecuta.
    fn obtener_check_integridad(
        &self,
        conn: &Connection,
        forzar: bool,
    ) -> Result<String, ErrorMostrador> {
        let cacheable = self.ruta != Path::new(":memory:");
        if !forzar && cacheable {
            if let Ok(cache) = CACHE_INTEGRIDAD.lock() {
                if let Some((ruta, instante, valor)) = cache.as_ref() {
                    if ruta == &self.ruta && instante.elapsed() < TTL_INTEGRIDAD {
                        return Ok(valor.clone());
                    }
                }
            }
        }
        let check: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
        if cacheable {
            if let Ok(mut cache) = CACHE_INTEGRIDAD.lock() {
                *cache = Some((self.ruta.clone(), Instant::now(), check.clone()));
            }
        }
        Ok(check)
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

/// Purga sesiones expiradas/revocadas con más de 90 días e intentos de login con más de
/// 30 días, y ejecuta `PRAGMA optimize` (`P2-06`). No debe llamarse reteniendo locks largos.
pub fn purgar_datos_historicos(conn: &Connection) -> Result<(), ErrorMostrador> {
    let ahora_dt = chrono::Utc::now()
        .with_timezone(&offset_argentina())
        .naive_local();
    let formato = "%Y-%m-%d %H:%M:%S";
    let ahora = ahora_dt.format(formato).to_string();
    let corte_90 = (ahora_dt - chrono::Duration::days(90))
        .format(formato)
        .to_string();
    let corte_30 = (ahora_dt - chrono::Duration::days(30))
        .format(formato)
        .to_string();

    conn.execute(
        "DELETE FROM sesiones
         WHERE (revocada = 1 OR expira_en < ?1)
           AND COALESCE(NULLIF(TRIM(ultimo_uso_en), ''), creada_en) < ?2",
        rusqlite::params![ahora, corte_90],
    )?;
    conn.execute("DELETE FROM intentos_login WHERE fecha < ?1", [&corte_30])?;
    let _purgadas = crate::logging::purgar_registro_errores(conn)?;
    conn.execute_batch("PRAGMA optimize;")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn inicializa_esquema_semilla_y_fts5() -> TestRes {
        let db = BaseDatos::en_memoria()?;
        let estado = db.obtener_estado("0.4.0", true, true)?;
        assert!(estado.integridad_ok);
        assert_eq!(estado.version_esquema, migraciones::VERSION_ESQUEMA_ACTUAL);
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
        })?;
        Ok(())
    }

    #[test]
    fn migra_fixture_real_mostrador_v7() -> TestRes {
        let json = include_str!("../../../fixtures/legacy_mostrador_v7.json");
        let db = BaseDatos::en_memoria()?;
        let resumen = db.con_conexion(|conn| migracion_legacy::migrar_json_legacy(conn, json))?;
        assert_eq!(resumen.schema_origen, 7);
        assert_eq!(resumen.productos, 8);
        assert_eq!(resumen.clientes, 2);
        assert_eq!(resumen.saldo_total_clientes_centavos, 1_250_000);
        assert_eq!(resumen.turnos, 1);

        // Verificar que las categorías y proveedores se vincularon realmente por FK
        let huerfanos: i64 = db.con_conexion(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM productos WHERE categoria_id IS NULL",
                [],
                |r| r.get(0),
            )?)
        })?;
        assert_eq!(huerfanos, 0);

        // BE-20: reimportar el mismo JSON legacy debe rechazarse para evitar duplicar datos
        let dup = db.con_conexion(|conn| migracion_legacy::migrar_json_legacy(conn, json));
        assert!(dup.is_err());
        Ok(())
    }

    #[test]
    fn respaldo_en_caliente_en_archivo_real() -> TestRes {
        let tmp = std::env::temp_dir().join(format!(
            "mostrador_test_bk_{}",
            chrono::Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let db = BaseDatos::abrir(&tmp)?;
        let estado = db.obtener_estado("0.4.0", false, false)?;
        assert_eq!(estado.modo_journal, "wal");
        assert!(estado.integridad_ok);
        assert!(estado.ruta_bd.is_none());
        assert!(estado.total_ventas.is_none());
        let ruta_bk = db.crear_respaldo_en_caliente()?;
        assert!(ruta_bk.exists());
        db.cerrar_limpiamente();
        drop(db);
        if let Err(err) = std::fs::remove_dir_all(&tmp) {
            eprintln!("No se pudo limpiar carpeta temporal de test: {err}");
        }
        Ok(())
    }

    #[test]
    fn rechaza_respaldo_con_esquema_mas_nuevo() -> TestRes {
        let tmp = std::env::temp_dir().join(format!(
            "mostrador_test_newer_{}",
            chrono::Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        std::fs::create_dir_all(&tmp)?;
        let ruta_uv = tmp.join("futuro_uv.sqlite");
        {
            let c = Connection::open(&ruta_uv)?;
            c.execute_batch("PRAGMA user_version = 999;")?;
        }
        assert!(respaldos::verificar_integridad_sqlite(&ruta_uv).is_err());

        let ruta_mig = tmp.join("futuro_mig.sqlite");
        {
            let c = Connection::open(&ruta_mig)?;
            c.execute_batch(
                "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, nombre TEXT NOT NULL, aplicada_en TEXT NOT NULL);
                 INSERT INTO schema_migrations VALUES (999, 'futura', '2099-01-01 00:00:00');",
            )?;
        }
        assert!(respaldos::verificar_integridad_sqlite(&ruta_mig).is_err());
        if let Err(err) = std::fs::remove_dir_all(&tmp) {
            eprintln!("No se pudo limpiar temporal de esquema futuro: {err}");
        }
        Ok(())
    }
}
