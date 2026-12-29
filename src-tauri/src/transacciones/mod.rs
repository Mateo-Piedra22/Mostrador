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
mod tests {
    use super::*;
    use crate::db::BaseDatos;
    use crate::seguridad;

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    fn crear_entorno() -> Result<(BaseDatos, i64, i64), Box<dyn std::error::Error>> {
        let bd = BaseDatos::en_memoria()?;
        let (prod_id, cli_id) = bd.con_conexion(|conn| {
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
        })?;
        Ok((bd, prod_id, cli_id))
    }

    #[test]
    fn fin01_devolucion_efectivo_descuenta_una_sola_vez_en_caja() -> TestRes {
        let (bd, pid, _) = crear_entorno()?;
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
                    idempotency_key: None,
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
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "efectivo".to_string(),
                    repone_stock: true,
                    motivo: "Un paquete roto".to_string(),
                },
            )?;
            assert_eq!(dev.reembolso_centavos, 10_000);

            let turno = caja::obtener_turno_activo(conn, &actor)?.ok_or_else(|| {
                crate::error::ErrorMostrador::NoEncontrado("turno activo".to_string())
            })?;
            assert_eq!(turno.esperado_centavos, Some(110_000));

            // FIN-02: No permite anular una venta que ya tiene devoluciones parciales
            assert!(ventas::anular_venta(conn, &actor, v.id, "intento").is_err());
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn fin03_devolucion_prorratea_descuento_y_actualiza_cta_cte() -> TestRes {
        let (bd, pid, cid) = crear_entorno()?;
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
                    idempotency_key: None,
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
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "fiado".to_string(),
                    repone_stock: true,
                    motivo: "Devolución parcial con descuento".to_string(),
                },
            )?;
            assert_eq!(dev.reembolso_centavos, 8_000);

            let libro = clientes::obtener_libro_cliente(conn, cid)?;
            assert_eq!(libro.cliente.saldo_centavos, 8_000);
            let ultimo = libro.movimientos.last().ok_or_else(|| {
                crate::error::ErrorMostrador::NoEncontrado("movimientos".to_string())
            })?;
            assert_eq!(ultimo.saldo_corrido_centavos, 8_000);
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn pago_mixto_vuelto_y_arqueo_por_billetes() -> TestRes {
        let (bd, pid, _) = crear_entorno()?;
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
                    idempotency_key: None,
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
        })?;
        Ok(())
    }

    #[test]
    fn fin08_anulacion_cobro_por_id_no_colisiona_y_soporta_sena() -> TestRes {
        let (bd, _, cid) = crear_entorno()?;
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

            let turno = caja::obtener_turno_activo(conn, &actor)?.ok_or_else(|| {
                crate::error::ErrorMostrador::NoEncontrado("turno activo".to_string())
            })?;
            // Fondo $1000 + Seña 2 $500 = $1500 (Seña 1 quedó anulada)
            assert_eq!(turno.esperado_centavos, Some(150_000));
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn fin09_presupuestos_y_carritos_persistidos() -> TestRes {
        let (bd, pid, _) = crear_entorno()?;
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
        })?;
        Ok(())
    }

    #[test]
    fn fase7_blindaje_pagos_devoluciones_ciego_combos_y_ley25326() -> TestRes {
        let (bd, pid, cid) = crear_entorno()?;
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
                    idempotency_key: None,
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
                    idempotency_key: None,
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
                            series: Vec::new(),
                        },
                        devoluciones::EntradaItemDevolucion {
                            venta_item_id: v_ef.items[0].id,
                            cantidad_milli: 1_500,
                            series: Vec::new(),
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
        })?;
        Ok(())
    }

    #[test]
    fn fase7_combos_variantes_lotes_fefo_listas_y_promos_en_venta() -> TestRes {
        let (bd, _pid, _) = crear_entorno()?;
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
                    idempotency_key: None,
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
                    idempotency_key: None,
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
        })?;
        Ok(())
    }

    #[test]
    fn fase7_arqueo_ciego_real_oculta_componentes_al_cajero() -> TestRes {
        let (bd, pid, _) = crear_entorno()?;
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
                    idempotency_key: None,
                },
            )?;
            let t = caja::obtener_turno_activo(conn, &cajero)?.ok_or_else(|| {
                crate::error::ErrorMostrador::NoEncontrado("turno ciego".to_string())
            })?;
            assert_eq!(t.esperado_centavos, None);
            assert_eq!(t.totales.ventas_efectivo_centavos, None);
            assert_eq!(t.totales.ingresos_centavos, None);
            assert_eq!(t.totales.cobros_fiado_centavos, None);
            assert_eq!(t.totales.egresos_centavos, None);
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn confirmar_venta_rechaza_lineas_duplicadas_que_superan_stock() -> TestRes {
        let (bd, pid, _) = crear_entorno()?;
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
                    idempotency_key: None,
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
        })?;
        Ok(())
    }

    #[test]
    fn listar_productos_pos_filtra_categoria_y_oculta_sin_stock() -> TestRes {
        let (bd, pid_con_stock, _) = crear_entorno()?;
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
        })?;
        Ok(())
    }

    #[test]
    fn r5_combo_snapshot_series_ambiguas_y_fk_restrict() -> TestRes {
        let (bd, _, cid) = crear_entorno()?;
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // 1. Combo con receta inicial 2x COMP-A; se vende 1, luego se cambia receta a 1x COMP-B.
            // Al anular la venta, debe reponer 2x COMP-A (receta vendida), NO COMP-B.
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('COMP-A', 'Comp A', 500, 1000, 10000, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let comp_a = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('COMP-B', 'Comp B', 500, 1000, 10000, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let comp_b = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, es_combo, actualizado_en)
                 VALUES ('CMB-SNAP', 'Combo Snapshot', 1000, 2000, 0, 1, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let combo_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, 2000)",
                rusqlite::params![combo_id, comp_a],
            )?;

            let v_combo = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(combo_id),
                        variante_id: None,
                        sku: "CMB-SNAP".to_string(),
                        nombre: "Combo Snapshot".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1000,
                        precio_unit_centavos: 2000,
                        costo_unit_centavos: 1000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 2000,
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
                    idempotency_key: None,
                },
            )?;
            // Modificar receta del combo después de venderlo.
            conn.execute(
                "DELETE FROM combo_componentes WHERE combo_producto_id = ?1",
                [combo_id],
            )?;
            conn.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, 1000)",
                rusqlite::params![combo_id, comp_b],
            )?;
            ventas::anular_venta(conn, &actor, v_combo.id, "Receta cambiada")?;
            let stk_a: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [comp_a],
                |r| r.get(0),
            )?;
            let stk_b: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [comp_b],
                |r| r.get(0),
            )?;
            assert_eq!(stk_a, 10_000);
            assert_eq!(stk_b, 10_000);

            // 2. Devolución parcial con 2 series vendidas: con mod_series_garantia activo,
            // sin indicar series debe rechazar; con serie exacta libera solo esa.
            conn.execute(
                "UPDATE perfil_comercio SET mod_series_garantia = 1 WHERE id = 1",
                [],
            )?;
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('SER-1', 'Celular Test', 50000, 100000, 2000, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let ser_prod = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO producto_series (producto_id, serie, estado, creado_en)
                 VALUES (?1, 'IMEI-001', 'disponible', '2026-12-28 10:00:00'),
                        (?1, 'IMEI-002', 'disponible', '2026-12-28 10:00:00')",
                [ser_prod],
            )?;
            let v_ser = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(ser_prod),
                        variante_id: None,
                        sku: "SER-1".to_string(),
                        nombre: "Celular Test".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 2000,
                        precio_unit_centavos: 100000,
                        costo_unit_centavos: 50000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 200000,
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
                    idempotency_key: None,
                },
            )?;
            let err_amb = devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v_ser.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v_ser.items[0].id,
                        cantidad_milli: 1000,
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "qr".to_string(),
                    repone_stock: true,
                    motivo: "Sin serie".to_string(),
                },
            );
            assert!(err_amb.is_err());

            devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v_ser.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v_ser.items[0].id,
                        cantidad_milli: 1000,
                        series: vec!["IMEI-001".to_string()],
                    }],
                    medio_pago_codigo: "qr".to_string(),
                    repone_stock: true,
                    motivo: "Con serie exacta".to_string(),
                },
            )?;
            let e1: String = conn.query_row(
                "SELECT estado FROM producto_series WHERE serie = 'IMEI-001'",
                [],
                |r| r.get(0),
            )?;
            let e2: String = conn.query_row(
                "SELECT estado FROM producto_series WHERE serie = 'IMEI-002'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(e1, "disponible");
            assert_eq!(e2, "vendida");

            // 3. ON DELETE RESTRICT bloquea borrar cliente con movimientos y lote con venta_item_lotes.
            conn.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, monto_centavos, nota)
                 VALUES (?1, '2026-12-28 10:00:00', 'cobro', 1000, 'test restrict')",
                [cid],
            )?;
            assert!(conn.execute("DELETE FROM clientes WHERE id = ?1", [cid]).is_err());

            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'L-REST', '2027-12-31', 5000)",
                [comp_a],
            )?;
            let lid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO venta_item_lotes (venta_id, producto_id, lote_id, cantidad_milli)
                 VALUES (?1, ?2, ?3, 1000)",
                rusqlite::params![v_ser.id, comp_a, lid],
            )?;
            assert!(conn.execute("DELETE FROM producto_lotes WHERE id = ?1", [lid]).is_err());
            assert!(conn.execute("DELETE FROM productos WHERE id = ?1", [comp_a]).is_err());
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn f7_negocio_promos_spoof_series_ganancia_cae_combos_y_compras() -> TestRes {
        let (bd, pid, cid) = crear_entorno()?;
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // 1. Promo sin producto_id NO debe aplicar globalmente; cliente sin override no puede descontar.
            conn.execute(
                "INSERT INTO promociones (nombre, tipo, reglas_json, desde, hasta, activa)
                 VALUES ('SinProducto', 'precio_fijo', '{\"precio_centavos\": 100}', '', '', 1)",
                [],
            )?;
            let cajero = seguridad::ContextoSesion {
                usuario_id: actor.usuario_id,
                usuario_nombre: "Cajero".to_string(),
                rol_codigo: "cajero".to_string(),
                rol_nombre: "Cajero".to_string(),
                permisos: vec!["pos.sell".to_string()],
                seguridad_activa: true,
            };
            assert!(ventas::confirmar_venta(
                conn,
                &cajero,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
                        sku: "FALSO".to_string(),
                        nombre: "Spoof".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 100,
                        costo_unit_centavos: 1,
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
                    idempotency_key: None,
                },
            )
            .is_err());

            // 2. Nombre/SKU enviados por cliente se ignoran; se persisten los valores autoritativos de BD.
            // 3. Con mod_series_garantia = 0, no se marca serie FIFO automáticamente.
            conn.execute(
                "INSERT INTO producto_series (producto_id, serie, estado, creado_en)
                 VALUES (?1, 'FIFO-OFF-1', 'disponible', '2026-12-28 10:00:00')",
                [pid],
            )?;
            let v_auth = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(pid),
                        variante_id: None,
                        sku: "SPOOF-SKU".to_string(),
                        nombre: "Spoof Nombre".to_string(),
                        variante: String::new(),
                        unidad: "otro".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 1,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 10_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: Some(cid),
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                    idempotency_key: None,
                },
            )?;
            assert_eq!(v_auth.items[0].sku, "SKU-1");
            assert_eq!(v_auth.items[0].nombre, "Café Test");
            let est_serie: String = conn.query_row(
                "SELECT estado FROM producto_series WHERE serie = 'FIFO-OFF-1'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(est_serie, "disponible");

            // 4. Comprobante no filtra lotes vivos no vendidos cuando venta_item_lotes está vacío.
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'LOTE-VIVO-NO-VENDIDO', '2028-01-01', 5000)",
                [pid],
            )?;
            let cmp = crate::impresion::comprobante::obtener_comprobante_venta(conn, v_auth.id)?;
            assert_eq!(cmp.items[0].lote, "");

            // 5. Devolución total con repone_stock = 1 deja ganancia neta $0 en listar_ventas.
            devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v_auth.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v_auth.items[0].id,
                        cantidad_milli: 1_000,
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "qr".to_string(),
                    repone_stock: true,
                    motivo: "Prueba ganancia neta".to_string(),
                },
            )?;
            let lista_v = ventas::listar_ventas(conn, &actor, &ventas::FiltroVentas::default())?;
            let res_v = lista_v
                .iter()
                .find(|v| v.id == v_auth.id)
                .ok_or_else(|| crate::error::ErrorMostrador::NoEncontrado("venta".to_string()))?;
            assert_eq!(res_v.ganancia_centavos, Some(0));

            // 6. Venta fiada pura no permite reembolso en efectivo (evita drenaje de caja).
            let v_fiado = ventas::confirmar_venta(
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
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 10_000,
                        costo_unit_centavos: 5_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "fiado".to_string(),
                        monto_centavos: 10_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: Some(cid),
                    abonado_centavos: 0,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                    idempotency_key: None,
                },
            )?;
            assert!(devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v_fiado.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v_fiado.items[0].id,
                        cantidad_milli: 1_000,
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "efectivo".to_string(),
                    repone_stock: true,
                    motivo: "No permitido".to_string(),
                },
            )
            .is_err());

            // 7. Anonimización preserva datos fiscales si el cliente tiene factura con CAE emitido.
            conn.execute(
                "UPDATE clientes SET documento = '20-12345678-9', email = 'a@b.com', telefono = '11223344', direccion = 'Av. Corrientes 123' WHERE id = ?1",
                [cid],
            )?;
            conn.execute(
                "INSERT INTO cola_arca (venta_id, tipo_comprobante, punto_venta, estado, cae, payload_json, creado_en, actualizado_en)
                 VALUES (?1, 6, 1, 'emitido', '12345678901234', '{}', '2026-12-28 10:00:00', '2026-12-28 10:00:00')",
                [v_auth.id],
            )?;
            let cli_anon =
                clientes::anonimizar_cliente(conn, &actor, cid, "Solicitud con factura CAE")?;
            assert!(cli_anon.anonimizado);
            assert_eq!(cli_anon.documento, "20-12345678-9");
            assert_eq!(cli_anon.direccion, "Av. Corrientes 123");
            assert!(cli_anon.email.is_empty());
            assert!(cli_anon.telefono.is_empty());
            let nombre_en_venta_cae: String = conn.query_row(
                "SELECT cliente_nombre FROM ventas WHERE id = ?1",
                [v_auth.id],
                |r| r.get(0),
            )?;
            assert!(!nombre_en_venta_cae.starts_with("Cliente anonimizado"));

            // 8. compras.rs exige catalog.edit para modificar precio_venta.
            let comprador = seguridad::ContextoSesion {
                usuario_id: actor.usuario_id,
                usuario_nombre: "Comprador".to_string(),
                rol_codigo: "encargado".to_string(),
                rol_nombre: "Encargado".to_string(),
                permisos: vec!["purchases.manage".to_string()],
                seguridad_activa: true,
            };
            let err_compra = crate::catalogo::compras::registrar_compra(
                conn,
                &comprador,
                &crate::catalogo::compras::RegistrarCompraEntrada {
                    proveedor_id: None,
                    proveedor_nombre: "Prov Test".to_string(),
                    nro_comprobante: "FC-1".to_string(),
                    pagado_de_caja: false,
                    actualizar_costo: false,
                    actualizar_precio_venta: true,
                    nota: String::new(),
                    items: vec![crate::catalogo::compras::CompraItemEntrada {
                        producto_id: Some(pid),
                        sku: "SKU-1".to_string(),
                        nombre: "Café Test".to_string(),
                        cantidad_milli: 1_000,
                        costo_unit_centavos: 5_000,
                        lote: String::new(),
                        vence_el: String::new(),
                        nuevo_precio_venta_centavos: Some(99_999),
                    }],
                },
            );
            assert!(matches!(
                err_compra,
                Err(crate::error::ErrorMostrador::PermisoDenegado(_))
            ));
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn f7_devolucion_combo_recursivo_con_ciclo_y_fefo() -> TestRes {
        let (bd, _, _) = crear_entorno()?;
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            // Hoja con lote vigente
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, actualizado_en)
                 VALUES ('HOJA-1', 'Hoja FEFO', 500, 1000, 10000, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let hoja_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                 VALUES (?1, 'L-HOJA', '2028-05-01', 5000)",
                [hoja_id],
            )?;
            let lote_id = conn.last_insert_rowid();
            // Sub-combo que contiene 2x hoja (no mantiene stock propio)
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, es_combo, actualizado_en)
                 VALUES ('SUB-C', 'Sub Combo', 1000, 2000, 0, 0, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let sub_id = conn.last_insert_rowid();
            // Combo raíz que contiene 1x sub-combo
            conn.execute(
                "INSERT INTO productos (sku, nombre, costo_centavos, precio_centavos, stock_milli, controla_stock, es_combo, actualizado_en)
                 VALUES ('ROOT-C', 'Combo Raíz', 1000, 2000, 0, 1, 1, '2026-12-28 10:00:00')",
                [],
            )?;
            let root_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO combo_componentes (combo_producto_id, componente_producto_id, cantidad_milli)
                 VALUES (?1, ?2, 1000), (?2, ?3, 2000), (?2, ?1, 1000)",
                rusqlite::params![root_id, sub_id, hoja_id],
            )?;
            let v = ventas::confirmar_venta(
                conn,
                &actor,
                &ventas::EntradaConfirmarVenta {
                    items: vec![ventas::EntradaItemVenta {
                        producto_id: Some(root_id),
                        variante_id: None,
                        sku: "ROOT-C".to_string(),
                        nombre: "Combo Raíz".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 2_000,
                        costo_unit_centavos: 1_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![ventas::EntradaPagoVenta {
                        medio_pago_codigo: "qr".to_string(),
                        monto_centavos: 2_000,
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
                    idempotency_key: None,
                },
            )?;
            // Simulamos que al vender se consumió 2000 del lote L-HOJA.
            conn.execute(
                "UPDATE producto_lotes SET cantidad_milli = 3000 WHERE id = ?1",
                [lote_id],
            )?;
            conn.execute(
                "INSERT INTO venta_item_lotes (venta_id, producto_id, lote_id, cantidad_milli)
                 VALUES (?1, ?2, ?3, 2000)",
                rusqlite::params![v.id, hoja_id, lote_id],
            )?;
            // Devolver combo raíz: debe reponer 2000 en hoja y lote sin ciclarse.
            devoluciones::registrar_devolucion(
                conn,
                &actor,
                &devoluciones::EntradaDevolucion {
                    venta_id: v.id,
                    items: vec![devoluciones::EntradaItemDevolucion {
                        venta_item_id: v.items[0].id,
                        cantidad_milli: 1_000,
                        series: Vec::new(),
                    }],
                    medio_pago_codigo: "qr".to_string(),
                    repone_stock: true,
                    motivo: "Combo anidado".to_string(),
                },
            )?;
            let stk_hoja: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [hoja_id],
                |r| r.get(0),
            )?;
            let lote_hoja: i64 = conn.query_row(
                "SELECT cantidad_milli FROM producto_lotes WHERE id = ?1",
                [lote_id],
                |r| r.get(0),
            )?;
            assert_eq!(stk_hoja, 12_000);
            assert_eq!(lote_hoja, 5_000);
            Ok(())
        })?;
        Ok(())
    }
}
