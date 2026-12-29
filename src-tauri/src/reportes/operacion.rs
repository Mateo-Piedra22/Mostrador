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
use crate::seguridad::{self, ContextoSesion};
use crate::transacciones::clientes::{self, ClienteResumen};
use crate::transacciones::presupuestos::{self, PresupuestoResumen};
use crate::transacciones::ventas::{self, FiltroVentas, ProductoPos, VentaResumen};

/// IDs estables y documentados de las alertas operativas descartables.
///
/// Coinciden con los campos de [`AlertasOperativas`] para que el frontend pueda
/// referirse a cada alerta sin acoplarse a textos visibles.
pub const ALERTA_IDS_VALIDAS: &[&str] = &[
    "turno_dia_anterior",
    "productos_stock_bajo",
    "productos_sin_stock",
    "lotes_por_vencer_30d",
    "lotes_vencidos",
    "respaldo_atrasado_horas",
    "comprobantes_arca_error",
    "cert_arca_vence_dias",
];

/// Umbral en días para marcar como crítico el vencimiento del certificado X.509 de ARCA.
pub const UMBRAL_CERT_ARCA_CRITICO_DIAS: i64 = 15;

/// Umbral en días para avisar preventivamente el vencimiento del certificado X.509 de ARCA.
pub const UMBRAL_CERT_ARCA_AVISO_DIAS: i64 = 30;

/// IDs de alertas críticas globales que requieren `config.manage` o `reports.view` para
/// descartarse o restaurarse cuando la seguridad por PIN está activa.
pub const ALERTA_IDS_CRITICAS: &[&str] = &[
    "cert_arca_vence_dias",
    "comprobantes_arca_error",
    "respaldo_atrasado_horas",
    "turno_dia_anterior",
];

/// Indica si el actor puede gestionar alertas críticas globales.
fn puede_gestionar_alertas_criticas(actor: &ContextoSesion) -> bool {
    !actor.seguridad_activa
        || actor.tiene_permiso("config.manage")
        || actor.tiene_permiso("reports.view")
}

/// Descarte vigente de una alerta operativa (indefinido o hasta `reaparecer_en`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertaDescartadaInfo {
    /// ID estable de la alerta descartada (ver [`ALERTA_IDS_VALIDAS`]).
    pub id: String,
    /// Clave de la entidad concreta descartada (vacío para alertas agregadas).
    pub clave_entidad: String,
    /// Fecha/hora local (`YYYY-MM-DD HH:MM:SS`) en que se descartó.
    pub descartada_en: String,
    /// Fecha/hora local en que vuelve a mostrarse (`None` = descarte indefinido).
    pub reaparecer_en: Option<String>,
    /// Motivo opcional ingresado por el usuario.
    pub motivo: String,
}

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
    /// Se conserva por compatibilidad; equivale a [`Self::horas_atraso`].
    pub respaldo_atrasado_horas: Option<i64>,
    /// Horas reales transcurridas desde el último respaldo registrado (`None` si nunca hubo respaldo o formato inválido).
    #[serde(default)]
    pub ultimo_respaldo_hace_horas: Option<i64>,
    /// Horas de atraso respecto a `frecuencia_horas` (`Some(0)` si nunca se hizo respaldo automático; `None` si está al día o deshabilitado).
    #[serde(default)]
    pub horas_atraso: Option<i64>,
    /// Cantidad de comprobantes en `cola_arca` con estado `'error'` (0 si `mod_arca_fiscal` está desactivado).
    pub comprobantes_arca_error: i64,
    /// Días restantes para vencimiento del certificado X.509 de ARCA (`<= 30` o vencido; `None` si no aplica).
    pub cert_arca_vence_dias: Option<i64>,
    /// Cantidad de cajas con más de un turno abierto simultáneo (detectado al aplicar migración 013).
    #[serde(default)]
    pub turnos_abiertos_duplicados: i64,
    /// Descartes vigentes de alertas operativas (indefinidos o con `reaparecer_en` futuro).
    #[serde(default)]
    pub descartadas: Vec<AlertaDescartadaInfo>,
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
    let mut turno_dia_anterior = turno_abierto_desde
        .as_deref()
        .and_then(parsear_fecha_prefijo)
        .is_some_and(|fecha_ap| fecha_ap < hoy);

    let mut productos_sin_stock: i64 = conn.query_row(
        "SELECT COUNT(*) FROM productos WHERE activo = 1 AND controla_stock = 1 AND stock_milli <= 0",
        [],
        |r| r.get(0),
    )?;

    let mut productos_stock_bajo: i64 = conn.query_row(
        "SELECT COUNT(*) FROM productos
         WHERE activo = 1 AND controla_stock = 1 AND stock_milli > 0
           AND stock_min_milli > 0 AND stock_milli <= stock_min_milli",
        [],
        |r| r.get(0),
    )?;

    let mut lotes_vencidos: i64 = conn.query_row(
        "SELECT COUNT(*) FROM producto_lotes l
         JOIN productos p ON p.id = l.producto_id
         WHERE p.activo = 1 AND l.cantidad_milli > 0
           AND TRIM(l.vence_el) <> '' AND substr(l.vence_el, 1, 10) < ?1",
        [&hoy_str],
        |r| r.get(0),
    )?;

    let mut lotes_por_vencer_30d: i64 = conn.query_row(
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
    let ult = cfg_bk.ultimo_respaldo_en.trim();
    let ultimo_respaldo_hace_horas: Option<i64> = if ult.is_empty() {
        None
    } else {
        DateTime::parse_from_rfc3339(ult)
            .map(|d| d.with_timezone(&Utc))
            .ok()
            .or_else(|| {
                NaiveDateTime::parse_from_str(ult, "%Y-%m-%d %H:%M:%S")
                    .ok()
                    .and_then(|ndt| ndt.and_local_timezone(offset_argentina()).single())
                    .map(|d| d.with_timezone(&Utc))
            })
            .map(|anterior| {
                Utc::now()
                    .signed_duration_since(anterior)
                    .num_hours()
                    .max(0)
            })
    };
    let mut respaldo_atrasado_horas = if !cfg_bk.automatico_habilitado {
        None
    } else {
        match ultimo_respaldo_hace_horas {
            Some(horas) => {
                let frec = cfg_bk.frecuencia_horas.max(1);
                if horas > frec {
                    Some(horas.saturating_sub(frec))
                } else {
                    None
                }
            }
            None => Some(0),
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
    let (mut comprobantes_arca_error, mut cert_arca_vence_dias): (i64, Option<i64>) =
        if mod_arca != 0 {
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
            let dias_opt = crate::arca::wsfe::dias_hasta_vto_certificado(&cert_vto)
                .filter(|d| *d <= UMBRAL_CERT_ARCA_AVISO_DIAS);
            (errs, dias_opt)
        } else {
            (0, None)
        };

    // Descartes vigentes: purga snoozes vencidos y consulta los activos.
    let ahora_local = crate::core::fecha::ahora_local_iso();
    purgar_snoozes_vencidos(conn, &ahora_local)?;
    let descartadas = listar_descartes_vigentes(conn, &ahora_local)?;
    let turnos_abiertos_duplicados =
        crate::db::migraciones::contar_cajas_con_turnos_duplicados(conn)?;

    if esta_descartada(&descartadas, "turno_dia_anterior") {
        turno_dia_anterior = false;
    }
    if esta_descartada(&descartadas, "productos_stock_bajo") {
        productos_stock_bajo = 0;
    }
    if esta_descartada(&descartadas, "productos_sin_stock") {
        productos_sin_stock = 0;
    }
    if esta_descartada(&descartadas, "lotes_por_vencer_30d") {
        lotes_por_vencer_30d = 0;
    }
    if esta_descartada(&descartadas, "lotes_vencidos") {
        lotes_vencidos = 0;
    }
    if esta_descartada(&descartadas, "respaldo_atrasado_horas") {
        respaldo_atrasado_horas = None;
    }
    if esta_descartada(&descartadas, "comprobantes_arca_error") {
        comprobantes_arca_error = 0;
    }
    if esta_descartada(&descartadas, "cert_arca_vence_dias") {
        cert_arca_vence_dias = None;
    }

    let horas_atraso = respaldo_atrasado_horas;

    Ok(AlertasOperativas {
        turno_dia_anterior,
        turno_abierto_desde,
        productos_stock_bajo,
        productos_sin_stock,
        lotes_por_vencer_30d,
        lotes_vencidos,
        respaldo_atrasado_horas,
        ultimo_respaldo_hace_horas,
        horas_atraso,
        comprobantes_arca_error,
        cert_arca_vence_dias,
        turnos_abiertos_duplicados,
        descartadas,
    })
}

/// Elimina aplazamientos vencidos (`reaparecer_en <= ahora_local`) de `alertas_descartadas`.
fn purgar_snoozes_vencidos(conn: &Connection, ahora_local: &str) -> Result<usize, ErrorMostrador> {
    let n = conn.execute(
        "DELETE FROM alertas_descartadas
         WHERE reaparecer_en IS NOT NULL AND reaparecer_en <= ?1",
        [ahora_local],
    )?;
    Ok(n)
}

/// Lista los descartes vigentes a la fecha/hora local indicada (`reaparecer_en` NULL o futuro).
fn listar_descartes_vigentes(
    conn: &Connection,
    ahora_local: &str,
) -> Result<Vec<AlertaDescartadaInfo>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, clave_entidad, descartada_en, reaparecer_en, motivo
         FROM alertas_descartadas
         WHERE reaparecer_en IS NULL OR reaparecer_en > ?1
         ORDER BY descartada_en DESC, id ASC",
    )?;
    let filas = stmt.query_map([ahora_local], |r| {
        Ok(AlertaDescartadaInfo {
            id: r.get(0)?,
            clave_entidad: r.get(1)?,
            descartada_en: r.get(2)?,
            reaparecer_en: r.get(3)?,
            motivo: r.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for fila in filas {
        out.push(fila?);
    }
    Ok(out)
}

/// Indica si una alerta agregada tiene un descarte vigente global (`clave_entidad == ""`).
/// Descartar una entidad concreta (p.ej. `SKU-1`) nunca apaga la alerta agregada ni otras entidades.
fn esta_descartada(descartadas: &[AlertaDescartadaInfo], id: &str) -> bool {
    descartadas
        .iter()
        .any(|d| d.id == id && d.clave_entidad.is_empty())
}

/// Valida, guarda y audita el descarte (o aplazamiento) de una alerta operativa.
pub fn descartar_alerta(
    conn: &Connection,
    actor: &ContextoSesion,
    id: &str,
    clave_entidad: Option<&str>,
    horas_snooze: Option<i64>,
    motivo: Option<&str>,
) -> Result<(), ErrorMostrador> {
    let id_limpio = id.trim();
    if !ALERTA_IDS_VALIDAS.contains(&id_limpio) {
        return Err(ErrorMostrador::Validacion(
            "La alerta indicada no existe o no se puede descartar.".to_string(),
        ));
    }
    if ALERTA_IDS_CRITICAS.contains(&id_limpio) && !puede_gestionar_alertas_criticas(actor) {
        return Err(ErrorMostrador::PermisoDenegado(
            "Solo Administración o quien tenga permiso de Reportes puede descartar esta alerta crítica."
                .to_string(),
        ));
    }
    if let Some(horas) = horas_snooze {
        if !(1..=720).contains(&horas) {
            return Err(ErrorMostrador::Validacion(
                "El aplazamiento debe estar entre 1 y 720 horas.".to_string(),
            ));
        }
    }
    let motivo_limpio = motivo.unwrap_or("").trim();
    if motivo_limpio.chars().count() > 200 {
        return Err(ErrorMostrador::Validacion(
            "El motivo del descarte no puede superar los 200 caracteres.".to_string(),
        ));
    }
    let clave: String = clave_entidad
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect();

    let ahora_dt = Utc::now().with_timezone(&offset_argentina()).naive_local();
    let ahora = ahora_dt.format("%Y-%m-%d %H:%M:%S").to_string();
    let _purgadas = purgar_snoozes_vencidos(conn, &ahora)?;
    let reaparecer_en = horas_snooze.map(|horas| {
        (ahora_dt + Duration::hours(horas))
            .format("%Y-%m-%d %H:%M:%S")
            .to_string()
    });

    conn.execute(
        "INSERT INTO alertas_descartadas
            (id, clave_entidad, descartada_en, descartada_por, reaparecer_en, motivo)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id, clave_entidad) DO UPDATE SET
            descartada_en = excluded.descartada_en,
            descartada_por = excluded.descartada_por,
            reaparecer_en = excluded.reaparecer_en,
            motivo = excluded.motivo",
        rusqlite::params![
            id_limpio,
            clave,
            ahora,
            actor.usuario_id,
            reaparecer_en,
            motivo_limpio
        ],
    )?;

    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "alertas.descartar",
        "alertas_descartadas",
        None,
        &format!(
            "Alerta '{id_limpio}' descartada (entidad='{clave}', reaparece_en={})",
            reaparecer_en.as_deref().unwrap_or("nunca")
        ),
    )?;
    Ok(())
}

/// Restaura una alerta descartada puntual (`id` + `clave_entidad`) o todas las que el rol
/// del usuario puede gestionar (un cajero no puede restaurar alertas críticas globales).
pub fn restaurar_alertas_descartadas(
    conn: &Connection,
    actor: &ContextoSesion,
    id: Option<&str>,
    clave_entidad: Option<&str>,
) -> Result<usize, ErrorMostrador> {
    let puede_criticas = puede_gestionar_alertas_criticas(actor);
    let (cantidad, detalle) = if let Some(id_raw) = id.map(str::trim).filter(|s| !s.is_empty()) {
        if !ALERTA_IDS_VALIDAS.contains(&id_raw) {
            return Err(ErrorMostrador::Validacion(
                "La alerta indicada no existe.".to_string(),
            ));
        }
        if ALERTA_IDS_CRITICAS.contains(&id_raw) && !puede_criticas {
            return Err(ErrorMostrador::PermisoDenegado(
                "Solo Administración o quien tenga permiso de Reportes puede restaurar esta alerta crítica."
                    .to_string(),
            ));
        }
        let clave: String = clave_entidad
            .unwrap_or("")
            .trim()
            .chars()
            .take(120)
            .collect();
        let n = conn.execute(
            "DELETE FROM alertas_descartadas WHERE id = ?1 AND clave_entidad = ?2",
            rusqlite::params![id_raw, clave],
        )?;
        (
            n,
            format!("Restaurada alerta '{id_raw}' (entidad='{clave}', filas={n})"),
        )
    } else if puede_criticas {
        let n = conn.execute("DELETE FROM alertas_descartadas", [])?;
        (n, format!("Restauradas {n} alertas descartadas"))
    } else {
        let n = conn.execute(
            "DELETE FROM alertas_descartadas
             WHERE id NOT IN (?1, ?2, ?3, ?4)",
            rusqlite::params![
                ALERTA_IDS_CRITICAS[0],
                ALERTA_IDS_CRITICAS[1],
                ALERTA_IDS_CRITICAS[2],
                ALERTA_IDS_CRITICAS[3],
            ],
        )?;
        (
            n,
            format!("Restauradas {n} alertas descartadas no críticas"),
        )
    };
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "alertas.restaurar",
        "alertas_descartadas",
        None,
        &detalle,
    )?;
    Ok(cantidad)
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
        presupuestos::buscar_presupuestos(conn, limpio, lim)?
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
    let (
        alertas,
        cfg_respaldo,
        total_usuarios,
        total_turnos,
        total_presupuestos,
        errores_recientes,
    ) = bd.con_conexion(|conn| {
        let a = obtener_alertas_operativas(conn)?;
        let cfg_bk = respaldos::obtener_config_respaldo(conn)?;
        let usuarios: i64 =
            conn.query_row("SELECT COUNT(*) FROM usuarios WHERE activo = 1", [], |r| {
                r.get(0)
            })?;
        let turnos: i64 = conn.query_row("SELECT COUNT(*) FROM turnos_caja", [], |r| r.get(0))?;
        let pres: i64 = conn.query_row("SELECT COUNT(*) FROM presupuestos", [], |r| r.get(0))?;
        let mut stmt_err = conn.prepare(
            "SELECT origen, codigo, mensaje, contexto, creado_en
                 FROM registro_errores ORDER BY id DESC LIMIT 30",
        )?;
        let filas_err = stmt_err.query_map([], |r| {
            Ok(serde_json::json!({
                "origen": r.get::<_, String>(0)?,
                "codigo": r.get::<_, String>(1)?,
                "mensaje": crate::logging::sanitizar_texto(&r.get::<_, String>(2)?),
                "contexto": crate::logging::sanitizar_texto(&r.get::<_, String>(3)?),
                "creado_en": r.get::<_, String>(4)?,
            }))
        })?;
        let mut errs = Vec::new();
        for fe in filas_err {
            errs.push(fe?);
        }
        Ok((a, cfg_bk, usuarios, turnos, pres, errs))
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
        "en_onedrive": crate::logging::ruta_en_onedrive(dir_datos),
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
        "errores_recientes": errores_recientes,
    });

    let contenido_json = serde_json::to_string_pretty(&payload)?;
    let nombre_archivo = format!("diagnostico_mostrador_{}.json", hoy_ar_ymd());

    Ok(ArchivoDiagnosticoExportado {
        nombre_archivo,
        contenido_json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alerta_ids_validas_coincide_con_contratos_json() -> Result<(), ErrorMostrador> {
        let raw = include_str!("../../../fixtures/contratos.json");
        let doc: serde_json::Value = serde_json::from_str(raw)?;
        let ids_json: Vec<String> = doc["alerta_ids_validas"]
            .as_array()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta alerta_ids_validas.".to_string()))?
            .iter()
            .map(|v| {
                v.as_str().map(ToString::to_string).ok_or_else(|| {
                    ErrorMostrador::Validacion("ID de alerta no textual.".to_string())
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        let ids_rust: Vec<String> = ALERTA_IDS_VALIDAS
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        assert_eq!(ids_rust, ids_json);

        let solo_ui: Vec<&str> = doc["alerta_ids_solo_ui"]
            .as_array()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta alerta_ids_solo_ui.".to_string()))?
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        for id in solo_ui {
            assert!(!ALERTA_IDS_VALIDAS.contains(&id));
        }

        let modos: Vec<&str> = doc["modos_conteo_movil"]
            .as_array()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta modos_conteo_movil.".to_string()))?
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(modos, vec!["fijar", "sumar"]);

        let eventos: Vec<&str> = doc["eventos_escaner_movil"]
            .as_array()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta eventos_escaner_movil.".to_string()))?
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(
            eventos,
            vec![
                "escaner-movil://lectura",
                "escaner-movil://por-vencer",
                "escaner-movil://expirado"
            ]
        );

        let motivos: Vec<&str> = doc["motivos_expiracion_escaner"]
            .as_array()
            .ok_or_else(|| {
                ErrorMostrador::Validacion("Falta motivos_expiracion_escaner.".to_string())
            })?
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(
            motivos,
            vec![
                "ttl_expirado",
                "sesion_cerrada",
                "respaldo_restaurado",
                "actualizacion",
                "manual"
            ]
        );
        Ok(())
    }
}
