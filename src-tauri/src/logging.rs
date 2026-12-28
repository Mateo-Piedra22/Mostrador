//! Registro rotativo local en archivo, sanitización de secretos y escritura acotada en `registro_errores`.

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use chrono::{Duration as ChronoDuration, Utc};
use rusqlite::{params, Connection};

use crate::core::fecha::{ahora_local_iso, offset_argentina};
use crate::error::ErrorMostrador;

/// Tamaño máximo del archivo `<dir_datos>/logs/mostrador.log` antes de rotar a `.old` (2 MiB).
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
/// Ventana mínima de deduplicación de errores idénticos del frontend (segundos).
const DEDUP_FRONT_SEG: u64 = 30;
/// Tope de inserciones de errores del frontend por minuto.
const MAX_FRONT_POR_MIN: u32 = 20;
/// Retención de filas en `registro_errores` (días).
pub const RETENCION_REGISTRO_ERRORES_DIAS: i64 = 30;

/// Estado interno de rate-limit y deduplicación para `registrar_error_front`.
struct EstadoLimiteFront {
    ventana_inicio: Instant,
    cantidad_en_ventana: u32,
    recientes: HashMap<(String, String), Instant>,
}

impl EstadoLimiteFront {
    fn nuevo() -> Self {
        Self {
            ventana_inicio: Instant::now(),
            cantidad_en_ventana: 0,
            recientes: HashMap::new(),
        }
    }

    fn permitir(&mut self, codigo: &str, mensaje_norm: &str, ahora: Instant) -> bool {
        if ahora.duration_since(self.ventana_inicio) >= Duration::from_secs(60) {
            self.ventana_inicio = ahora;
            self.cantidad_en_ventana = 0;
        }
        let cutoff = Duration::from_secs(DEDUP_FRONT_SEG);
        self.recientes
            .retain(|_, ts| ahora.duration_since(*ts) < cutoff);

        let clave = (codigo.to_string(), mensaje_norm.to_string());
        if self.recientes.contains_key(&clave) {
            return false;
        }
        if self.cantidad_en_ventana >= MAX_FRONT_POR_MIN {
            return false;
        }
        self.cantidad_en_ventana = self.cantidad_en_ventana.saturating_add(1);
        self.recientes.insert(clave, ahora);
        true
    }
}

static LIMITADOR_FRONT: OnceLock<Mutex<EstadoLimiteFront>> = OnceLock::new();
static LOG_FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

/// Sanitiza secretos comunes (tokens Bearer, claves privadas PEM, PINs, passwords y API keys).
#[must_use]
pub fn sanitizar_texto(entrada: &str) -> String {
    let mut texto = entrada.to_string();
    // Redactar bloques PEM completos si aparecieran accidentalmente.
    while let Some(inicio) = texto.find("-----BEGIN ") {
        let fin_opt = texto[inicio..]
            .find("-----END ")
            .and_then(|rel| {
                let pos_end = inicio + rel;
                texto[pos_end..].find("-----").map(|r2| pos_end + r2 + 5)
            })
            .and_then(|after_end| {
                // Avanzar hasta el final del marcador `-----END ...-----`.
                texto[after_end..]
                    .find("-----")
                    .map(|r3| after_end + r3 + 5)
            });
        if let Some(fin) = fin_opt {
            texto.replace_range(inicio..fin, "[PEM_REDACTADO]");
        } else {
            texto.replace_range(inicio.., "[PEM_REDACTADO]");
            break;
        }
    }

    let mut tokens_out: Vec<String> = Vec::new();
    let mut redactar_siguiente_bearer = false;
    for parte in texto.split_whitespace() {
        let low = parte.to_ascii_lowercase();
        if redactar_siguiente_bearer {
            tokens_out.push("[REDACTADO]".to_string());
            redactar_siguiente_bearer = false;
            continue;
        }
        if low == "bearer" {
            tokens_out.push(parte.to_string());
            redactar_siguiente_bearer = true;
            continue;
        }
        if let Some(sanitizada) = redactar_par_sensible(parte) {
            tokens_out.push(sanitizada);
        } else {
            tokens_out.push(parte.to_string());
        }
    }
    tokens_out.join(" ")
}

/// Si un fragmento contiene `clave=valor` o `clave:valor` sensible, oculta el valor.
fn redactar_par_sensible(parte: &str) -> Option<String> {
    const CLAVES_SENSIBLES: &[&str] = &[
        "token",
        "access_token",
        "refresh_token",
        "bearer",
        "authorization",
        "pin",
        "pin_hash",
        "password",
        "passwd",
        "secret",
        "api_key",
        "apikey",
        "clave_privada",
        "private_key",
        "sign",
    ];
    for sep in ['=', ':'] {
        if let Some(idx) = parte.find(sep) {
            let clave_raw = &parte[..idx];
            let clave_limpia: String = clave_raw
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect::<String>()
                .to_ascii_lowercase();
            if CLAVES_SENSIBLES.contains(&clave_limpia.as_str()) {
                let sufijo = if parte.ends_with(',') {
                    ","
                } else if parte.ends_with(';') {
                    ";"
                } else {
                    ""
                };
                return Some(format!("{clave_raw}{sep}[REDACTADO]{sufijo}"));
            }
        }
    }
    None
}

/// Normaliza un mensaje para deduplicación (recorta espacios, minúsculas y hasta 200 caracteres).
fn normalizar_para_dedup(mensaje: &str) -> String {
    mensaje
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
        .chars()
        .take(200)
        .collect()
}

/// Verifica rate-limit y deduplicación para errores entrantes del frontend.
pub fn permitir_registro_front(codigo: &str, mensaje: &str) -> bool {
    let lock = LIMITADOR_FRONT.get_or_init(|| Mutex::new(EstadoLimiteFront::nuevo()));
    let Ok(mut guard) = lock.lock() else {
        return false;
    };
    guard.permitir(
        codigo.trim(),
        &normalizar_para_dedup(mensaje),
        Instant::now(),
    )
}

/// Escribe una línea sanitizada en `<dir_datos>/logs/mostrador.log` con rotación simple a `.old`.
pub fn escribir_log_archivo(dir_datos: &Path, nivel: &str, origen: &str, mensaje: &str) {
    let lock = LOG_FILE_LOCK.get_or_init(|| Mutex::new(()));
    let Ok(_guard) = lock.lock() else {
        return;
    };
    let dir_logs = dir_datos.join("logs");
    if let Err(err) = fs::create_dir_all(&dir_logs) {
        eprintln!(
            "No se pudo crear carpeta de logs {}: {err}",
            dir_logs.display()
        );
        return;
    }
    let ruta = dir_logs.join("mostrador.log");
    let ruta_old = dir_logs.join("mostrador.log.old");
    if let Ok(meta) = fs::metadata(&ruta) {
        if meta.len() >= MAX_LOG_BYTES {
            let _rot = fs::remove_file(&ruta_old);
            if let Err(err) = fs::rename(&ruta, &ruta_old) {
                eprintln!("No se pudo rotar log local: {err}");
            }
        }
    }
    let linea = format!(
        "[{}] [{}] [{}] {}\n",
        ahora_local_iso(),
        nivel.trim().to_ascii_uppercase(),
        origen.trim(),
        sanitizar_texto(mensaje)
    );
    match OpenOptions::new().create(true).append(true).open(&ruta) {
        Ok(mut f) => {
            if let Err(err) = f.write_all(linea.as_bytes()) {
                eprintln!("No se pudo escribir en {}: {err}", ruta.display());
            }
        }
        Err(err) => {
            eprintln!("No se pudo abrir log {}: {err}", ruta.display());
        }
    }
}

/// Registra un error sanitizado en la tabla `registro_errores` con acotado Unicode.
pub fn registrar_error_db(
    conn: &Connection,
    origen: &str,
    codigo: &str,
    mensaje: &str,
    contexto: &str,
) -> Result<(), ErrorMostrador> {
    let origen_limpio: String = origen.trim().chars().take(40).collect();
    let codigo_limpio: String = codigo.trim().chars().take(80).collect();
    let msg_san = sanitizar_texto(mensaje);
    let msg_corto: String = msg_san.trim().chars().take(1000).collect();
    let msg_final = if msg_corto.is_empty() {
        "(sin mensaje)".to_string()
    } else {
        msg_corto
    };
    let ctx_san = sanitizar_texto(contexto);
    let ctx_corto: String = ctx_san.chars().take(4000).collect();
    conn.execute(
        "INSERT INTO registro_errores (origen, codigo, mensaje, contexto, creado_en)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            origen_limpio,
            codigo_limpio,
            msg_final,
            ctx_corto,
            ahora_local_iso()
        ],
    )?;
    Ok(())
}

/// Purga entradas de `registro_errores` anteriores a 30 días.
pub fn purgar_registro_errores(conn: &Connection) -> Result<usize, ErrorMostrador> {
    let corte = (Utc::now().with_timezone(&offset_argentina()).naive_local()
        - ChronoDuration::days(RETENCION_REGISTRO_ERRORES_DIAS))
    .format("%Y-%m-%d %H:%M:%S")
    .to_string();
    let borradas = conn.execute(
        "DELETE FROM registro_errores WHERE creado_en < ?1",
        [&corte],
    )?;
    Ok(borradas)
}

/// Detecta si una ruta de datos reside dentro de una carpeta sincronizada por OneDrive (N-P3-14).
#[must_use]
pub fn ruta_en_onedrive(ruta: &Path) -> bool {
    let tiene_componente = ruta.components().any(|comp| {
        let texto = comp.as_os_str().to_string_lossy().to_ascii_lowercase();
        texto == "onedrive" || texto.starts_with("onedrive -")
    });
    if tiene_componente {
        return true;
    }
    let ruta_norm = ruta
        .to_string_lossy()
        .replace('/', "\\")
        .to_ascii_lowercase();
    for var in ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"] {
        if let Ok(base) = std::env::var(var) {
            let base_norm = base
                .trim_end_matches(['\\', '/'])
                .replace('/', "\\")
                .to_ascii_lowercase();
            if !base_norm.is_empty()
                && (ruta_norm == base_norm || ruta_norm.starts_with(&format!("{base_norm}\\")))
            {
                return true;
            }
        }
    }
    false
}

/// Muestra un aviso visible ante un fallo fatal de arranque sin usar `unsafe`.
pub fn mostrar_error_fatal(dir_datos: &Path, titulo: &str, mensaje: &str) {
    let msg_san = sanitizar_texto(mensaje);
    escribir_log_archivo(dir_datos, "FATAL", "arranque", &msg_san);
    eprintln!("{titulo}: {msg_san}");

    #[cfg(windows)]
    {
        let script = "Add-Type -AssemblyName System.Windows.Forms; \
                      [void][System.Windows.Forms.MessageBox]::Show($env:MOSTRADOR_FATAL_MSG, $env:MOSTRADOR_FATAL_TITLE, 'OK', 'Error')";
        if let Err(err) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                script,
            ])
            .env("MOSTRADOR_FATAL_TITLE", titulo)
            .env("MOSTRADOR_FATAL_MSG", &msg_san)
            .status()
        {
            eprintln!("No se pudo mostrar diálogo fatal nativo: {err}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitiza_secretos_y_limita_front() {
        let entrada = "Fallo auth Bearer abc.def.ghi token=secreto123 pin=4321 password:mi_clave -----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----";
        let limpia = sanitizar_texto(entrada);
        assert!(!limpia.contains("abc.def.ghi"));
        assert!(!limpia.contains("secreto123"));
        assert!(!limpia.contains("4321"));
        assert!(!limpia.contains("mi_clave"));
        assert!(!limpia.contains("MIIE"));
        assert!(limpia.contains("[REDACTADO]"));
        assert!(limpia.contains("[PEM_REDACTADO]"));

        let t0 = Instant::now();
        let mut lim = EstadoLimiteFront::nuevo();
        assert!(lim.permitir("E1", "fallo uno", t0));
        // Deduplicación dentro de 30s.
        assert!(!lim.permitir("E1", "fallo uno", t0 + Duration::from_secs(5)));
        // Tras 30s permite nuevamente.
        assert!(lim.permitir("E1", "fallo uno", t0 + Duration::from_secs(31)));
    }

    #[test]
    fn detecta_rutas_en_onedrive() {
        assert!(ruta_en_onedrive(Path::new(
            r"C:\Users\demo\OneDrive\Escritorio\Mostrador"
        )));
        assert!(ruta_en_onedrive(Path::new(
            r"C:\Users\demo\OneDrive - Mi Empresa\Mostrador"
        )));
        assert!(!ruta_en_onedrive(Path::new(
            r"C:\Users\demo\AppData\Local\Mostrador\data"
        )));
    }

    #[test]
    fn purga_registro_errores_mayor_a_30_dias() -> Result<(), ErrorMostrador> {
        let bd = crate::db::BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let viejo = (Utc::now().with_timezone(&offset_argentina()).naive_local()
                - ChronoDuration::days(40))
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
            conn.execute(
                "INSERT INTO registro_errores (origen, codigo, mensaje, contexto, creado_en)
                 VALUES ('test', 'VIEJO', 'antiguo', '{}', ?1)",
                [&viejo],
            )?;
            registrar_error_db(conn, "backend", "NUEVO", "token=abc123", "{}")?;
            let borradas = purgar_registro_errores(conn)?;
            assert_eq!(borradas, 1);
            let restante: String =
                conn.query_row("SELECT mensaje FROM registro_errores LIMIT 1", [], |r| {
                    r.get(0)
                })?;
            assert!(!restante.contains("abc123"));
            assert!(restante.contains("[REDACTADO]"));
            Ok(())
        })
    }
}
