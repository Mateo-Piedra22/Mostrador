//! Pruebas de regresión Fase 21: alertas descartables, errores en español,
//! logging de errores del frontend y configuración HID corrupta.

use rusqlite::Connection;

use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
use crate::comandos;
use crate::core::fecha::ahora_local_iso;
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::escaner;
use crate::reportes::operacion;
use crate::seguridad;

/// Crea un producto activo con stock por debajo del mínimo para disparar la alerta agregada.
fn crear_producto_stock_bajo(conn: &mut Connection) -> Result<i64, ErrorMostrador> {
    let actor = seguridad::resolver_sesion(conn, None)?;
    let prod = guardar_producto(
        conn,
        &actor,
        &GuardarProductoEntrada {
            id: None,
            sku: "ALERTA-STOCK-1".to_string(),
            nombre: "Producto con stock bajo".to_string(),
            variante: String::new(),
            marca: String::new(),
            ubicacion: String::new(),
            categoria_id: Some(1),
            proveedor_id: None,
            unidad_id: None,
            alicuota_iva_id: None,
            costo_centavos: Some(10_000),
            precio_centavos: 20_000,
            stock_milli: 1_000,
            stock_min_milli: 2_000,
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

#[test]
fn descartar_alerta_oculta_snooze_vence_y_restaurar_reactiva() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let _ = crear_producto_stock_bajo(conn)?;
        let actor = seguridad::resolver_sesion(conn, None)?;

        let inicial = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(inicial.productos_stock_bajo, 1);
        assert!(inicial.descartadas.is_empty());

        operacion::descartar_alerta(
            conn,
            &actor,
            "productos_stock_bajo",
            None,
            Some(24),
            Some("Aviso conocido"),
        )?;
        let ocultas = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(ocultas.productos_stock_bajo, 0);
        assert_eq!(ocultas.descartadas.len(), 1);
        assert_eq!(ocultas.descartadas[0].id, "productos_stock_bajo");
        assert_eq!(ocultas.descartadas[0].clave_entidad, "");
        assert_eq!(ocultas.descartadas[0].motivo, "Aviso conocido");
        assert!(ocultas.descartadas[0].reaparecer_en.is_some());

        // Simula el vencimiento del aplazamiento: la alerta vuelve a mostrarse y se purga la fila.
        conn.execute(
            "UPDATE alertas_descartadas SET reaparecer_en = '2000-01-01 00:00:00'
             WHERE id = 'productos_stock_bajo'",
            [],
        )?;
        let vencidas = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(vencidas.productos_stock_bajo, 1);
        assert!(vencidas.descartadas.is_empty());
        let filas_restantes: i64 =
            conn.query_row("SELECT COUNT(*) FROM alertas_descartadas", [], |r| r.get(0))?;
        assert_eq!(filas_restantes, 0);

        // Descarte indefinido: permanece oculta hasta restaurar.
        operacion::descartar_alerta(conn, &actor, "productos_stock_bajo", None, None, None)?;
        let indefinido = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(indefinido.productos_stock_bajo, 0);
        assert_eq!(indefinido.descartadas.len(), 1);
        assert!(indefinido.descartadas[0].reaparecer_en.is_none());

        let restauradas = operacion::restaurar_alertas_descartadas(conn, &actor, None, None)?;
        assert_eq!(restauradas, 1);
        let restaurada = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(restaurada.productos_stock_bajo, 1);
        assert!(restaurada.descartadas.is_empty());
        Ok(())
    })
}

#[test]
fn descartar_alerta_rechaza_id_y_snooze_invalidos() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, None)?;

        let err_id = operacion::descartar_alerta(conn, &actor, "id_inventado", None, None, None);
        assert!(matches!(err_id, Err(ErrorMostrador::Validacion(_))));

        let err_cero =
            operacion::descartar_alerta(conn, &actor, "productos_stock_bajo", None, Some(0), None);
        assert!(matches!(err_cero, Err(ErrorMostrador::Validacion(_))));

        let err_alto = operacion::descartar_alerta(
            conn,
            &actor,
            "productos_stock_bajo",
            None,
            Some(721),
            None,
        );
        assert!(matches!(err_alto, Err(ErrorMostrador::Validacion(_))));

        let motivo_largo = "a".repeat(201);
        let err_motivo = operacion::descartar_alerta(
            conn,
            &actor,
            "productos_stock_bajo",
            None,
            None,
            Some(&motivo_largo),
        );
        assert!(matches!(err_motivo, Err(ErrorMostrador::Validacion(_))));

        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM alertas_descartadas", [], |r| r.get(0))?;
        assert_eq!(count, 0);
        Ok(())
    })
}

#[test]
fn registrar_error_front_trunca_y_guarda_fila() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let mensaje_largo = "x".repeat(2500);
        let stack_largo = "s".repeat(5000);
        comandos::insertar_error_front(
            conn,
            "E_FRONT",
            &mensaje_largo,
            Some(&stack_largo),
            Some("panel"),
        )?;
        let (origen, codigo, mensaje, contexto, creado_en): (
            String,
            String,
            String,
            String,
            String,
        ) = conn.query_row(
            "SELECT origen, codigo, mensaje, contexto, creado_en
             FROM registro_errores ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?;
        assert_eq!(origen, "frontend");
        assert_eq!(codigo, "E_FRONT");
        assert_eq!(mensaje.chars().count(), 1000);
        assert!(contexto.chars().count() <= 4000);
        assert!(contexto.contains("panel"));
        assert!(!creado_en.is_empty());
        Ok(())
    })
}

#[test]
fn error_sqlite_unico_se_traduce_a_espanol() -> Result<(), ErrorMostrador> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch(
        "CREATE TABLE prueba_unica (
            id INTEGER PRIMARY KEY,
            codigo TEXT UNIQUE NOT NULL
        );",
    )?;
    conn.execute("INSERT INTO prueba_unica (codigo) VALUES ('A')", [])?;
    let resultado = conn.execute("INSERT INTO prueba_unica (codigo) VALUES ('A')", []);
    let Err(err_sql) = resultado else {
        return Err(ErrorMostrador::Validacion(
            "Se esperaba un error UNIQUE de SQLite.".to_string(),
        ));
    };
    let err = ErrorMostrador::from(err_sql);
    assert!(matches!(&err, ErrorMostrador::BaseDatos(_)));
    assert_eq!(
        err.to_string(),
        "Error de base de datos: Ya existe un registro con ese dato único."
    );
    assert_eq!(err.codigo(), "BASE_DATOS");
    Ok(())
}

#[test]
fn config_hid_corrupta_devuelve_error_en_espanol() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        conn.execute(
            "INSERT INTO configuracion (clave, valor, descripcion, actualizado_en)
             VALUES ('escaner_hid_config', '{json roto', '', ?1)",
            [ahora_local_iso()],
        )?;
        match escaner::obtener_config_escaner_hid(conn) {
            Err(ErrorMostrador::Serializacion(msg)) => {
                assert!(msg.contains("La configuración del lector USB está dañada"));
            }
            _ => {
                return Err(ErrorMostrador::Validacion(
                    "Se esperaba un error de serialización por configuración HID corrupta."
                        .to_string(),
                ));
            }
        }
        Ok(())
    })
}

#[test]
fn descartar_alerta_respeta_clave_entidad_rbac_y_restaurar_individual() -> Result<(), ErrorMostrador>
{
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let _ = crear_producto_stock_bajo(conn)?;
        let cajero_rol_id: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                r.get(0)
            })?;
        conn.execute(
            "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
             VALUES ('CajeroF21', ?1, '', 1, '2026-12-28 00:00:00')",
            [cajero_rol_id],
        )?;
        let cajero_id = conn.last_insert_rowid();
        let admin = seguridad::ContextoSesion {
            usuario_id: 1,
            usuario_nombre: "Admin".to_string(),
            rol_codigo: "admin".to_string(),
            rol_nombre: "Administrador".to_string(),
            permisos: vec!["config.manage".to_string(), "reports.view".to_string()],
            seguridad_activa: true,
        };
        let cajero = seguridad::ContextoSesion {
            usuario_id: cajero_id,
            usuario_nombre: "CajeroF21".to_string(),
            rol_codigo: "cajero".to_string(),
            rol_nombre: "Cajero".to_string(),
            permisos: vec!["pos.sell".to_string()],
            seguridad_activa: true,
        };

        // Descartar entidad concreta SKU-1 NO apaga la alerta agregada.
        operacion::descartar_alerta(
            conn,
            &cajero,
            "productos_stock_bajo",
            Some("SKU-1"),
            None,
            None,
        )?;
        let tras_sku = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(tras_sku.productos_stock_bajo, 1);
        assert_eq!(tras_sku.descartadas.len(), 1);
        assert_eq!(tras_sku.descartadas[0].clave_entidad, "SKU-1");

        // Descartar alerta agregada (clave vacía) sí la oculta.
        operacion::descartar_alerta(conn, &cajero, "productos_stock_bajo", None, None, None)?;
        let tras_agregada = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(tras_agregada.productos_stock_bajo, 0);
        assert_eq!(tras_agregada.descartadas.len(), 2);

        // Restaurar solo SKU-1 deja la agregada descartada.
        let r1 = operacion::restaurar_alertas_descartadas(
            conn,
            &cajero,
            Some("productos_stock_bajo"),
            Some("SKU-1"),
        )?;
        assert_eq!(r1, 1);
        let tras_r1 = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(tras_r1.productos_stock_bajo, 0);
        assert_eq!(tras_r1.descartadas.len(), 1);
        assert_eq!(tras_r1.descartadas[0].clave_entidad, "");

        // Cajero no puede descartar ni restaurar alertas críticas globales.
        assert!(matches!(
            operacion::descartar_alerta(conn, &cajero, "cert_arca_vence_dias", None, None, None),
            Err(ErrorMostrador::PermisoDenegado(_))
        ));
        operacion::descartar_alerta(conn, &admin, "cert_arca_vence_dias", None, None, None)?;
        assert!(matches!(
            operacion::restaurar_alertas_descartadas(
                conn,
                &cajero,
                Some("cert_arca_vence_dias"),
                None
            ),
            Err(ErrorMostrador::PermisoDenegado(_))
        ));

        // Restaurar todas como cajero solo borra no críticas y preserva la crítica de admin.
        let r_caj = operacion::restaurar_alertas_descartadas(conn, &cajero, None, None)?;
        assert_eq!(r_caj, 1);
        let tras_rcaj = operacion::obtener_alertas_operativas(conn)?;
        assert_eq!(tras_rcaj.productos_stock_bajo, 1);
        assert_eq!(tras_rcaj.descartadas.len(), 1);
        assert_eq!(tras_rcaj.descartadas[0].id, "cert_arca_vence_dias");
        Ok(())
    })
}
