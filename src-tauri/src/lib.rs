//! Biblioteca principal de Mostrador — ArgenPOS Lite Local (Tauri v2 + SQLite WAL).

pub mod actualizador;
pub mod comandos;
pub mod core;
pub mod db;
pub mod error;
pub mod seguridad;
pub mod transacciones;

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
            comandos::seguridad::listar_catalogo_permisos,
            comandos::seguridad::listar_usuarios_login,
            comandos::seguridad::obtener_sesion_actual,
            comandos::seguridad::iniciar_sesion,
            comandos::seguridad::cerrar_sesion,
            comandos::seguridad::autorizar_supervisor,
            comandos::seguridad::obtener_config_seguridad,
            comandos::seguridad::actualizar_config_seguridad,
            comandos::seguridad::listar_roles,
            comandos::seguridad::guardar_rol,
            comandos::seguridad::eliminar_rol,
            comandos::seguridad::listar_usuarios,
            comandos::seguridad::guardar_usuario,
            comandos::seguridad::listar_auditoria,
            comandos::transacciones::listar_medios_pago,
            comandos::transacciones::guardar_medio_pago,
            comandos::transacciones::listar_denominaciones_efectivo,
            comandos::transacciones::listar_productos_pos,
            comandos::transacciones::obtener_carrito_y_esperas,
            comandos::transacciones::guardar_carrito_activo,
            comandos::transacciones::aparcar_carrito,
            comandos::transacciones::retomar_carrito,
            comandos::transacciones::descartar_espera,
            comandos::transacciones::confirmar_venta,
            comandos::transacciones::listar_ventas,
            comandos::transacciones::obtener_venta_detalle,
            comandos::transacciones::anular_venta,
            comandos::transacciones::registrar_devolucion,
            comandos::transacciones::listar_devoluciones,
            comandos::transacciones::obtener_turno_activo,
            comandos::transacciones::abrir_turno,
            comandos::transacciones::registrar_movimiento_caja,
            comandos::transacciones::anular_movimiento_caja,
            comandos::transacciones::cerrar_turno,
            comandos::transacciones::listar_turnos,
            comandos::transacciones::listar_clientes,
            comandos::transacciones::guardar_cliente,
            comandos::transacciones::obtener_libro_cliente,
            comandos::transacciones::registrar_pago_cliente,
            comandos::transacciones::anular_pago_cliente,
            comandos::transacciones::listar_presupuestos,
            comandos::transacciones::obtener_presupuesto,
            comandos::transacciones::guardar_presupuesto,
            comandos::transacciones::reabrir_presupuesto,
            comandos::transacciones::eliminar_presupuesto,
            comandos::transacciones::preparar_conversion_presupuesto,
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
