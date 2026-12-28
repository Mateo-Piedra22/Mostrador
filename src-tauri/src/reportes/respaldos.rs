//! Respaldos SQLite en caliente comprimidos con gzip, imágenes `.imagenes.zip`, retención segura y restauración atómica (`BE-15`).

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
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

/// Verifica la integridad física y referencial de un archivo SQLite externo (`BED-023`).
pub fn verificar_integridad_sqlite(ruta: &Path) -> Result<(), ErrorMostrador> {
    let conn = Connection::open(ruta)?;
    let check: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0))?;
    if !check.eq_ignore_ascii_case("ok") {
        return Err(ErrorMostrador::BaseDatos(format!(
            "El archivo SQLite no superó la verificación de integridad: {check}"
        )));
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
            .map_err(|e| ErrorMostrador::Io(format!("Error guardando imagen '{nombre}': {e}")))?;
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
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            archivos.push(p);
        }
    }
    if archivos.is_empty() {
        return Ok(false);
    }

    let file = File::create(ruta_zip)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear zip de imágenes: {e}")))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut buf = Vec::new();
    for path in archivos {
        let Some(name) = path.file_name().map(|s| s.to_string_lossy().to_string()) else {
            continue;
        };
        zip.start_file(&name, opts)
            .map_err(|e| ErrorMostrador::Io(format!("Error agregando '{name}' al zip: {e}")))?;
        buf.clear();
        let mut f = File::open(&path)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo imagen '{name}': {e}")))?;
        f.read_to_end(&mut buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo bytes de '{name}': {e}")))?;
        zip.write_all(&buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error escribiendo '{name}' en zip: {e}")))?;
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
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de respaldos: {e}")))?;

    let sello = sello_unico();
    let base = format!("{prefijo}_{sello}");
    let ruta_raw = dir_respaldos.join(format!("{base}.sqlite"));
    {
        let mut dst = Connection::open(&ruta_raw)?;
        let backup = rusqlite::backup::Backup::new(conn, &mut dst)?;
        backup.run_to_completion(50, Duration::from_millis(5), None)?;
    }

    // Verificar integridad ANTES de comprimir o rotar respaldos previos
    if let Err(err) = verificar_integridad_sqlite(&ruta_raw) {
        if let Err(rm_err) = fs::remove_file(&ruta_raw) {
            eprintln!("No se pudo borrar respaldo corrupto temporal: {rm_err}");
        }
        return Err(err);
    }

    let ruta_final = if cfg.comprimir_gzip {
        let ruta_gz = dir_respaldos.join(format!("{base}.sqlite.gz"));
        let res_gz = (|| -> Result<(), ErrorMostrador> {
            let mut entrada = File::open(&ruta_raw).map_err(|e| {
                ErrorMostrador::Io(format!("No se pudo abrir respaldo temporal: {e}"))
            })?;
            let salida = File::create(&ruta_gz)
                .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear archivo gzip: {e}")))?;
            let mut encoder = GzEncoder::new(salida, Compression::default());
            io::copy(&mut entrada, &mut encoder)
                .map_err(|e| ErrorMostrador::Io(format!("Error comprimiendo respaldo: {e}")))?;
            encoder
                .finish()
                .map_err(|e| ErrorMostrador::Io(format!("Error finalizando gzip: {e}")))?;
            Ok(())
        })();
        if let Err(err) = res_gz {
            if let Err(rm_err) = fs::remove_file(&ruta_raw) {
                eprintln!("No se pudo limpiar respaldo crudo tras fallo gzip: {rm_err}");
            }
            if ruta_gz.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_gz) {
                    eprintln!("No se pudo limpiar gzip incompleto: {rm_err}");
                }
            }
            return Err(err);
        }
        if let Err(err) = fs::remove_file(&ruta_raw) {
            eprintln!("No se pudo borrar respaldo crudo temporal: {err}");
        }
        ruta_gz
    } else {
        ruta_raw
    };

    if cfg.incluir_imagenes && prefijo == "mostrador" {
        let ruta_zip = dir_respaldos.join(format!("{base}.imagenes.zip"));
        if let Err(err) = empaquetar_imagenes_zip(dir_datos, &ruta_zip) {
            eprintln!("Advertencia al respaldar imágenes: {err}");
        }
    }

    let ahora = ahora_ar_iso8601();
    if actualizar_ultimo {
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
    }

    if rotar {
        aplicar_retencion(&dir_respaldos, cfg.retencion_maxima);
    }

    let meta = fs::metadata(&ruta_final)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer metadata del respaldo: {e}")))?;
    Ok(ArchivoRespaldo {
        nombre: ruta_final
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        ruta: ruta_final.to_string_lossy().to_string(),
        tamano_bytes: meta.len(),
        creado_en: ahora,
    })
}

/// Crea un respaldo SQLite consistente en caliente en `<dir_datos>/respaldos/`.
pub fn crear_respaldo_comprimido(
    conn: &mut Connection,
    dir_datos: &Path,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    crear_respaldo_con_prefijo(conn, dir_datos, "mostrador", true, true)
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

fn aplicar_retencion(dir_respaldos: &Path, max_conservar: usize) {
    let Ok(entries) = fs::read_dir(dir_respaldos) else {
        return;
    };
    let mut archivos: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            let n = p.file_name().unwrap_or_default().to_string_lossy();
            n.starts_with("mostrador_") && (n.ends_with(".sqlite.gz") || n.ends_with(".sqlite"))
        })
        .collect();
    archivos.sort();
    while archivos.len() > max_conservar {
        if let Some(viejo) = archivos.first().cloned() {
            let stem = viejo
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .replace(".sqlite.gz", "")
                .replace(".sqlite", "");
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

fn extraer_fecha_iso_respaldo(nombre: &str, ruta: &Path) -> String {
    let sin_ext = nombre
        .strip_prefix("mostrador_")
        .or_else(|| nombre.strip_prefix("pre_restore_"))
        .unwrap_or(nombre)
        .trim_end_matches(".sqlite.gz")
        .trim_end_matches(".sqlite");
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

/// Descomprime (si corresponde) y verifica integridad de un respaldo hacia una ruta temporal.
pub fn preparar_archivo_restauracion(
    dir_datos: &Path,
    nombre_archivo: &str,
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
            let mut decoder = GzDecoder::new(entrada);
            let mut salida = File::create(&ruta_temp)
                .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear temporal: {e}")))?;
            io::copy(&mut decoder, &mut salida)
                .map_err(|e| ErrorMostrador::Io(format!("Error descomprimiendo respaldo: {e}")))?;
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
