//! Alertas operativas reales, búsqueda rápida global (`Ctrl+K`) y exportación de diagnóstico sin secretos (Fase 9).

use std::path::Path;

use chrono::{DateTime, Duration, NaiveDateTime, Utc};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{
    ahora_ar_iso8601, hoy_ar_naive, hoy_ar_ymd, offset_argentina, parsear_fecha_prefijo,
};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::reportes::respaldos;
use crate::seguridad::ContextoSesion;
use crate::transacciones::clientes::{self, ClienteResumen};
use crate::transacciones::presupuestos::{self, PresupuestoResumen};
use crate::transacciones::ventas::{self, FiltroVentas, ProductoPos, VentaResumen};

/// Alertas reales del negocio mostradas contextualmente en la operación diaria (cero estado falso).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertasOperativas {
    /// `true` si hay un turno abierto desde una fecha AR anterior a hoy.
    pub turno_dia_anterior: bool,
    /// Fecha/hora de apertura del turno activo (si existe).
    pub turno_abierto_desde: Option<String>,
    /// Cantidad de productos activos con stock mayor a 0 y menor o igual al stock mínimo.
    pub productos_stock_bajo: i64,
    /// Cantidad de productos activos con stock menor o igual a 0 (que controlan stock).
    pub productos_sin_stock: i64,
    /// Cantidad de lotes vigentes con vencimiento en los próximos 30 días.
    pub lotes_por_vencer_30d: i64,
    /// Cantidad de lotes con stock cuya fecha de vencimiento ya pasó.
    pub lotes_vencidos: i64,
    /// Horas de atraso respecto a `frecuencia_horas` (`Some(0)` si nunca se hizo respaldo automático; `None` si está al día o deshabilitado).
    pub respaldo_atrasado_horas: Option<i64>,
    /// Cantidad de comprobantes en `cola_arca` con estado `'error'` (0 si `mod_arca_fiscal` está desactivado).
    pub comprobantes_arca_error: i64,
    /// Días restantes para vencimiento del certificado X.509 de ARCA (`<= 30` o vencido; `None` si no aplica).
    pub cert_arca_vence_dias: Option<i64>,
}

/// Resultados consolidados para la paleta de comandos `Ctrl+K` (filtrados por permisos RBAC).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultadosBusquedaGlobal {
    /// Productos coincidentes (si tiene `pos.sell` o `catalog.view`; oculta `costo_centavos` sin `catalog.see_cost`).
    pub productos: Vec<ProductoPos>,
    /// Clientes coincidentes (si tiene `pos.sell`, `customers.manage` o `quotes.manage`).
    pub clientes: Vec<ClienteResumen>,
    /// Ventas coincidentes por número o cliente (si tiene `sales.view`).
    pub ventas: Vec<VentaResumen>,
    /// Presupuestos coincidentes (si tiene `quotes.manage`).
    pub presupuestos: Vec<PresupuestoResumen>,
}

/// Paquete JSON limpio de diagnóstico técnico (sin secretos, claves privadas, tokens ni hashes de PIN).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivoDiagnosticoExportado {
    /// Nombre sugerido del archivo `.json`.
    pub nombre_archivo: String,
    /// Contenido JSON formateado libre de secretos.
    pub contenido_json: String,
}

/// Calcula las alertas operativas reales de la base de datos.
pub fn obtener_alertas_operativas(conn: &Connection) -> Result<AlertasOperativas, ErrorMostrador> {
    let hoy = hoy_ar_naive();
    let hoy_str = hoy.format("%Y-%m-%d").to_string();
    let limite_30d = (hoy + Duration::days(30)).format("%Y-%m-%d").to_string();

    let turno_abierto_desde: Option<String> = conn
        .query_row(
            "SELECT abierto_en FROM turnos_caja WHERE abierto = 1 ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let turno_dia_anterior = turno_abierto_desde
        .as_deref()
        .and_then(parsear_fecha_prefijo)
        .is_some_and(|fecha_ap| fecha_ap < hoy);

    let productos_sin_stock: i64 = conn.query_row(
        "SELECT COUNT(*) FROM productos WHERE activo = 1 AND controla_stock = 1 AND stock_milli <= 0",
        [],
        |r| r.get(0),
    )?;

    let productos_stock_bajo: i64 = conn.query_row(
        "SELECT COUNT(*) FROM productos
         WHERE activo = 1 AND controla_stock = 1 AND stock_milli > 0
           AND stock_min_milli > 0 AND stock_milli <= stock_min_milli",
        [],
        |r| r.get(0),
    )?;

    let lotes_vencidos: i64 = conn.query_row(
        "SELECT COUNT(*) FROM producto_lotes l
         JOIN productos p ON p.id = l.producto_id
         WHERE p.activo = 1 AND l.cantidad_milli > 0
           AND TRIM(l.vence_el) <> '' AND substr(l.vence_el, 1, 10) < ?1",
        [&hoy_str],
        |r| r.get(0),
    )?;

    let lotes_por_vencer_30d: i64 = conn.query_row(
        "SELECT COUNT(*) FROM producto_lotes l
         JOIN productos p ON p.id = l.producto_id
         WHERE p.activo = 1 AND l.cantidad_milli > 0
           AND TRIM(l.vence_el) <> ''
           AND substr(l.vence_el, 1, 10) >= ?1
           AND substr(l.vence_el, 1, 10) <= ?2",
        rusqlite::params![&hoy_str, &limite_30d],
        |r| r.get(0),
    )?;

    let cfg_bk = respaldos::obtener_config_respaldo(conn)?;
    let respaldo_atrasado_horas = if !cfg_bk.automatico_habilitado {
        None
    } else {
        let ult = cfg_bk.ultimo_respaldo_en.trim();
        if ult.is_empty() {
            Some(0)
        } else {
            let anterior_opt = DateTime::parse_from_rfc3339(ult)
                .map(|d| d.with_timezone(&Utc))
                .ok()
                .or_else(|| {
                    NaiveDateTime::parse_from_str(ult, "%Y-%m-%d %H:%M:%S")
                        .ok()
                        .and_then(|ndt| ndt.and_local_timezone(offset_argentina()).single())
                        .map(|d| d.with_timezone(&Utc))
                });
            match anterior_opt {
                Some(anterior) => {
                    let horas = Utc::now().signed_duration_since(anterior).num_hours();
                    if horas > cfg_bk.frecuencia_horas.max(1) {
                        Some(horas.saturating_sub(cfg_bk.frecuencia_horas.max(1)))
                    } else {
                        None
                    }
                }
                None => Some(0),
            }
        }
    };

    let mod_arca: i64 = conn
        .query_row(
            "SELECT mod_arca_fiscal FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let (comprobantes_arca_error, cert_arca_vence_dias): (i64, Option<i64>) = if mod_arca != 0 {
        let errs: i64 = conn.query_row(
            "SELECT COUNT(*) FROM cola_arca WHERE estado = 'error'",
            [],
            |r| r.get(0),
        )?;
        let cert_vto: String = conn
            .query_row(
                "SELECT cert_vencimiento FROM arca_config WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_default();
        let dias_opt =
            crate::arca::wsfe::dias_hasta_vto_certificado(&cert_vto).filter(|d| *d <= 30);
        (errs, dias_opt)
    } else {
        (0, None)
    };

    Ok(AlertasOperativas {
        turno_dia_anterior,
        turno_abierto_desde,
        productos_stock_bajo,
        productos_sin_stock,
        lotes_por_vencer_30d,
        lotes_vencidos,
        respaldo_atrasado_horas,
        comprobantes_arca_error,
        cert_arca_vence_dias,
    })
}

/// Busca en paralelo (una única llamada IPC) sobre productos, clientes, ventas y presupuestos respetando RBAC.
pub fn buscar_rapido_global(
    conn: &Connection,
    actor: &ContextoSesion,
    q: &str,
    limite: Option<i64>,
) -> Result<ResultadosBusquedaGlobal, ErrorMostrador> {
    let limpio = q.trim();
    let lim = limite.unwrap_or(8).clamp(1, 30);
    let lim_usize = usize::try_from(lim).unwrap_or(8);

    let puede_productos = !actor.seguridad_activa
        || actor.tiene_permiso("pos.sell")
        || actor.tiene_permiso("catalog.view");
    let productos = if puede_productos {
        ventas::listar_productos_pos(conn, actor, Some(limpio), Some(lim), None, None)?
    } else {
        Vec::new()
    };

    let puede_clientes = !actor.seguridad_activa
        || actor.tiene_permiso("pos.sell")
        || actor.tiene_permiso("customers.manage")
        || actor.tiene_permiso("quotes.manage");
    let clientes = if puede_clientes {
        let mut lista = clientes::listar_clientes(conn, Some(limpio), false)?;
        lista.truncate(lim_usize);
        lista
    } else {
        Vec::new()
    };

    let puede_ventas = !actor.seguridad_activa || actor.tiene_permiso("sales.view");
    let ventas = if puede_ventas {
        ventas::listar_ventas(
            conn,
            actor,
            &FiltroVentas {
                q: if limpio.is_empty() {
                    None
                } else {
                    Some(limpio.to_string())
                },
                limite: Some(lim),
                offset: Some(0),
                ..FiltroVentas::default()
            },
        )?
    } else {
        Vec::new()
    };

    let puede_presupuestos = !actor.seguridad_activa || actor.tiene_permiso("quotes.manage");
    let presupuestos = if puede_presupuestos {
        let q_low = limpio.to_lowercase();
        presupuestos::listar_presupuestos(conn, None)?
            .into_iter()
            .filter(|pr| {
                q_low.is_empty()
                    || pr.id.to_string().contains(&q_low)
                    || pr.cliente_nombre.to_lowercase().contains(&q_low)
                    || pr.vendedor_nombre.to_lowercase().contains(&q_low)
                    || pr.nota.to_lowercase().contains(&q_low)
            })
            .take(lim_usize)
            .collect()
    } else {
        Vec::new()
    };

    Ok(ResultadosBusquedaGlobal {
        productos,
        clientes,
        ventas,
        presupuestos,
    })
}

/// Genera un reporte JSON de soporte técnico estrictamente libre de secretos, claves privadas, tokens y hashes.
pub fn exportar_diagnostico_soporte(
    bd: &BaseDatos,
    version_app: &str,
) -> Result<ArchivoDiagnosticoExportado, ErrorMostrador> {
    let estado = bd.obtener_estado(version_app, true, true)?;
    let dir_datos: &Path = bd.dir_datos();
    let lista_respaldos = respaldos::listar_respaldos(dir_datos)?;
    let (alertas, cfg_respaldo, total_usuarios, total_turnos, total_presupuestos) = bd
        .con_conexion(|conn| {
            let a = obtener_alertas_operativas(conn)?;
            let cfg_bk = respaldos::obtener_config_respaldo(conn)?;
            let usuarios: i64 =
                conn.query_row("SELECT COUNT(*) FROM usuarios WHERE activo = 1", [], |r| {
                    r.get(0)
                })?;
            let turnos: i64 =
                conn.query_row("SELECT COUNT(*) FROM turnos_caja", [], |r| r.get(0))?;
            let pres: i64 =
                conn.query_row("SELECT COUNT(*) FROM presupuestos", [], |r| r.get(0))?;
            Ok((a, cfg_bk, usuarios, turnos, pres))
        })?;

    let resumen_respaldos: Vec<serde_json::Value> = lista_respaldos
        .iter()
        .take(20)
        .map(|r| {
            serde_json::json!({
                "nombre": r.nombre,
                "tamano_bytes": r.tamano_bytes,
                "creado_en": r.creado_en,
            })
        })
        .collect();

    let payload = serde_json::json!({
        "generado_en": ahora_ar_iso8601(),
        "version_app": estado.version_app,
        "version_esquema": estado.version_esquema,
        "modo_journal": estado.modo_journal,
        "integridad_ok": estado.integridad_ok,
        "dir_datos": dir_datos.to_string_lossy().to_string(),
        "sistema_operativo": std::env::consts::OS,
        "arquitectura": std::env::consts::ARCH,
        "conteos": {
            "productos_activos": estado.total_productos,
            "categorias_activas": estado.total_categorias,
            "clientes_activos": estado.total_clientes,
            "ventas_totales": estado.total_ventas,
            "medios_pago_activos": estado.total_medios_pago,
            "alicuotas_iva_activas": estado.total_alicuotas_iva,
            "usuarios_activos": total_usuarios,
            "turnos_totales": total_turnos,
            "presupuestos_totales": total_presupuestos,
        },
        "modulos": estado.modulos,
        "respaldos": {
            "automatico_habilitado": cfg_respaldo.automatico_habilitado,
            "frecuencia_horas": cfg_respaldo.frecuencia_horas,
            "retencion_maxima": cfg_respaldo.retencion_maxima,
            "incluir_imagenes": cfg_respaldo.incluir_imagenes,
            "respaldar_al_cerrar_turno": cfg_respaldo.respaldar_al_cerrar_turno,
            "ultimo_respaldo_en": cfg_respaldo.ultimo_respaldo_en,
            "cantidad_archivos": lista_respaldos.len(),
            "recientes": resumen_respaldos,
        },
        "alertas_operativas": alertas,
    });

    let contenido_json = serde_json::to_string_pretty(&payload)?;
    let nombre_archivo = format!("diagnostico_mostrador_{}.json", hoy_ar_ymd());

    Ok(ArchivoDiagnosticoExportado {
        nombre_archivo,
        contenido_json,
    })
}
