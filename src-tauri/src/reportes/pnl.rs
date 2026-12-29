//! Reporte unificado de Resultados (P&L real), ranking ABC y alertas de inventario.

use chrono::Duration;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Desglose de facturación por medio de pago.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResumenMedioPago {
    /// Código del medio de pago.
    pub medio_pago_codigo: String,
    /// Cantidad de pagos registrados.
    pub cantidad_pagos: i64,
    /// Importe acumulado en centavos.
    pub total_centavos: i64,
}

/// Fila del ranking ABC / rotación de productos.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoRankingAbc {
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Unidades vendidas en milésimas.
    pub cantidad_milli: i64,
    /// Facturación total en centavos.
    pub facturacion_centavos: i64,
    /// Participación sobre el total en basis points.
    pub participacion_bps: i64,
    /// Clasificación ABC (`A`, `B` o `C`).
    pub clase_abc: String,
}

/// Alerta operativa de stock mínimo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertaBajoStock {
    /// ID de producto.
    pub producto_id: i64,
    /// SKU.
    pub sku: String,
    /// Nombre.
    pub nombre: String,
    /// Stock actual en milésimas.
    pub stock_milli: i64,
    /// Stock mínimo en milésimas.
    pub stock_min_milli: i64,
}

/// Alerta operativa de lote vencido o próximo a vencer (30 días).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertaVencimiento {
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Número de lote.
    pub lote: String,
    /// Fecha de vencimiento `YYYY-MM-DD`.
    pub vence_el: String,
    /// Cantidad en milésimas.
    pub cantidad_milli: i64,
}

/// Estado de resultados (P&L real) exacto en centavos para un rango de fechas.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportePnl {
    /// Fecha inicial aplicada (`YYYY-MM-DD`).
    pub desde: String,
    /// Fecha final aplicada (`YYYY-MM-DD`).
    pub hasta: String,
    /// Cantidad de ventas no anuladas.
    pub cantidad_ventas: i64,
    /// Facturación bruta antes de devoluciones en centavos.
    pub ventas_brutas_centavos: i64,
    /// Devoluciones del período en centavos.
    pub devoluciones_centavos: i64,
    /// Ventas netas con IVA incluido (`ventas_brutas - devoluciones`); es una cifra de gestión
    /// y no la base imponible neta de IVA.
    pub ventas_netas_centavos: i64,
    /// Ticket promedio sobre ventas brutas.
    pub ticket_promedio_centavos: i64,
    /// Costo de mercadería vendida bruto.
    pub cmv_bruto_centavos: i64,
    /// Costo recuperado por devoluciones.
    pub cmv_devuelto_centavos: i64,
    /// CMV neto (`cmv_bruto - cmv_devuelto`).
    pub cmv_neto_centavos: i64,
    /// Utilidad bruta (`ventas_netas - cmv_neto`).
    pub utilidad_bruta_centavos: i64,
    /// Gastos operativos de caja (excluye compras y pagos a proveedores para no duplicar CMV).
    pub gastos_operativos_centavos: i64,
    /// Resultado neto (`utilidad_bruta - gastos_operativos`).
    pub resultado_neto_centavos: i64,
    /// Margen bruto en basis points sobre ventas netas.
    pub margen_bruto_bps: i64,
    /// Margen neto en basis points sobre ventas netas.
    pub margen_neto_bps: i64,
    /// Valorización del inventario activo a costo.
    pub inventario_costo_centavos: i64,
    /// Valorización del inventario activo a precio de venta.
    pub inventario_venta_centavos: i64,
    /// Desglose por medio de pago.
    pub medios_pago: Vec<ResumenMedioPago>,
    /// Ranking ABC de productos.
    pub ranking_abc: Vec<ProductoRankingAbc>,
    /// Productos bajo stock mínimo.
    pub alertas_stock: Vec<AlertaBajoStock>,
    /// Lotes vencidos o próximos a vencer en 30 días.
    pub alertas_vencimiento: Vec<AlertaVencimiento>,
}

fn calcular_bps(numerador: i64, denominador: i64) -> i64 {
    if denominador <= 0 {
        return 0;
    }
    let neg = numerador < 0;
    let num = i128::from(numerador.unsigned_abs()) * 10_000;
    let den = i128::from(denominador);
    let res = crate::core::dinero::div_redondear_half_up_i128(num, den).unwrap_or(0);
    let val = i64::try_from(res).unwrap_or(0);
    if neg {
        -val
    } else {
        val
    }
}

/// Genera el reporte P&L real y métricas operativas para `[desde, hasta]`.
pub fn generar_reporte_pnl(
    conn: &Connection,
    desde: &str,
    hasta: &str,
) -> Result<ReportePnl, ErrorMostrador> {
    let hoy = crate::core::fecha::hoy_ar_naive();
    let d_ini = if desde.trim().is_empty() {
        hoy.format("%Y-%m-01").to_string()
    } else {
        desde.trim().chars().take(10).collect()
    };
    let d_fin = if hasta.trim().is_empty() {
        hoy.format("%Y-%m-%d").to_string()
    } else {
        hasta.trim().chars().take(10).collect()
    };
    // Comparación por prefijo YYYY-MM-DD: compatible con 'YYYY-MM-DD HH:MM:SS' e ISO 8601 con 'T'.
    let (cantidad_ventas, ventas_brutas_centavos, cmv_bruto_centavos): (i64, i64, i64) = conn
        .query_row(
        "SELECT COUNT(*), COALESCE(SUM(total_centavos), 0), COALESCE(SUM(costo_total_centavos), 0)
             FROM ventas
             WHERE anulada = 0
               AND substr(fecha, 1, 10) >= ?1 AND substr(fecha, 1, 10) <= ?2",
        params![d_ini, d_fin],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    // BED-013: solo restituir al CMV el costo de devoluciones que efectivamente reponen stock.
    let (devoluciones_centavos, cmv_devuelto_centavos): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(reembolso_centavos), 0),
                COALESCE(SUM(CASE WHEN repone_stock = 1 THEN costo_centavos ELSE 0 END), 0)
         FROM devoluciones
         WHERE substr(fecha, 1, 10) >= ?1 AND substr(fecha, 1, 10) <= ?2",
        params![d_ini, d_fin],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    // Excluye compras, pagos a proveedores y retiros de socio/caja fuerte (BE-26).
    let gastos_operativos_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(ABS(monto_centavos)), 0)
         FROM movimientos_caja
         WHERE anulado = 0 AND tipo = 'egreso'
           AND referencia_tipo NOT IN ('compra', 'pago_proveedor')
           AND substr(fecha, 1, 10) >= ?1 AND substr(fecha, 1, 10) <= ?2",
        params![d_ini, d_fin],
        |r| r.get(0),
    )?;

    let ventas_netas_centavos = ventas_brutas_centavos - devoluciones_centavos;
    let cmv_neto_centavos = cmv_bruto_centavos - cmv_devuelto_centavos;
    let utilidad_bruta_centavos = ventas_netas_centavos - cmv_neto_centavos;
    let resultado_neto_centavos = utilidad_bruta_centavos - gastos_operativos_centavos;
    let ticket_promedio_centavos = if cantidad_ventas > 0 {
        let den = i128::from(cantidad_ventas);
        let num = i128::from(ventas_brutas_centavos.unsigned_abs());
        let res = crate::core::dinero::div_redondear_half_up_i128(num, den).unwrap_or(0);
        let mag = i64::try_from(res).unwrap_or(0);
        if ventas_brutas_centavos < 0 {
            -mag
        } else {
            mag
        }
    } else {
        0
    };
    let margen_bruto_bps = calcular_bps(utilidad_bruta_centavos, ventas_netas_centavos);
    let margen_neto_bps = calcular_bps(resultado_neto_centavos, ventas_netas_centavos);

    // Valorización en Rust con i128 half-up para evitar INTEGER overflow en SQLite (BE-26).
    let mut stmt_inv = conn.prepare(
        "SELECT stock_milli, costo_centavos, precio_centavos
         FROM productos
         WHERE activo = 1 AND controla_stock = 1 AND stock_milli > 0",
    )?;
    let filas_inv = stmt_inv.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    let mut inv_costo_i128 = 0_i128;
    let mut inv_venta_i128 = 0_i128;
    for f in filas_inv {
        let (stk, costo, precio) = f?;
        inv_costo_i128 += crate::core::dinero::div_redondear_half_up_i128(
            i128::from(stk) * i128::from(costo.max(0)),
            1000,
        )?;
        inv_venta_i128 += crate::core::dinero::div_redondear_half_up_i128(
            i128::from(stk) * i128::from(precio.max(0)),
            1000,
        )?;
    }
    let inventario_costo_centavos = i64::try_from(inv_costo_i128).unwrap_or(i64::MAX);
    let inventario_venta_centavos = i64::try_from(inv_venta_i128).unwrap_or(i64::MAX);

    let mut stmt_mp = conn.prepare(
        "SELECT vp.medio_pago_codigo, COUNT(*), COALESCE(SUM(vp.monto_centavos), 0)
         FROM venta_pagos vp
         JOIN ventas v ON v.id = vp.venta_id
         WHERE v.anulada = 0
           AND substr(v.fecha, 1, 10) >= ?1 AND substr(v.fecha, 1, 10) <= ?2
         GROUP BY vp.medio_pago_codigo
         ORDER BY SUM(vp.monto_centavos) DESC",
    )?;
    let medios_pago = stmt_mp
        .query_map(params![d_ini, d_fin], |r| {
            Ok(ResumenMedioPago {
                medio_pago_codigo: r.get(0)?,
                cantidad_pagos: r.get(1)?,
                total_centavos: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Ranking ABC neto (descontando devoluciones del período) y total real sin LIMIT (BE-26).
    let total_abc: i64 = conn.query_row(
        "WITH movimientos AS (
             SELECT vi.sku AS sku, vi.nombre AS nombre, vi.total_linea_centavos AS fact
             FROM venta_items vi
             JOIN ventas v ON v.id = vi.venta_id
             WHERE v.anulada = 0
               AND substr(v.fecha, 1, 10) >= ?1 AND substr(v.fecha, 1, 10) <= ?2
             UNION ALL
             SELECT di.sku AS sku, di.nombre AS nombre, -di.monto_centavos AS fact
             FROM devolucion_items di
             JOIN devoluciones d ON d.id = di.devolucion_id
             WHERE substr(d.fecha, 1, 10) >= ?1 AND substr(d.fecha, 1, 10) <= ?2
         ),
         neto AS (
             SELECT SUM(fact) AS fact_neta FROM movimientos GROUP BY sku, nombre HAVING SUM(fact) > 0
         )
         SELECT COALESCE(SUM(fact_neta), 0) FROM neto",
        params![d_ini, d_fin],
        |r| r.get(0),
    )?;

    let mut stmt_abc = conn.prepare(
        "WITH movimientos AS (
             SELECT vi.sku AS sku, vi.nombre AS nombre,
                    vi.cantidad_milli AS cant, vi.total_linea_centavos AS fact
             FROM venta_items vi
             JOIN ventas v ON v.id = vi.venta_id
             WHERE v.anulada = 0
               AND substr(v.fecha, 1, 10) >= ?1 AND substr(v.fecha, 1, 10) <= ?2
             UNION ALL
             SELECT di.sku AS sku, di.nombre AS nombre,
                    -di.cantidad_milli AS cant, -di.monto_centavos AS fact
             FROM devolucion_items di
             JOIN devoluciones d ON d.id = di.devolucion_id
             WHERE substr(d.fecha, 1, 10) >= ?1 AND substr(d.fecha, 1, 10) <= ?2
         )
         SELECT sku, nombre, COALESCE(SUM(cant), 0) AS cant_neta, COALESCE(SUM(fact), 0) AS fact_neta
         FROM movimientos
         GROUP BY sku, nombre
         HAVING SUM(fact) > 0
         ORDER BY fact_neta DESC",
    )?;
    let crudos = stmt_abc
        .query_map(params![d_ini, d_fin], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut acum = 0_i64;
    let mut ranking_abc = Vec::with_capacity(crudos.len());
    for (sku, nombre, cant, fact) in crudos {
        let part_bps = calcular_bps(fact, total_abc);
        let antes_bps = calcular_bps(acum, total_abc);
        let clase_abc = if antes_bps < 8_000 {
            "A"
        } else if antes_bps < 9_500 {
            "B"
        } else {
            "C"
        };
        acum += fact;
        ranking_abc.push(ProductoRankingAbc {
            sku,
            nombre,
            cantidad_milli: cant,
            facturacion_centavos: fact,
            participacion_bps: part_bps,
            clase_abc: clase_abc.to_string(),
        });
    }

    let mut stmt_stk = conn.prepare(
        "SELECT id, sku, nombre, stock_milli, stock_min_milli
         FROM productos
         WHERE activo = 1 AND controla_stock = 1 AND stock_milli <= stock_min_milli
         ORDER BY stock_milli ASC
         LIMIT 50",
    )?;
    let alertas_stock = stmt_stk
        .query_map([], |r| {
            Ok(AlertaBajoStock {
                producto_id: r.get(0)?,
                sku: r.get(1)?,
                nombre: r.get(2)?,
                stock_milli: r.get(3)?,
                stock_min_milli: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let limite_vto = (hoy + Duration::days(30)).format("%Y-%m-%d").to_string();
    let mut stmt_lote = conn.prepare(
        "SELECT p.sku, p.nombre, l.lote, l.vence_el, l.cantidad_milli
         FROM producto_lotes l
         JOIN productos p ON p.id = l.producto_id
         WHERE p.activo = 1 AND l.cantidad_milli > 0
           AND TRIM(l.vence_el) <> '' AND l.vence_el <= ?1
         ORDER BY l.vence_el ASC
         LIMIT 50",
    )?;
    let alertas_vencimiento = stmt_lote
        .query_map([limite_vto], |r| {
            Ok(AlertaVencimiento {
                sku: r.get(0)?,
                nombre: r.get(1)?,
                lote: r.get(2)?,
                vence_el: r.get(3)?,
                cantidad_milli: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(ReportePnl {
        desde: d_ini,
        hasta: d_fin,
        cantidad_ventas,
        ventas_brutas_centavos,
        devoluciones_centavos,
        ventas_netas_centavos,
        ticket_promedio_centavos,
        cmv_bruto_centavos,
        cmv_devuelto_centavos,
        cmv_neto_centavos,
        utilidad_bruta_centavos,
        gastos_operativos_centavos,
        resultado_neto_centavos,
        margen_bruto_bps,
        margen_neto_bps,
        inventario_costo_centavos,
        inventario_venta_centavos,
        medios_pago,
        ranking_abc,
        alertas_stock,
        alertas_vencimiento,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;

    #[test]
    fn pnl_soporta_iso_t_y_ranking_abc_neto_descuenta_devoluciones() -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            // Venta con separador 'T' (ISO 8601) y dos ítems.
            conn.execute(
                "INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos, anulada)
                 VALUES ('2026-12-28T18:45:10-03:00', 10000, 10000, 4000, 0)",
                [],
            )?;
            let vid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, total_linea_centavos)
                 VALUES (?1, 'SKU-A', 'Alfa', 1000, 7000, 2000, 7000)",
                [vid],
            )?;
            let vi_a = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, total_linea_centavos)
                 VALUES (?1, 'SKU-B', 'Beta', 1000, 3000, 2000, 3000)",
                [vid],
            )?;
            // Devolución parcial de SKU-A por 5000 (queda neto 2000 para A y 3000 para B).
            conn.execute(
                "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, iva_centavos, repone_stock, motivo)
                 VALUES ('2026-12-28T19:00:00-03:00', ?1, 'efectivo', 5000, 1000, 0, 1, 'Parcial')",
                [vid],
            )?;
            let did = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO devolucion_items (devolucion_id, venta_item_id, sku, nombre, cantidad_milli, monto_centavos, costo_centavos)
                 VALUES (?1, ?2, 'SKU-A', 'Alfa', 500, 5000, 1000)",
                params![did, vi_a],
            )?;

            let rep = generar_reporte_pnl(conn, "2026-12-28", "2026-12-28")?;
            assert_eq!(rep.cantidad_ventas, 1);
            assert_eq!(rep.ventas_brutas_centavos, 10_000);
            assert_eq!(rep.devoluciones_centavos, 5_000);
            assert_eq!(rep.ventas_netas_centavos, 5_000);
            // Ranking ABC neto: SKU-B (3000) lidera por sobre SKU-A (7000 - 5000 = 2000).
            assert_eq!(rep.ranking_abc.len(), 2);
            assert_eq!(rep.ranking_abc[0].sku, "SKU-B");
            assert_eq!(rep.ranking_abc[0].facturacion_centavos, 3_000);
            assert_eq!(rep.ranking_abc[1].sku, "SKU-A");
            assert_eq!(rep.ranking_abc[1].facturacion_centavos, 2_000);
            Ok(())
        })
    }
}
