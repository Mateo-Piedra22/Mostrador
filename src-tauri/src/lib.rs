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
pub mod logging;
pub mod reportes;
pub mod seguridad;
pub mod transacciones;

#[cfg(test)]
mod auditoria_p0_tests;

#[cfg(test)]
mod auditoria_p1_tests;
#[cfg(test)]
mod fase11_tests;
#[cfg(test)]
mod fase16_tests;
#[cfg(test)]
mod fase17_tests;
#[cfg(test)]
mod fase19_escaner_tests;
#[cfg(test)]
mod fase19_tests;
#[cfg(test)]
mod fase21_tests;
#[cfg(test)]
mod fase8_tests;
#[cfg(test)]
mod fase9_tests;
#[cfg(test)]
mod smoke_real_tests;

use std::fs::{self, File, OpenOptions};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use tauri::{Manager, RunEvent};

use crate::db::BaseDatos;

/// Señal compartida para detener los hilos de fondo de forma limpia al cerrar la app (N-P2-19).
pub(crate) struct ControlHilosFondo {
    senal: Arc<(Mutex<bool>, Condvar)>,
    handles: Mutex<Vec<JoinHandle<()>>>,
}

impl ControlHilosFondo {
    fn nuevo() -> Self {
        Self {
            senal: Arc::new((Mutex::new(false), Condvar::new())),
            handles: Mutex::new(Vec::new()),
        }
    }

    fn registrar(&self, handle: JoinHandle<()>) {
        if let Ok(mut guard) = self.handles.lock() {
            guard.push(handle);
        }
    }

    pub(crate) fn detener_y_esperar(&self) {
        let (lock, cvar) = &*self.senal;
        if let Ok(mut stop) = lock.lock() {
            *stop = true;
            cvar.notify_all();
        }
        if let Ok(mut guard) = self.handles.lock() {
            for handle in guard.drain(..) {
                if handle.join().is_err() {
                    eprintln!("Un hilo de fondo finalizó con error al cerrar Mostrador.");
                }
            }
        }
    }
}

/// Espera `duracion` o hasta que se solicite apagado. Devuelve `true` si debe detenerse.
fn esperar_o_apagar(senal: &(Mutex<bool>, Condvar), duracion: Duration) -> bool {
    let (lock, cvar) = senal;
    let Ok(guard) = lock.lock() else {
        return true;
    };
    if *guard {
        return true;
    }
    match cvar.wait_timeout(guard, duracion) {
        Ok((g, _)) => *g,
        Err(_) => true,
    }
}

/// Intenta adquirir el bloqueo de instancia única `<dir_datos>/mostrador.lock` (N-P1-24).
pub(crate) fn adquirir_lock_instancia(dir_datos: &Path) -> Result<Option<File>, std::io::Error> {
    fs::create_dir_all(dir_datos)?;
    let ruta = dir_datos.join("mostrador.lock");
    let archivo = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(ruta)?;
    match archivo.try_lock() {
        Ok(()) => Ok(Some(archivo)),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(err)) => Err(err),
    }
}

/// Inicializa y ejecuta la aplicación de escritorio Mostrador.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dir_datos = BaseDatos::resolver_dir_datos();
    if logging::ruta_en_onedrive(&dir_datos) {
        let aviso = format!(
            "La carpeta de datos '{}' está dentro de OneDrive. Esto puede corromper SQLite WAL; mové los datos fuera de OneDrive (ej. %LOCALAPPDATA%).",
            dir_datos.display()
        );
        eprintln!("Advertencia: {aviso}");
        logging::escribir_log_archivo(&dir_datos, "WARN", "arranque", &aviso);
    }
    let _lock_instancia = match adquirir_lock_instancia(&dir_datos) {
        Ok(Some(f)) => f,
        Ok(None) => {
            logging::mostrar_error_fatal(
                &dir_datos,
                "Mostrador ya está abierto",
                "Ya existe otra instancia de Mostrador usando esta base de datos. Cerrá la ventana abierta antes de volver a iniciar.",
            );
            std::process::exit(1);
        }
        Err(e) => {
            logging::mostrar_error_fatal(
                &dir_datos,
                "Error al iniciar Mostrador",
                &format!(
                    "No se pudo verificar el bloqueo de instancia única en {}: {e}",
                    dir_datos.display()
                ),
            );
            std::process::exit(1);
        }
    };

    let bd = match BaseDatos::abrir(&dir_datos) {
        Ok(b) => b,
        Err(e) => {
            logging::mostrar_error_fatal(
                &dir_datos,
                "Error al iniciar Mostrador",
                &format!(
                    "Error fatal al abrir la base de datos SQLite en {}: {e}",
                    dir_datos.display()
                ),
            );
            std::process::exit(1);
        }
    };

    let control_hilos = ControlHilosFondo::nuevo();
    let senal_respaldos = Arc::clone(&control_hilos.senal);
    let senal_arca = Arc::clone(&control_hilos.senal);

    let app_res = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(bd)
        .manage(control_hilos)
        .manage(crate::escaner::servidor::GestorEscanerMovil::nuevo())
        .setup(move |app| {
            let handle = app.handle().clone();
            let h_respaldos = std::thread::spawn(move || {
                if esperar_o_apagar(&senal_respaldos, Duration::from_secs(30)) {
                    return;
                }
                loop {
                    if let Some(bd_state) = handle.try_state::<BaseDatos>() {
                        let dir = bd_state.dir_datos().to_path_buf();
                        let res_check = bd_state.con_conexion(|conn| {
                            crate::db::purgar_datos_historicos(conn)?;
                            crate::reportes::respaldos::debe_ejecutar_respaldo_automatico(conn)
                        });
                        match res_check {
                            Ok(true) => {
                                if let Err(err) =
                                    crate::reportes::respaldos::crear_respaldo_comprimido_sin_lock(
                                        &bd_state, &dir,
                                    )
                                {
                                    let msg = format!("Advertencia en scheduler de respaldos: {err}");
                                    logging::escribir_log_archivo(&dir, "WARN", "respaldos", &msg);
                                    if let Err(err_db) = bd_state.con_conexion(|conn| {
                                        logging::registrar_error_db(
                                            conn,
                                            "worker_respaldos",
                                            err.codigo(),
                                            &msg,
                                            "scheduler_automatico",
                                        )
                                    }) {
                                        eprintln!("No se pudo guardar error de respaldo: {err_db}");
                                    }
                                }
                            }
                            Ok(false) => {}
                            Err(err) => {
                                let msg = format!(
                                    "Error consultando programación de respaldos: {err}"
                                );
                                logging::escribir_log_archivo(&dir, "ERROR", "respaldos", &msg);
                            }
                        }
                    }
                    if esperar_o_apagar(&senal_respaldos, Duration::from_secs(900)) {
                        break;
                    }
                }
            });
            let handle_arca = app.handle().clone();
            let h_arca = std::thread::spawn(move || {
                if esperar_o_apagar(&senal_arca, Duration::from_secs(60)) {
                    return;
                }
                loop {
                    if let Some(bd_state) = handle_arca.try_state::<BaseDatos>() {
                        let dir = bd_state.dir_datos().to_path_buf();
                        let res_activo = bd_state.con_conexion(|conn| {
                            let mod_a: i64 = conn.query_row(
                                "SELECT mod_arca_fiscal FROM perfil_comercio WHERE id = 1",
                                [],
                                |r| r.get(0),
                            )?;
                            let cfg_a = crate::arca::wsfe::obtener_config_arca(conn)?;
                            Ok(mod_a != 0 && cfg_a.habilitado && cfg_a.emision_automatica)
                        });
                        match res_activo {
                            Ok(true) => {
                                match crate::arca::transporte::TransporteReqwest::nuevo() {
                                    Ok(transporte) => {
                                        if let Err(err) =
                                            crate::arca::wsfe::procesar_cola_arca_sin_lock(
                                                &bd_state,
                                                &dir,
                                                &transporte,
                                                None,
                                            )
                                        {
                                            let msg =
                                                format!("Advertencia en worker ARCA automático: {err}");
                                            logging::escribir_log_archivo(
                                                &dir, "WARN", "arca", &msg,
                                            );
                                            if let Err(err_db) = bd_state.con_conexion(|conn| {
                                                logging::registrar_error_db(
                                                    conn,
                                                    "worker_arca",
                                                    err.codigo(),
                                                    &msg,
                                                    "cola_automatica",
                                                )
                                            }) {
                                                eprintln!(
                                                    "No se pudo guardar error de worker ARCA: {err_db}"
                                                );
                                            }
                                        }
                                    }
                                    Err(err) => {
                                        logging::escribir_log_archivo(
                                            &dir,
                                            "ERROR",
                                            "arca",
                                            &format!("No se pudo crear cliente HTTPS ARCA: {err}"),
                                        );
                                    }
                                }
                            }
                            Ok(false) => {}
                            Err(err) => {
                                logging::escribir_log_archivo(
                                    &dir,
                                    "ERROR",
                                    "arca",
                                    &format!("Error consultando configuración ARCA: {err}"),
                                );
                            }
                        }
                    }
                    if esperar_o_apagar(&senal_arca, Duration::from_secs(120)) {
                        break;
                    }
                }
            });
            if let Some(ctrl) = app.try_state::<ControlHilosFondo>() {
                ctrl.registrar(h_respaldos);
                ctrl.registrar(h_arca);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            comandos::obtener_estado_sistema,
            comandos::registrar_error_front,
            comandos::obtener_perfil_comercio,
            comandos::guardar_perfil_comercio,
            comandos::guardar_preferencias_ui,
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
            comandos::transacciones::listar_denominaciones_efectivo,
            comandos::transacciones::listar_productos_pos,
            comandos::transacciones::obtener_carrito_y_esperas,
            comandos::transacciones::guardar_carrito_activo,
            comandos::transacciones::aparcar_carrito,
            comandos::transacciones::retomar_carrito,
            comandos::transacciones::descartar_carrito_espera,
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
            comandos::reportes_impresion::generar_etiqueta_geometria,
            comandos::reportes_impresion::generar_reporte_pnl,
            comandos::reportes_impresion::exportar_csv_reporte,
            comandos::reportes_impresion::obtener_config_respaldo,
            comandos::reportes_impresion::guardar_config_respaldo,
            comandos::reportes_impresion::crear_respaldo_comprimido,
            comandos::reportes_impresion::listar_respaldos,
            comandos::reportes_impresion::restaurar_respaldo,
            comandos::reportes_impresion::obtener_alertas_operativas,
            comandos::reportes_impresion::descartar_alerta,
            comandos::reportes_impresion::restaurar_alertas_descartadas,
            comandos::reportes_impresion::buscar_rapido_global,
            comandos::reportes_impresion::exportar_diagnostico_soporte,
            comandos::arca::obtener_config_arca,
            comandos::arca::guardar_config_arca,
            comandos::arca::cargar_credencial_arca,
            comandos::arca::listar_cola_arca,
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
            comandos::escaner::extender_sesion_escaner_movil,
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
            actualizador::obtener_historial_cambios,
        ])
        .build(tauri::generate_context!());

    let app = match app_res {
        Ok(a) => a,
        Err(e) => {
            logging::mostrar_error_fatal(
                &dir_datos,
                "Error al iniciar Mostrador",
                &format!("Error fatal al construir la aplicación Tauri: {e}"),
            );
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            if let Some(ctrl) = handle.try_state::<ControlHilosFondo>() {
                ctrl.detener_y_esperar();
            }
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

#[cfg(test)]
mod tests_r2_instancia {
    use super::*;

    #[test]
    fn lock_instancia_unica_rechaza_segunda_apertura_y_libera_al_cerrar(
    ) -> Result<(), crate::error::ErrorMostrador> {
        let dir = std::env::temp_dir().join(format!(
            "mostrador_lock_r2_{}_{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let primero = adquirir_lock_instancia(&dir)?;
        assert!(primero.is_some());
        let segundo = adquirir_lock_instancia(&dir)?;
        assert!(segundo.is_none());
        drop(primero);
        let tercero = adquirir_lock_instancia(&dir)?;
        assert!(tercero.is_some());
        drop(tercero);
        if let Err(err) = fs::remove_dir_all(&dir) {
            eprintln!("No se pudo limpiar temp dir lock r2: {err}");
        }
        Ok(())
    }
}
