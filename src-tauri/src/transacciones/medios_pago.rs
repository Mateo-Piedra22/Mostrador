//! Gestión dinámica de medios de pago y denominaciones de billetes ARS.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::validacion::validar_texto_obligatorio;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

/// Medio de pago configurable (sin enums rígidos).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MedioPago {
    /// Identificador único.
    pub id: i64,
    /// Código interno único (por ejemplo `efectivo`, `qr`, `modo`).
    pub codigo: String,
    /// Nombre visible al cajero y en el comprobante.
    pub nombre: String,
    /// Tipo funcional (`efectivo`, `banco`, `tarjeta`, `billetera`, `cuenta_corriente`, `otro`).
    pub tipo: String,
    /// Ajuste automático en basis points (`-500` = -5% descuento, `1000` = +10% recargo).
    pub ajuste_bps: i64,
    /// `true` si el ingreso impacta en el cajón físico de efectivo.
    pub impacta_caja_fisica: bool,
    /// `true` si exige seleccionar cliente (por ejemplo Cuenta Corriente).
    pub requiere_cliente: bool,
    /// `true` si admite planes de cuotas.
    pub permite_cuotas: bool,
    /// Cuotas habilitadas separadas por coma (`1,3,6`).
    pub cuotas_csv: String,
    /// Orden de presentación.
    pub orden: i64,
    /// Estado lógico.
    pub activo: bool,
}

/// Datos para crear o actualizar un medio de pago.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaMedioPago {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// Código interno único.
    pub codigo: String,
    /// Nombre visible.
    pub nombre: String,
    /// Tipo funcional.
    pub tipo: String,
    /// Ajuste en basis points (`-10000..=10000`).
    pub ajuste_bps: i64,
    /// Impacta efectivo físico de caja.
    pub impacta_caja_fisica: bool,
    /// Requiere cliente obligatorio.
    pub requiere_cliente: bool,
    /// Admite cuotas.
    pub permite_cuotas: bool,
    /// Lista CSV de cuotas.
    pub cuotas_csv: String,
    /// Orden de visualización.
    pub orden: i64,
    /// Estado activo/inactivo.
    pub activo: bool,
}

/// Denominación de billete o moneda para el arqueo de caja.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DenominacionEfectivo {
    /// Identificador único.
    pub id: i64,
    /// Valor nominal en centavos (`2000000` = `$20.000`).
    pub valor_centavos: i64,
    /// Etiqueta legible (`$20.000`).
    pub etiqueta: String,
    /// Orden descendente.
    pub orden: i64,
    /// Activa para el arqueo.
    pub activa: bool,
}

/// Lista los medios de pago configurados.
pub fn listar_medios_pago(
    conn: &Connection,
    solo_activos: bool,
) -> Result<Vec<MedioPago>, ErrorMostrador> {
    let sql = if solo_activos {
        "SELECT id, codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente,
                permite_cuotas, cuotas_csv, orden, activo
         FROM medios_pago WHERE activo = 1 ORDER BY orden ASC, id ASC"
    } else {
        "SELECT id, codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente,
                permite_cuotas, cuotas_csv, orden, activo
         FROM medios_pago ORDER BY activo DESC, orden ASC, id ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let filas = stmt.query_map([], |r| {
        Ok(MedioPago {
            id: r.get(0)?,
            codigo: r.get(1)?,
            nombre: r.get(2)?,
            tipo: r.get(3)?,
            ajuste_bps: r.get(4)?,
            impacta_caja_fisica: r.get::<_, i64>(5)? != 0,
            requiere_cliente: r.get::<_, i64>(6)? != 0,
            permite_cuotas: r.get::<_, i64>(7)? != 0,
            cuotas_csv: r.get(8)?,
            orden: r.get(9)?,
            activo: r.get::<_, i64>(10)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Busca un medio de pago por código exacto (insensible a mayúsculas).
pub fn obtener_medio_por_codigo(
    conn: &Connection,
    codigo: &str,
) -> Result<Option<MedioPago>, ErrorMostrador> {
    let limpio = codigo.trim();
    if limpio.is_empty() {
        return Ok(None);
    }
    conn.query_row(
        "SELECT id, codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente,
                permite_cuotas, cuotas_csv, orden, activo
         FROM medios_pago WHERE LOWER(codigo) = LOWER(?1)",
        [limpio],
        |r| {
            Ok(MedioPago {
                id: r.get(0)?,
                codigo: r.get(1)?,
                nombre: r.get(2)?,
                tipo: r.get(3)?,
                ajuste_bps: r.get(4)?,
                impacta_caja_fisica: r.get::<_, i64>(5)? != 0,
                requiere_cliente: r.get::<_, i64>(6)? != 0,
                permite_cuotas: r.get::<_, i64>(7)? != 0,
                cuotas_csv: r.get(8)?,
                orden: r.get(9)?,
                activo: r.get::<_, i64>(10)? != 0,
            })
        },
    )
    .optional()
    .map_err(ErrorMostrador::from)
}

/// Crea o actualiza un medio de pago dinámico, evitando desactivar el último activo.
pub fn guardar_medio_pago(
    conn: &Connection,
    actor: &ContextoSesion,
    entrada: &EntradaMedioPago,
) -> Result<MedioPago, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre, "Nombre del medio de pago", 50)?;
    let codigo = validar_texto_obligatorio(&entrada.codigo, "Código del medio de pago", 30)?
        .to_ascii_lowercase()
        .replace(' ', "_");
    if !(-10_000..=10_000).contains(&entrada.ajuste_bps) {
        return Err(ErrorMostrador::Validacion(
            "El ajuste debe estar entre -100% (-10000 bps) y +100% (+10000 bps).".to_string(),
        ));
    }
    let tipo = match entrada.tipo.trim() {
        t @ ("efectivo" | "banco" | "tarjeta" | "billetera" | "cuenta_corriente" | "otro") => t,
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Tipo de medio de pago inválido.".to_string(),
            ))
        }
    };
    let cuotas_csv = if entrada.permite_cuotas {
        let limpio = entrada.cuotas_csv.trim();
        if limpio.is_empty() {
            "1".to_string()
        } else {
            limpio.to_string()
        }
    } else {
        "1".to_string()
    };

    let mid = if let Some(id) = entrada.id {
        if !entrada.activo {
            let otros_activos: i64 = conn.query_row(
                "SELECT COUNT(*) FROM medios_pago WHERE activo = 1 AND id <> ?1",
                [id],
                |r| r.get(0),
            )?;
            if otros_activos == 0 {
                return Err(ErrorMostrador::Validacion(
                    "No podés desactivar el último medio de pago activo.".to_string(),
                ));
            }
        }
        conn.execute(
            "UPDATE medios_pago SET
                codigo = ?1, nombre = ?2, tipo = ?3, ajuste_bps = ?4,
                impacta_caja_fisica = ?5, requiere_cliente = ?6, permite_cuotas = ?7,
                cuotas_csv = ?8, orden = ?9, activo = ?10
             WHERE id = ?11",
            params![
                codigo,
                nombre,
                tipo,
                entrada.ajuste_bps,
                i64::from(entrada.impacta_caja_fisica),
                i64::from(entrada.requiere_cliente),
                i64::from(entrada.permite_cuotas),
                cuotas_csv,
                entrada.orden,
                i64::from(entrada.activo),
                id
            ],
        )?;
        seguridad::registrar_auditoria(
            conn,
            Some(actor),
            "medio_pago_editar",
            "medio_pago",
            Some(id),
            &format!("Medio de pago '{nombre}' actualizado"),
        )?;
        id
    } else {
        conn.execute(
            "INSERT INTO medios_pago
                (codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente,
                 permite_cuotas, cuotas_csv, orden, activo)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                codigo,
                nombre,
                tipo,
                entrada.ajuste_bps,
                i64::from(entrada.impacta_caja_fisica),
                i64::from(entrada.requiere_cliente),
                i64::from(entrada.permite_cuotas),
                cuotas_csv,
                entrada.orden,
                i64::from(entrada.activo),
            ],
        )?;
        let nuevo_id = conn.last_insert_rowid();
        seguridad::registrar_auditoria(
            conn,
            Some(actor),
            "medio_pago_crear",
            "medio_pago",
            Some(nuevo_id),
            &format!("Medio de pago '{nombre}' creado"),
        )?;
        nuevo_id
    };

    listar_medios_pago(conn, false)?
        .into_iter()
        .find(|m| m.id == mid)
        .ok_or_else(|| ErrorMostrador::NoEncontrado("Medio de pago guardado".to_string()))
}

/// Lista las denominaciones de efectivo activas ordenadas de mayor a menor.
pub fn listar_denominaciones_efectivo(
    conn: &Connection,
) -> Result<Vec<DenominacionEfectivo>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, valor_centavos, etiqueta, orden, activa
         FROM denominaciones_efectivo
         WHERE activa = 1
         ORDER BY orden ASC, valor_centavos DESC",
    )?;
    let filas = stmt.query_map([], |r| {
        Ok(DenominacionEfectivo {
            id: r.get(0)?,
            valor_centavos: r.get(1)?,
            etiqueta: r.get(2)?,
            orden: r.get(3)?,
            activa: r.get::<_, i64>(4)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}
