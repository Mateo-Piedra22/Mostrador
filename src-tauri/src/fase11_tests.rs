//! Pruebas unitarias de Fase 11 (presupuestos, RBAC, concurrencia ARCA sin lock y Reporte Z).

use std::sync::{Arc, Mutex};

use crate::arca::certificados;
use crate::arca::transporte::{RespuestaHttp, TransporteHttp};
use crate::arca::wsfe::{
    encolar_venta_arca, guardar_config_arca, procesar_cola_arca_sin_lock, ConfigArca,
};
use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::impresion::comprobante::datos_ticket_reporte_z;
use crate::seguridad::{self, ConfigSeguridad, EntradaUsuario, ResultadoLogin};
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::clientes::{self, EntradaCliente};
use crate::transacciones::devoluciones::{self, EntradaDevolucion, EntradaItemDevolucion};
use crate::transacciones::presupuestos::{self, EntradaPresupuesto, PresupuestoItem};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

struct EntornoSeguridad {
    bd: BaseDatos,
    login_admin: ResultadoLogin,
    login_supervisor: ResultadoLogin,
    login_cajero: ResultadoLogin,
    producto_iva_105: i64,
    cliente_id: i64,
}

fn preparar_entorno_seguridad() -> Result<EntornoSeguridad, ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    let (login_admin, login_supervisor, login_cajero, producto_iva_105, cliente_id) = bd
        .con_conexion(|conn| {
            let ctx = seguridad::resolver_sesion(conn, None)?;
            let admin_id: i64 = conn.query_row(
                "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
                [],
                |r| r.get(0),
            )?;
            let roles = seguridad::listar_roles(conn)?;
            let rol_id = |cod: &str| -> Result<i64, ErrorMostrador> {
                roles
                    .iter()
                    .find(|r| r.codigo == cod)
                    .map(|r| r.id)
                    .ok_or_else(|| ErrorMostrador::NoEncontrado(format!("Rol '{cod}'")))
            };
            let admin_rol = rol_id("admin")?;
            let sup_rol = rol_id("supervisor")?;
            let caj_rol = rol_id("cajero")?;

            seguridad::guardar_usuario(
                conn,
                &ctx,
                &EntradaUsuario {
                    id: Some(admin_id),
                    nombre: "Mostrador".to_string(),
                    rol_id: admin_rol,
                    pin: Some("4826".to_string()),
                    activo: true,
                },
            )?;
            seguridad::guardar_usuario(
                conn,
                &ctx,
                &EntradaUsuario {
                    id: None,
                    nombre: "Ana".to_string(),
                    rol_id: sup_rol,
                    pin: Some("2468".to_string()),
                    activo: true,
                },
            )?;
            seguridad::guardar_usuario(
                conn,
                &ctx,
                &EntradaUsuario {
                    id: None,
                    nombre: "Lucia".to_string(),
                    rol_id: caj_rol,
                    pin: Some("2580".to_string()),
                    activo: true,
                },
            )?;
            seguridad::actualizar_config_seguridad(
                conn,
                &ctx,
                &ConfigSeguridad {
                    seguridad_activa: true,
                    sesion_ttl_min: 60,
                    max_intentos_login: 3,
                    bloqueo_login_min: 5,
                },
            )?;

            let alic_105_id: i64 = conn.query_row(
                "SELECT id FROM alicuotas_iva WHERE tasa_bps = 1050",
                [],
                |r| r.get(0),
            )?;
            let prod = guardar_producto(
                conn,
                &ctx,
                &GuardarProductoEntrada {
                    id: None,
                    sku: "PAN-105".to_string(),
                    nombre: "Pan Lactal".to_string(),
                    variante: String::new(),
                    marca: "Bimbo".to_string(),
                    ubicacion: String::new(),
                    categoria_id: Some(1),
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: Some(alic_105_id),
                    costo_centavos: Some(100_000),
                    precio_centavos: 200_000,
                    stock_milli: 20_000,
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

            let cli = clientes::guardar_cliente(
                conn,
                &ctx,
                &EntradaCliente {
                    id: None,
                    nombre: "Panadería Norte SRL".to_string(),
                    documento: "20-11111111-2".to_string(),
                    condicion_iva: "responsable_inscripto".to_string(),
                    telefono: "1155550000".to_string(),
                    email: "norte@ejemplo.com.ar".to_string(),
                    direccion: "Av. Rivadavia 4500".to_string(),
                    nota: String::new(),
                    limite_centavos: 500_000,
                },
            )?;

            let login_admin = seguridad::iniciar_sesion(conn, "Mostrador", "4826")?;
            let login_supervisor = seguridad::iniciar_sesion(conn, "Ana", "2468")?;
            let login_cajero = seguridad::iniciar_sesion(conn, "Lucia", "2580")?;
            Ok((
                login_admin,
                login_supervisor,
                login_cajero,
                prod.producto.id,
                cli.id,
            ))
        })?;

    Ok(EntornoSeguridad {
        bd,
        login_admin,
        login_supervisor,
        login_cajero,
        producto_iva_105,
        cliente_id,
    })
}

fn item_base(producto_id: i64, precio_unit_centavos: i64) -> PresupuestoItem {
    PresupuestoItem {
        producto_id: Some(producto_id),
        variante_id: None,
        serie_id: None,
        sku: "PAN-105".to_string(),
        nombre: "Pan Lactal".to_string(),
        variante: String::new(),
        unidad: "u.".to_string(),
        cantidad_milli: 2_000,
        precio_unit_centavos,
        costo_unit_centavos: None,
        alicuota_iva_bps: 2100,
        total_linea_centavos: precio_unit_centavos * 2,
    }
}

#[test]
fn bed001_presupuesto_detalle_devuelve_iva_real_y_datos_cliente() -> Result<(), ErrorMostrador> {
    let ent = preparar_entorno_seguridad()?;
    ent.bd.con_conexion(|conn| {
        let det = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_admin.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 10,
                cliente_id: Some(ent.cliente_id),
                descuento_bps: 500,
                nota: "Incluye IVA reducido".to_string(),
                items: vec![item_base(ent.producto_iva_105, 200_000)],
                token_autorizacion: None,
            },
        )?;
        assert_eq!(det.cliente_id, Some(ent.cliente_id));
        assert_eq!(det.cliente_documento, "20-11111111-2");
        assert_eq!(det.cliente_condicion_iva, "responsable_inscripto");
        assert_eq!(det.cliente_direccion, "Av. Rivadavia 4500");
        assert_eq!(det.items.len(), 1);
        assert_eq!(det.items[0].alicuota_iva_bps, 1050);

        let leido =
            presupuestos::obtener_presupuesto(conn, &ent.login_admin.sesion, det.resumen.id)?;
        assert_eq!(leido.items[0].alicuota_iva_bps, 1050);
        assert_eq!(leido.cliente_documento, "20-11111111-2");
        assert_eq!(leido.cliente_condicion_iva, "responsable_inscripto");
        assert_eq!(leido.descuento_bps, 500);
        Ok(())
    })
}

#[test]
fn bed002_token_descuento_no_permite_price_override_en_presupuesto() -> Result<(), ErrorMostrador> {
    let ent = preparar_entorno_seguridad()?;
    ent.bd.con_conexion(|conn| {
        // Autorización emitida exclusivamente para `pos.discount`.
        let auth_desc = seguridad::autorizar_supervisor(
            conn,
            &ent.login_cajero.sesion,
            "Mostrador",
            "4826",
            "pos.discount",
            "Descuento 5%",
        )?;

        // Intento de bypass: envía descuento + precio alterado (100_000 en vez de 200_000) con token solo de descuento.
        let res = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_cajero.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 500,
                nota: "Intento bypass".to_string(),
                items: vec![item_base(ent.producto_iva_105, 100_000)],
                token_autorizacion: Some(auth_desc.token_autorizacion.clone()),
            },
        );
        assert!(res.is_err());

        // Sin descuento pero con override de precio, tampoco acepta token `pos.discount`.
        let res_solo_override = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_cajero.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: "Override sin permiso".to_string(),
                items: vec![item_base(ent.producto_iva_105, 100_000)],
                token_autorizacion: Some(auth_desc.token_autorizacion),
            },
        );
        assert!(res_solo_override.is_err());

        // Con token específico para `pos.price_override` y sin descuento sí se permite.
        let auth_override = seguridad::autorizar_supervisor(
            conn,
            &ent.login_cajero.sesion,
            "Mostrador",
            "4826",
            "pos.price_override",
            "Precio pactado",
        )?;
        let ok = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_cajero.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: "Override autorizado".to_string(),
                items: vec![item_base(ent.producto_iva_105, 100_000)],
                token_autorizacion: Some(auth_override.token_autorizacion),
            },
        )?;
        assert_eq!(ok.resumen.total_centavos, 200_000);
        Ok(())
    })
}

#[test]
fn bed024_presupuesto_estado_cerrado_soportado() -> Result<(), ErrorMostrador> {
    let ent = preparar_entorno_seguridad()?;
    ent.bd.con_conexion(|conn| {
        let p_abierto = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_admin.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: "Abierto".to_string(),
                items: vec![item_base(ent.producto_iva_105, 200_000)],
                token_autorizacion: None,
            },
        )?;
        let p_cerrado = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_admin.sesion,
            &EntradaPresupuesto {
                id: None,
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: "Cerrado demo".to_string(),
                items: vec![item_base(ent.producto_iva_105, 200_000)],
                token_autorizacion: None,
            },
        )?;
        conn.execute(
            "UPDATE presupuestos SET estado = 'cerrado' WHERE id = ?1",
            [p_cerrado.resumen.id],
        )?;

        let solo_cerrados = presupuestos::listar_presupuestos(conn, Some("cerrados"), None)?;
        assert_eq!(solo_cerrados.len(), 1);
        assert_eq!(solo_cerrados[0].id, p_cerrado.resumen.id);

        let solo_abiertos = presupuestos::listar_presupuestos(conn, Some("abiertos"), None)?;
        assert_eq!(solo_abiertos.len(), 1);
        assert_eq!(solo_abiertos[0].id, p_abierto.resumen.id);

        // Editar un presupuesto cerrado falla hasta reabrirlo.
        let err_edit = presupuestos::guardar_presupuesto(
            conn,
            &ent.login_admin.sesion,
            &EntradaPresupuesto {
                id: Some(p_cerrado.resumen.id),
                valido_dias: 7,
                cliente_id: None,
                descuento_bps: 0,
                nota: "Editado".to_string(),
                items: vec![item_base(ent.producto_iva_105, 200_000)],
                token_autorizacion: None,
            },
        );
        assert!(err_edit
            .err()
            .is_some_and(|e| e.to_string().contains("cerrado")));

        // Convertir un presupuesto cerrado informa el estado real (no "ya fue convertido").
        let err_conv = presupuestos::preparar_conversion_presupuesto(
            conn,
            &ent.login_admin.sesion,
            p_cerrado.resumen.id,
            false,
            false,
        );
        assert!(err_conv
            .err()
            .is_some_and(|e| e.to_string().contains("cerrado")));

        // Reabrir lo devuelve a estado abierto.
        let reabierto =
            presupuestos::reabrir_presupuesto(conn, &ent.login_admin.sesion, p_cerrado.resumen.id)?;
        assert_eq!(reabierto.resumen.estado, "abierto");
        Ok(())
    })
}

#[test]
fn bed020_permisos_ley_25326_restringen_al_cajero() -> Result<(), ErrorMostrador> {
    let ent = preparar_entorno_seguridad()?;
    ent.bd.con_conexion(|conn| {
        // Cajero no puede exportar (audit.view) ni anonimizar (config.manage).
        assert!(
            seguridad::exigir_permiso(conn, Some(&ent.login_cajero.token), "audit.view").is_err()
        );
        assert!(
            seguridad::exigir_permiso(conn, Some(&ent.login_cajero.token), "config.manage")
                .is_err()
        );

        // Supervisor puede auditar/exportar, pero no anonimizar irreversiblemente.
        let sup_ok =
            seguridad::exigir_permiso(conn, Some(&ent.login_supervisor.token), "audit.view")?;
        let exp = clientes::exportar_datos_cliente(conn, &sup_ok, ent.cliente_id)?;
        assert_eq!(exp.cliente.id, ent.cliente_id);
        assert!(seguridad::exigir_permiso(
            conn,
            Some(&ent.login_supervisor.token),
            "config.manage"
        )
        .is_err());

        // Administrador tiene ambos permisos.
        assert!(
            seguridad::exigir_permiso(conn, Some(&ent.login_admin.token), "audit.view").is_ok()
        );
        assert!(
            seguridad::exigir_permiso(conn, Some(&ent.login_admin.token), "config.manage").is_ok()
        );
        Ok(())
    })
}

#[test]
fn chw016_turno_reporte_z_expone_conteo_pagos_devoluciones_y_cajero() -> Result<(), ErrorMostrador>
{
    let ent = preparar_entorno_seguridad()?;
    ent.bd.con_conexion(|conn| {
        let turno_ap = caja::abrir_turno(
            conn,
            &ent.login_admin.sesion,
            &EntradaAbrirTurno {
                fondo_inicial_centavos: 100_000,
                nota: String::new(),
            },
        )?;
        assert_eq!(turno_ap.usuario_nombre, "Mostrador");

        // Dos ventas en efectivo en el mismo turno (descuento efectivo 5% => 190_000 c/u).
        let mut primera_venta_item_id = 0_i64;
        let mut primera_venta_id = 0_i64;
        for idx in 0..2 {
            let v = ventas::confirmar_venta(
                conn,
                &ent.login_admin.sesion,
                &EntradaConfirmarVenta {
                    items: vec![EntradaItemVenta {
                        producto_id: Some(ent.producto_iva_105),
                        variante_id: None,
                        serie_id: None,
                        series: Vec::new(),
                        sku: "PAN-105".to_string(),
                        nombre: "Pan Lactal".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 200_000,
                        costo_unit_centavos: 100_000,
                        alicuota_iva_bps: 1050,
                        nota: String::new(),
                    }],
                    pagos: vec![EntradaPagoVenta {
                        medio_pago_codigo: "efectivo".to_string(),
                        monto_centavos: 190_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 190_000,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                    idempotency_key: None,
                },
            )?;
            if idx == 0 {
                primera_venta_id = v.id;
                primera_venta_item_id = v.items[0].id;
            }
        }

        // Registrar devolución parcial en efectivo.
        devoluciones::registrar_devolucion(
            conn,
            &ent.login_admin.sesion,
            &EntradaDevolucion {
                venta_id: primera_venta_id,
                items: vec![EntradaItemDevolucion {
                    venta_item_id: primera_venta_item_id,
                    cantidad_milli: 1_000,
                    series: Vec::new(),
                }],
                medio_pago_codigo: "efectivo".to_string(),
                repone_stock: true,
                motivo: "Prueba reporte Z".to_string(),
            },
        )?;

        let turno = caja::obtener_turno_activo(conn, &ent.login_admin.sesion)?
            .ok_or_else(|| ErrorMostrador::NoEncontrado("Turno activo".to_string()))?;
        assert_eq!(turno.usuario_nombre, "Mostrador");
        let ef = turno
            .totales
            .por_medio
            .iter()
            .find(|m| m.medio_codigo == "efectivo")
            .ok_or_else(|| ErrorMostrador::NoEncontrado("Medio efectivo".to_string()))?;
        assert_eq!(ef.cantidad_pagos, Some(2));
        assert_eq!(turno.totales.devoluciones_efectivo_centavos, Some(190_000));
        assert_eq!(turno.totales.egresos_centavos, Some(190_000));

        let ticket = datos_ticket_reporte_z("Comercio", "20-11111111-2", &turno);
        assert!(ticket.cliente.contains("Mostrador"));
        assert!(ticket.items.iter().any(|i| i.cantidad_texto == "2 op."));
        Ok(())
    })
}

struct TransporteVerificaSinLock {
    bd: BaseDatos,
    respuestas: Mutex<Vec<RespuestaHttp>>,
    pudo_adquirir_lock: Arc<Mutex<Vec<bool>>>,
}

impl TransporteHttp for TransporteVerificaSinLock {
    fn post_soap(
        &self,
        _url: &str,
        _soap_action: &str,
        _cuerpo_xml: &str,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        let ok = self
            .bd
            .con_conexion(|conn| Ok(conn.query_row("SELECT 1", [], |r| r.get::<_, i64>(0))? == 1))
            .is_ok();
        if let Ok(mut g) = self.pudo_adquirir_lock.lock() {
            g.push(ok);
        }
        let mut q = self
            .respuestas
            .lock()
            .map_err(|_| ErrorMostrador::Io("Lock test".to_string()))?;
        if q.is_empty() {
            return Err(ErrorMostrador::Io("Sin respuestas test".to_string()));
        }
        Ok(q.remove(0))
    }

    fn request_json(
        &self,
        _metodo: &str,
        _url: &str,
        _bearer_token: &str,
        _idempotency_key: Option<&str>,
        _cuerpo_json: Option<&str>,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        Err(ErrorMostrador::Io("No esperado en este test".to_string()))
    }
}

#[test]
fn bed004_procesar_cola_arca_suelta_mutex_durante_http() -> Result<(), ErrorMostrador> {
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let dir =
        std::env::temp_dir().join(format!("mostrador_f11_lock_{}_{nanos}", std::process::id()));
    let (cert_pem, key_pem) = generar_cert_y_key_f11()?;
    certificados::guardar_credencial_pem(&dir, "arca_cert.pem", &cert_pem, false)?;
    certificados::guardar_credencial_pem(&dir, "arca_privada.key", &key_pem, true)?;

    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        guardar_config_arca(
            conn,
            &ConfigArca {
                habilitado: true,
                ambiente: "homologacion".to_string(),
                cuit_emisor: "20-11111111-2".to_string(),
                razon_social: "Prueba Lock".to_string(),
                punto_venta: 1,
                condicion_iva: "monotributo".to_string(),
                inicio_actividades: "2024-01-01".to_string(),
                certificado_cargado: true,
                clave_cargada: true,
                emitir_nc_automatica: true,
                emision_automatica: false,
                cert_vencimiento: String::new(),
                cert_subject: String::new(),
            },
        )?;
        conn.execute(
            "INSERT INTO ventas (fecha, cliente_nombre, subtotal_centavos, total_centavos, costo_total_centavos, iva_centavos, anulada)
             VALUES ('2026-12-28 12:00:00', 'Consumidor final', 10000, 10000, 5000, 0, 0)",
            [],
        )?;
        let vid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO venta_items (venta_id, sku, nombre, cantidad_milli, precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos)
             VALUES (?1, 'A', 'Item', 1000, 10000, 5000, 0, 10000)",
            [vid],
        )?;
        encolar_venta_arca(conn, vid)?;
        Ok(())
    })?;

    let pudo = Arc::new(Mutex::new(Vec::new()));
    let transporte = TransporteVerificaSinLock {
        bd: bd.clone(),
        pudo_adquirir_lock: Arc::clone(&pudo),
        respuestas: Mutex::new(vec![
            RespuestaHttp {
                status: 200,
                cuerpo: "<loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;T&lt;/token&gt;&lt;sign&gt;S&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;2099-01-01T00:00:00Z&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<CondicionIvaReceptor><Id>5</Id><Desc>Consumidor Final</Desc></CondicionIvaReceptor>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECompUltimoAutorizadoResult><CbteNro>5</CbteNro></FECompUltimoAutorizadoResult>".to_string(),
            },
            RespuestaHttp {
                status: 200,
                cuerpo: "<FECAEDetResponse><Resultado>A</Resultado><CAE>74999999999999</CAE><CAEFchVto>20270107</CAEFchVto></FECAEDetResponse>".to_string(),
            },
        ]),
    };

    let emitidos = procesar_cola_arca_sin_lock(&bd, &dir, &transporte, None)?;
    assert_eq!(emitidos, 1);

    let flags = pudo
        .lock()
        .map_err(|_| ErrorMostrador::Io("Lock flags".to_string()))?;
    assert_eq!(flags.len(), 4);
    assert!(flags.iter().all(|ok| *ok));

    if dir.exists() {
        if let Err(err) = std::fs::remove_dir_all(&dir) {
            eprintln!("No se pudo limpiar carpeta temporal test f11: {err}");
        }
    }
    Ok(())
}

fn generar_cert_y_key_f11() -> Result<(String, String), ErrorMostrador> {
    use std::str::FromStr;
    use std::time::Duration as StdDuration;

    use der::pem::LineEnding;
    use der::EncodePem;
    use pkcs8::EncodePrivateKey;
    use rsa::{pkcs1v15, PrivateKey};
    use sha2_11::Sha256;
    use x509_cert::builder::profile::cabf::Root;
    use x509_cert::builder::{Builder, CertificateBuilder};
    use x509_cert::name::Name;
    use x509_cert::serial_number::SerialNumber;
    use x509_cert::spki::SubjectPublicKeyInfoOwned;
    use x509_cert::time::Validity;

    let mut rng = rand_10::rng();
    let priv_key = PrivateKey::new(&mut rng, 2048)
        .map_err(|e| ErrorMostrador::Validacion(format!("RSA test: {e}")))?;
    let signing_key = pkcs1v15::SigningKey::<Sha256>::new(priv_key.clone());
    let pub_key = priv_key.to_public_key();
    let spki = SubjectPublicKeyInfoOwned::from_key(&pub_key)
        .map_err(|e| ErrorMostrador::Validacion(format!("SPKI test: {e}")))?;
    let subject = Name::from_str("CN=Mostrador F11,O=Mostrador,C=AR")
        .map_err(|e| ErrorMostrador::Validacion(format!("DN test: {e}")))?;
    let serial = SerialNumber::from(11_u32);
    let validity = Validity::from_now(StdDuration::from_secs(30 * 86_400))
        .map_err(|e| ErrorMostrador::Validacion(format!("Validez test: {e}")))?;
    let profile = Root::new(true, subject)
        .map_err(|e| ErrorMostrador::Validacion(format!("Profile test: {e}")))?;
    let builder = CertificateBuilder::new(profile, serial, validity, spki)
        .map_err(|e| ErrorMostrador::Validacion(format!("Builder test: {e}")))?;
    let cert = builder
        .build(&signing_key)
        .map_err(|e| ErrorMostrador::Validacion(format!("Build cert test: {e}")))?;
    let cert_pem = cert
        .to_pem(LineEnding::LF)
        .map_err(|e| ErrorMostrador::Validacion(format!("Cert PEM test: {e}")))?;
    let key_pem = priv_key
        .to_pkcs8_pem(LineEnding::LF)
        .map_err(|e| ErrorMostrador::Validacion(format!("Key PEM test: {e}")))?
        .to_string();
    Ok((cert_pem, key_pem))
}
