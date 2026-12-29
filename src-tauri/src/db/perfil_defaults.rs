//! Valores por defecto de deserialización del perfil de comercio.

pub(crate) fn rubro_defecto() -> String {
    "general".to_string()
}
pub(crate) fn condicion_iva_defecto() -> String {
    "monotributo".to_string()
}
pub(crate) fn ancho_ticket_defecto() -> String {
    "80mm".to_string()
}
pub(crate) fn moneda_defecto() -> String {
    "$".to_string()
}
pub(crate) fn tema_defecto() -> String {
    "papel".to_string()
}
pub(crate) fn sku_modo_defecto() -> String {
    "secuencial".to_string()
}
pub(crate) fn sku_prefijo_defecto() -> String {
    "PROD".to_string()
}
pub(crate) fn sku_sep_defecto() -> String {
    "-".to_string()
}
pub(crate) fn sku_ancho_defecto() -> i64 {
    4
}
pub(crate) fn sku_plantilla_defecto() -> String {
    "{CAT:3}-{NOM:3}-{NUM}".to_string()
}
pub(crate) fn redondeo_defecto() -> i64 {
    1000
}
pub(crate) fn alerta_costo_defecto() -> i64 {
    1500
}
pub(crate) fn codepage_defecto() -> i64 {
    19
}
pub(crate) fn json_vacio() -> String {
    "{}".to_string()
}
pub(crate) fn bool_true() -> bool {
    true
}
pub(crate) fn uno() -> i64 {
    1
}
