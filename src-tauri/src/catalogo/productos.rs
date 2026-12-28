//! CRUD completo de productos multirubro (multi-código, variantes, lotes, combos y kardex).

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, parsear_fecha_prefijo};
use crate::core::validacion::{validar_ean13, validar_ean8, validar_sku};
use crate::error::ErrorMostrador;
use crate::seguridad::{registrar_auditoria, ContextoSesion};

/// Construye una consulta FTS5 segura por prefijo a partir de texto libre del usuario.
pub(crate) fn construir_query_fts(raw: &str) -> String {
    raw.split_whitespace()
        .filter_map(|tok| {
            let limpio: String = tok
                .chars()
                .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
                .collect();
            if limpio.is_empty() {
                None
            } else {
                Some(format!("\"{limpio}\"*"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Código de barras adicional (o de bulto) vinculado a un producto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodigoBarras {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Código EAN/UPC/interno.
    pub codigo: String,
    /// Marca el código principal del producto.
    pub es_principal: bool,
    /// Unidades/kg equivalentes al escanear este bulto (`1000 = 1`).
    pub cantidad_bulto_milli: i64,
}

/// Variante de producto (talle/color/etc.).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VarianteProducto {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Atributos en JSON (ej. `{"talle":"M","color":"Azul"}`).
    pub atributos_json: String,
    /// SKU propio de la variante.
    pub sku_variante: String,
    /// Stock de la variante en milésimas.
    pub stock_milli: i64,
    /// Recargo/descuento sobre el precio base en centavos.
    pub precio_extra_centavos: i64,
    /// Activa.
    pub activa: bool,
    /// Hash SHA-256 de imagen WebP asociada a la variante.
    #[serde(default)]
    pub imagen_hash: String,
    /// Texto alternativo de accesibilidad.
    #[serde(default)]
    pub imagen_alt: String,
}

/// Lote con fecha de vencimiento (dietética/farmacia/alimentos).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoteProducto {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Número o código de lote.
    pub lote: String,
    /// Fecha de vencimiento `YYYY-MM-DD`.
    pub vence_el: String,
    /// Cantidad disponible en milésimas.
    pub cantidad_milli: i64,
}

/// Componente de un combo o kit.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponenteCombo {
    /// ID del producto componente.
    pub componente_producto_id: i64,
    /// Cantidad consumida por unidad de combo en milésimas.
    pub cantidad_milli: i64,
}

/// Resumen de producto para listado y búsqueda en catálogo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoCatalogo {
    /// Identificador.
    pub id: i64,
    /// SKU interno.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Variante o presentación corta.
    pub variante: String,
    /// Marca.
    pub marca: String,
    /// Ubicación en depósito/góndola.
    pub ubicacion: String,
    /// Categoría.
    pub categoria_id: Option<i64>,
    /// Nombre de categoría.
    pub categoria_nombre: String,
    /// Proveedor principal.
    pub proveedor_id: Option<i64>,
    /// Nombre de proveedor.
    pub proveedor_nombre: String,
    /// Unidad de medida.
    pub unidad_id: Option<i64>,
    /// Código corto de unidad.
    pub unidad_codigo: String,
    /// Alícuota de IVA.
    pub alicuota_iva_id: Option<i64>,
    /// Tasa IVA en basis points.
    pub alicuota_iva_bps: i64,
    /// Costo en centavos (`None` si el actor no tiene `catalog.see_cost`).
    pub costo_centavos: Option<i64>,
    /// Precio base de venta en centavos.
    pub precio_centavos: i64,
    /// Stock en milésimas.
    pub stock_milli: i64,
    /// Stock mínimo en milésimas.
    pub stock_min_milli: i64,
    /// Stock objetivo en milésimas.
    pub stock_obj_milli: i64,
    /// Controla stock.
    pub controla_stock: bool,
    /// Es pesable / balanza.
    pub es_pesable: bool,
    /// Es combo/kit.
    pub es_combo: bool,
    /// Destacado en POS.
    pub favorito: bool,
    /// Activo.
    pub activo: bool,
    /// Código de barras principal.
    pub codigo_principal: String,
    /// Hash SHA-256 de imagen WebP asociada (vacío si no tiene).
    #[serde(default)]
    pub imagen_hash: String,
    /// Texto alternativo de accesibilidad.
    #[serde(default)]
    pub imagen_alt: String,
}

/// Entrada para crear o actualizar un producto junto con sus satélites.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardarProductoEntrada {
    /// Identificador (`None` para alta).
    pub id: Option<i64>,
    /// SKU único.
    pub sku: String,
    /// Nombre visible.
    pub nombre: String,
    /// Variante corta.
    pub variante: String,
    /// Marca.
    pub marca: String,
    /// Ubicación.
    pub ubicacion: String,
    /// Categoría.
    pub categoria_id: Option<i64>,
    /// Proveedor.
    pub proveedor_id: Option<i64>,
    /// Unidad de medida.
    pub unidad_id: Option<i64>,
    /// Alícuota IVA.
    pub alicuota_iva_id: Option<i64>,
    /// Costo unitario en centavos (`None` conserva el valor previo al editar sin `catalog.see_cost`).
    #[serde(default)]
    pub costo_centavos: Option<i64>,
    /// Precio de venta en centavos.
    pub precio_centavos: i64,
    /// Stock inicial (solo en alta; en edición se ajusta vía kardex o compra).
    pub stock_milli: i64,
    /// Stock mínimo.
    pub stock_min_milli: i64,
    /// Stock objetivo.
    pub stock_obj_milli: i64,
    /// Controla stock.
    pub controla_stock: bool,
    /// Es pesable.
    pub es_pesable: bool,
    /// Es combo.
    pub es_combo: bool,
    /// Favorito.
    pub favorito: bool,
    /// Activo.
    pub activo: bool,
    /// Códigos de barras asociados.
    pub codigos: Vec<CodigoBarras>,
    /// Variantes asociadas.
    pub variantes: Vec<VarianteProducto>,
    /// Lotes y vencimientos asociados.
    pub lotes: Vec<LoteProducto>,
    /// Componentes cuando `es_combo == true`.
    pub combo_componentes: Vec<ComponenteCombo>,
}

/// Detalle completo de un producto para edición.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoDetalle {
    /// Datos base.
    pub producto: ProductoCatalogo,
    /// Códigos de barras.
    pub codigos: Vec<CodigoBarras>,
    /// Variantes.
    pub variantes: Vec<VarianteProducto>,
    /// Lotes y vencimientos.
    pub lotes: Vec<LoteProducto>,
    /// Componentes si es combo.
    pub combo_componentes: Vec<ComponenteCombo>,
}

/// Movimiento de kardex de stock.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovimientoStockItem {
    /// Identificador.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// Producto ID.
    pub producto_id: i64,
    /// SKU.
    pub sku: String,
    /// Nombre del producto.
    pub producto_nombre: String,
    /// Tipo de movimiento (`venta`, `compra`, `devolucion`, `ajuste`, `alta`).
    pub tipo: String,
    /// Variación en milésimas.
    pub delta_milli: i64,
    /// Stock resultante en milésimas.
    pub stock_resultante_milli: i64,
    /// Motivo o referencia.
    pub motivo: String,
}

/// Página de resultados del catálogo con conteo total real (`BE-22`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaginaProductosCatalogo {
    /// Productos de la página solicitada.
    pub items: Vec<ProductoCatalogo>,
    /// Cantidad total que coincide con los filtros.
    pub total: i64,
    /// Desplazamiento aplicado.
    pub offset: i64,
    /// Límite aplicado.
    pub limite: i64,
}

/// Lista productos del catálogo usando FTS5 sanitizado + paginación real (`BE-22`).
#[allow(clippy::too_many_arguments)]
pub fn listar_productos(
    conn: &Connection,
    actor: &ContextoSesion,
    busqueda: &str,
    categoria_id: Option<i64>,
    solo_activos: bool,
    solo_bajo_stock: bool,
    limite: Option<i64>,
    offset: Option<i64>,
) -> Result<PaginaProductosCatalogo, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let q = busqueda.trim();
    let fts_q = construir_query_fts(q);
    let patron = format!("%{q}%");
    let lim = limite.unwrap_or(50).clamp(1, 500);
    let off = offset.unwrap_or(0).max(0);

    let (where_sql, use_fts) = if !q.is_empty() && !fts_q.is_empty() {
        (
            "WHERE (p.id IN (SELECT rowid FROM productos_fts WHERE productos_fts MATCH ?1)
                    OR EXISTS (SELECT 1 FROM producto_codigos_barras cb2 WHERE cb2.producto_id = p.id AND cb2.codigo LIKE ?2))
               AND (?3 IS NULL OR p.categoria_id = ?3)
               AND (?4 = 0 OR p.activo = 1)
               AND (?5 = 0 OR (p.controla_stock = 1 AND p.stock_milli <= p.stock_min_milli))",
            true,
        )
    } else {
        (
            "WHERE (?1 = '' OR p.sku LIKE ?2 OR p.nombre LIKE ?2 OR p.marca LIKE ?2 OR p.variante LIKE ?2
                    OR EXISTS (SELECT 1 FROM producto_codigos_barras cb2 WHERE cb2.producto_id = p.id AND cb2.codigo LIKE ?2))
               AND (?3 IS NULL OR p.categoria_id = ?3)
               AND (?4 = 0 OR p.activo = 1)
               AND (?5 = 0 OR (p.controla_stock = 1 AND p.stock_milli <= p.stock_min_milli))",
            false,
        )
    };
    let p1 = if use_fts { fts_q.as_str() } else { q };

    let sql_total = format!("SELECT COUNT(*) FROM productos p {where_sql}");
    let total: i64 = conn.query_row(
        &sql_total,
        params![
            p1,
            patron,
            categoria_id,
            i64::from(solo_activos),
            i64::from(solo_bajo_stock),
        ],
        |r| r.get(0),
    )?;

    let sql_items = format!(
        "SELECT p.id, p.sku, p.nombre, p.variante, p.marca, p.ubicacion,
                p.categoria_id, COALESCE(c.nombre, ''),
                p.proveedor_id, COALESCE(pr.nombre, ''),
                p.unidad_id, COALESCE(u.codigo, 'u.'),
                p.alicuota_iva_id, COALESCE(a.tasa_bps, 2100),
                p.costo_centavos, p.precio_centavos,
                p.stock_milli, p.stock_min_milli, p.stock_obj_milli,
                p.controla_stock, p.es_pesable, p.es_combo, p.favorito, p.activo,
                COALESCE((
                    SELECT cb.codigo FROM producto_codigos_barras cb
                    WHERE cb.producto_id = p.id
                    ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1
                ), ''),
                p.imagen_hash, p.imagen_alt
         FROM productos p
         LEFT JOIN categorias c ON c.id = p.categoria_id
         LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
         LEFT JOIN unidades_medida u ON u.id = p.unidad_id
         LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
         {where_sql}
         ORDER BY p.favorito DESC, p.nombre ASC
         LIMIT ?6 OFFSET ?7"
    );
    let mut stmt = conn.prepare(&sql_items)?;

    let rows = stmt.query_map(
        params![
            p1,
            patron,
            categoria_id,
            i64::from(solo_activos),
            i64::from(solo_bajo_stock),
            lim,
            off,
        ],
        |r| {
            let costo_raw: i64 = r.get(14)?;
            Ok(ProductoCatalogo {
                id: r.get(0)?,
                sku: r.get(1)?,
                nombre: r.get(2)?,
                variante: r.get(3)?,
                marca: r.get(4)?,
                ubicacion: r.get(5)?,
                categoria_id: r.get(6)?,
                categoria_nombre: r.get(7)?,
                proveedor_id: r.get(8)?,
                proveedor_nombre: r.get(9)?,
                unidad_id: r.get(10)?,
                unidad_codigo: r.get(11)?,
                alicuota_iva_id: r.get(12)?,
                alicuota_iva_bps: r.get(13)?,
                costo_centavos: if ver_costos { Some(costo_raw) } else { None },
                precio_centavos: r.get(15)?,
                stock_milli: r.get(16)?,
                stock_min_milli: r.get(17)?,
                stock_obj_milli: r.get(18)?,
                controla_stock: r.get::<_, i64>(19)? != 0,
                es_pesable: r.get::<_, i64>(20)? != 0,
                es_combo: r.get::<_, i64>(21)? != 0,
                favorito: r.get::<_, i64>(22)? != 0,
                activo: r.get::<_, i64>(23)? != 0,
                codigo_principal: r.get(24)?,
                imagen_hash: r.get(25)?,
                imagen_alt: r.get(26)?,
            })
        },
    )?;

    let mut items = Vec::new();
    for r in rows {
        items.push(r?);
    }
    Ok(PaginaProductosCatalogo {
        items,
        total,
        offset: off,
        limite: lim,
    })
}

/// Obtiene el detalle completo de un producto (incluyendo códigos, variantes, lotes y combos).
pub fn obtener_producto_detalle(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
) -> Result<ProductoDetalle, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let prod: Option<ProductoCatalogo> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, p.marca, p.ubicacion,
                    p.categoria_id, COALESCE(c.nombre, ''),
                    p.proveedor_id, COALESCE(pr.nombre, ''),
                    p.unidad_id, COALESCE(u.codigo, 'u.'),
                    p.alicuota_iva_id, COALESCE(a.tasa_bps, 2100),
                    p.costo_centavos, p.precio_centavos,
                    p.stock_milli, p.stock_min_milli, p.stock_obj_milli,
                    p.controla_stock, p.es_pesable, p.es_combo, p.favorito, p.activo,
                    COALESCE((
                        SELECT cb.codigo FROM producto_codigos_barras cb
                        WHERE cb.producto_id = p.id
                        ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1
                    ), ''),
                    p.imagen_hash, p.imagen_alt
             FROM productos p
             LEFT JOIN categorias c ON c.id = p.categoria_id
             LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.id = ?1",
            [id],
            |r| {
                let costo_raw: i64 = r.get(14)?;
                Ok(ProductoCatalogo {
                    id: r.get(0)?,
                    sku: r.get(1)?,
                    nombre: r.get(2)?,
                    variante: r.get(3)?,
                    marca: r.get(4)?,
                    ubicacion: r.get(5)?,
                    categoria_id: r.get(6)?,
                    categoria_nombre: r.get(7)?,
                    proveedor_id: r.get(8)?,
                    proveedor_nombre: r.get(9)?,
                    unidad_id: r.get(10)?,
                    unidad_codigo: r.get(11)?,
                    alicuota_iva_id: r.get(12)?,
                    alicuota_iva_bps: r.get(13)?,
                    costo_centavos: if ver_costos { Some(costo_raw) } else { None },
                    precio_centavos: r.get(15)?,
                    stock_milli: r.get(16)?,
                    stock_min_milli: r.get(17)?,
                    stock_obj_milli: r.get(18)?,
                    controla_stock: r.get::<_, i64>(19)? != 0,
                    es_pesable: r.get::<_, i64>(20)? != 0,
                    es_combo: r.get::<_, i64>(21)? != 0,
                    favorito: r.get::<_, i64>(22)? != 0,
                    activo: r.get::<_, i64>(23)? != 0,
                    codigo_principal: r.get(24)?,
                    imagen_hash: r.get(25)?,
                    imagen_alt: r.get(26)?,
                })
            },
        )
        .optional()?;

    let Some(producto) = prod else {
        return Err(ErrorMostrador::NoEncontrado(format!("Producto #{id}")));
    };

    let mut stmt_cb = conn.prepare(
        "SELECT id, codigo, es_principal, cantidad_bulto_milli
         FROM producto_codigos_barras WHERE producto_id = ?1 ORDER BY es_principal DESC, id ASC",
    )?;
    let codigos = stmt_cb
        .query_map([id], |r| {
            Ok(CodigoBarras {
                id: r.get(0)?,
                codigo: r.get(1)?,
                es_principal: r.get::<_, i64>(2)? != 0,
                cantidad_bulto_milli: r.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt_var = conn.prepare(
        "SELECT id, atributos_json, sku_variante, stock_milli, precio_extra_centavos, activa, imagen_hash, imagen_alt
         FROM producto_variantes WHERE producto_id = ?1 ORDER BY id ASC",
    )?;
    let variantes = stmt_var
        .query_map([id], |r| {
            Ok(VarianteProducto {
                id: r.get(0)?,
                atributos_json: r.get(1)?,
                sku_variante: r.get(2)?,
                stock_milli: r.get(3)?,
                precio_extra_centavos: r.get(4)?,
                activa: r.get::<_, i64>(5)? != 0,
                imagen_hash: r.get(6)?,
                imagen_alt: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt_lot = conn.prepare(
        "SELECT id, lote, vence_el, cantidad_milli
         FROM producto_lotes WHERE producto_id = ?1 ORDER BY vence_el ASC, id ASC",
    )?;
    let lotes = stmt_lot
        .query_map([id], |r| {
            Ok(LoteProducto {
                id: r.get(0)?,
                lote: r.get(1)?,
                vence_el: r.get(2)?,
                cantidad_milli: r.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt_cmp = conn.prepare(
        "SELECT componente_producto_id, cantidad_milli
         FROM combo_componentes WHERE combo_producto_id = ?1 ORDER BY componente_producto_id ASC",
    )?;
    let combo_componentes = stmt_cmp
        .query_map([id], |r| {
            Ok(ComponenteCombo {
                componente_producto_id: r.get(0)?,
                cantidad_milli: r.get(1)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(ProductoDetalle {
        producto,
        codigos,
        variantes,
        lotes,
        combo_componentes,
    })
}

/// Crea o actualiza un producto de forma atómica con `upsert` de satélites (`BE-21`),
/// preservación de costo sin `catalog.see_cost` (`BE-08`) y validaciones de dominio (`BE-36`).
pub fn guardar_producto(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &GuardarProductoEntrada,
) -> Result<ProductoDetalle, ErrorMostrador> {
    let sku = validar_sku(&entrada.sku)?;
    let nombre = entrada.nombre.trim();
    if nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El nombre del producto es obligatorio.".to_string(),
        ));
    }
    let puede_ver_costo = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    if entrada.precio_centavos < 0 || entrada.costo_centavos.is_some_and(|c| c < 0) {
        return Err(ErrorMostrador::Validacion(
            "Costo y precio no pueden ser negativos.".to_string(),
        ));
    }

    // Validar códigos, fechas de lotes y JSON de variantes antes de mutar la BD
    for cb in &entrada.codigos {
        let code = cb.codigo.trim();
        if code.is_empty() {
            continue;
        }
        if code.bytes().all(|b| b.is_ascii_digit()) {
            if code.len() == 13 && !code.starts_with('2') {
                validar_ean13(code)?;
            } else if code.len() == 8 {
                validar_ean8(code)?;
            }
        }
    }
    for v in &entrada.variantes {
        if v.sku_variante.trim().is_empty() {
            continue;
        }
        serde_json::from_str::<serde_json::Value>(&v.atributos_json).map_err(|e| {
            ErrorMostrador::Validacion(format!(
                "Atributos JSON inválidos en variante '{}': {e}",
                v.sku_variante
            ))
        })?;
    }
    for l in &entrada.lotes {
        let vto = l.vence_el.trim();
        if !l.lote.trim().is_empty() && !vto.is_empty() && parsear_fecha_prefijo(vto).is_none() {
            return Err(ErrorMostrador::Validacion(format!(
                "Fecha de vencimiento inválida en lote '{}' (use YYYY-MM-DD).",
                l.lote
            )));
        }
    }

    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;

    let prod_id = if let Some(pid) = entrada.id {
        let anterior: Option<(i64, i64)> = tx
            .query_row(
                "SELECT costo_centavos, precio_centavos FROM productos WHERE id = ?1",
                [pid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((costo_ant, precio_ant)) = anterior else {
            return Err(ErrorMostrador::NoEncontrado(format!("Producto #{pid}")));
        };
        let costo_final = if puede_ver_costo {
            entrada.costo_centavos.unwrap_or(costo_ant)
        } else {
            costo_ant
        };

        tx.execute(
            "UPDATE productos
             SET sku = ?1, nombre = ?2, variante = ?3, marca = ?4, ubicacion = ?5,
                 categoria_id = ?6, proveedor_id = ?7, unidad_id = ?8, alicuota_iva_id = ?9,
                 costo_centavos = ?10, precio_centavos = ?11,
                 stock_min_milli = ?12, stock_obj_milli = ?13,
                 controla_stock = ?14, es_pesable = ?15, es_combo = ?16,
                 favorito = ?17, activo = ?18, actualizado_en = ?19
             WHERE id = ?20",
            params![
                sku,
                nombre,
                entrada.variante.trim(),
                entrada.marca.trim(),
                entrada.ubicacion.trim(),
                entrada.categoria_id,
                entrada.proveedor_id,
                entrada.unidad_id,
                entrada.alicuota_iva_id,
                costo_final,
                entrada.precio_centavos,
                entrada.stock_min_milli,
                entrada.stock_obj_milli,
                i64::from(entrada.controla_stock),
                i64::from(entrada.es_pesable),
                i64::from(entrada.es_combo),
                i64::from(entrada.favorito),
                i64::from(entrada.activo),
                ahora,
                pid,
            ],
        )?;

        if precio_ant != entrada.precio_centavos {
            tx.execute(
                "INSERT INTO historial_precios
                    (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                     valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                 VALUES (?1, ?2, ?3, ?4, 'precio', ?5, ?6, 'manual', 'Edición de ficha', ?7, ?8)",
                params![
                    ahora,
                    pid,
                    sku,
                    nombre,
                    precio_ant,
                    entrada.precio_centavos,
                    actor.usuario_id,
                    actor.usuario_nombre,
                ],
            )?;
        }
        if puede_ver_costo && costo_ant != costo_final {
            tx.execute(
                "INSERT INTO historial_precios
                    (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                     valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                 VALUES (?1, ?2, ?3, ?4, 'costo', ?5, ?6, 'manual', 'Edición de ficha', ?7, ?8)",
                params![
                    ahora,
                    pid,
                    sku,
                    nombre,
                    costo_ant,
                    costo_final,
                    actor.usuario_id,
                    actor.usuario_nombre,
                ],
            )?;
        }
        pid
    } else {
        let costo_inicial = if puede_ver_costo {
            entrada.costo_centavos.unwrap_or(0)
        } else {
            0
        };
        tx.execute(
            "INSERT INTO productos
                (sku, nombre, variante, marca, ubicacion, categoria_id, proveedor_id, unidad_id,
                 alicuota_iva_id, costo_centavos, precio_centavos, stock_milli, stock_min_milli,
                 stock_obj_milli, controla_stock, es_pesable, es_combo, favorito, activo, actualizado_en)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
            params![
                sku,
                nombre,
                entrada.variante.trim(),
                entrada.marca.trim(),
                entrada.ubicacion.trim(),
                entrada.categoria_id,
                entrada.proveedor_id,
                entrada.unidad_id,
                entrada.alicuota_iva_id,
                costo_inicial,
                entrada.precio_centavos,
                entrada.stock_milli,
                entrada.stock_min_milli,
                entrada.stock_obj_milli,
                i64::from(entrada.controla_stock),
                i64::from(entrada.es_pesable),
                i64::from(entrada.es_combo),
                i64::from(entrada.favorito),
                i64::from(entrada.activo),
                ahora,
            ],
        )?;
        let nuevo_id = tx.last_insert_rowid();
        if entrada.controla_stock && entrada.stock_milli != 0 {
            tx.execute(
                "INSERT INTO movimientos_stock
                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                 VALUES (?1, ?2, ?3, ?4, 'alta', ?5, ?5, 'Stock inicial de alta', ?2, ?6)",
                params![
                    ahora,
                    nuevo_id,
                    sku,
                    nombre,
                    entrada.stock_milli,
                    actor.usuario_id
                ],
            )?;
        }
        nuevo_id
    };

    // BE-21: Upsert/diff de códigos de barras preservando IDs y único es_principal = 1
    let mut ids_codigos_keep = HashSet::new();
    let codigos_filtrados: Vec<&CodigoBarras> = entrada
        .codigos
        .iter()
        .filter(|cb| !cb.codigo.trim().is_empty())
        .collect();
    let indice_principal = codigos_filtrados
        .iter()
        .position(|cb| cb.es_principal)
        .unwrap_or(0);
    for (idx, cb) in codigos_filtrados.iter().enumerate() {
        let code = cb.codigo.trim();
        let es_p = idx == indice_principal;
        if cb.id > 0 {
            let upd = tx.execute(
                "UPDATE producto_codigos_barras
                 SET codigo = ?1, es_principal = ?2, cantidad_bulto_milli = ?3
                 WHERE id = ?4 AND producto_id = ?5",
                params![
                    code,
                    i64::from(es_p),
                    cb.cantidad_bulto_milli.max(1),
                    cb.id,
                    prod_id
                ],
            )?;
            if upd > 0 {
                ids_codigos_keep.insert(cb.id);
                continue;
            }
        }
        tx.execute(
            "INSERT INTO producto_codigos_barras (producto_id, codigo, es_principal, cantidad_bulto_milli)
             VALUES (?1, ?2, ?3, ?4)",
            params![prod_id, code, i64::from(es_p), cb.cantidad_bulto_milli.max(1)],
        )?;
        ids_codigos_keep.insert(tx.last_insert_rowid());
    }
    let existentes_cb: Vec<i64> = tx
        .prepare("SELECT id FROM producto_codigos_barras WHERE producto_id = ?1")?
        .query_map([prod_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for eid in existentes_cb {
        if !ids_codigos_keep.contains(&eid) {
            tx.execute("DELETE FROM producto_codigos_barras WHERE id = ?1", [eid])?;
        }
    }

    // BE-21: Upsert/diff de variantes preservando IDs
    let mut ids_var_keep = HashSet::new();
    for v in &entrada.variantes {
        let sku_v = v.sku_variante.trim();
        if sku_v.is_empty() {
            continue;
        }
        if v.id > 0 {
            let upd = tx.execute(
                "UPDATE producto_variantes
                 SET atributos_json = ?1, sku_variante = ?2, stock_milli = ?3,
                     precio_extra_centavos = ?4, activa = ?5
                 WHERE id = ?6 AND producto_id = ?7",
                params![
                    v.atributos_json,
                    sku_v,
                    v.stock_milli,
                    v.precio_extra_centavos,
                    i64::from(v.activa),
                    v.id,
                    prod_id,
                ],
            )?;
            if upd > 0 {
                ids_var_keep.insert(v.id);
                continue;
            }
        }
        tx.execute(
            "INSERT INTO producto_variantes
                (producto_id, atributos_json, sku_variante, stock_milli, precio_extra_centavos, activa)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                prod_id,
                v.atributos_json,
                sku_v,
                v.stock_milli,
                v.precio_extra_centavos,
                i64::from(v.activa),
            ],
        )?;
        ids_var_keep.insert(tx.last_insert_rowid());
    }
    let existentes_var: Vec<i64> = tx
        .prepare("SELECT id FROM producto_variantes WHERE producto_id = ?1")?
        .query_map([prod_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for eid in existentes_var {
        if !ids_var_keep.contains(&eid) {
            tx.execute("DELETE FROM producto_variantes WHERE id = ?1", [eid])?;
        }
    }

    // BE-21: Upsert/diff de lotes preservando IDs
    let mut ids_lote_keep = HashSet::new();
    for l in &entrada.lotes {
        let lote = l.lote.trim();
        if lote.is_empty() {
            continue;
        }
        if l.id > 0 {
            let upd = tx.execute(
                "UPDATE producto_lotes
                 SET lote = ?1, vence_el = ?2, cantidad_milli = ?3
                 WHERE id = ?4 AND producto_id = ?5",
                params![lote, l.vence_el.trim(), l.cantidad_milli, l.id, prod_id],
            )?;
            if upd > 0 {
                ids_lote_keep.insert(l.id);
                continue;
            }
        }
        tx.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
             VALUES (?1, ?2, ?3, ?4)",
            params![prod_id, lote, l.vence_el.trim(), l.cantidad_milli],
        )?;
        ids_lote_keep.insert(tx.last_insert_rowid());
    }
    let existentes_lote: Vec<i64> = tx
        .prepare("SELECT id FROM producto_lotes WHERE producto_id = ?1")?
        .query_map([prod_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for eid in existentes_lote {
        if !ids_lote_keep.contains(&eid) {
            tx.execute("DELETE FROM producto_lotes WHERE id = ?1", [eid])?;
        }
    }

    // BE-21 & BE-36: Upsert/diff de componentes de combo con detección de ciclos
    let mut comp_keep = HashSet::new();
    if entrada.es_combo {
        let mut mapa_comp: HashMap<i64, i64> = HashMap::new();
        for c in &entrada.combo_componentes {
            if c.componente_producto_id == prod_id {
                return Err(ErrorMostrador::Validacion(
                    "Un combo no puede incluirse a sí mismo como componente.".to_string(),
                ));
            }
            if c.cantidad_milli <= 0 {
                return Err(ErrorMostrador::Validacion(
                    "La cantidad de cada componente de combo debe ser mayor a cero.".to_string(),
                ));
            }
            let existe_comp: i64 = tx.query_row(
                "SELECT COUNT(*) FROM productos WHERE id = ?1",
                [c.componente_producto_id],
                |r| r.get(0),
            )?;
            if existe_comp == 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "El componente de combo #{} no existe.",
                    c.componente_producto_id
                )));
            }
            let mut pendientes = vec![c.componente_producto_id];
            let mut visitados = HashSet::new();
            while let Some(actual) = pendientes.pop() {
                if actual == prod_id {
                    return Err(ErrorMostrador::Validacion(
                        "Ciclo detectado en la composición del combo.".to_string(),
                    ));
                }
                if visitados.insert(actual) {
                    let hijos: Vec<i64> = tx
                        .prepare("SELECT componente_producto_id FROM combo_componentes WHERE combo_producto_id = ?1")?
                        .query_map([actual], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    pendientes.extend(hijos);
                }
            }
            mapa_comp.insert(c.componente_producto_id, c.cantidad_milli);
        }
        for (cid, qty) in mapa_comp {
            tx.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(combo_producto_id, componente_producto_id) DO UPDATE SET cantidad_milli = excluded.cantidad_milli",
                params![prod_id, cid, qty],
            )?;
            comp_keep.insert(cid);
        }
    }
    let existentes_cmp: Vec<i64> = tx
        .prepare(
            "SELECT componente_producto_id FROM combo_componentes WHERE combo_producto_id = ?1",
        )?
        .query_map([prod_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for cid in existentes_cmp {
        if !comp_keep.contains(&cid) {
            tx.execute(
                "DELETE FROM combo_componentes WHERE combo_producto_id = ?1 AND componente_producto_id = ?2",
                params![prod_id, cid],
            )?;
        }
    }

    registrar_auditoria(
        &tx,
        Some(actor),
        if entrada.id.is_some() {
            "catalogo.producto_editado"
        } else {
            "catalogo.producto_creado"
        },
        "producto",
        Some(prod_id),
        &format!("{sku} — {nombre}"),
    )?;

    tx.commit()?;
    obtener_producto_detalle(conn, actor, prod_id)
}

/// Ajusta manualmente el stock de un producto dejando registro inmutable en kardex.
pub fn ajustar_stock(
    conn: &mut Connection,
    actor: &ContextoSesion,
    producto_id: i64,
    delta_milli: i64,
    motivo: &str,
) -> Result<i64, ErrorMostrador> {
    if delta_milli == 0 {
        return Err(ErrorMostrador::Validacion(
            "El ajuste de stock debe ser distinto de cero.".to_string(),
        ));
    }
    let motivo_l = motivo.trim();
    if motivo_l.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El motivo del ajuste de stock es obligatorio.".to_string(),
        ));
    }
    let tx = conn.transaction()?;
    let fila: Option<(String, String, i64)> = tx
        .query_row(
            "SELECT sku, nombre, stock_milli FROM productos WHERE id = ?1",
            [producto_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((sku, nombre, actual)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{producto_id}"
        )));
    };
    let permitir_negativo = tx
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = 'permitir_stock_negativo'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .is_some_and(|v| v == "1");
    let nuevo = actual.checked_add(delta_milli).ok_or_else(|| {
        ErrorMostrador::Validacion("Desbordamiento al ajustar stock.".to_string())
    })?;
    if !permitir_negativo && nuevo < 0 {
        return Err(ErrorMostrador::Validacion(format!(
            "El ajuste dejaría stock negativo para '{nombre}'. Habilitá stock negativo en configuración si corresponde."
        )));
    }
    tx.execute(
        "UPDATE productos SET stock_milli = ?1, actualizado_en = ?2 WHERE id = ?3",
        params![nuevo, ahora_local_iso(), producto_id],
    )?;
    tx.execute(
        "INSERT INTO movimientos_stock
            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
             stock_resultante_milli, motivo, referencia_id, usuario_id)
         VALUES (?1, ?2, ?3, ?4, 'ajuste', ?5, ?6, ?7, NULL, ?8)",
        params![
            ahora_local_iso(),
            producto_id,
            sku,
            nombre,
            delta_milli,
            nuevo,
            motivo_l,
            actor.usuario_id,
        ],
    )?;
    registrar_auditoria(
        &tx,
        Some(actor),
        "catalogo.stock_ajustado",
        "producto",
        Some(producto_id),
        &format!("{sku}: delta={delta_milli}, nuevo={nuevo}, motivo={motivo_l}"),
    )?;
    tx.commit()?;
    Ok(nuevo)
}

/// Lista los movimientos de kardex de un producto (o los últimos globales).
pub fn listar_kardex(
    conn: &Connection,
    producto_id: Option<i64>,
    limite: i64,
) -> Result<Vec<MovimientoStockItem>, ErrorMostrador> {
    let lim = limite.clamp(1, 500);
    let mut stmt = conn.prepare(
        "SELECT id, fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                stock_resultante_milli, motivo
         FROM movimientos_stock
         WHERE (?1 IS NULL OR producto_id = ?1)
         ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![producto_id, lim], |r| {
        Ok(MovimientoStockItem {
            id: r.get(0)?,
            fecha: r.get(1)?,
            producto_id: r.get(2)?,
            sku: r.get(3)?,
            producto_nombre: r.get(4)?,
            tipo: r.get(5)?,
            delta_milli: r.get(6)?,
            stock_resultante_milli: r.get(7)?,
            motivo: r.get(8)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Resultado de resolver un código de barras escaneado (normal, bulto o balanza EAN-13) en el POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolucionCodigoPos {
    /// Producto ID encontrado.
    pub producto_id: i64,
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Variante corta.
    pub variante: String,
    /// Unidad de medida (`u.`, `kg`, etc.).
    pub unidad: String,
    /// Precio unitario vigente en centavos.
    pub precio_centavos: i64,
    /// Costo unitario en centavos (`None` sin permiso `catalog.see_cost`).
    pub costo_centavos: Option<i64>,
    /// Alícuota de IVA en basis points.
    pub alicuota_iva_bps: i64,
    /// Cantidad resuelta en milésimas (peso de balanza, bulto o paso de unidad).
    pub cantidad_milli: i64,
    /// Stock disponible actual en milésimas.
    pub stock_milli: i64,
    /// `true` si el producto controla stock.
    pub controla_stock: bool,
    /// `true` si es un combo compuesto.
    pub es_combo: bool,
    /// `true` si el comercio permite vender con stock negativo.
    pub permitir_stock_negativo: bool,
    /// Origen de la resolución (`balanza_peso`, `balanza_precio`, `codigo_barras`, `sku`).
    pub origen: String,
}

/// Resuelve un código escaneado por lector USB HID: primero balanza EAN-13 (valida DV), luego bulto/barra y finalmente SKU.
pub fn resolver_codigo_barras_pos(
    conn: &Connection,
    actor: &ContextoSesion,
    codigo: &str,
) -> Result<Option<ResolucionCodigoPos>, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let permitir_neg = conn
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = 'permitir_stock_negativo'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .is_some_and(|v| v.trim() == "1");
    let limpio = codigo.trim();
    if limpio.is_empty() {
        return Ok(None);
    }

    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(conn)?;
    if let Some(lec) = crate::catalogo::balanza::parsear_ean13_balanza(limpio, &cfg_bal) {
        if !lec.digito_verificador_valido {
            return Err(ErrorMostrador::Validacion(format!(
                "Etiqueta de balanza inválida: dígito verificador EAN-13 incorrecto ('{limpio}')."
            )));
        }
        let fila: Option<ResolucionCodigoPos> = conn
            .query_row(
                "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'kg'),
                        p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100),
                        p.stock_milli, p.controla_stock, p.es_combo
                 FROM productos p
                 LEFT JOIN unidades_medida u ON u.id = p.unidad_id
                 LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
                 WHERE p.activo = 1
                   AND (p.sku = ?1 OR p.sku = ?2
                        OR EXISTS (
                            SELECT 1 FROM producto_codigos_barras cb
                            WHERE cb.producto_id = p.id AND (cb.codigo = ?1 OR cb.codigo = ?2)
                        ))
                 LIMIT 1",
                params![lec.codigo_plu, lec.codigo_plu_raw],
                |r| {
                    let precio: i64 = r.get(5)?;
                    let costo: i64 = r.get(6)?;
                    Ok(ResolucionCodigoPos {
                        producto_id: r.get(0)?,
                        sku: r.get(1)?,
                        nombre: r.get(2)?,
                        variante: r.get(3)?,
                        unidad: r.get(4)?,
                        precio_centavos: precio,
                        costo_centavos: if ver_costos { Some(costo) } else { None },
                        alicuota_iva_bps: r.get(7)?,
                        cantidad_milli: 1000,
                        stock_milli: r.get(8)?,
                        controla_stock: r.get::<_, i64>(9)? != 0,
                        es_combo: r.get::<_, i64>(10)? != 0,
                        permitir_stock_negativo: permitir_neg,
                        origen: String::new(),
                    })
                },
            )
            .optional()?;
        if let Some(mut res) = fila {
            let (cantidad_milli, origen) = if lec.modo == "peso" {
                (lec.cantidad_milli.unwrap_or(1000).max(1), "balanza_peso")
            } else {
                let imp = lec.importe_centavos.unwrap_or(0).max(0);
                let cant = if res.precio_centavos > 0 {
                    let c = crate::core::dinero::div_redondear_half_up_i128(
                        i128::from(imp) * 1000,
                        i128::from(res.precio_centavos),
                    )?;
                    i64::try_from(c).unwrap_or(1000).max(1)
                } else {
                    1000
                };
                (cant, "balanza_precio")
            };
            res.cantidad_milli = cantidad_milli;
            res.origen = origen.to_string();
            return Ok(Some(res));
        }
    }

    let por_barra: Option<ResolucionCodigoPos> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100),
                    cb.cantidad_bulto_milli, p.stock_milli, p.controla_stock, p.es_combo
             FROM producto_codigos_barras cb
             JOIN productos p ON p.id = cb.producto_id
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1 AND cb.codigo = ?1
             LIMIT 1",
            [limpio],
            |r| {
                let costo: i64 = r.get(6)?;
                let bulto: i64 = r.get(8)?;
                Ok(ResolucionCodigoPos {
                    producto_id: r.get(0)?,
                    sku: r.get(1)?,
                    nombre: r.get(2)?,
                    variante: r.get(3)?,
                    unidad: r.get(4)?,
                    precio_centavos: r.get(5)?,
                    costo_centavos: if ver_costos { Some(costo) } else { None },
                    alicuota_iva_bps: r.get(7)?,
                    cantidad_milli: bulto.max(1),
                    stock_milli: r.get(9)?,
                    controla_stock: r.get::<_, i64>(10)? != 0,
                    es_combo: r.get::<_, i64>(11)? != 0,
                    permitir_stock_negativo: permitir_neg,
                    origen: "codigo_barras".to_string(),
                })
            },
        )
        .optional()?;
    if por_barra.is_some() {
        return Ok(por_barra);
    }

    let por_sku: Option<ResolucionCodigoPos> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100),
                    COALESCE(u.paso_milli, 1000), p.stock_milli, p.controla_stock, p.es_combo
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1 AND p.sku = ?1
             LIMIT 1",
            [limpio],
            |r| {
                let costo: i64 = r.get(6)?;
                let paso: i64 = r.get(8)?;
                Ok(ResolucionCodigoPos {
                    producto_id: r.get(0)?,
                    sku: r.get(1)?,
                    nombre: r.get(2)?,
                    variante: r.get(3)?,
                    unidad: r.get(4)?,
                    precio_centavos: r.get(5)?,
                    costo_centavos: if ver_costos { Some(costo) } else { None },
                    alicuota_iva_bps: r.get(7)?,
                    cantidad_milli: paso.max(1),
                    stock_milli: r.get(9)?,
                    controla_stock: r.get::<_, i64>(10)? != 0,
                    es_combo: r.get::<_, i64>(11)? != 0,
                    permitir_stock_negativo: permitir_neg,
                    origen: "sku".to_string(),
                })
            },
        )
        .optional()?;
    Ok(por_sku)
}
