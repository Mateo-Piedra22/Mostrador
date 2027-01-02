//! Gestión segura de certificados X.509 (`.crt`/`.pem`) y claves privadas (`.key` cifradas con DPAPI).

use std::fs;
use std::path::Path;

use chrono::{DateTime, Utc};
use der::{DecodePem, Encode};
use pkcs8::DecodePrivateKey;
use rsa::pkcs1::DecodeRsaPrivateKey;
use x509_cert::spki::SubjectPublicKeyInfoOwned;
use x509_cert::Certificate;

use crate::arca::secretos;
use crate::core::fecha::offset_argentina;
use crate::error::ErrorMostrador;

/// Metadatos públicos extraídos de un certificado X.509 válido.
#[derive(Debug, Clone)]
pub struct InfoCertificadoX509 {
    /// Subject DN formateado (ej. `CN=Mi Comercio,SERIALNUMBER=CUIT 20111111112`).
    pub subject: String,
    /// Fecha de vencimiento en formato `YYYY-MM-DD` (ART).
    pub vence_el: String,
}

/// Valida e inspecciona un certificado X.509 en formato PEM extrayendo `subject` y vencimiento real.
pub fn parsear_certificado_pem(contenido: &str) -> Result<InfoCertificadoX509, ErrorMostrador> {
    if !contenido.contains("-----BEGIN CERTIFICATE-----")
        || !contenido.contains("-----END CERTIFICATE-----")
    {
        return Err(ErrorMostrador::Validacion(
            "El archivo no contiene un certificado X.509 PEM válido.".to_string(),
        ));
    }
    let cert = Certificate::from_pem(contenido.as_bytes()).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo decodificar el certificado X.509: {e}"))
    })?;
    let subject = cert.tbs_certificate().subject().to_string();
    let not_after = cert
        .tbs_certificate()
        .validity()
        .not_after
        .to_unix_duration();
    let secs = i64::try_from(not_after.as_secs()).unwrap_or(0);
    let vence_el = DateTime::<Utc>::from_timestamp(secs, 0)
        .map(|dt| {
            dt.with_timezone(&offset_argentina())
                .format("%Y-%m-%d")
                .to_string()
        })
        .unwrap_or_default();

    Ok(InfoCertificadoX509 { subject, vence_el })
}

/// Decodifica una clave privada RSA PEM (PKCS#8 o PKCS#1).
fn parsear_clave_privada_rsa(contenido: &str) -> Result<rsa::PrivateKey, ErrorMostrador> {
    if contenido.contains("-----BEGIN PRIVATE KEY-----") {
        return rsa::PrivateKey::from_pkcs8_pem(contenido).map_err(|e| {
            ErrorMostrador::Validacion(format!("Clave privada PKCS#8 inválida: {e}"))
        });
    }
    if contenido.contains("-----BEGIN RSA PRIVATE KEY-----") {
        return rsa::PrivateKey::from_pkcs1_pem(contenido).map_err(|e| {
            ErrorMostrador::Validacion(format!("Clave privada RSA PKCS#1 inválida: {e}"))
        });
    }
    Err(ErrorMostrador::Validacion(
        "El archivo no contiene una clave privada PEM válida (se admite PKCS#8 o PKCS#1)."
            .to_string(),
    ))
}

/// Valida que el contenido sea una clave privada PEM (PKCS#8 o PKCS#1) decodificable por `rsa`.
pub fn validar_pem_clave_privada(contenido: &str) -> Result<(), ErrorMostrador> {
    parsear_clave_privada_rsa(contenido)?;
    Ok(())
}

/// Verifica criptográficamente que la clave pública del certificado X.509 coincida con la
/// derivada de la clave privada RSA (comparando SPKI DER exacto).
pub fn verificar_par_certificado_clave(
    cert_pem: &str,
    key_pem: &str,
) -> Result<(), ErrorMostrador> {
    let cert = Certificate::from_pem(cert_pem.as_bytes()).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo decodificar el certificado X.509: {e}"))
    })?;
    let priv_key = parsear_clave_privada_rsa(key_pem)?;
    let pub_key = priv_key.to_public_key();
    let spki_clave = SubjectPublicKeyInfoOwned::from_key(&pub_key).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo derivar clave pública de la .key: {e}"))
    })?;
    let der_cert = cert
        .tbs_certificate()
        .subject_public_key_info()
        .to_der()
        .map_err(|e| {
            ErrorMostrador::Validacion(format!("No se pudo codificar SPKI del certificado: {e}"))
        })?;
    let der_clave = spki_clave.to_der().map_err(|e| {
        ErrorMostrador::Validacion(format!(
            "No se pudo codificar SPKI de la clave privada: {e}"
        ))
    })?;
    if !crate::seguridad::crypto::igualdad_tiempo_constante(&der_cert, &der_clave) {
        return Err(ErrorMostrador::Validacion(
            "El certificado X.509 (.crt/.pem) y la clave privada (.key) no corresponden al mismo par criptográfico."
                .to_string(),
        ));
    }
    Ok(())
}

/// Guarda simultáneamente certificado y clave privada verificando primero que formen un par válido.
pub fn guardar_par_credenciales_pem(
    dir_datos: &Path,
    cert_pem: &str,
    key_pem: &str,
) -> Result<(String, String, InfoCertificadoX509), ErrorMostrador> {
    let info = parsear_certificado_pem(cert_pem)?;
    validar_pem_clave_privada(key_pem)?;
    verificar_par_certificado_clave(cert_pem, key_pem)?;
    // Persistir primero la clave privada (DPAPI) para no sobrescribir el certificado público
    // en disco si falla el resguardo de la clave y evitar desincronización del par ARCA.
    let (ruta_key, _) = guardar_credencial_pem(dir_datos, "arca_privada.key", key_pem, true)?;
    let (ruta_cert, _) = guardar_credencial_pem(dir_datos, "arca_cert.pem", cert_pem, false)?;
    Ok((ruta_cert, ruta_key, info))
}

/// Guarda de manera segura un certificado PEM público en `<data_dir>/certificados/`
/// o una clave privada cifrada en `<data_dir>/secretos/arca_privada.key.dpapi`.
/// Rechaza cualquier `nombre_archivo` con separadores de ruta o referencias `..`.
pub fn guardar_credencial_pem(
    dir_datos: &Path,
    nombre_archivo: &str,
    contenido: &str,
    es_clave_privada: bool,
) -> Result<(String, Option<InfoCertificadoX509>), ErrorMostrador> {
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
        secretos::guardar_secreto(dir_datos, "arca_privada.key", contenido)?;
        return Ok(("dpapi:arca_privada.key".to_string(), None));
    }

    let info = parsear_certificado_pem(contenido)?;
    let dir_certs = dir_datos.join("certificados");
    fs::create_dir_all(&dir_certs).map_err(|e| {
        ErrorMostrador::Io(format!("No se pudo crear carpeta de certificados: {e}"))
    })?;
    let ruta = dir_certs.join(nombre);
    fs::write(&ruta, contenido)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo guardar certificado PEM: {e}")))?;
    Ok((ruta.to_string_lossy().to_string(), Some(info)))
}

/// Lee el certificado público PEM y la clave privada descifrada desde el almacén seguro,
/// verificando criptográficamente que el par coincida antes de usarlo.
pub fn cargar_credenciales_arca(dir_datos: &Path) -> Result<(String, String), ErrorMostrador> {
    let ruta_cert = dir_datos.join("certificados").join("arca_cert.pem");
    if !ruta_cert.exists() {
        return Err(ErrorMostrador::Validacion(
            "Falta cargar el certificado X.509 (.crt/.pem) de ARCA en Facturación.".to_string(),
        ));
    }
    let cert_pem = fs::read_to_string(&ruta_cert)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer certificado ARCA: {e}")))?;
    let key_pem = secretos::leer_secreto(dir_datos, "arca_privada.key")?.ok_or_else(|| {
        ErrorMostrador::Validacion(
            "Falta cargar la clave privada (.key) de ARCA en Facturación.".to_string(),
        )
    })?;
    verificar_par_certificado_clave(&cert_pem, &key_pem)?;
    Ok((cert_pem, key_pem))
}
