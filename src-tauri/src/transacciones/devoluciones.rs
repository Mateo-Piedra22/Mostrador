//! Devoluciones parciales y totales con prorrateo exacto de descuentos/recargos/IVA.
//!
//! **Invariante `FIN-01` / `FIN-03`**:
//! - El reembolso se prorratea sobre el total efectivamente pagado de la venta.
//! - Si el medio de pago impacta caja física, se inserta un único `movimientos_caja(tipo='devolucion')`.
//! - Si el medio de pago requiere cliente (`fiado`), se registra en `cliente_movimientos`.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::dinero::{calcular_total_linea, Centavos, Milesimas};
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
    /// Costo devuelto en centavos.
    pub costo_centavos: i64,
    /// IVA devuelto prorrateado en centavos.
    pub iva_centavos: i64,
    /// `true` si repuso stock.
    pub repone_stock: bool,
    /// Cantidad total devuelta en milésimas (sin truncar fracciones).
    pub total_milli: i64,
    /// Motivo.
    pub motivo: String,
}

fn prorratear_i64(total: i64, parte: i64, base: i64) -> i64 {
    if base <= 0 || total <= 0 || parte <= 0 {
        return 0;
    }
    let num = i128::from(total) * i128::from(parte);
    let den = i128::from(base);
    i64::try_from((num + den / 2) / den).unwrap_or(total)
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
    let Some((cliente_id, subtotal_venta, iva_venta, total_venta, anulada)) = venta else {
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

    let medio = medios_pago::obtener_medio_por_codigo(&tx, &entrada.medio_pago_codigo)?
        .filter(|m| m.activo)
        .ok_or_else(|| {
            ErrorMostrador::Validacion("El medio de reembolso no está habilitado.".to_string())
        })?;
    if medio.requiere_cliente && cliente_id.is_none() {
        return Err(ErrorMostrador::Validacion(
            "No podés reembolsar a Cuenta Corriente una venta sin cliente asociado.".to_string(),
        ));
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
        sku: String,
        nombre: String,
        qty_milli: i64,
        bruto_centavos: i64,
        costo_centavos: i64,
    }

    let mut lineas_dev = Vec::new();
    let mut bruto_total = 0_i64;
    let mut costo_total = 0_i64;
    let mut milli_total = 0_i64;

    for it in &entrada.items {
        if it.cantidad_milli <= 0 {
            return Err(ErrorMostrador::Validacion(
                "La cantidad a devolver debe ser mayor a cero.".to_string(),
            ));
        }
        let fila_vi: Option<(Option<i64>, String, String, i64, i64, i64)> = tx
            .query_row(
                "SELECT producto_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos
                 FROM venta_items
                 WHERE id = ?1 AND venta_id = ?2",
                params![it.venta_item_id, entrada.venta_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .optional()?;
        let Some((pid, sku, nombre, qty_vendida, precio_u, costo_u)) = fila_vi else {
            return Err(ErrorMostrador::NoEncontrado(format!(
                "Línea de venta #{}",
                it.venta_item_id
            )));
        };
        let qty_ya_dev: i64 = tx.query_row(
            "SELECT COALESCE(SUM(cantidad_milli), 0) FROM devolucion_items WHERE venta_item_id = ?1",
            [it.venta_item_id],
            |r| r.get(0),
        )?;
        let disponible = qty_vendida.saturating_sub(qty_ya_dev);
        if it.cantidad_milli > disponible {
            return Err(ErrorMostrador::Validacion(format!(
                "Cantidad a devolver excede lo disponible para '{nombre}'."
            )));
        }

        let bruto_linea = calcular_total_linea(Centavos(precio_u), Milesimas(it.cantidad_milli))?.0;
        let costo_linea = calcular_total_linea(Centavos(costo_u), Milesimas(it.cantidad_milli))?.0;
        bruto_total = bruto_total.saturating_add(bruto_linea);
        costo_total = costo_total.saturating_add(costo_linea);
        milli_total = milli_total.saturating_add(it.cantidad_milli);

        lineas_dev.push(LineaDev {
            venta_item_id: it.venta_item_id,
            producto_id: pid,
            sku,
            nombre,
            qty_milli: it.cantidad_milli,
            bruto_centavos: bruto_linea,
            costo_centavos: costo_linea,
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
    let iva_dev = prorratear_i64(iva_venta, bruto_total, subtotal_venta);

    let turno_id = caja::obtener_turno_activo_id(&tx)?;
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
            if let Some(pid) = l.producto_id {
                let stk_opt: Option<(i64, i64)> = tx
                    .query_row(
                        "SELECT stock_milli, controla_stock FROM productos WHERE id = ?1",
                        [pid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                if let Some((stk, ctrl)) = stk_opt {
                    if ctrl != 0 {
                        let nuevo = stk.saturating_add(l.qty_milli);
                        tx.execute(
                            "UPDATE productos SET stock_milli = ?1, actualizado_en = ?2 WHERE id = ?3",
                            params![nuevo, ahora, pid],
                        )?;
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

    // Nota de crédito automática en cola outbox ARCA si la venta original está fiscalizada
    if let Ok(cfg_arca) = crate::arca::wsfe::obtener_config_arca(&tx) {
        if cfg_arca.habilitado && cfg_arca.emitir_nc_automatica {
            let tiene_factura: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM cola_arca WHERE venta_id = ?1 AND devolucion_id IS NULL",
                    [entrada.venta_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if tiene_factura > 0 {
                let _ = crate::arca::wsfe::encolar_nota_credito_devolucion(
                    &tx,
                    dev_id,
                    entrada.venta_id,
                );
            }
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

    Ok(DevolucionResumen {
        id: dev_id,
        fecha: ahora,
        venta_id: entrada.venta_id,
        turno_id,
        medio_pago_codigo: medio.codigo,
        medio_pago_nombre: medio.nombre,
        reembolso_centavos: reembolso,
        costo_centavos: costo_total,
        iva_centavos: iva_dev,
        repone_stock: entrada.repone_stock,
        total_milli: milli_total,
        motivo,
    })
}

/// Lista devoluciones registradas ordenadas de la más reciente a la más antigua.
pub fn listar_devoluciones(
    conn: &Connection,
    limite: Option<i64>,
) -> Result<Vec<DevolucionResumen>, ErrorMostrador> {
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
            costo_centavos: r.get(7)?,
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
