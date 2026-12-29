//! Pruebas de regresión Fase 17: stock relativo con kardex coherente (P0-B),
//! idempotencia de `confirmar_venta` (P0-C) y reclamo atómico con lease de `cola_arca` (P0-D).

use std::sync::{mpsc, Mutex};
use std::thread;

use rusqlite::{params, Connection};

use crate::arca::transporte::{RespuestaHttp, TransporteHttp};
use crate::arca::wsaa::TicketAccesoWsaa;
use crate::arca::wsfe::{
    ejecutar_item_wsfe_http, liberar_lease_cola_arca, procesar_lote_wsfe_con_ta,
    reclamar_y_preparar_item_cola_arca, recuperar_leases_vencidos_cola_arca,
    reservar_numero_comprobante_sql, ResultadoItemWsfe, URL_WSFE_HOMOLOGACION,
};
use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

/// Crea una base en memoria con turno abierto y sesión de administrador activa.
fn base_con_turno_f17() -> Result<BaseDatos, ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        caja::abrir_turno(
            conn,
            &actor,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 10_000,
                nota: String::new(),
            },
        )?;
        Ok(())
    })?;
    Ok(bd)
}

/// Crea un producto controlado de stock con precio unitario de 100000 centavos.
fn crear_producto_f17(conn: &mut Connection, stock_milli: i64) -> Result<i64, ErrorMostrador> {
    let actor = seguridad::resolver_sesion(conn, None)?;
    let prod = guardar_producto(
        conn,
        &actor,
        &GuardarProductoEntrada {
            id: None,
            sku: "P0-STK".to_string(),
            nombre: "Producto controlado".to_string(),
            variante: String::new(),
            marca: String::new(),
            ubicacion: String::new(),
            categoria_id: Some(1),
            proveedor_id: None,
            unidad_id: None,
            alicuota_iva_id: None,
            costo_centavos: Some(40_000),
            precio_centavos: 100_000,
            stock_milli,
            stock_min_milli: 0,
            stock_obj_milli: 0,
            controla_stock: true,
            es_pesable: false,
            es_combo: false,
            favorito: false,
            activo: true,
            codigos: Vec::new(),
            variantes: Vec::new(),
            lotes: Vec::new(),
            combo_componentes: Vec::new(),
        },
    )?;
    Ok(prod.producto.id)
}

/// Arma una confirmación de venta con una o más líneas del mismo producto.
fn entrada_venta_f17(
    producto_id: i64,
    cantidades: &[i64],
    idempotency_key: Option<String>,
) -> EntradaConfirmarVenta {
    let items = cantidades
        .iter()
        .map(|&cantidad_milli| EntradaItemVenta {
            producto_id: Some(producto_id),
            variante_id: None,
            serie_id: None,
            series: Vec::new(),
            sku: "P0-STK".to_string(),
            nombre: "Producto controlado".to_string(),
            variante: String::new(),
            unidad: "u.".to_string(),
            cantidad_milli,
            precio_unit_centavos: 100_000,
            costo_unit_centavos: 40_000,
            alicuota_iva_bps: 2100,
            nota: String::new(),
        })
        .collect();
    let bruto_centavos: i64 = cantidades.iter().map(|&c| 100_i64.saturating_mul(c)).sum();
    // El medio `efectivo` sembrado aplica -500 bps (5% de descuento).
    let total_centavos = i64::try_from((i128::from(bruto_centavos) * 9_500 + 5_000) / 10_000)
        .unwrap_or(bruto_centavos);
    EntradaConfirmarVenta {
        items,
        pagos: vec![EntradaPagoVenta {
            medio_pago_codigo: "efectivo".to_string(),
            monto_centavos: total_centavos,
            cuotas: 1,
            referencia: String::new(),
        }],
        descuento_bps: 0,
        cliente_id: None,
        abonado_centavos: total_centavos,
        nota: String::new(),
        presupuesto_origen_id: None,
        clave_sesion_carrito: String::new(),
        token_autorizacion: None,
        lista_precio_id: None,
        idempotency_key,
    }
}

#[test]
fn fase17_stock_relativo_dos_lineas_mismo_producto_y_anulacion() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno_f17()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto_f17(conn, 5_000)?;
        let entrada = entrada_venta_f17(pid, &[1_000, 2_000], None);
        let venta = ventas::confirmar_venta(conn, &actor, &entrada)?;

        let stock_final: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [pid],
            |r| r.get(0),
        )?;
        assert_eq!(stock_final, 2_000);

        let kardex: Vec<(i64, i64)> = {
            let mut stmt = conn.prepare(
                "SELECT delta_milli, stock_resultante_milli FROM movimientos_stock
                 WHERE producto_id = ?1 AND referencia_id = ?2 AND tipo = 'venta'
                 ORDER BY id ASC",
            )?;
            let filas = stmt.query_map(params![pid, venta.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            filas.collect::<Result<Vec<_>, _>>()?
        };
        assert_eq!(kardex, vec![(-1_000, 4_000), (-2_000, 2_000)]);

        ventas::anular_venta(conn, &actor, venta.id, "Error de carga")?;
        let stock_repuesto: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [pid],
            |r| r.get(0),
        )?;
        assert_eq!(stock_repuesto, 5_000);

        let kardex_anul: Vec<(i64, i64)> = {
            let mut stmt = conn.prepare(
                "SELECT delta_milli, stock_resultante_milli FROM movimientos_stock
                 WHERE producto_id = ?1 AND referencia_id = ?2 AND tipo = 'anulacion'
                 ORDER BY id ASC",
            )?;
            let filas = stmt.query_map(params![pid, venta.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            filas.collect::<Result<Vec<_>, _>>()?
        };
        assert_eq!(kardex_anul, vec![(1_000, 3_000), (2_000, 5_000)]);
        Ok(())
    })
}

#[test]
fn fase17_idempotencia_confirmar_venta_un_solo_descuento() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno_f17()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto_f17(conn, 5_000)?;
        let clave = "ticket-pos-2026-0001".to_string();
        let entrada = entrada_venta_f17(pid, &[1_000, 1_000], Some(clave.clone()));

        let primera = ventas::confirmar_venta(conn, &actor, &entrada)?;
        let segunda = ventas::confirmar_venta(conn, &actor, &entrada)?;
        assert_eq!(primera.id, segunda.id);
        assert_eq!(primera.total_centavos, segunda.total_centavos);

        let total_ventas: i64 = conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0))?;
        let total_reservas: i64 =
            conn.query_row("SELECT COUNT(*) FROM ventas_idempotencia", [], |r| r.get(0))?;
        let stock: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [pid],
            |r| r.get(0),
        )?;
        let movs: i64 = conn.query_row(
            "SELECT COUNT(*) FROM movimientos_stock WHERE producto_id = ?1 AND tipo = 'venta'",
            [pid],
            |r| r.get(0),
        )?;
        assert_eq!(total_ventas, 1);
        assert_eq!(total_reservas, 1);
        assert_eq!(stock, 3_000);
        assert_eq!(movs, 2);

        let venta_reservada: i64 = conn.query_row(
            "SELECT venta_id FROM ventas_idempotencia WHERE clave = ?1",
            [&clave],
            |r| r.get(0),
        )?;
        assert_eq!(venta_reservada, primera.id);
        Ok(())
    })
}

#[test]
fn fase17_idempotencia_valida_formato_y_revierte_reserva_si_falla() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno_f17()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let pid = crear_producto_f17(conn, 1_000)?;
        for clave_mala in ["corta", "clave con espacios", "clave;drop", ""] {
            let entrada = entrada_venta_f17(pid, &[1_000], Some(clave_mala.to_string()));
            assert!(matches!(
                ventas::confirmar_venta(conn, &actor, &entrada),
                Err(ErrorMostrador::Validacion(_))
            ));
        }
        let total_ventas: i64 = conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0))?;
        assert_eq!(total_ventas, 0);

        // Stock insuficiente: la reserva se revierte junto con la transacción.
        let clave = "reintento-seguro-0001".to_string();
        let entrada_falla = entrada_venta_f17(pid, &[5_000], Some(clave.clone()));
        assert!(ventas::confirmar_venta(conn, &actor, &entrada_falla).is_err());
        let reservas: i64 =
            conn.query_row("SELECT COUNT(*) FROM ventas_idempotencia", [], |r| r.get(0))?;
        assert_eq!(reservas, 0);

        let entrada_ok = entrada_venta_f17(pid, &[1_000], Some(clave));
        let venta = ventas::confirmar_venta(conn, &actor, &entrada_ok)?;
        let stock: i64 = conn.query_row(
            "SELECT stock_milli FROM productos WHERE id = ?1",
            [pid],
            |r| r.get(0),
        )?;
        assert_eq!(stock, 0);
        assert_eq!(venta.items.len(), 1);
        Ok(())
    })
}

#[test]
fn fase17_cola_arca_dos_claims_concurrentes_solo_uno_obtiene_fila() -> Result<(), ErrorMostrador> {
    let dir = std::env::temp_dir().join(format!(
        "mostrador_f17_arca_{}_{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    let bd = BaseDatos::abrir(&dir)?;
    let id_item = bd.con_conexion(|conn| {
        let ahora = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO cola_arca
                (tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
             VALUES (1, 1, 'pendiente', '{\"total_centavos\":1000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1)",
            [ahora],
        )?;
        Ok(conn.last_insert_rowid())
    })?;

    // Dos conexiones independientes compiten por el mismo ítem al mismo tiempo (P0-D).
    let ruta = dir.join("mostrador.db");
    let (tx, rx) = mpsc::channel::<Result<bool, ErrorMostrador>>();
    thread::scope(|scope| {
        for idx in 0..2 {
            let emisor = tx.clone();
            let ruta_clon = ruta.clone();
            scope.spawn(move || {
                let res = Connection::open(&ruta_clon)
                    .map_err(|err| ErrorMostrador::BaseDatos(err.to_string()))
                    .and_then(|mut conn| {
                        conn.execute_batch(
                            "PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;",
                        )?;
                        let proceso_id = format!("proceso-{idx}-{id_item}");
                        let reclamado = reclamar_y_preparar_item_cola_arca(
                            &mut conn,
                            id_item,
                            false,
                            &proceso_id,
                        )?;
                        Ok(reclamado.is_some())
                    });
                if emisor.send(res).is_err() {
                    eprintln!("No se pudo devolver el resultado del reclamo concurrente");
                }
            });
        }
        drop(tx);
    });
    let resultados = rx.iter().collect::<Result<Vec<bool>, ErrorMostrador>>()?;
    assert_eq!(resultados.iter().filter(|&&obtuvo| obtuvo).count(), 1);

    bd.con_conexion(|conn| {
        let (estado, proceso_id, lease): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT estado, proceso_id, lease_expira_en FROM cola_arca WHERE id = ?1",
                [id_item],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
        assert_eq!(estado, "en_proceso");
        assert!(proceso_id.is_some());
        assert!(lease.is_some());

        // Lease vencido recuperado al iniciar el ciclo siguiente.
        conn.execute(
            "UPDATE cola_arca SET lease_expira_en = ?1 WHERE id = ?2",
            params!["2020-01-01T00:00:00+00:00", id_item],
        )?;
        assert_eq!(recuperar_leases_vencidos_cola_arca(conn)?, 1);
        let (estado_rec, proc_rec, lease_rec): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT estado, proceso_id, lease_expira_en FROM cola_arca WHERE id = ?1",
                [id_item],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
        assert_eq!(estado_rec, "pendiente");
        assert_eq!(proc_rec, None);
        assert_eq!(lease_rec, None);

        // Liberación explícita del lease devolviendo el ítem a 'pendiente'.
        let proceso_lib = "proceso-liberacion";
        let prep = reclamar_y_preparar_item_cola_arca(conn, id_item, false, proceso_lib)?
            .ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "No se pudo reclamar el ítem tras recuperar el lease.".to_string(),
                )
            })?;
        assert_eq!(prep.item.id, id_item);
        liberar_lease_cola_arca(conn, id_item, proceso_lib, "pendiente")?;
        let estado_final: String = conn.query_row(
            "SELECT estado FROM cola_arca WHERE id = ?1",
            [id_item],
            |r| r.get(0),
        )?;
        assert_eq!(estado_final, "pendiente");
        Ok(())
    })?;

    if let Err(err) = std::fs::remove_dir_all(&dir) {
        eprintln!("No se pudo limpiar directorio temporal de prueba f17: {err}");
    }
    Ok(())
}

/// Transporte SOAP determinista para verificar N-P0-04 sin red ni DPAPI.
struct TransporteArcaF17 {
    acciones: Mutex<Vec<String>>,
    respuestas: Mutex<std::collections::VecDeque<Result<RespuestaHttp, ErrorMostrador>>>,
}

impl TransporteArcaF17 {
    fn nuevo(respuestas: Vec<Result<RespuestaHttp, ErrorMostrador>>) -> Self {
        Self {
            acciones: Mutex::new(Vec::new()),
            respuestas: Mutex::new(respuestas.into_iter().collect()),
        }
    }

    fn acciones_registradas(&self) -> Result<Vec<String>, ErrorMostrador> {
        let guard = self
            .acciones
            .lock()
            .map_err(|_| ErrorMostrador::Io("Lock acciones test".to_string()))?;
        Ok(guard.clone())
    }
}

impl TransporteHttp for TransporteArcaF17 {
    fn post_soap(
        &self,
        _url: &str,
        soap_action: &str,
        _cuerpo_xml: &str,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        let mut acciones = self
            .acciones
            .lock()
            .map_err(|_| ErrorMostrador::Io("Lock acciones test".to_string()))?;
        acciones.push(soap_action.to_string());
        drop(acciones);
        let mut cola = self
            .respuestas
            .lock()
            .map_err(|_| ErrorMostrador::Io("Lock respuestas test".to_string()))?;
        cola.pop_front().unwrap_or_else(|| {
            Err(ErrorMostrador::Io(
                "Sin respuesta SOAP configurada en test".to_string(),
            ))
        })
    }

    fn request_json(
        &self,
        _metodo: &str,
        _url: &str,
        _bearer_token: &str,
        _idempotency_key: Option<&str>,
        _cuerpo_json: Option<&str>,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        Err(ErrorMostrador::Io(
            "JSON no esperado en test WSFE.".to_string(),
        ))
    }
}

#[test]
fn fase17_idempotencia_rechaza_conflicto_payload_y_usuario() -> Result<(), ErrorMostrador> {
    let bd = base_con_turno_f17()?;
    bd.con_conexion(|conn| {
        let actor_admin = seguridad::resolver_sesion(conn, None)?;
        let cajero_rol_id: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                r.get(0)
            })?;
        conn.execute(
            "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
             VALUES ('CajeroR1', ?1, '', 1, '2026-12-28 00:00:00')",
            [cajero_rol_id],
        )?;
        let cajero_id = conn.last_insert_rowid();
        let actor_cajero = seguridad::ContextoSesion {
            usuario_id: cajero_id,
            usuario_nombre: "CajeroR1".to_string(),
            rol_codigo: "cajero".to_string(),
            rol_nombre: "Cajero".to_string(),
            permisos: vec!["pos.sell".to_string()],
            seguridad_activa: false,
        };

        let pid = crear_producto_f17(conn, 10_000)?;
        let clave = "clave-r1-conflicto-001".to_string();
        let entrada_base = entrada_venta_f17(pid, &[1_000], Some(clave.clone()));

        let v1 = ventas::confirmar_venta(conn, &actor_admin, &entrada_base)?;
        // Replay exacto (mismo usuario y mismo payload): OK.
        let v1_replay = ventas::confirmar_venta(conn, &actor_admin, &entrada_base)?;
        assert_eq!(v1.id, v1_replay.id);

        // Misma clave con carrito distinto: CONFLICTO.
        let entrada_distinta = entrada_venta_f17(pid, &[2_000], Some(clave.clone()));
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor_admin, &entrada_distinta),
            Err(ErrorMostrador::Conflicto(_))
        ));

        // Misma clave con usuario distinto: CONFLICTO.
        assert!(matches!(
            ventas::confirmar_venta(conn, &actor_cajero, &entrada_base),
            Err(ErrorMostrador::Conflicto(_))
        ));

        // Fila legacy sin usuario_id ni payload_hash: mantiene compatibilidad en replay.
        conn.execute(
            "INSERT INTO ventas_idempotencia (clave, venta_id, usuario_id, payload_hash, creado_en)
             VALUES ('clave-legacy-001', ?1, NULL, '', '2026-01-01 00:00:00')",
            [v1.id],
        )?;
        let entrada_legacy = entrada_venta_f17(pid, &[1_000], Some("clave-legacy-001".to_string()));
        let replay_legacy = ventas::confirmar_venta(conn, &actor_cajero, &entrada_legacy)?;
        assert_eq!(replay_legacy.id, v1.id);

        let total_ventas: i64 = conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0))?;
        assert_eq!(total_ventas, 1);
        Ok(())
    })
}

#[test]
fn fase17_cola_arca_consulta_siempre_si_hay_numero_reserva_valida_lease_y_backoff(
) -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let ahora = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO cola_arca
                (tipo_comprobante, punto_venta, numero_comprobante, estado, intentos,
                 doc_tipo, doc_nro, condicion_iva_receptor_id, payload_json, creado_en, actualizado_en)
             VALUES (11, 1, 42, 'pendiente', 0, 99, '0', 5,
                     '{\"total_centavos\":10000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1)",
            [&ahora],
        )?;
        let id_con_nro = conn.last_insert_rowid();

        let proceso_dueno = "proc-dueno-1";
        let prep = reclamar_y_preparar_item_cola_arca(conn, id_con_nro, false, proceso_dueno)?
            .ok_or_else(|| ErrorMostrador::Validacion("No reclamó ítem con nro.".to_string()))?;
        assert_eq!(prep.item.numero_comprobante, Some(42));
        assert_eq!(prep.item.intentos, 0);

        // Con proceso_id ajeno, la reserva falla con CONFLICTO y no altera la fila.
        assert!(matches!(
            reservar_numero_comprobante_sql(conn, id_con_nro, 99, "proc-ajeno"),
            Err(ErrorMostrador::Conflicto(_))
        ));
        let (nro_chk, int_chk): (Option<i64>, i64) = conn.query_row(
            "SELECT numero_comprobante, intentos FROM cola_arca WHERE id = ?1",
            [id_con_nro],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(nro_chk, Some(42));
        assert_eq!(int_chk, 0);

        // Con intentos = 0 y numero_comprobante = Some(42), IGUAL llama FECompConsultar.
        let ta = TicketAccesoWsaa {
            ambiente: "homologacion".to_string(),
            token: "tok".to_string(),
            sign: "sig".to_string(),
            generado_en: ahora.clone(),
            expira_en: ahora.clone(),
        };
        let xml_cons_ok = "<FECompConsultarResponse><FECompConsultarResult><ResultGet><Resultado>A</Resultado><CodAutorizacion>12345678901234</CodAutorizacion><FchVto>20270110</FchVto></ResultGet></FECompConsultarResult></FECompConsultarResponse>";
        let tr_cons = TransporteArcaF17::nuevo(vec![Ok(RespuestaHttp {
            status: 200,
            cuerpo: xml_cons_ok.to_string(),
        })]);
        let res_cons = ejecutar_item_wsfe_http(
            &tr_cons,
            URL_WSFE_HOMOLOGACION,
            &ta,
            "20000000001",
            &prep,
            |_, _| Err(ErrorMostrador::Validacion("No debía reservar otro número.".to_string())),
        )?;
        assert!(matches!(
            res_cons,
            ResultadoItemWsfe::Emitido { nro_cmp: 42, .. }
        ));
        assert_eq!(
            tr_cons.acciones_registradas()?,
            vec!["http://ar.gov.afip.dif.FEV1/FECompConsultar".to_string()]
        );

        // Probar reserva válida incrementa intentos y error transitorio en ítem 1 NO aborta ítem 2.
        conn.execute(
            "INSERT INTO cola_arca
                (tipo_comprobante, punto_venta, estado, intentos,
                 doc_tipo, doc_nro, condicion_iva_receptor_id, payload_json, creado_en, actualizado_en)
             VALUES
                (11, 1, 'pendiente', 0, 99, '0', 5, '{\"total_centavos\":1000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1),
                (11, 1, 'pendiente', 0, 99, '0', 5, '{\"total_centavos\":2000,\"iva_centavos\":0,\"alicuotas_iva\":[]}', ?1, ?1)",
            [&ahora],
        )?;
        let id_err = id_con_nro + 1;
        let id_ok = id_con_nro + 2;

        // Validar incremento de intentos al reservar con dueño válido.
        let proc_res = "proc-reserva-ok";
        let _prep_res = reclamar_y_preparar_item_cola_arca(conn, id_err, false, proc_res)?
            .ok_or_else(|| ErrorMostrador::Validacion("No reclamó id_err.".to_string()))?;
        reservar_numero_comprobante_sql(conn, id_err, 50, proc_res)?;
        let int_tras_res: i64 = conn.query_row(
            "SELECT intentos FROM cola_arca WHERE id = ?1",
            [id_err],
            |r| r.get(0),
        )?;
        assert_eq!(int_tras_res, 1);
        liberar_lease_cola_arca(conn, id_err, proc_res, "pendiente")?;

        // Batch: id_err falla en FECompConsultar por timeout (Io); id_ok igual se emite.
        let xml_ult = "<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>10</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>";
        let xml_cae = "<FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Resultado>A</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>77777777777777</CAE><CAEFchVto>20270120</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse>";
        let tr_lote = TransporteArcaF17::nuevo(vec![
            Err(ErrorMostrador::Io("timeout temporal".to_string())),
            Ok(RespuestaHttp {
                status: 200,
                cuerpo: xml_ult.to_string(),
            }),
            Ok(RespuestaHttp {
                status: 200,
                cuerpo: xml_cae.to_string(),
            }),
        ]);
        let emitidos = procesar_lote_wsfe_con_ta(
            conn,
            &tr_lote,
            URL_WSFE_HOMOLOGACION,
            &ta,
            "20000000001",
            &[id_err, id_ok],
            None,
        )?;
        assert_eq!(emitidos, 1);

        let (est_err, prox_err): (String, Option<String>) = conn.query_row(
            "SELECT estado, proximo_reintento_en FROM cola_arca WHERE id = ?1",
            [id_err],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(est_err, "error");
        assert!(prox_err.is_some());

        let (est_ok, nro_ok, int_ok): (String, Option<i64>, i64) = conn.query_row(
            "SELECT estado, numero_comprobante, intentos FROM cola_arca WHERE id = ?1",
            [id_ok],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        assert_eq!(est_ok, "emitido");
        assert_eq!(nro_ok, Some(11));
        assert_eq!(int_ok, 1);
        Ok(())
    })
}
