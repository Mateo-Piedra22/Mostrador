//! Pruebas de regresión del Bloque 2 / P1 de la auditoría integral v0.8.0 (M4–M15).

use std::path::PathBuf;

use rusqlite::params;

use crate::catalogo::productos::{
    guardar_producto, GuardarProductoEntrada, LoteProducto, VarianteProducto,
};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::reportes::cifrado_respaldo;
use crate::reportes::respaldos;
use crate::seguridad;
use crate::transacciones::carritos;
use crate::transacciones::clientes;

type TestRes = Result<(), Box<dyn std::error::Error>>;

fn dir_temp(nombre: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir =
        std::env::temp_dir().join(format!("mostrador_{nombre}_{}_{nanos}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn entrada_producto_base(
    id: Option<i64>,
    sku: &str,
    variantes: Vec<VarianteProducto>,
    lotes: Vec<LoteProducto>,
) -> GuardarProductoEntrada {
    GuardarProductoEntrada {
        id,
        sku: sku.to_string(),
        nombre: format!("Producto {sku}"),
        variante: String::new(),
        marca: String::new(),
        ubicacion: String::new(),
        categoria_id: None,
        proveedor_id: None,
        unidad_id: Some(1),
        alicuota_iva_id: Some(1),
        costo_centavos: Some(1000),
        precio_centavos: 2000,
        stock_milli: 5000,
        stock_min_milli: 0,
        stock_obj_milli: 0,
        controla_stock: true,
        es_pesable: false,
        es_combo: false,
        favorito: false,
        activo: true,
        codigos: Vec::new(),
        variantes,
        lotes,
        combo_componentes: Vec::new(),
    }
}

#[test]
fn m7_clave_de_carrito_queda_atada_al_usuario() -> TestRes {
    assert_eq!(
        carritos::clave_sesion_para_actor("default", 1),
        "u1:default"
    );
    assert_ne!(
        carritos::clave_sesion_para_actor("default", 1),
        carritos::clave_sesion_para_actor("default", 2)
    );
    Ok(())
}

#[test]
fn m8_anonimizacion_alcanza_auditoria_carritos_y_cola_pendiente() -> TestRes {
    let bd = BaseDatos::en_memoria()?;
    let pii_nombre = "Juana Pérez";
    let pii_doc = "30111222";
    let pii_email = "juana@example.com";
    Ok(bd.con_conexion(|conn| {
        conn.execute(
            "INSERT INTO clientes (nombre, documento, telefono, email, direccion)
             VALUES (?1, ?2, '1145556666', ?3, 'Calle Falsa 123')",
            params![pii_nombre, pii_doc, pii_email],
        )?;
        let cliente_id = conn.last_insert_rowid();
        let actor = seguridad::resolver_sesion(conn, None)?;
        conn.execute(
            "INSERT INTO auditoria (fecha, usuario_nombre, rol_codigo, accion, detalle)
             VALUES ('2026-12-29 10:00:00', 'sistema', 'sistema', 'nota_cliente', ?1)",
            [format!("Contacto de {pii_nombre} ({pii_email})")],
        )?;
        let carrito_json = serde_json::json!({
            "lineas": [],
            "descuento_bps": 0,
            "cliente_id": cliente_id,
            "nota": format!("Entregar a {pii_nombre}"),
            "presupuesto_origen_id": null
        });
        conn.execute(
            "INSERT INTO carritos_activos (clave_sesion, etiqueta, estado_json, es_espera, actualizado_en)
             VALUES ('default', '', ?1, 0, '2026-12-29 10:00:00')",
            [carrito_json.to_string()],
        )?;
        let payload = serde_json::json!({
            "cliente": { "nombre": pii_nombre, "doc": pii_doc },
            "items": []
        });
        conn.execute(
            "INSERT INTO cola_arca (tipo_comprobante, punto_venta, estado, cae, payload_json, doc_tipo, doc_nro, condicion_iva_receptor_id, creado_en, actualizado_en)
             VALUES (6, 1, 'pendiente', '', ?1, 96, ?2, 1, '2026-12-29T10:00:00-03:00', '2026-12-29T10:00:00-03:00')",
            params![payload.to_string(), pii_doc],
        )?;
        conn.execute(
            "INSERT INTO cola_arca (tipo_comprobante, punto_venta, estado, cae, payload_json, doc_tipo, doc_nro, condicion_iva_receptor_id, creado_en, actualizado_en)
             VALUES (6, 1, 'emitido', '12345678901234', ?1, 96, ?2, 1, '2026-12-29T09:00:00-03:00', '2026-12-29T09:00:00-03:00')",
            params![payload.to_string(), pii_doc],
        )?;
        clientes::anonimizar_cliente(conn, &actor, cliente_id, "Solicitud del titular Ley 25.326")?;
        let detalle_aud: String = conn.query_row(
            "SELECT detalle FROM auditoria WHERE accion = 'nota_cliente'",
            [],
            |r| r.get(0),
        )?;
        assert!(!detalle_aud.contains(pii_nombre));
        assert!(!detalle_aud.contains(pii_email));
        assert!(detalle_aud.contains("DATO SUPRIMIDO"));
        let estado_carrito: String = conn.query_row(
            "SELECT estado_json FROM carritos_activos LIMIT 1",
            [],
            |r| r.get(0),
        )?;
        let valor: serde_json::Value = serde_json::from_str(&estado_carrito)?;
        assert!(valor.get("cliente_id").is_some_and(|v| v.is_null()));
        assert!(!estado_carrito.contains(pii_nombre));
        let (doc_pend, payload_pend): (String, String) = conn.query_row(
            "SELECT doc_nro, payload_json FROM cola_arca WHERE estado = 'pendiente'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(doc_pend, "0");
        assert!(!payload_pend.contains(pii_nombre));
        assert!(!payload_pend.contains(pii_doc));
        let (cae_emitido, payload_emitido): (String, String) = conn.query_row(
            "SELECT cae, payload_json FROM cola_arca WHERE estado = 'emitido'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!(cae_emitido, "12345678901234");
        assert!(payload_emitido.contains(pii_doc));
        Ok(())
    })?)
}

#[test]
fn m5_variantes_y_lotes_no_mutan_stock_sin_kardex() -> TestRes {
    let bd = BaseDatos::en_memoria()?;
    Ok(bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;
        let variante = VarianteProducto {
            id: 0,
            atributos_json: "{\"talle\":\"M\"}".to_string(),
            sku_variante: "SKU-M5-M".to_string(),
            stock_milli: 5000,
            precio_extra_centavos: 0,
            activa: true,
            imagen_hash: String::new(),
            imagen_alt: String::new(),
        };
        let lote = LoteProducto {
            id: 0,
            lote: "L-1".to_string(),
            vence_el: "2027-12-31".to_string(),
            cantidad_milli: 5000,
        };
        let det = guardar_producto(
            conn,
            &actor,
            &entrada_producto_base(None, "SKU-M5", vec![variante], vec![lote]),
        )?;
        let pid = det.producto.id;
        let vid = det
            .variantes
            .first()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta variante creada".to_string()))?
            .id;
        let movs_var: i64 = conn.query_row(
            "SELECT COUNT(*) FROM movimientos_stock WHERE variante_id = ?1",
            [vid],
            |r| r.get(0),
        )?;
        assert_eq!(movs_var, 1);

        let mut variante_edicion = det.variantes[0].clone();
        variante_edicion.stock_milli = 0;
        let mut entrada = entrada_producto_base(
            Some(pid),
            "SKU-M5",
            vec![variante_edicion.clone()],
            det.lotes.clone(),
        );
        entrada.stock_milli = 0;
        let det2 = guardar_producto(conn, &actor, &entrada)?;
        assert_eq!(
            det2.variantes.first().map(|v| v.stock_milli),
            Some(5000),
            "Editar la ficha no debe pisar el stock de la variante"
        );

        variante_edicion.stock_milli = -1;
        entrada.variantes = vec![variante_edicion.clone()];
        assert!(guardar_producto(conn, &actor, &entrada).is_err());

        variante_edicion.stock_milli = 5000;
        entrada.variantes = vec![variante_edicion];
        let mut lote_edicion = det.lotes[0].clone();
        lote_edicion.cantidad_milli = 999;
        entrada.lotes = vec![lote_edicion];
        assert!(guardar_producto(conn, &actor, &entrada).is_err());
        Ok(())
    })?)
}

#[test]
fn m10_respaldo_cifrado_dpapi_local_passphrase_y_zip_webp() -> TestRes {
    let bd = BaseDatos::en_memoria()?;
    let dir = dir_temp("m10_bkp");
    std::fs::create_dir_all(dir.join("imagenes"))?;
    std::fs::write(dir.join("imagenes").join("foto.webp"), b"webp-fake")?;
    std::fs::write(dir.join("imagenes").join("no-incluir.txt"), b"texto")?;

    let arch = respaldos::crear_respaldo_comprimido_sin_lock_con_passphrase(
        &bd,
        &dir,
        Some("clave-portable-m10"),
    )?;
    let ruta_sql = dir.join("respaldos").join(&arch.nombre);
    let bytes_sql = std::fs::read(&ruta_sql)?;
    assert!(cifrado_respaldo::es_respaldo_cifrado(&bytes_sql));
    assert!(
        respaldos::preparar_archivo_restauracion_con_passphrase(&dir, &arch.nombre, None).is_err()
    );
    assert!(respaldos::preparar_archivo_restauracion_con_passphrase(
        &dir,
        &arch.nombre,
        Some("incorrecta")
    )
    .is_err());
    let temp_restore = respaldos::preparar_archivo_restauracion_con_passphrase(
        &dir,
        &arch.nombre,
        Some("clave-portable-m10"),
    )?;
    assert!(temp_restore.exists());
    let _ = std::fs::remove_file(&temp_restore);

    let stem = arch
        .nombre
        .strip_suffix(".sqlite.gz")
        .unwrap_or(&arch.nombre);
    let ruta_zip = dir.join("respaldos").join(format!("{stem}.imagenes.zip"));
    let bytes_zip = std::fs::read(&ruta_zip)?;
    assert!(cifrado_respaldo::es_respaldo_cifrado(&bytes_zip));
    let plano = cifrado_respaldo::descifrar_respaldo(&bytes_zip, Some("clave-portable-m10"))?;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(plano))?;
    assert_eq!(archive.len(), 1);
    let nombre = archive
        .by_index(0)?
        .enclosed_name()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    assert_eq!(nombre, "foto.webp");
    let _ = std::fs::remove_dir_all(&dir);
    Ok(())
}

#[test]
fn m11_respaldo_automatico_pre_migracion_antes_de_abrir() -> TestRes {
    let dir = dir_temp("m11_pre_migracion");
    std::fs::create_dir_all(&dir)?;
    {
        let _bd = BaseDatos::abrir(&dir)?;
    }
    let ruta_db = dir.join("mostrador.db");
    {
        let conn = rusqlite::Connection::open(&ruta_db)?;
        conn.execute("DELETE FROM schema_migrations WHERE version = 18", [])?;
    }
    let _bd = BaseDatos::abrir(&dir)?;
    let dir_resp = dir.join("respaldos");
    let mut backups = Vec::new();
    for entry in std::fs::read_dir(&dir_resp)?.flatten() {
        let nombre = entry.file_name().to_string_lossy().to_string();
        if nombre.starts_with("pre_migracion_") && nombre.ends_with(".sqlite") {
            backups.push(entry.path());
        }
    }
    assert_eq!(backups.len(), 1);
    respaldos::verificar_integridad_sqlite(
        backups
            .first()
            .ok_or_else(|| ErrorMostrador::Validacion("Sin respaldo pre-migración".to_string()))?,
    )?;
    let _ = std::fs::remove_dir_all(&dir);
    Ok(())
}

#[test]
fn v092_regresiones_balanza_anonimizacion_impresora_y_catalogo() -> TestRes {
    let bd = BaseDatos::en_memoria()?;
    Ok(bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;

        // 1. Balanza: decimales > 6 rechazados en guardado y sin pánico en parseo.
        let cfg_bad = crate::catalogo::balanza::ConfigBalanza {
            habilitada: true,
            prefijo_peso: "20".to_string(),
            prefijo_precio: "21".to_string(),
            largo_codigo: 5,
            largo_valor: 5,
            decimales_peso: 40,
            decimales_precio: 2,
        };
        assert!(crate::catalogo::balanza::guardar_config_balanza(conn, &cfg_bad).is_err());
        assert!(crate::catalogo::balanza::parsear_ean13_balanza("2012345012349", &cfg_bad).is_none());

        // 2. Anonimización: no corrompe palabras ni JSON y preserva Factura A pendiente.
        conn.execute(
            "INSERT INTO clientes (nombre, documento, condicion_iva, telefono, email, direccion, activo)
             VALUES ('Ana', '20111222334', 'responsable_inscripto', '', '', '', 1)",
            [],
        )?;
        let cli_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO auditoria (fecha, usuario_id, usuario_nombre, rol_codigo, accion, entidad, entidad_id, detalle)
             VALUES ('2026-12-30T10:00:00-03:00', 1, 'admin', 'admin', 'reporte', 'venta', 1, 'Ganancia semanal de Ana verificada')",
            [],
        )?;
        let payload_fa = serde_json::json!({ "cliente": { "nombre": "Ana", "doc": "20111222334" } });
        conn.execute(
            "INSERT INTO cola_arca (tipo_comprobante, punto_venta, estado, cae, payload_json, doc_tipo, doc_nro, condicion_iva_receptor_id, creado_en, actualizado_en)
             VALUES (1, 1, 'pendiente', '', ?1, 80, '20111222334', 1, '2026-12-30T10:00:00-03:00', '2026-12-30T10:00:00-03:00')",
            params![payload_fa.to_string()],
        )?;
        clientes::anonimizar_cliente(conn, &actor, cli_id, "Pedido titular")?;
        let aud: String = conn.query_row(
            "SELECT detalle FROM auditoria WHERE accion = 'reporte'",
            [],
            |r| r.get(0),
        )?;
        assert!(aud.contains("Ganancia"), "Corrompió palabra ajena: {aud}");
        assert!(aud.contains("semanal"), "Corrompió palabra ajena: {aud}");
        assert!(!aud.contains(" Ana "));
        let doc_fa: String = conn.query_row(
            "SELECT doc_nro FROM cola_arca WHERE tipo_comprobante = 1",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(doc_fa, "20111222334", "No debe degradar Factura A pendiente");

        // 3. Impresora TCP: rechaza puertos fuera de {9100, 9101}.
        let cfg_imp = crate::impresion::escpos::ConfigImpresora {
            tipo_conexion: "tcp".to_string(),
            ancho_mm: 80,
            host_tcp: "192.168.1.50".to_string(),
            puerto_tcp: 22,
            nombre_spooler: String::new(),
            abrir_cajon_efectivo: false,
            cortar_papel: true,
            copias: 1,
            codepage_escpos: 19,
        };
        assert!(crate::impresion::escpos::guardar_config_impresora(conn, &cfg_imp).is_err());

        // 4. Catálogo: filtro `estado=inactivos` y `tipo=simple` devuelven total real desde SQLite.
        let mut ent = entrada_producto_base(None, "INA-001", Vec::new(), Vec::new());
        ent.nombre = "Producto Inactivo".to_string();
        ent.stock_milli = 0;
        ent.activo = false;
        let p_inactivo = guardar_producto(conn, &actor, &ent)?;
        assert!(!p_inactivo.producto.activo);
        let pagina_ina = crate::catalogo::productos::listar_productos_con_filtros(
            conn,
            &actor,
            "",
            None,
            false,
            false,
            Some(50),
            Some(0),
            &crate::catalogo::productos::FiltrosCatalogoExtra {
                estado: Some("inactivos".to_string()),
                solo_sin_stock: Some(true),
                tipo: Some("simple".to_string()),
            },
        )?;
        assert_eq!(pagina_ina.total, 1);
        assert_eq!(pagina_ina.items.len(), 1);
        assert_eq!(pagina_ina.items[0].sku, "INA-001");

        Ok(())
    })?)
}
