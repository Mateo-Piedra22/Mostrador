//! Parseo interno de CSV: delimitador, campos, importes `es-AR` y fila cruda.

use std::collections::HashMap;

use crate::core::validacion::{validar_ean13, validar_ean8, validar_sku};

use super::*;

pub(super) fn detectar_delimitador(linea_header: &str) -> char {
    let punto_coma = linea_header.matches(';').count();
    let coma = linea_header.matches(',').count();
    if punto_coma >= coma && punto_coma > 0 {
        ';'
    } else if coma > 0 {
        ','
    } else {
        ';'
    }
}

pub(super) fn parsear_linea_csv(linea: &str, delim: char) -> Vec<String> {
    let mut campos = Vec::new();
    let mut actual = String::new();
    let mut en_comillas = false;
    let mut chars = linea.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            if en_comillas && chars.peek() == Some(&'"') {
                actual.push('"');
                chars.next();
            } else {
                en_comillas = !en_comillas;
            }
        } else if c == delim && !en_comillas {
            campos.push(actual.trim().to_string());
            actual.clear();
        } else {
            actual.push(c);
        }
    }
    campos.push(actual.trim().to_string());
    campos
}

/// Parsea un importe monetario desde CSV usando el parser oficial `core::dinero::parsear_centavos_es`.
///
/// Acepta `"1.234.567"`, `"1.234,50"`, `"1234,50"`, `"$ 1.234,50"`. Rechaza importes
/// negativos y formatos ambiguos como `"1234.500"` (nunca corrompe 1000×).
pub(super) fn parsear_centavos_csv(raw: &str) -> Option<i64> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Some(0);
    }
    crate::core::dinero::parsear_centavos_es(limpio)
        .ok()
        .map(|c| c.0)
}

/// Parsea una cantidad/stock desde CSV reutilizando `core::dinero::parsear_milesimas`.
/// Admite valores negativos para stock heredado.
pub(super) fn parsear_milesimas_csv(raw: &str) -> Option<i64> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Some(0);
    }
    let (neg, sin_signo) = if let Some(rest) = limpio.strip_prefix('-') {
        (true, rest.trim())
    } else if let Some(rest) = limpio.strip_prefix('+') {
        (false, rest.trim())
    } else {
        (false, limpio)
    };
    let val = crate::core::dinero::parsear_milesimas(sin_signo, true)
        .ok()
        .map(|m| m.0)?;
    Some(if neg { -val } else { val })
}

pub(super) struct FilaParseada {
    pub(super) linea: usize,
    pub(super) sku: String,
    pub(super) nombre: String,
    pub(super) categoria: String,
    pub(super) marca: String,
    pub(super) codigo_barras: String,
    pub(super) precio_centavos: i64,
    pub(super) costo_centavos: i64,
    pub(super) tiene_costo: bool,
    pub(super) stock_milli: i64,
    pub(super) iva_bps: i64,
}

pub(super) fn mapear_columnas(headers: &[String]) -> HashMap<String, usize> {
    let mut mapa = HashMap::new();
    for (i, h) in headers.iter().enumerate() {
        let k = h
            .trim()
            .trim_start_matches(BOM_UTF8)
            .to_lowercase()
            .replace(['á', 'à'], "a")
            .replace(['é', 'è'], "e")
            .replace(['í', 'ì'], "i")
            .replace(['ó', 'ò'], "o")
            .replace(['ú', 'ù'], "u")
            .replace([' ', '-'], "_");
        let canon = match k.as_str() {
            "sku" | "codigo_interno" => "sku",
            "nombre" | "producto" | "descripcion" => "nombre",
            "categoria" | "rubro" => "categoria",
            "marca" => "marca",
            "codigo_barras" | "cod_barras" | "ean" | "ean13" | "barcode" => "codigo_barras",
            "precio" | "precio_venta" | "pvp" => "precio",
            "costo" | "precio_costo" => "costo",
            "stock" | "cantidad" => "stock",
            "iva" | "alicuota_iva" | "iva_pct" => "iva",
            _ => continue,
        };
        mapa.entry(canon.to_string()).or_insert(i);
    }
    mapa
}

pub(super) fn obtener_campo<'a>(
    cols: &'a [String],
    mapa: &HashMap<String, usize>,
    clave: &str,
) -> &'a str {
    mapa.get(clave)
        .and_then(|idx| cols.get(*idx))
        .map(String::as_str)
        .unwrap_or("")
        .trim()
}

pub(super) fn parsear_documento(
    contenido_csv: &str,
) -> Result<(char, Vec<FilaParseada>, Vec<ErrorFilaCsv>), ErrorMostrador> {
    if contenido_csv.len() > MAX_BYTES_CSV {
        return Err(ErrorMostrador::Validacion(
            "El archivo CSV supera el tamaño máximo permitido (10 MB).".to_string(),
        ));
    }
    let sin_bom = contenido_csv
        .strip_prefix(BOM_UTF8)
        .unwrap_or(contenido_csv);
    let mut lineas = sin_bom.lines().enumerate();
    let Some((_, header_raw)) = lineas.find(|(_, l)| !l.trim().is_empty()) else {
        return Err(ErrorMostrador::Validacion(
            "El archivo CSV está vacío.".to_string(),
        ));
    };
    let delim = detectar_delimitador(header_raw);
    let headers = parsear_linea_csv(header_raw, delim);
    let mapa = mapear_columnas(&headers);
    if !mapa.contains_key("nombre") {
        return Err(ErrorMostrador::Validacion(
            "El encabezado CSV debe incluir al menos la columna 'nombre'.".to_string(),
        ));
    }

    let mut filas = Vec::new();
    let mut errores = Vec::new();
    let mut filas_datos = 0_usize;

    for (idx, linea_raw) in lineas {
        let num_linea = idx + 1;
        if linea_raw.trim().is_empty() {
            continue;
        }
        filas_datos += 1;
        if filas_datos > MAX_LINEAS_CSV {
            return Err(ErrorMostrador::Validacion(format!(
                "El archivo CSV supera el máximo permitido de {MAX_LINEAS_CSV} líneas."
            )));
        }
        let cols = parsear_linea_csv(linea_raw, delim);
        let nombre = obtener_campo(&cols, &mapa, "nombre");
        if nombre.is_empty() {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: "El nombre del producto es obligatorio.".to_string(),
            });
            continue;
        }

        let sku_raw = obtener_campo(&cols, &mapa, "sku");
        let sku = if sku_raw.is_empty() {
            String::new()
        } else {
            match validar_sku(sku_raw) {
                Ok(v) => v,
                Err(e) => {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            }
        };

        let cb_raw = obtener_campo(&cols, &mapa, "codigo_barras");
        if !cb_raw.is_empty() && cb_raw.bytes().all(|b| b.is_ascii_digit()) {
            if cb_raw.len() == 13 && !cb_raw.starts_with('2') {
                if let Err(e) = validar_ean13(cb_raw) {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            } else if cb_raw.len() == 8 {
                if let Err(e) = validar_ean8(cb_raw) {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            }
        }

        let precio_raw = obtener_campo(&cols, &mapa, "precio");
        let Some(precio_centavos) = parsear_centavos_csv(precio_raw).filter(|p| *p >= 0) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Precio inválido: '{precio_raw}'."),
            });
            continue;
        };

        let costo_raw = obtener_campo(&cols, &mapa, "costo");
        let tiene_costo = !costo_raw.is_empty();
        let Some(costo_centavos) = parsear_centavos_csv(costo_raw).filter(|c| *c >= 0) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Costo inválido: '{costo_raw}'."),
            });
            continue;
        };

        let stock_raw = obtener_campo(&cols, &mapa, "stock");
        let Some(stock_milli) = parsear_milesimas_csv(stock_raw) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Stock inválido: '{stock_raw}'."),
            });
            continue;
        };

        let iva_raw = obtener_campo(&cols, &mapa, "iva");
        let iva_limpio = iva_raw.trim().trim_end_matches('%').trim();
        let iva_bps = if iva_limpio.is_empty() {
            2100
        } else {
            match parsear_centavos_csv(iva_limpio) {
                Some(v) if (0..=2700).contains(&v) => v,
                _ => {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: format!("Alícuota IVA inválida: '{iva_raw}'."),
                    });
                    continue;
                }
            }
        };

        filas.push(FilaParseada {
            linea: num_linea,
            sku,
            nombre: nombre.to_string(),
            categoria: obtener_campo(&cols, &mapa, "categoria").to_string(),
            marca: obtener_campo(&cols, &mapa, "marca").to_string(),
            codigo_barras: cb_raw.to_string(),
            precio_centavos,
            costo_centavos,
            tiene_costo,
            stock_milli,
            iva_bps,
        });
    }

    Ok((delim, filas, errores))
}
