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

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(entrada_b64.as_bytes())
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo enviar datos a DPAPI: {e}")))?;
    }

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

    if !status.success() {
        return Err(ErrorMostrador::Io(
            "Error al cifrar o descifrar credenciales protegidas con DPAPI.".to_string(),
        ));
    }
    let mut out_raw = Vec::new();
    if let Some(mut stdout) = child.stdout.take() {
        stdout
            .read_to_end(&mut out_raw)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo salida DPAPI: {e}")))?;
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
