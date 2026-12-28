//! Validaciones de dominio compartidas entre backend Rust y frontend TypeScript.

use crate::error::ErrorMostrador;

/// Recorta espacios y valida que el texto no esté vacío ni supere `max_chars`.
pub fn validar_texto_obligatorio(
    raw: &str,
    etiqueta: &str,
    max_chars: usize,
) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Err(ErrorMostrador::Validacion(format!(
            "{etiqueta}: es obligatorio."
        )));
    }
    if limpio.chars().count() > max_chars {
        return Err(ErrorMostrador::Validacion(format!(
            "{etiqueta}: no puede superar {max_chars} caracteres."
        )));
    }
    Ok(limpio.to_string())
}

/// Valida un SKU interno (1..40 caracteres alfanuméricos, punto, guion, barra o guion bajo).
pub fn validar_sku(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = validar_texto_obligatorio(raw, "SKU", 40)?;
    let ok = limpio
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '/'));
    if !ok {
        return Err(ErrorMostrador::Validacion(
            "SKU: use solo letras, números, punto, guion, barra o guion bajo.".to_string(),
        ));
    }
    Ok(limpio)
}

/// Valida un CUIT o CUIL argentino mediante el algoritmo oficial Módulo 11 (ARCA/AFIP).
///
/// Devuelve el CUIT normalizado en formato `XX-XXXXXXXX-X`.
pub fn validar_cuit_argentino(raw: &str) -> Result<String, ErrorMostrador> {
    let digitos: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digitos.len() != 11 {
        return Err(ErrorMostrador::Validacion(
            "CUIT/CUIL inválido: debe contener exactamente 11 dígitos.".to_string(),
        ));
    }
    let pesos = [5_u32, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    let nums: Vec<u32> = digitos.bytes().map(|b| u32::from(b - b'0')).collect();
    let suma: u32 = pesos.iter().zip(nums.iter()).map(|(p, n)| p * n).sum();
    let resto = suma % 11;
    let verificador = match resto {
        0 => 0,
        1 => 9,
        r => 11 - r,
    };
    if nums[10] != verificador {
        return Err(ErrorMostrador::Validacion(
            "CUIT/CUIL inválido: el dígito verificador no coincide.".to_string(),
        ));
    }
    Ok(format!(
        "{}-{}-{}",
        &digitos[0..2],
        &digitos[2..10],
        &digitos[10..11]
    ))
}

/// Valida un código de barras EAN-13 verificando longitud exacta y dígito verificador GS1.
pub fn validar_ean13(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.len() != 13 || !limpio.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ErrorMostrador::Validacion(
            "EAN-13 inválido: debe contener exactamente 13 dígitos numéricos.".to_string(),
        ));
    }
    let nums: Vec<u32> = limpio.bytes().map(|b| u32::from(b - b'0')).collect();
    let suma: u32 = nums[..12]
        .iter()
        .enumerate()
        .map(|(i, n)| if i % 2 == 0 { *n } else { *n * 3 })
        .sum();
    let verificador = (10 - (suma % 10)) % 10;
    if nums[12] != verificador {
        return Err(ErrorMostrador::Validacion(
            "EAN-13 inválido: el dígito verificador no coincide.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Valida un teléfono opcional (mínimo 6 dígitos reales, máximo 30 caracteres permitidos).
pub fn validar_telefono(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Ok(String::new());
    }
    if limpio.len() > 30 {
        return Err(ErrorMostrador::Validacion(
            "Teléfono: no puede superar 30 caracteres.".to_string(),
        ));
    }
    let chars_ok = limpio
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, ' ' | '+' | '-' | '(' | ')'));
    let cant_digitos = limpio.bytes().filter(u8::is_ascii_digit).count();
    if !chars_ok || !(6..=20).contains(&cant_digitos) {
        return Err(ErrorMostrador::Validacion(
            "Teléfono inválido: ingrese entre 6 y 20 dígitos (solo +, -, paréntesis y espacios)."
                .to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Valida un correo electrónico opcional.
pub fn validar_email(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Ok(String::new());
    }
    if limpio.len() > 120 || limpio.chars().any(char::is_whitespace) {
        return Err(ErrorMostrador::Validacion(
            "Correo electrónico inválido.".to_string(),
        ));
    }
    let Some((usuario, dominio)) = limpio.split_once('@') else {
        return Err(ErrorMostrador::Validacion(
            "Correo electrónico inválido.".to_string(),
        ));
    };
    if usuario.is_empty()
        || dominio.is_empty()
        || dominio.contains('@')
        || !dominio.contains('.')
        || dominio.starts_with('.')
        || dominio.ends_with('.')
    {
        return Err(ErrorMostrador::Validacion(
            "Correo electrónico inválido.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Valida un PIN de acceso (estrictamente entre 4 y 12 dígitos numéricos).
pub fn validar_pin(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if !(4..=12).contains(&limpio.len()) || !limpio.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ErrorMostrador::Validacion(
            "El PIN debe contener entre 4 y 12 dígitos numéricos.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn valida_cuit_argentino_modulo_11() {
        assert_eq!(
            validar_cuit_argentino("20111111112").unwrap(),
            "20-11111111-2"
        );
        assert!(validar_cuit_argentino("30-71122334-5").is_err());
        assert_eq!(
            validar_cuit_argentino("20-11111111-2").unwrap(),
            "20-11111111-2"
        );
        assert!(validar_cuit_argentino("20-11111111-9").is_err());
        assert!(validar_cuit_argentino("123").is_err());
    }

    #[test]
    fn valida_ean13_gs1() {
        assert_eq!(validar_ean13("7790895000997").unwrap(), "7790895000997");
        assert!(validar_ean13("7790895000998").is_err());
        assert!(validar_ean13("77908950009").is_err());
    }

    #[test]
    fn valida_telefono_email_sku_pin() {
        assert_eq!(validar_telefono("").unwrap(), "");
        assert_eq!(
            validar_telefono("+54 11 5555-0100").unwrap(),
            "+54 11 5555-0100"
        );
        assert!(validar_telefono("------").is_err());
        assert!(validar_telefono("11.5555.0100").is_err());

        assert_eq!(
            validar_email("ventas@local.com.ar").unwrap(),
            "ventas@local.com.ar"
        );
        assert!(validar_email("mal@").is_err());
        assert!(validar_email("sin-arroba.com").is_err());

        assert_eq!(validar_sku("FER-012/A").unwrap(), "FER-012/A");
        assert!(validar_sku("mal sku").is_err());

        assert_eq!(validar_pin("1234").unwrap(), "1234");
        assert!(validar_pin("123").is_err());
        assert!(validar_pin("12ab").is_err());
    }
}
