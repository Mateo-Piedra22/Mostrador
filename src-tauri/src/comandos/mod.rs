//! Comandos IPC de Tauri expuestos por Mostrador (Fase 0 + Fase 1 RBAC).

pub mod arca;
pub mod catalogo;
pub mod escaner;
pub mod reportes_impresion;
pub mod seguridad;
pub mod transacciones;

use tauri::{AppHandle, State};

use crate::db::migracion_legacy::{self, ResumenMigracionLegacy};
use crate::db::perfil::{self, PerfilComercio, PerfilComercioEntrada};
use crate::db::semilla::ModulosRubro;
use crate::db::{BaseDatos, EstadoSistema};
use crate::error::ErrorMostrador;
use crate::seguridad as svc_seg;

/// Devuelve el perfil completo del comercio con sesión válida, o la versión pública mínima sin sesión.
#[tauri::command]
pub fn obtener_perfil_comercio(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<PerfilComercio, ErrorMostrador> {
    bd.con_conexion(
        |conn| match svc_seg::resolver_sesion(conn, token.as_deref()) {
            Ok(_) => perfil::obtener_perfil_completo(conn),
            Err(_) => perfil::obtener_perfil_publico(conn),
        },
    )
}

/// Valida y actualiza el perfil completo del comercio (requiere `config.manage`).
#[tauri::command]
pub fn guardar_perfil_comercio(
    token: Option<String>,
    perfil: PerfilComercioEntrada,
    bd: State<'_, BaseDatos>,
) -> Result<PerfilComercio, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = svc_seg::exigir_permiso(conn, token.as_deref(), "config.manage")?;
        perfil::guardar_perfil_comercio(conn, &actor, &perfil)
    })
}

/// Devuelve el estado operativo del sistema.
/// Sin sesión oculta `ruta_bd` y conteos; `ruta_bd` requiere `config.manage` (`BE-06`).
#[tauri::command]
pub fn obtener_estado_sistema(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<EstadoSistema, ErrorMostrador> {
    let version = app.package_info().version.to_string();
    let (mostrar_ruta, mostrar_conteos) =
        match bd.con_conexion(|conn| svc_seg::resolver_sesion(conn, token.as_deref())) {
            Ok(ctx) => (
                !ctx.seguridad_activa || ctx.tiene_permiso("config.manage"),
                true,
            ),
            Err(_) => (false, false),
        };
    bd.obtener_estado(&version, mostrar_ruta, mostrar_conteos)
}

/// Actualiza el perfil multirubro y los módulos activos en una sola transacción auditada (`BE-34`).
#[tauri::command]
pub fn actualizar_modulos_rubro(
    token: Option<String>,
    modulos: ModulosRubro,
    bd: State<'_, BaseDatos>,
) -> Result<ModulosRubro, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = svc_seg::exigir_permiso(conn, token.as_deref(), "config.manage")?;
        let tx = conn.transaction()?;
        let actualizado = BaseDatos::actualizar_modulos_con_conn(&tx, &modulos)?;
        svc_seg::registrar_auditoria(
            &tx,
            Some(&actor),
            "rubro_modulos",
            "perfil_comercio",
            Some(1),
            &format!("Perfil actualizado a '{}'", modulos.rubro_activo),
        )?;
        tx.commit()?;
        Ok(actualizado)
    })
}

/// Devuelve la configuración de módulos sugerida para un perfil de rubro.
#[tauri::command]
pub fn obtener_preset_rubro(rubro: String) -> ModulosRubro {
    ModulosRubro::para_rubro(&rubro)
}

/// Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite (requiere `backup.manage`).
#[tauri::command]
pub fn migrar_desde_legacy_json(
    token: Option<String>,
    raw_json: String,
    bd: State<'_, BaseDatos>,
) -> Result<ResumenMigracionLegacy, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = svc_seg::exigir_permiso(conn, token.as_deref(), "backup.manage")?;
        let res = migracion_legacy::migrar_json_legacy(conn, &raw_json)?;
        svc_seg::revocar_todas_las_sesiones(conn)?;
        svc_seg::registrar_auditoria(
            conn,
            Some(&actor),
            "migracion_legacy",
            "sistema",
            None,
            &format!(
                "Migración v{}: {} productos, {} clientes, {} ventas",
                res.schema_origen, res.productos, res.clientes, res.ventas
            ),
        )?;
        Ok(res)
    })
}

/// Genera un respaldo SQLite consistente en caliente unificado en `<dir_datos>/respaldos/` (requiere `backup.manage`).
#[tauri::command]
pub fn crear_respaldo_manual(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<String, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| svc_seg::exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    let ruta = bd.crear_respaldo_en_caliente()?;
    let ruta_str = ruta.to_string_lossy().to_string();
    bd.con_conexion(|conn| {
        svc_seg::registrar_auditoria(
            conn,
            Some(&actor),
            "respaldo_manual",
            "backup",
            None,
            &format!("Respaldo creado en {ruta_str}"),
        )
    })?;
    Ok(ruta_str)
}
