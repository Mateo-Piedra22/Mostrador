//! Comandos IPC de Tauri expuestos por Mostrador (Fase 0: Fundación y Diagnóstico).

use tauri::{AppHandle, State};

use crate::db::migracion_legacy::{self, ResumenMigracionLegacy};
use crate::db::semilla::ModulosRubro;
use crate::db::{BaseDatos, EstadoSistema};
use crate::error::ErrorMostrador;

/// Devuelve el estado operativo del sistema: versión, ruta SQLite, modo WAL, integridad y conteos.
#[tauri::command]
pub fn obtener_estado_sistema(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
) -> Result<EstadoSistema, ErrorMostrador> {
    let version = app.package_info().version.to_string();
    bd.obtener_estado(&version)
}

/// Actualiza el perfil multirubro y los módulos activos del comercio.
#[tauri::command]
pub fn actualizar_modulos_rubro(
    modulos: ModulosRubro,
    bd: State<'_, BaseDatos>,
) -> Result<ModulosRubro, ErrorMostrador> {
    bd.actualizar_modulos(&modulos)
}

/// Devuelve la configuración de módulos sugerida para un perfil de rubro.
#[tauri::command]
pub fn obtener_preset_rubro(rubro: String) -> ModulosRubro {
    ModulosRubro::para_rubro(&rubro)
}

/// Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite en una transacción.
#[tauri::command]
pub fn migrar_desde_legacy_json(
    raw_json: String,
    bd: State<'_, BaseDatos>,
) -> Result<ResumenMigracionLegacy, ErrorMostrador> {
    bd.con_conexion(|conn| migracion_legacy::migrar_json_legacy(conn, &raw_json))
}

/// Genera un respaldo SQLite consistente en caliente en la carpeta `backups/`.
#[tauri::command]
pub fn crear_respaldo_manual(bd: State<'_, BaseDatos>) -> Result<String, ErrorMostrador> {
    let ruta = bd.crear_respaldo_en_caliente()?;
    Ok(ruta.to_string_lossy().to_string())
}
