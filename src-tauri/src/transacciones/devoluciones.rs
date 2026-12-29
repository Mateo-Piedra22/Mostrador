//! Devoluciones parciales y totales con prorrateo exacto de descuentos/recargos/IVA.
//!
//! **Invariante `FIN-01` / `FIN-03`**:
//! - El reembolso se prorratea sobre el total efectivamente pagado de la venta.
//! - Si el medio de pago impacta caja física, se inserta un único `movimientos_caja(tipo='devolucion')`.
//! - Si el medio de pago requiere cliente (`fiado`), se registra en `cliente_movimientos`.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::core::dinero::{
    calcular_iva_incluido, calcular_total_linea, Centavos, Milesimas, PuntosBase,
};
use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::validar_texto_obligatorio;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};
use crate::transacciones::{caja, medios_pago};

/// Ítem seleccionado para devolver.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaItemDevolucion {
    /// ID exacto de la línea en `venta_items`.
    pub venta_item_id: i64,
    /// Cantidad a devolver en milésimas (`> 0`).
    pub cantidad_milli: i64,
    /// Números de serie específicos a reponer (requerido cuando la devolución parcial es ambigua).
    #[serde(default)]
    pub series: Vec<String>,
}

/// Solicitud para registrar una devolución parcial o total.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaDevolucion {
    /// ID de la venta original.
    pub venta_id: i64,
    /// Ítems y cantidades a devolver.
    pub items: Vec<EntradaItemDevolucion>,
    /// Código del medio de reembolso (cualquier medio activo).
    pub medio_pago_codigo: String,
    /// `true` para reponer stock y registrar movimiento en kardex.
    #[serde(default = "verdadero")]
    pub repone_stock: bool,
    /// Motivo obligatorio de la devolución.
    pub motivo: String,
}

fn verdadero() -> bool {
    true
}

/// Resumen de una devolución registrada.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevolucionResumen {
    /// ID único.
    pub id: i64,
    /// Fecha y hora local.
    pub fecha: String,
    /// Venta original.
    pub venta_id: i64,
    /// Turno asociado (si corresponde).
    pub turno_id: Option<i64>,
    /// Medio de reembolso.
    pub medio_pago_codigo: String,
    /// Nombre del medio de reembolso.
    pub medio_pago_nombre: String,
    /// Monto reembolsado en centavos.
    pub reembolso_centavos: i64,
    /// Costo devuelto en centavos (`None` sin permiso `catalog.see_cost`).
    pub costo_centavos: Option<i64>,
    /// IVA devuelto prorrateado en centavos.
    pub iva_centavos: i64,
    /// `true` si repuso stock.
    pub repone_stock: bool,
    /// Cantidad total devuelta en milésimas (sin truncar fracciones).
    pub total_milli: i64,
    /// Motivo.
    pub motivo: String,
}

const MAX_PROFUNDIDAD_COMBO: usize = 16;

fn reponer_lotes_fefo_venta(
    tx: &Transaction<'_>,
    venta_id: i64,
    producto_id: i64,
    cantidad_milli: i64,
) -> Result<(), ErrorMostrador> {
    let mut rest_l = cantidad_milli;
    let mut stmt_vil = tx.prepare(
        "SELECT id, lote_id, cantidad_milli FROM venta_item_lotes
         WHERE venta_id = ?1 AND producto_id = ?2
         ORDER BY id DESC",
    )?;
    let lotes_v = stmt_vil
        .query_map(params![venta_id, producto_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt_vil);
    for (vil_id, lid, lqty) in lotes_v {
        if rest_l <= 0 {
            break;
        }
        let dev_l = rest_l.min(lqty);
        tx.execute(
            "UPDATE producto_lotes SET cantidad_milli = cantidad_milli + ?1 WHERE id = ?2",
            params![dev_l, lid],
        )?;
        if dev_l >= lqty {
            tx.execute("DELETE FROM venta_item_lotes WHERE id = ?1", [vil_id])?;
        } else {
            tx.execute(
                "UPDATE venta_item_lotes SET cantidad_milli = cantidad_milli - ?1 WHERE id = ?2",
                params![dev_l, vil_id],
            )?;
        }
        rest_l -= dev_l;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn reponer_componente_combo_recursivo(
    tx: &Transaction<'_>,
    venta_id: i64,
    dev_id: i64,
    combo_sku: &str,
    ahora: &str,
    usuario_id: i64,
    cid: i64,
    delta_comp: i64,
    csku_fallback: &str,
    cnom_fallback: &str,
    cctrl_fallback: i64,
    profundidad: usize,
    en_ruta: &mut HashSet<i64>,
) -> Result<(), ErrorMostrador> {
    if delta_comp <= 0 || profundidad > MAX_PROFUNDIDAD_COMBO || !en_ruta.insert(cid) {
        return Ok(());
    }
    let res = (|| -> Result<(), ErrorMostrador> {
        let meta_opt: Option<(String, String, i64, i64)> = tx
            .query_row(
                "SELECT sku, nombre, controla_stock, es_combo FROM productos WHERE id = ?1",
                [cid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((sku_act, nom_act, ctrl_act, es_combo_sub)) = meta_opt else {
            return Ok(());
        };
        if es_combo_sub != 0 {
            let mut stmt_sub = tx.prepare(
                "SELECT cc.componente_producto_id, cc.cantidad_milli, p.sku, p.nombre, p.controla_stock
                 FROM combo_componentes cc
                 JOIN productos p ON p.id = cc.componente_producto_id
                 WHERE cc.combo_producto_id = ?1",
            )?;
            let sub_comps = stmt_sub
                .query_map([cid], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt_sub);
            for (sub_id, sub_cant, sub_sku, sub_nom, sub_ctrl) in sub_comps {
                let delta_sub = crate::core::dinero::div_redondear_half_up_i128(
                    i128::from(sub_cant) * i128::from(delta_comp),
                    1000,
                )
                .ok()
                .and_then(|v| i64::try_from(v).ok())
                .unwrap_or(0);
                reponer_componente_combo_recursivo(
                    tx,
                    venta_id,
                    dev_id,
                    combo_sku,
                    ahora,
                    usuario_id,
                    sub_id,
                    delta_sub,
                    &sub_sku,
                    &sub_nom,
                    sub_ctrl,
                    profundidad + 1,
                    en_ruta,
                )?;
            }
            return Ok(());
        }
        if cctrl_fallback == 0 || ctrl_act == 0 {
            return Ok(());
        }
        reponer_lotes_fefo_venta(tx, venta_id, cid, delta_comp)?;
        let nuevo_c_opt: Option<i64> = tx
            .query_row(
                "UPDATE productos
                 SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                 WHERE id = ?3 RETURNING stock_milli",
                params![delta_comp, ahora, cid],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(nuevo_c) = nuevo_c_opt {
            let sku_k = if sku_act.is_empty() {
                csku_fallback
            } else {
                &sku_act
            };
            let nom_k = if nom_act.is_empty() {
                cnom_fallback
            } else {
                &nom_act
            };
            tx.execute(
                "INSERT INTO movimientos_stock
                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                 VALUES (?1, ?2, ?3, ?4, 'devolucion', ?5, ?6, ?7, ?8, ?9)",
                params![
                    ahora,
                    cid,
                    sku_k,
                    nom_k,
                    delta_comp,
                    nuevo_c,
                    format!("Devolución #{dev_id} componente de combo '{combo_sku}'"),
                    dev_id,
                    usuario_id
                ],
            )?;
        }
        Ok(())
    })();
    en_ruta.remove(&cid);
    res
}

fn prorratear_i64(total: i64, parte: i64, base: i64) -> i64 {
    if base <= 0 || total <= 0 || parte <= 0 {
        return 0;
    }
    let num = i128::from(total) * i128::from(parte);
    let den = i128::from(base);
    crate::core::dinero::div_redondear_half_up_i128(num, den)
        .ok()
        .and_then(|v| i64::try_from(v).ok())
        .unwrap_or(total)
}

/// Registra una devolución parcial/total en una transacción ACID.
pub fn registrar_devolucion(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaDevolucion,
) -> Result<DevolucionResumen, ErrorMostrador> {
    let motivo = validar_texto_obligatorio(&entrada.motivo, "Motivo de devolución", 140)?;
    if entrada.items.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Seleccioná al menos un ítem para devolver.".to_string(),
        ));
    }

    let tx = conn.transaction()?;
    let venta: Option<(Option<i64>, i64, i64, i64, i64)> = tx
        .query_row(
            "SELECT cliente_id, subtotal_centavos, iva_centavos, total_centavos, anulada
             FROM ventas WHERE id = ?1",
            [entrada.venta_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((cliente_id, subtotal_venta, _iva_venta, total_venta, anulada)) = venta else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Venta #{}",
            entrada.venta_id
        )));
    };
    if anulada != 0 {
        return Err(ErrorMostrador::Validacion(
            "Una venta anulada no admite devoluciones.".to_string(),
        ));
    }

    let codigo_medio = entrada.medio_pago_codigo.trim();
    if codigo_medio.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Seleccioná un medio de reembolso válido.".to_string(),
        ));
    }
    let medio = medios_pago::obtener_medio_por_codigo(&tx, codigo_medio)?
        .filter(|m| m.activo)
        .ok_or_else(|| {
            ErrorMostrador::Validacion("El medio de reembolso no está habilitado.".to_string())
        })?;
    if medio.requiere_cliente {
        let mod_cc: i64 = tx
            .query_row(
                "SELECT mod_cuentas_corrientes FROM perfil_comercio WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(1);
        if mod_cc == 0 {
            return Err(ErrorMostrador::Validacion(
                "El módulo de Cuentas Corrientes está desactivado en Configuración.".to_string(),
            ));
        }
        let Some(cid) = cliente_id else {
            return Err(ErrorMostrador::Validacion(
                "No podés reembolsar a Cuenta Corriente una venta sin cliente asociado."
                    .to_string(),
            ));
        };
        let cli_ok: Option<(i64, i64)> = tx
            .query_row(
                "SELECT activo, anonimizado FROM clientes WHERE id = ?1",
                [cid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        match cli_ok {
            Some((act, anon)) if act != 0 && anon == 0 => {}
            _ => {
                return Err(ErrorMostrador::Validacion(
                    "El cliente asociado no está activo o fue anonimizado; elegí otro medio de reembolso."
                        .to_string(),
                ));
            }
        }
    }

    let ya_reembolsado: i64 = tx.query_row(
        "SELECT COALESCE(SUM(reembolso_centavos), 0) FROM devoluciones WHERE venta_id = ?1",
        [entrada.venta_id],
        |r| r.get(0),
    )?;
    let saldo_reembolso_disponible = total_venta.saturating_sub(ya_reembolsado).max(0);
    if saldo_reembolso_disponible == 0 {
        return Err(ErrorMostrador::Validacion(
            "Ya se devolvió el total disponible de esta venta.".to_string(),
        ));
    }

    struct LineaDev {
        venta_item_id: i64,
        producto_id: Option<i64>,
        variante_id: Option<i64>,
        sku: String,
        nombre: String,
        qty_milli: i64,
        bruto_centavos: i64,
        costo_centavos: i64,
        alicuota_iva_bps: u32,
        componentes_snapshot_json: Option<String>,
    }

    // BE-10: Consolidar cantidades si entrada.items repite el mismo venta_item_id
    let mut agrupado: HashMap<i64, i64> = HashMap::new();
    let mut orden_items: Vec<i64> = Vec::new();
    for it in &entrada.items {
        if it.cantidad_milli <= 0 {
            return Err(ErrorMostrador::Validacion(
                "La cantidad a devolver debe ser mayor a cero.".to_string(),
            ));
        }
        if let Some(prev) = agrupado.get_mut(&it.venta_item_id) {
            *prev = prev.checked_add(it.cantidad_milli).ok_or_else(|| {
                ErrorMostrador::Validacion("Overflow al acumular devolución.".to_string())
            })?;
        } else {
            orden_items.push(it.venta_item_id);
            agrupado.insert(it.venta_item_id, it.cantidad_milli);
        }
    }

    let mut lineas_dev = Vec::new();
    let mut bruto_total = 0_i64;
    let mut costo_total = 0_i64;
    let mut milli_total = 0_i64;

    type FilaVentaItemDev = (
        Option<i64>,
        Option<i64>,
        String,
        String,
        i64,
        i64,
        i64,
        i64,
        Option<String>,
    );

    for vi_id in orden_items {
        let qty_req = agrupado.get(&vi_id).copied().unwrap_or(0);
        let fila_vi: Option<FilaVentaItemDev> = tx
            .query_row(
                "SELECT producto_id, variante_id, sku, nombre, cantidad_milli,
                        precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps,
                        componentes_snapshot_json
                 FROM venta_items
                 WHERE id = ?1 AND venta_id = ?2",
                params![vi_id, entrada.venta_id],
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
        let Some((
            pid,
            var_id,
            sku,
            nombre,
            qty_vendida,
            precio_u,
            costo_u,
            iva_bps,
            componentes_snapshot_json,
        )) = fila_vi
        else {
            return Err(ErrorMostrador::NoEncontrado(format!(
                "Línea de venta #{vi_id}"
            )));
        };
        let qty_ya_dev: i64 = tx.query_row(
            "SELECT COALESCE(SUM(cantidad_milli), 0) FROM devolucion_items WHERE venta_item_id = ?1",
            [vi_id],
            |r| r.get(0),
        )?;
        let disponible = qty_vendida.saturating_sub(qty_ya_dev);
        if qty_req > disponible {
            return Err(ErrorMostrador::Validacion(format!(
                "Cantidad a devolver excede lo disponible para '{nombre}'."
            )));
        }

        let bruto_linea = calcular_total_linea(Centavos(precio_u), Milesimas(qty_req))?.0;
        let costo_linea = calcular_total_linea(Centavos(costo_u), Milesimas(qty_req))?.0;
        bruto_total = bruto_total.saturating_add(bruto_linea);
        costo_total = costo_total.saturating_add(costo_linea);
        milli_total = milli_total.saturating_add(qty_req);

        lineas_dev.push(LineaDev {
            venta_item_id: vi_id,
            producto_id: pid,
            variante_id: var_id,
            sku,
            nombre,
            qty_milli: qty_req,
            bruto_centavos: bruto_linea,
            costo_centavos: costo_linea,
            alicuota_iva_bps: u32::try_from(iva_bps).unwrap_or(2100),
            componentes_snapshot_json,
        });
    }

    // Verifica si con esta devolución quedan todas las líneas completamente devueltas
    let mut stmt_pend = tx.prepare(
        "SELECT vi.id, vi.cantidad_milli,
                COALESCE((SELECT SUM(di.cantidad_milli) FROM devolucion_items di WHERE di.venta_item_id = vi.id), 0)
         FROM venta_items vi WHERE vi.venta_id = ?1",
    )?;
    let pend_rows = stmt_pend.query_map([entrada.venta_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    let mut completa_todo = true;
    for pr in pend_rows {
        let (vi_id, vendida, ya_dev) = pr?;
        let dev_ahora: i64 = lineas_dev
            .iter()
            .filter(|l| l.venta_item_id == vi_id)
            .map(|l| l.qty_milli)
            .sum();
        if ya_dev + dev_ahora < vendida {
            completa_todo = false;
            break;
        }
    }
    drop(stmt_pend);

    let reembolso = if completa_todo {
        saldo_reembolso_disponible
    } else {
        prorratear_i64(total_venta, bruto_total, subtotal_venta).min(saldo_reembolso_disponible)
    };
    // Validar que un reembolso real (efectivo/tarjeta/QR) no exceda lo cobrado fuera de cuenta corriente.
    if !medio.requiere_cliente && reembolso > 0 {
        let pagado_real: i64 = tx.query_row(
            "SELECT COALESCE(SUM(vp.monto_centavos), 0)
             FROM venta_pagos vp
             LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
             WHERE vp.venta_id = ?1 AND COALESCE(mp.requiere_cliente, 0) = 0",
            [entrada.venta_id],
            |r| r.get(0),
        )?;
        let ya_reembolsado_real: i64 = tx.query_row(
            "SELECT COALESCE(SUM(d.reembolso_centavos), 0)
             FROM devoluciones d
             LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(d.medio_pago_codigo)
             WHERE d.venta_id = ?1 AND COALESCE(mp.requiere_cliente, 0) = 0",
            [entrada.venta_id],
            |r| r.get(0),
        )?;
        let disponible_real = pagado_real.saturating_sub(ya_reembolsado_real).max(0);
        if reembolso > disponible_real {
            return Err(ErrorMostrador::Validacion(
                "No podés reembolsar en efectivo o medio electrónico un importe mayor al cobrado fuera de Cuenta Corriente."
                    .to_string(),
            ));
        }
    }
    // BE-27: IVA calculado por alícuota real de cada línea devuelta (soporta alícuotas mixtas).
    let mut iva_dev = 0_i64;
    for l in &lineas_dev {
        let monto_item = prorratear_i64(reembolso, l.bruto_centavos, bruto_total);
        iva_dev = iva_dev.saturating_add(
            calcular_iva_incluido(Centavos(monto_item), PuntosBase(l.alicuota_iva_bps))?.0,
        );
    }

    let turno_id = caja::obtener_turno_activo_id(&tx)?;
    // BE-10: exigir turno abierto si el reembolso sale en efectivo físico.
    if medio.impacta_caja_fisica && reembolso > 0 && turno_id.is_none() {
        return Err(ErrorMostrador::Validacion(
            "Abrí un turno de caja antes de registrar un reembolso en efectivo.".to_string(),
        ));
    }
    let ahora = ahora_local_iso();

    tx.execute(
        "INSERT INTO devoluciones
            (fecha, venta_id, turno_id, usuario_id, cliente_id, medio_pago_codigo,
             reembolso_centavos, costo_centavos, iva_centavos, repone_stock, motivo)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            ahora,
            entrada.venta_id,
            turno_id,
            actor.usuario_id,
            cliente_id,
            medio.codigo,
            reembolso,
            costo_total,
            iva_dev,
            i64::from(entrada.repone_stock),
            motivo
        ],
    )?;
    let dev_id = tx.last_insert_rowid();

    for l in &lineas_dev {
        let monto_item = prorratear_i64(reembolso, l.bruto_centavos, bruto_total);
        tx.execute(
            "INSERT INTO devolucion_items
                (devolucion_id, venta_item_id, producto_id, sku, nombre, cantidad_milli, monto_centavos, costo_centavos)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                dev_id,
                l.venta_item_id,
                l.producto_id,
                l.sku,
                l.nombre,
                l.qty_milli,
                monto_item,
                l.costo_centavos
            ],
        )?;
        if entrada.repone_stock {
            if let Some(var_id) = l.variante_id {
                tx.execute(
                    "UPDATE producto_variantes SET stock_milli = stock_milli + ?1 WHERE id = ?2",
                    params![l.qty_milli, var_id],
                )?;
            }
            if let Some(pid) = l.producto_id {
                let stk_opt: Option<(i64, i64)> = tx
                    .query_row(
                        "SELECT controla_stock, es_combo FROM productos WHERE id = ?1",
                        [pid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                if let Some((ctrl, es_combo)) = stk_opt {
                    if es_combo != 0 {
                        // BE-11 / N-P2-18: reponer receta snapshot de la venta original (fallback legacy a `combo_componentes`).
                        let comps = match l
                            .componentes_snapshot_json
                            .as_deref()
                            .and_then(crate::transacciones::ventas::parsear_snapshot_combo)
                        {
                            Some(snap) => snap,
                            None => {
                                let mut stmt_cc = tx.prepare(
                                    "SELECT cc.componente_producto_id, cc.cantidad_milli, p.sku, p.nombre, p.controla_stock
                                     FROM combo_componentes cc
                                     JOIN productos p ON p.id = cc.componente_producto_id
                                     WHERE cc.combo_producto_id = ?1",
                                )?;
                                let filas = stmt_cc
                                    .query_map([pid], |r| {
                                        Ok((
                                            r.get::<_, i64>(0)?,
                                            r.get::<_, i64>(1)?,
                                            r.get::<_, String>(2)?,
                                            r.get::<_, String>(3)?,
                                            r.get::<_, i64>(4)?,
                                        ))
                                    })?
                                    .collect::<Result<Vec<_>, _>>()?;
                                drop(stmt_cc);
                                filas
                            }
                        };
                        let mut en_ruta = HashSet::new();
                        en_ruta.insert(pid);
                        for (cid, cant_comp, csku, cnom, cctrl) in comps {
                            let delta_comp = crate::core::dinero::div_redondear_half_up_i128(
                                i128::from(cant_comp) * i128::from(l.qty_milli),
                                1000,
                            )
                            .ok()
                            .and_then(|v| i64::try_from(v).ok())
                            .unwrap_or(0);
                            reponer_componente_combo_recursivo(
                                &tx,
                                entrada.venta_id,
                                dev_id,
                                &l.sku,
                                &ahora,
                                actor.usuario_id,
                                cid,
                                delta_comp,
                                &csku,
                                &cnom,
                                cctrl,
                                1,
                                &mut en_ruta,
                            )?;
                        }
                    } else if ctrl != 0 {
                        // BED-012: reponer lotes FEFO exactos descontados en la venta original.
                        reponer_lotes_fefo_venta(&tx, entrada.venta_id, pid, l.qty_milli)?;
                        // BED-012 / N-P2-18: liberar series exactas indicadas; en devolución parcial ambigua exigir selección explícita.
                        let cant_series = l.qty_milli / 1000;
                        if cant_series > 0 {
                            let series_pedidas: Vec<String> = entrada
                                .items
                                .iter()
                                .filter(|it| it.venta_item_id == l.venta_item_id)
                                .flat_map(|it| it.series.iter())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty())
                                .collect();
                            if !series_pedidas.is_empty() {
                                if i64::try_from(series_pedidas.len()).unwrap_or(i64::MAX)
                                    != cant_series
                                {
                                    return Err(ErrorMostrador::Validacion(format!(
                                        "Indicá exactamente {cant_series} número(s) de serie para devolver '{}'.",
                                        l.nombre
                                    )));
                                }
                                for serie_txt in series_pedidas {
                                    let sid_opt: Option<i64> = tx
                                        .query_row(
                                            "SELECT id FROM producto_series
                                             WHERE venta_id = ?1 AND producto_id = ?2
                                               AND estado = 'vendida' AND LOWER(serie) = LOWER(?3)
                                             LIMIT 1",
                                            params![entrada.venta_id, pid, serie_txt],
                                            |r| r.get(0),
                                        )
                                        .optional()?;
                                    let Some(sid) = sid_opt else {
                                        return Err(ErrorMostrador::Validacion(format!(
                                            "La serie '{serie_txt}' no figura como vendida en la venta #{}.",
                                            entrada.venta_id
                                        )));
                                    };
                                    tx.execute(
                                        "UPDATE producto_series SET estado = 'disponible', venta_id = NULL WHERE id = ?1",
                                        [sid],
                                    )?;
                                }
                            } else {
                                let mut stmt_sr = tx.prepare(
                                    "SELECT id, serie FROM producto_series
                                     WHERE venta_id = ?1 AND producto_id = ?2 AND estado = 'vendida'
                                     ORDER BY id ASC",
                                )?;
                                let vendidas = stmt_sr
                                    .query_map(params![entrada.venta_id, pid], |r| {
                                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                                    })?
                                    .collect::<Result<Vec<_>, _>>()?;
                                drop(stmt_sr);
                                let total_vendidas =
                                    i64::try_from(vendidas.len()).unwrap_or(i64::MAX);
                                if total_vendidas > cant_series && total_vendidas > 1 {
                                    let lista = vendidas
                                        .iter()
                                        .map(|(_, s)| s.as_str())
                                        .collect::<Vec<_>>()
                                        .join(", ");
                                    return Err(ErrorMostrador::Validacion(format!(
                                        "Devolución parcial ambigua para '{}': indicá qué serie(s) vuelven ({lista}).",
                                        l.nombre
                                    )));
                                }
                                for (sid, _) in vendidas
                                    .into_iter()
                                    .take(usize::try_from(cant_series).unwrap_or(0))
                                {
                                    tx.execute(
                                        "UPDATE producto_series SET estado = 'disponible', venta_id = NULL WHERE id = ?1",
                                        [sid],
                                    )?;
                                }
                            }
                        }

                        let nuevo_opt: Option<i64> = tx
                            .query_row(
                                "UPDATE productos
                                 SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                                 WHERE id = ?3 RETURNING stock_milli",
                                params![l.qty_milli, ahora, pid],
                                |r| r.get(0),
                            )
                            .optional()?;
                        if let Some(nuevo) = nuevo_opt {
                            tx.execute(
                                "INSERT INTO movimientos_stock
                                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                                 VALUES (?1, ?2, ?3, ?4, 'devolucion', ?5, ?6, ?7, ?8, ?9)",
                                params![
                                    ahora,
                                    pid,
                                    l.sku,
                                    l.nombre,
                                    l.qty_milli,
                                    nuevo,
                                    format!("Devolución #{dev_id} (venta #{})", entrada.venta_id),
                                    dev_id,
                                    actor.usuario_id
                                ],
                            )?;
                        }
                    }
                }
            }
        }
    }

    // ÚNICO egreso de caja física para evitar doble descuento (FIN-01)
    if medio.impacta_caja_fisica && reembolso > 0 {
        if let Some(tid) = turno_id {
            tx.execute(
                "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado)
                 VALUES (?1, ?2, 'devolucion', ?3, ?4, 'devolucion', ?5, 0)",
                params![
                    tid,
                    ahora,
                    format!("Devolución #{dev_id} (venta #{})", entrada.venta_id),
                    reembolso,
                    dev_id
                ],
            )?;
        }
    }

    // Nota de crédito en libro de cuenta corriente (FIN-03)
    if medio.requiere_cliente && reembolso > 0 {
        if let Some(cid) = cliente_id {
            tx.execute(
                "UPDATE clientes SET saldo_centavos = saldo_centavos - ?1 WHERE id = ?2",
                params![reembolso, cid],
            )?;
            tx.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
                 VALUES (?1, ?2, 'devolucion', ?3, ?4, ?5, ?6)",
                params![
                    cid,
                    ahora,
                    dev_id,
                    -reembolso,
                    medio.codigo,
                    format!("Devolución #{dev_id} (venta #{})", entrada.venta_id)
                ],
            )?;
        }
    }

    // Nota de crédito automática en cola outbox ARCA si la venta original está fiscalizada (BE-18: no silenciar error)
    let cfg_arca = crate::arca::wsfe::obtener_config_arca(&tx)?;
    if cfg_arca.habilitado && cfg_arca.emitir_nc_automatica {
        // BED-014: solo encolar NC si la venta original tiene factura efectivamente emitida con CAE.
        let tiene_factura: i64 = tx.query_row(
            "SELECT COUNT(*) FROM cola_arca
             WHERE venta_id = ?1 AND devolucion_id IS NULL
               AND estado = 'emitido' AND TRIM(cae) <> ''",
            [entrada.venta_id],
            |r| r.get(0),
        )?;
        if tiene_factura > 0 {
            crate::arca::wsfe::encolar_nota_credito_devolucion(&tx, dev_id, entrada.venta_id)?;
        }
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "venta_devolucion",
        "devolucion",
        Some(dev_id),
        &format!(
            "Devolución #{dev_id} venta #{} por {reembolso} centavos ({})",
            entrada.venta_id, medio.codigo
        ),
    )?;
    tx.commit()?;

    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    Ok(DevolucionResumen {
        id: dev_id,
        fecha: ahora,
        venta_id: entrada.venta_id,
        turno_id,
        medio_pago_codigo: medio.codigo,
        medio_pago_nombre: medio.nombre,
        reembolso_centavos: reembolso,
        costo_centavos: if ver_costos { Some(costo_total) } else { None },
        iva_centavos: iva_dev,
        repone_stock: entrada.repone_stock,
        total_milli: milli_total,
        motivo,
    })
}

/// Lista devoluciones registradas enmascarando costos sin `catalog.see_cost` (`BE-07`).
pub fn listar_devoluciones(
    conn: &Connection,
    actor: &ContextoSesion,
    limite: Option<i64>,
) -> Result<Vec<DevolucionResumen>, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let lim = limite.unwrap_or(50).clamp(1, 200);
    let mut stmt = conn.prepare(
        "SELECT d.id, d.fecha, d.venta_id, d.turno_id, d.medio_pago_codigo,
                COALESCE(mp.nombre, d.medio_pago_codigo),
                d.reembolso_centavos, d.costo_centavos, d.iva_centavos, d.repone_stock,
                COALESCE((SELECT SUM(di.cantidad_milli) FROM devolucion_items di WHERE di.devolucion_id = d.id), 0),
                d.motivo
         FROM devoluciones d
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(d.medio_pago_codigo)
         ORDER BY d.id DESC
         LIMIT ?1",
    )?;
    let filas = stmt.query_map([lim], |r| {
        Ok(DevolucionResumen {
            id: r.get(0)?,
            fecha: r.get(1)?,
            venta_id: r.get(2)?,
            turno_id: r.get(3)?,
            medio_pago_codigo: r.get(4)?,
            medio_pago_nombre: r.get(5)?,
            reembolso_centavos: r.get(6)?,
            costo_centavos: if ver_costos { Some(r.get(7)?) } else { None },
            iva_centavos: r.get(8)?,
            repone_stock: r.get::<_, i64>(9)? != 0,
            total_milli: r.get(10)?,
            motivo: r.get(11)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}
