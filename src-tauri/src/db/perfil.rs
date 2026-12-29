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

/// Tamaño máximo permitido para `preferencias_json` (64 KiB).
pub const MAX_PREFERENCIAS_JSON_BYTES: usize = 64 * 1024;

/// Valida un valor de `tema` y devuelve su forma canónica.
fn validar_tema(raw: &str) -> Result<&'static str, ErrorMostrador> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "papel" => Ok("papel"),
        "obsidiana" => Ok("obsidiana"),
        "sistema" => Ok("sistema"),
        _ => Err(ErrorMostrador::Validacion(
            "Tema inválido (use 'papel', 'obsidiana' o 'sistema').".to_string(),
        )),
    }
}

/// Valida un valor de `paleta` y devuelve su forma canónica.
fn validar_paleta(raw: &str) -> Result<&'static str, ErrorMostrador> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ninguna" => Ok("ninguna"),
        "lino" => Ok("lino"),
        "argenpos" => Ok("argenpos"),
        _ => Err(ErrorMostrador::Validacion(
            "Paleta inválida (use 'ninguna', 'lino' o 'argenpos').".to_string(),
        )),
    }
}

/// Valida los enums conocidos dentro de un objeto de preferencias de interfaz.
fn validar_enums_preferencias(
    mapa: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ErrorMostrador> {
    if let Some(v) = mapa.get("tema") {
        let Some(s) = v.as_str() else {
            return Err(ErrorMostrador::Validacion(
                "El campo 'tema' de preferencias debe ser texto.".to_string(),
            ));
        };
        let _ = validar_tema(s)?;
    }
    if let Some(v) = mapa.get("paleta") {
        let Some(s) = v.as_str() else {
            return Err(ErrorMostrador::Validacion(
                "El campo 'paleta' de preferencias debe ser texto.".to_string(),
            ));
        };
        let _ = validar_paleta(s)?;
    }
    if let Some(v) = mapa.get("densidad") {
        let valid = v
            .as_str()
            .is_some_and(|s| matches!(s, "compacta" | "comoda"));
        if !valid {
            return Err(ErrorMostrador::Validacion(
                "Densidad inválida (use 'compacta' o 'comoda').".to_string(),
            ));
        }
    }
    if let Some(v) = mapa.get("toast_posicion") {
        let valid = v.as_str().is_some_and(|s| {
            matches!(
                s,
                "top-left"
                    | "top-center"
                    | "top-right"
                    | "bottom-left"
                    | "bottom-center"
                    | "bottom-right"
            )
        });
        if !valid {
            return Err(ErrorMostrador::Validacion(
                "Posición de avisos inválida.".to_string(),
            ));
        }
    }
    if let Some(v) = mapa.get("sidebar_colapsada") {
        if !v.is_boolean() {
            return Err(ErrorMostrador::Validacion(
                "El campo 'sidebar_colapsada' debe ser booleano.".to_string(),
            ));
        }
    }
    Ok(())
}

/// Fusión recursiva (deep-merge) de dos objetos JSON conservando sub-claves hermanas.
fn fusionar_json_profundo(
    base: &mut serde_json::Map<String, serde_json::Value>,
    parche: &serde_json::Map<String, serde_json::Value>,
) {
    for (clave, valor) in parche {
        match (base.get_mut(clave), valor) {
            (Some(serde_json::Value::Object(obj_base)), serde_json::Value::Object(obj_parche)) => {
                fusionar_json_profundo(obj_base, obj_parche);
            }
            _ => {
                base.insert(clave.clone(), valor.clone());
            }
        }
    }
}

/// Claves de interfaz estrictamente personales que residen en `usuario_preferencias`
/// y nunca deben ser sobrescritas ni mezcladas por `guardar_perfil_comercio`.
const CLAVES_PREFERENCIAS_PERSONALES: &[&str] = &[
    "tema",
    "paleta",
    "sidebar_colapsada",
    "densidad",
    "toast_posicion",
    "tabs",
    "filtros",
    "pos",
];

fn es_clave_personal(clave: &str) -> bool {
    CLAVES_PREFERENCIAS_PERSONALES.contains(&clave)
}

fn extraer_mapa_json(raw: &str) -> serde_json::Map<String, serde_json::Value> {
    match serde_json::from_str::<serde_json::Value>(raw.trim()) {
        Ok(serde_json::Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    }
}

fn filtrar_preferencias_globales(
    mapa: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Map<String, serde_json::Value> {
    mapa.iter()
        .filter(|(k, _)| !es_clave_personal(k))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

fn filtrar_preferencias_personales(
    mapa: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Map<String, serde_json::Value> {
    mapa.iter()
        .filter(|(k, _)| es_clave_personal(k))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// Lee las preferencias personales de un usuario (`usuario_preferencias`).
/// Si aún no tiene fila propia, toma únicamente las claves personales heredadas de `perfil_comercio`.
fn leer_preferencias_usuario_raw(
    conn: &Connection,
    usuario_id: i64,
) -> Result<String, ErrorMostrador> {
    let fila: Option<String> = conn
        .query_row(
            "SELECT COALESCE(preferencias_json, '{}')
             FROM usuario_preferencias WHERE usuario_id = ?1",
            [usuario_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(json) = fila {
        return Ok(json);
    }
    let global: String = conn.query_row(
        "SELECT COALESCE(preferencias_json, '{}') FROM perfil_comercio WHERE id = 1",
        [],
        |r| r.get(0),
    )?;
    let personales = filtrar_preferencias_personales(&extraer_mapa_json(&global));
    Ok(serde_json::Value::Object(personales).to_string())
}

/// Devuelve el perfil completo con las preferencias personales del usuario activo superpuestas
/// sobre las preferencias globales de comercio (sin mezclar datos de otros usuarios).
pub fn obtener_perfil_para_actor(
    conn: &Connection,
    actor: &ContextoSesion,
) -> Result<PerfilComercio, ErrorMostrador> {
    let mut perfil = obtener_perfil_completo(conn)?;
    let mut combinado =
        filtrar_preferencias_globales(&extraer_mapa_json(&perfil.preferencias_json));
    let raw_user = leer_preferencias_usuario_raw(conn, actor.usuario_id)?;
    let personales = filtrar_preferencias_personales(&extraer_mapa_json(&raw_user));
    if let Some(t_raw) = personales.get("tema").and_then(|v| v.as_str()) {
        if let Ok(t_ok) = validar_tema(t_raw) {
            perfil.tema = t_ok.to_string();
        }
    }
    fusionar_json_profundo(&mut combinado, &personales);
    perfil.preferencias_json = serde_json::Value::Object(combinado).to_string();
    Ok(perfil)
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

    let entrada_pref_map = if entrada.preferencias_json.trim().is_empty() {
        serde_json::Map::new()
    } else {
        if entrada.preferencias_json.len() > MAX_PREFERENCIAS_JSON_BYTES {
            return Err(ErrorMostrador::Validacion(
                "Las preferencias de interfaz superan el límite de 64 KiB.".to_string(),
            ));
        }
        let val = serde_json::from_str::<serde_json::Value>(&entrada.preferencias_json)
            .map_err(|e| ErrorMostrador::Validacion(format!("preferencias_json inválido: {e}")))?;
        let Some(map) = val.as_object() else {
            return Err(ErrorMostrador::Validacion(
                "Las preferencias de interfaz deben ser un objeto JSON.".to_string(),
            ));
        };
        validar_enums_preferencias(map)?;
        map.clone()
    };
    // Solo persistir claves globales de comercio en `perfil_comercio.preferencias_json`;
    // las claves personales se gestionan exclusivamente en `usuario_preferencias` (brecha F5).
    let pref_globales_entrada = filtrar_preferencias_globales(&entrada_pref_map);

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
    let pref_actual_raw: String = tx.query_row(
        "SELECT COALESCE(preferencias_json, '{}') FROM perfil_comercio WHERE id = 1",
        [],
        |r| r.get(0),
    )?;
    let mut pref_global_final = filtrar_preferencias_globales(&extraer_mapa_json(&pref_actual_raw));
    fusionar_json_profundo(&mut pref_global_final, &pref_globales_entrada);
    let pref_json = serde_json::Value::Object(pref_global_final).to_string();
    if pref_json.len() > MAX_PREFERENCIAS_JSON_BYTES {
        return Err(ErrorMostrador::Validacion(
            "Las preferencias globales acumuladas superan el límite de 64 KiB.".to_string(),
        ));
    }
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
    obtener_perfil_para_actor(conn, actor)
}

/// Valida y fusiona preferencias de interfaz por usuario (deep-merge, tope 64 KiB, enums estrictos).
///
/// Cuando `seguridad_activa` está habilitada, escribe únicamente en `usuario_preferencias`
/// del usuario autenticado sin modificar `perfil_comercio.preferencias_json` (evita que un
/// cajero pise el tema global). En modo sin PIN, mantiene sincronizado también `perfil_comercio`.
pub fn guardar_preferencias_ui(
    conn: &mut Connection,
    actor: &ContextoSesion,
    tema: Option<&str>,
    paleta: Option<&str>,
    preferencias: Option<&serde_json::Value>,
) -> Result<PerfilComercio, ErrorMostrador> {
    let tema_validado = match tema {
        None => None,
        Some(t) => Some(validar_tema(t)?),
    };
    let paleta_validada = match paleta {
        None => None,
        Some(p) => Some(validar_paleta(p)?),
    };

    let parche = match preferencias {
        None => None,
        Some(val) => {
            let bytes = serde_json::to_vec(val)?.len();
            if bytes > MAX_PREFERENCIAS_JSON_BYTES {
                return Err(ErrorMostrador::Validacion(
                    "Las preferencias de interfaz superan el límite de 64 KiB.".to_string(),
                ));
            }
            let Some(map) = val.as_object() else {
                return Err(ErrorMostrador::Validacion(
                    "Las preferencias de interfaz deben ser un objeto JSON.".to_string(),
                ));
            };
            validar_enums_preferencias(map)?;
            Some(map)
        }
    };

    let actual = leer_preferencias_usuario_raw(conn, actor.usuario_id)?;
    let mut doc = filtrar_preferencias_personales(&extraer_mapa_json(&actual));

    if let Some(entradas) = parche {
        let personales_parche = filtrar_preferencias_personales(entradas);
        fusionar_json_profundo(&mut doc, &personales_parche);
    }
    if let Some(t) = tema_validado {
        doc.insert("tema".to_string(), serde_json::Value::String(t.to_string()));
    }
    if let Some(p) = paleta_validada {
        doc.insert(
            "paleta".to_string(),
            serde_json::Value::String(p.to_string()),
        );
    }

    let doc_serializado = serde_json::Value::Object(doc.clone()).to_string();
    if doc_serializado.len() > MAX_PREFERENCIAS_JSON_BYTES {
        return Err(ErrorMostrador::Validacion(
            "Las preferencias acumuladas superan el límite de 64 KiB.".to_string(),
        ));
    }

    let ahora = ahora_local_iso();
    let tema_perfil_actual: String =
        conn.query_row("SELECT tema FROM perfil_comercio WHERE id = 1", [], |r| {
            r.get(0)
        })?;
    let tema_final = tema_validado
        .or_else(|| {
            doc.get("tema")
                .and_then(|v| v.as_str())
                .and_then(|s| validar_tema(s).ok())
        })
        .unwrap_or(tema_perfil_actual.as_str());
    let paleta_audit = paleta_validada.unwrap_or("sin cambios");

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO usuario_preferencias (usuario_id, preferencias_json, actualizado_en)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(usuario_id) DO UPDATE SET
            preferencias_json = excluded.preferencias_json,
            actualizado_en = excluded.actualizado_en",
        params![actor.usuario_id, doc_serializado, ahora],
    )?;
    if !actor.seguridad_activa {
        let global_raw: String = tx.query_row(
            "SELECT COALESCE(preferencias_json, '{}') FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let mut global_combinado = filtrar_preferencias_globales(&extraer_mapa_json(&global_raw));
        fusionar_json_profundo(&mut global_combinado, &doc);
        let global_serializado = serde_json::Value::Object(global_combinado).to_string();
        tx.execute(
            "UPDATE perfil_comercio
                SET tema = ?1,
                    preferencias_json = ?2,
                    tema_guardado_en = ?3,
                    actualizado_en = ?3
              WHERE id = 1",
            params![tema_final, global_serializado, ahora],
        )?;
    }
    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "preferencias_ui_actualizar",
        "usuario_preferencias",
        Some(actor.usuario_id),
        &format!("Preferencias de interfaz guardadas (tema={tema_final}, paleta={paleta_audit})"),
    )?;
    tx.commit()?;
    obtener_perfil_para_actor(conn, actor)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;

    #[test]
    fn preferencias_ui_fusiona_sin_perder_claves_y_valida_entradas() -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        let actor = bd.con_conexion(|conn| seguridad::resolver_sesion(conn, None))?;
        bd.con_conexion(|conn| {
            conn.execute(
                "UPDATE perfil_comercio SET preferencias_json = ?1 WHERE id = 1",
                [r#"{"densidad":"compacta","atajos":true}"#],
            )?;
            let parche = serde_json::json!({"paleta": "lino", "tabs": {"ventas": "todo"}});
            let perfil = guardar_preferencias_ui(
                conn,
                &actor,
                Some("obsidiana"),
                Some("lino"),
                Some(&parche),
            )?;
            let doc: serde_json::Value = serde_json::from_str(&perfil.preferencias_json)
                .map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
            assert_eq!(perfil.tema, "obsidiana");
            assert_eq!(doc["tema"], "obsidiana");
            assert_eq!(doc["paleta"], "lino");
            assert_eq!(doc["densidad"], "compacta");
            assert_eq!(doc["atajos"], true);
            assert_eq!(doc["tabs"]["ventas"], "todo");
            assert!(guardar_preferencias_ui(conn, &actor, Some("invalido"), None, None).is_err());
            assert!(guardar_preferencias_ui(conn, &actor, None, Some("invalida"), None).is_err());
            assert!(guardar_preferencias_ui(
                conn,
                &actor,
                None,
                None,
                Some(&serde_json::json!([1]))
            )
            .is_err());
            let guardado_en: Option<String> = conn.query_row(
                "SELECT tema_guardado_en FROM perfil_comercio WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            assert!(guardado_en.is_some());
            Ok(())
        })
    }

    #[test]
    fn preferencias_ui_aisladas_por_usuario_deep_merge_y_tope_64kib() -> Result<(), ErrorMostrador>
    {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let cajero_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                    r.get(0)
                })?;
            conn.execute(
                "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
                 VALUES ('CajeroPrefs', ?1, '', 1, '2026-12-28 00:00:00')",
                [cajero_rol],
            )?;
            let cajero_id = conn.last_insert_rowid();
            let admin = ContextoSesion {
                usuario_id: 1,
                usuario_nombre: "Admin".to_string(),
                rol_codigo: "admin".to_string(),
                rol_nombre: "Administrador".to_string(),
                permisos: vec!["config.manage".to_string()],
                seguridad_activa: true,
            };
            let cajero = ContextoSesion {
                usuario_id: cajero_id,
                usuario_nombre: "CajeroPrefs".to_string(),
                rol_codigo: "cajero".to_string(),
                rol_nombre: "Cajero".to_string(),
                permisos: vec!["pos.sell".to_string()],
                seguridad_activa: true,
            };

            // Deep-merge preserva sub-claves hermanas dentro de `tabs`.
            let _ = guardar_preferencias_ui(
                conn,
                &cajero,
                Some("obsidiana"),
                Some("argenpos"),
                Some(&serde_json::json!({
                    "densidad": "compacta",
                    "toast_posicion": "bottom-left",
                    "tabs": { "ventas": "todo" }
                })),
            )?;
            let tras_segundo = guardar_preferencias_ui(
                conn,
                &cajero,
                None,
                None,
                Some(&serde_json::json!({
                    "tabs": { "productos": "activos" }
                })),
            )?;
            let doc_c: serde_json::Value = serde_json::from_str(&tras_segundo.preferencias_json)?;
            assert_eq!(tras_segundo.tema, "obsidiana");
            assert_eq!(doc_c["tabs"]["ventas"], "todo");
            assert_eq!(doc_c["tabs"]["productos"], "activos");
            assert_eq!(doc_c["toast_posicion"], "bottom-left");

            // El admin conserva su tema global intacto.
            let perfil_admin = obtener_perfil_para_actor(conn, &admin)?;
            assert_eq!(perfil_admin.tema, "papel");
            let doc_a: serde_json::Value = serde_json::from_str(&perfil_admin.preferencias_json)?;
            assert_ne!(doc_a["paleta"], "argenpos");

            // Rechaza enums inválidos y payload > 64 KiB.
            assert!(guardar_preferencias_ui(
                conn,
                &cajero,
                None,
                None,
                Some(&serde_json::json!({ "densidad": "enorme" }))
            )
            .is_err());
            assert!(guardar_preferencias_ui(
                conn,
                &cajero,
                None,
                None,
                Some(&serde_json::json!({ "toast_posicion": "centro-absurdo" }))
            )
            .is_err());
            let gigante = "x".repeat(MAX_PREFERENCIAS_JSON_BYTES + 100);
            assert!(guardar_preferencias_ui(
                conn,
                &cajero,
                None,
                None,
                Some(&serde_json::json!({ "extra": gigante }))
            )
            .is_err());
            Ok(())
        })
    }

    #[test]
    fn guardar_perfil_comercio_no_pisa_ni_mezcla_preferencias_personales(
    ) -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let cajero_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                    r.get(0)
                })?;
            conn.execute(
                "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
                 VALUES ('CajeroF5', ?1, '', 1, '2026-12-28 00:00:00')",
                [cajero_rol],
            )?;
            let cajero_id = conn.last_insert_rowid();
            let admin = ContextoSesion {
                usuario_id: 1,
                usuario_nombre: "Admin".to_string(),
                rol_codigo: "admin".to_string(),
                rol_nombre: "Administrador".to_string(),
                permisos: vec!["config.manage".to_string()],
                seguridad_activa: true,
            };
            let cajero = ContextoSesion {
                usuario_id: cajero_id,
                usuario_nombre: "CajeroF5".to_string(),
                rol_codigo: "cajero".to_string(),
                rol_nombre: "Cajero".to_string(),
                permisos: vec!["pos.sell".to_string()],
                seguridad_activa: true,
            };
            // Guardar preferencias personales del admin y del cajero.
            guardar_preferencias_ui(
                conn,
                &admin,
                Some("obsidiana"),
                Some("lino"),
                Some(&serde_json::json!({"tabs": {"ventas": "todo"}})),
            )?;
            guardar_preferencias_ui(
                conn,
                &cajero,
                Some("papel"),
                Some("argenpos"),
                Some(&serde_json::json!({"densidad": "compacta"})),
            )?;
            // Admin guarda el perfil comercial incluyendo claves personales mezcladas y una global.
            let guardado = guardar_perfil_comercio(
                conn,
                &admin,
                &PerfilComercioEntrada {
                    nombre_comercio: "Comercio Separado".to_string(),
                    subtitulo: String::new(),
                    rubro_activo: "general".to_string(),
                    razon_social: String::new(),
                    cuit: String::new(),
                    condicion_iva: "monotributo".to_string(),
                    ingresos_brutos: String::new(),
                    inicio_actividades: String::new(),
                    direccion: String::new(),
                    telefono: String::new(),
                    email: String::new(),
                    contacto: String::new(),
                    encabezado_ticket: String::new(),
                    pie_ticket: String::new(),
                    politica_cambio: String::new(),
                    ancho_ticket: "80mm".to_string(),
                    moneda_simbolo: "$".to_string(),
                    tema: "papel".to_string(),
                    mod_variantes: false,
                    mod_balanzas_ean13: false,
                    mod_lotes_vencimientos: false,
                    mod_series_garantia: false,
                    mod_listas_precios: false,
                    mod_combos_promos: false,
                    mod_cuentas_corrientes: true,
                    mod_arca_fiscal: false,
                    formato_sku_modo: "secuencial".to_string(),
                    formato_sku_prefijo: "PROD".to_string(),
                    formato_sku_separador: "-".to_string(),
                    formato_sku_ancho: 4,
                    formato_sku_plantilla: "{CAT:3}-{NOM:3}-{NUM}".to_string(),
                    sku_inmutable_impreso: true,
                    sku_secuencia: 1,
                    redondeo_comercial_centavos: 1000,
                    impresion_automatica: false,
                    abrir_cajon_efectivo: false,
                    copias_ticket: 1,
                    copias_a4: 1,
                    alerta_suba_costo_bps: 1500,
                    codepage_escpos: 19,
                    preferencias_json: serde_json::json!({
                        "auto_check_actualizaciones": false,
                        "tema": "obsidiana",
                        "paleta": "lino",
                        "densidad": "compacta",
                        "tabs": {"ventas": "todo"}
                    })
                    .to_string(),
                    onboarding_completado: true,
                },
            )?;
            // En BD global NO deben quedar claves personales.
            let global_raw: String = conn.query_row(
                "SELECT preferencias_json FROM perfil_comercio WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            let global_doc: serde_json::Value = serde_json::from_str(&global_raw)?;
            assert_eq!(global_doc["auto_check_actualizaciones"], false);
            assert!(global_doc.get("tema").is_none());
            assert!(global_doc.get("paleta").is_none());
            assert!(global_doc.get("densidad").is_none());
            assert!(global_doc.get("tabs").is_none());
            // El admin sigue viendo sus preferencias personales superpuestas sobre las globales.
            let admin_doc: serde_json::Value = serde_json::from_str(&guardado.preferencias_json)?;
            assert_eq!(admin_doc["auto_check_actualizaciones"], false);
            assert_eq!(admin_doc["tema"], "obsidiana");
            assert_eq!(admin_doc["tabs"]["ventas"], "todo");
            // El cajero conserva intactas sus propias preferencias y ve la global.
            let cajero_perfil = obtener_perfil_para_actor(conn, &cajero)?;
            let cajero_doc: serde_json::Value =
                serde_json::from_str(&cajero_perfil.preferencias_json)?;
            assert_eq!(cajero_doc["auto_check_actualizaciones"], false);
            assert_eq!(cajero_doc["paleta"], "argenpos");
            assert_eq!(cajero_doc["densidad"], "compacta");
            Ok(())
        })
    }
}
