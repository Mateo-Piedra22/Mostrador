//! Aumento masivo de precios con vista previa, historial inmutable y promociones.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;
use crate::seguridad::{registrar_auditoria, ContextoSesion};

/// Parámetros de un ajuste masivo de precios o costos.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FiltroAumentoMasivo {
    /// Categoría opcional a filtrar (`None` = todas).
    pub categoria_id: Option<i64>,
    /// Proveedor opcional a filtrar (`None` = todos).
    pub proveedor_id: Option<i64>,
    /// Campo a modificar: `"precio"` o `"costo"`.
    pub campo: String,
    /// Variación en basis points (`1000 = +10%`, `-500 = -5%`).
    pub porcentaje_bps: i64,
    /// Múltiplo de redondeo en centavos (ej. `1000 = $10`, `0` = sin redondear).
    pub redondeo_multiplo_centavos: i64,
    /// Motivo registrado en historial.
    pub motivo: String,
}

/// Fila de vista previa del aumento masivo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VistaPreviaAumento {
    /// ID de producto.
    pub producto_id: i64,
    /// SKU.
    pub sku: String,
    /// Nombre.
    pub nombre: String,
    /// Valor anterior en centavos.
    pub valor_anterior_centavos: i64,
    /// Valor nuevo en centavos.
    pub valor_nuevo_centavos: i64,
}

/// Registro del historial de precios.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistorialPrecioItem {
    /// ID del registro.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub producto_nombre: String,
    /// Campo modificado (`precio` o `costo`).
    pub campo: String,
    /// Valor anterior en centavos.
    pub valor_anterior_centavos: i64,
    /// Valor nuevo en centavos.
    pub valor_nuevo_centavos: i64,
    /// Origen (`manual`, `masivo`, `compra`).
    pub origen: String,
    /// Motivo.
    pub motivo: String,
    /// Usuario que ejecutó el cambio.
    pub usuario_nombre: String,
}

/// Promoción comercial configurable.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Promocion {
    /// ID (0 al crear).
    pub id: i64,
    /// Nombre visible.
    pub nombre: String,
    /// Tipo (`nxm`, `descuento_pct`, `precio_fijo`, `combo`).
    pub tipo: String,
    /// Reglas en JSON.
    pub reglas_json: String,
    /// Vigencia desde (`YYYY-MM-DD`).
    pub desde: String,
    /// Vigencia hasta (`YYYY-MM-DD`).
    pub hasta: String,
    /// Activa.
    pub activa: bool,
}

/// Calcula el nuevo valor en centavos con aritmética entera `i128` y redondeo half-up.
pub fn calcular_nuevo_valor(actual: i64, porcentaje_bps: i64, redondeo_multiplo: i64) -> i64 {
    let base = i128::from(actual.max(0));
    let factor = 10_000_i128 + i128::from(porcentaje_bps);
    if factor <= 0 {
        return 0;
    }
    let crudo = (base * factor + 5_000) / 10_000;
    let redondeado = if redondeo_multiplo > 1 {
        let m = i128::from(redondeo_multiplo);
        ((crudo + m / 2) / m) * m
    } else {
        crudo
    };
    i64::try_from(redondeado.max(0)).unwrap_or(actual)
}

/// Simula un aumento masivo sin persistir cambios.
pub fn previsualizar_aumento_masivo(
    conn: &Connection,
    filtro: &FiltroAumentoMasivo,
) -> Result<Vec<VistaPreviaAumento>, ErrorMostrador> {
    let campo_col = match filtro.campo.as_str() {
        "precio" => "precio_centavos",
        "costo" => "costo_centavos",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "El campo debe ser 'precio' o 'costo'.".to_string(),
            ));
        }
    };
    if filtro.porcentaje_bps == 0 {
        return Ok(Vec::new());
    }

    let sql = format!(
        "SELECT id, sku, nombre, {campo_col}
         FROM productos
         WHERE activo = 1
           AND (?1 IS NULL OR categoria_id = ?1)
           AND (?2 IS NULL OR proveedor_id = ?2)
         ORDER BY nombre ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![filtro.categoria_id, filtro.proveedor_id], |r| {
        let ant: i64 = r.get(3)?;
        let nuevo = calcular_nuevo_valor(
            ant,
            filtro.porcentaje_bps,
            filtro.redondeo_multiplo_centavos,
        );
        Ok(VistaPreviaAumento {
            producto_id: r.get(0)?,
            sku: r.get(1)?,
            nombre: r.get(2)?,
            valor_anterior_centavos: ant,
            valor_nuevo_centavos: nuevo,
        })
    })?;

    let mut out = Vec::new();
    for r in rows {
        let item = r?;
        if item.valor_anterior_centavos != item.valor_nuevo_centavos {
            out.push(item);
        }
    }
    Ok(out)
}

/// Aplica atómicamente un aumento masivo e inserta el historial por cada producto modificado.
pub fn aplicar_aumento_masivo(
    conn: &mut Connection,
    actor: &ContextoSesion,
    filtro: &FiltroAumentoMasivo,
) -> Result<usize, ErrorMostrador> {
    let motivo = filtro.motivo.trim();
    if motivo.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El motivo del ajuste masivo es obligatorio.".to_string(),
        ));
    }
    let items = previsualizar_aumento_masivo(conn, filtro)?;
    if items.is_empty() {
        return Ok(0);
    }
    let campo_col = if filtro.campo == "costo" {
        "costo_centavos"
    } else {
        "precio_centavos"
    };
    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;
    let sql_upd =
        format!("UPDATE productos SET {campo_col} = ?1, actualizado_en = ?2 WHERE id = ?3");
    for it in &items {
        tx.execute(
            &sql_upd,
            params![it.valor_nuevo_centavos, ahora, it.producto_id],
        )?;
        tx.execute(
            "INSERT INTO historial_precios
                (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                 valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'masivo', ?8, ?9, ?10)",
            params![
                ahora,
                it.producto_id,
                it.sku,
                it.nombre,
                filtro.campo,
                it.valor_anterior_centavos,
                it.valor_nuevo_centavos,
                motivo,
                actor.usuario_id,
                actor.usuario_nombre,
            ],
        )?;
    }
    registrar_auditoria(
        &tx,
        Some(actor),
        "catalogo.aumento_masivo",
        "producto",
        None,
        &format!(
            "campo={}, bps={}, afectados={}, motivo={motivo}",
            filtro.campo,
            filtro.porcentaje_bps,
            items.len()
        ),
    )?;
    tx.commit()?;
    Ok(items.len())
}

/// Lista el historial de cambios de precio/costo.
pub fn listar_historial_precios(
    conn: &Connection,
    producto_id: Option<i64>,
    limite: i64,
) -> Result<Vec<HistorialPrecioItem>, ErrorMostrador> {
    let lim = limite.clamp(1, 500);
    let mut stmt = conn.prepare(
        "SELECT id, fecha, sku, producto_nombre, campo, valor_anterior_centavos,
                valor_nuevo_centavos, origen, motivo, usuario_nombre
         FROM historial_precios
         WHERE (?1 IS NULL OR producto_id = ?1)
         ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![producto_id, lim], |r| {
        Ok(HistorialPrecioItem {
            id: r.get(0)?,
            fecha: r.get(1)?,
            sku: r.get(2)?,
            producto_nombre: r.get(3)?,
            campo: r.get(4)?,
            valor_anterior_centavos: r.get(5)?,
            valor_nuevo_centavos: r.get(6)?,
            origen: r.get(7)?,
            motivo: r.get(8)?,
            usuario_nombre: r.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Lista promociones configuradas.
pub fn listar_promociones(conn: &Connection) -> Result<Vec<Promocion>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, nombre, tipo, reglas_json, desde, hasta, activa
         FROM promociones ORDER BY activa DESC, id DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Promocion {
            id: r.get(0)?,
            nombre: r.get(1)?,
            tipo: r.get(2)?,
            reglas_json: r.get(3)?,
            desde: r.get(4)?,
            hasta: r.get(5)?,
            activa: r.get::<_, i64>(6)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza una promoción.
pub fn guardar_promocion(
    conn: &Connection,
    entrada: &Promocion,
) -> Result<Promocion, ErrorMostrador> {
    let nombre = entrada.nombre.trim();
    if nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El nombre de la promoción es obligatorio.".to_string(),
        ));
    }
    let id = if entrada.id > 0 {
        conn.execute(
            "UPDATE promociones
             SET nombre = ?1, tipo = ?2, reglas_json = ?3, desde = ?4, hasta = ?5, activa = ?6
             WHERE id = ?7",
            params![
                nombre,
                entrada.tipo.trim(),
                entrada.reglas_json,
                entrada.desde.trim(),
                entrada.hasta.trim(),
                i64::from(entrada.activa),
                entrada.id,
            ],
        )?;
        entrada.id
    } else {
        conn.execute(
            "INSERT INTO promociones (nombre, tipo, reglas_json, desde, hasta, activa)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                nombre,
                entrada.tipo.trim(),
                entrada.reglas_json,
                entrada.desde.trim(),
                entrada.hasta.trim(),
                i64::from(entrada.activa),
            ],
        )?;
        conn.last_insert_rowid()
    };
    Ok(Promocion {
        id,
        nombre: nombre.to_string(),
        tipo: entrada.tipo.trim().to_string(),
        reglas_json: entrada.reglas_json.clone(),
        desde: entrada.desde.trim().to_string(),
        hasta: entrada.hasta.trim().to_string(),
        activa: entrada.activa,
    })
}
