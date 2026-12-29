use super::*;
use crate::db::BaseDatos;

#[test]
fn preferencias_ui_fusiona_sin_perder_claves_y_valida_entradas() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    let actor = bd.con_conexion(|conn| seguridad::resolver_sesion(conn, None))?;
    bd.con_conexion(|conn| {
        conn.execute(
            "UPDATE perfil_comercio SET preferencias_json = ?1 WHERE id = 1",
            [r#"{"densidad":"compacta","atajos":true}"#],
        )?;
        let parche =
            serde_json::json!({"paleta": "lino", "tamano_texto": "grande", "tabs": {"ventas": "todo"}});
        let perfil =
            guardar_preferencias_ui(conn, &actor, Some("obsidiana"), Some("lino"), Some(&parche))?;
        let doc: serde_json::Value = serde_json::from_str(&perfil.preferencias_json)
            .map_err(|e| ErrorMostrador::Validacion(e.to_string()))?;
        assert_eq!(perfil.tema, "obsidiana");
        assert_eq!(doc["tema"], "obsidiana");
        assert_eq!(doc["paleta"], "lino");
        assert_eq!(doc["densidad"], "compacta");
        assert_eq!(doc["tamano_texto"], "grande");
        assert_eq!(doc["atajos"], true);
        assert_eq!(doc["tabs"]["ventas"], "todo");
        assert!(guardar_preferencias_ui(
            conn,
            &actor,
            None,
            None,
            Some(&serde_json::json!({"tamano_texto": "gigante"}))
        )
        .is_err());
        assert!(guardar_preferencias_ui(conn, &actor, Some("invalido"), None, None).is_err());
        assert!(guardar_preferencias_ui(conn, &actor, None, Some("invalida"), None).is_err());
        assert!(
            guardar_preferencias_ui(conn, &actor, None, None, Some(&serde_json::json!([1])))
                .is_err()
        );
        let guardado_en: Option<String> = conn.query_row(
            "SELECT tema_guardado_en FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        assert!(guardado_en.is_some());
        Ok(())
    })
}

#[test]
fn preferencias_ui_aisladas_por_usuario_deep_merge_y_tope_64kib() -> Result<(), ErrorMostrador> {
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let cajero_rol: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                r.get(0)
            })?;
        conn.execute(
            "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
                 VALUES ('CajeroPrefs', ?1, '', 1, '2026-12-28 00:00:00')",
            [cajero_rol],
        )?;
        let cajero_id = conn.last_insert_rowid();
        let admin = ContextoSesion {
            usuario_id: 1,
            usuario_nombre: "Admin".to_string(),
            rol_codigo: "admin".to_string(),
            rol_nombre: "Administrador".to_string(),
            permisos: vec!["config.manage".to_string()],
            seguridad_activa: true,
        };
        let cajero = ContextoSesion {
            usuario_id: cajero_id,
            usuario_nombre: "CajeroPrefs".to_string(),
            rol_codigo: "cajero".to_string(),
            rol_nombre: "Cajero".to_string(),
            permisos: vec!["pos.sell".to_string()],
            seguridad_activa: true,
        };

        // Deep-merge preserva sub-claves hermanas dentro de `tabs`.
        let _ = guardar_preferencias_ui(
            conn,
            &cajero,
            Some("obsidiana"),
            Some("argenpos"),
            Some(&serde_json::json!({
                "densidad": "compacta",
                "toast_posicion": "bottom-left",
                "tabs": { "ventas": "todo" }
            })),
        )?;
        let tras_segundo = guardar_preferencias_ui(
            conn,
            &cajero,
            None,
            None,
            Some(&serde_json::json!({
                "tabs": { "productos": "activos" }
            })),
        )?;
        let doc_c: serde_json::Value = serde_json::from_str(&tras_segundo.preferencias_json)?;
        assert_eq!(tras_segundo.tema, "obsidiana");
        assert_eq!(doc_c["tabs"]["ventas"], "todo");
        assert_eq!(doc_c["tabs"]["productos"], "activos");
        assert_eq!(doc_c["toast_posicion"], "bottom-left");

        // El admin conserva su tema global intacto.
        let perfil_admin = obtener_perfil_para_actor(conn, &admin)?;
        assert_eq!(perfil_admin.tema, "papel");
        let doc_a: serde_json::Value = serde_json::from_str(&perfil_admin.preferencias_json)?;
        assert_ne!(doc_a["paleta"], "argenpos");

        // Rechaza enums inválidos y payload > 64 KiB.
        assert!(guardar_preferencias_ui(
            conn,
            &cajero,
            None,
            None,
            Some(&serde_json::json!({ "densidad": "enorme" }))
        )
        .is_err());
        assert!(guardar_preferencias_ui(
            conn,
            &cajero,
            None,
            None,
            Some(&serde_json::json!({ "toast_posicion": "centro-absurdo" }))
        )
        .is_err());
        let gigante = "x".repeat(MAX_PREFERENCIAS_JSON_BYTES + 100);
        assert!(guardar_preferencias_ui(
            conn,
            &cajero,
            None,
            None,
            Some(&serde_json::json!({ "extra": gigante }))
        )
        .is_err());
        Ok(())
    })
}

#[test]
fn guardar_perfil_comercio_no_pisa_ni_mezcla_preferencias_personales() -> Result<(), ErrorMostrador>
{
    let bd = BaseDatos::en_memoria()?;
    bd.con_conexion(|conn| {
        let cajero_rol: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                r.get(0)
            })?;
        conn.execute(
            "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
                 VALUES ('CajeroF5', ?1, '', 1, '2026-12-28 00:00:00')",
            [cajero_rol],
        )?;
        let cajero_id = conn.last_insert_rowid();
        let admin = ContextoSesion {
            usuario_id: 1,
            usuario_nombre: "Admin".to_string(),
            rol_codigo: "admin".to_string(),
            rol_nombre: "Administrador".to_string(),
            permisos: vec!["config.manage".to_string()],
            seguridad_activa: true,
        };
        let cajero = ContextoSesion {
            usuario_id: cajero_id,
            usuario_nombre: "CajeroF5".to_string(),
            rol_codigo: "cajero".to_string(),
            rol_nombre: "Cajero".to_string(),
            permisos: vec!["pos.sell".to_string()],
            seguridad_activa: true,
        };
        // Guardar preferencias personales del admin y del cajero.
        guardar_preferencias_ui(
            conn,
            &admin,
            Some("obsidiana"),
            Some("lino"),
            Some(&serde_json::json!({"tabs": {"ventas": "todo"}})),
        )?;
        guardar_preferencias_ui(
            conn,
            &cajero,
            Some("papel"),
            Some("argenpos"),
            Some(&serde_json::json!({"densidad": "compacta"})),
        )?;
        // Admin guarda el perfil comercial incluyendo claves personales mezcladas y una global.
        let guardado = guardar_perfil_comercio(
            conn,
            &admin,
            &PerfilComercioEntrada {
                nombre_comercio: "Comercio Separado".to_string(),
                subtitulo: String::new(),
                rubro_activo: "general".to_string(),
                razon_social: String::new(),
                cuit: String::new(),
                condicion_iva: "monotributo".to_string(),
                ingresos_brutos: String::new(),
                inicio_actividades: String::new(),
                direccion: String::new(),
                telefono: String::new(),
                email: String::new(),
                contacto: String::new(),
                encabezado_ticket: String::new(),
                pie_ticket: String::new(),
                politica_cambio: String::new(),
                ancho_ticket: "80mm".to_string(),
                moneda_simbolo: "$".to_string(),
                tema: "papel".to_string(),
                mod_variantes: false,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: false,
                mod_series_garantia: false,
                mod_listas_precios: false,
                mod_combos_promos: false,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
                formato_sku_modo: "secuencial".to_string(),
                formato_sku_prefijo: "PROD".to_string(),
                formato_sku_separador: "-".to_string(),
                formato_sku_ancho: 4,
                formato_sku_plantilla: "{CAT:3}-{NOM:3}-{NUM}".to_string(),
                sku_inmutable_impreso: true,
                sku_secuencia: 1,
                redondeo_comercial_centavos: 1000,
                impresion_automatica: false,
                abrir_cajon_efectivo: false,
                copias_ticket: 1,
                copias_a4: 1,
                alerta_suba_costo_bps: 1500,
                codepage_escpos: 19,
                preferencias_json: serde_json::json!({
                    "auto_check_actualizaciones": false,
                    "tema": "obsidiana",
                    "paleta": "lino",
                    "densidad": "compacta",
                    "tabs": {"ventas": "todo"}
                })
                .to_string(),
                onboarding_completado: true,
            },
        )?;
        // En BD global NO deben quedar claves personales.
        let global_raw: String = conn.query_row(
            "SELECT preferencias_json FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let global_doc: serde_json::Value = serde_json::from_str(&global_raw)?;
        assert_eq!(global_doc["auto_check_actualizaciones"], false);
        assert!(global_doc.get("tema").is_none());
        assert!(global_doc.get("paleta").is_none());
        assert!(global_doc.get("densidad").is_none());
        assert!(global_doc.get("tabs").is_none());
        // El admin sigue viendo sus preferencias personales superpuestas sobre las globales.
        let admin_doc: serde_json::Value = serde_json::from_str(&guardado.preferencias_json)?;
        assert_eq!(admin_doc["auto_check_actualizaciones"], false);
        assert_eq!(admin_doc["tema"], "obsidiana");
        assert_eq!(admin_doc["tabs"]["ventas"], "todo");
        // El cajero conserva intactas sus propias preferencias y ve la global.
        let cajero_perfil = obtener_perfil_para_actor(conn, &cajero)?;
        let cajero_doc: serde_json::Value = serde_json::from_str(&cajero_perfil.preferencias_json)?;
        assert_eq!(cajero_doc["auto_check_actualizaciones"], false);
        assert_eq!(cajero_doc["paleta"], "argenpos");
        assert_eq!(cajero_doc["densidad"], "compacta");
        Ok(())
    })
}
