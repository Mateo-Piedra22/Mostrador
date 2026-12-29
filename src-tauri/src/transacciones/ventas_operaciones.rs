//! Consulta de detalle, listado y anulación de ventas.

use super::*;

/// Obtiene el detalle completo de una venta, incluyendo cantidades ya devueltas por línea.
pub fn obtener_venta_detalle(
    conn: &Connection,
    actor: &ContextoSesion,
    venta_id: i64,
) -> Result<VentaDetalle, ErrorMostrador> {
    type FilaVentaDetalle = (
        String,
        Option<i64>,
        String,
        Option<i64>,
        String,
        i64,
        i64,
        i64,
        String,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        String,
        i64,
        Option<String>,
    );

    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let row: Option<FilaVentaDetalle> = conn
        .query_row(
            "SELECT fecha, turno_id, vendedor_nombre, cliente_id, cliente_nombre,
                    subtotal_centavos, descuento_bps, descuento_centavos, ajuste_pago_etiqueta,
                    ajuste_pago_centavos, redondeo_centavos, iva_centavos, total_centavos,
                    costo_total_centavos, abonado_centavos, vuelto_centavos, nota, anulada, anulada_en
             FROM ventas WHERE id = ?1",
            [venta_id],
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
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                ))
            },
        )
        .optional()?;

    let Some((
        fecha,
        turno_id,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps,
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        iva_centavos,
        total_centavos,
        costo_total_centavos,
        abonado_centavos,
        vuelto_centavos,
        nota,
        anulada_int,
        anulada_en,
    )) = row
    else {
        return Err(ErrorMostrador::NoEncontrado(format!("Venta #{venta_id}")));
    };

    let ya_devuelto_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(reembolso_centavos), 0) FROM devoluciones WHERE venta_id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;

    let mut stmt_items = conn.prepare(
        "SELECT vi.id, vi.producto_id, vi.sku, vi.nombre, vi.variante, vi.unidad,
                vi.cantidad_milli,
                COALESCE((SELECT SUM(di.cantidad_milli) FROM devolucion_items di WHERE di.venta_item_id = vi.id), 0),
                vi.precio_unit_centavos, vi.costo_unit_centavos, vi.alicuota_iva_bps,
                vi.total_linea_centavos, vi.nota
         FROM venta_items vi
         WHERE vi.venta_id = ?1
         ORDER BY vi.id ASC",
    )?;
    let filas_items = stmt_items.query_map([venta_id], |r| {
        Ok(VentaItemDetalle {
            id: r.get(0)?,
            producto_id: r.get(1)?,
            sku: r.get(2)?,
            nombre: r.get(3)?,
            variante: r.get(4)?,
            unidad: r.get(5)?,
            cantidad_milli: r.get(6)?,
            devuelto_milli: r.get(7)?,
            precio_unit_centavos: r.get(8)?,
            costo_unit_centavos: if ver_costos { Some(r.get(9)?) } else { None },
            alicuota_iva_bps: u32::try_from(r.get::<_, i64>(10)?).unwrap_or(2100),
            total_linea_centavos: r.get(11)?,
            nota: r.get(12)?,
        })
    })?;
    let mut items = Vec::new();
    for f in filas_items {
        items.push(f?);
    }

    let mut stmt_pagos = conn.prepare(
        "SELECT vp.id, vp.medio_pago_codigo, COALESCE(mp.nombre, vp.medio_pago_codigo),
                vp.monto_centavos, vp.cuotas, vp.referencia
         FROM venta_pagos vp
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE vp.venta_id = ?1
         ORDER BY vp.id ASC",
    )?;
    let filas_pagos = stmt_pagos.query_map([venta_id], |r| {
        Ok(VentaPagoDetalle {
            id: r.get(0)?,
            medio_pago_codigo: r.get(1)?,
            medio_pago_nombre: r.get(2)?,
            monto_centavos: r.get(3)?,
            cuotas: r.get(4)?,
            referencia: r.get(5)?,
        })
    })?;
    let mut pagos = Vec::new();
    for f in filas_pagos {
        pagos.push(f?);
    }

    Ok(VentaDetalle {
        id: venta_id,
        fecha,
        turno_id,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps: u32::try_from(descuento_bps).unwrap_or(0),
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        iva_centavos,
        total_centavos,
        costo_total_centavos: if ver_costos {
            Some(costo_total_centavos)
        } else {
            None
        },
        abonado_centavos,
        vuelto_centavos,
        ya_devuelto_centavos,
        nota,
        anulada: anulada_int != 0,
        anulada_en,
        items,
        pagos,
        advertencia_impresion: None,
    })
}

/// Lista ventas con filtros combinables (sin ganancia falsa en ventas anuladas).
pub fn listar_ventas(
    conn: &Connection,
    actor: &ContextoSesion,
    filtro: &FiltroVentas,
) -> Result<Vec<VentaResumen>, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let limite = filtro.limite.unwrap_or(50).clamp(1, 200);
    let offset = filtro.offset.unwrap_or(0).max(0);
    let desde = filtro
        .desde
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let hasta = filtro
        .hasta
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let estado = filtro.estado.as_deref().map(str::trim).unwrap_or("");
    let medio = filtro
        .medio_pago
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let q_like = filtro
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let mut stmt = conn.prepare(
        "SELECT v.id, v.fecha, v.turno_id, v.vendedor_nombre, v.cliente_nombre,
                COALESCE((SELECT GROUP_CONCAT(COALESCE(mp.nombre, vp.medio_pago_codigo), ' + ')
                          FROM venta_pagos vp
                          LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
                          WHERE vp.venta_id = v.id), ''),
                v.total_centavos, v.costo_total_centavos,
                COALESCE((SELECT SUM(d.reembolso_centavos) FROM devoluciones d WHERE d.venta_id = v.id), 0),
                COALESCE((SELECT SUM(CASE WHEN d.repone_stock = 1 THEN d.costo_centavos ELSE 0 END)
                          FROM devoluciones d WHERE d.venta_id = v.id), 0),
                v.anulada
         FROM ventas v
         WHERE (?1 IS NULL OR substr(v.fecha, 1, 10) >= ?1)
           AND (?2 IS NULL OR substr(v.fecha, 1, 10) <= ?2)
           AND (?3 = '' OR (?3 = 'validas' AND v.anulada = 0) OR (?3 = 'anuladas' AND v.anulada = 1))
           AND (?4 IS NULL OR EXISTS(SELECT 1 FROM venta_pagos vp WHERE vp.venta_id = v.id AND LOWER(vp.medio_pago_codigo) = LOWER(?4)))
           AND (?5 IS NULL OR CAST(v.id AS TEXT) LIKE ?5 OR LOWER(v.cliente_nombre) LIKE LOWER(?5) OR LOWER(v.vendedor_nombre) LIKE LOWER(?5))
         ORDER BY v.id DESC
         LIMIT ?6 OFFSET ?7",
    )?;
    let filas = stmt.query_map(
        params![desde, hasta, estado, medio, q_like, limite, offset],
        |r| {
            let total: i64 = r.get(6)?;
            let costo: i64 = r.get(7)?;
            let devuelto: i64 = r.get(8)?;
            let costo_devuelto_repuesto: i64 = r.get(9)?;
            let anulada = r.get::<_, i64>(10)? != 0;
            let ganancia = if !ver_costos {
                None
            } else if anulada {
                Some(0)
            } else {
                total.checked_sub(devuelto).and_then(|ingreso_neto| {
                    costo
                        .checked_sub(costo_devuelto_repuesto)
                        .and_then(|costo_neto| ingreso_neto.checked_sub(costo_neto))
                })
            };
            Ok(VentaResumen {
                id: r.get(0)?,
                fecha: r.get(1)?,
                turno_id: r.get(2)?,
                vendedor_nombre: r.get(3)?,
                cliente_nombre: r.get(4)?,
                medios_resumen: r.get(5)?,
                total_centavos: total,
                ganancia_centavos: ganancia,
                devuelto_centavos: devuelto,
                anulada,
            })
        },
    )?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Tupla con los campos persistidos en el snapshot JSON de un componente de combo.
pub(crate) type ComponenteSnapshot = (i64, i64, String, String, i64);

/// Parsea el snapshot JSON de componentes de un combo guardado en `venta_items`.
pub(crate) fn parsear_snapshot_combo(json: &str) -> Option<Vec<ComponenteSnapshot>> {
    let val: serde_json::Value = serde_json::from_str(json).ok()?;
    let arr = val.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let cid = item.get("producto_id")?.as_i64()?;
        let cant_comp = item.get("cantidad_milli")?.as_i64()?;
        let csku = item.get("sku")?.as_str()?.to_string();
        let cnom = item.get("nombre")?.as_str()?.to_string();
        let cctrl = i64::from(
            item.get("controla_stock")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true),
        );
        out.push((cid, cant_comp, csku, cnom, cctrl));
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Anula una venta de forma atómica; **bloquea anular ventas con devoluciones parciales (`FIN-02`)**.
pub fn anular_venta(
    conn: &mut Connection,
    actor: &ContextoSesion,
    venta_id: i64,
    motivo: &str,
) -> Result<VentaDetalle, ErrorMostrador> {
    let tx = conn.transaction()?;
    let fila: Option<(Option<i64>, Option<i64>, i64, i64)> = tx
        .query_row(
            "SELECT turno_id, cliente_id, total_centavos, anulada FROM ventas WHERE id = ?1",
            [venta_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((turno_orig, cliente_id, total_venta, ya_anulada)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!("Venta #{venta_id}")));
    };
    if ya_anulada != 0 {
        return Err(ErrorMostrador::Validacion(
            "Esta venta ya estaba anulada.".to_string(),
        ));
    }

    let cant_devs: i64 = tx.query_row(
        "SELECT COUNT(*) FROM devoluciones WHERE venta_id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;
    if cant_devs > 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede anular una venta que ya tiene devoluciones parciales. Registrá la devolución de los ítems restantes."
                .to_string(),
        ));
    }

    let ahora = ahora_local_iso();
    tx.execute(
        "UPDATE ventas SET anulada = 1, anulada_en = ?1 WHERE id = ?2",
        params![ahora, venta_id],
    )?;

    // Restaura stock (productos, variantes y receta vendida de combos — N-P2-18).
    let mut stmt_it = tx.prepare(
        "SELECT producto_id, variante_id, sku, nombre, cantidad_milli, componentes_snapshot_json
         FROM venta_items WHERE venta_id = ?1",
    )?;
    let items_rows = stmt_it.query_map([venta_id], |r| {
        Ok((
            r.get::<_, Option<i64>>(0)?,
            r.get::<_, Option<i64>>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, Option<String>>(5)?,
        ))
    })?;
    let mut items_vec = Vec::new();
    for ir in items_rows {
        items_vec.push(ir?);
    }
    drop(stmt_it);

    for (pid_opt, var_opt, sku, nombre, qty, snapshot_opt) in items_vec {
        if let Some(var_id) = var_opt {
            tx.execute(
                "UPDATE producto_variantes SET stock_milli = stock_milli + ?1 WHERE id = ?2",
                params![qty, var_id],
            )?;
        }
        // Si la venta guardó snapshot de componentes (migración 016), restaurar exactamente esa receta.
        let comps_snapshot = snapshot_opt.as_deref().and_then(parsear_snapshot_combo);

        if let Some(comps) = comps_snapshot {
            for (cid, cant_comp, csku, cnom, cctrl) in comps {
                if cctrl == 0 {
                    continue;
                }
                let delta_c = consumo_combo_milli(cant_comp, qty, &sku)?;
                if delta_c <= 0 {
                    continue;
                }
                let stock_resultante_opt: Option<i64> = tx
                    .query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![delta_c, ahora, cid],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(stock_resultante) = stock_resultante_opt {
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            cid,
                            csku,
                            cnom,
                            delta_c,
                            stock_resultante,
                            format!("Anulación venta #{venta_id} (combo '{sku}')"),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            }
            continue;
        }

        if let Some(pid) = pid_opt {
            let ctrl_combo: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT controla_stock, es_combo FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if let Some((ctrl, es_combo)) = ctrl_combo {
                if es_combo != 0 {
                    // M4: expansión recursiva para ventas legadas sin snapshot.
                    let mut comps = Vec::new();
                    let mut en_ruta = HashSet::new();
                    en_ruta.insert(pid);
                    expandir_combo_plano(&tx, pid, qty, 0, &mut en_ruta, &mut comps)?;
                    for (cid, delta_c, csku, cnom, cctrl) in comps {
                        if cctrl == 0 || delta_c <= 0 {
                            continue;
                        }
                        // P0-B: reposición relativa + RETURNING opcional para kardex coherente.
                        let stock_resultante_opt: Option<i64> = tx
                            .query_row(
                                "UPDATE productos
                                 SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                                 WHERE id = ?3 RETURNING stock_milli",
                                params![delta_c, ahora, cid],
                                |r| r.get(0),
                            )
                            .optional()?;
                        if let Some(stock_resultante) = stock_resultante_opt {
                            tx.execute(
                                "INSERT INTO movimientos_stock
                                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                                 VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                                params![
                                    ahora,
                                    cid,
                                    csku,
                                    cnom,
                                    delta_c,
                                    stock_resultante,
                                    format!("Anulación venta #{venta_id} (combo '{sku}')"),
                                    venta_id,
                                    actor.usuario_id
                                ],
                            )?;
                        }
                    }
                } else if ctrl != 0 {
                    // P0-B: reposición relativa + RETURNING para kardex coherente.
                    let stock_resultante: i64 = tx.query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![qty, ahora, pid],
                        |r| r.get(0),
                    )?;
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            pid,
                            sku,
                            nombre,
                            qty,
                            stock_resultante,
                            format!("Anulación venta #{venta_id}"),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            }
        }
    }

    // BED-012: reponer lotes FEFO exactos y liberar series vendidas de la venta anulada.
    let mut stmt_vil =
        tx.prepare("SELECT lote_id, cantidad_milli FROM venta_item_lotes WHERE venta_id = ?1")?;
    let lotes_reponer = stmt_vil
        .query_map([venta_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt_vil);
    for (lid, qty_l) in lotes_reponer {
        tx.execute(
            "UPDATE producto_lotes SET cantidad_milli = cantidad_milli + ?1 WHERE id = ?2",
            params![qty_l, lid],
        )?;
    }
    tx.execute(
        "DELETE FROM venta_item_lotes WHERE venta_id = ?1",
        [venta_id],
    )?;
    tx.execute(
        "UPDATE producto_series SET estado = 'disponible', venta_id = NULL
         WHERE venta_id = ?1 AND estado = 'vendida'",
        [venta_id],
    )?;

    // Reversión de pagos en cuenta corriente y caja física si la venta pertenecía a un turno anterior
    let mut stmt_p = tx.prepare(
        "SELECT vp.monto_centavos, COALESCE(mp.requiere_cliente, 0), COALESCE(mp.impacta_caja_fisica, 0)
         FROM venta_pagos vp
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE vp.venta_id = ?1",
    )?;
    let pagos_rows = stmt_p.query_map([venta_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    let mut fiado_revertir = 0_i64;
    let mut efectivo_revertir = 0_i64;
    for pr in pagos_rows {
        let (monto, req_cli, imp_caja) = pr?;
        if req_cli != 0 {
            fiado_revertir = suma_controlada(fiado_revertir, monto, "el fiado a revertir")?;
        }
        if imp_caja != 0 {
            efectivo_revertir =
                suma_controlada(efectivo_revertir, monto, "el efectivo a revertir")?;
        }
    }
    drop(stmt_p);

    if fiado_revertir > 0 {
        if let Some(cid) = cliente_id {
            tx.execute(
                "UPDATE clientes SET saldo_centavos = saldo_centavos - ?1 WHERE id = ?2",
                params![fiado_revertir, cid],
            )?;
            tx.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
                 VALUES (?1, ?2, 'anulacion_venta', ?3, ?4, 'fiado', ?5)",
                params![
                    cid,
                    ahora,
                    venta_id,
                    -fiado_revertir,
                    format!("Anulación venta #{venta_id}")
                ],
            )?;
        }
    }

    let turno_actual = caja::obtener_turno_activo_id(&tx)?;
    // Si la venta no quedó imputada a ningún turno (`turno_orig == None`, p.ej. operación
    // sin turno abierto), no se imputa un egreso de efectivo al turno actual (Baja).
    if efectivo_revertir > 0 && turno_orig.is_some() && turno_orig != turno_actual {
        // BED-011: exigir turno abierto para registrar el egreso de devolución en efectivo.
        let tid = turno_actual.ok_or_else(|| {
            ErrorMostrador::Validacion(
                "Abrí un turno de caja antes de anular una venta en efectivo de un turno cerrado."
                    .to_string(),
            )
        })?;
        tx.execute(
            "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado)
             VALUES (?1, ?2, 'anulacion', ?3, ?4, 'venta', ?5, 0)",
            params![
                tid,
                ahora,
                format!("Devolución efectivo venta anulada #{venta_id}"),
                efectivo_revertir,
                venta_id
            ],
        )?;
    }

    let detalle = if motivo.trim().is_empty() {
        format!("Venta #{venta_id} anulada ({total_venta} centavos)")
    } else {
        format!(
            "Venta #{venta_id} anulada ({total_venta} centavos): {}",
            motivo.trim()
        )
    };
    // BE-18: Cancelar cola pendiente o encolar Nota de Crédito referenciando original si ya tenía CAE
    crate::arca::wsfe::cancelar_o_nc_venta_anulada(&tx, venta_id)?;

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "venta_anular",
        "venta",
        Some(venta_id),
        &detalle,
    )?;
    tx.commit()?;
    obtener_venta_detalle(conn, actor, venta_id)
}
