//! Gestión de números de serie y garantía por unidad (módulo `mod_series_garantia`, Fase 8).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::validar_texto_obligatorio;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

/// Registro individual de número de serie / IMEI asociado a un producto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SerieProducto {
    /// Identificador único.
    pub id: i64,
    /// ID del producto.
    pub producto_id: i64,
    /// ID de variante opcional.
    pub variante_id: Option<i64>,
    /// Número de serie o IMEI único.
    pub serie: String,
    /// Estado (`disponible`, `vendida`, `garantia`, `baja`).
    pub estado: String,
    /// Venta asociada (si fue vendida).
    pub venta_id: Option<i64>,
    /// Plazo de garantía en días (`>= 0`).
    pub garantia_dias: i64,
    /// Observaciones.
    pub nota: String,
    /// Fecha de alta ISO.
    pub creado_en: String,
}

/// Entrada para crear o actualizar un número de serie.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaSerieProducto {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// ID del producto.
    pub producto_id: i64,
    /// ID de variante opcional.
    #[serde(default)]
    pub variante_id: Option<i64>,
    /// Número de serie único.
    pub serie: String,
    /// Estado (`disponible`, `vendida`, `garantia`, `baja`).
    #[serde(default = "estado_disponible")]
    pub estado: String,
    /// Venta asociada opcional.
    #[serde(default)]
    pub venta_id: Option<i64>,
    /// Días de garantía (`0..=3650`).
    #[serde(default = "garantia_defecto")]
    pub garantia_dias: i64,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
}

fn estado_disponible() -> String {
    "disponible".to_string()
}

fn garantia_defecto() -> i64 {
    180
}

/// Lista todos los números de serie asociados a un producto.
pub fn listar_series_producto(
    conn: &Connection,
    producto_id: i64,
) -> Result<Vec<SerieProducto>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, producto_id, variante_id, serie, estado, venta_id, garantia_dias, nota, creado_en
         FROM producto_series
         WHERE producto_id = ?1
         ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([producto_id], |r| {
        Ok(SerieProducto {
            id: r.get(0)?,
            producto_id: r.get(1)?,
            variante_id: r.get(2)?,
            serie: r.get(3)?,
            estado: r.get(4)?,
            venta_id: r.get(5)?,
            garantia_dias: r.get(6)?,
            nota: r.get(7)?,
            creado_en: r.get(8)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza un número de serie validando unicidad y estado permitido.
pub fn guardar_serie_producto(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaSerieProducto,
) -> Result<SerieProducto, ErrorMostrador> {
    let serie = validar_texto_obligatorio(&entrada.serie, "Número de serie", 80)?;
    let estado = match entrada.estado.trim().to_ascii_lowercase().as_str() {
        "disponible" => "disponible",
        "vendida" => "vendida",
        "garantia" => "garantia",
        "baja" => "baja",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Estado de serie inválido (use disponible, vendida, garantia o baja).".to_string(),
            ));
        }
    };
    if !(0..=3650).contains(&entrada.garantia_dias) {
        return Err(ErrorMostrador::Validacion(
            "La garantía debe estar entre 0 y 3650 días.".to_string(),
        ));
    }
    let prod_ok: i64 = conn.query_row(
        "SELECT COUNT(*) FROM productos WHERE id = ?1",
        [entrada.producto_id],
        |r| r.get(0),
    )?;
    if prod_ok == 0 {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{}",
            entrada.producto_id
        )));
    }
    if let Some(vid) = entrada.variante_id {
        let var_ok: i64 = conn.query_row(
            "SELECT COUNT(*) FROM producto_variantes WHERE id = ?1 AND producto_id = ?2",
            params![vid, entrada.producto_id],
            |r| r.get(0),
        )?;
        if var_ok == 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "La variante #{vid} no pertenece al producto #{}.",
                entrada.producto_id
            )));
        }
    }

    let id = if let Some(sid) = entrada.id {
        let dup: Option<i64> = conn
            .query_row(
                "SELECT id FROM producto_series WHERE UPPER(serie) = UPPER(?1) AND id <> ?2",
                params![serie, sid],
                |r| r.get(0),
            )
            .optional()?;
        if dup.is_some() {
            return Err(ErrorMostrador::Validacion(format!(
                "El número de serie '{serie}' ya existe."
            )));
        }
        let filas = conn.execute(
            "UPDATE producto_series
             SET producto_id = ?1, variante_id = ?2, serie = ?3, estado = ?4,
                 venta_id = ?5, garantia_dias = ?6, nota = ?7
             WHERE id = ?8",
            params![
                entrada.producto_id,
                entrada.variante_id,
                serie,
                estado,
                entrada.venta_id,
                entrada.garantia_dias,
                entrada.nota.trim(),
                sid,
            ],
        )?;
        if filas == 0 {
            return Err(ErrorMostrador::NoEncontrado(format!("Serie #{sid}")));
        }
        sid
    } else {
        let dup: Option<i64> = conn
            .query_row(
                "SELECT id FROM producto_series WHERE UPPER(serie) = UPPER(?1)",
                [&serie],
                |r| r.get(0),
            )
            .optional()?;
        if dup.is_some() {
            return Err(ErrorMostrador::Validacion(format!(
                "El número de serie '{serie}' ya existe."
            )));
        }
        conn.execute(
            "INSERT INTO producto_series
                (producto_id, variante_id, serie, estado, venta_id, garantia_dias, nota, creado_en)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                entrada.producto_id,
                entrada.variante_id,
                serie,
                estado,
                entrada.venta_id,
                entrada.garantia_dias,
                entrada.nota.trim(),
                ahora_local_iso(),
            ],
        )?;
        conn.last_insert_rowid()
    };

    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "serie_guardar",
        "producto_serie",
        Some(id),
        &format!(
            "Serie '{serie}' ({estado}) en producto #{}",
            entrada.producto_id
        ),
    )?;

    conn.query_row(
        "SELECT id, producto_id, variante_id, serie, estado, venta_id, garantia_dias, nota, creado_en
         FROM producto_series WHERE id = ?1",
        [id],
        |r| {
            Ok(SerieProducto {
                id: r.get(0)?,
                producto_id: r.get(1)?,
                variante_id: r.get(2)?,
                serie: r.get(3)?,
                estado: r.get(4)?,
                venta_id: r.get(5)?,
                garantia_dias: r.get(6)?,
                nota: r.get(7)?,
                creado_en: r.get(8)?,
            })
        },
    )
    .map_err(ErrorMostrador::from)
}
