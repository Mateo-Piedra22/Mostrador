//! Ajustes de stock con Kardex, listado de movimientos y resolucion de codigos POS.

use super::*;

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
