//! Gestión segura de certificados X.509 (`.crt`/`.pem`) y claves privadas (`.key`) fuera del repo.

use std::fs;
use std::path::Path;

use crate::error::ErrorMostrador;

/// Valida que el contenido parezca un certificado X.509 en formato PEM.
pub fn validar_pem_certificado(contenido: &str) -> Result<(), ErrorMostrador> {
    if !contenido.contains("-----BEGIN CERTIFICATE-----")
        || !contenido.contains("-----END CERTIFICATE-----")
    {
        return Err(ErrorMostrador::Validacion(
            "El archivo no contiene un certificado X.509 PEM válido.".to_string(),
        ));
    }
    Ok(())
}

/// Valida que el contenido parezca una clave privada PEM (sin loggear jamás su contenido).
pub fn validar_pem_clave_privada(contenido: &str) -> Result<(), ErrorMostrador> {
    let valido = (contenido.contains("-----BEGIN PRIVATE KEY-----")
        && contenido.contains("-----END PRIVATE KEY-----"))
        || (contenido.contains("-----BEGIN RSA PRIVATE KEY-----")
            && contenido.contains("-----END RSA PRIVATE KEY-----"));
    if !valido {
        return Err(ErrorMostrador::Validacion(
            "El archivo no contiene una clave privada PEM válida.".to_string(),
        ));
    }
    Ok(())
}

/// Guarda de manera segura un certificado y/o clave privada dentro de `<data_dir>/certificados/`.
/// Rechaza cualquier `nombre_archivo` con separadores de ruta o referencias `..`.
pub fn guardar_credencial_pem(
    dir_datos: &Path,
    nombre_archivo: &str,
    contenido: &str,
    es_clave_privada: bool,
) -> Result<String, ErrorMostrador> {
    let nombre = nombre_archivo.trim();
    if nombre.is_empty()
        || nombre.contains('/')
        || nombre.contains('\\')
        || nombre.contains("..")
        || Path::new(nombre).file_name().and_then(|n| n.to_str()) != Some(nombre)
    {
        return Err(ErrorMostrador::Validacion(
            "Nombre de archivo de credencial inválido.".to_string(),
        ));
    }
    if es_clave_privada {
        validar_pem_clave_privada(contenido)?;
    } else {
        validar_pem_certificado(contenido)?;
    }
    let dir_certs = dir_datos.join("certificados");
    fs::create_dir_all(&dir_certs).map_err(|e| {
        ErrorMostrador::Io(format!("No se pudo crear carpeta de certificados: {e}"))
    })?;

    let ruta = dir_certs.join(nombre);
    fs::write(&ruta, contenido)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo guardar archivo PEM: {e}")))?;
    Ok(ruta.to_string_lossy().to_string())
}
