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
            Ok(actor) => perfil::obtener_perfil_para_actor(conn, &actor),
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

/// Actualiza tema, paleta y preferencias de interfaz del comercio (requiere solo sesión activa).
#[tauri::command]
pub fn guardar_preferencias_ui(
    token: Option<String>,
    tema: Option<String>,
    paleta: Option<String>,
    preferencias: Option<serde_json::Value>,
    bd: State<'_, BaseDatos>,
) -> Result<PerfilComercio, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = svc_seg::resolver_sesion(conn, token.as_deref())?;
        perfil::guardar_preferencias_ui(
            conn,
            &actor,
            tema.as_deref(),
            paleta.as_deref(),
            preferencias.as_ref(),
        )
    })
}

/// Registra un error del frontend en `registro_errores` sin exigir sesión (un crash puede
/// ocurrir antes del login), aplicando sanitización, deduplicación, rate-limit y truncado.
#[tauri::command]
pub fn registrar_error_front(
    token: Option<String>,
    codigo: String,
    mensaje: String,
    stack: Option<String>,
    modulo: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<(), ErrorMostrador> {
    // El token es opcional a propósito: no se exige sesión para registrar un fallo.
    let _ = token;
    if !crate::logging::permitir_registro_front(&codigo, &mensaje) {
        return Ok(());
    }
    bd.con_conexion(|conn| {
        insertar_error_front(conn, &codigo, &mensaje, stack.as_deref(), modulo.as_deref())
    })
}

/// Inserta un error del frontend sanitizado en `registro_errores` con `mensaje` (máx. 1000) y
/// `contexto` JSON stack+módulo (máx. 4000 caracteres) acotados en caracteres Unicode.
pub fn insertar_error_front(
    conn: &rusqlite::Connection,
    codigo: &str,
    mensaje: &str,
    stack: Option<&str>,
    modulo: Option<&str>,
) -> Result<(), ErrorMostrador> {
    let contexto_completo = serde_json::json!({
        "modulo": modulo.unwrap_or(""),
        "stack": stack.unwrap_or(""),
    })
    .to_string();
    crate::logging::registrar_error_db(conn, "frontend", codigo, mensaje, &contexto_completo)
}

/// Devuelve el estado operativo del sistema.
/// Sin sesión oculta `ruta_bd` y conteos; `ruta_bd` y `verificar_integridad = true` requieren `config.manage` (`BE-06`).
#[tauri::command]
pub fn obtener_estado_sistema(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    verificar_integridad: Option<bool>,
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
    // Evitar DoS de `PRAGMA integrity_check` sin autorización explícita `config.manage`.
    let forzar_integridad = verificar_integridad.unwrap_or(false) && mostrar_ruta;
    bd.obtener_estado_con_verificacion(&version, mostrar_ruta, mostrar_conteos, forzar_integridad)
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

/// Genera un respaldo SQLite consistente en caliente unificado en `<dir_datos>/respaldos/` fuera del hilo principal (`backup.manage`).
#[tauri::command]
pub async fn crear_respaldo_manual(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<String, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| svc_seg::exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    let bd_clon = bd.inner().clone();
    let ruta = tauri::async_runtime::spawn_blocking(move || {
        crate::reportes::respaldos::con_lock_respaldos(|| bd_clon.crear_respaldo_en_caliente())
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error creando respaldo manual: {e}")))??;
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
