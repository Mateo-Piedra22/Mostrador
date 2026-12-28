//! Semilla idempotente de datos maestros argentinos y perfiles multirubro.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Estado de los módulos multirubro activables dinámicamente en el comercio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModulosRubro {
    /// Identificador del perfil (`general`, `kiosco`, `almacen_fiambreria`, `indumentaria`, `ferreteria`, `dietetica_farmacia`, `electronica`).
    pub rubro_activo: String,
    /// Variantes por talle, color o atributos libres.
    pub mod_variantes: bool,
    /// Lectura de etiquetas de balanza EAN-13 (prefijos `20–29`).
    pub mod_balanzas_ean13: bool,
    /// Control de lotes y fechas de vencimiento.
    pub mod_lotes_vencimientos: bool,
    /// Números de serie y garantía por unidad vendida.
    pub mod_series_garantia: bool,
    /// Múltiples listas de precios (Minorista, Mayorista, Gremio, etc.).
    pub mod_listas_precios: bool,
    /// Combos, kits y promociones por volumen.
    pub mod_combos_promos: bool,
    /// Cuentas corrientes bidireccionales de clientes y proveedores.
    pub mod_cuentas_corrientes: bool,
    /// Módulo de facturación electrónica ARCA (ex-AFIP, implementación en Fase 5).
    pub mod_arca_fiscal: bool,
}

impl ModulosRubro {
    /// Devuelve la configuración recomendada para un perfil de rubro.
    #[must_use]
    pub fn para_rubro(rubro: &str) -> Self {
        match rubro {
            "kiosco" => Self {
                rubro_activo: "kiosco".to_string(),
                mod_variantes: false,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: true,
                mod_series_garantia: false,
                mod_listas_precios: false,
                mod_combos_promos: true,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            "almacen_fiambreria" => Self {
                rubro_activo: "almacen_fiambreria".to_string(),
                mod_variantes: false,
                mod_balanzas_ean13: true,
                mod_lotes_vencimientos: true,
                mod_series_garantia: false,
                mod_listas_precios: true,
                mod_combos_promos: true,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            "indumentaria" => Self {
                rubro_activo: "indumentaria".to_string(),
                mod_variantes: true,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: false,
                mod_series_garantia: false,
                mod_listas_precios: true,
                mod_combos_promos: true,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            "ferreteria" => Self {
                rubro_activo: "ferreteria".to_string(),
                mod_variantes: true,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: false,
                mod_series_garantia: false,
                mod_listas_precios: true,
                mod_combos_promos: false,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            "dietetica_farmacia" => Self {
                rubro_activo: "dietetica_farmacia".to_string(),
                mod_variantes: false,
                mod_balanzas_ean13: true,
                mod_lotes_vencimientos: true,
                mod_series_garantia: false,
                mod_listas_precios: false,
                mod_combos_promos: true,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            "electronica" => Self {
                rubro_activo: "electronica".to_string(),
                mod_variantes: true,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: false,
                mod_series_garantia: true,
                mod_listas_precios: true,
                mod_combos_promos: false,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
            _ => Self {
                rubro_activo: "general".to_string(),
                mod_variantes: false,
                mod_balanzas_ean13: false,
                mod_lotes_vencimientos: false,
                mod_series_garantia: false,
                mod_listas_precios: false,
                mod_combos_promos: false,
                mod_cuentas_corrientes: true,
                mod_arca_fiscal: false,
            },
        }
    }
}

/// Siembra los datos maestros esenciales de Argentina de forma idempotente.
pub fn sembrar_maestros(conn: &Connection) -> Result<(), ErrorMostrador> {
    let ahora = ahora_local_iso();

    // 1. Perfil del comercio (fila única id = 1)
    conn.execute(
        "INSERT OR IGNORE INTO perfil_comercio (id, actualizado_en) VALUES (1, ?1)",
        [&ahora],
    )?;

    // 2. Alícuotas de IVA oficiales de ARCA/AFIP (en basis points)
    let alicuotas: &[(i64, &str, i64, i64)] = &[
        (3, "Exento / 0%", 0, 0),
        (9, "IVA 2,5%", 250, 0),
        (8, "IVA 5%", 500, 0),
        (4, "IVA 10,5% (Reducido)", 1050, 0),
        (5, "IVA 21% (General)", 2100, 1),
        (6, "IVA 27% (Diferencial)", 2700, 0),
    ];
    for (cod, nombre, bps, pred) in alicuotas {
        conn.execute(
            "INSERT OR IGNORE INTO alicuotas_iva (codigo_arca, nombre, tasa_bps, predeterminada, activa)
             VALUES (?1, ?2, ?3, ?4, 1)",
            params![cod, nombre, bps, pred],
        )?;
    }

    // 3. Unidades de medida dinámicas (con control de decimales, paso y accesos rápidos)
    let unidades: &[(&str, &str, i64, i64, &str)] = &[
        ("u.", "Unidad", 0, 1000, "[]"),
        ("pack", "Pack / Bulto", 0, 1000, "[]"),
        ("kg", "Kilogramo", 1, 250, "[250,500,1000]"),
        ("g", "Gramo", 0, 100000, "[100000,250000,500000]"),
        ("lt", "Litro", 1, 250, "[250,500,1000]"),
        ("m", "Metro", 1, 500, "[500,1000,5000]"),
    ];
    for (codigo, nombre, dec, paso, rapidos) in unidades {
        conn.execute(
            "INSERT OR IGNORE INTO unidades_medida (codigo, nombre, permite_decimales, paso_milli, accesos_rapidos_json, activa)
             VALUES (?1, ?2, ?3, ?4, ?5, 1)",
            params![codigo, nombre, dec, paso, rapidos],
        )?;
    }

    // 4. Medios de pago dinámicos
    type MedioPagoSemilla<'a> = (&'a str, &'a str, &'a str, i64, i64, i64, i64, &'a str, i64);
    let medios: &[MedioPagoSemilla<'_>] = &[
        ("efectivo", "Efectivo", "efectivo", -500, 1, 0, 0, "1", 1),
        (
            "transferencia",
            "Transferencia",
            "banco",
            0,
            0,
            0,
            0,
            "1",
            2,
        ),
        ("debito", "Débito", "tarjeta", 0, 0, 0, 0, "1", 3),
        ("credito", "Crédito", "tarjeta", 1000, 0, 0, 1, "1,3,6", 4),
        ("qr", "QR / Mercado Pago", "billetera", 0, 0, 0, 0, "1", 5),
        (
            "fiado",
            "Cuenta Corriente",
            "cuenta_corriente",
            0,
            0,
            1,
            0,
            "1",
            6,
        ),
    ];
    for (cod, nom, tipo, aj, caja, cli, cuotas, cuotas_csv, ord) in medios {
        conn.execute(
            "INSERT OR IGNORE INTO medios_pago
                (codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente, permite_cuotas, cuotas_csv, orden, activo)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1)",
            params![cod, nom, tipo, aj, caja, cli, cuotas, cuotas_csv, ord],
        )?;
    }

    // 5. Denominaciones vigentes de billetes y monedas ARS (en centavos)
    let billetes: &[(i64, &str, i64)] = &[
        (2_000_000, "$20.000", 1),
        (1_000_000, "$10.000", 2),
        (200_000, "$2.000", 3),
        (100_000, "$1.000", 4),
        (50_000, "$500", 5),
        (20_000, "$200", 6),
        (10_000, "$100", 7),
        (5_000, "$50", 8),
        (2_000, "$20", 9),
        (1_000, "$10", 10),
    ];
    for (valor, etiqueta, orden) in billetes {
        conn.execute(
            "INSERT OR IGNORE INTO denominaciones_efectivo (valor_centavos, etiqueta, orden, activa)
             VALUES (?1, ?2, ?3, 1)",
            params![valor, etiqueta, orden],
        )?;
    }

    // 6. Roles y matriz granular de permisos
    let roles: &[(&str, &str, &str, &[&str])] = &[
        (
            "admin",
            "Administrador",
            "Acceso total a configuración, costos, caja, reportes y seguridad.",
            &[
                "pos.sell",
                "pos.discount",
                "pos.price_override",
                "sales.view",
                "sales.void",
                "sales.return",
                "quotes.manage",
                "prints.manage",
                "cash.open",
                "cash.close",
                "cash.movement",
                "cash.view_expected",
                "catalog.view",
                "catalog.edit",
                "catalog.see_cost",
                "purchases.manage",
                "suppliers.manage",
                "customers.manage",
                "customers.credit_limit",
                "reports.view",
                "config.manage",
                "users.manage",
                "roles.manage",
                "audit.view",
                "backup.manage",
            ],
        ),
        (
            "supervisor",
            "Supervisor",
            "Operación completa de caja, devoluciones y autorización de descuentos.",
            &[
                "pos.sell",
                "pos.discount",
                "pos.price_override",
                "sales.view",
                "sales.void",
                "sales.return",
                "quotes.manage",
                "prints.manage",
                "cash.open",
                "cash.close",
                "cash.movement",
                "cash.view_expected",
                "catalog.view",
                "catalog.edit",
                "catalog.see_cost",
                "purchases.manage",
                "suppliers.manage",
                "customers.manage",
                "customers.credit_limit",
                "reports.view",
                "audit.view",
            ],
        ),
        (
            "cajero",
            "Cajero",
            "Ventas rápidas, apertura de turno y consulta de stock sin ver costos.",
            &[
                "pos.sell",
                "sales.view",
                "quotes.manage",
                "prints.manage",
                "cash.open",
                "catalog.view",
                "customers.manage",
            ],
        ),
    ];
    for (codigo, nombre, desc, permisos) in roles {
        conn.execute(
            "INSERT OR IGNORE INTO roles (codigo, nombre, descripcion, sistema) VALUES (?1, ?2, ?3, 1)",
            params![codigo, nombre, desc],
        )?;
        let rol_id: i64 =
            conn.query_row("SELECT id FROM roles WHERE codigo = ?1", [codigo], |row| {
                row.get(0)
            })?;
        for permiso in *permisos {
            conn.execute(
                "INSERT OR IGNORE INTO rol_permisos (rol_id, permiso) VALUES (?1, ?2)",
                params![rol_id, permiso],
            )?;
        }
    }

    // 7. Listas de precios iniciales
    conn.execute(
        "INSERT OR IGNORE INTO listas_precios (codigo, nombre, ajuste_bps, predeterminada, activa)
         VALUES ('minorista', 'Minorista', 0, 1, 1)",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO listas_precios (codigo, nombre, ajuste_bps, predeterminada, activa)
         VALUES ('mayorista', 'Mayorista', -1500, 0, 1)",
        [],
    )?;

    // 8. Caja principal por defecto
    conn.execute(
        "INSERT OR IGNORE INTO cajas (nombre, punto_venta_arca, activa) VALUES ('Caja 1', 1, 1)",
        [],
    )?;

    // 9. Categoría base y usuario inicial si la base está vacía
    conn.execute(
        "INSERT OR IGNORE INTO categorias (nombre, color, orden, activa) VALUES ('General', 'a', 1, 1)",
        [],
    )?;
    let admin_rol_id: i64 =
        conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |row| {
            row.get(0)
        })?;
    conn.execute(
        "INSERT OR IGNORE INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
         VALUES ('Mostrador', ?1, '', 1, ?2)",
        params![admin_rol_id, ahora],
    )?;

    // 10. Claves operativas por defecto
    let configs: &[(&str, &str, &str)] = &[
        (
            "markup_predeterminado_bps",
            "4500",
            "Margen sugerido por defecto (45%)",
        ),
        (
            "tope_descuento_manual_bps",
            "5000",
            "Tope de descuento manual en caja (50%)",
        ),
        (
            "redondeo_pesos",
            "10",
            "Paso de redondeo comercial en pesos",
        ),
        (
            "validez_presupuesto_dias",
            "7",
            "Días de validez de nuevos presupuestos",
        ),
        (
            "permitir_stock_negativo",
            "0",
            "Permitir ventas con stock negativo real",
        ),
        (
            "exigir_turno_abierto",
            "1",
            "Exigir turno de caja abierto para cobrar",
        ),
        (
            "arqueo_ciego",
            "0",
            "Ocultar efectivo esperado al cajero durante el cierre",
        ),
        (
            "prefijos_balanza_ean13",
            "20,21,22,23,24,25,26,27,28,29",
            "Prefijos EAN-13 de balanzas",
        ),
        (
            "seguridad_activa",
            "0",
            "Exigir inicio de sesión con usuario y PIN",
        ),
        (
            "sesion_ttl_min",
            "480",
            "Duración en minutos de una sesión activa",
        ),
        (
            "max_intentos_login",
            "5",
            "Intentos fallidos consecutivos antes de bloquear acceso",
        ),
        (
            "bloqueo_login_min",
            "5",
            "Minutos de bloqueo temporal tras exceder intentos",
        ),
    ];
    for (clave, valor, desc) in configs {
        conn.execute(
            "INSERT OR IGNORE INTO configuracion (clave, valor, descripcion, actualizado_en)
             VALUES (?1, ?2, ?3, ?4)",
            params![clave, valor, desc, ahora],
        )?;
    }

    Ok(())
}
