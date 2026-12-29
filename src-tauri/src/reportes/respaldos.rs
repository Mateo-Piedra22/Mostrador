//! Respaldos SQLite en caliente comprimidos con gzip, imágenes `.imagenes.zip`, retención segura y restauración atómica (`BE-15`).

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Local, NaiveDateTime, Utc};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::core::fecha::{ahora_ar_iso8601, offset_argentina};
use crate::error::ErrorMostrador;

/// Tamaño máximo descomprimido admitido al restaurar un `.sqlite.gz` (512 MiB, anti gzip-bomb).
pub const MAX_BYTES_RESTAURACION: u64 = 512 * 1024 * 1024;
/// Cantidad máxima de respaldos automáticos `pre_restore_*` y `pre_update_*` a conservar.
pub const MAX_RETENCION_SEGURIDAD: usize = 5;
/// Mutex global para serializar operaciones concurrentes de respaldo y restauración.
static LOCK_RESPALDOS: Mutex<()> = Mutex::new(());

/// Ejecuta una operación de respaldo/restauración bajo exclusión mutua global.
pub fn con_lock_respaldos<T, F>(f: F) -> Result<T, ErrorMostrador>
where
    F: FnOnce() -> Result<T, ErrorMostrador>,
{
    let _guard = LOCK_RESPALDOS.lock().map_err(|_| {
        ErrorMostrador::Io("No se pudo coordinar el acceso exclusivo a respaldos.".to_string())
    })?;
    f()
}

fn bool_true() -> bool {
    true
}

/// Configuración de respaldos automáticos, imágenes y retención.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigRespaldo {
    /// Habilita respaldos automáticos periódicos en segundo plano.
    pub automatico_habilitado: bool,
    /// Frecuencia en horas (`1..=720`).
    pub frecuencia_horas: i64,
    /// Cantidad máxima de archivos `.sqlite.gz` / `.sqlite` a conservar.
    pub retencion_maxima: usize,
    /// Comprime el respaldo con gzip.
    pub comprimir_gzip: bool,
    /// Empaqueta también las imágenes WebP en un archivo compañero `.imagenes.zip`.
    #[serde(default = "bool_true")]
    pub incluir_imagenes: bool,
    /// Dispara un respaldo automático silencioso cada vez que se cierra un turno de caja.
    #[serde(default = "bool_true")]
    pub respaldar_al_cerrar_turno: bool,
    /// Timestamp ISO 8601 `-03:00` del último respaldo exitoso.
    pub ultimo_respaldo_en: String,
}

impl Default for ConfigRespaldo {
    fn default() -> Self {
        Self {
            automatico_habilitado: true,
            frecuencia_horas: 24,
            retencion_maxima: 15,
            comprimir_gzip: true,
            incluir_imagenes: true,
            respaldar_al_cerrar_turno: true,
            ultimo_respaldo_en: String::new(),
        }
    }
}

/// Información de un archivo de respaldo guardado en disco.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivoRespaldo {
    /// Nombre del archivo.
    pub nombre: String,
    /// Ruta absoluta.
    pub ruta: String,
    /// Tamaño en bytes.
    pub tamano_bytes: u64,
    /// Fecha/hora ISO 8601 AR (`-03:00`) real derivada del archivo.
    pub creado_en: String,
}

/// Resultado de restaurar un respaldo en caliente.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultadoRestauracion {
    /// `true` cuando la base fue reemplazada con éxito y pasó `integrity_check`.
    pub restaurado: bool,
    /// Indica a la UI que debe reiniciar la sesión / aplicación.
    pub requiere_reinicio: bool,
    /// Nombre del respaldo de seguridad creado automáticamente antes de restaurar.
    pub respaldo_previo: String,
    /// Mensaje informativo para el usuario.
    pub mensaje: String,
}

/// Obtiene la configuración de respaldos desde SQLite.
pub fn obtener_config_respaldo(conn: &Connection) -> Result<ConfigRespaldo, ErrorMostrador> {
    let row: Option<(i64, i64, i64, i64, i64, i64, String)> = conn
        .query_row(
            "SELECT automatico_habilitado, frecuencia_horas, retencion_maxima, comprimir_gzip,
                    incluir_imagenes, respaldar_al_cerrar_turno, ultimo_respaldo_en
             FROM respaldo_config WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((auto, freq, ret, gz, img, cerrar, ult)) => ConfigRespaldo {
            automatico_habilitado: auto != 0,
            frecuencia_horas: freq,
            retencion_maxima: usize::try_from(ret).unwrap_or(15).max(1),
            comprimir_gzip: gz != 0,
            incluir_imagenes: img != 0,
            respaldar_al_cerrar_turno: cerrar != 0,
            ultimo_respaldo_en: ult,
        },
        None => ConfigRespaldo::default(),
    })
}

/// Guarda la configuración de respaldos en SQLite.
pub fn guardar_config_respaldo(
    conn: &Connection,
    cfg: &ConfigRespaldo,
) -> Result<ConfigRespaldo, ErrorMostrador> {
    let freq = cfg.frecuencia_horas.clamp(1, 720);
    let ret = i64::try_from(cfg.retencion_maxima.clamp(1, 200)).unwrap_or(15);
    conn.execute(
        "INSERT INTO respaldo_config
            (id, automatico_habilitado, frecuencia_horas, retencion_maxima, comprimir_gzip,
             incluir_imagenes, respaldar_al_cerrar_turno, ultimo_respaldo_en, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
            automatico_habilitado = excluded.automatico_habilitado,
            frecuencia_horas = excluded.frecuencia_horas,
            retencion_maxima = excluded.retencion_maxima,
            comprimir_gzip = excluded.comprimir_gzip,
            incluir_imagenes = excluded.incluir_imagenes,
            respaldar_al_cerrar_turno = excluded.respaldar_al_cerrar_turno,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.automatico_habilitado),
            freq,
            ret,
            i64::from(cfg.comprimir_gzip),
            i64::from(cfg.incluir_imagenes),
            i64::from(cfg.respaldar_al_cerrar_turno),
            cfg.ultimo_respaldo_en,
            ahora_ar_iso8601(),
        ],
    )?;
    obtener_config_respaldo(conn)
}

/// Verifica la integridad física, referencial y compatibilidad de versión de esquema
/// de un archivo SQLite externo (`BED-023` + rechazo de esquemas más nuevos).
pub fn verificar_integridad_sqlite(ruta: &Path) -> Result<(), ErrorMostrador> {
    let conn = Connection::open(ruta)?;
    let check: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
    if !check.eq_ignore_ascii_case("ok") {
        return Err(ErrorMostrador::BaseDatos(format!(
            "El archivo SQLite no superó la verificación de integridad: {check}"
        )));
    }
    let version_soportada = crate::db::migraciones::VERSION_ESQUEMA_ACTUAL;
    let user_ver: i64 = conn.query_row("PRAGMA user_version;", [], |r| r.get(0))?;
    if user_ver > version_soportada {
        return Err(ErrorMostrador::Validacion(format!(
            "El respaldo pertenece a una versión más nueva de Mostrador (user_version {user_ver}, actual {version_soportada}). Actualizá la aplicación antes de restaurar."
        )));
    }
    let tiene_migraciones: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
        [],
        |r| r.get(0),
    )?;
    if tiene_migraciones > 0 {
        let ver_respaldo: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )?;
        if ver_respaldo > version_soportada {
            return Err(ErrorMostrador::Validacion(format!(
                "El respaldo pertenece a una versión más nueva de Mostrador (esquema {ver_respaldo}, actual {version_soportada}). Actualizá la aplicación antes de restaurar."
            )));
        }
    }
    let mut stmt_fk = conn.prepare("PRAGMA foreign_key_check;")?;
    let fk_err: Option<String> = stmt_fk
        .query_map([], |r| r.get::<_, String>(0))?
        .next()
        .transpose()?;
    if let Some(tabla) = fk_err {
        return Err(ErrorMostrador::BaseDatos(format!(
            "El respaldo tiene referencias rotas en la tabla '{tabla}'."
        )));
    }
    Ok(())
}

/// Traduce errores de E/S de respaldos, destacando disco lleno (`ENOSPC` / Windows `112`).
fn error_io_respaldo(contexto: &str, err: &io::Error) -> ErrorMostrador {
    let sin_espacio = err.kind() == io::ErrorKind::StorageFull
        || matches!(err.raw_os_error(), Some(28) | Some(39) | Some(112));
    if sin_espacio {
        ErrorMostrador::Io(format!(
            "Espacio insuficiente en disco ({contexto}). Liberá espacio y volvé a intentar."
        ))
    } else {
        ErrorMostrador::Io(format!("{contexto}: {err}"))
    }
}

/// Restaura imágenes `.webp` desde el archivo `.imagenes.zip` asociado al respaldo con protección
/// anti *zip-slip* y límites de tamaño descomprimido (`BED-023`).
pub fn restaurar_imagenes_zip(
    dir_datos: &Path,
    nombre_respaldo: &str,
) -> Result<usize, ErrorMostrador> {
    const MAX_ARCHIVOS_ZIP: usize = 20_000;
    const MAX_BYTES_POR_ARCHIVO: u64 = 10 * 1024 * 1024;
    const MAX_BYTES_TOTALES: u64 = 256 * 1024 * 1024;

    let seguro = sanitizar_nombre_respaldo(nombre_respaldo)?;
    let base = seguro
        .strip_suffix(".sqlite.gz")
        .or_else(|| seguro.strip_suffix(".sqlite"))
        .unwrap_or(&seguro);
    let ruta_zip = dir_datos
        .join("respaldos")
        .join(format!("{base}.imagenes.zip"));
    if !ruta_zip.exists() {
        return Ok(0);
    }

    let file = File::open(&ruta_zip)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo abrir zip de imágenes: {e}")))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| ErrorMostrador::Validacion(format!("Zip de imágenes inválido: {e}")))?;
    if archive.len() > MAX_ARCHIVOS_ZIP {
        return Err(ErrorMostrador::Validacion(
            "El archivo de imágenes excede el límite máximo de entradas.".to_string(),
        ));
    }

    let dir_img = dir_datos.join("imagenes");
    fs::create_dir_all(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de imágenes: {e}")))?;
    let dir_canon = fs::canonicalize(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo resolver carpeta de imágenes: {e}")))?;

    let mut total_escrito = 0_u64;
    let mut restauradas = 0_usize;
    for i in 0..archive.len() {
        let entrada = archive
            .by_index(i)
            .map_err(|e| ErrorMostrador::Validacion(format!("Entrada zip inválida: {e}")))?;
        if entrada.is_dir() {
            continue;
        }
        let Some(rel_segura) = entrada.enclosed_name() else {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes contiene rutas inseguras (zip-slip bloqueado)."
                    .to_string(),
            ));
        };
        if rel_segura.components().count() != 1 {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes contiene subdirectorios no permitidos.".to_string(),
            ));
        }
        let nombre = rel_segura.to_string_lossy().to_string();
        if !nombre.ends_with(".webp") {
            return Err(ErrorMostrador::Validacion(format!(
                "Archivo no permitido en respaldo de imágenes: '{nombre}'."
            )));
        }
        if entrada.size() > MAX_BYTES_POR_ARCHIVO {
            return Err(ErrorMostrador::Validacion(format!(
                "La imagen '{nombre}' supera el límite permitido (10 MB)."
            )));
        }
        let destino = dir_canon.join(&nombre);
        let mut lector = entrada.take(MAX_BYTES_POR_ARCHIVO + 1);
        let mut buf = Vec::new();
        lector
            .read_to_end(&mut buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error extrayendo imagen '{nombre}': {e}")))?;
        let tam = u64::try_from(buf.len()).unwrap_or(MAX_BYTES_POR_ARCHIVO + 1);
        if tam > MAX_BYTES_POR_ARCHIVO {
            return Err(ErrorMostrador::Validacion(format!(
                "La imagen '{nombre}' excede el tamaño máximo al descomprimir."
            )));
        }
        total_escrito = total_escrito.saturating_add(tam);
        if total_escrito > MAX_BYTES_TOTALES {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes excede el tamaño total máximo (256 MB).".to_string(),
            ));
        }
        fs::write(&destino, &buf)
            .map_err(|e| error_io_respaldo(&format!("Error guardando imagen '{nombre}'"), &e))?;
        restauradas += 1;
    }
    Ok(restauradas)
}

fn empaquetar_imagenes_zip(dir_datos: &Path, ruta_zip: &Path) -> Result<bool, ErrorMostrador> {
    let dir_img = dir_datos.join("imagenes");
    if !dir_img.exists() {
        return Ok(false);
    }
    let entries = fs::read_dir(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer carpeta de imágenes: {e}")))?;
    let mut archivos = Vec::new();
    for entry_res in entries {
        let entry = entry_res.map_err(|e| {
            ErrorMostrador::Io(format!(
                "No se pudo leer entrada de carpeta de imágenes: {e}"
            ))
        })?;
        let p = entry.path();
        if p.is_file() {
            archivos.push(p);
        }
    }
    if archivos.is_empty() {
        return Ok(false);
    }

    let file = File::create(ruta_zip)
        .map_err(|e| error_io_respaldo("No se pudo crear zip de imágenes", &e))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut buf = Vec::new();
    for path in archivos {
        let name = path
            .file_name()
            .ok_or_else(|| {
                ErrorMostrador::Io(format!(
                    "No se pudo obtener el nombre de archivo de '{}'.",
                    path.display()
                ))
            })?
            .to_string_lossy()
            .to_string();
        zip.start_file(&name, opts)
            .map_err(|e| ErrorMostrador::Io(format!("Error agregando '{name}' al zip: {e}")))?;
        buf.clear();
        let mut f = File::open(&path)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo imagen '{name}': {e}")))?;
        f.read_to_end(&mut buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo bytes de '{name}': {e}")))?;
        zip.write_all(&buf)
            .map_err(|e| error_io_respaldo(&format!("Error escribiendo '{name}' en zip"), &e))?;
    }
    zip.finish()
        .map_err(|e| ErrorMostrador::Io(format!("Error finalizando zip de imágenes: {e}")))?;
    Ok(true)
}

fn sello_unico() -> String {
    Utc::now()
        .with_timezone(&offset_argentina())
        .format("%Y%m%d_%H%M%S_%3f")
        .to_string()
}

/// Copia la base origen a un archivo SQLite crudo usando la API de backup en caliente.
fn copiar_base_a_raw(conn: &Connection, ruta_raw: &Path) -> Result<(), ErrorMostrador> {
    let mut dst = Connection::open(ruta_raw)?;
    let backup = rusqlite::backup::Backup::new(conn, &mut dst)?;
    backup.run_to_completion(50, Duration::from_millis(5), None)?;
    Ok(())
}

/// Verifica integridad, comprime (si corresponde) y empaqueta imágenes sobre un respaldo crudo.
fn finalizar_archivo_respaldo(
    dir_datos: &Path,
    dir_respaldos: &Path,
    base: &str,
    prefijo: &str,
    cfg: &ConfigRespaldo,
    ruta_raw: &Path,
) -> Result<PathBuf, ErrorMostrador> {
    // Verificar integridad ANTES de comprimir o rotar respaldos previos
    if let Err(err) = verificar_integridad_sqlite(ruta_raw) {
        if let Err(rm_err) = fs::remove_file(ruta_raw) {
            eprintln!("No se pudo borrar respaldo corrupto temporal: {rm_err}");
        }
        return Err(err);
    }

    let ruta_final = if cfg.comprimir_gzip {
        let ruta_gz = dir_respaldos.join(format!("{base}.sqlite.gz"));
        let res_gz = (|| -> Result<(), ErrorMostrador> {
            let mut entrada = File::open(ruta_raw).map_err(|e| {
                ErrorMostrador::Io(format!("No se pudo abrir respaldo temporal: {e}"))
            })?;
            let salida = File::create(&ruta_gz)
                .map_err(|e| error_io_respaldo("No se pudo crear archivo gzip", &e))?;
            let mut encoder = GzEncoder::new(salida, Compression::default());
            io::copy(&mut entrada, &mut encoder)
                .map_err(|e| error_io_respaldo("Error comprimiendo respaldo", &e))?;
            encoder
                .finish()
                .map_err(|e| error_io_respaldo("Error finalizando gzip", &e))?;
            Ok(())
        })();
        if let Err(err) = res_gz {
            if let Err(rm_err) = fs::remove_file(ruta_raw) {
                eprintln!("No se pudo limpiar respaldo crudo tras fallo gzip: {rm_err}");
            }
            if ruta_gz.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_gz) {
                    eprintln!("No se pudo limpiar gzip incompleto: {rm_err}");
                }
            }
            return Err(err);
        }
        if let Err(err) = fs::remove_file(ruta_raw) {
            eprintln!("No se pudo borrar respaldo crudo temporal: {err}");
        }
        ruta_gz
    } else {
        ruta_raw.to_path_buf()
    };

    if cfg.incluir_imagenes && prefijo == "mostrador" {
        let ruta_zip = dir_respaldos.join(format!("{base}.imagenes.zip"));
        if let Err(err) = empaquetar_imagenes_zip(dir_datos, &ruta_zip) {
            if ruta_zip.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_zip) {
                    eprintln!("No se pudo limpiar zip de imágenes incompleto: {rm_err}");
                }
            }
            return Err(ErrorMostrador::Io(format!(
                "La base se respaldó en '{}', pero falló el empaquetado de imágenes: {err}",
                ruta_final.display()
            )));
        }
    }

    Ok(ruta_final)
}

fn actualizar_ultimo_respaldo(
    conn: &Connection,
    cfg: &ConfigRespaldo,
    ahora: &str,
) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT INTO respaldo_config
            (id, automatico_habilitado, frecuencia_horas, retencion_maxima, comprimir_gzip,
             incluir_imagenes, respaldar_al_cerrar_turno, ultimo_respaldo_en, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT(id) DO UPDATE SET
            ultimo_respaldo_en = excluded.ultimo_respaldo_en,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.automatico_habilitado),
            cfg.frecuencia_horas,
            i64::try_from(cfg.retencion_maxima).unwrap_or(15),
            i64::from(cfg.comprimir_gzip),
            i64::from(cfg.incluir_imagenes),
            i64::from(cfg.respaldar_al_cerrar_turno),
            ahora,
        ],
    )?;
    Ok(())
}

fn construir_archivo_respaldo(
    ruta_final: &Path,
    creado_en: String,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    let meta = fs::metadata(ruta_final)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer metadata del respaldo: {e}")))?;
    Ok(ArchivoRespaldo {
        nombre: ruta_final
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        ruta: ruta_final.to_string_lossy().to_string(),
        tamano_bytes: meta.len(),
        creado_en,
    })
}

/// Crea un respaldo SQLite consistente con prefijo configurable (`mostrador` o `pre_restore`),
/// validando `PRAGMA integrity_check` antes de comprimir y antes de rotar.
pub fn crear_respaldo_con_prefijo(
    conn: &mut Connection,
    dir_datos: &Path,
    prefijo: &str,
    actualizar_ultimo: bool,
    rotar: bool,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    let cfg = obtener_config_respaldo(conn)?;
    let dir_respaldos = dir_datos.join("respaldos");
    fs::create_dir_all(&dir_respaldos)
        .map_err(|e| error_io_respaldo("No se pudo crear carpeta de respaldos", &e))?;

    let sello = sello_unico();
    let base = format!("{prefijo}_{sello}");
    let ruta_raw = dir_respaldos.join(format!("{base}.sqlite"));
    copiar_base_a_raw(conn, &ruta_raw)?;

    let ruta_final =
        finalizar_archivo_respaldo(dir_datos, &dir_respaldos, &base, prefijo, &cfg, &ruta_raw)?;

    let ahora = ahora_ar_iso8601();
    if actualizar_ultimo {
        actualizar_ultimo_respaldo(conn, &cfg, &ahora)?;
    }

    if rotar {
        aplicar_retencion(&dir_respaldos, cfg.retencion_maxima);
    }
    if prefijo == "pre_restore" || prefijo == "pre_update" {
        aplicar_retencion_prefijo(
            &dir_respaldos,
            &format!("{prefijo}_"),
            MAX_RETENCION_SEGURIDAD,
        );
    }

    construir_archivo_respaldo(&ruta_final, ahora)
}

/// Crea un respaldo con prefijo configurable **sin retener el `Mutex<Connection>`** durante
/// la copia SQLite, la verificación `integrity_check`, gzip ni la rotación.
pub fn crear_respaldo_con_prefijo_sin_lock(
    bd: &crate::db::BaseDatos,
    dir: &Path,
    prefijo: &str,
    actualizar_ultimo: bool,
    rotar: bool,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    con_lock_respaldos(|| {
        let cfg = bd.con_conexion(|conn| obtener_config_respaldo(conn))?;
        let dir_respaldos = dir.join("respaldos");
        fs::create_dir_all(&dir_respaldos).map_err(|e| {
            ErrorMostrador::Io(format!("No se pudo crear carpeta de respaldos: {e}"))
        })?;

        let sello = sello_unico();
        let base = format!("{prefijo}_{sello}");
        let ruta_raw = dir_respaldos.join(format!("{base}.sqlite"));
        let ruta_bd = bd.ruta_bd();

        let copia_concurrente = if ruta_bd == Path::new(":memory:") {
            Err(ErrorMostrador::BaseDatos(
                "La base en memoria no tiene archivo para una copia concurrente.".to_string(),
            ))
        } else {
            (|| -> Result<(), ErrorMostrador> {
                let conn_ro = Connection::open_with_flags(
                    ruta_bd,
                    rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
                )?;
                conn_ro.busy_timeout(Duration::from_millis(5000))?;
                copiar_base_a_raw(&conn_ro, &ruta_raw)
            })()
        };

        if let Err(err_ro) = copia_concurrente {
            if ruta_raw.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_raw) {
                    eprintln!("No se pudo limpiar respaldo crudo fallido: {rm_err}");
                }
            }
            eprintln!(
                "Aviso: copia concurrente de respaldo no disponible ({err_ro}); se copia bajo lock."
            );
            bd.con_conexion(|conn| copiar_base_a_raw(conn, &ruta_raw))?;
        }

        let ruta_final =
            finalizar_archivo_respaldo(dir, &dir_respaldos, &base, prefijo, &cfg, &ruta_raw)?;

        let ahora = ahora_ar_iso8601();
        if actualizar_ultimo {
            bd.con_conexion(|conn| actualizar_ultimo_respaldo(conn, &cfg, &ahora))?;
        }
        if rotar {
            aplicar_retencion(&dir_respaldos, cfg.retencion_maxima);
        }
        if prefijo == "pre_restore" || prefijo == "pre_update" {
            aplicar_retencion_prefijo(
                &dir_respaldos,
                &format!("{prefijo}_"),
                MAX_RETENCION_SEGURIDAD,
            );
        }

        construir_archivo_respaldo(&ruta_final, ahora)
    })
}

/// Crea un respaldo SQLite consistente en caliente en `<dir_datos>/respaldos/`.
pub fn crear_respaldo_comprimido(
    conn: &mut Connection,
    dir_datos: &Path,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    crear_respaldo_con_prefijo(conn, dir_datos, "mostrador", true, true)
}

/// Crea un respaldo comprimido **sin retener el `Mutex<Connection>`** durante el backup,
/// la verificación `PRAGMA integrity_check`, gzip, ZIP de imágenes ni la rotación (`P1-14`).
pub fn crear_respaldo_comprimido_sin_lock(
    bd: &crate::db::BaseDatos,
    dir: &Path,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    crear_respaldo_con_prefijo_sin_lock(bd, dir, "mostrador", true, true)
}

/// Evalúa si ya corresponde ejecutar un respaldo automático según `frecuencia_horas`.
pub fn debe_ejecutar_respaldo_automatico(conn: &Connection) -> Result<bool, ErrorMostrador> {
    let cfg = obtener_config_respaldo(conn)?;
    if !cfg.automatico_habilitado {
        return Ok(false);
    }
    let ult = cfg.ultimo_respaldo_en.trim();
    if ult.is_empty() {
        return Ok(true);
    }
    let ahora = Utc::now();
    let anterior_opt = DateTime::parse_from_rfc3339(ult)
        .map(|d| d.with_timezone(&Utc))
        .ok()
        .or_else(|| {
            NaiveDateTime::parse_from_str(ult, "%Y-%m-%d %H:%M:%S")
                .ok()
                .and_then(|ndt| ndt.and_local_timezone(offset_argentina()).single())
                .map(|d| d.with_timezone(&Utc))
        });
    let Some(anterior) = anterior_opt else {
        return Ok(true);
    };
    let transcurrido_horas = ahora.signed_duration_since(anterior).num_hours();
    Ok(transcurrido_horas >= cfg.frecuencia_horas.max(1))
}

/// Aplica retención a los archivos de respaldo con un prefijo dado (`mostrador_`, `pre_restore_`, `pre_update_`).
pub fn aplicar_retencion_prefijo(dir_respaldos: &Path, prefijo: &str, max_conservar: usize) {
    let Ok(entries) = fs::read_dir(dir_respaldos) else {
        return;
    };
    let mut archivos: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            let n = p.file_name().unwrap_or_default().to_string_lossy();
            n.starts_with(prefijo) && (n.ends_with(".sqlite.gz") || n.ends_with(".sqlite"))
        })
        .collect();
    archivos.sort();
    while archivos.len() > max_conservar {
        if let Some(viejo) = archivos.first().cloned() {
            let nombre_viejo = viejo
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let stem = nombre_viejo
                .strip_suffix(".sqlite.gz")
                .or_else(|| nombre_viejo.strip_suffix(".sqlite"))
                .unwrap_or(&nombre_viejo);
            let zip_asoc = dir_respaldos.join(format!("{stem}.imagenes.zip"));
            if let Err(err) = fs::remove_file(&viejo) {
                eprintln!(
                    "No se pudo rotar respaldo antiguo {}: {err}",
                    viejo.display()
                );
            }
            if zip_asoc.exists() {
                if let Err(err) = fs::remove_file(&zip_asoc) {
                    eprintln!(
                        "No se pudo rotar zip de imágenes {}: {err}",
                        zip_asoc.display()
                    );
                }
            }
            archivos.remove(0);
        }
    }
}

fn aplicar_retencion(dir_respaldos: &Path, max_conservar: usize) {
    aplicar_retencion_prefijo(dir_respaldos, "mostrador_", max_conservar);
}

pub(crate) fn extraer_fecha_iso_respaldo(nombre: &str, ruta: &Path) -> String {
    let sin_prefijo = nombre
        .strip_prefix("mostrador_")
        .or_else(|| nombre.strip_prefix("pre_restore_"))
        .or_else(|| nombre.strip_prefix("pre_update_"))
        .unwrap_or(nombre);
    let sin_ext = sin_prefijo
        .strip_suffix(".sqlite.gz")
        .or_else(|| sin_prefijo.strip_suffix(".sqlite"))
        .unwrap_or(sin_prefijo);
    if sin_ext.len() >= 15 {
        if let Some(pref) = sin_ext.get(..15) {
            if let Ok(ndt) = NaiveDateTime::parse_from_str(pref, "%Y%m%d_%H%M%S") {
                return format!(
                    "{}T{}-03:00",
                    ndt.format("%Y-%m-%d"),
                    ndt.format("%H:%M:%S")
                );
            }
        }
    }
    if let Ok(meta) = fs::metadata(ruta) {
        if let Ok(modificado) = meta.modified() {
            let dt: DateTime<Local> = modificado.into();
            return dt
                .with_timezone(&offset_argentina())
                .format("%Y-%m-%dT%H:%M:%S-03:00")
                .to_string();
        }
    }
    ahora_ar_iso8601()
}

/// Lista los respaldos disponibles en `<data_dir>/respaldos`, más recientes primero.
pub fn listar_respaldos(dir_datos: &Path) -> Result<Vec<ArchivoRespaldo>, ErrorMostrador> {
    let dir_respaldos = dir_datos.join("respaldos");
    if !dir_respaldos.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let entries = fs::read_dir(&dir_respaldos)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo listar respaldos: {e}")))?;
    for entry in entries.flatten() {
        let ruta = entry.path();
        let nombre = ruta
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        if !nombre.ends_with(".sqlite.gz") && !nombre.ends_with(".sqlite") {
            continue;
        }
        let tamano_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let creado_en = extraer_fecha_iso_respaldo(&nombre, &ruta);
        out.push(ArchivoRespaldo {
            nombre,
            ruta: ruta.to_string_lossy().to_string(),
            tamano_bytes,
            creado_en,
        });
    }
    out.sort_by(|a, b| b.nombre.cmp(&a.nombre));
    Ok(out)
}

/// Valida el nombre de un archivo de respaldo evitando *path traversal* (`../`, `\`, `:`).
pub fn sanitizar_nombre_respaldo(nombre: &str) -> Result<String, ErrorMostrador> {
    let limpio = nombre.trim();
    if limpio.is_empty()
        || limpio.contains(['/', '\\', ':'])
        || limpio.contains("..")
        || Path::new(limpio).file_name().and_then(|s| s.to_str()) != Some(limpio)
        || (!limpio.ends_with(".sqlite.gz") && !limpio.ends_with(".sqlite"))
    {
        return Err(ErrorMostrador::Validacion(
            "Nombre de archivo de respaldo inválido.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Descomprime (si corresponde) con límite anti gzip-bomb y verifica integridad hacia una ruta temporal.
pub fn preparar_archivo_restauracion_con_limite(
    dir_datos: &Path,
    nombre_archivo: &str,
    max_bytes: u64,
) -> Result<PathBuf, ErrorMostrador> {
    let seguro = sanitizar_nombre_respaldo(nombre_archivo)?;
    let ruta_origen = dir_datos.join("respaldos").join(&seguro);
    if !ruta_origen.exists() {
        return Err(ErrorMostrador::NoEncontrado(format!("Respaldo '{seguro}'")));
    }

    let ruta_temp = dir_datos
        .join("respaldos")
        .join(format!("restore_tmp_{}.sqlite", sello_unico()));

    if seguro.ends_with(".sqlite.gz") {
        let res = (|| -> Result<(), ErrorMostrador> {
            let entrada = File::open(&ruta_origen)
                .map_err(|e| ErrorMostrador::Io(format!("No se pudo abrir respaldo: {e}")))?;
            let decoder = GzDecoder::new(entrada);
            let mut lector = decoder.take(max_bytes.saturating_add(1));
            let mut salida = File::create(&ruta_temp)
                .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear temporal: {e}")))?;
            let bytes = io::copy(&mut lector, &mut salida)
                .map_err(|e| ErrorMostrador::Io(format!("Error descomprimiendo respaldo: {e}")))?;
            if bytes > max_bytes {
                return Err(ErrorMostrador::Validacion(
                    "El respaldo comprimido excede el tamaño máximo permitido (posible archivo corrupto o bomba gzip)."
                        .to_string(),
                ));
            }
            salida
                .flush()
                .map_err(|e| ErrorMostrador::Io(format!("Error vaciando archivo temporal: {e}")))?;
            Ok(())
        })();
        if let Err(err) = res {
            if ruta_temp.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_temp) {
                    eprintln!("No se pudo limpiar temporal de restauración: {rm_err}");
                }
            }
            return Err(err);
        }
    } else {
        fs::copy(&ruta_origen, &ruta_temp)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo copiar respaldo: {e}")))?;
    }

    if let Err(err) = verificar_integridad_sqlite(&ruta_temp) {
        if let Err(rm_err) = fs::remove_file(&ruta_temp) {
            eprintln!("No se pudo limpiar respaldo corrupto temporal: {rm_err}");
        }
        return Err(err);
    }

    Ok(ruta_temp)
}

/// Descomprime (si corresponde) con tope de 512 MiB y verifica integridad de un respaldo.
pub fn preparar_archivo_restauracion(
    dir_datos: &Path,
    nombre_archivo: &str,
) -> Result<PathBuf, ErrorMostrador> {
    preparar_archivo_restauracion_con_limite(dir_datos, nombre_archivo, MAX_BYTES_RESTAURACION)
}
