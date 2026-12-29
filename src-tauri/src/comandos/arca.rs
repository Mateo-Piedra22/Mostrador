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

/// Impide pasar ARCA a `produccion` cuando Mercado Pago sigue habilitado en `sandbox` (`N-P1-25`).
pub(crate) fn validar_arca_sin_mp_sandbox(
    conn: &rusqlite::Connection,
    ambiente: &str,
) -> Result<(), ErrorMostrador> {
    if ambiente.eq_ignore_ascii_case("produccion") {
        let cobro = cobros_digitales::obtener_config_cobro_digital(conn)?;
        if cobro.mp_habilitado && cobro.mp_sandbox {
            return Err(ErrorMostrador::Validacion(
                "No podés pasar ARCA a producción mientras Mercado Pago esté habilitado en modo sandbox. Desactivá el sandbox primero."
                    .to_string(),
            ));
        }
    }
    Ok(())
}

/// Guarda la configuración ARCA validando CUIT (Módulo 11) y compatibilidad con sandbox MP (`N-P1-25`).
#[tauri::command]
pub fn guardar_config_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigArca,
) -> Result<ConfigArca, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = exigir_permiso(conn, token.as_deref(), "config.manage")?;
        validar_arca_sin_mp_sandbox(conn, &cfg.ambiente)?;
        wsfe::guardar_config_arca(conn, &cfg)
    })
}

/// Carga y valida el certificado X.509 PEM (extrayendo `subject`/vencimiento real)
/// o la clave privada PEM (cifrada con DPAPI en `secretos/`) fuera del hilo principal.
#[tauri::command]
pub async fn cargar_credencial_arca(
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
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let (ruta, info_cert) =
            certificados::guardar_credencial_pem(&dir, nombre, &contenido_pem, es_clave)?;
        // Si ya existe la contraparte y todavía no coincide (ej. rotación de certificado),
        // registramos advertencia; al usar las credenciales se exigirá coincidencia estricta.
        if let Err(err_par) = certificados::cargar_credenciales_arca(&dir) {
            eprintln!("Aviso al cargar credencial ARCA ({tipo}): {err_par}");
        }
        let ahora = crate::core::fecha::ahora_local_iso();
        bd_clon.con_conexion(|conn| {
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
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error guardando credencial ARCA: {e}")))?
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

/// Procesa los comprobantes pendientes en `cola_arca` usando WSAA + WSFEv1 real (HTTPS/SOAP)
/// sin mantener el `Mutex<Connection>` durante llamadas de red (`BED-004`).
#[tauri::command]
pub async fn procesar_cola_arca(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<usize, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        wsfe::procesar_cola_arca_sin_lock(&bd_clon, &dir, &transporte, None)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error ejecutando procesamiento ARCA: {e}")))?
}

/// Fuerza el reintento inmediato de un comprobante puntual en `cola_arca` (`config.manage` o `pos.sell`)
/// sin mantener el `Mutex<Connection>` durante llamadas de red (`BED-004`).
#[tauri::command]
pub async fn reintentar_item_arca(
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
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        let _n = wsfe::procesar_cola_arca_sin_lock(&bd_clon, &dir, &transporte, Some(id))?;
        bd_clon.con_conexion(|conn| wsfe::obtener_item_cola_arca(conn, id))
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error ejecutando reintento ARCA: {e}")))?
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
    // La sesión se valida dentro de la misma transacción lógica del guardado.
    bd.con_conexion(|conn| {
        let actor = exigir_permiso(conn, token.as_deref(), "config.manage")?;
        let arca = wsfe::obtener_config_arca(conn)?;
        if cfg.mp_sandbox && cfg.mp_habilitado && arca.ambiente.eq_ignore_ascii_case("produccion")
        {
            return Err(ErrorMostrador::Validacion(
                "No podés habilitar Mercado Pago en modo sandbox con ARCA en producción. Desactivá el sandbox antes de guardar.".to_string(),
            ));
        }
        cobros_digitales::guardar_config_cobro_digital(conn, &actor, &cfg)
    })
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

/// Guarda el Access Token de Mercado Pago cifrado con DPAPI fuera del hilo principal (`config.manage`).
#[tauri::command]
pub async fn guardar_token_mercadopago(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    access_token: String,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        mercadopago::guardar_token_mercadopago(&bd_clon, &dir, &access_token)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error guardando token Mercado Pago: {e}")))?
}

/// Elimina el Access Token cifrado de Mercado Pago fuera del hilo principal (`config.manage`).
#[tauri::command]
pub async fn eliminar_token_mercadopago(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        mercadopago::eliminar_token_mercadopago(&bd_clon, &dir)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error eliminando token Mercado Pago: {e}")))?
}

/// Crea una orden QR dinámica real en Mercado Pago Orders (`pos.sell`) sin bloquear SQLite (`BED-004`).
#[tauri::command]
pub async fn crear_orden_mercadopago_qr(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
    descripcion: String,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        mercadopago::crear_orden_mercadopago_qr_sin_lock(
            &bd_clon,
            &dir,
            &transporte,
            monto_centavos,
            &referencia,
            &descripcion,
            venta_id,
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error creando orden QR Mercado Pago: {e}")))?
}

/// Crea una intención de cobro real en terminal Mercado Pago Point (`pos.sell`) sin bloquear SQLite (`BED-004`).
#[tauri::command]
pub async fn crear_intencion_mercadopago_point(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    monto_centavos: i64,
    referencia: String,
    descripcion: String,
    venta_id: Option<i64>,
) -> Result<CobroDigital, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        mercadopago::crear_intencion_mercadopago_point_sin_lock(
            &bd_clon,
            &dir,
            &transporte,
            monto_centavos,
            &referencia,
            &descripcion,
            venta_id,
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error creando intención Point: {e}")))?
}

/// Consulta el estado real de un cobro digital (`pos.sell` o `sales.view`) sin bloquear SQLite (`BED-004`).
#[tauri::command]
pub async fn consultar_estado_cobro_digital(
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
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        mercadopago::consultar_estado_cobro_digital_sin_lock(&bd_clon, &dir, &transporte, cobro_id)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error consultando estado de cobro: {e}")))?
}

/// Cancela un cobro digital (`pos.sell` o `sales.void`) sin bloquear SQLite (`BED-004`).
#[tauri::command]
pub async fn cancelar_cobro_digital(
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
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let transporte = TransporteReqwest::nuevo()?;
        mercadopago::cancelar_cobro_digital_sin_lock(&bd_clon, &dir, &transporte, cobro_id)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error cancelando cobro digital: {e}")))?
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
