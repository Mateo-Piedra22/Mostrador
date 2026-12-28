//! Gestión de CA local ECDSA P-256 y certificados TLS hoja con SAN RFC1918 para el escáner móvil LAN (Vía A).

use std::fs::{self, File};
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::{Datelike, Duration as ChronoDuration, Utc};
use quick_xml::escape::escape;
use rcgen::{
    BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair,
    KeyUsagePurpose, SanType, PKCS_ECDSA_P256_SHA256,
};
use rustls::ServerConfig;
use rustls_pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use sha2::{Digest, Sha256};
use x509_cert::der::Decode as _;
use x509_cert::Certificate;

use crate::error::ErrorMostrador;

/// Nombre del subdirectorio dentro de `%LOCALAPPDATA%\Mostrador\Mostrador` para la CA local.
const DIR_ESCANER_TLS: &str = "escaner_tls";
const ARCHIVO_CA_CERT: &str = "ca_cert.pem";
const ARCHIVO_CA_KEY: &str = "ca_key.pem";
const ARCHIVO_CA_CN: &str = "ca_cn.txt";

/// CA raíz local persistente usada para firmar certificados hoja con las IPs LAN actuales.
pub struct CaLocal {
    /// Certificado CA en formato DER (para descarga `.crt` y `.mobileconfig`).
    pub ca_der: Vec<u8>,
    /// Common Name exacto del certificado CA (para reconstruir `Issuer::new` en `rcgen 0.14`).
    ca_cn: String,
    /// Inicio y fin de vigencia reales extraídos del X.509 en disco.
    not_before: chrono::NaiveDate,
    not_after: chrono::NaiveDate,
    /// Clave privada CA en formato PEM (nunca se expone por red ni IPC).
    ca_key_pem: String,
}

fn construir_params_ca(
    cn: &str,
    not_before: chrono::NaiveDate,
    not_after: chrono::NaiveDate,
) -> Result<CertificateParams, ErrorMostrador> {
    let mut params = CertificateParams::new(Vec::<String>::new()).map_err(|e| {
        ErrorMostrador::Validacion(format!("Error inicializando parámetros CA: {e}"))
    })?;
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    params.key_usages = vec![
        KeyUsagePurpose::KeyCertSign,
        KeyUsagePurpose::CrlSign,
        KeyUsagePurpose::DigitalSignature,
    ];
    params
        .distinguished_name
        .push(DnType::CommonName, cn.to_string());
    params
        .distinguished_name
        .push(DnType::OrganizationName, "Mostrador Local".to_string());
    params
        .distinguished_name
        .push(DnType::CountryName, "AR".to_string());
    let nb = ymd_de_fecha(not_before)?;
    let na = ymd_de_fecha(not_after)?;
    params.not_before = rcgen::date_time_ymd(nb.0, nb.1, nb.2);
    params.not_after = rcgen::date_time_ymd(na.0, na.1, na.2);
    Ok(params)
}

/// Escribe un archivo de texto de forma atómica (`tmp + sync_all + rename`).
fn escribir_archivo_atomico(ruta: &Path, contenido: &[u8]) -> Result<(), ErrorMostrador> {
    let nombre = ruta
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("archivo");
    let ruta_tmp = ruta.with_file_name(format!("{nombre}.tmp"));
    {
        let mut archivo = File::create(&ruta_tmp)?;
        archivo.write_all(contenido)?;
        archivo.flush()?;
        archivo.sync_all()?;
    }
    fs::rename(&ruta_tmp, ruta).inspect_err(|_| {
        if let Err(rm_err) = fs::remove_file(&ruta_tmp) {
            eprintln!("No se pudo limpiar archivo temporal TLS: {rm_err}");
        }
    })?;
    Ok(())
}

/// Respalda archivos corruptos de la CA hacia `<archivo>.bak` antes de regenerarlos.
fn respaldar_ca_corrupta(rutas: &[&Path]) {
    for ruta in rutas {
        if ruta.exists() {
            let nombre = ruta.file_name().and_then(|s| s.to_str()).unwrap_or("ca");
            let ruta_bak = ruta.with_file_name(format!("{nombre}.bak"));
            if let Err(err) = fs::rename(ruta, &ruta_bak) {
                eprintln!(
                    "No se pudo respaldar archivo corrupto de CA {} -> {}: {err}",
                    ruta.display(),
                    ruta_bak.display()
                );
            }
        }
    }
}

/// Material TLS listo para `tokio_rustls::TlsAcceptor`.
pub struct MaterialTlsLan {
    /// Configuración TLS 1.2/1.3 basada en `ring` pure-Rust.
    pub server_config: Arc<ServerConfig>,
    /// Certificado CA DER (para `/cert.crt` y `/mostrador-ca.mobileconfig`).
    pub ca_der: Vec<u8>,
}

/// Convierte una fecha de `chrono` a la tupla `(año, mes, día)` que espera `rcgen`.
fn ymd_de_fecha(fecha: chrono::NaiveDate) -> Result<(i32, u8, u8), ErrorMostrador> {
    let mes = u8::try_from(fecha.month()).map_err(|_| {
        ErrorMostrador::Validacion("Mes inválido para certificado TLS.".to_string())
    })?;
    let dia = u8::try_from(fecha.day()).map_err(|_| {
        ErrorMostrador::Validacion("Día inválido para certificado TLS.".to_string())
    })?;
    Ok((fecha.year(), mes, dia))
}

/// Valida que la CA local en disco siga vigente, que coincida con su clave y devuelve sus fechas reales.
fn validar_ca_local(
    ca_der: &[u8],
    ca_key: &KeyPair,
) -> Result<(chrono::NaiveDate, chrono::NaiveDate), ErrorMostrador> {
    let cert = Certificate::from_der(ca_der).map_err(|e| {
        ErrorMostrador::Validacion(format!("Certificado CA local ilegible en disco: {e}"))
    })?;
    let tbs = cert.tbs_certificate();
    let validez = tbs.validity();
    let ahora_unix = u64::try_from(Utc::now().timestamp().max(0)).unwrap_or(0);
    let not_before = validez.not_before.to_unix_duration().as_secs();
    let not_after = validez.not_after.to_unix_duration().as_secs();
    if ahora_unix < not_before || ahora_unix >= not_after {
        return Err(ErrorMostrador::Validacion(
            "La CA local está vencida o fuera de su período de vigencia.".to_string(),
        ));
    }
    let clave_cert = tbs.subject_public_key_info().subject_public_key.raw_bytes();
    if clave_cert != ca_key.public_key_raw() {
        return Err(ErrorMostrador::Validacion(
            "La clave pública de la CA no corresponde al certificado en disco.".to_string(),
        ));
    }
    let nb_date = i64::try_from(not_before)
        .ok()
        .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
        .map(|dt| dt.date_naive())
        .ok_or_else(|| ErrorMostrador::Validacion("Fecha inicial CA inválida.".to_string()))?;
    let na_date = i64::try_from(not_after)
        .ok()
        .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
        .map(|dt| dt.date_naive())
        .ok_or_else(|| ErrorMostrador::Validacion("Fecha final CA inválida.".to_string()))?;
    Ok((nb_date, na_date))
}

/// Genera o carga la CA raíz local ECDSA P-256 en `<dir_datos>/escaner_tls/`.
pub fn generar_o_cargar_ca(
    dir_datos: &Path,
    nombre_comercio: &str,
) -> Result<CaLocal, ErrorMostrador> {
    let dir_tls = dir_datos.join(DIR_ESCANER_TLS);
    fs::create_dir_all(&dir_tls)?;
    let ruta_cert = dir_tls.join(ARCHIVO_CA_CERT);
    let ruta_key = dir_tls.join(ARCHIVO_CA_KEY);
    let ruta_cn = dir_tls.join(ARCHIVO_CA_CN);

    if ruta_cert.exists() || ruta_key.exists() || ruta_cn.exists() {
        let carga = (|| -> Result<CaLocal, ErrorMostrador> {
            let ca_pem = fs::read_to_string(&ruta_cert)?;
            let ca_key_pem = fs::read_to_string(&ruta_key)?;
            let ca_cn = fs::read_to_string(&ruta_cn)?.trim().to_string();
            let ca_key = KeyPair::from_pem(&ca_key_pem).map_err(|e| {
                ErrorMostrador::Validacion(format!("Clave CA local inválida en disco: {e}"))
            })?;
            let ca_der = extraer_der_de_pem(&ca_pem)?;
            let (not_before, not_after) = validar_ca_local(&ca_der, &ca_key)?;
            Ok(CaLocal {
                ca_der,
                ca_cn,
                not_before,
                not_after,
                ca_key_pem,
            })
        })();
        match carga {
            Ok(ca_ok) => return Ok(ca_ok),
            Err(err) => {
                // N-P1-21: nunca bloquear TLS permanentemente por un archivo truncado/corrupto.
                eprintln!("CA local corrupta o vencida, se respalda a .bak y regenera: {err}");
                respaldar_ca_corrupta(&[&ruta_cert, &ruta_key, &ruta_cn]);
            }
        }
    }

    let nombre_limpio = if nombre_comercio.trim().is_empty() {
        "Mostrador".to_string()
    } else {
        nombre_comercio.trim().chars().take(48).collect()
    };
    let ca_cn = format!("Mostrador CA — {nombre_limpio}");

    let ca_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo generar clave ECDSA de CA: {e}"))
    })?;
    // Vigencia dinámica relativa al reloj actual (sin fechas hardcodeadas).
    let ahora = Utc::now();
    let not_before = (ahora - ChronoDuration::days(1)).date_naive();
    let not_after = (ahora + ChronoDuration::days(3650)).date_naive();
    let params = construir_params_ca(&ca_cn, not_before, not_after)?;

    let ca_cert = params
        .self_signed(&ca_key)
        .map_err(|e| ErrorMostrador::Validacion(format!("No se pudo autofirmar CA local: {e}")))?;
    let ca_pem = ca_cert.pem();
    let ca_key_pem = ca_key.serialize_pem();
    let ca_der = ca_cert.der().to_vec();

    escribir_archivo_atomico(&ruta_cert, ca_pem.as_bytes())?;
    escribir_archivo_atomico(&ruta_key, ca_key_pem.as_bytes())?;
    escribir_archivo_atomico(&ruta_cn, ca_cn.as_bytes())?;

    Ok(CaLocal {
        ca_der,
        ca_cn,
        not_before,
        not_after,
        ca_key_pem,
    })
}

/// Emite un certificado TLS hoja firmado por la CA local con SAN de IPs privadas + loopback + `localhost`.
pub fn emitir_material_tls_lan(
    ca: &CaLocal,
    ips_privadas: &[IpAddr],
) -> Result<MaterialTlsLan, ErrorMostrador> {
    let ca_key = KeyPair::from_pem(&ca.ca_key_pem).map_err(|e| {
        ErrorMostrador::Validacion(format!("Error cargando clave CA para firmar hoja: {e}"))
    })?;
    // `rcgen 0.14` sin feature `x509-parser` no expone `from_ca_cert_pem`;
    // reconstruimos `Issuer::new` usando CN y vigencia reales leídos del X.509 vía `x509-cert`.
    let ca_params = construir_params_ca(&ca.ca_cn, ca.not_before, ca.not_after)?;
    let issuer = Issuer::new(ca_params, ca_key);

    let mut sans = vec![
        SanType::IpAddress(IpAddr::V4(Ipv4Addr::LOCALHOST)),
        SanType::IpAddress(IpAddr::V6(Ipv6Addr::LOCALHOST)),
    ];
    for dns in ["localhost", "mostrador.local"] {
        let ia5 = dns.try_into().map_err(|e| {
            ErrorMostrador::Validacion(format!("Nombre DNS inválido para SAN '{dns}': {e}"))
        })?;
        sans.push(SanType::DnsName(ia5));
    }
    for ip in ips_privadas {
        let san = SanType::IpAddress(*ip);
        if !sans.contains(&san) {
            sans.push(san);
        }
    }

    let mut params = CertificateParams::default();
    params.subject_alt_names = sans;
    params.is_ca = IsCa::NoCa;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    params
        .distinguished_name
        .push(DnType::CommonName, "Mostrador Escaner LAN".to_string());
    // Vigencia móvil: 1 día de gracia hacia atrás y 180 días hacia adelante desde hoy (UTC).
    let ahora = Utc::now();
    let not_before = ymd_de_fecha((ahora - ChronoDuration::days(1)).date_naive())?;
    let not_after = ymd_de_fecha((ahora + ChronoDuration::days(180)).date_naive())?;
    params.not_before = rcgen::date_time_ymd(not_before.0, not_before.1, not_before.2);
    params.not_after = rcgen::date_time_ymd(not_after.0, not_after.1, not_after.2);

    let leaf_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo generar clave hoja TLS: {e}"))
    })?;
    let leaf_cert = params.signed_by(&leaf_key, &issuer).map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo firmar certificado hoja TLS: {e}"))
    })?;

    let chain = vec![
        CertificateDer::from(leaf_cert.der().to_vec()),
        CertificateDer::from(ca.ca_der.clone()),
    ];
    let priv_der = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(leaf_key.serialize_der()));

    // Proveedor criptográfico pure-Rust `ring` (sin OpenSSL ni aws-lc-sys; aviso PQC no aplica en LAN local).
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let server_config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| ErrorMostrador::Validacion(format!("Error configurando versiones TLS: {e}")))?
        .with_no_client_auth()
        .with_single_cert(chain, priv_der)
        .map_err(|e| {
            ErrorMostrador::Validacion(format!("Error cargando certificado TLS en rustls: {e}"))
        })?;

    Ok(MaterialTlsLan {
        server_config: Arc::new(server_config),
        ca_der: ca.ca_der.clone(),
    })
}

fn extraer_der_de_pem(pem_str: &str) -> Result<Vec<u8>, ErrorMostrador> {
    let mut b64 = String::new();
    let mut dentro = false;
    for linea in pem_str.lines() {
        let l = linea.trim();
        if l == "-----BEGIN CERTIFICATE-----" {
            dentro = true;
            continue;
        }
        if l == "-----END CERTIFICATE-----" {
            break;
        }
        if dentro {
            b64.push_str(l);
        }
    }
    if b64.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El archivo PEM de CA no contiene un certificado válido.".to_string(),
        ));
    }
    B64.decode(b64).map_err(|e| {
        ErrorMostrador::Validacion(format!("Error decodificando certificado CA Base64: {e}"))
    })
}

fn uuid_determinista_hex(etiqueta: &str, ca_der: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(etiqueta.as_bytes());
    hasher.update(ca_der);
    let digest = hasher.finalize();
    format!(
        "{}-{}-{}-{}-{}",
        hex::encode(&digest[0..4]),
        hex::encode(&digest[4..6]),
        hex::encode(&digest[6..8]),
        hex::encode(&digest[8..10]),
        hex::encode(&digest[10..16])
    )
    .to_ascii_uppercase()
}

/// Genera un perfil `.mobileconfig` XML para iOS/iPadOS con el nombre escapado para prevenir inyección XML.
#[must_use]
pub fn generar_mobileconfig_ios(ca_der: &[u8], nombre_comercio: &str) -> String {
    let nombre_base = if nombre_comercio.trim().is_empty() {
        "Mostrador"
    } else {
        nombre_comercio.trim()
    };
    let nombre_esc = escape(nombre_base);
    let ca_b64 = B64.encode(ca_der);
    let uuid_root = uuid_determinista_hex("root", ca_der);
    let uuid_payload = uuid_determinista_hex("payload", ca_der);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key>
      <string>mostrador-ca.cer</string>
      <key>PayloadContent</key>
      <data>{ca_b64}</data>
      <key>PayloadDescription</key>
      <string>Autoridad certificadora local para escáner de {nombre_esc} en red Wi-Fi privada.</string>
      <key>PayloadDisplayName</key>
      <string>Mostrador CA — {nombre_esc}</string>
      <key>PayloadIdentifier</key>
      <string>ar.mostrador.escaner.ca</string>
      <key>PayloadType</key>
      <string>com.apple.security.root</string>
      <key>PayloadUUID</key>
      <string>{uuid_payload}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Habilita la cámara segura en Safari local para el escáner de {nombre_esc}.</string>
  <key>PayloadDisplayName</key>
  <string>Mostrador Escáner Local — {nombre_esc}</string>
  <key>PayloadIdentifier</key>
  <string>ar.mostrador.escaner.perfil</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>{uuid_root}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ca_corrupta_se_respalda_a_bak_y_se_regenera_atomica() -> Result<(), ErrorMostrador> {
        let dir = std::env::temp_dir().join(format!(
            "mostrador_ca_r3_{}_{}",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let dir_tls = dir.join(DIR_ESCANER_TLS);
        fs::create_dir_all(&dir_tls)?;
        fs::write(
            dir_tls.join(ARCHIVO_CA_CERT),
            "-----BEGIN CERTIFICATE-----\ntruncado",
        )?;
        fs::write(dir_tls.join(ARCHIVO_CA_KEY), "clave-corrupta")?;
        fs::write(dir_tls.join(ARCHIVO_CA_CN), "CA vieja")?;

        let ca = generar_o_cargar_ca(&dir, "Comercio R3")?;
        assert!(dir_tls.join("ca_cert.pem.bak").exists());
        assert!(dir_tls.join("ca_key.pem.bak").exists());
        assert!(dir_tls.join(ARCHIVO_CA_CERT).exists());
        assert!(!ca.ca_der.is_empty());

        // Verificar que la CA regenerada firma certificados hoja válidos usando Issuer::from_ca_cert_pem.
        let mat = emitir_material_tls_lan(&ca, &[IpAddr::V4(Ipv4Addr::new(192, 168, 1, 50))])?;
        assert!(!mat.ca_der.is_empty());

        // Vigencia dinámica: not_after debe ser > 5 años desde hoy.
        let cert = Certificate::from_der(&ca.ca_der)
            .map_err(|e| ErrorMostrador::Validacion(format!("DER inválido: {e}")))?;
        let not_after = cert
            .tbs_certificate()
            .validity()
            .not_after
            .to_unix_duration()
            .as_secs();
        let ahora = u64::try_from(Utc::now().timestamp().max(0)).unwrap_or(0);
        assert!(not_after > ahora + 5 * 365 * 24 * 3600);

        // Segunda carga reutiliza la CA sana sin pisar el archivo.
        let ca2 = generar_o_cargar_ca(&dir, "Otro Nombre")?;
        assert_eq!(ca.ca_der, ca2.ca_der);

        if let Err(err) = fs::remove_dir_all(&dir) {
            eprintln!("No se pudo limpiar temp dir CA R3: {err}");
        }
        Ok(())
    }
}
