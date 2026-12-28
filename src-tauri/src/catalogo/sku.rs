//! Generador configurable de SKU (5 modos, normalización `es-AR` y resolución de colisiones).

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;

use crate::db::perfil::{self, PerfilComercio};
use crate::error::ErrorMostrador;

/// Parámetros opcionales usados para calcular el próximo SKU sugerido.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ContextoSku {
    /// ID de categoría del producto.
    pub categoria_id: Option<i64>,
    /// Nombre del producto.
    pub nombre: Option<String>,
    /// Marca del producto.
    pub marca: Option<String>,
    /// Talle (si aplica).
    pub talle: Option<String>,
    /// Color (si aplica).
    pub color: Option<String>,
    /// Código de barras del producto (usado por modo `codigo_barras`).
    pub codigo_barras: Option<String>,
}

/// Normaliza un segmento de SKU quitando acentos, convirtiendo `ñ` a `N` y dejando solo `[A-Z0-9]`.
#[must_use]
pub fn normalizar_token_sku(raw: &str, max_len: Option<usize>) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => Some('A'),
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => Some('E'),
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => Some('I'),
            'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => Some('O'),
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => Some('U'),
            'ñ' | 'Ñ' => Some('N'),
            'ç' | 'Ç' => Some('C'),
            c if c.is_ascii_alphanumeric() => Some(c.to_ascii_uppercase()),
            _ => None,
        };
        if let Some(c) = mapped {
            out.push(c);
        }
    }
    if let Some(lim) = max_len {
        out.truncate(lim.max(1));
    }
    out
}

fn expandir_token(
    token: &str,
    cat: &str,
    marca: &str,
    nom: &str,
    talle: &str,
    color: &str,
    num: &str,
) -> String {
    let (clave, lim_opt) = match token.split_once(':') {
        Some((k, n)) => (
            k.trim().to_ascii_uppercase(),
            n.trim().parse::<usize>().ok(),
        ),
        None => (token.trim().to_ascii_uppercase(), None),
    };
    match clave.as_str() {
        "CAT" => normalizar_token_sku(cat, lim_opt),
        "MARCA" => normalizar_token_sku(marca, lim_opt),
        "NOM" => normalizar_token_sku(nom, lim_opt),
        "TALLE" => normalizar_token_sku(talle, lim_opt),
        "COLOR" => normalizar_token_sku(color, lim_opt),
        "NUM" | "SEQ" => num.to_string(),
        otro => normalizar_token_sku(otro, lim_opt),
    }
}

fn construir_base_sku(
    perfil: &PerfilComercio,
    categoria_nombre: &str,
    ctx: &ContextoSku,
    seq: i64,
) -> String {
    let sep = if perfil.formato_sku_separador.is_empty() {
        ""
    } else {
        perfil.formato_sku_separador.as_str()
    };
    let ancho = usize::try_from(perfil.formato_sku_ancho.clamp(2, 8)).unwrap_or(4);
    let num = format!("{:0ancho$}", seq.max(1));
    let pref = {
        let p = normalizar_token_sku(&perfil.formato_sku_prefijo, Some(10));
        if p.is_empty() {
            "PROD".to_string()
        } else {
            p
        }
    };

    let cat_raw = if categoria_nombre.trim().is_empty() {
        "GEN"
    } else {
        categoria_nombre
    };
    let nom_raw = ctx.nombre.as_deref().unwrap_or("");
    let marca_raw = ctx.marca.as_deref().unwrap_or("");
    let talle_raw = ctx.talle.as_deref().unwrap_or("");
    let color_raw = ctx.color.as_deref().unwrap_or("");

    let mut base = match perfil.formato_sku_modo.as_str() {
        "manual" => {
            let n = normalizar_token_sku(nom_raw, Some(6));
            if n.is_empty() {
                format!("{pref}{sep}{num}")
            } else {
                format!("{n}{sep}{num}")
            }
        }
        "secuencial" => format!("{pref}{sep}{num}"),
        "categoria" => {
            let c = {
                let nc = normalizar_token_sku(cat_raw, Some(3));
                if nc.is_empty() {
                    "GEN".to_string()
                } else {
                    nc
                }
            };
            format!("{c}{sep}{num}")
        }
        "plantilla" => {
            let tpl = if perfil.formato_sku_plantilla.trim().is_empty() {
                "{CAT:3}-{NOM:3}-{NUM}"
            } else {
                perfil.formato_sku_plantilla.as_str()
            };
            let mut out = String::new();
            let mut chars = tpl.chars().peekable();
            while let Some(ch) = chars.next() {
                if ch == '{' {
                    let mut expr = String::new();
                    for c2 in chars.by_ref() {
                        if c2 == '}' {
                            break;
                        }
                        expr.push(c2);
                    }
                    let val = expandir_token(
                        &expr, cat_raw, marca_raw, nom_raw, talle_raw, color_raw, &num,
                    );
                    out.push_str(&val);
                } else if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '/' | '.') {
                    out.push(ch.to_ascii_uppercase());
                }
            }
            // Limpiar separadores duplicados o en los bordes
            let limpio = out
                .trim_matches(|c| matches!(c, '-' | '_' | '/' | '.'))
                .replace("--", "-")
                .replace("__", "_");
            if limpio.is_empty() {
                format!("{pref}{sep}{num}")
            } else {
                limpio
            }
        }
        "codigo_barras" => {
            let cb = ctx
                .codigo_barras
                .as_deref()
                .map(|s| normalizar_token_sku(s, Some(32)))
                .unwrap_or_default();
            if cb.is_empty() {
                format!("{pref}{sep}{num}")
            } else {
                cb
            }
        }
        _ => format!("{pref}{sep}{num}"),
    };

    if base.len() > 36 {
        base.truncate(36);
    }
    base
}

fn sku_existe(
    conn: &Connection,
    candidato: &str,
    excluir_id: Option<i64>,
) -> Result<bool, ErrorMostrador> {
    let existe: i64 = match excluir_id {
        Some(eid) => conn.query_row(
            "SELECT COUNT(*) FROM productos WHERE UPPER(sku) = UPPER(?1) AND id <> ?2",
            params![candidato, eid],
            |r| r.get(0),
        )?,
        None => conn.query_row(
            "SELECT COUNT(*) FROM productos WHERE UPPER(sku) = UPPER(?1)",
            [candidato],
            |r| r.get(0),
        )?,
    };
    Ok(existe > 0)
}

/// Resuelve colisiones agregando sufijos `-02`, `-03`, ... hasta hallar un SKU libre.
pub fn resolver_colision_sku(
    conn: &Connection,
    base: &str,
    excluir_id: Option<i64>,
) -> Result<String, ErrorMostrador> {
    let limpio = if base.trim().is_empty() {
        "PROD-0001"
    } else {
        base.trim()
    };
    if !sku_existe(conn, limpio, excluir_id)? {
        return Ok(limpio.to_string());
    }
    for n in 2..=999_u32 {
        let sufijo = format!("-{n:02}");
        let max_base = 40_usize.saturating_sub(sufijo.len());
        let mut candidato: String = limpio.chars().take(max_base).collect();
        candidato.push_str(&sufijo);
        if !sku_existe(conn, &candidato, excluir_id)? {
            return Ok(candidato);
        }
    }
    Err(ErrorMostrador::Validacion(format!(
        "No se pudo encontrar un SKU único basado en '{limpio}'."
    )))
}

fn nombre_categoria(
    conn: &Connection,
    categoria_id: Option<i64>,
) -> Result<String, ErrorMostrador> {
    let Some(cid) = categoria_id else {
        return Ok("GEN".to_string());
    };
    Ok(conn
        .query_row("SELECT nombre FROM categorias WHERE id = ?1", [cid], |r| {
            r.get(0)
        })
        .optional()?
        .unwrap_or_else(|| "GEN".to_string()))
}

/// Previsualiza el próximo SKU sin incrementar `sku_secuencia`.
pub fn previsualizar_proximo_sku(
    conn: &Connection,
    ctx: &ContextoSku,
) -> Result<String, ErrorMostrador> {
    let perfil = perfil::obtener_perfil_completo(conn)?;
    let cat = nombre_categoria(conn, ctx.categoria_id)?;
    let base = construir_base_sku(&perfil, &cat, ctx, perfil.sku_secuencia);
    resolver_colision_sku(conn, &base, None)
}

/// Genera y reserva un SKU único incrementando `sku_secuencia` dentro de la transacción actual.
pub fn asignar_siguiente_sku(
    conn: &Connection,
    ctx: &ContextoSku,
    excluir_id: Option<i64>,
) -> Result<String, ErrorMostrador> {
    let perfil = perfil::obtener_perfil_completo(conn)?;
    let cat = nombre_categoria(conn, ctx.categoria_id)?;
    let base = construir_base_sku(&perfil, &cat, ctx, perfil.sku_secuencia);
    let elegido = resolver_colision_sku(conn, &base, excluir_id)?;
    let usa_seq = matches!(
        perfil.formato_sku_modo.as_str(),
        "secuencial" | "categoria" | "plantilla" | "manual"
    ) || ctx.codigo_barras.as_deref().unwrap_or("").trim().is_empty();
    if usa_seq {
        conn.execute(
            "UPDATE perfil_comercio SET sku_secuencia = sku_secuencia + 1 WHERE id = 1",
            [],
        )?;
    }
    Ok(elegido)
}

/// Indica si un producto ya tuvo ventas registradas (para respetar `sku_inmutable_impreso`).
pub fn producto_tiene_ventas(conn: &Connection, producto_id: i64) -> Result<bool, ErrorMostrador> {
    let cnt: i64 = conn.query_row(
        "SELECT COUNT(*) FROM venta_items WHERE producto_id = ?1",
        [producto_id],
        |r| r.get(0),
    )?;
    Ok(cnt > 0)
}

/// Asigna SKU automático a todos los productos que tengan SKU vacío o temporal (`TMP-*`).
pub fn generar_skus_faltantes(conn: &mut Connection) -> Result<usize, ErrorMostrador> {
    let perfil = perfil::obtener_perfil_completo(conn)?;
    let tx = conn.transaction()?;
    let mut stmt = tx.prepare(
        "SELECT p.id, p.categoria_id, p.nombre, p.marca,
                COALESCE((SELECT cb.codigo FROM producto_codigos_barras cb WHERE cb.producto_id = p.id ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1), '')
         FROM productos p
         WHERE TRIM(p.sku) = '' OR UPPER(p.sku) LIKE 'TMP-%'
         ORDER BY p.id ASC",
    )?;
    let candidatos = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let mut actualizados = 0_usize;
    for (pid, cat_id, nombre, marca, cb) in candidatos {
        if perfil.sku_inmutable_impreso && producto_tiene_ventas(&tx, pid)? {
            continue;
        }
        let nuevo_sku = asignar_siguiente_sku(
            &tx,
            &ContextoSku {
                categoria_id: cat_id,
                nombre: Some(nombre),
                marca: Some(marca),
                talle: None,
                color: None,
                codigo_barras: Some(cb),
            },
            Some(pid),
        )?;
        tx.execute(
            "UPDATE productos SET sku = ?1 WHERE id = ?2",
            params![nuevo_sku, pid],
        )?;
        actualizados += 1;
    }
    tx.commit()?;
    Ok(actualizados)
}
