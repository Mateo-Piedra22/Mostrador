//! Generador vectorial SVG y geometría JSON declarativa de etiquetas EAN-13 y Code 128B.

use serde::{Deserialize, Serialize};

use crate::core::validacion::validar_ean13;
use crate::error::ErrorMostrador;

/// Rectángulo negro individual de un código de barras (para renderizado declarativo en JSX sin XSS).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BarraSvg {
    /// Posición horizontal `x`.
    pub x: u32,
    /// Posición vertical `y`.
    pub y: u32,
    /// Ancho de la barra.
    pub width: u32,
    /// Alto de la barra.
    pub height: u32,
}

/// Geometría estructurada de una etiqueta de código de barras (segura para React JSX).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GeometriaEtiqueta {
    /// Formato (`"ean13"` o `"code128"`).
    pub formato: String,
    /// Código final mostrado (incluye dígito verificador calculado en EAN-13 de 12 dígitos).
    pub codigo_mostrado: String,
    /// Ancho total del `viewBox`.
    pub width: u32,
    /// Alto total del `viewBox`.
    pub height: u32,
    /// Barras negras que componen el código.
    pub bars: Vec<BarraSvg>,
    /// Texto legible impreso debajo.
    pub text: String,
    /// Coordenada `x` del texto centrado.
    pub text_x: u32,
    /// Coordenada `y` de la línea base del texto.
    pub text_y: u32,
    /// Tamaño de fuente en unidades SVG.
    pub font_size: u32,
    /// Etiqueta accesible `aria-label`.
    pub aria_label: String,
}

/// Escapa caracteres especiales XML/HTML (incluyendo comillas dobles y simples).
fn escapar_xml(texto: &str) -> String {
    texto
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

const EAN_L: [&str; 10] = [
    "0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011",
    "0110111", "0001011",
];
const EAN_G: [&str; 10] = [
    "0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001",
    "0001001", "0010111",
];
const EAN_R: [&str; 10] = [
    "1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100",
    "1001000", "1110100",
];
const EAN_PARIDAD: [&str; 10] = [
    "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL",
    "LGGLGL",
];

// Patrones de ancho para Code 128 (valores 0..=106, incluyendo Start B = 104 y Stop = 106).
const CODE128_PATRONES: &[&str] = &[
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212",
    "221213", "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221",
    "223211", "221132", "221231", "213212", "223112", "312131", "311222", "321122", "321221",
    "312212", "322112", "322211", "212123", "212321", "232121", "111323", "131123", "131321",
    "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131",
    "113123", "113321", "133121", "313121", "211331", "231131", "213113", "213311", "213131",
    "311123", "311321", "331121", "312113", "312311", "332111", "314111", "221411", "431111",
    "111224", "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
    "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", "111242",
    "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311",
    "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

/// Calcula el dígito verificador EAN-13 para una cadena de 12 dígitos.
#[must_use]
pub fn calcular_dv_ean13(doce_digitos: &str) -> Option<char> {
    if doce_digitos.len() != 12 || !doce_digitos.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let suma: u32 = doce_digitos
        .bytes()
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
    char::from_digit(dv, 10)
}

/// Genera la geometría estructurada de un código de barras EAN-13 (valida DV si recibe 13 dígitos).
pub fn generar_geometria_ean13(codigo: &str) -> Result<GeometriaEtiqueta, ErrorMostrador> {
    let limpio = codigo.trim();
    let ean13 = if limpio.len() == 12 {
        let dv = calcular_dv_ean13(limpio).ok_or_else(|| {
            ErrorMostrador::Validacion("El código EAN-13 debe contener solo dígitos.".to_string())
        })?;
        format!("{limpio}{dv}")
    } else if limpio.len() == 13 && limpio.bytes().all(|b| b.is_ascii_digit()) {
        validar_ean13(limpio)?
    } else {
        return Err(ErrorMostrador::Validacion(
            "El código EAN-13 debe tener 12 o 13 dígitos numéricos.".to_string(),
        ));
    };

    let bytes = ean13.as_bytes();
    let primero = usize::from(bytes[0] - b'0');
    let paridad = EAN_PARIDAD[primero];
    let mut bits = String::with_capacity(95);
    bits.push_str("101");
    for (idx, p) in paridad.bytes().enumerate() {
        let d = usize::from(bytes[1 + idx] - b'0');
        bits.push_str(if p == b'L' { EAN_L[d] } else { EAN_G[d] });
    }
    bits.push_str("01010");
    for &b in &bytes[7..13] {
        let d = usize::from(b - b'0');
        bits.push_str(EAN_R[d]);
    }
    bits.push_str("101");

    let mut bars = Vec::new();
    for (i, bit) in bits.bytes().enumerate() {
        if bit == b'1' {
            let x = 10 + u32::try_from(i).unwrap_or(0) * 2;
            bars.push(BarraSvg {
                x,
                y: 4,
                width: 2,
                height: 46,
            });
        }
    }

    Ok(GeometriaEtiqueta {
        formato: "ean13".to_string(),
        codigo_mostrado: ean13.clone(),
        width: 210,
        height: 68,
        bars,
        text: ean13.clone(),
        text_x: 105,
        text_y: 63,
        font_size: 12,
        aria_label: format!("EAN-13 {ean13}"),
    })
}

/// Genera un SVG vectorial de código de barras EAN-13 (acepta 12 o 13 dígitos válidos).
pub fn generar_svg_ean13(codigo: &str) -> Result<String, ErrorMostrador> {
    let g = generar_geometria_ean13(codigo)?;
    let mut rects = String::new();
    for b in &g.bars {
        rects.push_str(&format!(
            "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>",
            b.x, b.y, b.width, b.height
        ));
    }
    let aria_esc = escapar_xml(&g.aria_label);
    let txt_esc = escapar_xml(&g.text);
    Ok(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {} {}\" width=\"{}\" height=\"{}\" role=\"img\" aria-label=\"{aria_esc}\"><rect width=\"{}\" height=\"{}\" fill=\"#ffffff\"/><g fill=\"#000000\">{rects}</g><text x=\"{}\" y=\"{}\" font-family=\"monospace\" font-size=\"{}\" text-anchor=\"middle\" fill=\"#000000\">{txt_esc}</text></svg>",
        g.width, g.height, g.width, g.height, g.width, g.height, g.text_x, g.text_y, g.font_size
    ))
}

/// Genera la geometría estructurada de un código de barras Code 128B para renderizado declarativo JSX.
pub fn generar_geometria_code128(texto: &str) -> Result<GeometriaEtiqueta, ErrorMostrador> {
    let limpio = texto.trim();
    if limpio.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El código Code 128 no puede estar vacío.".to_string(),
        ));
    }
    let mut valores = vec![104_usize]; // Start B
    let mut checksum = 104_usize;
    for (i, b) in limpio.bytes().enumerate() {
        if !(32..=126).contains(&b) {
            return Err(ErrorMostrador::Validacion(
                "Code 128B solo admite caracteres ASCII imprimibles.".to_string(),
            ));
        }
        let v = usize::from(b - 32);
        valores.push(v);
        checksum += v * (i + 1);
    }
    valores.push(checksum % 103);
    valores.push(106); // Stop

    let mut bars = Vec::new();
    let mut x = 10_u32;
    for v in valores {
        let pat = CODE128_PATRONES[v];
        for (j, ch) in pat.bytes().enumerate() {
            let w = u32::from(ch - b'0') * 2;
            if j.is_multiple_of(2) {
                bars.push(BarraSvg {
                    x,
                    y: 4,
                    width: w,
                    height: 44,
                });
            }
            x += w;
        }
    }
    let width = x + 10;
    Ok(GeometriaEtiqueta {
        formato: "code128".to_string(),
        codigo_mostrado: limpio.to_string(),
        width,
        height: 64,
        bars,
        text: limpio.to_string(),
        text_x: width / 2,
        text_y: 60,
        font_size: 11,
        aria_label: format!("Code 128 {limpio}"),
    })
}

/// Genera un SVG vectorial de código de barras Code 128B con escapado XML completo.
pub fn generar_svg_code128(texto: &str) -> Result<String, ErrorMostrador> {
    let g = generar_geometria_code128(texto)?;
    let mut rects = String::new();
    for b in &g.bars {
        rects.push_str(&format!(
            "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>",
            b.x, b.y, b.width, b.height
        ));
    }
    let aria_esc = escapar_xml(&g.aria_label);
    let txt_esc = escapar_xml(&g.text);
    Ok(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {} {}\" width=\"{}\" height=\"{}\" role=\"img\" aria-label=\"{aria_esc}\"><rect width=\"{}\" height=\"{}\" fill=\"#ffffff\"/><g fill=\"#000000\">{rects}</g><text x=\"{}\" y=\"{}\" font-family=\"monospace\" font-size=\"{}\" text-anchor=\"middle\" fill=\"#000000\">{txt_esc}</text></svg>",
        g.width, g.height, g.width, g.height, g.width, g.height, g.text_x, g.text_y, g.font_size
    ))
}
