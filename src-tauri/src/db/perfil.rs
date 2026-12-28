//! Gestión completa del perfil del comercio y preferencias operativas (Fase 8).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::{
    validar_cuit_argentino, validar_email, validar_telefono, validar_texto_obligatorio,
};
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

/// Perfil completo del comercio devuelto al frontend (o vista pública mínima sin sesión).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerfilComercio {
    /// Nombre comercial de fantasía.
    pub nombre_comercio: String,
    /// Subtítulo mostrado en encabezado/login.
    pub subtitulo: String,
    /// Rubro activo (`general`, `kiosco`, `almacen_fiambreria`, etc.).
    pub rubro_activo: String,
    /// Razón social legal para comprobantes.
    pub razon_social: String,
    /// CUIT del comercio (`XX-XXXXXXXX-X` si fue cargado).
    pub cuit: String,
    /// Condición frente al IVA (`monotributo`, `responsable_inscripto`, `exento`).
    pub condicion_iva: String,
    /// Número de Ingresos Brutos.
    pub ingresos_brutos: String,
    /// Fecha de inicio de actividades (`YYYY-MM-DD`).
    pub inicio_actividades: String,
    /// Domicilio comercial.
    pub direccion: String,
    /// Teléfono comercial.
    pub telefono: String,
    /// Correo electrónico comercial.
    pub email: String,
    /// Contacto alternativo (WhatsApp / web / Instagram).
    pub contacto: String,
    /// Leyenda de encabezado de ticket.
    pub encabezado_ticket: String,
    /// Mensaje de pie de ticket.
    pub pie_ticket: String,
    /// Política de cambios/devoluciones impresa al pie.
    pub politica_cambio: String,
    /// Formato/ancho de comprobante (`"58mm"`, `"80mm"`, `"a4"`).
    pub ancho_ticket: String,
    /// Símbolo de moneda (por defecto `"$"`).
    pub moneda_simbolo: String,
    /// Tema visual (`"papel"`, `"obsidiana"`, `"sistema"`).
    pub tema: String,
    /// Módulo de variantes (talle/color).
    pub mod_variantes: bool,
    /// Módulo de balanzas EAN-13.
    pub mod_balanzas_ean13: bool,
    /// Módulo de lotes y vencimientos.
    pub mod_lotes_vencimientos: bool,
    /// Módulo de números de serie y garantía.
    pub mod_series_garantia: bool,
    /// Módulo de listas de precios múltiples.
    pub mod_listas_precios: bool,
    /// Módulo de combos y promociones.
    pub mod_combos_promos: bool,
    /// Módulo de cuentas corrientes.
    pub mod_cuentas_corrientes: bool,
    /// Módulo de facturación electrónica ARCA.
    pub mod_arca_fiscal: bool,
    /// Modo de generación de SKU (`manual`, `secuencial`, `categoria`, `plantilla`, `codigo_barras`).
    pub formato_sku_modo: String,
    /// Prefijo usado por modos `secuencial` y `categoria`.
    pub formato_sku_prefijo: String,
    /// Separador usado en SKUs autogenerados (`-`, `_`, `/`, vacío).
    pub formato_sku_separador: String,
    /// Cantidad de dígitos numéricos del correlativo (`2..=8`).
    pub formato_sku_ancho: i64,
    /// Plantilla de SKU cuando `formato_sku_modo == "plantilla"`.
    pub formato_sku_plantilla: String,
    /// Impide regenerar automáticamente el SKU de productos ya vendidos.
    pub sku_inmutable_impreso: bool,
    /// Próximo número correlativo de secuencia SKU (`>= 1`).
    pub sku_secuencia: i64,
    /// Paso de redondeo comercial en centavos (`0|100|500|1000|5000|10000`).
    pub redondeo_comercial_centavos: i64,
    /// Dispara impresión térmica automática al confirmar cada venta.
    pub impresion_automatica: bool,
    /// Envía pulso al cajón monedero al cobrar en efectivo.
    pub abrir_cajon_efectivo: bool,
    /// Copias por defecto para ticket térmico (`1..=5`).
    pub copias_ticket: i64,
    /// Copias por defecto para comprobante A4 (`1..=5`).
    pub copias_a4: i64,
    /// Umbral de alerta de suba de costo en basis points (`1500 = 15%`).
    pub alerta_suba_costo_bps: i64,
    /// Tabla de caracteres ESC/POS (ej. `19` = PC858, `2` = CP850).
    pub codepage_escpos: i64,
    /// Preferencias libres serializadas en JSON válido.
    pub preferencias_json: String,
    /// Marca si se completó el asistente inicial de configuración.
    pub onboarding_completado: bool,
    /// `true` cuando se devolvió la versión pública mínima (sin sesión válida).
    pub publico: bool,
    /// Fecha/hora de última actualización.
    pub actualizado_en: String,
}

/// Datos editables para actualizar el perfil completo del comercio.
#[derive(Debug, Clone, Deserialize)]
pub struct PerfilComercioEntrada {
    /// Nombre comercial de fantasía.
    pub nombre_comercio: String,
    /// Subtítulo mostrado en encabezado/login.
    #[serde(default)]
    pub subtitulo: String,
    /// Rubro activo.
    #[serde(default = "rubro_defecto")]
    pub rubro_activo: String,
    /// Razón social.
    #[serde(default)]
    pub razon_social: String,
    /// CUIT opcional (si no está vacío se valida Módulo 11).
    #[serde(default)]
    pub cuit: String,
    /// Condición frente al IVA.
    #[serde(default = "condicion_iva_defecto")]
    pub condicion_iva: String,
    /// Ingresos Brutos.
    #[serde(default)]
    pub ingresos_brutos: String,
    /// Inicio de actividades (`YYYY-MM-DD`).
    #[serde(default)]
    pub inicio_actividades: String,
    /// Domicilio comercial.
    #[serde(default)]
    pub direccion: String,
    /// Teléfono opcional.
    #[serde(default)]
    pub telefono: String,
    /// Correo electrónico opcional.
    #[serde(default)]
    pub email: String,
    /// Contacto adicional.
    #[serde(default)]
    pub contacto: String,
    /// Encabezado de ticket.
    #[serde(default)]
    pub encabezado_ticket: String,
    /// Pie de ticket.
    #[serde(default)]
    pub pie_ticket: String,
    /// Política de cambio/devolución.
    #[serde(default)]
    pub politica_cambio: String,
    /// Ancho de ticket (`"58"`, `"58mm"`, `"80"`, `"80mm"`, `"a4"`).
    #[serde(default = "ancho_ticket_defecto")]
    pub ancho_ticket: String,
    /// Símbolo de moneda.
    #[serde(default = "moneda_defecto")]
    pub moneda_simbolo: String,
    /// Tema visual (`"papel"`, `"obsidiana"`, `"sistema"`).
    #[serde(default = "tema_defecto")]
    pub tema: String,
    /// Módulo de variantes.
    #[serde(default)]
    pub mod_variantes: bool,
    /// Módulo de balanzas EAN-13.
    #[serde(default)]
    pub mod_balanzas_ean13: bool,
    /// Módulo de lotes/vencimientos.
    #[serde(default)]
    pub mod_lotes_vencimientos: bool,
    /// Módulo de series/garantía.
    #[serde(default)]
    pub mod_series_garantia: bool,
    /// Módulo de listas de precios.
    #[serde(default)]
    pub mod_listas_precios: bool,
    /// Módulo de combos/promos.
    #[serde(default)]
    pub mod_combos_promos: bool,
    /// Módulo de cuentas corrientes.
    #[serde(default = "bool_true")]
    pub mod_cuentas_corrientes: bool,
    /// Módulo de ARCA fiscal.
    #[serde(default)]
    pub mod_arca_fiscal: bool,
    /// Modo SKU.
    #[serde(default = "sku_modo_defecto")]
    pub formato_sku_modo: String,
    /// Prefijo SKU.
    #[serde(default = "sku_prefijo_defecto")]
    pub formato_sku_prefijo: String,
    /// Separador SKU.
    #[serde(default = "sku_sep_defecto")]
    pub formato_sku_separador: String,
    /// Ancho numérico SKU (`2..=8`).
    #[serde(default = "sku_ancho_defecto")]
    pub formato_sku_ancho: i64,
    /// Plantilla SKU.
    #[serde(default = "sku_plantilla_defecto")]
    pub formato_sku_plantilla: String,
    /// Bloquear regeneración SKU en productos ya vendidos.
    #[serde(default = "bool_true")]
    pub sku_inmutable_impreso: bool,
    /// Secuencia SKU actual (`>= 1`).
    #[serde(default = "uno")]
    pub sku_secuencia: i64,
    /// Redondeo comercial en centavos (`0|100|500|1000|5000|10000`).
    #[serde(default = "redondeo_defecto")]
    pub redondeo_comercial_centavos: i64,
    /// Impresión automática al confirmar venta.
    #[serde(default)]
    pub impresion_automatica: bool,
    /// Abrir cajón al cobrar en efectivo.
    #[serde(default)]
    pub abrir_cajon_efectivo: bool,
    /// Copias ticket térmico (`1..=5`).
    #[serde(default = "uno")]
    pub copias_ticket: i64,
    /// Copias A4 (`1..=5`).
    #[serde(default = "uno")]
    pub copias_a4: i64,
    /// Alerta suba costo en bps (`0..=100000`).
    #[serde(default = "alerta_costo_defecto")]
    pub alerta_suba_costo_bps: i64,
    /// Codepage ESC/POS (`0..=255`).
    #[serde(default = "codepage_defecto")]
    pub codepage_escpos: i64,
    /// Preferencias JSON.
    #[serde(default = "json_vacio")]
    pub preferencias_json: String,
    /// Onboarding completado.
    #[serde(default)]
    pub onboarding_completado: bool,
}

fn rubro_defecto() -> String {
    "general".to_string()
}
fn condicion_iva_defecto() -> String {
    "monotributo".to_string()
}
fn ancho_ticket_defecto() -> String {
    "80mm".to_string()
}
fn moneda_defecto() -> String {
    "$".to_string()
}
fn tema_defecto() -> String {
    "papel".to_string()
}
fn sku_modo_defecto() -> String {
    "secuencial".to_string()
}
fn sku_prefijo_defecto() -> String {
    "PROD".to_string()
}
fn sku_sep_defecto() -> String {
    "-".to_string()
}
fn sku_ancho_defecto() -> i64 {
    4
}
fn sku_plantilla_defecto() -> String {
    "{CAT:3}-{NOM:3}-{NUM}".to_string()
}
fn redondeo_defecto() -> i64 {
    1000
}
fn alerta_costo_defecto() -> i64 {
    1500
}
fn codepage_defecto() -> i64 {
    19
}
fn json_vacio() -> String {
    "{}".to_string()
}
fn bool_true() -> bool {
    true
}
fn uno() -> i64 {
    1
}

/// Normaliza el formato de ticket a `"58mm"`, `"80mm"` o `"a4"`.
pub fn normalizar_ancho_ticket(raw: &str) -> Result<&'static str, ErrorMostrador> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "58" | "58mm" => Ok("58mm"),
        "80" | "80mm" => Ok("80mm"),
        "a4" => Ok("a4"),
        _ => Err(ErrorMostrador::Validacion(
            "Ancho de ticket inválido (use '58', '80', '58mm', '80mm' o 'a4').".to_string(),
        )),
    }
}

/// Lee el perfil completo del comercio desde SQLite.
pub fn obtener_perfil_completo(conn: &Connection) -> Result<PerfilComercio, ErrorMostrador> {
    let row = conn
        .query_row(
            "SELECT nombre_comercio, subtitulo, rubro_activo, razon_social, cuit, condicion_iva,
                    ingresos_brutos, inicio_actividades, direccion, telefono, email, contacto,
                    encabezado_ticket, pie_ticket, politica_cambio, ancho_ticket, moneda_simbolo,
                    tema, mod_variantes, mod_balanzas_ean13, mod_lotes_vencimientos,
                    mod_series_garantia, mod_listas_precios, mod_combos_promos,
                    mod_cuentas_corrientes, mod_arca_fiscal, formato_sku_modo, formato_sku_prefijo,
                    formato_sku_separador, formato_sku_ancho, formato_sku_plantilla,
                    sku_inmutable_impreso, sku_secuencia, redondeo_comercial_centavos,
                    impresion_automatica, abrir_cajon_efectivo, copias_ticket, copias_a4,
                    alerta_suba_costo_bps, codepage_escpos, preferencias_json,
                    onboarding_completado, actualizado_en
             FROM perfil_comercio WHERE id = 1",
            [],
            |r| {
                Ok(PerfilComercio {
                    nombre_comercio: r.get(0)?,
                    subtitulo: r.get(1)?,
                    rubro_activo: r.get(2)?,
                    razon_social: r.get(3)?,
                    cuit: r.get(4)?,
                    condicion_iva: r.get(5)?,
                    ingresos_brutos: r.get(6)?,
                    inicio_actividades: r.get(7)?,
                    direccion: r.get(8)?,
                    telefono: r.get(9)?,
                    email: r.get(10)?,
                    contacto: r.get(11)?,
                    encabezado_ticket: r.get(12)?,
                    pie_ticket: r.get(13)?,
                    politica_cambio: r.get(14)?,
                    ancho_ticket: r.get(15)?,
                    moneda_simbolo: r.get(16)?,
                    tema: r.get(17)?,
                    mod_variantes: r.get::<_, i64>(18)? != 0,
                    mod_balanzas_ean13: r.get::<_, i64>(19)? != 0,
                    mod_lotes_vencimientos: r.get::<_, i64>(20)? != 0,
                    mod_series_garantia: r.get::<_, i64>(21)? != 0,
                    mod_listas_precios: r.get::<_, i64>(22)? != 0,
                    mod_combos_promos: r.get::<_, i64>(23)? != 0,
                    mod_cuentas_corrientes: r.get::<_, i64>(24)? != 0,
                    mod_arca_fiscal: r.get::<_, i64>(25)? != 0,
                    formato_sku_modo: r.get(26)?,
                    formato_sku_prefijo: r.get(27)?,
                    formato_sku_separador: r.get(28)?,
                    formato_sku_ancho: r.get(29)?,
                    formato_sku_plantilla: r.get(30)?,
                    sku_inmutable_impreso: r.get::<_, i64>(31)? != 0,
                    sku_secuencia: r.get(32)?,
                    redondeo_comercial_centavos: r.get(33)?,
                    impresion_automatica: r.get::<_, i64>(34)? != 0,
                    abrir_cajon_efectivo: r.get::<_, i64>(35)? != 0,
                    copias_ticket: r.get(36)?,
                    copias_a4: r.get(37)?,
                    alerta_suba_costo_bps: r.get(38)?,
                    codepage_escpos: r.get(39)?,
                    preferencias_json: r.get(40)?,
                    onboarding_completado: r.get::<_, i64>(41)? != 0,
                    publico: false,
                    actualizado_en: r.get(42)?,
                })
            },
        )
        .optional()?;

    row.ok_or_else(|| ErrorMostrador::NoEncontrado("Perfil del comercio".to_string()))
}

/// Versión pública mínima del perfil (sin datos sensibles) para pantalla de login y tema visual.
pub fn obtener_perfil_publico(conn: &Connection) -> Result<PerfilComercio, ErrorMostrador> {
    let p = obtener_perfil_completo(conn)?;
    Ok(PerfilComercio {
        nombre_comercio: p.nombre_comercio,
        subtitulo: p.subtitulo,
        rubro_activo: p.rubro_activo,
        razon_social: String::new(),
        cuit: String::new(),
        condicion_iva: String::new(),
        ingresos_brutos: String::new(),
        inicio_actividades: String::new(),
        direccion: String::new(),
        telefono: String::new(),
        email: String::new(),
        contacto: String::new(),
        encabezado_ticket: String::new(),
        pie_ticket: String::new(),
        politica_cambio: String::new(),
        ancho_ticket: p.ancho_ticket,
        moneda_simbolo: p.moneda_simbolo,
        tema: p.tema,
        mod_variantes: p.mod_variantes,
        mod_balanzas_ean13: p.mod_balanzas_ean13,
        mod_lotes_vencimientos: p.mod_lotes_vencimientos,
        mod_series_garantia: p.mod_series_garantia,
        mod_listas_precios: p.mod_listas_precios,
        mod_combos_promos: p.mod_combos_promos,
        mod_cuentas_corrientes: p.mod_cuentas_corrientes,
        mod_arca_fiscal: p.mod_arca_fiscal,
        formato_sku_modo: p.formato_sku_modo,
        formato_sku_prefijo: String::new(),
        formato_sku_separador: "-".to_string(),
        formato_sku_ancho: 4,
        formato_sku_plantilla: String::new(),
        sku_inmutable_impreso: p.sku_inmutable_impreso,
        sku_secuencia: 1,
        redondeo_comercial_centavos: p.redondeo_comercial_centavos,
        impresion_automatica: false,
        abrir_cajon_efectivo: false,
        copias_ticket: 1,
        copias_a4: 1,
        alerta_suba_costo_bps: 1500,
        codepage_escpos: 19,
        preferencias_json: "{}".to_string(),
        onboarding_completado: p.onboarding_completado,
        publico: true,
        actualizado_en: String::new(),
    })
}

/// Valida y guarda el perfil completo del comercio dejando registro de auditoría.
pub fn guardar_perfil_comercio(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &PerfilComercioEntrada,
) -> Result<PerfilComercio, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre_comercio, "Nombre del comercio", 120)?;
    let cuit = if entrada.cuit.trim().is_empty() {
        String::new()
    } else {
        validar_cuit_argentino(&entrada.cuit)?
    };
    let telefono = validar_telefono(&entrada.telefono)?;
    let email = validar_email(&entrada.email)?;
    let ancho_ticket = normalizar_ancho_ticket(&entrada.ancho_ticket)?;

    let tema = match entrada.tema.trim().to_ascii_lowercase().as_str() {
        "papel" => "papel",
        "obsidiana" => "obsidiana",
        "sistema" => "sistema",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Tema inválido (use 'papel', 'obsidiana' o 'sistema').".to_string(),
            ));
        }
    };

    let condicion_iva = match entrada.condicion_iva.trim().to_ascii_lowercase().as_str() {
        "monotributo" => "monotributo",
        "responsable_inscripto" => "responsable_inscripto",
        "exento" => "exento",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Condición frente al IVA inválida (use 'monotributo', 'responsable_inscripto' o 'exento')."
                    .to_string(),
            ));
        }
    };

    let formato_sku_modo = match entrada
        .formato_sku_modo
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "manual" => "manual",
        "secuencial" => "secuencial",
        "categoria" => "categoria",
        "plantilla" => "plantilla",
        "codigo_barras" => "codigo_barras",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Modo de SKU inválido (use manual, secuencial, categoria, plantilla o codigo_barras)."
                    .to_string(),
            ));
        }
    };

    if !(1..=5).contains(&entrada.copias_ticket) || !(1..=5).contains(&entrada.copias_a4) {
        return Err(ErrorMostrador::Validacion(
            "La cantidad de copias debe estar entre 1 y 5.".to_string(),
        ));
    }

    if !matches!(
        entrada.redondeo_comercial_centavos,
        0 | 100 | 500 | 1000 | 5000 | 10000
    ) {
        return Err(ErrorMostrador::Validacion(
            "Redondeo comercial inválido (permitidos: 0, 100, 500, 1000, 5000 o 10000 centavos)."
                .to_string(),
        ));
    }

    if !(2..=8).contains(&entrada.formato_sku_ancho) {
        return Err(ErrorMostrador::Validacion(
            "El ancho del correlativo SKU debe estar entre 2 y 8 dígitos.".to_string(),
        ));
    }

    if entrada.sku_secuencia < 1 {
        return Err(ErrorMostrador::Validacion(
            "La secuencia de SKU debe ser mayor o igual a 1.".to_string(),
        ));
    }

    if !(0..=100_000).contains(&entrada.alerta_suba_costo_bps) {
        return Err(ErrorMostrador::Validacion(
            "El umbral de alerta de suba de costo debe estar entre 0 y 100000 bps.".to_string(),
        ));
    }

    if !(0..=255).contains(&entrada.codepage_escpos) {
        return Err(ErrorMostrador::Validacion(
            "El codepage ESC/POS debe estar entre 0 y 255.".to_string(),
        ));
    }

    let pref_json = if entrada.preferencias_json.trim().is_empty() {
        "{}".to_string()
    } else {
        serde_json::from_str::<serde_json::Value>(&entrada.preferencias_json)
            .map_err(|e| ErrorMostrador::Validacion(format!("preferencias_json inválido: {e}")))?;
        entrada.preferencias_json.trim().to_string()
    };

    let separador = entrada.formato_sku_separador.trim();
    if separador.chars().count() > 2
        || !separador
            .chars()
            .all(|c| matches!(c, '-' | '_' | '/' | '.'))
    {
        return Err(ErrorMostrador::Validacion(
            "El separador SKU admite hasta 2 caracteres entre '-', '_', '/' o '.'.".to_string(),
        ));
    }

    let moneda = if entrada.moneda_simbolo.trim().is_empty() {
        "$".to_string()
    } else {
        entrada
            .moneda_simbolo
            .trim()
            .chars()
            .take(5)
            .collect::<String>()
    };

    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE perfil_comercio SET
            nombre_comercio = ?1,
            subtitulo = ?2,
            rubro_activo = ?3,
            razon_social = ?4,
            cuit = ?5,
            condicion_iva = ?6,
            ingresos_brutos = ?7,
            inicio_actividades = ?8,
            direccion = ?9,
            telefono = ?10,
            email = ?11,
            contacto = ?12,
            encabezado_ticket = ?13,
            pie_ticket = ?14,
            politica_cambio = ?15,
            ancho_ticket = ?16,
            moneda_simbolo = ?17,
            tema = ?18,
            mod_variantes = ?19,
            mod_balanzas_ean13 = ?20,
            mod_lotes_vencimientos = ?21,
            mod_series_garantia = ?22,
            mod_listas_precios = ?23,
            mod_combos_promos = ?24,
            mod_cuentas_corrientes = ?25,
            mod_arca_fiscal = ?26,
            formato_sku_modo = ?27,
            formato_sku_prefijo = ?28,
            formato_sku_separador = ?29,
            formato_sku_ancho = ?30,
            formato_sku_plantilla = ?31,
            sku_inmutable_impreso = ?32,
            sku_secuencia = ?33,
            redondeo_comercial_centavos = ?34,
            impresion_automatica = ?35,
            abrir_cajon_efectivo = ?36,
            copias_ticket = ?37,
            copias_a4 = ?38,
            alerta_suba_costo_bps = ?39,
            codepage_escpos = ?40,
            preferencias_json = ?41,
            onboarding_completado = ?42,
            actualizado_en = ?43
         WHERE id = 1",
        params![
            nombre,
            entrada.subtitulo.trim(),
            entrada.rubro_activo.trim(),
            entrada.razon_social.trim(),
            cuit,
            condicion_iva,
            entrada.ingresos_brutos.trim(),
            entrada.inicio_actividades.trim(),
            entrada.direccion.trim(),
            telefono,
            email,
            entrada.contacto.trim(),
            entrada.encabezado_ticket.trim(),
            entrada.pie_ticket.trim(),
            entrada.politica_cambio.trim(),
            ancho_ticket,
            moneda,
            tema,
            i64::from(entrada.mod_variantes),
            i64::from(entrada.mod_balanzas_ean13),
            i64::from(entrada.mod_lotes_vencimientos),
            i64::from(entrada.mod_series_garantia),
            i64::from(entrada.mod_listas_precios),
            i64::from(entrada.mod_combos_promos),
            i64::from(entrada.mod_cuentas_corrientes),
            i64::from(entrada.mod_arca_fiscal),
            formato_sku_modo,
            entrada.formato_sku_prefijo.trim().to_ascii_uppercase(),
            separador,
            entrada.formato_sku_ancho,
            entrada.formato_sku_plantilla.trim(),
            i64::from(entrada.sku_inmutable_impreso),
            entrada.sku_secuencia,
            entrada.redondeo_comercial_centavos,
            i64::from(entrada.impresion_automatica),
            i64::from(entrada.abrir_cajon_efectivo),
            entrada.copias_ticket,
            entrada.copias_a4,
            entrada.alerta_suba_costo_bps,
            entrada.codepage_escpos,
            pref_json,
            i64::from(entrada.onboarding_completado),
            ahora,
        ],
    )?;

    // Sincronizar también la clave operativa redondeo_pesos usada en confirmar_venta
    let redondeo_pesos = (entrada.redondeo_comercial_centavos / 100).to_string();
    tx.execute(
        "INSERT INTO configuracion (clave, valor, descripcion, actualizado_en)
         VALUES ('redondeo_pesos', ?1, 'Paso de redondeo comercial en pesos', ?2)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en",
        params![redondeo_pesos, ahora],
    )?;

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "perfil_actualizar",
        "perfil_comercio",
        Some(1),
        &format!("Perfil '{nombre}' guardado (tema={tema}, ancho={ancho_ticket}, sku={formato_sku_modo})"),
    )?;
    tx.commit()?;
    obtener_perfil_completo(conn)
}
