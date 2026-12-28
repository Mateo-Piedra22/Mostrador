//! Comandos IPC de Tauri para impresión ESC/POS, etiquetas, reportes P&L y respaldos (Fase 4).

use tauri::State;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::impresion::escpos::{self, ConfigImpresora, DatosTicket, LineaTicket};
use crate::impresion::etiquetas::{self, GeometriaEtiqueta};
use crate::reportes::pnl::{self, ReportePnl};
use crate::reportes::respaldos::{self, ArchivoRespaldo, ConfigRespaldo};
use crate::seguridad::exigir_permiso;

/// Obtiene la configuración de la impresora térmica.
#[tauri::command]
pub fn obtener_config_impresora(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigImpresora, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "prints.manage"))?;
    bd.con_conexion(|conn| escpos::obtener_config_impresora(conn))
}

/// Guarda la configuración de la impresora térmica.
#[tauri::command]
pub fn guardar_config_impresora(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigImpresora,
) -> Result<ConfigImpresora, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| escpos::guardar_config_impresora(conn, &cfg))
}

/// Imprime un ticket térmico de prueba usando la configuración activa.
#[tauri::command]
pub fn imprimir_ticket_prueba(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<String, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "prints.manage"))?;
    let cfg = bd.con_conexion(|conn| escpos::obtener_config_impresora(conn))?;
    let bytes = escpos::generar_bytes_ticket(
        &DatosTicket {
            comercio: "Mostrador".to_string(),
            subtitulo: "ArgenPOS Lite — Prueba térmica".to_string(),
            numero: "#PRUEBA".to_string(),
            fecha: crate::core::fecha::ahora_local_iso(),
            cliente: "Consumidor final".to_string(),
            items: vec![LineaTicket {
                nombre: "Artículo de prueba (ñ/á/é/í/ó/ú)".to_string(),
                cantidad_texto: "1 u.".to_string(),
                total_texto: "$ 1.000,00".to_string(),
            }],
            total_texto: "$ 1.000,00".to_string(),
            pagos: vec![("Efectivo".to_string(), "$ 1.000,00".to_string())],
            vuelto_texto: None,
            qr_contenido: None,
            pie: "Impresión térmica configurada correctamente.".to_string(),
        },
        &cfg,
    );
    match cfg.tipo_conexion.as_str() {
        "tcp" => {
            escpos::enviar_tcp_9100(&cfg.host_tcp, cfg.puerto_tcp, &bytes)?;
            Ok(format!(
                "Ticket de prueba enviado por TCP a {}:{}.",
                cfg.host_tcp, cfg.puerto_tcp
            ))
        }
        "spooler" => {
            escpos::enviar_spooler_windows(&cfg.nombre_spooler, &bytes)?;
            Ok(format!(
                "Ticket de prueba enviado al spooler '{}'.",
                cfg.nombre_spooler
            ))
        }
        _ => Ok(format!(
            "Ticket ESC/POS generado ({} bytes, {} cols). Usá el diálogo de impresión del navegador.",
            bytes.len(),
            escpos::columnas_por_ancho(cfg.ancho_mm)
        )),
    }
}

/// Envía el pulso de apertura al cajón de dinero conectado a la impresora térmica.
#[tauri::command]
pub fn abrir_cajon_dinero(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<String, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "cash.movement"))?;
    let cfg = bd.con_conexion(|conn| escpos::obtener_config_impresora(conn))?;
    let bytes = escpos::comando_abrir_cajon();
    match cfg.tipo_conexion.as_str() {
        "tcp" => {
            escpos::enviar_tcp_9100(&cfg.host_tcp, cfg.puerto_tcp, &bytes)?;
            Ok("Pulso de apertura enviado por TCP.".to_string())
        }
        "spooler" => {
            escpos::enviar_spooler_windows(&cfg.nombre_spooler, &bytes)?;
            Ok("Pulso de apertura enviado al spooler.".to_string())
        }
        _ => Err(ErrorMostrador::Validacion(
            "Configurá una impresora TCP o Spooler para abrir el cajón de dinero.".to_string(),
        )),
    }
}

/// Genera un código de barras vectorial SVG (EAN-13 o Code 128B).
#[tauri::command]
pub fn generar_etiqueta_svg(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    formato: String,
    codigo: String,
) -> Result<String, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "prints.manage"))?;
    if formato.eq_ignore_ascii_case("ean13") {
        etiquetas::generar_svg_ean13(&codigo)
    } else {
        etiquetas::generar_svg_code128(&codigo)
    }
}

/// Genera la geometría estructurada (JSON) de un código EAN-13 o Code 128B para renderizado JSX sin XSS (`BE-30`).
#[tauri::command]
pub fn generar_etiqueta_geometria(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    formato: String,
    codigo: String,
) -> Result<GeometriaEtiqueta, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "prints.manage"))?;
    if formato.eq_ignore_ascii_case("ean13") {
        etiquetas::generar_geometria_ean13(&codigo)
    } else {
        etiquetas::generar_geometria_code128(&codigo)
    }
}

/// Genera el reporte P&L real, ranking ABC y alertas operativas para un rango de fechas.
#[tauri::command]
pub fn generar_reporte_pnl(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    desde: String,
    hasta: String,
) -> Result<ReportePnl, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "reports.view"))?;
    bd.con_conexion(|conn| pnl::generar_reporte_pnl(conn, &desde, &hasta))
}

/// Obtiene la configuración de respaldos comprimidos.
#[tauri::command]
pub fn obtener_config_respaldo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigRespaldo, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    bd.con_conexion(|conn| respaldos::obtener_config_respaldo(conn))
}

/// Guarda la configuración de respaldos comprimidos.
#[tauri::command]
pub fn guardar_config_respaldo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigRespaldo,
) -> Result<ConfigRespaldo, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    bd.con_conexion(|conn| respaldos::guardar_config_respaldo(conn, &cfg))
}

/// Crea un respaldo SQLite comprimido `.sqlite.gz` aplicando retención (`BE-33`).
#[tauri::command]
pub fn crear_respaldo_comprimido(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ArchivoRespaldo, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| respaldos::crear_respaldo_comprimido(conn, &dir))
}

/// Lista los respaldos guardados en disco (`BE-33`).
#[tauri::command]
pub fn listar_respaldos(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<ArchivoRespaldo>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    respaldos::listar_respaldos(bd.dir_datos())
}
