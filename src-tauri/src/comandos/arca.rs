//! Comandos IPC de Tauri para ARCA real (WSAA/WSFEv1/QR v1) y cobros digitales Transferencias 3.0 / Mercado Pago (Fase 10).

use tauri::State;

use crate::arca::certificados;
use crate::arca::cobros_digitales::{self, ConfigCobroDigital, QrCobroGenerado};
use crate::arca::mercadopago::{self, CobroDigital};
use crate::arca::transporte::TransporteReqwest;
use crate::arca::wsfe::{self, ConfigArca, ItemColaArca};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, exigir_permiso};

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

/// Carga y valida el certificado X.509 PEM (extrayendo `subject`/vencimiento real)
/// o la clave privada PEM (cifrada con DPAPI en `secretos/`).
#[tauri::command]
pub fn cargar_credencial_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    tipo: String,
    contenido_pem: String,
) -> Result<ConfigArca, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let es_clave = tipo.eq_ignore_ascii_case("clave");
    let nombre = if es_clave {
        "arca_privada.key"
    } else {
        "arca_cert.pem"
    };
    let (ruta, info_cert) =
        certificados::guardar_credencial_pem(bd.dir_datos(), nombre, &contenido_pem, es_clave)?;
    let ahora = crate::core::fecha::ahora_local_iso();
    bd.con_conexion(|conn| {
        conn.execute(
            "INSERT OR IGNORE INTO arca_config (id, actualizado_en) VALUES (1, ?1)",
            [&ahora],
        )?;
        if es_clave {
            conn.execute(
                "UPDATE arca_config SET ruta_clave_privada_pem = ?1, actualizado_en = ?2 WHERE id = 1",
                rusqlite::params![ruta, ahora],
            )?;
        } else {
            let (subj, vto) = match info_cert {
                Some(i) => (i.subject, i.vence_el),
                None => (String::new(), String::new()),
            };
            conn.execute(
                "UPDATE arca_config
                 SET ruta_certificado_pem = ?1, cert_subject = ?2, cert_vencimiento = ?3, actualizado_en = ?4
                 WHERE id = 1",
                rusqlite::params![ruta, subj, vto, ahora],
            )?;
        }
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

/// Procesa los comprobantes pendientes en `cola_arca` usando WSAA + WSFEv1 real (HTTPS/SOAP).
#[tauri::command]
pub fn procesar_cola_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<usize, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| wsfe::procesar_cola_arca_con_transporte(conn, &dir, &transporte, None))
}

/// Fuerza el reintento inmediato de un comprobante puntual en `cola_arca` (`config.manage` o `pos.sell`).
#[tauri::command]
pub fn reintentar_item_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    id: i64,
) -> Result<ItemColaArca, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("config.manage")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para reintentar comprobantes ARCA.".to_string(),
            ));
        }
        Ok(())
    })?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| {
        let _n = wsfe::procesar_cola_arca_con_transporte(conn, &dir, &transporte, Some(id))?;
        wsfe::obtener_item_cola_arca(conn, id)
    })
}

/// Obtiene la configuración de cobros digitales (sin exponer tokens secretos).
#[tauri::command]
pub fn obtener_config_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))
}

/// Guarda la configuración de cobros digitales validando CUIT y CBU/CVU doble DV BCRA.
#[tauri::command]
pub fn guardar_config_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigCobroDigital,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| cobros_digitales::guardar_config_cobro_digital(conn, &cfg))
}

/// Genera un QR interoperable Transferencias 3.0 EMVCo junto con su geometría SVG local.
#[tauri::command]
pub fn generar_qr_cobro(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
) -> Result<QrCobroGenerado, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let cfg = bd.con_conexion(|conn| cobros_digitales::obtener_config_cobro_digital(conn))?;
    cobros_digitales::generar_qr_cobro_con_geometria(&cfg, monto_centavos, &referencia)
}

/// Guarda el Access Token de Mercado Pago cifrado con DPAPI (`config.manage`).
#[tauri::command]
pub fn guardar_token_mercadopago(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    access_token: String,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| mercadopago::guardar_token_mercadopago(conn, &dir, &access_token))
}

/// Elimina el Access Token cifrado de Mercado Pago (`config.manage`).
#[tauri::command]
pub fn eliminar_token_mercadopago(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| mercadopago::eliminar_token_mercadopago(conn, &dir))
}

/// Crea una orden QR dinámica real en Mercado Pago Orders (`pos.sell`).
#[tauri::command]
pub fn crear_orden_mercadopago_qr(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
    descripcion: String,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| {
        mercadopago::crear_orden_mercadopago_qr(
            conn,
            &dir,
            &transporte,
            monto_centavos,
            &referencia,
            &descripcion,
            venta_id,
        )
    })
}

/// Crea una intención de cobro real en terminal Mercado Pago Point (`pos.sell`).
#[tauri::command]
pub fn crear_intencion_mercadopago_point(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
    descripcion: String,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| {
        mercadopago::crear_intencion_mercadopago_point(
            conn,
            &dir,
            &transporte,
            monto_centavos,
            &referencia,
            &descripcion,
            venta_id,
        )
    })
}

/// Consulta el estado real de un cobro digital (`pos.sell` o `sales.view`).
#[tauri::command]
pub fn consultar_estado_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.sell")
            && !actor.tiene_permiso("sales.view")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar cobros digitales.".to_string(),
            ));
        }
        Ok(())
    })?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| {
        mercadopago::consultar_estado_cobro_digital(conn, &dir, &transporte, cobro_id)
    })
}

/// Cancela un cobro digital (`pos.sell` o `sales.void`).
#[tauri::command]
pub fn cancelar_cobro_digital(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cobro_id: i64,
) -> Result<CobroDigital, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.sell")
            && !actor.tiene_permiso("sales.void")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para cancelar cobros digitales.".to_string(),
            ));
        }
        Ok(())
    })?;
    let transporte = TransporteReqwest::nuevo()?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| mercadopago::cancelar_cobro_digital(conn, &dir, &transporte, cobro_id))
}

/// Lista los últimos cobros digitales (`sales.view` o `pos.sell`).
#[tauri::command]
pub fn listar_cobros_digitales(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    limite: Option<i64>,
) -> Result<Vec<CobroDigital>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("sales.view")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para listar cobros digitales.".to_string(),
            ));
        }
        mercadopago::listar_cobros_digitales(conn, limite.unwrap_or(50))
    })
}
