//! Módulo de catálogo dinámico, precios, promociones, balanzas EAN-13 y compras (Fase 3).

pub mod auxiliares;
pub mod balanza;
pub mod compras;
pub mod precios;
pub mod productos;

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
                        costo_centavos: 300_000,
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
            .con_conexion(|conn| previsualizar_aumento_masivo(conn, &filtro))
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
                        nota: "Reposición".to_string(),
                        items: vec![CompraItemEntrada {
                            producto_id: Some(prod.producto.id),
                            sku: prod.producto.sku.clone(),
                            nombre: prod.producto.nombre.clone(),
                            cantidad_milli: 5_000,
                            costo_unit_centavos: 320_000,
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
                    costo_centavos: 500_000,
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
                        codigo: "7790001122334".to_string(),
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
            .con_conexion(|conn| resolver_codigo_barras_pos(conn, "7790001122334"))
            .unwrap()
            .unwrap();
        assert_eq!(res_bulto.origen, "codigo_barras");
        assert_eq!(res_bulto.cantidad_milli, 6_000);

        let res_balanza = bd
            .con_conexion(|conn| resolver_codigo_barras_pos(conn, "2000123015005"))
            .unwrap()
            .unwrap();
        assert_eq!(res_balanza.origen, "balanza_peso");
        assert_eq!(res_balanza.cantidad_milli, 1_500);
    }
}
