//! Comandos IPC de Tauri para escáner USB HID v2 y escáner móvil LAN por QR (Fase 15).

use tauri::{AppHandle, State};

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::escaner::servidor::GestorEscanerMovil;
use crate::escaner::{
    self, ConfigEscanerHid, ConteoMovilItem, EstadoServidorEscaner, ModoConteoMovil,
    ModoEscanerMovil, ResultadoAplicarConteo, PUERTO_HTTPS_DEFECTO, PUERTO_HTTP_FALLBACK_DEFECTO,
};
use crate::seguridad::{self, exigir_permiso};

fn exigir_operador_escaner(
    bd: &BaseDatos,
    token: Option<&str>,
) -> Result<seguridad::ContextoSesion, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token)?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.sell")
            && !actor.tiene_permiso("catalog.edit")
            && !actor.tiene_permiso("config.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para administrar el escáner móvil.".to_string(),
            ));
        }
        Ok(actor)
    })
}

/// Obtiene la configuración persistida del lector USB HID (requiere sesión válida).
#[tauri::command]
pub fn obtener_config_escaner_hid(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigEscanerHid, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        escaner::obtener_config_escaner_hid(conn)
    })
}

/// Guarda la configuración del lector USB HID (requiere `config.manage`).
#[tauri::command]
pub fn guardar_config_escaner_hid(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigEscanerHid,
) -> Result<ConfigEscanerHid, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = exigir_permiso(conn, token.as_deref(), "config.manage")?;
        escaner::guardar_config_escaner_hid(conn, &actor, &cfg)
    })
}

/// Obtiene el estado actual del servidor de escáner móvil LAN (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn obtener_estado_escaner_movil(
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let _actor = exigir_operador_escaner(&bd, token.as_deref())?;
    gestor.obtener_estado(&bd)
}

/// Inicia el servidor HTTPS (Vía A) y HTTP fallback (Vía B) bajo demanda (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub async fn iniciar_servidor_escaner_movil(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
    ip_lan: Option<String>,
    modo: ModoEscanerMovil,
    ttl_min: Option<i64>,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let actor = exigir_operador_escaner(&bd, token.as_deref())?;
    let estado = gestor
        .iniciar(app, bd.inner().clone(), ip_lan, modo, ttl_min)
        .await?;
    bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "escaner.iniciar_servidor",
            "escaner_movil",
            None,
            &format!("Servidor LAN iniciado en modo {}", modo.as_str()),
        )
    })?;
    Ok(estado)
}

/// Extiende la sesión del escáner móvil activo, regenera el token maestro y devuelve el nuevo QR
/// (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn extender_sesion_escaner_movil(
    token: Option<String>,
    minutos: Option<i64>,
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let actor = exigir_operador_escaner(&bd, token.as_deref())?;
    let estado = gestor.extender_sesion(&bd, minutos)?;
    let detalle = match minutos {
        Some(m) => format!("Sesión de escáner móvil extendida por {m} minuto(s)"),
        None => "Sesión de escáner móvil extendida con el TTL vigente".to_string(),
    };
    bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "escaner.extender_sesion",
            "escaner_movil",
            None,
            &detalle,
        )
    })?;
    Ok(estado)
}

/// Detiene el servidor LAN de escáner móvil y revoca tokens activos (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn detener_servidor_escaner_movil(
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let actor = exigir_operador_escaner(&bd, token.as_deref())?;
    gestor.detener_con_motivo("manual", "Detuviste el servidor del escáner móvil.");
    bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "escaner.detener_servidor",
            "escaner_movil",
            None,
            "Servidor LAN detenido y tokens revocados",
        )
    })?;
    gestor.obtener_estado(&bd)
}

/// Cambia el modo operativo del servidor activo (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn cambiar_modo_escaner_movil(
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
    modo: ModoEscanerMovil,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let _actor = exigir_operador_escaner(&bd, token.as_deref())?;
    gestor.cambiar_modo(&bd, modo)
}

/// Aprueba un celular pendiente tras verificar su código SAS (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn aprobar_dispositivo_escaner(
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
    dispositivo_id: String,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let actor = exigir_operador_escaner(&bd, token.as_deref())?;
    let estado = gestor.aprobar_dispositivo(&bd, &dispositivo_id)?;
    bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "escaner.aprobar_dispositivo",
            "escaner_movil",
            None,
            &format!("Dispositivo aprobado: {dispositivo_id}"),
        )
    })?;
    Ok(estado)
}

/// Revoca un celular conectado o todos (`"*"`) (`pos.sell`, `catalog.edit` o `config.manage`).
#[tauri::command]
pub fn revocar_dispositivo_escaner(
    bd: State<'_, BaseDatos>,
    gestor: State<'_, GestorEscanerMovil>,
    token: Option<String>,
    dispositivo_id: String,
) -> Result<EstadoServidorEscaner, ErrorMostrador> {
    let actor = exigir_operador_escaner(&bd, token.as_deref())?;
    let estado = gestor.revocar_dispositivo(&bd, &dispositivo_id)?;
    bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "escaner.revocar_dispositivo",
            "escaner_movil",
            None,
            &format!("Dispositivo revocado: {dispositivo_id}"),
        )
    })?;
    Ok(estado)
}

/// Lista los borradores de conteo móvil (`catalog.edit`, `catalog.view` o `pos.sell`).
#[tauri::command]
pub fn listar_conteos_moviles(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    solo_pendientes: Option<bool>,
) -> Result<Vec<ConteoMovilItem>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("catalog.edit")
            && !actor.tiene_permiso("catalog.view")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar conteos móviles.".to_string(),
            ));
        }
        escaner::listar_conteos_moviles(conn, solo_pendientes.unwrap_or(true))
    })
}

/// Aplica borradores de conteo móvil al stock real vía Kardex (requiere `catalog.edit`).
///
/// `modo_conteo` acepta `"sumar"` (por defecto seguro si se omite) o `"fijar"` (permite `0`).
#[tauri::command]
pub fn aplicar_conteo_movil(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    ids: Vec<i64>,
    modo_conteo: Option<String>,
) -> Result<ResultadoAplicarConteo, ErrorMostrador> {
    let modo = ModoConteoMovil::desde_parametro(modo_conteo.as_deref())?;
    bd.con_conexion(|conn| {
        let actor = exigir_permiso(conn, token.as_deref(), "catalog.edit")?;
        escaner::aplicar_conteo_movil(conn, &actor, &ids, modo)
    })
}

/// Descarta borradores de conteo móvil sin modificar stock (requiere `catalog.edit`).
#[tauri::command]
pub fn descartar_conteo_movil(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    ids: Vec<i64>,
) -> Result<usize, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = exigir_permiso(conn, token.as_deref(), "catalog.edit")?;
        escaner::descartar_conteo_movil(conn, &actor, &ids)
    })
}

/// Devuelve el comando de ayuda de Firewall de Windows (perfil `Private` únicamente; nunca eleva UAC).
#[tauri::command]
pub fn obtener_comando_firewall_escaner(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<String, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        Ok(escaner::comando_firewall_windows(
            PUERTO_HTTPS_DEFECTO,
            PUERTO_HTTP_FALLBACK_DEFECTO,
        ))
    })
}
