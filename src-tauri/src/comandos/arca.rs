//! Comandos IPC de Tauri para ARCA/AFIP (WSAA/WSFEv1/QR) y cobros digitales QR/MP (Fase 5).

use tauri::State;

use crate::arca::certificados;
use crate::arca::cobros_digitales::{self, ConfigCobroDigital};
use crate::arca::wsfe::{self, ConfigArca, ItemColaArca};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad::exigir_permiso;

/// Obtiene la configuración ARCA (nunca retorna la clave privada).
#[tauri::command]
pub fn obtener_config_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigArca, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| wsfe::obtener_config_arca(conn))
}

/// Guarda la configuración ARCA validando el CUIT emisor (Módulo 11).
#[tauri::command]
pub fn guardar_config_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigArca,
) -> Result<ConfigArca, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| wsfe::guardar_config_arca(conn, &cfg))
}

/// Carga y valida el certificado X.509 PEM y/o la clave privada PEM en `<data_dir>/certificados/`.
#[tauri::command]
pub fn cargar_credencial_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    tipo: String,
    contenido_pem: String,
) -> Result<ConfigArca, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let dir = BaseDatos::resolver_dir_datos();
    let es_clave = tipo.eq_ignore_ascii_case("clave");
    let nombre = if es_clave {
        "arca_privada.key"
    } else {
        "arca_cert.pem"
    };
    let ruta = certificados::guardar_credencial_pem(&dir, nombre, &contenido_pem, es_clave)?;
    let col = if es_clave {
        "ruta_clave_privada_pem"
    } else {
        "ruta_certificado_pem"
    };
    bd.con_conexion(|conn| {
        conn.execute(
            "INSERT OR IGNORE INTO arca_config (id, actualizado_en) VALUES (1, ?1)",
            [crate::core::fecha::ahora_local_iso()],
        )?;
        let sql = format!("UPDATE arca_config SET {col} = ?1, actualizado_en = ?2 WHERE id = 1");
        conn.execute(
            &sql,
            rusqlite::params![ruta, crate::core::fecha::ahora_local_iso()],
        )?;
        wsfe::obtener_config_arca(conn)
    })
}

/// Lista los comprobantes recientes en la cola outbox offline `cola_arca`.
#[tauri::command]
pub fn listar_cola_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    limite: i64,
) -> Result<Vec<ItemColaArca>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "sales.view"))?;
    bd.con_conexion(|conn| wsfe::listar_cola_arca(conn, limite))
}

/// Encola una venta existente para facturación electrónica ARCA.
#[tauri::command]
pub fn encolar_venta_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    venta_id: i64,
) -> Result<i64, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    bd.con_conexion(|conn| wsfe::encolar_venta_arca(conn, venta_id))
}

/// Procesa los comprobantes pendientes en `cola_arca`.
#[tauri::command]
pub fn procesar_cola_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<usize, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| wsfe::procesar_cola_arca(conn))
}

/// Obtiene la configuración de cobros digitales (QR interoperable y Mercado Pago).
#[tauri::command]
pub fn obtener_config_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))
}

/// Guarda la configuración de cobros digitales.
#[tauri::command]
pub fn guardar_config_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigCobroDigital,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| cobros_digitales::guardar_config_cobro_digital(conn, &cfg))
}

/// Genera un payload QR interoperable EMVCo con CRC-16/CCITT-FALSE exacto.
#[tauri::command]
pub fn generar_qr_cobro(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
) -> Result<String, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let cfg = bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))?;
    cobros_digitales::generar_payload_qr_cobro(&cfg, monto_centavos, &referencia)
}
