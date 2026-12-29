//! CRUD de tablas auxiliares del catálogo: categorías, unidades, alícuotas IVA y listas de precios.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Categoría de producto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Categoria {
    /// Identificador.
    pub id: i64,
    /// Nombre visible.
    pub nombre: String,
    /// Color hexadecimal opcional.
    pub color: String,
    /// Orden de presentación.
    pub orden: i64,
    /// Activa para nuevas altas.
    pub activa: bool,
}

/// Unidad de medida.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnidadMedida {
    /// Identificador.
    pub id: i64,
    /// Código corto (`u.`, `kg`, `m`, `lt`).
    pub codigo: String,
    /// Nombre descriptivo.
    pub nombre: String,
    /// Permite cantidades fraccionarias.
    pub permite_decimales: bool,
    /// Paso en milésimas.
    pub paso_milli: i64,
    /// Lista JSON de accesos rápidos en POS.
    pub accesos_rapidos_json: String,
    /// Activa.
    pub activa: bool,
}

/// Alícuota de IVA oficial ARCA.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlicuotaIva {
    /// Identificador.
    pub id: i64,
    /// Código numérico ARCA (3=0%, 4=10.5%, 5=21%, 6=27%, etc.).
    pub codigo_arca: i64,
    /// Etiqueta visible.
    pub nombre: String,
    /// Tasa en basis points (`2100 = 21%`, `1050 = 10,5%`).
    pub tasa_bps: i64,
    /// Alícuota por defecto en nuevas altas.
    pub predeterminada: bool,
    /// Activa.
    pub activa: bool,
}

/// Lista de precios (Minorista, Mayorista, Gremio, etc.).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListaPrecio {
    /// Identificador.
    pub id: i64,
    /// Código único interno.
    pub codigo: String,
    /// Nombre visible.
    pub nombre: String,
    /// Ajuste en basis points sobre el precio base (negativo = descuento).
    pub ajuste_bps: i64,
    /// Lista predeterminada en POS.
    pub predeterminada: bool,
    /// Activa.
    pub activa: bool,
}

/// Lista todas las categorías ordenadas.
pub fn listar_categorias(conn: &Connection) -> Result<Vec<Categoria>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, nombre, color, orden, activa FROM categorias ORDER BY orden, nombre",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Categoria {
            id: r.get(0)?,
            nombre: r.get(1)?,
            color: r.get(2)?,
            orden: r.get(3)?,
            activa: r.get::<_, i64>(4)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza una categoría.
pub fn guardar_categoria(
    conn: &Connection,
    id: Option<i64>,
    nombre: &str,
    color: &str,
    orden: i64,
    activa: bool,
) -> Result<Categoria, ErrorMostrador> {
    let nombre_l = nombre.trim();
    if nombre_l.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El nombre de la categoría es obligatorio.".to_string(),
        ));
    }
    let cid = if let Some(eid) = id {
        conn.execute(
            "UPDATE categorias SET nombre = ?1, color = ?2, orden = ?3, activa = ?4 WHERE id = ?5",
            params![nombre_l, color.trim(), orden, i64::from(activa), eid],
        )?;
        eid
    } else {
        conn.execute(
            "INSERT INTO categorias (nombre, color, orden, activa) VALUES (?1, ?2, ?3, ?4)",
            params![nombre_l, color.trim(), orden, i64::from(activa)],
        )?;
        conn.last_insert_rowid()
    };
    Ok(Categoria {
        id: cid,
        nombre: nombre_l.to_string(),
        color: color.trim().to_string(),
        orden,
        activa,
    })
}

/// Lista las unidades de medida.
pub fn listar_unidades(conn: &Connection) -> Result<Vec<UnidadMedida>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, codigo, nombre, permite_decimales, paso_milli, accesos_rapidos_json, activa
         FROM unidades_medida ORDER BY nombre",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(UnidadMedida {
            id: r.get(0)?,
            codigo: r.get(1)?,
            nombre: r.get(2)?,
            permite_decimales: r.get::<_, i64>(3)? != 0,
            paso_milli: r.get(4)?,
            accesos_rapidos_json: r.get(5)?,
            activa: r.get::<_, i64>(6)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza una unidad de medida.
pub fn guardar_unidad(
    conn: &Connection,
    entrada: &UnidadMedida,
) -> Result<UnidadMedida, ErrorMostrador> {
    let codigo = entrada.codigo.trim();
    let nombre = entrada.nombre.trim();
    if codigo.is_empty() || nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Código y nombre de la unidad son obligatorios.".to_string(),
        ));
    }
    if entrada.paso_milli <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El paso en milésimas debe ser mayor a cero.".to_string(),
        ));
    }
    let id = if entrada.id > 0 {
        conn.execute(
            "UPDATE unidades_medida
             SET codigo = ?1, nombre = ?2, permite_decimales = ?3, paso_milli = ?4,
                 accesos_rapidos_json = ?5, activa = ?6
             WHERE id = ?7",
            params![
                codigo,
                nombre,
                i64::from(entrada.permite_decimales),
                entrada.paso_milli,
                entrada.accesos_rapidos_json,
                i64::from(entrada.activa),
                entrada.id,
            ],
        )?;
        entrada.id
    } else {
        conn.execute(
            "INSERT INTO unidades_medida
                (codigo, nombre, permite_decimales, paso_milli, accesos_rapidos_json, activa)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                codigo,
                nombre,
                i64::from(entrada.permite_decimales),
                entrada.paso_milli,
                entrada.accesos_rapidos_json,
                i64::from(entrada.activa),
            ],
        )?;
        conn.last_insert_rowid()
    };
    Ok(UnidadMedida {
        id,
        codigo: codigo.to_string(),
        nombre: nombre.to_string(),
        permite_decimales: entrada.permite_decimales,
        paso_milli: entrada.paso_milli,
        accesos_rapidos_json: entrada.accesos_rapidos_json.clone(),
        activa: entrada.activa,
    })
}

/// Lista las alícuotas de IVA.
pub fn listar_alicuotas_iva(conn: &Connection) -> Result<Vec<AlicuotaIva>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, codigo_arca, nombre, tasa_bps, predeterminada, activa
         FROM alicuotas_iva ORDER BY tasa_bps",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AlicuotaIva {
            id: r.get(0)?,
            codigo_arca: r.get(1)?,
            nombre: r.get(2)?,
            tasa_bps: r.get(3)?,
            predeterminada: r.get::<_, i64>(4)? != 0,
            activa: r.get::<_, i64>(5)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Lista las listas de precios.
pub fn listar_listas_precios(conn: &Connection) -> Result<Vec<ListaPrecio>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, codigo, nombre, ajuste_bps, predeterminada, activa
         FROM listas_precios ORDER BY predeterminada DESC, nombre",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(ListaPrecio {
            id: r.get(0)?,
            codigo: r.get(1)?,
            nombre: r.get(2)?,
            ajuste_bps: r.get(3)?,
            predeterminada: r.get::<_, i64>(4)? != 0,
            activa: r.get::<_, i64>(5)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza una lista de precios.
pub fn guardar_lista_precio(
    conn: &mut Connection,
    entrada: &ListaPrecio,
) -> Result<ListaPrecio, ErrorMostrador> {
    let codigo = entrada.codigo.trim().to_lowercase();
    let nombre = entrada.nombre.trim();
    if codigo.is_empty() || nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Código y nombre de la lista son obligatorios.".to_string(),
        ));
    }
    if !(-10_000..=100_000).contains(&entrada.ajuste_bps) {
        return Err(ErrorMostrador::Validacion(
            "El ajuste de la lista de precios debe estar entre -100% y +1000%.".to_string(),
        ));
    }
    let tx = conn.transaction()?;
    if entrada.predeterminada {
        tx.execute("UPDATE listas_precios SET predeterminada = 0", [])?;
    }
    let id = if entrada.id > 0 {
        tx.execute(
            "UPDATE listas_precios
             SET codigo = ?1, nombre = ?2, ajuste_bps = ?3, predeterminada = ?4, activa = ?5
             WHERE id = ?6",
            params![
                codigo,
                nombre,
                entrada.ajuste_bps,
                i64::from(entrada.predeterminada),
                i64::from(entrada.activa),
                entrada.id,
            ],
        )?;
        entrada.id
    } else {
        tx.execute(
            "INSERT INTO listas_precios (codigo, nombre, ajuste_bps, predeterminada, activa)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                codigo,
                nombre,
                entrada.ajuste_bps,
                i64::from(entrada.predeterminada),
                i64::from(entrada.activa),
            ],
        )?;
        tx.last_insert_rowid()
    };
    tx.commit()?;
    Ok(ListaPrecio {
        id,
        codigo,
        nombre: nombre.to_string(),
        ajuste_bps: entrada.ajuste_bps,
        predeterminada: entrada.predeterminada,
        activa: entrada.activa,
    })
}
