//! Respaldos SQLite en caliente comprimidos con gzip y política de retención automática.

use std::fs::{self, File};
use std::io::{self};
use std::path::Path;
use std::time::Duration;

use chrono::Local;
use flate2::write::GzEncoder;
use flate2::Compression;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Configuración de respaldos automáticos y retención.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigRespaldo {
    /// Habilita respaldos automáticos periódicos.
    pub automatico_habilitado: bool,
    /// Frecuencia en horas (`1..=720`).
    pub frecuencia_horas: i64,
    /// Cantidad máxima de archivos `.sqlite.gz` a conservar.
    pub retencion_maxima: usize,
    /// Comprime el respaldo con gzip.
    pub comprimir_gzip: bool,
    /// Timestamp del último respaldo exitoso.
    pub ultimo_respaldo_en: String,
}

impl Default for ConfigRespaldo {
    fn default() -> Self {
        Self {
            automatico_habilitado: true,
            frecuencia_horas: 24,
            retencion_maxima: 15,
            comprimir_gzip: true,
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
    /// Fecha de modificación aproximada (RFC/epoch legible).
    pub creado_en: String,
}

/// Obtiene la configuración de respaldos desde SQLite.
pub fn obtener_config_respaldo(conn: &Connection) -> Result<ConfigRespaldo, ErrorMostrador> {
    let row: Option<(i64, i64, i64, i64, String)> = conn
        .query_row(
            "SELECT automatico_habilitado, frecuencia_horas, retencion_maxima, comprimir_gzip, ultimo_respaldo_en
             FROM respaldo_config WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    Ok(match row {
        Some((auto, freq, ret, gz, ult)) => ConfigRespaldo {
            automatico_habilitado: auto != 0,
            frecuencia_horas: freq,
            retencion_maxima: usize::try_from(ret).unwrap_or(15).max(1),
            comprimir_gzip: gz != 0,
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
             ultimo_respaldo_en, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
            automatico_habilitado = excluded.automatico_habilitado,
            frecuencia_horas = excluded.frecuencia_horas,
            retencion_maxima = excluded.retencion_maxima,
            comprimir_gzip = excluded.comprimir_gzip,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.automatico_habilitado),
            freq,
            ret,
            i64::from(cfg.comprimir_gzip),
            cfg.ultimo_respaldo_en,
            ahora_local_iso(),
        ],
    )?;
    obtener_config_respaldo(conn)
}

/// Crea un respaldo SQLite consistente en caliente y opcionalmente lo comprime a `.sqlite.gz`.
pub fn crear_respaldo_comprimido(
    conn: &mut Connection,
    dir_datos: &Path,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    let cfg = obtener_config_respaldo(conn)?;
    let dir_respaldos = dir_datos.join("respaldos");
    fs::create_dir_all(&dir_respaldos)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de respaldos: {e}")))?;

    let sello = Local::now().format("%Y%m%d_%H%M%S");
    let ruta_raw = dir_respaldos.join(format!("mostrador_{sello}.sqlite"));
    {
        let mut dst = Connection::open(&ruta_raw)?;
        let backup = rusqlite::backup::Backup::new(conn, &mut dst)?;
        backup.run_to_completion(50, Duration::from_millis(5), None)?;
    }

    let ruta_final = if cfg.comprimir_gzip {
        let ruta_gz = dir_respaldos.join(format!("mostrador_{sello}.sqlite.gz"));
        let mut entrada = File::open(&ruta_raw)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo abrir respaldo temporal: {e}")))?;
        let salida = File::create(&ruta_gz)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear archivo gzip: {e}")))?;
        let mut encoder = GzEncoder::new(salida, Compression::default());
        io::copy(&mut entrada, &mut encoder)
            .map_err(|e| ErrorMostrador::Io(format!("Error comprimiendo respaldo: {e}")))?;
        encoder
            .finish()
            .map_err(|e| ErrorMostrador::Io(format!("Error finalizando gzip: {e}")))?;
        if let Err(err) = fs::remove_file(&ruta_raw) {
            eprintln!("No se pudo borrar respaldo crudo temporal: {err}");
        }
        ruta_gz
    } else {
        ruta_raw
    };

    let ahora = ahora_local_iso();
    conn.execute(
        "INSERT INTO respaldo_config
            (id, automatico_habilitado, frecuencia_horas, retencion_maxima, comprimir_gzip,
             ultimo_respaldo_en, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET
            ultimo_respaldo_en = excluded.ultimo_respaldo_en,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.automatico_habilitado),
            cfg.frecuencia_horas,
            i64::try_from(cfg.retencion_maxima).unwrap_or(15),
            i64::from(cfg.comprimir_gzip),
            ahora,
        ],
    )?;

    aplicar_retencion(&dir_respaldos, cfg.retencion_maxima);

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

fn aplicar_retencion(dir_respaldos: &Path, max_conservar: usize) {
    let Ok(entries) = fs::read_dir(dir_respaldos) else {
        return;
    };
    let mut archivos: Vec<std::path::PathBuf> = entries
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            let n = p.file_name().unwrap_or_default().to_string_lossy();
            n.starts_with("mostrador_") && (n.ends_with(".sqlite.gz") || n.ends_with(".sqlite"))
        })
        .collect();
    archivos.sort();
    while archivos.len() > max_conservar {
        if let Some(viejo) = archivos.first().cloned() {
            if let Err(err) = fs::remove_file(&viejo) {
                eprintln!(
                    "No se pudo rotar respaldo antiguo {}: {err}",
                    viejo.display()
                );
            }
            archivos.remove(0);
        }
    }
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
        out.push(ArchivoRespaldo {
            creado_en: nombre.clone(),
            nombre,
            ruta: ruta.to_string_lossy().to_string(),
            tamano_bytes,
        });
    }
    out.sort_by(|a, b| b.nombre.cmp(&a.nombre));
    Ok(out)
}
