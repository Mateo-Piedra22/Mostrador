//! Comandos IPC de seguridad, autenticación, usuarios, roles y auditoría.

use tauri::State;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad::permisos::{PermisoInfo, CATALOGO_PERMISOS};
use crate::seguridad::{
    self, AutorizacionSupervisor, ConfigSeguridad, ContextoSesion, EntradaAuditoria, EntradaRol,
    EntradaUsuario, FiltroAuditoria, ResultadoLogin, RolDetalle, UsuarioLogin, UsuarioResumen,
};

/// Devuelve el catálogo oficial de permisos granulares en español.
#[tauri::command]
pub fn listar_catalogo_permisos() -> Vec<PermisoInfo> {
    CATALOGO_PERMISOS.to_vec()
}

/// Devuelve la lista mínima de usuarios activos con PIN para la pantalla de ingreso.
#[tauri::command]
pub fn listar_usuarios_login(
    bd: State<'_, BaseDatos>,
) -> Result<Vec<UsuarioLogin>, ErrorMostrador> {
    bd.con_conexion(|conn| seguridad::listar_usuarios_login(conn))
}

/// Resuelve el contexto de sesión efectivo a partir del token guardado en el cliente.
#[tauri::command]
pub fn obtener_sesion_actual(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<ContextoSesion, ErrorMostrador> {
    bd.con_conexion(|conn| seguridad::resolver_sesion(conn, token.as_deref()))
}

/// Inicia sesión con usuario y PIN (Argon2id fuera del lock y del hilo principal + rate-limiting).
#[tauri::command]
pub async fn iniciar_sesion(
    usuario_nombre: String,
    pin: String,
    bd: State<'_, BaseDatos>,
) -> Result<ResultadoLogin, ErrorMostrador> {
    let bd_clon = bd.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        seguridad::iniciar_sesion_sin_lock(&bd_clon, &usuario_nombre, &pin)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error iniciando sesión: {e}")))?
}

/// Cierra y revoca la sesión activa; detiene el escáner móvil solo si el token correspondía a una sesión válida.
#[tauri::command]
pub fn cerrar_sesion(
    token: String,
    gestor_escaner: State<'_, crate::escaner::servidor::GestorEscanerMovil>,
    bd: State<'_, BaseDatos>,
) -> Result<(), ErrorMostrador> {
    let revoco = bd.con_conexion(|conn| seguridad::cerrar_sesion_verificando(conn, &token))?;
    if revoco {
        gestor_escaner.detener_con_motivo(
            "sesion_cerrada",
            "Se cerró la sesión de usuario y se detuvo el escáner móvil.",
        );
    }
    Ok(())
}

/// Lista los supervisores activos con PIN que poseen el permiso requerido (`BE-19`).
#[tauri::command]
pub fn listar_supervisores_autorizacion(
    token: Option<String>,
    permiso: String,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<UsuarioLogin>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        seguridad::listar_supervisores_autorizacion(conn, &permiso)
    })
}

/// Solicita autorización puntual con PIN de supervisor fuera del lock y del hilo principal (`BE-04`, `BE-19`, `N-P1-22`).
#[tauri::command]
pub async fn autorizar_supervisor(
    token: Option<String>,
    usuario_supervisor: String,
    pin: String,
    permiso: String,
    motivo: String,
    bd: State<'_, BaseDatos>,
) -> Result<AutorizacionSupervisor, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| seguridad::resolver_sesion(conn, token.as_deref()))?;
    let bd_clon = bd.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        seguridad::autorizar_supervisor_sin_lock(
            &bd_clon,
            &actor,
            &usuario_supervisor,
            &pin,
            &permiso,
            &motivo,
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error en autorización de supervisor: {e}")))?
}

/// Lee las políticas de seguridad vigentes (requiere `config.manage` o `users.manage`, `BE-06`).
#[tauri::command]
pub fn obtener_config_seguridad(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<ConfigSeguridad, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("config.manage")
            && !actor.tiene_permiso("users.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar las políticas de seguridad.".to_string(),
            ));
        }
        seguridad::obtener_config_seguridad(conn)
    })
}

/// Actualiza las políticas de acceso (requiere `config.manage`).
#[tauri::command]
pub fn actualizar_config_seguridad(
    token: Option<String>,
    config: ConfigSeguridad,
    bd: State<'_, BaseDatos>,
) -> Result<ConfigSeguridad, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "config.manage")?;
        seguridad::actualizar_config_seguridad(conn, &actor, &config)
    })
}

/// Lista roles con su matriz de permisos (requiere `roles.manage` o `users.manage`).
#[tauri::command]
pub fn listar_roles(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<RolDetalle>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("roles.manage")
            && !actor.tiene_permiso("users.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar roles.".to_string(),
            ));
        }
        seguridad::listar_roles(conn)
    })
}

/// Crea o actualiza un rol y sus permisos (requiere `roles.manage`).
#[tauri::command]
pub fn guardar_rol(
    token: Option<String>,
    entrada: EntradaRol,
    bd: State<'_, BaseDatos>,
) -> Result<RolDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "roles.manage")?;
        seguridad::guardar_rol(conn, &actor, &entrada)
    })
}

/// Elimina un rol personalizado sin usuarios asignados (requiere `roles.manage`).
#[tauri::command]
pub fn eliminar_rol(
    token: Option<String>,
    rol_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<(), ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "roles.manage")?;
        seguridad::eliminar_rol(conn, &actor, rol_id)
    })
}

/// Lista todos los usuarios del sistema sin exponer hashes (requiere `users.manage`).
#[tauri::command]
pub fn listar_usuarios(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<UsuarioResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::exigir_permiso(conn, token.as_deref(), "users.manage")?;
        seguridad::listar_usuarios(conn)
    })
}

/// Crea o actualiza un usuario y su PIN Argon2id fuera del lock SQLite y del hilo IPC síncrono (`users.manage`).
#[tauri::command]
pub async fn guardar_usuario(
    token: Option<String>,
    entrada: EntradaUsuario,
    bd: State<'_, BaseDatos>,
) -> Result<UsuarioResumen, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| seguridad::exigir_permiso(conn, token.as_deref(), "users.manage"))?;
    let bd_clon = bd.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        seguridad::guardar_usuario_sin_lock(&bd_clon, &actor, &entrada)
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error guardando usuario: {e}")))?
}

/// Consulta el registro inmutable de auditoría (requiere `audit.view`).
#[tauri::command]
pub fn listar_auditoria(
    token: Option<String>,
    filtro: FiltroAuditoria,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<EntradaAuditoria>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::exigir_permiso(conn, token.as_deref(), "audit.view")?;
        seguridad::listar_auditoria(conn, &filtro)
    })
}
