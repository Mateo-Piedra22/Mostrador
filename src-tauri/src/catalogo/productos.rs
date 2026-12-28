//! CRUD completo de productos multirubro (multi-código, variantes, lotes, combos y kardex).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;
use crate::seguridad::{registrar_auditoria, ContextoSesion};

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
    /// Costo en centavos (oculto si el actor no tiene `catalog.see_cost`).
    pub costo_centavos: i64,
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
    /// Costo unitario en centavos.
    pub costo_centavos: i64,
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

/// Lista productos del catálogo con filtro opcional de búsqueda (FTS5/LIKE), categoría y estado.
pub fn listar_productos(
    conn: &Connection,
    actor: &ContextoSesion,
    busqueda: &str,
    categoria_id: Option<i64>,
    solo_activos: bool,
    solo_bajo_stock: bool,
) -> Result<Vec<ProductoCatalogo>, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let q = busqueda.trim();
    let patron = format!("%{q}%");

    let mut stmt = conn.prepare(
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
                ), '')
         FROM productos p
         LEFT JOIN categorias c ON c.id = p.categoria_id
         LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
         LEFT JOIN unidades_medida u ON u.id = p.unidad_id
         LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
         WHERE (?1 = '' OR p.sku LIKE ?2 OR p.nombre LIKE ?2 OR p.marca LIKE ?2 OR p.variante LIKE ?2
                OR EXISTS (SELECT 1 FROM producto_codigos_barras cb2 WHERE cb2.producto_id = p.id AND cb2.codigo LIKE ?2))
           AND (?3 IS NULL OR p.categoria_id = ?3)
           AND (?4 = 0 OR p.activo = 1)
           AND (?5 = 0 OR (p.controla_stock = 1 AND p.stock_milli <= p.stock_min_milli))
         ORDER BY p.favorito DESC, p.nombre ASC
         LIMIT 500",
    )?;

    let rows = stmt.query_map(
        params![
            q,
            patron,
            categoria_id,
            i64::from(solo_activos),
            i64::from(solo_bajo_stock),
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
                costo_centavos: if ver_costos { costo_raw } else { 0 },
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
            })
        },
    )?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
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
                    ), '')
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
                    costo_centavos: if ver_costos { costo_raw } else { 0 },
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
        "SELECT id, atributos_json, sku_variante, stock_milli, precio_extra_centavos, activa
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

/// Crea o actualiza un producto de manera atómica, registrando historial de precios y kardex inicial.
pub fn guardar_producto(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &GuardarProductoEntrada,
) -> Result<ProductoDetalle, ErrorMostrador> {
    let sku = entrada.sku.trim();
    let nombre = entrada.nombre.trim();
    if sku.is_empty() || nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El SKU y el nombre del producto son obligatorios.".to_string(),
        ));
    }
    if entrada.precio_centavos < 0 || entrada.costo_centavos < 0 {
        return Err(ErrorMostrador::Validacion(
            "Costo y precio no pueden ser negativos.".to_string(),
        ));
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
                entrada.costo_centavos,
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
        if costo_ant != entrada.costo_centavos {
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
                    entrada.costo_centavos,
                    actor.usuario_id,
                    actor.usuario_nombre,
                ],
            )?;
        }
        pid
    } else {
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
                entrada.costo_centavos,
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

    tx.execute(
        "DELETE FROM producto_codigos_barras WHERE producto_id = ?1",
        [prod_id],
    )?;
    for (idx, cb) in entrada.codigos.iter().enumerate() {
        let code = cb.codigo.trim();
        if code.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO producto_codigos_barras (producto_id, codigo, es_principal, cantidad_bulto_milli)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                prod_id,
                code,
                i64::from(cb.es_principal || idx == 0),
                cb.cantidad_bulto_milli.max(1),
            ],
        )?;
    }

    tx.execute(
        "DELETE FROM producto_variantes WHERE producto_id = ?1",
        [prod_id],
    )?;
    for v in &entrada.variantes {
        let sku_v = v.sku_variante.trim();
        if sku_v.is_empty() {
            continue;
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
    }

    tx.execute(
        "DELETE FROM producto_lotes WHERE producto_id = ?1",
        [prod_id],
    )?;
    for l in &entrada.lotes {
        let lote = l.lote.trim();
        if lote.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
             VALUES (?1, ?2, ?3, ?4)",
            params![prod_id, lote, l.vence_el.trim(), l.cantidad_milli],
        )?;
    }

    tx.execute(
        "DELETE FROM combo_componentes WHERE combo_producto_id = ?1",
        [prod_id],
    )?;
    if entrada.es_combo {
        for c in &entrada.combo_componentes {
            if c.componente_producto_id == prod_id || c.cantidad_milli <= 0 {
                continue;
            }
            tx.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, ?3)",
                params![prod_id, c.componente_producto_id, c.cantidad_milli],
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
    let nuevo = actual + delta_milli;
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
    /// Costo unitario en centavos.
    pub costo_centavos: i64,
    /// Alícuota de IVA en basis points.
    pub alicuota_iva_bps: i64,
    /// Cantidad resuelta en milésimas (peso de balanza, bulto o paso de unidad).
    pub cantidad_milli: i64,
    /// Origen de la resolución (`balanza_peso`, `balanza_precio`, `codigo_barras`, `sku`).
    pub origen: String,
}

type FilaResolucionBalanza = (i64, String, String, String, String, i64, i64, i64);
type FilaResolucionCodigo = (i64, String, String, String, String, i64, i64, i64, i64);

/// Resuelve un código escaneado por lector USB HID: primero balanza EAN-13, luego bulto/barra y finalmente SKU.
pub fn resolver_codigo_barras_pos(
    conn: &Connection,
    codigo: &str,
) -> Result<Option<ResolucionCodigoPos>, ErrorMostrador> {
    let limpio = codigo.trim();
    if limpio.is_empty() {
        return Ok(None);
    }

    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(conn)?;
    if let Some(lec) = crate::catalogo::balanza::parsear_ean13_balanza(limpio, &cfg_bal) {
        let fila: Option<FilaResolucionBalanza> = conn
            .query_row(
                "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'kg'),
                        p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100)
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
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                    ))
                },
            )
            .optional()?;
        if let Some((pid, sku, nombre, variante, unidad, precio, costo, iva)) = fila {
            let (cantidad_milli, origen) = if lec.modo == "peso" {
                (lec.cantidad_milli.unwrap_or(1000).max(1), "balanza_peso")
            } else {
                let imp = lec.importe_centavos.unwrap_or(0).max(0);
                let cant = if precio > 0 {
                    let c = (i128::from(imp) * 1000 + i128::from(precio) / 2) / i128::from(precio);
                    i64::try_from(c).unwrap_or(1000).max(1)
                } else {
                    1000
                };
                (cant, "balanza_precio")
            };
            return Ok(Some(ResolucionCodigoPos {
                producto_id: pid,
                sku,
                nombre,
                variante,
                unidad,
                precio_centavos: precio,
                costo_centavos: costo,
                alicuota_iva_bps: iva,
                cantidad_milli,
                origen: origen.to_string(),
            }));
        }
    }

    let por_barra: Option<FilaResolucionCodigo> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100),
                    cb.cantidad_bulto_milli
             FROM producto_codigos_barras cb
             JOIN productos p ON p.id = cb.producto_id
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1 AND cb.codigo = ?1
             LIMIT 1",
            [limpio],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            },
        )
        .optional()?;
    if let Some((pid, sku, nombre, variante, unidad, precio, costo, iva, bulto)) = por_barra {
        return Ok(Some(ResolucionCodigoPos {
            producto_id: pid,
            sku,
            nombre,
            variante,
            unidad,
            precio_centavos: precio,
            costo_centavos: costo,
            alicuota_iva_bps: iva,
            cantidad_milli: bulto.max(1),
            origen: "codigo_barras".to_string(),
        }));
    }

    let por_sku: Option<FilaResolucionCodigo> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100),
                    COALESCE(u.paso_milli, 1000)
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1 AND p.sku = ?1
             LIMIT 1",
            [limpio],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            },
        )
        .optional()?;
    Ok(por_sku.map(
        |(pid, sku, nombre, variante, unidad, precio, costo, iva, paso)| ResolucionCodigoPos {
            producto_id: pid,
            sku,
            nombre,
            variante,
            unidad,
            precio_centavos: precio,
            costo_centavos: costo,
            alicuota_iva_bps: iva,
            cantidad_milli: paso.max(1),
            origen: "sku".to_string(),
        },
    ))
}
