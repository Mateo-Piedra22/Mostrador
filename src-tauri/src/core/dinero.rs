//! Aritmética monetaria, cuantitativa y fiscal exacta (sin coma flotante).
//!
//! Todos los importes se representan en centavos enteros ([`Centavos`]), las cantidades
//! en milésimas ([`Milesimas`], donde `1000` equivale a `1 u.` o `1 kg`) y los porcentajes
//! en puntos base ([`PuntosBase`], donde `10000 = 100%` y `1050 = 10,5%`).
//! Los cálculos intermedios usan `i128` y redondeo *half-up*.

use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Límite máximo de pesos enteros admitidos (evita desbordamientos en entradas humanas).
pub const MAX_PESOS_ENTEROS: i64 = 99_999_999_999;

/// Límite máximo en centavos enteros.
pub const MAX_CENTAVOS: i64 = MAX_PESOS_ENTEROS * 100;

/// Límite máximo de unidades enteras en una cantidad.
pub const MAX_CANTIDAD_ENTERA: i64 = 1_000_000;

/// Importe monetario expresado en centavos enteros (`100` = `1,00`).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default,
)]
pub struct Centavos(pub i64);

/// Cantidad expresada en milésimas (`1000` = `1,000`).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default,
)]
pub struct Milesimas(pub i64);

/// Porcentaje o alícuota expresada en puntos base (`100` = `1%`, `1050` = `10,5%`, `2100` = `21%`).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default,
)]
pub struct PuntosBase(pub u32);

impl PuntosBase {
    /// Crea un porcentaje acotado al rango `[0, 10000]` (0% a 100%).
    pub fn porcentaje(bps: u32) -> Result<Self, ErrorMostrador> {
        if bps > 10_000 {
            return Err(ErrorMostrador::Moneda(
                "El porcentaje debe estar entre 0% y 100%.".to_string(),
            ));
        }
        Ok(Self(bps))
    }

    /// Crea un margen o markup acotado al rango `[0, 100000]` (0% a 1000%).
    pub fn markup(bps: u32) -> Result<Self, ErrorMostrador> {
        if bps > 100_000 {
            return Err(ErrorMostrador::Moneda(
                "El margen debe estar entre 0% y 1000%.".to_string(),
            ));
        }
        Ok(Self(bps))
    }
}

fn solo_digitos_ascii(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn miles_con_puntos_valido(s: &str) -> bool {
    if s.is_empty() || s.starts_with('.') || s.ends_with('.') {
        return false;
    }
    for (i, parte) in s.split('.').enumerate() {
        if !solo_digitos_ascii(parte) {
            return false;
        }
        if i == 0 {
            if parte.is_empty() || parte.len() > 3 {
                return false;
            }
        } else if parte.len() != 3 {
            return false;
        }
    }
    true
}

fn quitar_simbolos_moneda(raw: &str) -> &str {
    let mut s = raw.trim();
    // Quitamos prefijos comunes de moneda sin restringir a un único símbolo.
    for prefijo in ["ARS", "USD", "EUR", "US$", "$", "€"] {
        if let Some(resto) = s.strip_prefix(prefijo) {
            s = resto.trim_start();
            break;
        }
    }
    s
}

/// Parsea un importe en formato rioplatense (`es-AR`) a [`Centavos`].
///
/// Reglas explícitas (compartidas 1:1 con `src/lib/dinero.ts`):
/// - Admite prefijos de moneda (`$`, `US$`, `€`, `ARS`, `USD`, `EUR`).
/// - Si contiene coma (`,`), la coma es separador decimal (1 o 2 dígitos) y los puntos son miles.
/// - Si no contiene coma y contiene un único punto:
///   - Con 1 o 2 dígitos a la derecha: decimal (`"12.5"` → `1250`).
///   - Con exactamente 3 dígitos a la derecha y 1..3 a la izquierda: miles (`"1.234"` → `123400`).
/// - Si contiene varios puntos, deben agrupar miles válidos (`"1.234.567"`).
/// - No admite números negativos.
pub fn parsear_centavos_es(entrada: &str) -> Result<Centavos, ErrorMostrador> {
    let texto = quitar_simbolos_moneda(entrada);
    if texto.is_empty() {
        return Err(ErrorMostrador::Moneda(
            "Ingrese un importe válido.".to_string(),
        ));
    }
    if texto.starts_with('-') {
        return Err(ErrorMostrador::Moneda(
            "El importe no puede ser negativo.".to_string(),
        ));
    }

    let (parte_entera, parte_frac): (String, &str) = if let Some((izq, der)) = texto.split_once(',')
    {
        if der.contains(',') || der.contains('.') {
            return Err(ErrorMostrador::Moneda(format!(
                "Importe inválido: '{entrada}'."
            )));
        }
        let ent = if izq.contains('.') {
            if !miles_con_puntos_valido(izq) {
                return Err(ErrorMostrador::Moneda(format!(
                    "Separador de miles inválido en '{entrada}'."
                )));
            }
            izq.replace('.', "")
        } else {
            izq.to_string()
        };
        (ent, der)
    } else if let Some((izq, der)) = texto.split_once('.') {
        if der.contains('.') {
            if !miles_con_puntos_valido(texto) {
                return Err(ErrorMostrador::Moneda(format!(
                    "Separador de miles inválido en '{entrada}'."
                )));
            }
            (texto.replace('.', ""), "")
        } else if der.len() <= 2 {
            (izq.to_string(), der)
        } else if der.len() == 3
            && !izq.is_empty()
            && izq.len() <= 3
            && solo_digitos_ascii(izq)
            && solo_digitos_ascii(der)
        {
            (format!("{izq}{der}"), "")
        } else {
            return Err(ErrorMostrador::Moneda(format!(
                "Importe inválido: '{entrada}'."
            )));
        }
    } else {
        (texto.to_string(), "")
    };

    let entero_norm = if parte_entera.is_empty() && !parte_frac.is_empty() {
        "0".to_string()
    } else {
        parte_entera
    };

    if !solo_digitos_ascii(&entero_norm) {
        return Err(ErrorMostrador::Moneda(format!(
            "Importe inválido: '{entrada}'."
        )));
    }
    if !parte_frac.is_empty() && (parte_frac.len() > 2 || !solo_digitos_ascii(parte_frac)) {
        return Err(ErrorMostrador::Moneda(format!(
            "El importe admite hasta 2 decimales: '{entrada}'."
        )));
    }

    let pesos: i64 = entero_norm.parse().map_err(|_| {
        ErrorMostrador::Moneda("El importe supera el máximo permitido.".to_string())
    })?;
    if pesos > MAX_PESOS_ENTEROS {
        return Err(ErrorMostrador::Moneda(format!(
            "El importe debe ser menor o igual a {MAX_PESOS_ENTEROS}."
        )));
    }

    let frac: i64 = match parte_frac.len() {
        0 => 0,
        1 => {
            parte_frac
                .parse::<i64>()
                .map_err(|_| ErrorMostrador::Moneda(format!("Decimales inválidos: '{entrada}'.")))?
                * 10
        }
        _ => parte_frac
            .parse::<i64>()
            .map_err(|_| ErrorMostrador::Moneda(format!("Decimales inválidos: '{entrada}'.")))?,
    };

    Ok(Centavos(pesos * 100 + frac))
}

/// Parsea una cantidad (hasta 3 decimales) a [`Milesimas`].
///
/// Reglas explícitas sin ambigüedad `1.000` (evita la corrupción 1000× del prototipo):
/// - Si contiene coma (`,`), la coma es decimal (1..3 dígitos) y los puntos agrupan miles.
/// - Si no contiene coma y contiene un único punto:
///   - Con 1 o 2 dígitos a la derecha: decimal (`"1.5"` → `1500`, `"0.25"` → `250`).
///   - Con exactamente 3 dígitos a la derecha:
///     - Si la parte entera es `"0"`: decimal (`"0.250"` → `250`).
///     - En cualquier otro caso: decimal de 3 cifras **NO** se adivina como miles cuando es
///       ambíguo; si el usuario escribe separador de miles debe ser `"1.000,0"` o sin punto `"1000"`.
///       Si hay múltiples puntos (`"1.000.000"`), se interpreta como miles.
pub fn parsear_milesimas(entrada: &str, permitir_cero: bool) -> Result<Milesimas, ErrorMostrador> {
    let texto = entrada.trim();
    if texto.is_empty() {
        return Err(ErrorMostrador::Moneda(
            "Ingrese una cantidad válida.".to_string(),
        ));
    }
    if texto.starts_with('-') {
        return Err(ErrorMostrador::Moneda(
            "La cantidad no puede ser negativa.".to_string(),
        ));
    }

    let (parte_entera, parte_frac): (String, &str) = if let Some((izq, der)) = texto.split_once(',')
    {
        if der.contains(',') || der.contains('.') {
            return Err(ErrorMostrador::Moneda(format!(
                "Cantidad inválida: '{entrada}'."
            )));
        }
        let ent = if izq.contains('.') {
            if !miles_con_puntos_valido(izq) {
                return Err(ErrorMostrador::Moneda(format!(
                    "Separador de miles inválido en '{entrada}'."
                )));
            }
            izq.replace('.', "")
        } else {
            izq.to_string()
        };
        (ent, der)
    } else if let Some((izq, der)) = texto.split_once('.') {
        if der.contains('.') {
            if !miles_con_puntos_valido(texto) {
                return Err(ErrorMostrador::Moneda(format!(
                    "Separador de miles inválido en '{entrada}'."
                )));
            }
            (texto.replace('.', ""), "")
        } else if der.len() <= 3 {
            (izq.to_string(), der)
        } else {
            return Err(ErrorMostrador::Moneda(format!(
                "La cantidad admite hasta 3 decimales: '{entrada}'."
            )));
        }
    } else {
        (texto.to_string(), "")
    };

    let entero_norm = if parte_entera.is_empty() && !parte_frac.is_empty() {
        "0".to_string()
    } else {
        parte_entera
    };
    if !solo_digitos_ascii(&entero_norm) {
        return Err(ErrorMostrador::Moneda(format!(
            "Cantidad inválida: '{entrada}'."
        )));
    }
    if !parte_frac.is_empty() && (parte_frac.len() > 3 || !solo_digitos_ascii(parte_frac)) {
        return Err(ErrorMostrador::Moneda(format!(
            "La cantidad admite hasta 3 decimales: '{entrada}'."
        )));
    }

    let entero: i64 = entero_norm.parse().map_err(|_| {
        ErrorMostrador::Moneda("La cantidad supera el máximo permitido.".to_string())
    })?;
    if entero > MAX_CANTIDAD_ENTERA {
        return Err(ErrorMostrador::Moneda(format!(
            "La cantidad debe ser menor o igual a {MAX_CANTIDAD_ENTERA}."
        )));
    }

    let frac: i64 =
        match parte_frac.len() {
            0 => 0,
            1 => {
                parte_frac.parse::<i64>().map_err(|_| {
                    ErrorMostrador::Moneda(format!("Cantidad inválida: '{entrada}'."))
                })? * 100
            }
            2 => {
                parte_frac.parse::<i64>().map_err(|_| {
                    ErrorMostrador::Moneda(format!("Cantidad inválida: '{entrada}'."))
                })? * 10
            }
            _ => parte_frac
                .parse::<i64>()
                .map_err(|_| ErrorMostrador::Moneda(format!("Cantidad inválida: '{entrada}'.")))?,
        };

    let total = entero * 1000 + frac;
    if !permitir_cero && total == 0 {
        return Err(ErrorMostrador::Moneda(
            "La cantidad debe ser mayor a cero.".to_string(),
        ));
    }
    Ok(Milesimas(total))
}

/// Formatea centavos en estilo rioplatense (`$1.250,50`, `-$450,00`).
#[must_use]
pub fn formatear_centavos_es(centavos: Centavos, simbolo: &str) -> String {
    let negativo = centavos.0 < 0;
    let mag = centavos.0.unsigned_abs();
    let pesos = mag / 100;
    let frac = mag % 100;
    let digitos = pesos.to_string();
    let mut salida = String::with_capacity(digitos.len() + simbolo.len() + 8);
    if negativo {
        salida.push('-');
    }
    salida.push_str(simbolo);
    let len = digitos.len();
    for (i, ch) in digitos.chars().enumerate() {
        if i > 0 && (len - i).is_multiple_of(3) {
            salida.push('.');
        }
        salida.push(ch);
    }
    salida.push(',');
    if frac < 10 {
        salida.push('0');
    }
    salida.push_str(&frac.to_string());
    salida
}

/// Formatea milésimas eliminando ceros decimales sobrantes (`1500` → `"1,5"`, `2000` → `"2"`).
#[must_use]
pub fn formatear_milesimas_es(milesimas: Milesimas) -> String {
    let negativo = milesimas.0 < 0;
    let mag = milesimas.0.unsigned_abs();
    let entero = mag / 1000;
    let frac = mag % 1000;
    let signo = if negativo { "-" } else { "" };
    if frac == 0 {
        return format!("{signo}{entero}");
    }
    let frac_txt = format!("{frac:03}");
    let recortado = frac_txt.trim_end_matches('0');
    format!("{signo}{entero},{recortado}")
}

/// Aplica un porcentaje en basis points con redondeo *half-up* sin desbordamiento.
pub fn aplicar_bps_half_up(monto: i64, bps: u32) -> Result<i64, ErrorMostrador> {
    let negativo = monto < 0;
    let num = i128::from(monto.unsigned_abs()) * i128::from(bps);
    let res = (num + 5_000) / 10_000;
    let val = i64::try_from(res)
        .map_err(|_| ErrorMostrador::Moneda("Desbordamiento en cálculo porcentual.".to_string()))?;
    Ok(if negativo { -val } else { val })
}

/// Calcula el total de línea (`precio_unit * cantidad / 1000`) usando `i128` y *half-up*.
pub fn calcular_total_linea(
    precio_unit: Centavos,
    cantidad: Milesimas,
) -> Result<Centavos, ErrorMostrador> {
    let producto = i128::from(precio_unit.0) * i128::from(cantidad.0);
    let res = if producto >= 0 {
        (producto + 500) / 1000
    } else {
        -(((-producto) + 500) / 1000)
    };
    let val = i64::try_from(res).map_err(|_| {
        ErrorMostrador::Moneda("Desbordamiento al calcular total de línea.".to_string())
    })?;
    Ok(Centavos(val))
}

/// Calcula el IVA contenido en un precio final (`total * tasa / (10000 + tasa)`).
///
/// Soporta alícuotas argentinas exactas: `0` (Exento), `1050` (10,5%), `2100` (21%), `2700` (27%).
pub fn calcular_iva_incluido(
    total: Centavos,
    tasa_bps: PuntosBase,
) -> Result<Centavos, ErrorMostrador> {
    if tasa_bps.0 == 0 || total.0 == 0 {
        return Ok(Centavos(0));
    }
    let denom = 10_000_i128 + i128::from(tasa_bps.0);
    let negativo = total.0 < 0;
    let num = i128::from(total.0.unsigned_abs()) * i128::from(tasa_bps.0);
    let res = (num + denom / 2) / denom;
    let val = i64::try_from(res)
        .map_err(|_| ErrorMostrador::Moneda("Desbordamiento al calcular IVA.".to_string()))?;
    Ok(Centavos(if negativo { -val } else { val }))
}

/// Redondea un importe al múltiplo comercial de `paso_pesos` más cercano (half-up).
#[must_use]
pub fn redondear_comercial(monto: Centavos, paso_pesos: i64) -> Centavos {
    if paso_pesos <= 0 {
        return monto;
    }
    let Some(paso) = paso_pesos.checked_mul(100) else {
        return monto;
    };
    let negativo = monto.0 < 0;
    let mag = i128::from(monto.0.unsigned_abs());
    let paso128 = i128::from(paso);
    let resto = mag % paso128;
    let redondeado = if resto * 2 >= paso128 {
        mag + (paso128 - resto)
    } else {
        mag - resto
    };
    let val = i64::try_from(redondeado).unwrap_or(MAX_CENTAVOS);
    Centavos(if negativo { -val } else { val })
}

/// Calcula precio sugerido desde costo + markup (bps) + redondeo comercial.
/// Evita que una suba desde un costo positivo termine redondeada en `$0,00`.
pub fn precio_desde_markup(
    costo: Centavos,
    markup: PuntosBase,
    redondeo_pesos: i64,
) -> Result<Centavos, ErrorMostrador> {
    let recargo = aplicar_bps_half_up(costo.0, markup.0)?;
    let bruto = costo
        .0
        .checked_add(recargo)
        .ok_or_else(|| ErrorMostrador::Moneda("Desbordamiento al calcular markup.".to_string()))?;
    let redondeado = redondear_comercial(Centavos(bruto), redondeo_pesos);
    if bruto > 0 && redondeado.0 == 0 {
        Ok(Centavos(bruto))
    } else {
        Ok(redondeado)
    }
}

/// Calcula el margen bruto sobre venta en basis points (`(precio - costo) / precio * 10000`).
#[must_use]
pub fn calcular_margen_bps(costo: Centavos, precio: Centavos) -> i64 {
    if precio.0 <= 0 {
        return 0;
    }
    let diff = i128::from(precio.0) - i128::from(costo.0);
    let num = diff * 10_000;
    let denom = i128::from(precio.0);
    let bps = if num >= 0 {
        (num + denom / 2) / denom
    } else {
        -(((-num) + denom / 2) / denom)
    };
    i64::try_from(bps).unwrap_or(0)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn parsea_centavos_es_casos_validos() {
        assert_eq!(parsear_centavos_es("$1.234,50").unwrap(), Centavos(123_450));
        assert_eq!(parsear_centavos_es("US$ 120,5").unwrap(), Centavos(12_050));
        assert_eq!(parsear_centavos_es("1.234").unwrap(), Centavos(123_400));
        assert_eq!(parsear_centavos_es("12.5").unwrap(), Centavos(1_250));
        assert_eq!(
            parsear_centavos_es("1.234.567").unwrap(),
            Centavos(123_456_700)
        );
        assert_eq!(parsear_centavos_es("0").unwrap(), Centavos(0));
    }

    #[test]
    fn rechaza_centavos_invalidos() {
        assert!(parsear_centavos_es("").is_err());
        assert!(parsear_centavos_es("-100").is_err());
        assert!(parsear_centavos_es("12,345").is_err());
        assert!(parsear_centavos_es("1.23.45").is_err());
        assert!(parsear_centavos_es("100000000000").is_err());
    }

    #[test]
    fn parsea_milesimas_sin_corrupcion_1000x() {
        assert_eq!(parsear_milesimas("1.000", false).unwrap(), Milesimas(1_000));
        assert_eq!(parsear_milesimas("1,5", false).unwrap(), Milesimas(1_500));
        assert_eq!(parsear_milesimas("0.25", false).unwrap(), Milesimas(250));
        assert_eq!(
            parsear_milesimas("1.000,5", false).unwrap(),
            Milesimas(1_000_500)
        );
        assert_eq!(parsear_milesimas("0", true).unwrap(), Milesimas(0));
        assert!(parsear_milesimas("0", false).is_err());
        assert!(parsear_milesimas("-2", true).is_err());
    }

    #[test]
    fn calcula_iva_incluido_argentina_exacto() {
        // $121 con IVA 21% contiene $21 de IVA
        assert_eq!(
            calcular_iva_incluido(Centavos(12_100), PuntosBase(2_100)).unwrap(),
            Centavos(2_100)
        );
        // $110,50 con IVA 10,5% contiene $10,50 de IVA
        assert_eq!(
            calcular_iva_incluido(Centavos(11_050), PuntosBase(1_050)).unwrap(),
            Centavos(1_050)
        );
        // Exento 0%
        assert_eq!(
            calcular_iva_incluido(Centavos(10_000), PuntosBase(0)).unwrap(),
            Centavos(0)
        );
    }

    #[test]
    fn formatea_moneda_y_cantidades() {
        assert_eq!(
            formatear_centavos_es(Centavos(124_500_050), "$"),
            "$1.245.000,50"
        );
        assert_eq!(formatear_centavos_es(Centavos(-45_000), "$"), "-$450,00");
        assert_eq!(formatear_milesimas_es(Milesimas(1_500)), "1,5");
        assert_eq!(formatear_milesimas_es(Milesimas(2_000)), "2");
        assert_eq!(formatear_milesimas_es(Milesimas(250)), "0,25");
    }

    #[test]
    fn calcula_markup_redondeo_y_margen() {
        // $100 + 45% = $145, redondeado half-up a múltiplo de $10 → $150
        let p = precio_desde_markup(Centavos(10_000), PuntosBase(4_500), 10).unwrap();
        assert_eq!(p, Centavos(15_000));
        // Evita redondear a $0 una suba pequeña positiva
        let min_p = precio_desde_markup(Centavos(100), PuntosBase(0), 10).unwrap();
        assert_eq!(min_p, Centavos(100));
        // Margen negativo cuando precio < costo
        assert!(calcular_margen_bps(Centavos(20_000), Centavos(10_000)) < 0);
        assert_eq!(
            calcular_margen_bps(Centavos(5_000), Centavos(10_000)),
            5_000
        );
    }

    #[test]
    fn total_linea_y_bps_half_up_sin_overflow() {
        assert_eq!(
            calcular_total_linea(Centavos(1_800_000), Milesimas(250)).unwrap(),
            Centavos(450_000)
        );
        // 0,5 centavo redondea hacia arriba
        assert_eq!(aplicar_bps_half_up(1, 5_000).unwrap(), 1);
    }

    #[test]
    fn cumple_vectores_paridad_ssot_dinero() {
        let raw = include_str!("../../../fixtures/vectores_paridad.json");
        let doc: serde_json::Value = serde_json::from_str(raw).unwrap();
        let d = &doc["dinero"];

        for caso in d["parsear_centavos_es"].as_array().unwrap() {
            let ent = caso["entrada"].as_str().unwrap();
            let got = parsear_centavos_es(ent).ok().map(|c| c.0);
            assert_eq!(got, caso["esperado"].as_i64(), "parsear_centavos_es({ent})");
        }
        for caso in d["parsear_milesimas"].as_array().unwrap() {
            let ent = caso["entrada"].as_str().unwrap();
            let cero = caso["permitir_cero"].as_bool().unwrap();
            let got = parsear_milesimas(ent, cero).ok().map(|m| m.0);
            assert_eq!(got, caso["esperado"].as_i64(), "parsear_milesimas({ent})");
        }
        for caso in d["formatear_centavos_es"].as_array().unwrap() {
            let c = caso["centavos"].as_i64().unwrap();
            let s = caso["simbolo"].as_str().unwrap();
            assert_eq!(
                formatear_centavos_es(Centavos(c), s),
                caso["esperado"].as_str().unwrap()
            );
        }
        for caso in d["formatear_milesimas_es"].as_array().unwrap() {
            let m = caso["milesimas"].as_i64().unwrap();
            assert_eq!(
                formatear_milesimas_es(Milesimas(m)),
                caso["esperado"].as_str().unwrap()
            );
        }
        for caso in d["aplicar_bps_half_up"].as_array().unwrap() {
            let m = caso["monto"].as_i64().unwrap();
            let b = caso["bps"].as_u64().unwrap() as u32;
            assert_eq!(
                aplicar_bps_half_up(m, b).unwrap(),
                caso["esperado"].as_i64().unwrap()
            );
        }
        for caso in d["calcular_iva_incluido"].as_array().unwrap() {
            let t = caso["total"].as_i64().unwrap();
            let b = caso["tasa_bps"].as_u64().unwrap() as u32;
            assert_eq!(
                calcular_iva_incluido(Centavos(t), PuntosBase(b)).unwrap().0,
                caso["esperado"].as_i64().unwrap()
            );
        }
        for caso in d["calcular_total_linea"].as_array().unwrap() {
            let p = caso["precio_unit"].as_i64().unwrap();
            let q = caso["cantidad"].as_i64().unwrap();
            assert_eq!(
                calcular_total_linea(Centavos(p), Milesimas(q)).unwrap().0,
                caso["esperado"].as_i64().unwrap()
            );
        }
        for caso in d["redondear_comercial"].as_array().unwrap() {
            let m = caso["monto"].as_i64().unwrap();
            let p = caso["paso_pesos"].as_i64().unwrap();
            assert_eq!(
                redondear_comercial(Centavos(m), p).0,
                caso["esperado"].as_i64().unwrap()
            );
        }
        for caso in d["precio_desde_markup"].as_array().unwrap() {
            let c = caso["costo"].as_i64().unwrap();
            let b = caso["markup_bps"].as_u64().unwrap() as u32;
            let r = caso["redondeo_pesos"].as_i64().unwrap();
            assert_eq!(
                precio_desde_markup(Centavos(c), PuntosBase(b), r)
                    .unwrap()
                    .0,
                caso["esperado"].as_i64().unwrap()
            );
        }
        for caso in d["calcular_margen_bps"].as_array().unwrap() {
            let c = caso["costo"].as_i64().unwrap();
            let p = caso["precio"].as_i64().unwrap();
            assert_eq!(
                calcular_margen_bps(Centavos(c), Centavos(p)),
                caso["esperado"].as_i64().unwrap()
            );
        }
    }
}
