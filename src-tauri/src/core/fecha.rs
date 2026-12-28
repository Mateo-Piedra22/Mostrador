//! Utilidades de fecha y hora local (`es-AR`) para turnos, reportes y presupuestos.

use chrono::{Datelike, Duration, FixedOffset, NaiveDate, Offset as _, Utc};
use serde::{Deserialize, Serialize};

/// Desplazamiento horario oficial de Argentina (ART, UTC-03:00 sin horario de verano).
#[must_use]
pub fn offset_argentina() -> FixedOffset {
    FixedOffset::west_opt(3 * 3600).unwrap_or_else(|| Utc.fix())
}

/// Rango de fechas inclusivo en formato `YYYY-MM-DD`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RangoFechas {
    /// Fecha inicial (vacía si el extremo es abierto).
    pub desde: String,
    /// Fecha final (vacía si el extremo es abierto).
    pub hasta: String,
    /// Clave del período (`hoy`, `ayer`, `7d`, `30d`, `mes`, `todo`, `personalizado`).
    pub clave: String,
    /// Etiqueta legible en español.
    pub etiqueta: String,
}

/// Devuelve la fecha y hora actual de Argentina (`America/Argentina/Buenos_Aires`, UTC-3) en `YYYY-MM-DD HH:MM:SS`.
#[must_use]
pub fn ahora_local_iso() -> String {
    Utc::now()
        .with_timezone(&offset_argentina())
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

/// Devuelve la fecha y hora actual de Argentina en ISO 8601 estricto con offset (`YYYY-MM-DDTHH:MM:SS-03:00`).
#[must_use]
pub fn ahora_ar_iso8601() -> String {
    Utc::now()
        .with_timezone(&offset_argentina())
        .format("%Y-%m-%dT%H:%M:%S-03:00")
        .to_string()
}

/// Devuelve la fecha actual de Argentina en formato `YYYY-MM-DD` (evita desfase UTC 21:00–23:59 ART).
#[must_use]
pub fn hoy_ar_ymd() -> String {
    Utc::now()
        .with_timezone(&offset_argentina())
        .format("%Y-%m-%d")
        .to_string()
}

/// Devuelve la fecha actual de Argentina en formato `YYYY-MM-DD`.
#[must_use]
pub fn hoy_ymd() -> String {
    hoy_ar_ymd()
}

/// Devuelve la fecha calendario actual de Argentina ([`NaiveDate`]).
#[must_use]
pub fn hoy_ar_naive() -> NaiveDate {
    Utc::now().with_timezone(&offset_argentina()).date_naive()
}

/// Parsea el prefijo `YYYY-MM-DD` de una fecha o timestamp (`YYYY-MM-DD HH:MM`, ISO-8601).
#[must_use]
pub fn parsear_fecha_prefijo(raw: &str) -> Option<NaiveDate> {
    let t = raw.trim();
    if t.len() < 10 {
        return None;
    }
    let prefijo = t.get(..10)?;
    NaiveDate::parse_from_str(prefijo, "%Y-%m-%d").ok()
}

/// Calcula cuántos días faltan para que venza un presupuesto o comprobante.
///
/// Devuelve:
/// - `Some(n)` con `n > 0` si vence en `n` días.
/// - `Some(0)` si vence hoy.
/// - `Some(-n)` si venció hace `n` días.
/// - `None` si la fecha original es inválida.
#[must_use]
pub fn dias_hasta_vencimiento(creado_en: &str, valido_dias: i64, hoy: NaiveDate) -> Option<i64> {
    let inicio = parsear_fecha_prefijo(creado_en)?;
    let vence = inicio.checked_add_signed(Duration::days(valido_dias.max(0)))?;
    Some(vence.signed_duration_since(hoy).num_days())
}

/// Formatea `YYYY-MM-DD` en español largo (por ejemplo: `sábado 27 de diciembre de 2026`).
#[must_use]
pub fn fecha_larga_es(ymd: &str) -> String {
    let Some(fecha) = parsear_fecha_prefijo(ymd) else {
        return ymd.trim().to_string();
    };
    let dia_semana = match fecha.weekday() {
        chrono::Weekday::Mon => "lunes",
        chrono::Weekday::Tue => "martes",
        chrono::Weekday::Wed => "miércoles",
        chrono::Weekday::Thu => "jueves",
        chrono::Weekday::Fri => "viernes",
        chrono::Weekday::Sat => "sábado",
        chrono::Weekday::Sun => "domingo",
    };
    let mes = match fecha.month() {
        1 => "enero",
        2 => "febrero",
        3 => "marzo",
        4 => "abril",
        5 => "mayo",
        6 => "junio",
        7 => "julio",
        8 => "agosto",
        9 => "septiembre",
        10 => "octubre",
        11 => "noviembre",
        _ => "diciembre",
    };
    format!("{dia_semana} {} de {mes} de {}", fecha.day(), fecha.year())
}

/// Resuelve un período predefinido o rango personalizado, corrigiendo rangos invertidos.
#[must_use]
pub fn resolver_rango_fechas(
    periodo: &str,
    desde: &str,
    hasta: &str,
    hoy: NaiveDate,
) -> RangoFechas {
    let d_opt = parsear_fecha_prefijo(desde);
    let h_opt = parsear_fecha_prefijo(hasta);
    if d_opt.is_some() || h_opt.is_some() {
        let mut d_str = d_opt
            .map(|d| d.format("%Y-%m-%d").to_string())
            .unwrap_or_default();
        let mut h_str = h_opt.unwrap_or(hoy).format("%Y-%m-%d").to_string();
        if !d_str.is_empty() && d_str > h_str {
            std::mem::swap(&mut d_str, &mut h_str);
        }
        let etiqueta = if d_str.is_empty() {
            format!("Hasta {}", formatear_corta_es(&h_str))
        } else if d_str == h_str {
            formatear_corta_es(&d_str)
        } else {
            format!(
                "{} al {}",
                formatear_corta_es(&d_str),
                formatear_corta_es(&h_str)
            )
        };
        return RangoFechas {
            desde: d_str,
            hasta: h_str,
            clave: "personalizado".to_string(),
            etiqueta,
        };
    }

    let hoy_str = hoy.format("%Y-%m-%d").to_string();
    match periodo.trim().to_ascii_lowercase().as_str() {
        "hoy" => RangoFechas {
            desde: hoy_str.clone(),
            hasta: hoy_str,
            clave: "hoy".to_string(),
            etiqueta: "Hoy".to_string(),
        },
        "ayer" => {
            let ayer = (hoy - Duration::days(1)).format("%Y-%m-%d").to_string();
            RangoFechas {
                desde: ayer.clone(),
                hasta: ayer,
                clave: "ayer".to_string(),
                etiqueta: "Ayer".to_string(),
            }
        }
        "7d" => RangoFechas {
            desde: (hoy - Duration::days(6)).format("%Y-%m-%d").to_string(),
            hasta: hoy_str,
            clave: "7d".to_string(),
            etiqueta: "Últimos 7 días".to_string(),
        },
        "30d" => RangoFechas {
            desde: (hoy - Duration::days(29)).format("%Y-%m-%d").to_string(),
            hasta: hoy_str,
            clave: "30d".to_string(),
            etiqueta: "Últimos 30 días".to_string(),
        },
        "mes" => {
            let inicio = NaiveDate::from_ymd_opt(hoy.year(), hoy.month(), 1)
                .unwrap_or(hoy)
                .format("%Y-%m-%d")
                .to_string();
            RangoFechas {
                desde: inicio,
                hasta: hoy_str,
                clave: "mes".to_string(),
                etiqueta: "Este mes".to_string(),
            }
        }
        _ => RangoFechas {
            desde: String::new(),
            hasta: String::new(),
            clave: "todo".to_string(),
            etiqueta: "Todo el histórico".to_string(),
        },
    }
}

/// Convierte `YYYY-MM-DD` a `DD/MM/YYYY`.
#[must_use]
pub fn formatear_corta_es(ymd: &str) -> String {
    let Some(f) = parsear_fecha_prefijo(ymd) else {
        return ymd.trim().to_string();
    };
    f.format("%d/%m/%Y").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn calcula_vencimiento_con_timestamp_completo() -> TestRes {
        let hoy = NaiveDate::from_ymd_opt(2026, 12, 27).ok_or("fecha inválida")?;
        assert_eq!(dias_hasta_vencimiento("2026-12-25 14:30", 7, hoy), Some(5));
        assert_eq!(dias_hasta_vencimiento("2026-12-20 09:00", 7, hoy), Some(0));
        assert_eq!(dias_hasta_vencimiento("2026-12-18 18:15", 7, hoy), Some(-2));
        assert_eq!(dias_hasta_vencimiento("2026-12-27", 10, hoy), Some(10));
        assert_eq!(dias_hasta_vencimiento("invalida", 7, hoy), None);
        Ok(())
    }

    #[test]
    fn resuelve_rangos_y_corrige_invertidos() -> TestRes {
        let hoy = NaiveDate::from_ymd_opt(2026, 12, 27).ok_or("fecha inválida")?;
        let inv = resolver_rango_fechas("", "2026-12-20", "2026-12-10", hoy);
        assert_eq!(inv.desde, "2026-12-10");
        assert_eq!(inv.hasta, "2026-12-20");
        assert_eq!(inv.clave, "personalizado");

        let mes = resolver_rango_fechas("mes", "", "", hoy);
        assert_eq!(mes.desde, "2026-12-01");
        assert_eq!(mes.hasta, "2026-12-27");
        Ok(())
    }

    #[test]
    fn formatea_fecha_larga_es() {
        assert_eq!(
            fecha_larga_es("2026-12-27"),
            "domingo 27 de diciembre de 2026"
        );
    }
}
