//! Pruebas de integración de Fase 8 (perfil, WebP, SKU, CSV, DR, comprobantes, series, turno y compras).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Cursor;

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
use image::{ImageFormat, Rgba, RgbaImage};

use crate::catalogo::compras::{
    obtener_ultimo_costo_producto, registrar_compra, CompraItemEntrada, RegistrarCompraEntrada,
};
use crate::catalogo::imagenes::{
    eliminar_imagen_producto, guardar_imagen_producto, limpiar_imagenes_huerfanas,
    obtener_imagen_data_url,
};
use crate::catalogo::importacion_csv::{
    exportar_csv_reporte, importar_productos_csv, previsualizar_importacion_csv,
};
use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::catalogo::series::{
    guardar_serie_producto, listar_series_producto, EntradaSerieProducto,
};
use crate::catalogo::sku::{generar_skus_faltantes, previsualizar_proximo_sku, ContextoSku};
use crate::db::perfil::{
    guardar_perfil_comercio, obtener_perfil_completo, obtener_perfil_publico, PerfilComercioEntrada,
};
use crate::db::BaseDatos;
use crate::impresion::comprobante::{
    datos_ticket_desde_comprobante, datos_ticket_reporte_z, obtener_comprobante_venta,
};
use crate::impresion::escpos::{comando_qr_escpos, generar_bytes_ticket, ConfigImpresora};
use crate::reportes::respaldos::{
    crear_respaldo_comprimido, debe_ejecutar_respaldo_automatico, listar_respaldos,
    sanitizar_nombre_respaldo,
};
use crate::seguridad;
use crate::transacciones::caja::{self, EntradaAbrirTurno};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, EntradaItemVenta, EntradaPagoVenta,
};

fn perfil_base() -> PerfilComercioEntrada {
    PerfilComercioEntrada {
        nombre_comercio: "Almacén Don Julio".to_string(),
        subtitulo: "Barrio Norte".to_string(),
        rubro_activo: "almacen_fiambreria".to_string(),
        razon_social: "Don Julio SRL".to_string(),
        cuit: "20-11111111-2".to_string(),
        condicion_iva: "responsable_inscripto".to_string(),
        ingresos_brutos: "901-123456-7".to_string(),
        inicio_actividades: "2020-05-01".to_string(),
        direccion: "Av. Santa Fe 1234, CABA".to_string(),
        telefono: "+54 11 4567-8900".to_string(),
        email: "hola@donjulio.com.ar".to_string(),
        contacto: "@donjulio".to_string(),
        encabezado_ticket: "Bienvenidos".to_string(),
        pie_ticket: "Gracias por elegirnos".to_string(),
        politica_cambio: "Cambios en 15 días con ticket.".to_string(),
        ancho_ticket: "58".to_string(),
        moneda_simbolo: "$".to_string(),
        tema: "obsidiana".to_string(),
        mod_variantes: true,
        mod_balanzas_ean13: true,
        mod_lotes_vencimientos: true,
        mod_series_garantia: true,
        mod_listas_precios: true,
        mod_combos_promos: true,
        mod_cuentas_corrientes: true,
        mod_arca_fiscal: false,
        formato_sku_modo: "secuencial".to_string(),
        formato_sku_prefijo: "ALM".to_string(),
        formato_sku_separador: "-".to_string(),
        formato_sku_ancho: 4,
        formato_sku_plantilla: "{CAT:3}-{NOM:3}-{NUM}".to_string(),
        sku_inmutable_impreso: true,
        sku_secuencia: 1,
        redondeo_comercial_centavos: 500,
        impresion_automatica: false,
        abrir_cajon_efectivo: true,
        copias_ticket: 2,
        copias_a4: 1,
        alerta_suba_costo_bps: 1500,
        codepage_escpos: 19,
        preferencias_json: "{\"atajos\":true}".to_string(),
        onboarding_completado: true,
    }
}

fn producto_entrada(
    sku: &str,
    nombre: &str,
    precio: i64,
    costo: i64,
    stock: i64,
) -> GuardarProductoEntrada {
    GuardarProductoEntrada {
        id: None,
        sku: sku.to_string(),
        nombre: nombre.to_string(),
        variante: String::new(),
        marca: "La Serenísima".to_string(),
        ubicacion: String::new(),
        categoria_id: Some(1),
        proveedor_id: None,
        unidad_id: None,
        alicuota_iva_id: None,
        costo_centavos: Some(costo),
        precio_centavos: precio,
        stock_milli: stock,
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
    }
}

fn temp_dir_unico(prefijo: &str) -> std::path::PathBuf {
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    std::env::temp_dir().join(format!(
        "mostrador_{prefijo}_{}_{nanos}",
        std::process::id()
    ))
}

#[test]
fn perfil_comercio_valida_y_protege_vista_publica() {
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    // Rechaza CUIT inválido, tema inválido y redondeo inválido
    let mut malo = perfil_base();
    malo.cuit = "20-11111111-9".to_string();
    assert!(bd
        .con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &malo))
        .is_err());

    let mut malo_tema = perfil_base();
    malo_tema.tema = "neon".to_string();
    assert!(bd
        .con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &malo_tema))
        .is_err());

    let mut malo_red = perfil_base();
    malo_red.redondeo_comercial_centavos = 777;
    assert!(bd
        .con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &malo_red))
        .is_err());

    // Guarda perfil válido (normaliza "58" -> "58mm")
    let guardado = bd
        .con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &perfil_base()))
        .unwrap();
    assert_eq!(guardado.ancho_ticket, "58mm");
    assert_eq!(guardado.tema, "obsidiana");
    assert_eq!(guardado.cuit, "20-11111111-2");
    assert!(guardado.onboarding_completado);
    assert!(!guardado.publico);

    // Vista pública oculta datos fiscales/contacto
    let pub_v = bd
        .con_conexion(|conn| obtener_perfil_publico(conn))
        .unwrap();
    assert!(pub_v.publico);
    assert_eq!(pub_v.nombre_comercio, "Almacén Don Julio");
    assert_eq!(pub_v.tema, "obsidiana");
    assert_eq!(pub_v.cuit, "");
    assert_eq!(pub_v.email, "");
}

#[test]
fn imagenes_webp_valida_magic_elimina_exif_y_deduplica() {
    let dir = temp_dir_unico("img");
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    let prod = bd
        .con_conexion(|conn| {
            guardar_producto(
                conn,
                &actor,
                &producto_entrada("IMG-01", "Café Molido", 500_000, 300_000, 10_000),
            )
        })
        .unwrap();

    // Rechaza SVG/HTML/ejecutables aunque tengan base64 válido
    let svg_b64 = BASE64_STD
        .encode(b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    assert!(bd
        .con_conexion(|conn| guardar_imagen_producto(
            conn,
            &actor,
            &dir,
            prod.producto.id,
            &svg_b64,
            None
        ))
        .is_err());
    let exe_b64 = BASE64_STD.encode(b"MZ\x90\x00\x03\x00\x00\x00");
    assert!(bd
        .con_conexion(|conn| guardar_imagen_producto(
            conn,
            &actor,
            &dir,
            prod.producto.id,
            &exe_b64,
            None
        ))
        .is_err());

    // Construye un PNG real 900x600 con degradado y un JPEG 900x600 con segmento APP1 EXIF falso
    let mut img_buf = RgbaImage::new(900, 600);
    for (x, y, px) in img_buf.enumerate_pixels_mut() {
        let r = u8::try_from((x * 255) / 900).unwrap_or(0);
        let g = u8::try_from((y * 255) / 600).unwrap_or(0);
        let b = u8::try_from(((x + y) * 127) / 1500).unwrap_or(0);
        *px = Rgba([r, g, b, 255]);
    }
    let mut png_bytes = Vec::new();
    img_buf
        .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .unwrap();
    let png_b64 = BASE64_STD.encode(&png_bytes);

    let g1 = bd
        .con_conexion(|conn| {
            guardar_imagen_producto(conn, &actor, &dir, prod.producto.id, &png_b64, None)
        })
        .unwrap();
    assert!(!g1.deduplicada);
    assert!(g1.thumb_bytes < 25 * 1024, "thumb={} bytes", g1.thumb_bytes);
    assert!(g1.full_bytes < 120 * 1024, "full={} bytes", g1.full_bytes);
    assert_eq!(g1.alt, "Café Molido");

    // Re-subir la misma imagen deduplica por SHA-256
    let g2 = bd
        .con_conexion(|conn| {
            guardar_imagen_producto(
                conn,
                &actor,
                &dir,
                prod.producto.id,
                &png_b64,
                Some("Café Premium"),
            )
        })
        .unwrap();
    assert!(g2.deduplicada);
    assert_eq!(g1.hash, g2.hash);
    assert_eq!(g2.alt, "Café Premium");

    // JPEG con marcador APP1 EXIF inyectado: al recodificar a WebP NO debe contener "Exif"
    let rgb = image::DynamicImage::ImageRgba8(img_buf).to_rgb8();
    let mut jpg_bytes = Vec::new();
    rgb.write_to(&mut Cursor::new(&mut jpg_bytes), ImageFormat::Jpeg)
        .unwrap();
    let exif_seg: &[u8] = b"\xFF\xE1\x00\x10Exif\x00\x00GPS_SECRET";
    let mut jpg_con_exif = Vec::with_capacity(jpg_bytes.len() + exif_seg.len());
    jpg_con_exif.extend_from_slice(&jpg_bytes[..2]);
    jpg_con_exif.extend_from_slice(exif_seg);
    jpg_con_exif.extend_from_slice(&jpg_bytes[2..]);
    let jpg_b64 = BASE64_STD.encode(&jpg_con_exif);
    let gj = bd
        .con_conexion(|conn| {
            guardar_imagen_producto(conn, &actor, &dir, prod.producto.id, &jpg_b64, None)
        })
        .unwrap();
    let data_url = obtener_imagen_data_url(&dir, &gj.hash, "full").unwrap();
    assert!(data_url.starts_with("data:image/webp;base64,"));
    let webp_dec = BASE64_STD
        .decode(data_url.trim_start_matches("data:image/webp;base64,"))
        .unwrap();
    assert!(!webp_dec.windows(4).any(|w| w == b"Exif"));
    assert!(!webp_dec.windows(10).any(|w| w == b"GPS_SECRET"));

    // Path traversal rechazado
    assert!(obtener_imagen_data_url(&dir, "../mostrador", "full").is_err());

    // Al quitar referencia, limpiar huérfanas borra thumb+full
    bd.con_conexion(|conn| eliminar_imagen_producto(conn, prod.producto.id))
        .unwrap();
    let borradas = bd
        .con_conexion(|conn| limpiar_imagenes_huerfanas(conn, &dir))
        .unwrap();
    assert!(borradas >= 2);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[test]
fn generador_sku_cinco_modos_colisiones_y_faltantes() {
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    let ctx = ContextoSku {
        categoria_id: Some(1),
        nombre: Some("Ñoquis de Papa".to_string()),
        marca: Some("Matarazzo".to_string()),
        talle: Some("M".to_string()),
        color: Some("Azul".to_string()),
        codigo_barras: Some("7790895000997".to_string()),
    };

    for (modo, esperado) in [
        ("manual", "NOQUIS-0001"),
        ("secuencial", "ALM-0001"),
        ("categoria", "GEN-0001"),
        ("plantilla", "GEN-NOQ-0001"),
        ("codigo_barras", "7790895000997"),
    ] {
        let mut perf = perfil_base();
        perf.formato_sku_modo = modo.to_string();
        perf.sku_secuencia = 1;
        bd.con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &perf))
            .unwrap();
        let got = bd
            .con_conexion(|conn| previsualizar_proximo_sku(conn, &ctx))
            .unwrap();
        assert_eq!(got, esperado, "modo={modo}");
    }

    // Colisión -> sufijo -02
    let mut perf = perfil_base();
    perf.formato_sku_modo = "secuencial".to_string();
    perf.sku_secuencia = 1;
    bd.con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &perf))
        .unwrap();
    bd.con_conexion(|conn| {
        guardar_producto(
            conn,
            &actor,
            &producto_entrada("ALM-0001", "Producto existente", 10_000, 5_000, 1_000),
        )
    })
    .unwrap();
    let con_colision = bd
        .con_conexion(|conn| previsualizar_proximo_sku(conn, &ctx))
        .unwrap();
    assert_eq!(con_colision, "ALM-0001-02");

    // Producto temporal TMP-* recibe SKU automático
    let tmp_p = bd
        .con_conexion(|conn| {
            guardar_producto(
                conn,
                &actor,
                &producto_entrada("TMP-999", "Fideos", 10_000, 5_000, 1_000),
            )
        })
        .unwrap();
    let gen = bd.con_conexion(generar_skus_faltantes).unwrap();
    assert_eq!(gen, 1);
    let nuevo_sku: String = bd
        .con_conexion(|conn| {
            Ok(conn.query_row(
                "SELECT sku FROM productos WHERE id = ?1",
                [tmp_p.producto.id],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(nuevo_sku, "ALM-0001-02");
}

#[test]
fn csv_importacion_y_exportacion_neutraliza_formulas() {
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    let csv_in = "\u{FEFF}sku;nombre;categoria;precio;costo;stock;codigo_barras\r\n\
                  ;Yerba Suave;Infusiones;4500,50;3000,00;12,5;7790895000997\r\n\
                  PEL-01;=CMD|' /C calc'!A0;Varios;100,00;50,00;1;\r\n\
                  ;SinPrecio;Varios;-5,00;1,00;1;\r\n";

    let prev = bd
        .con_conexion(|conn| previsualizar_importacion_csv(conn, csv_in))
        .unwrap();
    assert_eq!(prev.delimitador, ";");
    assert_eq!(prev.validas, 2);
    assert_eq!(prev.errores.len(), 1);

    let res = bd
        .con_conexion(|conn| importar_productos_csv(conn, &actor, csv_in, false))
        .unwrap();
    assert_eq!(res.creados, 2);
    assert_eq!(res.omitidos, 1);

    let exp = bd
        .con_conexion(|conn| exportar_csv_reporte(conn, &actor, "stock", None, None))
        .unwrap();
    assert!(exp.contenido_csv.starts_with('\u{FEFF}'));
    assert!(exp.contenido_csv.contains("'=CMD|' /C calc'!A0"));
    assert!(!exp.contenido_csv.contains(";=CMD|"));
}

#[test]
fn respaldos_scheduler_y_restauracion_atomica_tempdir() {
    let dir = temp_dir_unico("dr");
    let bd = BaseDatos::abrir(&dir).unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    // Guardar producto "Antes" y crear respaldo
    bd.con_conexion(|conn| {
        guardar_producto(
            conn,
            &actor,
            &producto_entrada("BK-01", "Original", 10_000, 5_000, 1_000),
        )
    })
    .unwrap();
    assert!(bd
        .con_conexion(|conn| debe_ejecutar_respaldo_automatico(conn))
        .unwrap());
    let arch = bd
        .con_conexion(|conn| crear_respaldo_comprimido(conn, &dir))
        .unwrap();
    assert!(arch.nombre.ends_with(".sqlite.gz"));
    assert!(!bd
        .con_conexion(|conn| debe_ejecutar_respaldo_automatico(conn))
        .unwrap());

    // Agregar producto "Despues"
    bd.con_conexion(|conn| {
        guardar_producto(
            conn,
            &actor,
            &producto_entrada("BK-02", "Posterior", 20_000, 10_000, 2_000),
        )
    })
    .unwrap();

    // Rechazar path traversal y archivo corrupto
    assert!(sanitizar_nombre_respaldo("../mostrador.db").is_err());
    assert!(bd.restaurar_respaldo("../mostrador.db").is_err());

    let corrupto = dir.join("respaldos").join("mostrador_corrupto.sqlite.gz");
    std::fs::write(&corrupto, b"no-es-gzip-valido").unwrap();
    assert!(bd
        .restaurar_respaldo("mostrador_corrupto.sqlite.gz")
        .is_err());

    // Restaurar respaldo real -> BK-02 desaparece y existe pre_restore_*
    let res = bd.restaurar_respaldo(&arch.nombre).unwrap();
    assert!(res.restaurado);
    assert!(res.requiere_reinicio);
    assert!(res.respaldo_previo.starts_with("pre_restore_"));

    let total_prods: i64 = bd
        .con_conexion(
            |conn| Ok(conn.query_row("SELECT COUNT(*) FROM productos", [], |r| r.get(0))?),
        )
        .unwrap();
    assert_eq!(total_prods, 1);

    let lista = listar_respaldos(&dir).unwrap();
    assert!(lista.iter().any(|a| a.nombre == res.respaldo_previo));
    assert!(lista.iter().all(|a| a.creado_en.contains("-03:00")));

    bd.cerrar_limpiamente();
    drop(bd);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[test]
fn comprobante_rg1415_series_turno_dia_anterior_compras_y_mod_cc() {
    let bd = BaseDatos::en_memoria().unwrap();
    let actor = bd
        .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
        .unwrap();

    bd.con_conexion(|conn| {
        guardar_perfil_comercio(conn, &actor, &perfil_base())?;
        // Desactivar descuento efectivo en este test para validar total exacto
        conn.execute(
            "UPDATE medios_pago SET ajuste_bps = 0 WHERE codigo = 'efectivo'",
            [],
        )?;
        Ok(())
    })
    .unwrap();

    let prod = bd
        .con_conexion(|conn| {
            guardar_producto(
                conn,
                &actor,
                &producto_entrada("EL-01", "Auriculares BT", 100_000, 50_000, 5_000),
            )
        })
        .unwrap();

    // Compras: lote + alerta de suba de costo + actualizar precio venta
    let compra = bd
        .con_conexion(|conn| {
            registrar_compra(
                conn,
                &actor,
                &RegistrarCompraEntrada {
                    proveedor_id: None,
                    proveedor_nombre: "Distribuidora Sur".to_string(),
                    nro_comprobante: "FC-0001".to_string(),
                    pagado_de_caja: false,
                    actualizar_costo: true,
                    actualizar_precio_venta: true,
                    nota: String::new(),
                    items: vec![CompraItemEntrada {
                        producto_id: Some(prod.producto.id),
                        sku: "EL-01".to_string(),
                        nombre: "Auriculares BT".to_string(),
                        cantidad_milli: 2_000,
                        costo_unit_centavos: 70_000, // +40% > 15% umbral
                        lote: "L2027".to_string(),
                        vence_el: "2027-12-31".to_string(),
                        nuevo_precio_venta_centavos: Some(120_000),
                    }],
                },
            )
        })
        .unwrap();
    assert_eq!(compra.alertas_suba_costo.len(), 1);
    assert_eq!(compra.alertas_suba_costo[0].suba_bps, 4000);

    let ult_c = bd
        .con_conexion(|conn| obtener_ultimo_costo_producto(conn, prod.producto.id))
        .unwrap();
    assert_eq!(ult_c.ultimo_costo_compra_centavos, Some(70_000));
    assert_eq!(ult_c.precio_venta_centavos, 120_000);

    // Abrir turno y probar es_turno_dia_anterior
    let turno = bd
        .con_conexion(|conn| {
            caja::abrir_turno(
                conn,
                &actor,
                &EntradaAbrirTurno {
                    fondo_inicial_centavos: 50_000,
                    nota: String::new(),
                },
            )
        })
        .unwrap();
    assert!(!turno.es_turno_dia_anterior);

    // Confirmar venta y comprobar RG 1415 X (sin CAE/QR inventado) + Ticket de cambio sin precios
    let venta = bd
        .con_conexion(|conn| {
            ventas::confirmar_venta(
                conn,
                &actor,
                &EntradaConfirmarVenta {
                    items: vec![EntradaItemVenta {
                        producto_id: Some(prod.producto.id),
                        variante_id: None,
                        sku: "EL-01".to_string(),
                        nombre: "Auriculares BT".to_string(),
                        variante: String::new(),
                        unidad: "u.".to_string(),
                        cantidad_milli: 1_000,
                        precio_unit_centavos: 120_000,
                        costo_unit_centavos: 70_000,
                        alicuota_iva_bps: 2100,
                        nota: String::new(),
                    }],
                    pagos: vec![EntradaPagoVenta {
                        medio_pago_codigo: "efectivo".to_string(),
                        monto_centavos: 120_000,
                        cuotas: 1,
                        referencia: String::new(),
                    }],
                    descuento_bps: 0,
                    cliente_id: None,
                    abonado_centavos: 150_000,
                    nota: String::new(),
                    presupuesto_origen_id: None,
                    clave_sesion_carrito: String::new(),
                    token_autorizacion: None,
                    lista_precio_id: None,
                },
            )
        })
        .unwrap();

    // Series: guardar serie única y rechazar duplicado
    let serie = bd
        .con_conexion(|conn| {
            guardar_serie_producto(
                conn,
                &actor,
                &EntradaSerieProducto {
                    id: None,
                    producto_id: prod.producto.id,
                    variante_id: None,
                    serie: "SN-ABC-001".to_string(),
                    estado: "vendida".to_string(),
                    venta_id: Some(venta.id),
                    garantia_dias: 365,
                    nota: "Garantía oficial".to_string(),
                },
            )
        })
        .unwrap();
    assert_eq!(serie.serie, "SN-ABC-001");
    assert!(bd
        .con_conexion(|conn| {
            guardar_serie_producto(
                conn,
                &actor,
                &EntradaSerieProducto {
                    id: None,
                    producto_id: prod.producto.id,
                    variante_id: None,
                    serie: "sn-abc-001".to_string(),
                    estado: "disponible".to_string(),
                    venta_id: None,
                    garantia_dias: 180,
                    nota: String::new(),
                },
            )
        })
        .is_err());
    let series_p = bd
        .con_conexion(|conn| listar_series_producto(conn, prod.producto.id))
        .unwrap();
    assert_eq!(series_p.len(), 1);

    let cmp = bd
        .con_conexion(|conn| obtener_comprobante_venta(conn, venta.id))
        .unwrap();
    assert!(!cmp.es_fiscal);
    assert_eq!(cmp.tipo, "X");
    assert!(cmp
        .leyenda_fiscal
        .contains("DOCUMENTO NO VÁLIDO COMO FACTURA"));
    assert_eq!(cmp.cae, None);
    assert_eq!(cmp.qr_url, None);
    assert_eq!(cmp.emisor.nombre_comercio, "Almacén Don Julio");
    assert_eq!(cmp.items[0].series, vec!["SN-ABC-001".to_string()]);
    assert_eq!(cmp.items[0].lote, "L2027");

    let tk_cambio = datos_ticket_desde_comprobante(&cmp, true);
    assert!(tk_cambio.total_texto.is_empty());
    assert!(tk_cambio.pagos.is_empty());
    assert!(tk_cambio.items[0].total_texto.is_empty());

    let bytes_z = generar_bytes_ticket(
        &datos_ticket_reporte_z(&cmp.emisor.nombre_comercio, &cmp.emisor.cuit, &turno),
        &ConfigImpresora::default(),
    );
    assert!(!bytes_z.is_empty());

    // QR ESC/POS demasiado largo rechazado limpiamente
    assert!(comando_qr_escpos(&"A".repeat(70_000)).is_err());

    // Simular turno abierto ayer -> es_turno_dia_anterior == true
    bd.con_conexion(|conn| {
        conn.execute(
            "UPDATE turnos_caja SET abierto_en = '2020-01-01 08:00:00' WHERE id = ?1",
            [turno.id],
        )?;
        Ok(())
    })
    .unwrap();
    let t_viejo = bd
        .con_conexion(|conn| caja::obtener_turno_activo(conn, &actor))
        .unwrap()
        .unwrap();
    assert!(t_viejo.es_turno_dia_anterior);

    // mod_cuentas_corrientes desactivado rechaza nuevas ventas fiadas
    let mut perf_sin_cc = perfil_base();
    perf_sin_cc.mod_cuentas_corrientes = false;
    bd.con_conexion(|conn| guardar_perfil_comercio(conn, &actor, &perf_sin_cc))
        .unwrap();
    let err_fiado = bd.con_conexion(|conn| {
        ventas::confirmar_venta(
            conn,
            &actor,
            &EntradaConfirmarVenta {
                items: vec![EntradaItemVenta {
                    producto_id: Some(prod.producto.id),
                    variante_id: None,
                    sku: "EL-01".to_string(),
                    nombre: "Auriculares BT".to_string(),
                    variante: String::new(),
                    unidad: "u.".to_string(),
                    cantidad_milli: 1_000,
                    precio_unit_centavos: 120_000,
                    costo_unit_centavos: 70_000,
                    alicuota_iva_bps: 2100,
                    nota: String::new(),
                }],
                pagos: vec![EntradaPagoVenta {
                    medio_pago_codigo: "fiado".to_string(),
                    monto_centavos: 120_000,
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
        )
    });
    assert!(err_fiado.is_err());
    assert!(err_fiado
        .unwrap_err()
        .to_string()
        .contains("Cuentas Corrientes"));

    // Lectura histórica sigue funcionando
    let _perf_ok = bd
        .con_conexion(|conn| obtener_perfil_completo(conn))
        .unwrap();
}
