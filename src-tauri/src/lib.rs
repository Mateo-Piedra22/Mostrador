//! Biblioteca principal de Mostrador — ArgenPOS Lite Local (Tauri v2 + SQLite WAL).

pub mod actualizador;
pub mod comandos;
pub mod core;
pub mod db;
pub mod error;

use tauri::{Manager, RunEvent};

use crate::db::BaseDatos;

/// Inicializa y ejecuta la aplicación de escritorio Mostrador.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dir_datos = BaseDatos::resolver_dir_datos();
    let bd = match BaseDatos::abrir(&dir_datos) {
        Ok(b) => b,
        Err(e) => {
            eprintln!(
                "Error fatal al abrir la base de datos SQLite en {}: {e}",
                dir_datos.display()
            );
            std::process::exit(1);
        }
    };

    let app_res = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(bd)
        .invoke_handler(tauri::generate_handler![
            comandos::obtener_estado_sistema,
            comandos::actualizar_modulos_rubro,
            comandos::obtener_preset_rubro,
            comandos::migrar_desde_legacy_json,
            comandos::crear_respaldo_manual,
            actualizador::verificar_actualizacion,
            actualizador::instalar_actualizacion,
        ])
        .build(tauri::generate_context!());

    let app = match app_res {
        Ok(a) => a,
        Err(e) => {
            eprintln!("Error fatal al construir la aplicación Tauri: {e}");
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            if let Some(bd_state) = handle.try_state::<BaseDatos>() {
                bd_state.cerrar_limpiamente();
            }
        }
    });
}
