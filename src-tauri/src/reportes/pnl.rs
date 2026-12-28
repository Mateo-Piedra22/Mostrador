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
    /// Ventas netas (`ventas_brutas - devoluciones`).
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
    let ini_ts = format!("{d_ini} 00:00:00");
    let fin_ts = format!("{d_fin} 23:59:59");

    let (cantidad_ventas, ventas_brutas_centavos, cmv_bruto_centavos): (i64, i64, i64) = conn
        .query_row(
        "SELECT COUNT(*), COALESCE(SUM(total_centavos), 0), COALESCE(SUM(costo_total_centavos), 0)
             FROM ventas
             WHERE anulada = 0 AND fecha >= ?1 AND fecha <= ?2",
        params![ini_ts, fin_ts],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    // BED-013: solo restituir al CMV el costo de devoluciones que efectivamente reponen stock.
    let (devoluciones_centavos, cmv_devuelto_centavos): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(reembolso_centavos), 0),
                COALESCE(SUM(CASE WHEN repone_stock = 1 THEN costo_centavos ELSE 0 END), 0)
         FROM devoluciones
         WHERE fecha >= ?1 AND fecha <= ?2",
        params![ini_ts, fin_ts],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    // Excluye compras, pagos a proveedores y retiros de socio/caja fuerte (BE-26).
    let gastos_operativos_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(ABS(monto_centavos)), 0)
         FROM movimientos_caja
         WHERE anulado = 0 AND tipo = 'egreso'
           AND referencia_tipo NOT IN ('compra', 'pago_proveedor')
           AND fecha >= ?1 AND fecha <= ?2",
        params![ini_ts, fin_ts],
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
         WHERE v.anulada = 0 AND v.fecha >= ?1 AND v.fecha <= ?2
         GROUP BY vp.medio_pago_codigo
         ORDER BY SUM(vp.monto_centavos) DESC",
    )?;
    let medios_pago = stmt_mp
        .query_map(params![ini_ts, fin_ts], |r| {
            Ok(ResumenMedioPago {
                medio_pago_codigo: r.get(0)?,
                cantidad_pagos: r.get(1)?,
                total_centavos: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Total real sin LIMIT para no distorsionar clasificación ABC (BE-26).
    let total_abc: i64 = conn.query_row(
        "SELECT COALESCE(SUM(vi.total_linea_centavos), 0)
         FROM venta_items vi
         JOIN ventas v ON v.id = vi.venta_id
         WHERE v.anulada = 0 AND v.fecha >= ?1 AND v.fecha <= ?2",
        params![ini_ts, fin_ts],
        |r| r.get(0),
    )?;

    let mut stmt_abc = conn.prepare(
        "SELECT vi.sku, vi.nombre, COALESCE(SUM(vi.cantidad_milli), 0), COALESCE(SUM(vi.total_linea_centavos), 0)
         FROM venta_items vi
         JOIN ventas v ON v.id = vi.venta_id
         WHERE v.anulada = 0 AND v.fecha >= ?1 AND v.fecha <= ?2
         GROUP BY vi.sku, vi.nombre
         ORDER BY SUM(vi.total_linea_centavos) DESC
         LIMIT 100",
    )?;
    let crudos = stmt_abc
        .query_map(params![ini_ts, fin_ts], |r| {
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
