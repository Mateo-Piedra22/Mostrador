//! Autenticación real WSAA de ARCA: TRA XML (`quick-xml`), firma CMS/PKCS#7 RSA pure-Rust, SOAP `loginCms` y cache cifrado DPAPI.

use std::path::Path;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::{DateTime, Duration, Utc};
use cms::builder::{SignedDataBuilder, SignerInfoBuilder};
use cms::cert::{CertificateChoices, IssuerAndSerialNumber};
use cms::content_info::ContentInfo;
use cms::signed_data::{EncapsulatedContentInfo, SignerIdentifier};
use der::{Any, DecodePem, Encode, Tag};
use pkcs8::DecodePrivateKey;
use quick_xml::escape::escape;
use quick_xml::events::Event;
use quick_xml::Reader;
use rsa::pkcs1::DecodeRsaPrivateKey;
use rsa::pkcs1v15;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2_11::Sha256;
use spki::AlgorithmIdentifierOwned;
use x509_cert::Certificate;

use crate::arca::secretos;
use crate::arca::transporte::TransporteHttp;
use crate::error::ErrorMostrador;

/// Endpoints oficiales WSAA de ARCA (ex-AFIP).
pub const URL_WSAA_HOMOLOGACION: &str = "https://wsaahomo.afip.gov.ar/ws/services/LoginCms";
/// Endpoint oficial WSAA de producción.
pub const URL_WSAA_PRODUCCION: &str = "https://wsaa.afip.gov.ar/ws/services/LoginCms";

/// Ticket de Acceso (TA) retornado por el servicio WSAA de ARCA.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TicketAccesoWsaa {
    /// Ambiente: `"homologacion"` o `"produccion"`.
    pub ambiente: String,
    /// Token firmado por ARCA (nunca se expone al frontend).
    pub token: String,
    /// Firma del token (nunca se expone al frontend).
    pub sign: String,
    /// Fecha de generación ISO 8601.
    pub generado_en: String,
    /// Fecha de expiración ISO 8601.
    pub expira_en: String,
}

/// Genera el XML `loginTicketRequest` (TRA) escapado con `quick-xml` para el servicio indicado (ej. `"wsfe"`).
#[must_use]
pub fn construir_tra_xml(ahora_utc: DateTime<Utc>, unique_id: u64, servicio: &str) -> String {
    let gen = (ahora_utc - Duration::minutes(5)).format("%Y-%m-%dT%H:%M:%S+00:00");
    let exp = (ahora_utc + Duration::hours(12)).format("%Y-%m-%dT%H:%M:%S+00:00");
    let srv_esc = escape(servicio.trim());
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><loginTicketRequest version=\"1.0\"><header><uniqueId>{unique_id}</uniqueId><generationTime>{gen}</generationTime><expirationTime>{exp}</expirationTime></header><service>{srv_esc}</service></loginTicketRequest>"
    )
}

/// Firma un TRA XML en formato **CMS/PKCS#7 `SignedData` DER** (SHA-256 + RSA PKCS#1 v1.5) y lo devuelve en Base64.
///
/// M12: la construcción del `SignedData` queda encapsulada en esta única función porque
/// `cms` 0.3.x solo está publicado como RC (`0.3.0-rc.2`) en crates.io. El test
/// `firma_cms_pkcs7_wsaa_cache_y_already_authenticated` verifica el DER resultante
/// (`ContentInfo` con OID `signedData`), y `der`/`x509-cert`/`rsa` ya se usan para el resto del flujo.
pub fn firmar_tra_cms_der(
    tra_xml: &str,
    cert_pem: &str,
    key_pem: &str,
) -> Result<String, ErrorMostrador> {
    let cert = Certificate::from_pem(cert_pem.as_bytes()).map_err(|e| {
        ErrorMostrador::Validacion(format!("Certificado X.509 PEM inválido al firmar TRA: {e}"))
    })?;

    let private_key = if key_pem.contains("-----BEGIN RSA PRIVATE KEY-----") {
        rsa::PrivateKey::from_pkcs1_pem(key_pem).map_err(|e| {
            ErrorMostrador::Validacion(format!("Clave privada RSA PKCS#1 inválida: {e}"))
        })?
    } else {
        rsa::PrivateKey::from_pkcs8_pem(key_pem).map_err(|e| {
            ErrorMostrador::Validacion(format!("Clave privada PKCS#8 inválida: {e}"))
        })?
    };
    crate::arca::certificados::verificar_par_certificado_clave(cert_pem, key_pem)?;

    let signer_key = pkcs1v15::SigningKey::<Sha256>::new(private_key);
    // BED-003: pasar los bytes crudos del TRA XML directamente a Any(Tag::OctetString)
    // para evitar doble encapsulamiento DER (`0x04` anidado) que rechaza WSAA real.
    let content = EncapsulatedContentInfo {
        econtent_type: const_oid::db::rfc5911::ID_DATA,
        econtent: Some(
            Any::new(Tag::OctetString, tra_xml.as_bytes().to_vec())
                .map_err(|e| ErrorMostrador::Validacion(format!("Error ASN.1 TRA: {e}")))?,
        ),
    };

    let digest_alg = AlgorithmIdentifierOwned {
        oid: const_oid::db::rfc5912::ID_SHA_256,
        parameters: None,
    };
    let sid = SignerIdentifier::IssuerAndSerialNumber(IssuerAndSerialNumber {
        issuer: cert.tbs_certificate().issuer().clone(),
        serial_number: cert.tbs_certificate().serial_number().clone(),
    });
    let signer_info_builder = SignerInfoBuilder::new(sid, digest_alg.clone(), &content, None)
        .map_err(|e| ErrorMostrador::Validacion(format!("Error creando SignerInfo CMS: {e}")))?;

    let mut builder = SignedDataBuilder::new(&content);
    let signed_data = builder
        .add_digest_algorithm(digest_alg)
        .map_err(|e| ErrorMostrador::Validacion(format!("Error agregando digest CMS: {e}")))?
        .add_certificate(CertificateChoices::Certificate(cert))
        .map_err(|e| ErrorMostrador::Validacion(format!("Error agregando certificado CMS: {e}")))?
        .add_signer_info::<pkcs1v15::SigningKey<Sha256>, pkcs1v15::Signature>(
            signer_info_builder,
            &signer_key,
        )
        .map_err(|e| ErrorMostrador::Validacion(format!("Error firmando CMS/PKCS#7: {e}")))?
        .build()
        .map_err(|e| ErrorMostrador::Validacion(format!("Error construyendo SignedData: {e}")))?;

    let content_info: ContentInfo = signed_data;
    let der = content_info
        .to_der()
        .map_err(|e| ErrorMostrador::Validacion(format!("Error codificando CMS DER: {e}")))?;
    Ok(B64.encode(der))
}

fn extraer_texto_xml(xml: &str, nombre_local: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut dentro = false;
    let mut acum = String::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) if e.local_name().as_ref() == nombre_local => {
                dentro = true;
                acum.clear();
            }
            Ok(Event::Text(e)) if dentro => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                acum.push_str(&decoded);
            }
            Ok(Event::GeneralRef(e)) if dentro => {
                if let Some(ch) = e.resolve_char_ref().ok().flatten() {
                    acum.push(ch);
                } else {
                    let nombre = e.as_ref();
                    match nombre {
                        "lt" => acum.push('<'),
                        "gt" => acum.push('>'),
                        "amp" => acum.push('&'),
                        "quot" => acum.push('"'),
                        "apos" => acum.push('\''),
                        otro => {
                            acum.push('&');
                            acum.push_str(otro);
                            acum.push(';');
                        }
                    }
                }
            }
            Ok(Event::CData(e)) if dentro => {
                acum.push_str(e.as_ref());
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == nombre_local => {
                return Some(acum);
            }
            Ok(Event::Eof) | Err(_) => return None,
            _ => {}
        }
        buf.clear();
    }
}

/// Extrae `token`, `sign` y `expirationTime` de un XML `loginTicketResponse` de WSAA (o SOAP Fault).
pub fn parsear_respuesta_wsaa(
    xml: &str,
    ambiente: &str,
) -> Result<TicketAccesoWsaa, ErrorMostrador> {
    // Si vino envuelto en SOAP loginCmsReturn (XML escapado), primero lo extraemos
    let inner = extraer_texto_xml(xml, "loginCmsReturn").unwrap_or_else(|| xml.to_string());

    if let Some(fault) = extraer_texto_xml(&inner, "faultstring") {
        return Err(ErrorMostrador::Validacion(format!(
            "WSAA rechazó la autenticación: {fault}"
        )));
    }

    let token = extraer_texto_xml(&inner, "token").ok_or_else(|| {
        ErrorMostrador::Validacion("La respuesta WSAA no contiene la etiqueta <token>.".to_string())
    })?;
    let sign = extraer_texto_xml(&inner, "sign").ok_or_else(|| {
        ErrorMostrador::Validacion("La respuesta WSAA no contiene la etiqueta <sign>.".to_string())
    })?;
    let expira_en = extraer_texto_xml(&inner, "expirationTime").ok_or_else(|| {
        ErrorMostrador::Validacion(
            "La respuesta WSAA no contiene la etiqueta <expirationTime>.".to_string(),
        )
    })?;

    Ok(TicketAccesoWsaa {
        ambiente: ambiente.to_string(),
        token,
        sign,
        generado_en: Utc::now().to_rfc3339(),
        expira_en,
    })
}

/// Construye el envelope SOAP 1.1 `loginCms` con el CMS/PKCS#7 en Base64.
#[must_use]
pub fn construir_soap_login_cms(cms_base64: &str) -> String {
    let cms_esc = escape(cms_base64.trim());
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:wsaa=\"http://wsaa.view.sua.dvadac.desein.afip.gov\"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>{cms_esc}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>"
    )
}

/// Resultado HTTP de una solicitud `loginCms` a WSAA sin mantener lock sobre SQLite (`BED-004`).
pub enum ResultadoWsaaHttp {
    /// WSAA devolvió un Ticket de Acceso válido.
    Obtenido(TicketAccesoWsaa),
    /// WSAA informó `alreadyAuthenticated` (revisar caché local).
    YaAutenticado,
}

/// Lee únicamente las fechas de vigencia del TA cacheado si le quedan más de 5 minutos.
pub fn leer_ta_metadata_vigente(
    conn: &Connection,
    ambiente: &str,
) -> Result<Option<(String, String)>, ErrorMostrador> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT generado_en, expira_en FROM arca_tokens_ta WHERE ambiente = ?1",
            [ambiente],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((generado_en, expira_en)) = row else {
        return Ok(None);
    };
    let Ok(exp) = DateTime::parse_from_rfc3339(&expira_en) else {
        return Ok(None);
    };
    if exp.with_timezone(&Utc) <= Utc::now() + Duration::minutes(5) {
        return Ok(None);
    }
    Ok(Some((generado_en, expira_en)))
}

/// Lee `token` y `sign` desde DPAPI fuera del lock de SQLite.
pub fn leer_ta_secretos(
    dir_datos: &Path,
    ambiente: &str,
    generado_en: String,
    expira_en: String,
) -> Result<Option<TicketAccesoWsaa>, ErrorMostrador> {
    let (k_tok, k_sig) = claves_secreto_ta(ambiente);
    let (Some(token), Some(sign)) = (
        secretos::leer_secreto(dir_datos, &k_tok)?,
        secretos::leer_secreto(dir_datos, &k_sig)?,
    ) else {
        return Ok(None);
    };
    Ok(Some(TicketAccesoWsaa {
        ambiente: ambiente.to_string(),
        token,
        sign,
        generado_en,
        expira_en,
    }))
}

static ULTIMO_UNIQUE_ID_WSAA: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Genera un `unique_id` estrictamente creciente para evitar colisiones intra-segundo.
fn siguiente_unique_id_wsaa() -> u64 {
    use std::sync::atomic::Ordering;
    let ahora_ms = u64::try_from(Utc::now().timestamp_millis().max(1)).unwrap_or(1);
    let mut actual = ULTIMO_UNIQUE_ID_WSAA.load(Ordering::Relaxed);
    loop {
        let nuevo = ahora_ms.max(actual.saturating_add(1));
        match ULTIMO_UNIQUE_ID_WSAA.compare_exchange_weak(
            actual,
            nuevo,
            Ordering::SeqCst,
            Ordering::Relaxed,
        ) {
            Ok(_) => return nuevo,
            Err(v) => actual = v,
        }
    }
}

/// Firma el TRA XML y construye `(url, soap)` en memoria, sin red ni lock de SQLite.
pub fn preparar_solicitud_ta(
    ambiente: &str,
    cert_pem: &str,
    key_pem: &str,
) -> Result<(String, String), ErrorMostrador> {
    let url = if ambiente == "produccion" {
        URL_WSAA_PRODUCCION
    } else {
        URL_WSAA_HOMOLOGACION
    };
    let unique_id = siguiente_unique_id_wsaa();
    let tra = construir_tra_xml(Utc::now(), unique_id, "wsfe");
    let cms_b64 = firmar_tra_cms_der(&tra, cert_pem, key_pem)?;
    let soap = construir_soap_login_cms(&cms_b64);
    Ok((url.to_string(), soap))
}

/// Ejecuta la llamada SOAP `loginCms` contra WSAA sin sostener `Mutex<Connection>`.
pub fn ejecutar_solicitud_ta(
    transporte: &dyn TransporteHttp,
    url: &str,
    soap: &str,
    ambiente: &str,
) -> Result<ResultadoWsaaHttp, ErrorMostrador> {
    let resp = transporte.post_soap(url, "", soap)?;
    if resp.status >= 400 && resp.cuerpo.to_lowercase().contains("alreadyauthenticated") {
        return Ok(ResultadoWsaaHttp::YaAutenticado);
    }
    Ok(ResultadoWsaaHttp::Obtenido(parsear_respuesta_wsaa(
        &resp.cuerpo,
        ambiente,
    )?))
}

/// Guarda únicamente `token` y `sign` en DPAPI (sin lock SQLite).
pub fn guardar_ta_secretos(dir_datos: &Path, ta: &TicketAccesoWsaa) -> Result<(), ErrorMostrador> {
    let (k_tok, k_sig) = claves_secreto_ta(&ta.ambiente);
    secretos::guardar_secreto(dir_datos, &k_tok, &ta.token)?;
    secretos::guardar_secreto(dir_datos, &k_sig, &ta.sign)?;
    Ok(())
}

/// Registra únicamente las fechas de vigencia del TA en SQLite (sin exponer secretos).
pub fn guardar_ta_metadata(conn: &Connection, ta: &TicketAccesoWsaa) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT INTO arca_tokens_ta (ambiente, token, sign, generado_en, expira_en)
         VALUES (?1, 'dpapi', 'dpapi', ?2, ?3)
         ON CONFLICT(ambiente) DO UPDATE SET
            token = 'dpapi',
            sign = 'dpapi',
            generado_en = excluded.generado_en,
            expira_en = excluded.expira_en",
        params![ta.ambiente, ta.generado_en, ta.expira_en],
    )?;
    Ok(())
}

/// Solicita un Ticket de Acceso (TA) real contra WSAA mediante SOAP `loginCms` usando caché cifrado.
/// Reutiliza el TA vigente con un margen de seguridad de 5 minutos.
pub fn solicitar_ta_wsaa(
    conn: &Connection,
    dir_datos: &Path,
    transporte: &dyn TransporteHttp,
    ambiente: &str,
    cert_pem: &str,
    key_pem: &str,
) -> Result<TicketAccesoWsaa, ErrorMostrador> {
    if let Some(vigente) = obtener_ta_vigente(conn, dir_datos, ambiente)? {
        return Ok(vigente);
    }

    let (url, soap) = preparar_solicitud_ta(ambiente, cert_pem, key_pem)?;
    match ejecutar_solicitud_ta(transporte, &url, &soap, ambiente)? {
        ResultadoWsaaHttp::YaAutenticado => {
            // ARCA ya emitió un TA vigente en otra invocación reciente: intentar devolver caché
            if let Some(vigente) = obtener_ta_vigente(conn, dir_datos, ambiente)? {
                return Ok(vigente);
            }
            Err(ErrorMostrador::Validacion(
                "ARCA indicó que ya existe un Ticket de Acceso vigente (alreadyAuthenticated). Esperá unos minutos e intentá nuevamente.".to_string(),
            ))
        }
        ResultadoWsaaHttp::Obtenido(ta) => {
            guardar_ta_cache(conn, dir_datos, &ta)?;
            Ok(ta)
        }
    }
}

fn claves_secreto_ta(ambiente: &str) -> (String, String) {
    let amb = if ambiente == "produccion" {
        "produccion"
    } else {
        "homologacion"
    };
    (
        format!("arca_ta_token_{amb}"),
        format!("arca_ta_sign_{amb}"),
    )
}

/// Guarda `token` y `sign` cifrados en DPAPI (`secretos/`) y solo las fechas de vigencia en SQLite.
pub fn guardar_ta_cache(
    conn: &Connection,
    dir_datos: &Path,
    ta: &TicketAccesoWsaa,
) -> Result<(), ErrorMostrador> {
    guardar_ta_secretos(dir_datos, ta)?;
    guardar_ta_metadata(conn, ta)
}

/// Devuelve el TA en caché si todavía le quedan más de 5 minutos de vigencia.
pub fn obtener_ta_vigente(
    conn: &Connection,
    dir_datos: &Path,
    ambiente: &str,
) -> Result<Option<TicketAccesoWsaa>, ErrorMostrador> {
    let Some((generado_en, expira_en)) = leer_ta_metadata_vigente(conn, ambiente)? else {
        return Ok(None);
    };
    leer_ta_secretos(dir_datos, ambiente, generado_en, expira_en)
}
