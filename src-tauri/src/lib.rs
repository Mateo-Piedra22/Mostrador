//! Biblioteca principal de Mostrador — ArgenPOS Lite Local (Tauri v2 + SQLite WAL).

pub mod actualizador;
pub mod arca;
pub mod catalogo;
pub mod comandos;
pub mod core;
pub mod db;
pub mod error;
pub mod escaner;
pub mod impresion;
pub mod reportes;
pub mod seguridad;
pub mod transacciones;

#[cfg(test)]
mod fase11_tests;
#[cfg(test)]
mod fase16_tests;
#[cfg(test)]
mod fase8_tests;
#[cfg(test)]
mod fase9_tests;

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
        .manage(crate::escaner::servidor::GestorEscanerMovil::nuevo())
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                // Espera inicial para no retrasar el arranque del mostrador
                std::thread::sleep(std::time::Duration::from_secs(30));
                loop {
                    if let Some(bd_state) = handle.try_state::<BaseDatos>() {
                        let dir = bd_state.dir_datos().to_path_buf();
                        let res = bd_state.con_conexion(|conn| {
                            if crate::reportes::respaldos::debe_ejecutar_respaldo_automatico(conn)?
                            {
                                crate::reportes::respaldos::crear_respaldo_comprimido(conn, &dir)?;
                            }
                            Ok(())
                        });
                        if let Err(err) = res {
                            eprintln!("Advertencia en scheduler de respaldos: {err}");
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_secs(900));
                }
            });
            let handle_arca = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(60));
                loop {
                    if let Some(bd_state) = handle_arca.try_state::<BaseDatos>() {
                        let dir = bd_state.dir_datos().to_path_buf();
                        let activo = bd_state
                            .con_conexion(|conn| {
                                let mod_a: i64 = conn
                                    .query_row(
                                        "SELECT mod_arca_fiscal FROM perfil_comercio WHERE id = 1",
                                        [],
                                        |r| r.get(0),
                                    )
                                    .unwrap_or(0);
                                let cfg_a = crate::arca::wsfe::obtener_config_arca(conn)?;
                                Ok(mod_a != 0 && cfg_a.habilitado && cfg_a.emision_automatica)
                            })
                            .unwrap_or(false);
                        if activo {
                            if let Ok(transporte) =
                                crate::arca::transporte::TransporteReqwest::nuevo()
                            {
                                if let Err(err) = crate::arca::wsfe::procesar_cola_arca_sin_lock(
                                    &bd_state,
                                    &dir,
                                    &transporte,
                                    None,
                                ) {
                                    eprintln!("Advertencia en worker ARCA automático: {err}");
                                }
                            }
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_secs(120));
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            comandos::obtener_estado_sistema,
            comandos::obtener_perfil_comercio,
            comandos::guardar_perfil_comercio,
            comandos::actualizar_modulos_rubro,
            comandos::obtener_preset_rubro,
            comandos::migrar_desde_legacy_json,
            comandos::crear_respaldo_manual,
            comandos::seguridad::listar_catalogo_permisos,
            comandos::seguridad::listar_usuarios_login,
            comandos::seguridad::obtener_sesion_actual,
            comandos::seguridad::iniciar_sesion,
            comandos::seguridad::cerrar_sesion,
            comandos::seguridad::listar_supervisores_autorizacion,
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
            comandos::transacciones::exportar_datos_cliente,
            comandos::transacciones::anonimizar_cliente,
            comandos::transacciones::registrar_pago_cliente,
            comandos::transacciones::anular_pago_cliente,
            comandos::transacciones::listar_presupuestos,
            comandos::transacciones::obtener_presupuesto,
            comandos::transacciones::guardar_presupuesto,
            comandos::transacciones::reabrir_presupuesto,
            comandos::transacciones::eliminar_presupuesto,
            comandos::transacciones::preparar_conversion_presupuesto,
            comandos::catalogo::listar_categorias,
            comandos::catalogo::guardar_categoria,
            comandos::catalogo::listar_unidades,
            comandos::catalogo::guardar_unidad,
            comandos::catalogo::listar_alicuotas_iva,
            comandos::catalogo::listar_listas_precios,
            comandos::catalogo::guardar_lista_precio,
            comandos::catalogo::listar_productos_catalogo,
            comandos::catalogo::obtener_producto_detalle,
            comandos::catalogo::guardar_producto,
            comandos::catalogo::ajustar_stock,
            comandos::catalogo::listar_kardex,
            comandos::catalogo::previsualizar_aumento_masivo,
            comandos::catalogo::aplicar_aumento_masivo,
            comandos::catalogo::listar_historial_precios,
            comandos::catalogo::listar_promociones,
            comandos::catalogo::guardar_promocion,
            comandos::catalogo::obtener_config_balanza,
            comandos::catalogo::guardar_config_balanza,
            comandos::catalogo::parsear_etiqueta_balanza,
            comandos::catalogo::resolver_codigo_barras_pos,
            comandos::catalogo::listar_proveedores,
            comandos::catalogo::guardar_proveedor,
            comandos::catalogo::registrar_compra,
            comandos::catalogo::listar_compras,
            comandos::catalogo::registrar_pago_proveedor,
            comandos::catalogo::listar_movimientos_proveedor,
            comandos::catalogo::obtener_ultimo_costo_producto,
            comandos::catalogo::guardar_imagen_producto,
            comandos::catalogo::guardar_imagen_variante,
            comandos::catalogo::eliminar_imagen_producto,
            comandos::catalogo::eliminar_imagen_variante,
            comandos::catalogo::obtener_imagen_data_url,
            comandos::catalogo::limpiar_imagenes_huerfanas,
            comandos::catalogo::previsualizar_proximo_sku,
            comandos::catalogo::generar_skus_faltantes,
            comandos::catalogo::previsualizar_importacion_csv,
            comandos::catalogo::importar_productos_csv,
            comandos::catalogo::listar_series_producto,
            comandos::catalogo::guardar_serie_producto,
            comandos::reportes_impresion::obtener_config_impresora,
            comandos::reportes_impresion::guardar_config_impresora,
            comandos::reportes_impresion::listar_impresoras_sistema,
            comandos::reportes_impresion::imprimir_ticket_prueba,
            comandos::reportes_impresion::obtener_comprobante_venta,
            comandos::reportes_impresion::imprimir_venta_ticket,
            comandos::reportes_impresion::imprimir_reporte_z,
            comandos::reportes_impresion::abrir_cajon_dinero,
            comandos::reportes_impresion::generar_etiqueta_svg,
            comandos::reportes_impresion::generar_etiqueta_geometria,
            comandos::reportes_impresion::generar_reporte_pnl,
            comandos::reportes_impresion::exportar_csv_reporte,
            comandos::reportes_impresion::obtener_config_respaldo,
            comandos::reportes_impresion::guardar_config_respaldo,
            comandos::reportes_impresion::crear_respaldo_comprimido,
            comandos::reportes_impresion::listar_respaldos,
            comandos::reportes_impresion::restaurar_respaldo,
            comandos::reportes_impresion::obtener_alertas_operativas,
            comandos::reportes_impresion::buscar_rapido_global,
            comandos::reportes_impresion::exportar_diagnostico_soporte,
            comandos::arca::obtener_config_arca,
            comandos::arca::guardar_config_arca,
            comandos::arca::cargar_credencial_arca,
            comandos::arca::listar_cola_arca,
            comandos::arca::encolar_venta_arca,
            comandos::arca::procesar_cola_arca,
            comandos::arca::reintentar_item_arca,
            comandos::arca::obtener_config_cobro_digital,
            comandos::arca::guardar_config_cobro_digital,
            comandos::arca::generar_qr_cobro,
            comandos::arca::guardar_token_mercadopago,
            comandos::arca::eliminar_token_mercadopago,
            comandos::arca::crear_orden_mercadopago_qr,
            comandos::arca::crear_intencion_mercadopago_point,
            comandos::arca::consultar_estado_cobro_digital,
            comandos::arca::cancelar_cobro_digital,
            comandos::arca::listar_cobros_digitales,
            comandos::escaner::obtener_config_escaner_hid,
            comandos::escaner::guardar_config_escaner_hid,
            comandos::escaner::obtener_estado_escaner_movil,
            comandos::escaner::iniciar_servidor_escaner_movil,
            comandos::escaner::detener_servidor_escaner_movil,
            comandos::escaner::cambiar_modo_escaner_movil,
            comandos::escaner::aprobar_dispositivo_escaner,
            comandos::escaner::revocar_dispositivo_escaner,
            comandos::escaner::listar_conteos_moviles,
            comandos::escaner::aplicar_conteo_movil,
            comandos::escaner::descartar_conteo_movil,
            comandos::escaner::obtener_comando_firewall_escaner,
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
            if let Some(escaner_state) =
                handle.try_state::<crate::escaner::servidor::GestorEscanerMovil>()
            {
                escaner_state.detener_sincrono();
            }
            if let Some(bd_state) = handle.try_state::<BaseDatos>() {
                bd_state.cerrar_limpiamente();
            }
        }
    });
}
