//! Módulo de catálogo dinámico, precios, promociones, balanzas EAN-13 y compras (Fase 3).

pub mod auxiliares;
pub mod balanza;
pub mod compras;
pub mod imagenes;
pub mod importacion_csv;
pub mod precios;
pub mod productos;
pub mod series;
pub mod sku;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::balanza::{parsear_ean13_balanza, validar_digito_ean13, ConfigBalanza};
    use super::compras::{
        guardar_proveedor, registrar_compra, CompraItemEntrada, Proveedor, RegistrarCompraEntrada,
    };
    use super::precios::{
        aplicar_aumento_masivo, calcular_nuevo_valor, previsualizar_aumento_masivo,
        FiltroAumentoMasivo,
    };
    use super::productos::{guardar_producto, GuardarProductoEntrada};
    use crate::db::BaseDatos;
    use crate::seguridad;

    #[test]
    fn parsea_ean13_balanza_peso_y_precio() {
        let cfg = ConfigBalanza::default();
        // Prefijo 20, PLU 00123, peso 01500 (1.500 kg), DV calculado = 5
        let base_peso = "200012301500";
        let suma: u32 = base_peso
            .bytes()
            .enumerate()
            .map(|(i, b)| {
                let d = u32::from(b - b'0');
                if i % 2 == 0 {
                    d
                } else {
                    d * 3
                }
            })
            .sum();
        let dv = (10 - (suma % 10)) % 10;
        let codigo_peso = format!("{base_peso}{dv}");
        assert!(validar_digito_ean13(&codigo_peso));

        let lectura = parsear_ean13_balanza(&codigo_peso, &cfg).unwrap();
        assert_eq!(lectura.modo, "peso");
        assert_eq!(lectura.codigo_plu, "123");
        assert_eq!(lectura.cantidad_milli, Some(1500));
        assert!(lectura.digito_verificador_valido);

        // Prefijo 21, PLU 00045, importe 12500 ($125,00)
        let codigo_precio = "2100045125000";
        let lectura_p = parsear_ean13_balanza(codigo_precio, &cfg).unwrap();
        assert_eq!(lectura_p.modo, "precio");
        assert_eq!(lectura_p.codigo_plu, "45");
        assert_eq!(lectura_p.importe_centavos, Some(12_500));
    }

    #[test]
    fn aumento_masivo_con_redondeo_e_historial() {
        assert_eq!(calcular_nuevo_valor(10_000, 1_500, 1_000), 12_000);
        assert_eq!(calcular_nuevo_valor(10_000, 1_200, 0), 11_200);

        let bd = BaseDatos::en_memoria().unwrap();
        let actor = bd
            .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
            .unwrap();

        let prod = bd
            .con_conexion(|conn| {
                guardar_producto(
                    conn,
                    &actor,
                    &GuardarProductoEntrada {
                        id: None,
                        sku: "YERBA-1K".to_string(),
                        nombre: "Yerba 1kg".to_string(),
                        variante: String::new(),
                        marca: "Playadito".to_string(),
                        ubicacion: String::new(),
                        categoria_id: None,
                        proveedor_id: None,
                        unidad_id: None,
                        alicuota_iva_id: None,
                        costo_centavos: Some(300_000),
                        precio_centavos: 400_000,
                        stock_milli: 10_000,
                        stock_min_milli: 2_000,
                        stock_obj_milli: 20_000,
                        controla_stock: true,
                        es_pesable: false,
                        es_combo: false,
                        favorito: true,
                        activo: true,
                        codigos: Vec::new(),
                        variantes: Vec::new(),
                        lotes: Vec::new(),
                        combo_componentes: Vec::new(),
                    },
                )
            })
            .unwrap();

        let filtro = FiltroAumentoMasivo {
            categoria_id: None,
            proveedor_id: None,
            campo: "precio".to_string(),
            porcentaje_bps: 1_000,
            redondeo_multiplo_centavos: 1_000,
            motivo: "Ajuste lista proveedor".to_string(),
        };
        let previa = bd
            .con_conexion(|conn| previsualizar_aumento_masivo(conn, &actor, &filtro))
            .unwrap();
        assert_eq!(previa.len(), 1);
        assert_eq!(previa[0].valor_nuevo_centavos, 440_000);

        let afectados = bd
            .con_conexion(|conn| aplicar_aumento_masivo(conn, &actor, &filtro))
            .unwrap();
        assert_eq!(afectados, 1);

        let prov = bd
            .con_conexion(|conn| {
                guardar_proveedor(
                    conn,
                    &Proveedor {
                        id: 0,
                        nombre: "Distribuidora Sur".to_string(),
                        cuit: String::new(),
                        telefono: String::new(),
                        email: String::new(),
                        direccion: String::new(),
                        nota: String::new(),
                        saldo_centavos: 0,
                        activo: true,
                    },
                )
            })
            .unwrap();

        let compra = bd
            .con_conexion(|conn| {
                registrar_compra(
                    conn,
                    &actor,
                    &RegistrarCompraEntrada {
                        proveedor_id: Some(prov.id),
                        proveedor_nombre: prov.nombre.clone(),
                        nro_comprobante: "FC-A-0001".to_string(),
                        pagado_de_caja: false,
                        actualizar_costo: true,
                        actualizar_precio_venta: false,
                        nota: "Reposición".to_string(),
                        items: vec![CompraItemEntrada {
                            producto_id: Some(prod.producto.id),
                            sku: prod.producto.sku.clone(),
                            nombre: prod.producto.nombre.clone(),
                            cantidad_milli: 5_000,
                            costo_unit_centavos: 320_000,
                            lote: String::new(),
                            vence_el: String::new(),
                            nuevo_precio_venta_centavos: None,
                        }],
                    },
                )
            })
            .unwrap();
        assert_eq!(compra.total_centavos, 1_600_000);
    }

    #[test]
    fn resuelve_codigo_bulto_y_etiqueta_balanza_pos() {
        use super::productos::{resolver_codigo_barras_pos, CodigoBarras};
        let bd = BaseDatos::en_memoria().unwrap();
        let actor = bd
            .con_conexion(|conn| seguridad::resolver_sesion(conn, None))
            .unwrap();

        bd.con_conexion(|conn| {
            guardar_producto(
                conn,
                &actor,
                &GuardarProductoEntrada {
                    id: None,
                    sku: "123".to_string(),
                    nombre: "Queso Tybo".to_string(),
                    variante: String::new(),
                    marca: String::new(),
                    ubicacion: String::new(),
                    categoria_id: None,
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: None,
                    costo_centavos: Some(500_000),
                    precio_centavos: 800_000,
                    stock_milli: 20_000,
                    stock_min_milli: 1_000,
                    stock_obj_milli: 10_000,
                    controla_stock: true,
                    es_pesable: true,
                    es_combo: false,
                    favorito: false,
                    activo: true,
                    codigos: vec![CodigoBarras {
                        id: 0,
                        codigo: "7790001122339".to_string(),
                        es_principal: true,
                        cantidad_bulto_milli: 6_000,
                    }],
                    variantes: Vec::new(),
                    lotes: Vec::new(),
                    combo_componentes: Vec::new(),
                },
            )
        })
        .unwrap();

        let res_bulto = bd
            .con_conexion(|conn| resolver_codigo_barras_pos(conn, &actor, "7790001122339"))
            .unwrap()
            .unwrap();
        assert_eq!(res_bulto.origen, "codigo_barras");
        assert_eq!(res_bulto.cantidad_milli, 6_000);

        let res_balanza = bd
            .con_conexion(|conn| resolver_codigo_barras_pos(conn, &actor, "2000123015002"))
            .unwrap()
            .unwrap();
        assert_eq!(res_balanza.origen, "balanza_peso");
        assert_eq!(res_balanza.cantidad_milli, 1_500);

        // BE-24: dígito verificador de balanza inválido debe rechazarse
        let err_dv =
            bd.con_conexion(|conn| resolver_codigo_barras_pos(conn, &actor, "2000123015005"));
        assert!(err_dv.is_err());
    }

    #[test]
    fn fts5_paginacion_upsert_ids_y_preservacion_costo_rbac() {
        use super::productos::{
            listar_productos, obtener_producto_detalle, CodigoBarras, ComponenteCombo,
            LoteProducto, VarianteProducto,
        };
        let bd = BaseDatos::en_memoria().unwrap();
        let (admin, cajero) = bd
            .con_conexion(|conn| {
                let admin = seguridad::resolver_sesion(conn, None)?;
                let cajero_rol: i64 =
                    conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                        r.get(0)
                    })?;
                let admin_rol: i64 =
                    conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |r| {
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
                // Dar catalog.edit temporalmente al cajero (sin catalog.see_cost) para probar BE-08
                let rol_c = seguridad::listar_roles(conn)?
                    .into_iter()
                    .find(|r| r.id == cajero_rol)
                    .unwrap();
                let mut perms = rol_c.permisos;
                perms.push("catalog.edit".to_string());
                seguridad::guardar_rol(
                    conn,
                    &admin,
                    &seguridad::EntradaRol {
                        id: Some(rol_c.id),
                        codigo: rol_c.codigo,
                        nombre: rol_c.nombre,
                        descripcion: rol_c.descripcion,
                        permisos: perms,
                    },
                )?;
                seguridad::guardar_usuario(
                    conn,
                    &admin,
                    &seguridad::EntradaUsuario {
                        id: None,
                        nombre: "CajeroEdit".to_string(),
                        rol_id: cajero_rol,
                        pin: Some("4321".to_string()),
                        activo: true,
                    },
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
                let a = seguridad::iniciar_sesion(conn, "Mostrador", "123456")?.sesion;
                let c = seguridad::iniciar_sesion(conn, "CajeroEdit", "4321")?.sesion;
                Ok((a, c))
            })
            .unwrap();

        bd.con_conexion(|conn| {
            let p1 = guardar_producto(
                conn,
                &admin,
                &GuardarProductoEntrada {
                    id: None,
                    sku: "COMBO-COMP".to_string(),
                    nombre: "Alfajor Artesanal".to_string(),
                    variante: String::new(),
                    marca: "Sur".to_string(),
                    ubicacion: String::new(),
                    categoria_id: None,
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: None,
                    costo_centavos: Some(120_000),
                    precio_centavos: 250_000,
                    stock_milli: 10_000,
                    stock_min_milli: 1_000,
                    stock_obj_milli: 10_000,
                    controla_stock: true,
                    es_pesable: false,
                    es_combo: false,
                    favorito: false,
                    activo: true,
                    codigos: vec![CodigoBarras {
                        id: 0,
                        codigo: "7790895000997".to_string(),
                        es_principal: true,
                        cantidad_bulto_milli: 1_000,
                    }],
                    variantes: vec![VarianteProducto {
                        id: 0,
                        atributos_json: "{\"sabor\":\"Negro\"}".to_string(),
                        sku_variante: "ALF-NEG".to_string(),
                        stock_milli: 5_000,
                        precio_extra_centavos: 0,
                        activa: true,
                        imagen_hash: String::new(),
                        imagen_alt: String::new(),
                    }],
                    lotes: vec![LoteProducto {
                        id: 0,
                        lote: "L1".to_string(),
                        vence_el: "2027-06-01".to_string(),
                        cantidad_milli: 10_000,
                    }],
                    combo_componentes: Vec::new(),
                },
            )?;
            let cb_id_orig = p1.codigos[0].id;
            let var_id_orig = p1.variantes[0].id;
            let lote_id_orig = p1.lotes[0].id;

            // BE-08 + BE-21: cajero edita enviando costo_centavos=None y mismos IDs de satélites
            let editado = guardar_producto(
                conn,
                &cajero,
                &GuardarProductoEntrada {
                    id: Some(p1.producto.id),
                    sku: "COMBO-COMP".to_string(),
                    nombre: "Alfajor Artesanal Premium".to_string(),
                    variante: String::new(),
                    marca: "Sur".to_string(),
                    ubicacion: String::new(),
                    categoria_id: None,
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: None,
                    costo_centavos: Some(0), // intento de pisar a 0 sin catalog.see_cost
                    precio_centavos: 260_000,
                    stock_milli: 10_000,
                    stock_min_milli: 1_000,
                    stock_obj_milli: 10_000,
                    controla_stock: true,
                    es_pesable: false,
                    es_combo: false,
                    favorito: false,
                    activo: true,
                    codigos: p1.codigos,
                    variantes: p1.variantes,
                    lotes: p1.lotes,
                    combo_componentes: Vec::new(),
                },
            )?;
            assert_eq!(editado.producto.costo_centavos, None);
            assert_eq!(editado.codigos[0].id, cb_id_orig);
            assert_eq!(editado.variantes[0].id, var_id_orig);
            assert_eq!(editado.lotes[0].id, lote_id_orig);

            // Admin confirma que costo real sigue intacto ($1.200)
            let det_admin = obtener_producto_detalle(conn, &admin, p1.producto.id)?;
            assert_eq!(det_admin.producto.costo_centavos, Some(120_000));

            // BE-22: FTS5 + paginación
            let pag = listar_productos(
                conn,
                &admin,
                "Artesanal",
                None,
                true,
                false,
                Some(10),
                Some(0),
            )?;
            assert_eq!(pag.total, 1);
            assert_eq!(pag.items.len(), 1);

            // BE-36: combo no puede tener ciclo consigo mismo
            let err_ciclo = guardar_producto(
                conn,
                &admin,
                &GuardarProductoEntrada {
                    id: Some(p1.producto.id),
                    sku: "COMBO-COMP".to_string(),
                    nombre: "Alfajor Artesanal Premium".to_string(),
                    variante: String::new(),
                    marca: "Sur".to_string(),
                    ubicacion: String::new(),
                    categoria_id: None,
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: None,
                    costo_centavos: Some(120_000),
                    precio_centavos: 260_000,
                    stock_milli: 10_000,
                    stock_min_milli: 1_000,
                    stock_obj_milli: 10_000,
                    controla_stock: true,
                    es_pesable: false,
                    es_combo: true,
                    favorito: false,
                    activo: true,
                    codigos: Vec::new(),
                    variantes: Vec::new(),
                    lotes: Vec::new(),
                    combo_componentes: vec![ComponenteCombo {
                        componente_producto_id: p1.producto.id,
                        cantidad_milli: 1_000,
                    }],
                },
            );
            assert!(err_ciclo.is_err());
            Ok(())
        })
        .unwrap();
    }
}
