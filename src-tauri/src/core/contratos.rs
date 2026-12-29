//! Fuente única de verdad (SSOT) contractual embebida desde `fixtures/contratos.json`.

use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Contenido crudo de `fixtures/contratos.json` embebido en tiempo de compilación.
pub const CONTRATOS_JSON: &str = include_str!("../../../fixtures/contratos.json");

/// Entrada contractual de condición frente al IVA (código interno, ID RG 5616 y etiquetas `es-AR`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CondicionIvaContrato {
    /// Código interno estable (`monotributo`, `responsable_inscripto`, `exento`, `consumidor_final`).
    pub codigo: String,
    /// Identificador numérico oficial ARCA RG 5616 (`CondicionIVAReceptorId`).
    pub id_arca: i64,
    /// Etiqueta completa para formularios y comprobantes.
    pub etiqueta: String,
    /// Etiqueta compacta para tablas y chips.
    pub etiqueta_corta: String,
}

/// Umbrales de vencimiento del certificado X.509 de ARCA en días.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UmbralesCertArca {
    /// Días restantes o menos para alerta crítica.
    pub critico: i64,
    /// Días restantes o menos para aviso preventivo.
    pub aviso: i64,
}

/// Topes normativos y límites aritméticos compartidos entre Rust y TypeScript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TopesNormativos {
    /// Tope legal RG 5700/2025 para Consumidor Final sin identificar (en centavos).
    pub rg5700_consumidor_final_centavos: i64,
    /// Opciones permitidas de redondeo comercial en centavos.
    pub redondeo_opciones_centavos: Vec<i64>,
    /// Prefijos válidos de CUIT/CUIL según ARCA.
    pub prefijos_cuit: Vec<String>,
    /// Tope máximo de pesos enteros en `parsear_centavos_es`.
    pub max_pesos_enteros: i64,
    /// Tope máximo de unidades enteras en `parsear_milesimas`.
    pub max_cantidad_entera: i64,
    /// Umbrales en días para alertar vencimiento del certificado ARCA.
    pub umbrales_cert_arca_dias: UmbralesCertArca,
}

/// Límites unificados de paginación y copias entre backend y frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LimitesPaginacion {
    /// Máximo de productos devueltos por `listar_productos_catalogo`.
    pub catalogo: i64,
    /// Tamaño de página predeterminado en catálogo.
    pub catalogo_pagina_default: i64,
    /// Máximo de productos consultables en la vista de etiquetas.
    pub etiquetas: i64,
    /// Tamaño de página predeterminado en etiquetas.
    pub etiquetas_pagina_default: i64,
    /// Máximo de copias por etiqueta individual en la plancha.
    pub copias_etiqueta: i64,
    /// Máximo de copias por comprobante en impresora térmica/perfil.
    pub copias_comprobante: i64,
    /// Máximo de ventas devueltas por consulta de historial.
    pub ventas: i64,
    /// Máximo de productos devueltos en la grilla POS.
    pub ventas_pos: i64,
    /// Cantidad predeterminada en la grilla POS.
    pub ventas_pos_default: i64,
    /// Máximo de devoluciones por consulta.
    pub devoluciones: i64,
    /// Máximo de compras por consulta.
    pub compras: i64,
    /// Máximo de registros de historial de precios.
    pub historial_precios: i64,
    /// Máximo de movimientos de stock por consulta.
    pub movimientos_stock: i64,
    /// Máximo de turnos en historial de caja.
    pub caja_turnos: i64,
    /// Máximo de presupuestos en búsqueda.
    pub presupuestos: i64,
    /// Máximo de eventos de auditoría por consulta.
    pub auditoria: i64,
    /// Máximo de comprobantes en cola fiscal ARCA.
    pub cola_arca: i64,
    /// Máximo de cobros digitales listados.
    pub cobros_digitales: i64,
    /// Máximo de resultados por bloque en búsqueda global (`Ctrl+K`).
    pub busqueda_global: i64,
    /// Máximo de conteos móviles devueltos por consulta.
    pub conteos_moviles: i64,
    /// Límite SQL para clientes (`None` si no se pagina en SQL).
    pub clientes: Option<i64>,
}

/// Configuración multirubro definida en `fixtures/contratos.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PresetRubroContrato {
    /// Identificador del perfil de rubro.
    pub rubro_activo: String,
    /// Variantes por talle, color o atributos libres.
    pub mod_variantes: bool,
    /// Lectura de etiquetas de balanza EAN-13.
    pub mod_balanzas_ean13: bool,
    /// Control de lotes y fechas de vencimiento.
    pub mod_lotes_vencimientos: bool,
    /// Números de serie y garantía por unidad vendida.
    pub mod_series_garantia: bool,
    /// Múltiples listas de precios.
    pub mod_listas_precios: bool,
    /// Combos, kits y promociones por volumen.
    pub mod_combos_promos: bool,
    /// Cuentas corrientes de clientes y proveedores.
    pub mod_cuentas_corrientes: bool,
    /// Facturación electrónica ARCA.
    pub mod_arca_fiscal: bool,
}

/// Esquema completo de `fixtures/contratos.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contratos {
    /// IDs estables de alertas operativas persistibles.
    pub alerta_ids_validas: Vec<String>,
    /// IDs de alertas exclusivas de la interfaz.
    pub alerta_ids_solo_ui: Vec<String>,
    /// Eventos Tauri emitidos por el escáner móvil.
    pub eventos_escaner_movil: Vec<String>,
    /// Eventos Tauri emitidos por el actualizador.
    pub eventos_actualizador: Vec<String>,
    /// Modos permitidos al aplicar conteos móviles.
    pub modos_conteo_movil: Vec<String>,
    /// Motivos de expiración del escáner móvil.
    pub motivos_expiracion_escaner: Vec<String>,
    /// Color semántico predeterminado para categorías nuevas.
    pub color_categoria_default: String,
    /// Condiciones frente al IVA compartidas entre backend y frontend.
    pub condiciones_iva: Vec<CondicionIvaContrato>,
    /// Límites unificados de paginación y copias.
    pub limites_paginacion: LimitesPaginacion,
    /// Topes normativos y límites aritméticos.
    pub topes_normativos: TopesNormativos,
    /// Estados válidos en `cobros_digitales`.
    pub estados_cobro_digital: Vec<String>,
    /// Estados válidos en `cola_arca`.
    pub estados_arca: Vec<String>,
    /// Estados válidos en `producto_series`.
    pub estados_serie: Vec<String>,
    /// Estados válidos en `presupuestos`.
    pub estados_presupuesto: Vec<String>,
    /// Estados válidos en `conteos_moviles`.
    pub estados_conteo_movil: Vec<String>,
    /// Presets multirubro mapeados por clave.
    pub presets_rubro: BTreeMap<String, PresetRubroContrato>,
}

static CONTRATOS_CACHE: OnceLock<Result<Contratos, String>> = OnceLock::new();

/// Devuelve los contratos deserializados desde `fixtures/contratos.json` (cacheado en memoria).
pub fn contratos() -> Result<&'static Contratos, ErrorMostrador> {
    let cache = CONTRATOS_CACHE.get_or_init(|| {
        serde_json::from_str::<Contratos>(CONTRATOS_JSON).map_err(|e| e.to_string())
    });
    match cache {
        Ok(c) => Ok(c),
        Err(msg) => Err(ErrorMostrador::Serializacion(format!(
            "No se pudo leer fixtures/contratos.json: {msg}"
        ))),
    }
}

/// Busca un preset de rubro por su identificador (`None` si no existe).
pub fn preset_rubro(rubro: &str) -> Result<Option<&'static PresetRubroContrato>, ErrorMostrador> {
    Ok(contratos()?.presets_rubro.get(rubro))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;
    use crate::actualizador::EVENTO_PROGRESO_ACTUALIZACION;
    use crate::arca::wsfe::{condicion_iva_receptor_id, TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS};
    use crate::core::dinero::{MAX_CANTIDAD_ENTERA, MAX_PESOS_ENTEROS};
    use crate::core::validacion::validar_cuit_argentino;
    use crate::db::semilla::ModulosRubro;
    use crate::escaner::LIMITE_LISTADO_CONTEOS_MOVILES;
    use crate::reportes::operacion::{
        ALERTA_IDS_VALIDAS, UMBRAL_CERT_ARCA_AVISO_DIAS, UMBRAL_CERT_ARCA_CRITICO_DIAS,
    };

    type TestRes = Result<(), Box<dyn std::error::Error>>;

    fn extraer_valores_check_sql(sql: &str, columna: &str) -> Result<Vec<String>, String> {
        let marca = format!("CHECK ({columna} IN (");
        let inicio = sql
            .find(&marca)
            .ok_or_else(|| format!("No se encontró {marca} en SQL."))?
            + marca.len();
        let resto = sql
            .get(inicio..)
            .ok_or_else(|| "Rango SQL inválido.".to_string())?;
        let fin = resto
            .find("))")
            .ok_or_else(|| format!("No se encontró cierre de {marca}."))?;
        let lista = resto
            .get(..fin)
            .ok_or_else(|| "Lista CHECK SQL inválida.".to_string())?;
        Ok(lista
            .split(',')
            .map(|parte| parte.trim().trim_matches('\'').to_string())
            .filter(|s| !s.is_empty())
            .collect())
    }

    fn construir_cuit_con_dv(prefijo: &str) -> Result<String, String> {
        let pesos = [5_u32, 4, 3, 2, 7, 6, 5, 4, 3, 2];
        for cuerpo in 0_u32..100 {
            let base = format!("{prefijo}{cuerpo:08}");
            let suma: u32 = pesos
                .iter()
                .zip(base.bytes())
                .map(|(p, b)| p * u32::from(b - b'0'))
                .sum();
            let resto = suma % 11;
            if resto == 1 {
                continue;
            }
            let dv = if resto == 0 { 0 } else { 11 - resto };
            return Ok(format!("{base}{dv}"));
        }
        Err(format!("No se pudo construir CUIT para prefijo {prefijo}."))
    }

    #[test]
    fn contratos_json_parsea_y_coincide_con_condiciones_iva_arca() -> TestRes {
        let c = contratos()?;
        let codigos: BTreeSet<&str> = c
            .condiciones_iva
            .iter()
            .map(|item| item.codigo.as_str())
            .collect();
        assert_eq!(
            codigos,
            BTreeSet::from([
                "monotributo",
                "responsable_inscripto",
                "exento",
                "consumidor_final",
            ])
        );
        assert_eq!(codigos.len(), c.condiciones_iva.len());
        for item in &c.condiciones_iva {
            assert_eq!(condicion_iva_receptor_id(&item.codigo)?, item.id_arca);
            assert!(!item.etiqueta.trim().is_empty());
            assert!(!item.etiqueta_corta.trim().is_empty());
        }
        Ok(())
    }

    #[test]
    fn topes_normativos_coinciden_con_constantes_y_validaciones_rust() -> TestRes {
        let c = contratos()?;
        let t = &c.topes_normativos;
        assert_eq!(
            t.rg5700_consumidor_final_centavos,
            TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS
        );
        assert_eq!(t.max_pesos_enteros, MAX_PESOS_ENTEROS);
        assert_eq!(t.max_cantidad_entera, MAX_CANTIDAD_ENTERA);
        assert_eq!(
            t.umbrales_cert_arca_dias.critico,
            UMBRAL_CERT_ARCA_CRITICO_DIAS
        );
        assert_eq!(t.umbrales_cert_arca_dias.aviso, UMBRAL_CERT_ARCA_AVISO_DIAS);
        assert_eq!(
            t.redondeo_opciones_centavos,
            vec![0, 100, 500, 1_000, 5_000, 10_000]
        );

        let prefijos_json: BTreeSet<&str> = t.prefijos_cuit.iter().map(String::as_str).collect();
        for p in 0_u32..100 {
            let prefijo = format!("{p:02}");
            let cuit = construir_cuit_con_dv(&prefijo)?;
            let resultado = validar_cuit_argentino(&cuit);
            if prefijos_json.contains(prefijo.as_str()) {
                assert!(
                    resultado.is_ok(),
                    "El prefijo {prefijo} está en contratos.json pero Rust rechazó {cuit}."
                );
            } else {
                let err_txt = match resultado {
                    Ok(_) => {
                        return Err(format!("Prefijo {prefijo} aceptado inesperadamente.").into())
                    }
                    Err(e) => e.to_string(),
                };
                assert!(
                    err_txt.contains("no reconocido por ARCA"),
                    "Prefijo {prefijo} dio error inesperado: {err_txt}"
                );
            }
        }
        Ok(())
    }

    #[test]
    fn limites_paginacion_y_eventos_coinciden_con_rust() -> TestRes {
        let c = contratos()?;
        let lim = &c.limites_paginacion;
        assert_eq!(lim.conteos_moviles, LIMITE_LISTADO_CONTEOS_MOVILES);
        assert_eq!(lim.catalogo, 500);
        assert_eq!(lim.catalogo_pagina_default, 50);
        assert_eq!(lim.etiquetas, lim.catalogo);
        assert_eq!(lim.etiquetas_pagina_default, 50);
        assert_eq!(lim.copias_etiqueta, 40);
        assert_eq!(lim.copias_comprobante, 5);
        assert_eq!(lim.ventas, 200);
        assert_eq!(lim.ventas_pos, 500);
        assert_eq!(lim.ventas_pos_default, 120);
        assert_eq!(lim.devoluciones, 200);
        assert_eq!(lim.compras, 300);
        assert_eq!(lim.historial_precios, 500);
        assert_eq!(lim.movimientos_stock, 500);
        assert_eq!(lim.caja_turnos, 100);
        assert_eq!(lim.presupuestos, 50);
        assert_eq!(lim.auditoria, 200);
        assert_eq!(lim.cola_arca, 300);
        assert_eq!(lim.cobros_digitales, 200);
        assert_eq!(lim.busqueda_global, 30);
        assert!(lim.clientes.is_none());

        assert_eq!(
            c.eventos_actualizador,
            vec![EVENTO_PROGRESO_ACTUALIZACION.to_string()]
        );
        let alerta_ids_rust: Vec<String> = ALERTA_IDS_VALIDAS
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        assert_eq!(c.alerta_ids_validas, alerta_ids_rust);
        for solo_ui in &c.alerta_ids_solo_ui {
            assert!(!ALERTA_IDS_VALIDAS.contains(&solo_ui.as_str()));
        }
        Ok(())
    }

    #[test]
    fn estados_coinciden_con_sql_y_dominio_rust() -> TestRes {
        let c = contratos()?;
        let sql_008 = include_str!("../db/sql/008_arca_y_mercadopago_real.sql");
        let sql_009 = include_str!("../db/sql/009_escaner_movil.sql");

        assert_eq!(
            c.estados_cobro_digital,
            extraer_valores_check_sql(sql_008, "estado")?
        );
        assert_eq!(
            c.estados_conteo_movil,
            extraer_valores_check_sql(sql_009, "estado")?
        );
        assert_eq!(
            c.estados_arca,
            vec!["pendiente", "en_proceso", "emitido", "error", "anulado"]
        );
        assert_eq!(
            c.estados_serie,
            vec!["disponible", "vendida", "garantia", "baja"]
        );
        assert_eq!(
            c.estados_presupuesto,
            vec!["abierto", "convertido", "cerrado"]
        );
        Ok(())
    }

    #[test]
    fn presets_rubro_y_color_categoria_default_coinciden_con_semilla_y_tokens() -> TestRes {
        let c = contratos()?;
        let esperados = BTreeSet::from([
            "general",
            "kiosco",
            "almacen_fiambreria",
            "indumentaria",
            "ferreteria",
            "dietetica_farmacia",
            "electronica",
        ]);
        let actuales: BTreeSet<&str> = c.presets_rubro.keys().map(String::as_str).collect();
        assert_eq!(actuales, esperados);

        for (clave, preset) in &c.presets_rubro {
            assert_eq!(clave, &preset.rubro_activo);
            let m = ModulosRubro::para_rubro(clave);
            assert_eq!(m.rubro_activo, preset.rubro_activo);
            assert_eq!(m.mod_variantes, preset.mod_variantes);
            assert_eq!(m.mod_balanzas_ean13, preset.mod_balanzas_ean13);
            assert_eq!(m.mod_lotes_vencimientos, preset.mod_lotes_vencimientos);
            assert_eq!(m.mod_series_garantia, preset.mod_series_garantia);
            assert_eq!(m.mod_listas_precios, preset.mod_listas_precios);
            assert_eq!(m.mod_combos_promos, preset.mod_combos_promos);
            assert_eq!(m.mod_cuentas_corrientes, preset.mod_cuentas_corrientes);
            assert_eq!(m.mod_arca_fiscal, preset.mod_arca_fiscal);
        }
        assert_eq!(
            ModulosRubro::para_rubro("rubro_inexistente").rubro_activo,
            "general"
        );

        assert_eq!(c.color_categoria_default, "var(--cat-1)");
        let tokens_css = include_str!("../../../src/estilos/tokens.css");
        assert!(tokens_css.contains("--cat-1:"));
        Ok(())
    }
}
