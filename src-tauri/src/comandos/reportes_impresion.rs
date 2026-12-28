//! Comandos IPC de Tauri para impresión ESC/POS, etiquetas, reportes P&L y respaldos (Fase 4).

use tauri::{AppHandle, State};

use crate::catalogo::importacion_csv::{self, ArchivoCsvExportado};
use crate::db::perfil;
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::impresion::comprobante::{self, ComprobanteVenta};
use crate::impresion::escpos::{self, ConfigImpresora, DatosTicket, InfoImpresora, LineaTicket};
use crate::impresion::etiquetas::{self, GeometriaEtiqueta};
use crate::reportes::operacion::{
    self, AlertasOperativas, ArchivoDiagnosticoExportado, ResultadosBusquedaGlobal,
};
use crate::reportes::pnl::{self, ReportePnl};
use crate::reportes::respaldos::{self, ArchivoRespaldo, ConfigRespaldo, ResultadoRestauracion};
use crate::seguridad::{self, exigir_permiso};
use crate::transacciones::caja;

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

/// Imprime un ticket térmico de prueba usando la configuración activa y `perfil_comercio` real.
#[tauri::command]
pub fn imprimir_ticket_prueba(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<String, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "prints.manage"))?;
    let (cfg, perf) = bd.con_conexion(|conn| {
        Ok((
            escpos::obtener_config_impresora(conn)?,
            perfil::obtener_perfil_completo(conn)?,
        ))
    })?;
    let mut sub = Vec::new();
    if !perf.razon_social.trim().is_empty() {
        sub.push(perf.razon_social.clone());
    }
    if !perf.cuit.trim().is_empty() {
        sub.push(format!("CUIT: {}", perf.cuit));
    }
    if !perf.direccion.trim().is_empty() {
        sub.push(perf.direccion.clone());
    }
    sub.push("Prueba térmica ESC/POS".to_string());
    let bytes = escpos::generar_bytes_ticket(
        &DatosTicket {
            comercio: perf.nombre_comercio,
            subtitulo: sub.join("\n"),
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
            pie: if perf.pie_ticket.trim().is_empty() {
                "Impresión térmica configurada correctamente.".to_string()
            } else {
                perf.pie_ticket
            },
        },
        &cfg,
    );
    escpos::enviar_por_config(&cfg, &bytes)
}

/// Enumera las impresoras reales instaladas en el sistema operativo.
#[tauri::command]
pub fn listar_impresoras_sistema(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<InfoImpresora>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("prints.manage")
            && !actor.tiene_permiso("config.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para listar impresoras del sistema.".to_string(),
            ));
        }
        Ok(())
    })?;
    escpos::listar_impresoras_sistema()
}

/// Construye el DTO estructurado completo de un comprobante de venta (RG 1415 `X` o fiscal real).
#[tauri::command]
pub fn obtener_comprobante_venta(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    venta_id: i64,
) -> Result<ComprobanteVenta, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("sales.view")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar comprobantes de venta.".to_string(),
            ));
        }
        comprobante::obtener_comprobante_venta(conn, venta_id)
    })
}

/// Imprime el ticket térmico ESC/POS de una venta (`X` RG 1415, fiscal real o Ticket de cambio sin precios).
#[tauri::command]
pub fn imprimir_venta_ticket(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    venta_id: i64,
    formato: Option<String>,
    es_cambio: Option<bool>,
) -> Result<String, ErrorMostrador> {
    let (mut cfg, cmp) = bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("prints.manage")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para imprimir tickets de venta.".to_string(),
            ));
        }
        Ok((
            escpos::obtener_config_impresora(conn)?,
            comprobante::obtener_comprobante_venta(conn, venta_id)?,
        ))
    })?;
    if let Some(fmt) = formato {
        let f = fmt.trim().to_ascii_lowercase();
        if f.starts_with("58") {
            cfg.ancho_mm = 58;
        } else if f.starts_with("80") {
            cfg.ancho_mm = 80;
        }
    }
    let datos = comprobante::datos_ticket_desde_comprobante(&cmp, es_cambio.unwrap_or(false));
    let bytes = escpos::generar_bytes_ticket(&datos, &cfg);
    escpos::enviar_por_config(&cfg, &bytes)
}

/// Imprime el Reporte Z térmico correspondiente a un turno de caja.
#[tauri::command]
pub fn imprimir_reporte_z(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    turno_id: i64,
) -> Result<String, ErrorMostrador> {
    let (cfg, perf, turno) = bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("cash.close")
            && !actor.tiene_permiso("reports.view")
            && !actor.tiene_permiso("prints.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para imprimir el Reporte Z.".to_string(),
            ));
        }
        let turnos = caja::listar_turnos(conn, &actor, Some(100))?;
        let turno = turnos
            .into_iter()
            .find(|t| t.id == turno_id)
            .ok_or_else(|| ErrorMostrador::NoEncontrado(format!("Turno #{turno_id}")))?;
        Ok((
            escpos::obtener_config_impresora(conn)?,
            perfil::obtener_perfil_completo(conn)?,
            turno,
        ))
    })?;
    let datos = comprobante::datos_ticket_reporte_z(&perf.nombre_comercio, &perf.cuit, &turno);
    let bytes = escpos::generar_bytes_ticket(&datos, &cfg);
    escpos::enviar_por_config(&cfg, &bytes)
}

/// Exporta reportes operativos en CSV UTF-8 con BOM y `;` (neutralizando formula injection).
#[tauri::command]
pub fn exportar_csv_reporte(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    tipo: String,
    desde: Option<String>,
    hasta: Option<String>,
) -> Result<ArchivoCsvExportado, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let permiso_req = match tipo.trim().to_ascii_lowercase().as_str() {
            "ventas" => "sales.view",
            "stock" => "catalog.view",
            "clientes" => "customers.manage",
            _ => "reports.view",
        };
        let actor = exigir_permiso(conn, token.as_deref(), permiso_req)?;
        importacion_csv::exportar_csv_reporte(
            conn,
            &actor,
            &tipo,
            desde.as_deref(),
            hasta.as_deref(),
        )
    })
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

/// Devuelve alertas operativas reales del negocio (turno abierto de día anterior, stock, lotes, respaldos, ARCA).
#[tauri::command]
pub fn obtener_alertas_operativas(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<AlertasOperativas, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.sell")
            && !actor.tiene_permiso("cash.open")
            && !actor.tiene_permiso("reports.view")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar alertas operativas.".to_string(),
            ));
        }
        operacion::obtener_alertas_operativas(conn)
    })
}

/// Búsqueda rápida unificada para la paleta de comandos `Ctrl+K` (filtrada estrictamente por RBAC).
#[tauri::command]
pub fn buscar_rapido_global(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    q: String,
    limite: Option<i64>,
) -> Result<ResultadosBusquedaGlobal, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        operacion::buscar_rapido_global(conn, &actor, &q, limite)
    })
}

/// Exporta diagnóstico técnico limpio en JSON sin secretos, claves privadas, tokens ni hashes de PIN (`config.manage`).
#[tauri::command]
pub fn exportar_diagnostico_soporte(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ArchivoDiagnosticoExportado, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let version = app.package_info().version.to_string();
    operacion::exportar_diagnostico_soporte(&bd, &version)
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

/// Restaura atómicamente un respaldo verificando `PRAGMA integrity_check` y revocando sesiones (`BE-15`).
#[tauri::command]
pub fn restaurar_respaldo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    nombre_archivo: String,
) -> Result<ResultadoRestauracion, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "backup.manage"))?;
    let resultado = bd.restaurar_respaldo(&nombre_archivo)?;
    if let Err(err) = bd.con_conexion(|conn| {
        seguridad::registrar_auditoria(
            conn,
            Some(&actor),
            "respaldo_restaurado",
            "backup",
            None,
            &format!(
                "Respaldo '{nombre_archivo}' restaurado (previo: {})",
                resultado.respaldo_previo
            ),
        )
    }) {
        eprintln!("Advertencia al auditar restauración: {err}");
    }
    Ok(resultado)
}
