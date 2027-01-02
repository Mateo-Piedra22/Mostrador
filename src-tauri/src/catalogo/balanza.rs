//! Parser configurable de etiquetas de balanza EAN-13 (prefijos `20–29`).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Configuración de lectura de códigos de barra de balanza EAN-13.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigBalanza {
    /// Habilita el parseo automático de prefijos de balanza.
    pub habilitada: bool,
    /// Prefijo de 2 dígitos para peso (ej.: `"20"`).
    pub prefijo_peso: String,
    /// Prefijo de 2 dígitos para importe (ej.: `"21"`).
    pub prefijo_precio: String,
    /// Cantidad de dígitos que identifican al PLU/SKU interno.
    pub largo_codigo: usize,
    /// Cantidad de dígitos del valor codificado (peso o importe).
    pub largo_valor: usize,
    /// Decimales implícitos cuando el modo es peso (`3` = gramos).
    pub decimales_peso: u32,
    /// Decimales implícitos cuando el modo es precio (`2` = centavos).
    pub decimales_precio: u32,
}

impl Default for ConfigBalanza {
    fn default() -> Self {
        Self {
            habilitada: true,
            prefijo_peso: "20".to_string(),
            prefijo_precio: "21".to_string(),
            largo_codigo: 5,
            largo_valor: 5,
            decimales_peso: 3,
            decimales_precio: 2,
        }
    }
}

/// Resultado de interpretar una etiqueta EAN-13 de balanza.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LecturaBalanza {
    /// Modo detectado: `"peso"` o `"precio"`.
    pub modo: String,
    /// Código PLU/SKU extraído sin ceros a la izquierda (más versión con ceros).
    pub codigo_plu: String,
    /// Código PLU exacto tal como vino en la etiqueta.
    pub codigo_plu_raw: String,
    /// Cantidad en milésimas (solo cuando `modo == "peso"`).
    pub cantidad_milli: Option<i64>,
    /// Importe en centavos (solo cuando `modo == "precio"`).
    pub importe_centavos: Option<i64>,
    /// Dígito verificador EAN-13 válido.
    pub digito_verificador_valido: bool,
}

/// Valida el dígito verificador de un código EAN-13 de 13 dígitos.
pub fn validar_digito_ean13(codigo: &str) -> bool {
    if codigo.len() != 13 || !codigo.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let bytes = codigo.as_bytes();
    let suma: u32 = bytes[..12]
        .iter()
        .enumerate()
        .map(|(i, b)| {
            let d = u32::from(b - b'0');
            if i % 2 == 0 {
                d
            } else {
                d * 3
            }
        })
        .sum();
    let dv = (10 - (suma % 10)) % 10;
    dv == u32::from(bytes[12] - b'0')
}

/// Interpreta un código EAN-13 de balanza según la configuración activa.
pub fn parsear_ean13_balanza(codigo: &str, cfg: &ConfigBalanza) -> Option<LecturaBalanza> {
    if !cfg.habilitada {
        return None;
    }
    let limpio = codigo.trim();
    if limpio.len() != 13 || !limpio.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let prefijo = &limpio[..2];
    let modo = if prefijo == cfg.prefijo_peso {
        "peso"
    } else if prefijo == cfg.prefijo_precio {
        "precio"
    } else {
        return None;
    };

    let inicio_valor = 2 + cfg.largo_codigo;
    let fin_valor = inicio_valor + cfg.largo_valor;
    if fin_valor > 12 {
        return None;
    }

    let codigo_plu_raw = limpio[2..inicio_valor].to_string();
    let sin_ceros = codigo_plu_raw.trim_start_matches('0');
    let codigo_plu = if sin_ceros.is_empty() {
        "0".to_string()
    } else {
        sin_ceros.to_string()
    };

    let valor_raw: i128 = limpio[inicio_valor..fin_valor].parse().ok()?;
    let dv_ok = validar_digito_ean13(limpio);

    if modo == "peso" {
        if cfg.decimales_peso > 6 {
            return None;
        }
        let factor = 10_i128.checked_pow(cfg.decimales_peso)?;
        let milli =
            crate::core::dinero::div_redondear_half_up_i128(valor_raw * 1000, factor).ok()?;
        Some(LecturaBalanza {
            modo: "peso".to_string(),
            codigo_plu,
            codigo_plu_raw,
            cantidad_milli: i64::try_from(milli).ok(),
            importe_centavos: None,
            digito_verificador_valido: dv_ok,
        })
    } else {
        if cfg.decimales_precio > 6 {
            return None;
        }
        let factor = 10_i128.checked_pow(cfg.decimales_precio)?;
        let centavos =
            crate::core::dinero::div_redondear_half_up_i128(valor_raw * 100, factor).ok()?;
        Some(LecturaBalanza {
            modo: "precio".to_string(),
            codigo_plu,
            codigo_plu_raw,
            cantidad_milli: None,
            importe_centavos: i64::try_from(centavos).ok(),
            digito_verificador_valido: dv_ok,
        })
    }
}

/// Obtiene la configuración de balanzas almacenada en SQLite (o el valor por defecto).
pub fn obtener_config_balanza(conn: &Connection) -> Result<ConfigBalanza, ErrorMostrador> {
    let row: Option<(i64, String, String, i64, i64, i64, i64)> = conn
        .query_row(
            "SELECT habilitada, prefijo_peso, prefijo_precio, largo_codigo, largo_valor,
                    decimales_peso, decimales_precio
             FROM balanza_config WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;

    Ok(match row {
        Some((hab, p_peso, p_precio, l_cod, l_val, d_peso, d_precio)) => ConfigBalanza {
            habilitada: hab != 0,
            prefijo_peso: p_peso,
            prefijo_precio: p_precio,
            largo_codigo: usize::try_from(l_cod).unwrap_or(5),
            largo_valor: usize::try_from(l_val).unwrap_or(5),
            decimales_peso: u32::try_from(d_peso).unwrap_or(3),
            decimales_precio: u32::try_from(d_precio).unwrap_or(2),
        },
        None => ConfigBalanza::default(),
    })
}

/// Guarda y valida la configuración de balanzas EAN-13.
pub fn guardar_config_balanza(
    conn: &Connection,
    cfg: &ConfigBalanza,
) -> Result<ConfigBalanza, ErrorMostrador> {
    let p_peso = cfg.prefijo_peso.trim();
    let p_precio = cfg.prefijo_precio.trim();
    for (label, pref) in [("peso", p_peso), ("precio", p_precio)] {
        if pref.len() != 2 || !pref.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ErrorMostrador::Validacion(format!(
                "El prefijo de {label} debe tener exactamente 2 dígitos."
            )));
        }
        if !pref.starts_with('2') {
            return Err(ErrorMostrador::Validacion(format!(
                "El prefijo de {label} debe estar en el rango EAN-13 interno (20–29)."
            )));
        }
    }
    if p_peso == p_precio {
        return Err(ErrorMostrador::Validacion(
            "Los prefijos de peso y precio deben ser distintos.".to_string(),
        ));
    }
    if cfg.largo_codigo + cfg.largo_valor > 10 {
        return Err(ErrorMostrador::Validacion(
            "La suma de largo de código y largo de valor no puede superar 10 dígitos.".to_string(),
        ));
    }
    if cfg.decimales_peso > 6 || cfg.decimales_precio > 6 {
        return Err(ErrorMostrador::Validacion(
            "Los decimales de peso y precio deben estar entre 0 y 6.".to_string(),
        ));
    }

    conn.execute(
        "INSERT INTO balanza_config
            (id, habilitada, prefijo_peso, prefijo_precio, largo_codigo, largo_valor,
             decimales_peso, decimales_precio, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
            habilitada = excluded.habilitada,
            prefijo_peso = excluded.prefijo_peso,
            prefijo_precio = excluded.prefijo_precio,
            largo_codigo = excluded.largo_codigo,
            largo_valor = excluded.largo_valor,
            decimales_peso = excluded.decimales_peso,
            decimales_precio = excluded.decimales_precio,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.habilitada),
            p_peso,
            p_precio,
            i64::try_from(cfg.largo_codigo).unwrap_or(5),
            i64::try_from(cfg.largo_valor).unwrap_or(5),
            i64::from(cfg.decimales_peso),
            i64::from(cfg.decimales_precio),
            ahora_local_iso(),
        ],
    )?;

    obtener_config_balanza(conn)
}
