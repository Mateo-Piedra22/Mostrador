//! Módulo de reportes financieros P&L, ranking ABC y respaldos comprimidos (Fase 4).

pub mod operacion;
pub mod pnl;
pub mod respaldos;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::pnl::generar_reporte_pnl;
    use super::respaldos::{crear_respaldo_comprimido, listar_respaldos};
    use crate::db::BaseDatos;

    #[test]
    fn calcula_pnl_y_clasificacion_abc_exacta() {
        let bd = BaseDatos::en_memoria().unwrap();
        let hoy = chrono::Local::now().format("%Y-%m-%d").to_string();
        let fecha_ts = format!("{hoy} 12:00:00");

        bd.con_conexion(|conn| {
            conn.execute(
                "INSERT INTO ventas (fecha, subtotal_centavos, total_centavos, costo_total_centavos, anulada)
                 VALUES (?1, 100000, 100000, 60000, 0)",
                [&fecha_ts],
            )?;
            let vid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, total_linea_centavos)
                 VALUES (?1, 'SKU-A', 'Producto Estrella', 1000, 85000, 50000, 85000)",
                [vid],
            )?;
            conn.execute(
                "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, total_linea_centavos)
                 VALUES (?1, 'SKU-B', 'Producto Secundario', 1000, 15000, 10000, 15000)",
                [vid],
            )?;
            conn.execute(
                "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos)
                 VALUES (?1, 'efectivo', 100000)",
                [vid],
            )?;
            conn.execute(
                "INSERT INTO devoluciones (fecha, venta_id, medio_pago_codigo, reembolso_centavos, costo_centavos, motivo)
                 VALUES (?1, ?2, 'efectivo', 10000, 6000, 'Falla')",
                rusqlite::params![&fecha_ts, vid],
            )?;
            conn.execute(
                "INSERT INTO cajas (nombre) VALUES ('Caja PNL')",
                [],
            )?;
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO turnos_caja (caja_id, abierto_en, abierto) VALUES (?1, ?2, 1)",
                rusqlite::params![cid, &fecha_ts],
            )?;
            let tid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo)
                 VALUES (?1, ?2, 'egreso', 'Artículos limpieza', 5000, 'gasto_operativo')",
                rusqlite::params![tid, &fecha_ts],
            )?;
            // BE-26: retiro no es gasto operativo; lote sin fecha no es vencimiento
            conn.execute(
                "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo)
                 VALUES (?1, ?2, 'retiro', 'Retiro socio', 20000, 'manual')",
                rusqlite::params![tid, &fecha_ts],
            )?;
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('SKU-LOTE', 'Sin fecha', 1000, 2000, 5000, 1, ?1)",
                [&fecha_ts],
            )?;
            let pid_l = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli) VALUES (?1, 'L0', '', 5000)",
                [pid_l],
            )?;
            Ok(())
        })
        .unwrap();

        let rep = bd
            .con_conexion(|conn| generar_reporte_pnl(conn, &hoy, &hoy))
            .unwrap();
        assert_eq!(rep.ventas_brutas_centavos, 100_000);
        assert_eq!(rep.devoluciones_centavos, 10_000);
        assert_eq!(rep.ventas_netas_centavos, 90_000);
        assert_eq!(rep.cmv_neto_centavos, 54_000);
        assert_eq!(rep.utilidad_bruta_centavos, 36_000);
        assert_eq!(rep.gastos_operativos_centavos, 5_000);
        assert_eq!(rep.resultado_neto_centavos, 31_000);
        assert_eq!(rep.ranking_abc[0].clase_abc, "A");
        assert_eq!(rep.ranking_abc[1].clase_abc, "B");
        assert!(rep.alertas_vencimiento.is_empty());
    }

    #[test]
    fn crea_y_lista_respaldo_gzip() {
        let bd = BaseDatos::en_memoria().unwrap();
        let dir = std::env::temp_dir().join(format!("mostrador_bkp_test_{}", std::process::id()));
        if dir.exists() {
            std::fs::remove_dir_all(&dir).unwrap();
        }
        std::fs::create_dir_all(&dir).unwrap();

        let arch = bd
            .con_conexion(|conn| crear_respaldo_comprimido(conn, &dir))
            .unwrap();
        assert!(arch.nombre.ends_with(".sqlite.gz"));
        assert!(arch.tamano_bytes > 0);

        let lista = listar_respaldos(&dir).unwrap();
        assert_eq!(lista.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
