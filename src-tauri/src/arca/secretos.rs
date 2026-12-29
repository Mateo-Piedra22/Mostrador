//! Almacén cifrado de secretos ARCA y Mercado Pago (DPAPI `CurrentUser` en Windows, cero texto plano en SQLite).
//!
//! Claves soportadas: `arca_privada.key`, `arca_ta_token`, `arca_ta_sign`, `mp_access_token`.
//! En Windows utiliza `System.Security.Cryptography.ProtectedData` (`DataProtectionScope::CurrentUser`)
//! mediante PowerShell oculto (`CREATE_NO_WINDOW`) y variables de entorno, sin `unsafe` ni interpolación.

use std::fs;
use std::path::{Path, PathBuf};

use crate::error::ErrorMostrador;

const SECRETOS_DIR: &str = "secretos";

/// Valida que la clave lógica del secreto sea alfanumérica segura (evita *path traversal*).
fn sanitizar_clave_secreto(clave: &str) -> Result<String, ErrorMostrador> {
    let limpio = clave.trim();
    if limpio.is_empty()
        || limpio.len() > 64
        || !limpio
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
        || limpio.contains("..")
    {
        return Err(ErrorMostrador::Validacion(
            "Identificador de secreto inválido.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

fn ruta_secreto(dir_datos: &Path, clave: &str) -> Result<PathBuf, ErrorMostrador> {
    let seguro = sanitizar_clave_secreto(clave)?;
    Ok(dir_datos.join(SECRETOS_DIR).join(format!("{seguro}.dpapi")))
}

#[cfg(all(target_os = "windows", not(test)))]
fn dpapi_transformar(datos: &[u8], proteger: bool) -> Result<Vec<u8>, ErrorMostrador> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    use std::io::{Read, Write};
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    use std::time::{Duration, Instant};
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const TIMEOUT_DPAPI: Duration = Duration::from_secs(10);
    const MAX_SALIDA_DPAPI_BYTES: u64 = 1024 * 1024;

    let entrada_b64 = B64.encode(datos);
    // BED-009: transmitir payload por stdin (no por variable de entorno ni args CLI) y aplicar timeout.
    let script = if proteger {
        r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$enc = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($enc))
"#
    } else {
        r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$enc = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$raw = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($raw))
"#
    };

    let mut child = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo invocar DPAPI de Windows: {e}")))?;

    // Drenar stdout y stderr (y escribir stdin) en hilos concurrentes antes de esperar al proceso
    // para evitar deadlock del buffer de pipe de 4 KiB en Windows.
    let hilo_stdout = child.stdout.take().map(|stdout| {
        std::thread::spawn(move || -> Result<Vec<u8>, std::io::Error> {
            let mut out = Vec::new();
            stdout
                .take(MAX_SALIDA_DPAPI_BYTES.saturating_add(1))
                .read_to_end(&mut out)?;
            Ok(out)
        })
    });
    let hilo_stderr = child.stderr.take().map(|stderr| {
        std::thread::spawn(move || -> Result<Vec<u8>, std::io::Error> {
            let mut err_buf = Vec::new();
            stderr.take(64 * 1024).read_to_end(&mut err_buf)?;
            Ok(err_buf)
        })
    });
    let hilo_stdin = child.stdin.take().map(|mut stdin| {
        let bytes = entrada_b64.into_bytes();
        std::thread::spawn(move || -> Result<(), std::io::Error> {
            stdin.write_all(&bytes)?;
            stdin.flush()?;
            drop(stdin);
            Ok(())
        })
    });

    let inicio = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if inicio.elapsed() >= TIMEOUT_DPAPI {
                    if let Err(err) = child.kill() {
                        eprintln!("No se pudo terminar proceso DPAPI tras timeout: {err}");
                    }
                    if let Err(err) = child.wait() {
                        eprintln!("Error esperando cierre DPAPI: {err}");
                    }
                    if let Some(h) = hilo_stdin {
                        if h.join().is_err() {
                            eprintln!("Hilo stdin DPAPI finalizó con error tras timeout.");
                        }
                    }
                    if let Some(h) = hilo_stdout {
                        if h.join().is_err() {
                            eprintln!("Hilo stdout DPAPI finalizó con error tras timeout.");
                        }
                    }
                    if let Some(h) = hilo_stderr {
                        if h.join().is_err() {
                            eprintln!("Hilo stderr DPAPI finalizó con error tras timeout.");
                        }
                    }
                    return Err(ErrorMostrador::Io(
                        "La operación DPAPI de Windows superó el tiempo máximo (10 s).".to_string(),
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                return Err(ErrorMostrador::Io(format!(
                    "Error esperando respuesta de DPAPI: {e}"
                )));
            }
        }
    };

    let stdin_res = hilo_stdin
        .map(|h| {
            h.join()
                .map_err(|_| ErrorMostrador::Io("Fallo hilo de escritura stdin DPAPI.".to_string()))
                .and_then(|r| {
                    r.map_err(|e| {
                        ErrorMostrador::Io(format!("No se pudo enviar datos a DPAPI: {e}"))
                    })
                })
        })
        .transpose();
    let out_raw = hilo_stdout
        .map(|h| {
            h.join()
                .map_err(|_| ErrorMostrador::Io("Fallo hilo de lectura stdout DPAPI.".to_string()))
                .and_then(|r| {
                    r.map_err(|e| ErrorMostrador::Io(format!("Error leyendo salida DPAPI: {e}")))
                })
        })
        .transpose()?
        .unwrap_or_default();
    if let Some(h) = hilo_stderr {
        if h.join().is_err() {
            eprintln!("Hilo de lectura stderr DPAPI finalizó con error.");
        }
    }

    if !status.success() {
        return Err(ErrorMostrador::Io(
            "Error al cifrar o descifrar credenciales protegidas con DPAPI.".to_string(),
        ));
    }
    stdin_res?;
    if u64::try_from(out_raw.len()).unwrap_or(u64::MAX) > MAX_SALIDA_DPAPI_BYTES {
        return Err(ErrorMostrador::Io(
            "La salida DPAPI excedió el tamaño máximo permitido.".to_string(),
        ));
    }
    let out_b64 = String::from_utf8_lossy(&out_raw).trim().to_string();
    B64.decode(out_b64)
        .map_err(|_| ErrorMostrador::Io("Respuesta DPAPI inválida.".to_string()))
}

#[cfg(test)]
fn dpapi_transformar(datos: &[u8], proteger: bool) -> Result<Vec<u8>, ErrorMostrador> {
    // Exclusivo de pruebas unitarias: jamás se compila en binarios de producción (BED-008).
    const MARCA: &[u8] = b"MST_LOCAL_V1:";
    if proteger {
        let mut out = Vec::with_capacity(MARCA.len() + datos.len());
        out.extend_from_slice(MARCA);
        out.extend_from_slice(datos);
        Ok(out)
    } else if let Some(rest) = datos.strip_prefix(MARCA) {
        Ok(rest.to_vec())
    } else {
        Err(ErrorMostrador::Io(
            "Formato de secreto local no reconocido.".to_string(),
        ))
    }
}

#[cfg(all(not(target_os = "windows"), not(test)))]
fn dpapi_transformar(_datos: &[u8], _proteger: bool) -> Result<Vec<u8>, ErrorMostrador> {
    // BED-008: prohibir almacenamiento de secretos en texto plano fuera de Windows.
    Err(ErrorMostrador::Validacion(
        "El resguardo cifrado de credenciales requiere Windows DPAPI (no se guardan secretos en texto plano en este sistema operativo)."
            .to_string(),
    ))
}

/// Cifra bytes arbitrarios con DPAPI `CurrentUser` (usado para envolver claves de respaldo).
pub(crate) fn proteger_bytes_dpapi(datos: &[u8]) -> Result<Vec<u8>, ErrorMostrador> {
    dpapi_transformar(datos, true)
}

/// Descifra bytes protegidos previamente con [`proteger_bytes_dpapi`].
pub(crate) fn desproteger_bytes_dpapi(datos: &[u8]) -> Result<Vec<u8>, ErrorMostrador> {
    dpapi_transformar(datos, false)
}

/// Guarda un secreto UTF-8 cifrado en `<dir_datos>/secretos/<clave>.dpapi` (permisos `0600` en Unix).
pub fn guardar_secreto(dir_datos: &Path, clave: &str, valor: &str) -> Result<(), ErrorMostrador> {
    let dir = dir_datos.join(SECRETOS_DIR);
    fs::create_dir_all(&dir)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de secretos: {e}")))?;
    let ruta = ruta_secreto(dir_datos, clave)?;
    let cifrado = dpapi_transformar(valor.as_bytes(), true)?;
    fs::write(&ruta, cifrado)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo persistir secreto cifrado: {e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(&ruta, perms).map_err(|e| {
            ErrorMostrador::Io(format!(
                "No se pudieron restringir permisos de secreto: {e}"
            ))
        })?;
    }
    Ok(())
}

/// Lee y descifra un secreto previamente guardado. Devuelve `Ok(None)` si no existe.
pub fn leer_secreto(dir_datos: &Path, clave: &str) -> Result<Option<String>, ErrorMostrador> {
    let ruta = ruta_secreto(dir_datos, clave)?;
    if !ruta.exists() {
        return Ok(None);
    }
    let cifrado = fs::read(&ruta)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer secreto cifrado: {e}")))?;
    let claro = dpapi_transformar(&cifrado, false)?;
    let texto = String::from_utf8(claro)
        .map_err(|_| ErrorMostrador::Io("Secreto descifrado no es UTF-8 válido.".to_string()))?;
    Ok(Some(texto))
}

/// Indica si existe un secreto guardado sin leer ni exponer su contenido.
pub fn existe_secreto(dir_datos: &Path, clave: &str) -> bool {
    ruta_secreto(dir_datos, clave).is_ok_and(|p| p.exists())
}

/// Elimina de disco un secreto cifrado si existe.
pub fn eliminar_secreto(dir_datos: &Path, clave: &str) -> Result<(), ErrorMostrador> {
    let ruta = ruta_secreto(dir_datos, clave)?;
    if ruta.exists() {
        fs::remove_file(&ruta)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo eliminar secreto: {e}")))?;
    }
    Ok(())
}
