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
                let _turno = caja::abrir_turno(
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
            // Este test evalúa FIN-01 sin ajuste porcentual en efectivo ($200 neto exacto).
            conn.execute(
                "UPDATE medios_pago SET ajuste_bps = 0 WHERE codigo = 'efectivo'",
                [],
            )?;
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Venta de 2 u. x $100 = $200 en efectivo (esperado: $1000 + $200 = $1200)
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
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
                    token_autorizacion: None,
                    lista_precio_id: None,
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
                        variante_id: None,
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
                    token_autorizacion: None,
                    lista_precio_id: None,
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
            // Este test evalúa pago mixto y arqueo sin ajuste porcentual en efectivo ($120 + $80 = $200).
            conn.execute(
                "UPDATE medios_pago SET ajuste_bps = 0 WHERE codigo = 'efectivo'",
                [],
            )?;
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Venta de $200: $120 efectivo + $80 QR, abonado $200 efectivo → vuelto $80
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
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
                    token_autorizacion: None,
                    lista_precio_id: None,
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
                    token_autorizacion: None,
                    items: vec![presupuestos::PresupuestoItem {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: Some(5_000),
                        alicuota_iva_bps: 2100,
                        total_linea_centavos: 10_000,
                    }],
                },
            )?;
            assert_eq!(det.resumen.dias_restantes, Some(7));
            assert!(!det.resumen.vencido);

            let carrito = presupuestos::preparar_conversion_presupuesto(
                conn,
                &actor,
                det.resumen.id,
                true,
                false,
            )?;
            assert_eq!(carrito.presupuesto_origen_id, Some(det.resumen.id));
            carritos::guardar_carrito_activo(conn, "caja-1", &carrito)?;
            let loaded = carritos::obtener_carrito_y_esperas(conn, "caja-1")?;
            assert_eq!(loaded.activo.lineas.len(), 1);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fase7_blindaje_pagos_devoluciones_ciego_combos_y_ley25326() {
        let (bd, pid, cid) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;

            // BE-05: rechaza pago insuficiente ($1 por venta de $200)
            let err_pago = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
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
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 100,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            );
            assert!(err_pago.is_err());

            // BE-12: ajuste_pago_total exacto sobre base neta ($200 con -5% efectivo = $190, ajuste = -$10)
            let v_ef = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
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
                        monto_centavos: 19_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            )?;
            assert_eq!(v_ef.ajuste_pago_centavos, -1_000);
            assert_eq!(v_ef.abonado_centavos, 19_000);

            // BE-10: rechaza devolver cantidad total mayor al repetir mismo venta_item_id
            let err_dup = devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v_ef.id,
                    items: vec![
                        devoluciones::EntradaItemDevolucion {
                            venta_item_id: v_ef.items[0].id,
                            cantidad_milli: 1_500,
                        },
                        devoluciones::EntradaItemDevolucion {
                            venta_item_id: v_ef.items[0].id,
                            cantidad_milli: 1_500,
                        },
                    ],
                    medio_pago_codigo: "efectivo".to_string(),
                    repone_stock: true,
                    motivo: "Intento doble".to_string(),
                },
            );
            assert!(err_dup.is_err());

            // Ley 25.326: exportar y anonimizar cliente preservando ventas/saldo
            let exp = clientes::exportar_datos_cliente(conn, &actor, cid)?;
            assert_eq!(exp.cliente.id, cid);
            assert!(exp.exportado_en.ends_with("-03:00"));
            let anon = clientes::anonimizar_cliente(conn, &actor, cid, "Solicitud titular")?;
            assert!(anon.anonimizado);
            assert!(anon.documento.is_empty());
            assert!(anon.email.is_empty());
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fase7_combos_variantes_lotes_fefo_listas_y_promos_en_venta() {
        let (bd, _pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Componente base con 2 lotes (uno vencido y uno vigente)
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('COMP-1', 'Gaseosa 500', 1_000, 2_000, 10_000, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let comp_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'VENCIDO', '2020-01-01', 5_000)",
                [comp_id],
            )?;
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'FEFO-1', '2027-02-01', 3_000)",
                [comp_id],
            )?;
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'FEFO-2', '2027-08-01', 4_000)",
                [comp_id],
            )?;
            // Combo que consume 2 unidades del componente
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, es_combo, actualizado_en)
                 VALUES ('COMBO-2X', 'Pack 2 Gaseosas', 2_000, 3_600, 0, 1, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let combo_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, 2_000)",
                rusqlite::params![combo_id, comp_id],
            )?;
            // Lista mayorista (-15%) y venta de componente descontando FEFO vigente
            let may_id: i64 = conn.query_row(
                "SELECT id FROM listas_precios WHERE codigo = 'mayorista'",
                [],
                |r| r.get(0),
            )?;
            // Precio mayorista COMP-1: 2000 * 0.85 = 1700 x 2 = 3400
            let _v1 = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(comp_id),
                        variante_id: None,
                        sku: "COMP-1".to_string(),
                        nombre: "Gaseosa 500".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 2_000,
                        precio_unit_centavos: 1_700,
                        costo_unit_centavos: 1_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 3_400,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: Some(may_id),
                },
            )?;
            // Lote vencido intacto (5000), FEFO-1 pasó de 3000 a 1000
            let l_venc: i64 = conn.query_row(
                "SELECT cantidad_milli FROM producto_lotes WHERE lote = 'VENCIDO'",
                [],
                |r| r.get(0),
            )?;
            let l_fefo1: i64 = conn.query_row(
                "SELECT cantidad_milli FROM producto_lotes WHERE lote = 'FEFO-1'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(l_venc, 5_000);
            assert_eq!(l_fefo1, 1_000);

            // Vender 1 combo descuenta 2 unidades de COMP-1 (10000 - 2000 - 2000 = 6000)
            let v_combo = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(combo_id),
                        variante_id: None,
                        sku: "COMBO-2X".to_string(),
                        nombre: "Pack 2 Gaseosas".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 3_600,
                        costo_unit_centavos: 2_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 3_600,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            )?;
            let stk_comp: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [comp_id],
                |r| r.get(0),
            )?;
            assert_eq!(stk_comp, 6_000);

            // Anular el combo repone las 2 unidades al componente (6000 -> 8000)
            let _an = ventas::anular_venta(conn, &actor, v_combo.id, "Error")?;
            let stk_comp_post: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [comp_id],
                |r| r.get(0),
            )?;
            assert_eq!(stk_comp_post, 8_000);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn fase7_arqueo_ciego_real_oculta_componentes_al_cajero() {
        let (bd, pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let admin = seguridad::resolver_sesion(conn, None)?;
            let admin_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |r| {
                    r.get(0)
                })?;
            let cajero_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                    r.get(0)
                })?;
            let admin_id: i64 = conn.query_row(
                "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
                [],
                |r| r.get(0),
            )?;
            seguridad::guardar_usuario(
                conn,
                &admin,
                &seguridad::EntradaUsuario {
                    id: Some(admin_id),
                    nombre: "Mostrador".to_string(),
                    rol_id: admin_rol,
                    pin: Some("123456".to_string()),
                    activo: true,
                },
            )?;
            seguridad::guardar_usuario(
                conn,
                &admin,
                &seguridad::EntradaUsuario {
                    id: None,
                    nombre: "CajeroCiego".to_string(),
                    rol_id: cajero_rol,
                    pin: Some("5555".to_string()),
                    activo: true,
                },
            )?;
            conn.execute(
                "UPDATE configuracion SET valor = '1' WHERE clave = 'arqueo_ciego'",
                [],
            )?;
            seguridad::actualizar_config_seguridad(
                conn,
                &admin,
                &seguridad::ConfigSeguridad {
                    seguridad_activa: true,
                    sesion_ttl_min: 60,
                    max_intentos_login: 5,
                    bloqueo_login_min: 5,
                },
            )?;
            let cajero = seguridad::iniciar_sesion(conn, "CajeroCiego", "5555")?.sesion;
            let _venta = ventas::confirmar_venta(
                conn,
                &cajero,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "efectivo".to_string(),
                        monto_centavos: 9_500,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            )?;
            let t = caja::obtener_turno_activo(conn, &cajero)?.unwrap();
            assert_eq!(t.esperado_centavos, None);
            assert_eq!(t.totales.ventas_efectivo_centavos, None);
            assert_eq!(t.totales.ingresos_centavos, None);
            assert_eq!(t.totales.cobros_fiado_centavos, None);
            assert_eq!(t.totales.egresos_centavos, None);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn confirmar_venta_rechaza_lineas_duplicadas_que_superan_stock() {
        let (bd, pid, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Stock disponible: 10 u. Dos líneas de 6 u. + 5 u. = 11 u. deben rechazarse.
            let res = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![
                        ventas::EntradaItemVenta {
                            producto_id: Some(pid),
                            variante_id: None,
                            sku: "SKU-1".to_string(),
                            nombre: "Café Test".to_string(),
                            variante: String::new(),
                            unidad: "u.".to_string(),
                            cantidad_milli: 6_000,
                            precio_unit_centavos: 10_000,
                            costo_unit_centavos: 5_000,
                            alicuota_iva_bps: 2100,
                            nota: String::new(),
                        },
                        ventas::EntradaItemVenta {
                            producto_id: Some(pid),
                            variante_id: None,
                            sku: "SKU-1".to_string(),
                            nombre: "Café Test".to_string(),
                            variante: String::new(),
                            unidad: "u.".to_string(),
                            cantidad_milli: 5_000,
                            precio_unit_centavos: 10_000,
                            costo_unit_centavos: 5_000,
                            alicuota_iva_bps: 2100,
                            nota: String::new(),
                        },
                    ],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "efectivo".to_string(),
                        monto_centavos: 110_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 110_000,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            );
            let err = match res {
                Ok(_) => {
                    return Err(crate::error::ErrorMostrador::Validacion(
                        "Debía rechazar la suma acumulada > stock".to_string(),
                    ));
                }
                Err(e) => e,
            };
            assert!(
                err.to_string().contains("Stock insuficiente"),
                "Error inesperado: {err}"
            );

            let stock_actual: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [pid],
                |r| r.get(0),
            )?;
            assert_eq!(stock_actual, 10_000);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn listar_productos_pos_filtra_categoria_y_oculta_sin_stock() {
        let (bd, pid_con_stock, _) = crear_entorno();
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            conn.execute(
                "INSERT INTO categorias (nombre, color, orden, activa) VALUES ('Bebidas', '#1d4ed8', 1, 1)",
                [],
            )?;
            let cat_bebidas = conn.last_insert_rowid();
            conn.execute(
                "UPDATE productos SET categoria_id = ?1 WHERE id = ?2",
                [cat_bebidas, pid_con_stock],
            )?;
            conn.execute(
                "INSERT INTO productos (sku, nombre, categoria_id, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('SKU-0', 'Agua Sin Stock', ?1, 500, 1000, 0, 1, '2026-12-27 10:00:00')",
                [cat_bebidas],
            )?;
            let visibles = ventas::listar_productos_pos(
                conn,
                &actor,
                None,
                Some(50),
                Some(cat_bebidas),
                Some(true),
            )?;
            assert_eq!(visibles.len(), 1);
            assert_eq!(visibles[0].sku, "SKU-1");
            assert_eq!(visibles[0].categoria_id, Some(cat_bebidas));

            let todos = ventas::listar_productos_pos(
                conn,
                &actor,
                None,
                Some(50),
                Some(cat_bebidas),
                Some(false),
            )?;
            assert_eq!(todos.len(), 2);
            Ok(())
        })
        .unwrap();
    }
}
