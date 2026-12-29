//! Persistencia de ítems, stock, lotes y series de una venta confirmada.

use super::*;

pub(crate) struct LineaCalculada {
    pub(crate) producto_id: Option<i64>,
    pub(crate) variante_id: Option<i64>,
    pub(crate) serie_id: Option<i64>,
    pub(crate) series_ids: Vec<i64>,
    pub(crate) sku: String,
    pub(crate) nombre: String,
    pub(crate) variante: String,
    pub(crate) unidad: String,
    pub(crate) cantidad_milli: i64,
    pub(crate) precio_unit_centavos: i64,
    pub(crate) costo_unit_centavos: i64,
    pub(crate) alicuota_iva_bps: u32,
    pub(crate) total_linea_centavos: i64,
    pub(crate) controla_stock: bool,
    pub(crate) es_combo: bool,
    pub(crate) nota: String,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn persistir_items_y_stock(
    tx: &rusqlite::Transaction<'_>,
    actor: &ContextoSesion,
    ahora: &str,
    venta_id: i64,
    calculadas: &[LineaCalculada],
    permitir_negativo: bool,
    mod_series_garantia: bool,
    hoy_ar: &str,
) -> Result<(), ErrorMostrador> {
    for l in calculadas {
        let mut componentes_snapshot_json: Option<String> = None;
        let comps_combo: Vec<(i64, i64, String, String, i64)> =
            if let (true, Some(pid)) = (l.es_combo, l.producto_id) {
                let hojas = expandir_combo_por_unidad(tx, pid)?;
                if !hojas.is_empty() {
                    let snap: Vec<serde_json::Value> = hojas
                        .iter()
                        .map(|(cid, cant_comp, csku, cnom, cctrl)| {
                            serde_json::json!({
                                "producto_id": cid,
                                "cantidad_milli": cant_comp,
                                "sku": csku,
                                "nombre": cnom,
                                "controla_stock": *cctrl != 0,
                            })
                        })
                        .collect();
                    componentes_snapshot_json = Some(serde_json::to_string(&snap)?);
                }
                hojas
            } else {
                Vec::new()
            };

        tx.execute(
            "INSERT INTO venta_items
                (venta_id, producto_id, variante_id, serie_id, sku, nombre, variante, unidad, cantidad_milli,
                 precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos,
                 nota, componentes_snapshot_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                venta_id,
                l.producto_id,
                l.variante_id,
                l.serie_id,
                l.sku,
                l.nombre,
                l.variante,
                l.unidad,
                l.cantidad_milli,
                l.precio_unit_centavos,
                l.costo_unit_centavos,
                i64::from(l.alicuota_iva_bps),
                l.total_linea_centavos,
                l.nota,
                componentes_snapshot_json
            ],
        )?;
        if let Some(var_id) = l.variante_id {
            tx.execute(
                "UPDATE producto_variantes SET stock_milli = stock_milli - ?1 WHERE id = ?2",
                params![l.cantidad_milli, var_id],
            )?;
        }
        if let Some(pid) = l.producto_id {
            if l.es_combo {
                // M4: descontar componentes hoja (recursivo) con lotes y kardex consistentes.
                for (cid, cant_comp, csku, cnom, cctrl) in comps_combo {
                    if cctrl == 0 {
                        continue;
                    }
                    let consumo = consumo_combo_milli(cant_comp, l.cantidad_milli, &l.sku)?;
                    if consumo <= 0 {
                        continue;
                    }
                    if !permitir_negativo {
                        let stk_act: Option<i64> = tx
                            .query_row(
                                "SELECT stock_milli FROM productos WHERE id = ?1",
                                [cid],
                                |r| r.get(0),
                            )
                            .optional()?;
                        if stk_act.is_some_and(|s| s < consumo) {
                            return Err(ErrorMostrador::Validacion(format!(
                                "Stock insuficiente del componente '{cnom}' para combo '{}'.",
                                l.nombre
                            )));
                        }
                    }
                    let stock_resultante: i64 = tx.query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli - ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![consumo, ahora, cid],
                        |r| r.get(0),
                    )?;
                    descontar_lotes_producto(
                        tx,
                        venta_id,
                        cid,
                        consumo,
                        hoy_ar,
                        permitir_negativo,
                        &cnom,
                    )?;
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'venta', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            cid,
                            csku,
                            cnom,
                            -consumo,
                            stock_resultante,
                            format!("Venta #{venta_id} (combo '{}')", l.sku),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            } else if l.controla_stock {
                // P0-B: descuento relativo + RETURNING para kardex coherente con líneas repetidas.
                let stock_resultante: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = stock_milli - ?1, actualizado_en = ?2
                     WHERE id = ?3 RETURNING stock_milli",
                    params![l.cantidad_milli, ahora, pid],
                    |r| r.get(0),
                )?;
                descontar_lotes_producto(
                    tx,
                    venta_id,
                    pid,
                    l.cantidad_milli,
                    hoy_ar,
                    permitir_negativo,
                    &l.nombre,
                )?;
                // A4: series explícitas (sin FIFO silencioso); nota legada y FIFO solo sin pedido explícito.
                let mut marcadas = 0_i64;
                if !l.series_ids.is_empty() {
                    for sid in &l.series_ids {
                        let act = tx.execute(
                            "UPDATE producto_series SET estado = 'vendida', venta_id = ?1
                             WHERE id = ?2 AND producto_id = ?3 AND estado = 'disponible'",
                            params![venta_id, sid, pid],
                        )?;
                        if act != 1 {
                            return Err(ErrorMostrador::Validacion(format!(
                                "La serie #{sid} ya no está disponible para '{}'.",
                                l.nombre
                            )));
                        }
                    }
                    marcadas = i64::try_from(l.series_ids.len()).unwrap_or(0);
                } else {
                    let nota_limpia = l.nota.trim();
                    if !nota_limpia.is_empty() {
                        let act = tx.execute(
                            "UPDATE producto_series SET estado = 'vendida', venta_id = ?1
                             WHERE producto_id = ?2 AND estado = 'disponible' AND LOWER(serie) = LOWER(?3)",
                            params![venta_id, pid, nota_limpia],
                        )?;
                        marcadas = i64::try_from(act).unwrap_or(0);
                    }
                }
                let unidades_pend = (l.cantidad_milli / 1000).saturating_sub(marcadas);
                // Solo asignar series automáticamente por FIFO si el módulo está activo y no se pidió serie explícita.
                if mod_series_garantia && l.series_ids.is_empty() && unidades_pend > 0 {
                    let mut stmt_s = tx.prepare(
                        "SELECT id FROM producto_series
                         WHERE producto_id = ?1 AND estado = 'disponible'
                         ORDER BY id ASC LIMIT ?2",
                    )?;
                    let ids_serie = stmt_s
                        .query_map(params![pid, unidades_pend], |r| r.get::<_, i64>(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    drop(stmt_s);
                    for sid in ids_serie {
                        tx.execute(
                            "UPDATE producto_series SET estado = 'vendida', venta_id = ?1 WHERE id = ?2",
                            params![venta_id, sid],
                        )?;
                    }
                }
                tx.execute(
                    "INSERT INTO movimientos_stock
                        (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                         stock_resultante_milli, motivo, referencia_id, usuario_id)
                     VALUES (?1, ?2, ?3, ?4, 'venta', ?5, ?6, ?7, ?8, ?9)",
                    params![
                        ahora,
                        pid,
                        l.sku,
                        l.nombre,
                        -l.cantidad_milli,
                        stock_resultante,
                        format!("Venta #{venta_id}"),
                        venta_id,
                        actor.usuario_id
                    ],
                )?;
            }
        }
    }
    Ok(())
}

pub(super) fn validar_presupuesto_origen(
    tx: &rusqlite::Transaction<'_>,
    presupuesto_origen_id: Option<i64>,
) -> Result<(), ErrorMostrador> {
    let Some(qid) = presupuesto_origen_id else {
        return Ok(());
    };
    let estado_q: Option<(String, Option<i64>)> = tx
        .query_row(
            "SELECT estado, venta_id_convertida FROM presupuestos WHERE id = ?1",
            [qid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((est, vid_prev)) = estado_q else {
        return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{qid}")));
    };
    if est != "abierto" || vid_prev.is_some() {
        return Err(ErrorMostrador::Validacion(format!(
            "El presupuesto #{qid} ya fue convertido o no está abierto."
        )));
    }
    Ok(())
}
