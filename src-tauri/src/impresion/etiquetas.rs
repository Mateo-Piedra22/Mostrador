//! Generador vectorial SVG de etiquetas EAN-13 y Code 128B para impresión selectiva.

use crate::error::ErrorMostrador;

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

/// Genera un SVG vectorial de código de barras EAN-13 (acepta 12 o 13 dígitos).
pub fn generar_svg_ean13(codigo: &str) -> Result<String, ErrorMostrador> {
    let limpio = codigo.trim();
    let ean13 = if limpio.len() == 12 {
        let dv = calcular_dv_ean13(limpio).ok_or_else(|| {
            ErrorMostrador::Validacion("El código EAN-13 debe contener solo dígitos.".to_string())
        })?;
        format!("{limpio}{dv}")
    } else if limpio.len() == 13 && limpio.bytes().all(|b| b.is_ascii_digit()) {
        limpio.to_string()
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

    let mut rects = String::new();
    for (i, bit) in bits.bytes().enumerate() {
        if bit == b'1' {
            let x = 10 + i * 2;
            rects.push_str(&format!(
                "<rect x=\"{x}\" y=\"4\" width=\"2\" height=\"46\"/>"
            ));
        }
    }

    Ok(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 210 68\" width=\"210\" height=\"68\" role=\"img\" aria-label=\"EAN-13 {ean13}\"><rect width=\"210\" height=\"68\" fill=\"#ffffff\"/><g fill=\"#000000\">{rects}</g><text x=\"105\" y=\"63\" font-family=\"monospace\" font-size=\"12\" text-anchor=\"middle\" fill=\"#000000\">{ean13}</text></svg>"
    ))
}

/// Genera un SVG vectorial de código de barras Code 128B para SKUs alfanuméricos ASCII imprimibles.
pub fn generar_svg_code128(texto: &str) -> Result<String, ErrorMostrador> {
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

    let mut rects = String::new();
    let mut x = 10_usize;
    for v in valores {
        let pat = CODE128_PATRONES[v];
        for (j, ch) in pat.bytes().enumerate() {
            let w = usize::from(ch - b'0') * 2;
            if j % 2 == 0 {
                rects.push_str(&format!(
                    "<rect x=\"{x}\" y=\"4\" width=\"{w}\" height=\"44\"/>"
                ));
            }
            x += w;
        }
    }
    let ancho_total = x + 10;
    let texto_esc = limpio
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let cx = ancho_total / 2;

    Ok(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {ancho_total} 64\" width=\"{ancho_total}\" height=\"64\" role=\"img\" aria-label=\"Code 128 {texto_esc}\"><rect width=\"{ancho_total}\" height=\"64\" fill=\"#ffffff\"/><g fill=\"#000000\">{rects}</g><text x=\"{cx}\" y=\"60\" font-family=\"monospace\" font-size=\"11\" text-anchor=\"middle\" fill=\"#000000\">{texto_esc}</text></svg>"
    ))
}
