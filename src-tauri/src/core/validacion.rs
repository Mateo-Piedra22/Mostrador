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

/// Prefijos oficiales admitidos por ARCA/AFIP para CUIT/CUIL.
const PREFIJOS_CUIT_VALIDOS: &[&str] =
    &["20", "23", "24", "27", "30", "33", "34", "50", "51", "55"];

/// Valida un CUIT o CUIL argentino mediante algoritmo Módulo 11 (ARCA/AFIP) y prefijos válidos.
///
/// Rechaza prefijos inexistentes (ej. `00`) y el caso inválido `resto == 1` sobre `20/27/30`
/// (en ARCA se reasigna al prefijo `23/33` con dígito `9` o `4`).
/// Devuelve el CUIT normalizado en formato `XX-XXXXXXXX-X`.
pub fn validar_cuit_argentino(raw: &str) -> Result<String, ErrorMostrador> {
    let digitos: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digitos.len() != 11 {
        return Err(ErrorMostrador::Validacion(
            "CUIT/CUIL inválido: debe contener exactamente 11 dígitos.".to_string(),
        ));
    }
    let prefijo = &digitos[0..2];
    if !PREFIJOS_CUIT_VALIDOS.contains(&prefijo) {
        return Err(ErrorMostrador::Validacion(format!(
            "CUIT/CUIL inválido: prefijo '{prefijo}' no reconocido por ARCA."
        )));
    }
    let pesos = [5_u32, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    let nums: Vec<u32> = digitos.bytes().map(|b| u32::from(b - b'0')).collect();
    let suma: u32 = pesos.iter().zip(nums.iter()).map(|(p, n)| p * n).sum();
    let resto = suma % 11;
    let verificador = match resto {
        0 => 0,
        1 => {
            if matches!(prefijo, "20" | "27" | "30") {
                return Err(ErrorMostrador::Validacion(
                    "CUIT/CUIL inválido: para resto 1 ARCA reasigna el prefijo a 23 o 33."
                        .to_string(),
                ));
            }
            9
        }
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

/// Valida un CBU (bancario) o CVU (billetera/PSP) argentino con doble dígito verificador BCRA.
///
/// Devuelve `("cbu" | "cvu", dígitos_22)`.
pub fn validar_cbu_cvu(raw: &str) -> Result<(&'static str, String), ErrorMostrador> {
    let digitos: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digitos.len() != 22 {
        return Err(ErrorMostrador::Validacion(
            "CBU/CVU inválido: debe contener exactamente 22 dígitos.".to_string(),
        ));
    }
    let nums: Vec<u32> = digitos.bytes().map(|b| u32::from(b - b'0')).collect();
    // Bloque 1: 7 dígitos + DV en posición 7 (ponderaciones 7,1,3,9,7,1,3)
    let pesos_b1 = [7_u32, 1, 3, 9, 7, 1, 3];
    let suma_b1: u32 = pesos_b1.iter().zip(&nums[0..7]).map(|(p, n)| p * n).sum();
    let dv1 = (10 - (suma_b1 % 10)) % 10;
    if nums[7] != dv1 {
        return Err(ErrorMostrador::Validacion(
            "CBU/CVU inválido: el primer dígito verificador no coincide.".to_string(),
        ));
    }
    // Bloque 2: 13 dígitos + DV en posición 21 (ponderaciones 3,9,7,1,3,9,7,1,3,9,7,1,3)
    let pesos_b2 = [3_u32, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
    let suma_b2: u32 = pesos_b2.iter().zip(&nums[8..21]).map(|(p, n)| p * n).sum();
    let dv2 = (10 - (suma_b2 % 10)) % 10;
    if nums[21] != dv2 {
        return Err(ErrorMostrador::Validacion(
            "CBU/CVU inválido: el segundo dígito verificador no coincide.".to_string(),
        ));
    }
    let tipo = if digitos.starts_with("000") {
        "cvu"
    } else {
        "cbu"
    };
    Ok((tipo, digitos))
}

/// Valida un DNI argentino (7 u 8 dígitos numéricos, admite puntos separadores).
pub fn validar_dni_argentino(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() || !limpio.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return Err(ErrorMostrador::Validacion(
            "DNI inválido: ingresá solo dígitos (entre 7 y 8).".to_string(),
        ));
    }
    let digitos: String = limpio.chars().filter(char::is_ascii_digit).collect();
    if !(7..=8).contains(&digitos.len()) {
        return Err(ErrorMostrador::Validacion(
            "DNI inválido: debe contener 7 u 8 dígitos.".to_string(),
        ));
    }
    Ok(digitos)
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
        .map(|(i, n)| if i.is_multiple_of(2) { *n } else { *n * 3 })
        .sum();
    let verificador = (10 - (suma % 10)) % 10;
    if nums[12] != verificador {
        return Err(ErrorMostrador::Validacion(
            "EAN-13 inválido: el dígito verificador no coincide.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Valida un código de barras EAN-8 verificando longitud exacta y dígito verificador GS1.
pub fn validar_ean8(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.len() != 8 || !limpio.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ErrorMostrador::Validacion(
            "EAN-8 inválido: debe contener exactamente 8 dígitos numéricos.".to_string(),
        ));
    }
    let nums: Vec<u32> = limpio.bytes().map(|b| u32::from(b - b'0')).collect();
    let suma: u32 = nums[..7]
        .iter()
        .enumerate()
        .map(|(i, n)| if i.is_multiple_of(2) { *n * 3 } else { *n })
        .sum();
    let verificador = (10 - (suma % 10)) % 10;
    if nums[7] != verificador {
        return Err(ErrorMostrador::Validacion(
            "EAN-8 inválido: el dígito verificador no coincide.".to_string(),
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

/// Valida un correo electrónico opcional (reglas ASCII, sin puntos consecutivos y dominio válido).
pub fn validar_email(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Ok(String::new());
    }
    let invalido = || ErrorMostrador::Validacion("Correo electrónico inválido.".to_string());
    if limpio.len() > 120 || !limpio.is_ascii() || limpio.chars().any(char::is_whitespace) {
        return Err(invalido());
    }
    let Some((usuario, dominio)) = limpio.split_once('@') else {
        return Err(invalido());
    };
    if usuario.is_empty()
        || usuario.len() > 64
        || usuario.starts_with('.')
        || usuario.ends_with('.')
        || usuario.contains("..")
        || !usuario
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'%' | b'+' | b'-'))
    {
        return Err(invalido());
    }
    if dominio.is_empty() || dominio.contains('@') || dominio.contains("..") {
        return Err(invalido());
    }
    let etiquetas: Vec<&str> = dominio.split('.').collect();
    if etiquetas.len() < 2 {
        return Err(invalido());
    }
    for etiqueta in &etiquetas {
        if etiqueta.is_empty()
            || etiqueta.len() > 63
            || etiqueta.starts_with('-')
            || etiqueta.ends_with('-')
            || !etiqueta
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(invalido());
        }
    }
    let tld = etiquetas.last().copied().unwrap_or("");
    if tld.len() < 2 || !tld.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(invalido());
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

/// Valida un PIN nuevo al crear/editar usuarios: además del formato, rechaza PINs triviales
/// (dígitos repetidos o secuencias consecutivas como `"1234"` o `"0000"`). No se usa al iniciar sesión
/// para no romper usuarios existentes creados antes de este endurecimiento.
pub fn validar_pin_nuevo(raw: &str) -> Result<String, ErrorMostrador> {
    let limpio = validar_pin(raw)?;
    let bytes = limpio.as_bytes();
    let todos_iguales = bytes.windows(2).all(|w| w[0] == w[1]);
    let secuencial_asc = bytes.windows(2).all(|w| w[1] == w[0].wrapping_add(1));
    let secuencial_desc = bytes.windows(2).all(|w| w[1].wrapping_add(1) == w[0]);
    if todos_iguales || secuencial_asc || secuencial_desc {
        return Err(ErrorMostrador::Validacion(
            "El PIN es demasiado fácil de adivinar (dígitos repetidos o consecutivos). Elegí otro."
                .to_string(),
        ));
    }
    Ok(limpio)
}

#[cfg(test)]
mod tests {
    use super::*;

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn valida_cuit_argentino_modulo_11() -> TestRes {
        assert_eq!(validar_cuit_argentino("20111111112")?, "20-11111111-2");
        assert!(validar_cuit_argentino("30-71122334-5").is_err());
        assert_eq!(validar_cuit_argentino("20-11111111-2")?, "20-11111111-2");
        assert!(validar_cuit_argentino("20-11111111-9").is_err());
        assert!(validar_cuit_argentino("123").is_err());
        Ok(())
    }

    #[test]
    fn valida_ean13_gs1() -> TestRes {
        assert_eq!(validar_ean13("7790895000997")?, "7790895000997");
        assert!(validar_ean13("7790895000998").is_err());
        assert!(validar_ean13("77908950009").is_err());
        Ok(())
    }

    #[test]
    fn valida_telefono_email_sku_pin() -> TestRes {
        assert_eq!(validar_telefono("")?, "");
        assert_eq!(validar_telefono("+54 11 5555-0100")?, "+54 11 5555-0100");
        assert!(validar_telefono("------").is_err());
        assert!(validar_telefono("11.5555.0100").is_err());

        assert_eq!(validar_email("ventas@local.com.ar")?, "ventas@local.com.ar");
        assert!(validar_email("mal@").is_err());
        assert!(validar_email("sin-arroba.com").is_err());

        assert_eq!(validar_sku("FER-012/A")?, "FER-012/A");
        assert!(validar_sku("mal sku").is_err());

        assert_eq!(validar_pin("1234")?, "1234");
        assert!(validar_pin("123").is_err());
        assert!(validar_pin("12ab").is_err());
        Ok(())
    }

    #[test]
    fn cumple_vectores_paridad_ssot_validacion() -> TestRes {
        let raw = include_str!("../../../fixtures/vectores_paridad.json");
        let doc: serde_json::Value = serde_json::from_str(raw)?;
        let v = &doc["validacion"];

        for caso in v["validar_cuit_argentino"]
            .as_array()
            .ok_or("falta array")?
        {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            let got = validar_cuit_argentino(ent).ok();
            assert_eq!(
                got.as_deref(),
                caso["esperado"].as_str(),
                "validar_cuit_argentino({ent})"
            );
        }
        for caso in v["validar_cbu_cvu"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            let got = validar_cbu_cvu(ent).ok().map(|(t, _)| t);
            assert_eq!(
                got,
                caso["esperado_tipo"].as_str(),
                "validar_cbu_cvu({ent})"
            );
        }
        for caso in v["validar_dni_argentino"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            let got = validar_dni_argentino(ent).ok();
            assert_eq!(
                got.as_deref(),
                caso["esperado"].as_str(),
                "validar_dni_argentino({ent})"
            );
        }
        for caso in v["validar_ean13"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_ean13(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_ean13({ent})"
            );
        }
        for caso in v["validar_ean8"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_ean8(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_ean8({ent})"
            );
        }
        for caso in v["validar_telefono"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_telefono(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_telefono({ent})"
            );
        }
        for caso in v["validar_email"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_email(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_email({ent})"
            );
        }
        for caso in v["validar_sku"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_sku(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_sku({ent})"
            );
        }
        for caso in v["validar_pin"].as_array().ok_or("falta array")? {
            let ent = caso["entrada"].as_str().ok_or("falta entrada")?;
            assert_eq!(
                validar_pin(ent).is_ok(),
                caso["esperado"].as_bool().ok_or("falta esperado")?,
                "validar_pin({ent})"
            );
        }
        Ok(())
    }
}
