//! Construcción de TRA (`loginTicketRequest`), parser de respuesta y cache de Token/Sign WSAA.

use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Ticket de Acceso (TA) retornado por el servicio WSAA de ARCA.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TicketAccesoWsaa {
    /// Ambiente: `"homologacion"` o `"produccion"`.
    pub ambiente: String,
    /// Token firmado por ARCA.
    pub token: String,
    /// Firma del token.
    pub sign: String,
    /// Fecha de generación ISO 8601.
    pub generado_en: String,
    /// Fecha de expiración ISO 8601.
    pub expira_en: String,
}

/// Genera el XML `loginTicketRequest` (TRA) para el servicio `wsfe` con vigencia de 12 horas.
#[must_use]
pub fn construir_tra_xml(ahora_utc: DateTime<Utc>, unique_id: u64, servicio: &str) -> String {
    let gen = (ahora_utc - Duration::minutes(5)).format("%Y-%m-%dT%H:%M:%S+00:00");
    let exp = (ahora_utc + Duration::hours(12)).format("%Y-%m-%dT%H:%M:%S+00:00");
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><loginTicketRequest version=\"1.0\"><header><uniqueId>{unique_id}</uniqueId><generationTime>{gen}</generationTime><expirationTime>{exp}</expirationTime></header><service>{servicio}</service></loginTicketRequest>"
    )
}

fn extraer_tag_xml<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let abre = format!("<{tag}>");
    let cierra = format!("</{tag}>");
    let ini = xml.find(&abre)? + abre.len();
    let fin = xml[ini..].find(&cierra)? + ini;
    Some(xml[ini..fin].trim())
}

/// Extrae `token`, `sign` y `expirationTime` de un XML `loginTicketResponse` de WSAA.
pub fn parsear_respuesta_wsaa(
    xml: &str,
    ambiente: &str,
) -> Result<TicketAccesoWsaa, ErrorMostrador> {
    let token = extraer_tag_xml(xml, "token").ok_or_else(|| {
        ErrorMostrador::Validacion("La respuesta WSAA no contiene la etiqueta <token>.".to_string())
    })?;
    let sign = extraer_tag_xml(xml, "sign").ok_or_else(|| {
        ErrorMostrador::Validacion("La respuesta WSAA no contiene la etiqueta <sign>.".to_string())
    })?;
    let expira_en = extraer_tag_xml(xml, "expirationTime").ok_or_else(|| {
        ErrorMostrador::Validacion(
            "La respuesta WSAA no contiene la etiqueta <expirationTime>.".to_string(),
        )
    })?;

    Ok(TicketAccesoWsaa {
        ambiente: ambiente.to_string(),
        token: token.to_string(),
        sign: sign.to_string(),
        generado_en: Utc::now().to_rfc3339(),
        expira_en: expira_en.to_string(),
    })
}

/// Guarda un Ticket de Acceso en la cache persistente `arca_tokens_ta`.
pub fn guardar_ta_cache(conn: &Connection, ta: &TicketAccesoWsaa) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT INTO arca_tokens_ta (ambiente, token, sign, generado_en, expira_en)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(ambiente) DO UPDATE SET
            token = excluded.token,
            sign = excluded.sign,
            generado_en = excluded.generado_en,
            expira_en = excluded.expira_en",
        params![ta.ambiente, ta.token, ta.sign, ta.generado_en, ta.expira_en],
    )?;
    Ok(())
}

/// Devuelve el TA en cache si todavía le quedan más de 10 minutos de vigencia.
pub fn obtener_ta_vigente(
    conn: &Connection,
    ambiente: &str,
) -> Result<Option<TicketAccesoWsaa>, ErrorMostrador> {
    let row: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT token, sign, generado_en, expira_en FROM arca_tokens_ta WHERE ambiente = ?1",
            [ambiente],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((token, sign, generado_en, expira_en)) = row else {
        return Ok(None);
    };
    let Ok(exp) = DateTime::parse_from_rfc3339(&expira_en) else {
        return Ok(None);
    };
    if exp.with_timezone(&Utc) > Utc::now() + Duration::minutes(10) {
        Ok(Some(TicketAccesoWsaa {
            ambiente: ambiente.to_string(),
            token,
            sign,
            generado_en,
            expira_en,
        }))
    } else {
        Ok(None)
    }
}
