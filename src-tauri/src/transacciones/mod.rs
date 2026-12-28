//! Core transaccional ACID de Mostrador (Fase 2).
//!
//! Agrupa medios de pago dinámicos, carritos persistidos, caja con arqueo por billetes ARS,
//! clientes con cuenta corriente bidireccional, ventas N-mixtas, devoluciones prorrateadas
//! y presupuestos con vencimiento real.

pub mod caja;
pub mod carritos;
pub mod clientes;
pub mod devoluciones;
pub mod medios_pago;
pub mod presupuestos;
pub mod ventas;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;
    use crate::seguridad;

    fn crear_entorno() -> (BaseDatos, i64, i64) {
        let bd = BaseDatos::en_memoria().unwrap();
        let (prod_id, cli_id) = bd
            .con_conexion(|conn| {
                let actor = seguridad::resolver_sesion(conn, None)?;
                let _ = caja::abrir_turno(
                    conn,
                    &actor,
                    &caja::EntradaAbrirTurno {
                        fondo_inicial_centavos: 100_000, // $1.000
                        nota: "Turno test".to_string(),
                    },
                )?;
                conn.execute(
                    "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                     VALUES ('SKU-1', 'Café Test', 5_000, 10_000, 10_000, 1, '2026-12-27 10:00:00')",
                    [],
                )?;
                let pid = conn.last_insert_rowid();
                let cli = clientes::guardar_cliente(
                    conn,
                    &actor,
                    &clientes::EntradaCliente {
                        id: None,
                        nombre: "Panadería Test".to_string(),
                        documento: "20-11111111-2".to_string(),
                        condicion_iva: "responsable_inscripto".to_string(),
                        telefono: "11-5555-0100".to_string(),
                        email: "cli@test.com".to_string(),
                        direccion: "Calle 1".to_string(),
                        nota: String::new(),
                        limite_centavos: 50_000,
                    },
                )?;
                Ok((pid, cli.id))
            })
            .unwrap();
        (bd, prod_id, cli_id)
    }

    #[test]
    fn fin01_devolucion_efectivo_descuenta_una_sola_vez_en_caja() {
        let (bd, pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Venta de 2 u. x $100 = $200 en efectivo (esperado: $1000 + $200 = $1200)
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 2_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "efectivo".to_string(),
                        monto_centavos: 20_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 50_000,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    autorizado_por_supervisor: false,
                },
            )?;
            assert_eq!(v.vuelto_centavos, 30_000);

            // Devolución parcial de 1 u. ($100 en efectivo) → esperado DEBE ser $1.100 (NO $1.000!)
            let dev = devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v.items[0].id,
                        cantidad_milli: 1_000,
                    }],
                    medio_pago_codigo: "efectivo".to_string(),
                    repone_stock: true,
                    motivo: "Un paquete roto".to_string(),
                },
            )?;
            assert_eq!(dev.reembolso_centavos, 10_000);

            let turno = caja::obtener_turno_activo(conn, &actor)?.unwrap();
            assert_eq!(turno.esperado_centavos, Some(110_000));

            // FIN-02: No permite anular una venta que ya tiene devoluciones parciales
            assert!(ventas::anular_venta(conn, &actor, v.id, "intento").is_err());
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fin03_devolucion_prorratea_descuento_y_actualiza_cta_cte() {
        let (bd, pid, cid) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // 2 u. x $100 = $200 con 20% dto → total pagado $160 en Cuenta Corriente
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 2_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "fiado".to_string(),
                        monto_centavos: 16_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 2_000,
                    cliente_id: Some(cid),
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    autorizado_por_supervisor: false,
                },
            )?;
            assert_eq!(v.total_centavos, 16_000);

            // Al devolver 1 u., el reembolso prorrateado debe ser $80 (NO $100!)
            let dev = devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v.items[0].id,
                        cantidad_milli: 1_000,
                    }],
                    medio_pago_codigo: "fiado".to_string(),
                    repone_stock: true,
                    motivo: "Devolución parcial con descuento".to_string(),
                },
            )?;
            assert_eq!(dev.reembolso_centavos, 8_000);

            let libro = clientes::obtener_libro_cliente(conn, cid)?;
            assert_eq!(libro.cliente.saldo_centavos, 8_000);
            assert_eq!(
                libro.movimientos.last().unwrap().saldo_corrido_centavos,
                8_000
            );
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn pago_mixto_vuelto_y_arqueo_por_billetes() {
        let (bd, pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Venta de $200: $120 efectivo + $80 QR, abonado $200 efectivo → vuelto $80
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 2_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![
                        ventas::EntradaPagoVenta {
                            medio_pago_codigo: "efectivo".to_string(),
                            monto_centavos: 12_000,
                            cuotas: 1,
                            referencia: String::new(),
                        },
                        ventas::EntradaPagoVenta {
                            medio_pago_codigo: "qr".to_string(),
                            monto_centavos: 8_000,
                            cuotas: 1,
                            referencia: "MP-123".to_string(),
                        },
                    ],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 20_000,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    autorizado_por_supervisor: false,
                },
            )?;
            assert_eq!(v.vuelto_centavos, 8_000);

            // Cierre por billetes: $1.000 (1) + $100 (1) + $20 (1) = $1.120 exactos
            let cerrado = caja::cerrar_turno(
                conn,
                &actor,
                &caja::EntradaCerrarTurno {
                    contado_centavos: None,
                    denominaciones: vec![
                        caja::ConteoDenominacion {
                            valor_centavos: 100_000,
                            cantidad: 1,
                        },
                        caja::ConteoDenominacion {
                            valor_centavos: 10_000,
                            cantidad: 1,
                        },
                        caja::ConteoDenominacion {
                            valor_centavos: 2_000,
                            cantidad: 1,
                        },
                    ],
                    nota_cierre: "Cierre exacto".to_string(),
                },
            )?;
            assert!(!cerrado.abierto);
            assert_eq!(cerrado.esperado_centavos, Some(112_000));
            assert_eq!(cerrado.contado_centavos, 112_000);
            assert_eq!(cerrado.diferencia_centavos, Some(0));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fin08_anulacion_cobro_por_id_no_colisiona_y_soporta_sena() {
        let (bd, _, cid) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Seña de $500 deja saldo en -$500 (a favor del cliente)
            let lib1 = clientes::registrar_pago_cliente(
                conn,
                &actor,
                &clientes::EntradaPagoCliente {
                    cliente_id: cid,
                    monto_centavos: 50_000,
                    medio_pago_codigo: "efectivo".to_string(),
                    tipo: "sena".to_string(),
                    nota: "Seña 1".to_string(),
                },
            )?;
            assert_eq!(lib1.cliente.saldo_centavos, -50_000);
            let mov1_id = lib1.movimientos[0].id;

            // Otra seña idéntica en el mismo minuto
            let lib2 = clientes::registrar_pago_cliente(
                conn,
                &actor,
                &clientes::EntradaPagoCliente {
                    cliente_id: cid,
                    monto_centavos: 50_000,
                    medio_pago_codigo: "efectivo".to_string(),
                    tipo: "sena".to_string(),
                    nota: "Seña 2".to_string(),
                },
            )?;
            assert_eq!(lib2.cliente.saldo_centavos, -100_000);

            // Anular solo la primera por ID exacto
            let lib3 = clientes::anular_pago_cliente(conn, &actor, mov1_id)?;
            assert_eq!(lib3.cliente.saldo_centavos, -50_000);

            let turno = caja::obtener_turno_activo(conn, &actor)?.unwrap();
            // Fondo $1000 + Seña 2 $500 = $1500 (Seña 1 quedó anulada)
            assert_eq!(turno.esperado_centavos, Some(150_000));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fin09_presupuestos_y_carritos_persistidos() {
        let (bd, pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            let det = presupuestos::guardar_presupuesto(
                conn,
                &actor,
                &presupuestos::EntradaPresupuesto {
                    id: None,
                    valido_dias: 7,
                    cliente_id: None,
                    descuento_bps: 0,
                    nota: "Cotización".to_string(),
                    items: vec![presupuestos::PresupuestoItem {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        total_linea_centavos: 10_000,
                    }],
                },
            )?;
            assert_eq!(det.resumen.dias_restantes, Some(7));
            assert!(!det.resumen.vencido);

            let carrito =
                presupuestos::preparar_conversion_presupuesto(conn, det.resumen.id, true, false)?;
            assert_eq!(carrito.presupuesto_origen_id, Some(det.resumen.id));
            carritos::guardar_carrito_activo(conn, "caja-1", &carrito)?;
            let loaded = carritos::obtener_carrito_y_esperas(conn, "caja-1")?;
            assert_eq!(loaded.activo.lineas.len(), 1);
            Ok(())
        })
        .unwrap();
    }
}
