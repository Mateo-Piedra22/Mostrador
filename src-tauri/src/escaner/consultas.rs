//! Consultas de precio, alta de fotos, conteos móviles y aplicación al stock.

use super::*;

/// Resuelve el precio vigente de un producto aplicando la lista de precios predeterminada si existe.
pub(super) fn resolver_precio_lista_predeterminada(
    conn: &Connection,
    producto_id: i64,
    precio_base: i64,
) -> Result<i64, ErrorMostrador> {
    let lista: Option<(i64, i64)> = conn
        .query_row(
            "SELECT id, ajuste_bps FROM listas_precios
             WHERE activa = 1 AND predeterminada = 1
             ORDER BY id ASC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((lista_id, ajuste_bps)) = lista else {
        return Ok(precio_base);
    };
    let especifico: Option<i64> = conn
        .query_row(
            "SELECT precio_centavos FROM producto_precios_lista
             WHERE producto_id = ?1 AND lista_id = ?2",
            params![producto_id, lista_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(p_esp) = especifico {
        return Ok(p_esp);
    }
    if ajuste_bps != 0 {
        let mag = u32::try_from(ajuste_bps.unsigned_abs()).unwrap_or(0);
        let delta = crate::core::dinero::aplicar_bps_half_up(precio_base, mag)?;
        return Ok(if ajuste_bps < 0 {
            precio_base.saturating_sub(delta).max(0)
        } else {
            precio_base.saturating_add(delta)
        });
    }
    Ok(precio_base)
}

pub(super) fn construir_estado_stock_consulta(
    controla: i64,
    stock_milli: i64,
    stock_min: i64,
) -> String {
    if controla == 0 {
        "Sin control de stock".to_string()
    } else if stock_milli <= 0 {
        "Sin stock".to_string()
    } else if stock_min > 0 && stock_milli <= stock_min {
        "Stock bajo".to_string()
    } else {
        "Disponible".to_string()
    }
}

/// Busca un producto para el modo `consulta_precio` sin exponer jamás `costo_centavos` ni PII.
///
/// Resuelve SKU, códigos de barras, **variantes activas** (`sku_variante`), **etiquetas EAN-13 de
/// balanza** (peso e importe) y **lista de precios predeterminada** vigente (`N-P2-20`).
pub fn buscar_consulta_precio(
    conn: &Connection,
    codigo: &str,
) -> Result<ConsultaPrecioMovil, ErrorMostrador> {
    let limpio = codigo.trim();
    if limpio.is_empty() {
        return Ok(ConsultaPrecioMovil {
            encontrado: false,
            sku: String::new(),
            nombre: String::new(),
            variante: String::new(),
            unidad: String::new(),
            precio_centavos: 0,
            stock_estado: String::new(),
        });
    }

    // 1. Etiqueta EAN-13 de balanza (peso o importe).
    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(conn)?;
    if let Some(lec) = crate::catalogo::balanza::parsear_ean13_balanza(limpio, &cfg_bal)
        .filter(|lec| lec.digito_verificador_valido)
    {
        type FilaBalanza = (i64, String, String, String, String, i64, i64, i64, i64);
        let prod_bal: Option<FilaBalanza> = conn
            .query_row(
                "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'kg'),
                        p.precio_centavos, p.stock_milli, p.stock_min_milli, p.controla_stock
                 FROM productos p
                 LEFT JOIN unidades_medida u ON u.id = p.unidad_id
                 WHERE p.activo = 1
                   AND (LOWER(p.sku) = LOWER(?1)
                        OR LOWER(p.sku) = LOWER(?2)
                        OR EXISTS (
                            SELECT 1 FROM producto_codigos_barras cb
                            WHERE cb.producto_id = p.id AND (cb.codigo = ?1 OR cb.codigo = ?2)
                        ))
                 LIMIT 1",
                params![&lec.codigo_plu, &lec.codigo_plu_raw],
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
        if let Some((
            pid,
            sku,
            nombre,
            variante,
            unidad,
            precio_base,
            stock_milli,
            stock_min,
            ctrl,
        )) = prod_bal
        {
            let precio_vigente = resolver_precio_lista_predeterminada(conn, pid, precio_base)?;
            let precio_final = if let Some(imp) = lec.importe_centavos {
                imp
            } else if let Some(qty_milli) = lec.cantidad_milli {
                crate::core::dinero::calcular_total_linea(
                    crate::core::dinero::Centavos(precio_vigente),
                    crate::core::dinero::Milesimas(qty_milli),
                )?
                .0
            } else {
                precio_vigente
            };
            return Ok(ConsultaPrecioMovil {
                encontrado: true,
                sku,
                nombre,
                variante,
                unidad,
                precio_centavos: precio_final,
                stock_estado: construir_estado_stock_consulta(ctrl, stock_milli, stock_min),
            });
        }
    }

    // 2. Variante activa por `sku_variante`.
    type FilaVariante = (i64, String, String, String, String, i64, i64, i64, i64, i64);
    let var_row: Option<FilaVariante> = conn
        .query_row(
            "SELECT p.id, pv.sku_variante, p.nombre, pv.atributos_json, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, pv.precio_extra_centavos, pv.stock_milli, p.stock_min_milli, p.controla_stock
             FROM producto_variantes pv
             JOIN productos p ON p.id = pv.producto_id
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             WHERE p.activo = 1 AND pv.activa = 1
               AND LOWER(pv.sku_variante) = LOWER(?1)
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
                    r.get(9)?,
                ))
            },
        )
        .optional()?;
    if let Some((
        pid,
        sku_var,
        nombre,
        attrs_json,
        unidad,
        precio_base,
        extra,
        stock_v,
        stock_min,
        ctrl,
    )) = var_row
    {
        let precio_vigente = resolver_precio_lista_predeterminada(conn, pid, precio_base)?
            .saturating_add(extra)
            .max(0);
        let variante_txt =
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&attrs_json)
                .ok()
                .map(|m| {
                    m.into_iter()
                        .map(|(k, v)| match v.as_str() {
                            Some(s) => format!("{k}: {s}"),
                            None => format!("{k}: {v}"),
                        })
                        .collect::<Vec<_>>()
                        .join(" · ")
                })
                .unwrap_or_default();
        return Ok(ConsultaPrecioMovil {
            encontrado: true,
            sku: sku_var,
            nombre,
            variante: variante_txt,
            unidad,
            precio_centavos: precio_vigente,
            stock_estado: construir_estado_stock_consulta(ctrl, stock_v, stock_min),
        });
    }

    // 3. Producto estándar por SKU o código de barras.
    type FilaConsultaPrecio = (i64, String, String, String, String, i64, i64, i64, i64);
    let row: Option<FilaConsultaPrecio> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.stock_milli, p.stock_min_milli, p.controla_stock
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             WHERE p.activo = 1
               AND (LOWER(p.sku) = LOWER(?1)
                    OR EXISTS (
                        SELECT 1 FROM producto_codigos_barras cb
                        WHERE cb.producto_id = p.id AND cb.codigo = ?1
                    ))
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
    let Some((pid, sku, nombre, variante, unidad, precio_base, stock_milli, stock_min, controla)) =
        row
    else {
        return Ok(ConsultaPrecioMovil {
            encontrado: false,
            sku: String::new(),
            nombre: String::new(),
            variante: String::new(),
            unidad: String::new(),
            precio_centavos: 0,
            stock_estado: String::new(),
        });
    };
    let precio_centavos = resolver_precio_lista_predeterminada(conn, pid, precio_base)?;
    Ok(ConsultaPrecioMovil {
        encontrado: true,
        sku,
        nombre,
        variante,
        unidad,
        precio_centavos,
        stock_estado: construir_estado_stock_consulta(controla, stock_milli, stock_min),
    })
}

/// Registra un borrador de conteo rápido de forma idempotente sin modificar `productos.stock_milli`.
pub fn registrar_conteo_movil_idempotente(
    conn: &Connection,
    idempotency_key: &str,
    codigo: &str,
    cantidad_milli: i64,
    dispositivo_nombre: &str,
) -> Result<ConteoMovilItem, ErrorMostrador> {
    let key = idempotency_key.trim();
    if key.is_empty() || key.len() > 80 {
        return Err(ErrorMostrador::Validacion(
            "Clave de idempotencia inválida para conteo móvil.".to_string(),
        ));
    }
    let cod = codigo.trim();
    if cod.is_empty() || cod.len() > 120 {
        return Err(ErrorMostrador::Validacion(
            "Código inválido para conteo móvil.".to_string(),
        ));
    }
    if !(0..=100_000_000).contains(&cantidad_milli) {
        return Err(ErrorMostrador::Validacion(
            "La cantidad del conteo móvil debe estar entre 0 y 100.000 unidades.".to_string(),
        ));
    }
    let qty = cantidad_milli;
    // Baja: resolver también SKU de variante y etiquetas EAN-13 de balanza (PLU normalizado y crudo).
    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(conn)?;
    let cod_balanza = crate::catalogo::balanza::parsear_ean13_balanza(cod, &cfg_bal)
        .filter(|lec| lec.digito_verificador_valido)
        .map(|lec| (lec.codigo_plu, lec.codigo_plu_raw));
    let mut prod: Option<(i64, String, String)> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre
             FROM productos p
             WHERE p.activo = 1
               AND (LOWER(p.sku) = LOWER(?1)
                    OR EXISTS (
                        SELECT 1 FROM producto_codigos_barras cb
                        WHERE cb.producto_id = p.id AND cb.codigo = ?1
                    ))
             LIMIT 1",
            [cod],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if prod.is_none() {
        prod = conn
            .query_row(
                "SELECT p.id, COALESCE(NULLIF(TRIM(v.sku_variante), ''), p.sku), p.nombre
                 FROM producto_variantes v
                 JOIN productos p ON p.id = v.producto_id
                 WHERE p.activo = 1 AND v.activa = 1
                   AND LOWER(v.sku_variante) = LOWER(?1)
                 LIMIT 1",
                [cod],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
    }
    if prod.is_none() {
        if let Some((plu, plu_raw)) = cod_balanza {
            prod = conn
                .query_row(
                    "SELECT p.id, p.sku, p.nombre
                     FROM productos p
                     WHERE p.activo = 1
                       AND (LOWER(p.sku) = LOWER(?1)
                            OR LOWER(p.sku) = LOWER(?2)
                            OR EXISTS (
                                SELECT 1 FROM producto_codigos_barras cb
                                WHERE cb.producto_id = p.id AND (cb.codigo = ?1 OR cb.codigo = ?2)
                            ))
                     LIMIT 1",
                    params![plu, plu_raw],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
        }
    }
    let (producto_id, sku, nombre_producto) = match prod {
        Some((id, s, n)) => (Some(id), s, n),
        None => (None, String::new(), String::new()),
    };
    let disp: String = dispositivo_nombre.trim().chars().take(40).collect();
    let ahora = ahora_local_iso();

    conn.execute(
        "INSERT OR IGNORE INTO conteos_moviles
            (idempotency_key, codigo, producto_id, sku, nombre_producto, cantidad_milli,
             dispositivo_nombre, estado, creado_en, actualizado_en)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pendiente', ?8, ?8)",
        params![
            key,
            cod,
            producto_id,
            sku,
            nombre_producto,
            qty,
            disp,
            ahora
        ],
    )?;

    conn.query_row(
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         WHERE cm.idempotency_key = ?1",
        [key],
        |r| {
            Ok(ConteoMovilItem {
                id: r.get(0)?,
                idempotency_key: r.get(1)?,
                codigo: r.get(2)?,
                producto_id: r.get(3)?,
                sku: r.get(4)?,
                nombre_producto: r.get(5)?,
                cantidad_milli: r.get(6)?,
                dispositivo_nombre: r.get(7)?,
                estado: r.get(8)?,
                creado_en: r.get(9)?,
                stock_actual_milli: r.get(10)?,
                controla_stock: r.get::<_, i64>(11)? != 0,
                tiene_lotes_o_series: r.get::<_, i64>(12)? != 0,
            })
        },
    )
    .map_err(ErrorMostrador::from)
}

/// Cuenta cuántos borradores de conteo móvil siguen en estado `'pendiente'`.
pub fn contar_conteos_pendientes(conn: &Connection) -> Result<i64, ErrorMostrador> {
    conn.query_row(
        "SELECT COUNT(*) FROM conteos_moviles WHERE estado = 'pendiente'",
        [],
        |r| r.get(0),
    )
    .map_err(ErrorMostrador::from)
}

/// Tope por defecto de filas devueltas por `listar_conteos_moviles`.
pub const LIMITE_LISTADO_CONTEOS_MOVILES: i64 = 500;

/// Lista los borradores de conteo móvil (por defecto los pendientes), ordenados por `id DESC`.
///
/// Devuelve como máximo `LIMITE_LISTADO_CONTEOS_MOVILES` filas para acotar el payload IPC.
pub fn listar_conteos_moviles(
    conn: &Connection,
    solo_pendientes: bool,
) -> Result<Vec<ConteoMovilItem>, ErrorMostrador> {
    listar_conteos_moviles_paginado(conn, solo_pendientes, LIMITE_LISTADO_CONTEOS_MOVILES, 0)
}

/// Lista borradores de conteo móvil con paginación real (`limite`/`offset`), ordenados por `id DESC`.
///
/// `limite` se acota a `1..=500` y `offset` nunca es negativo.
pub fn listar_conteos_moviles_paginado(
    conn: &Connection,
    solo_pendientes: bool,
    limite: i64,
    offset: i64,
) -> Result<Vec<ConteoMovilItem>, ErrorMostrador> {
    let limite = limite.clamp(1, LIMITE_LISTADO_CONTEOS_MOVILES);
    let offset = offset.max(0);
    let sql = if solo_pendientes {
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         WHERE cm.estado = 'pendiente'
         ORDER BY cm.id DESC LIMIT ?1 OFFSET ?2"
    } else {
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         ORDER BY cm.id DESC LIMIT ?1 OFFSET ?2"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![limite, offset], |r| {
        Ok(ConteoMovilItem {
            id: r.get(0)?,
            idempotency_key: r.get(1)?,
            codigo: r.get(2)?,
            producto_id: r.get(3)?,
            sku: r.get(4)?,
            nombre_producto: r.get(5)?,
            cantidad_milli: r.get(6)?,
            dispositivo_nombre: r.get(7)?,
            estado: r.get(8)?,
            creado_en: r.get(9)?,
            stock_actual_milli: r.get(10)?,
            controla_stock: r.get::<_, i64>(11)? != 0,
            tiene_lotes_o_series: r.get::<_, i64>(12)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Aplica borradores seleccionados al stock vivo en una transacción ACID (`BEGIN IMMEDIATE`)
/// con consolidación por `producto_id`, asiento Kardex exacto y auditoría.
///
/// Regla de consolidación por producto:
/// - Todas las filas pendientes seleccionadas del mismo `producto_id` suman sus `cantidad_milli`
///   (`total_contado_milli`, validando `>= 0` y sin desbordamiento).
/// - En [`ModoConteoMovil::Sumar`]: `stock_nuevo = stock_actual + total_contado_milli`.
/// - En [`ModoConteoMovil::Fijar`]: `stock_nuevo = total_contado_milli` (admite `0`).
/// - Si el producto tiene `controla_stock = 0`, no modifica stock ni inserta Kardex engañoso:
///   se informa en `omitidos_sin_control_stock` y `advertencias`, dejando la fila pendiente.
/// - No se modifican lotes ni series automáticamente; si existen, se agrega advertencia.
pub fn aplicar_conteo_movil(
    conn: &mut Connection,
    actor: &ContextoSesion,
    ids: &[i64],
    modo_conteo: ModoConteoMovil,
) -> Result<ResultadoAplicarConteo, ErrorMostrador> {
    if ids.is_empty() {
        return Ok(ResultadoAplicarConteo {
            aplicados: 0,
            omitidos_sin_producto: 0,
            omitidos_sin_control_stock: 0,
            modo_conteo: modo_conteo.as_str().to_string(),
            productos: Vec::new(),
            advertencias: Vec::new(),
        });
    }
    struct GrupoConteo {
        total_contado_milli: i64,
        filas: Vec<(i64, String)>,
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(&tx)?;
    let ahora = ahora_local_iso();
    let mut vistos = HashSet::new();
    let mut grupos: std::collections::BTreeMap<i64, GrupoConteo> =
        std::collections::BTreeMap::new();
    let mut omitidos_sin_producto = 0_usize;
    let mut omitidos_sin_control_stock = 0_usize;
    let mut aplicados = 0_usize;
    let mut productos = Vec::new();
    let mut advertencias = Vec::new();

    for &id in ids {
        if !vistos.insert(id) {
            continue;
        }
        let fila: Option<(Option<i64>, i64, String, String)> = tx
            .query_row(
                "SELECT producto_id, cantidad_milli, codigo, dispositivo_nombre
                 FROM conteos_moviles WHERE id = ?1 AND estado = 'pendiente'",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((pid_opt, qty_milli, codigo, disp)) = fila else {
            continue;
        };
        if qty_milli < 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "El borrador de conteo #{id} tiene una cantidad negativa inválida."
            )));
        }
        let pid = match pid_opt {
            Some(p) => Some(p),
            None => {
                let mut encontrado: Option<i64> = tx
                    .query_row(
                        "SELECT p.id FROM productos p
                         WHERE p.activo = 1
                           AND (LOWER(p.sku) = LOWER(?1)
                                OR EXISTS (SELECT 1 FROM producto_codigos_barras cb WHERE cb.producto_id = p.id AND cb.codigo = ?1))
                         LIMIT 1",
                        [&codigo],
                        |r| r.get::<_, i64>(0),
                    )
                    .optional()?;
                if encontrado.is_none() {
                    encontrado = tx
                        .query_row(
                            "SELECT p.id FROM producto_variantes v
                             JOIN productos p ON p.id = v.producto_id
                             WHERE p.activo = 1 AND v.activa = 1
                               AND LOWER(v.sku_variante) = LOWER(?1)
                             LIMIT 1",
                            [&codigo],
                            |r| r.get::<_, i64>(0),
                        )
                        .optional()?;
                }
                if encontrado.is_none() {
                    if let Some(lec) =
                        crate::catalogo::balanza::parsear_ean13_balanza(&codigo, &cfg_bal)
                            .filter(|l| l.digito_verificador_valido)
                    {
                        encontrado = tx
                            .query_row(
                                "SELECT p.id FROM productos p
                                 WHERE p.activo = 1
                                   AND (LOWER(p.sku) = LOWER(?1)
                                        OR LOWER(p.sku) = LOWER(?2)
                                        OR EXISTS (
                                            SELECT 1 FROM producto_codigos_barras cb
                                            WHERE cb.producto_id = p.id AND (cb.codigo = ?1 OR cb.codigo = ?2)
                                        ))
                                 LIMIT 1",
                                params![lec.codigo_plu, lec.codigo_plu_raw],
                                |r| r.get::<_, i64>(0),
                            )
                            .optional()?;
                    }
                }
                encontrado
            }
        };
        let Some(producto_id) = pid else {
            omitidos_sin_producto += 1;
            continue;
        };
        let grupo = grupos.entry(producto_id).or_insert_with(|| GrupoConteo {
            total_contado_milli: 0,
            filas: Vec::new(),
        });
        grupo.total_contado_milli = grupo
            .total_contado_milli
            .checked_add(qty_milli)
            .ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "La suma consolidada de cantidades supera el límite permitido.".to_string(),
                )
            })?;
        grupo.filas.push((id, disp));
    }

    for (producto_id, grupo) in grupos {
        let prod_row: Option<(String, String, i64, i64)> = tx
            .query_row(
                "SELECT sku, nombre, stock_milli, controla_stock
                 FROM productos WHERE id = ?1 AND activo = 1",
                [producto_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((sku, nombre, stock_prev, controla_stock)) = prod_row else {
            omitidos_sin_producto += grupo.filas.len();
            continue;
        };
        if controla_stock == 0 {
            omitidos_sin_control_stock += grupo.filas.len();
            advertencias.push(format!(
                "Se omitió '{nombre}' ({sku}) porque no tiene control de stock habilitado."
            ));
            continue;
        }

        let lotes_activos: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_lotes WHERE producto_id = ?1 AND cantidad_milli > 0",
            [producto_id],
            |r| r.get(0),
        )?;
        let series_activas: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_series WHERE producto_id = ?1 AND estado = 'disponible'",
            [producto_id],
            |r| r.get(0),
        )?;
        let tiene_lotes_o_series = lotes_activos > 0 || series_activas > 0;

        let (stock_anterior_milli, stock_nuevo_milli, delta_milli) = match modo_conteo {
            ModoConteoMovil::Sumar => {
                let nuevo: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                     WHERE id = ?3 AND activo = 1 AND controla_stock = 1
                     RETURNING stock_milli",
                    params![grupo.total_contado_milli, ahora, producto_id],
                    |r| r.get(0),
                )?;
                let delta = grupo.total_contado_milli;
                (nuevo.saturating_sub(delta), nuevo, delta)
            }
            ModoConteoMovil::Fijar => {
                let nuevo: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = ?1, actualizado_en = ?2
                     WHERE id = ?3 AND activo = 1 AND controla_stock = 1
                     RETURNING stock_milli",
                    params![grupo.total_contado_milli, ahora, producto_id],
                    |r| r.get(0),
                )?;
                let delta = nuevo.saturating_sub(stock_prev);
                (stock_prev, nuevo, delta)
            }
        };

        let ref_id = grupo.filas.first().map(|(fid, _)| *fid).unwrap_or(0);
        let motivo = if grupo.filas.len() == 1 {
            let disp = grupo
                .filas
                .first()
                .map(|(_, d)| d.as_str())
                .unwrap_or("móvil");
            format!(
                "Conteo móvil #{ref_id} ({}, dispositivo: {disp})",
                modo_conteo.as_str()
            )
        } else {
            format!(
                "Conteo móvil consolidado ({} lecturas, ref #{ref_id}, modo: {})",
                grupo.filas.len(),
                modo_conteo.as_str()
            )
        };

        tx.execute(
            "INSERT INTO movimientos_stock
                (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                 stock_resultante_milli, motivo, referencia_id, usuario_id)
             VALUES (?1, ?2, ?3, ?4, 'ajuste', ?5, ?6, ?7, ?8, ?9)",
            params![
                ahora,
                producto_id,
                sku,
                nombre,
                delta_milli,
                stock_nuevo_milli,
                motivo,
                ref_id,
                actor.usuario_id
            ],
        )?;

        for (fid, _) in &grupo.filas {
            tx.execute(
                "UPDATE conteos_moviles
                 SET estado = 'aplicado', producto_id = ?1, sku = ?2, nombre_producto = ?3, actualizado_en = ?4
                 WHERE id = ?5 AND estado = 'pendiente'",
                params![producto_id, sku, nombre, ahora, fid],
            )?;
            aplicados += 1;
        }

        if tiene_lotes_o_series {
            advertencias.push(format!(
                "'{nombre}' ({sku}) tiene lotes o series activos: se ajustó el stock total, revisá sus lotes/series manualmente."
            ));
        }
        let variantes_activas: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_variantes WHERE producto_id = ?1 AND activa = 1",
            [producto_id],
            |r| r.get(0),
        )?;
        if variantes_activas > 0 {
            advertencias.push(format!(
                "'{nombre}' ({sku}) tiene variantes activas: se ajustó el stock total del producto padre; revisá el stock por variante."
            ));
        }

        productos.push(ResumenAplicacionProducto {
            producto_id,
            sku,
            nombre,
            stock_anterior_milli,
            stock_nuevo_milli,
            delta_milli,
            cantidad_filas: grupo.filas.len(),
            tiene_lotes_o_series,
        });
    }

    if aplicados > 0 {
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "escaner.aplicar_conteo",
            "conteos_moviles",
            None,
            &format!(
                "Aplicados {aplicados} conteos móviles en modo '{}' ({} producto(s), {omitidos_sin_producto} sin producto, {omitidos_sin_control_stock} sin control stock)",
                modo_conteo.as_str(),
                productos.len()
            ),
        )?;
    }
    tx.commit()?;
    Ok(ResultadoAplicarConteo {
        aplicados,
        omitidos_sin_producto,
        omitidos_sin_control_stock,
        modo_conteo: modo_conteo.as_str().to_string(),
        productos,
        advertencias,
    })
}

/// Descarta borradores pendientes de conteo móvil sin alterar el stock, en una única transacción.
pub fn descartar_conteo_movil(
    conn: &mut Connection,
    actor: &ContextoSesion,
    ids: &[i64],
) -> Result<usize, ErrorMostrador> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let ahora = ahora_local_iso();
    let mut descartados = 0_usize;
    for &id in ids {
        descartados += tx.execute(
            "UPDATE conteos_moviles SET estado = 'descartado', actualizado_en = ?1
             WHERE id = ?2 AND estado = 'pendiente'",
            params![ahora, id],
        )?;
    }
    if descartados > 0 {
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "escaner.descartar_conteo",
            "conteos_moviles",
            None,
            &format!("Descartados {descartados} borradores de conteo móvil"),
        )?;
    }
    tx.commit()?;
    Ok(descartados)
}
