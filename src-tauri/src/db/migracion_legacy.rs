//! Migrador transaccional e idempotente desde `mostrador.json` (Blood v1–v7) hacia SQLite WAL.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Resumen con conteos exactos y sumas de control tras migrar un respaldo Blood.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResumenMigracionLegacy {
    /// Versión original declarada en `mostrador.json`.
    pub schema_origen: u64,
    /// Categorías migradas o resueltas.
    pub categorias: usize,
    /// Vendedores migrados como usuarios.
    pub usuarios: usize,
    /// Proveedores migrados.
    pub proveedores: usize,
    /// Productos migrados.
    pub productos: usize,
    /// Clientes migrados.
    pub clientes: usize,
    /// Turnos de caja migrados.
    pub turnos: usize,
    /// Ventas migradas.
    pub ventas: usize,
    /// Suma total de saldos de cuenta corriente de clientes (centavos).
    pub saldo_total_clientes_centavos: i64,
    /// Valorización total de stock a precio de venta (centavos).
    pub total_stock_productos_milli: i64,
}

#[derive(Debug, Deserialize, Default)]
struct LegacyStore {
    #[serde(default)]
    schema_version: u64,
    #[serde(default)]
    config: LegacyConfig,
    #[serde(default)]
    categories: Vec<LegacyCategory>,
    #[serde(default)]
    sellers: Vec<LegacySeller>,
    #[serde(default)]
    suppliers: Vec<LegacySupplier>,
    #[serde(default)]
    products: Vec<LegacyProduct>,
    #[serde(default)]
    customers: Vec<LegacyCustomer>,
    #[serde(default)]
    shifts: Vec<LegacyShift>,
    #[serde(default)]
    sales: Vec<LegacySale>,
    #[serde(default)]
    audit: Vec<LegacyAudit>,
}

#[derive(Debug, Deserialize, Default)]
struct LegacyConfig {
    #[serde(default)]
    shop_name: String,
    #[serde(default)]
    tagline: String,
    #[serde(default)]
    tax_id: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    contact_info: String,
    #[serde(default)]
    receipt_header: String,
    #[serde(default)]
    receipt_footer: String,
    #[serde(default)]
    receipt_width: String,
    #[serde(default)]
    currency: String,
    #[serde(default)]
    theme: String,
}

#[derive(Debug, Deserialize)]
struct LegacyCategory {
    #[serde(default)]
    id: u64,
    name: String,
    #[serde(default)]
    color: String,
    #[serde(default)]
    sort_order: u64,
    #[serde(default = "verdadero")]
    active: bool,
}

#[derive(Debug, Deserialize)]
struct LegacySeller {
    name: String,
    #[serde(default = "verdadero")]
    active: bool,
}

#[derive(Debug, Deserialize)]
struct LegacySupplier {
    #[serde(default)]
    id: u64,
    name: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    note: String,
}

#[derive(Debug, Deserialize)]
struct LegacyProduct {
    sku: String,
    #[serde(default)]
    barcode: String,
    name: String,
    #[serde(default)]
    variant: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    category_id: u64,
    #[serde(default)]
    supplier: String,
    #[serde(default)]
    supplier_id: u64,
    #[serde(default)]
    unit: String,
    #[serde(default)]
    cost_cents: i64,
    #[serde(default)]
    price_cents: i64,
    #[serde(default)]
    stock_milli: i64,
    #[serde(default)]
    min_stock_milli: i64,
    #[serde(default)]
    target_stock_milli: i64,
    #[serde(default)]
    favorite: bool,
    #[serde(default = "verdadero")]
    active: bool,
}

#[derive(Debug, Deserialize)]
struct LegacyCustomer {
    name: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    doc_id: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    balance_cents: i64,
    #[serde(default)]
    limit_cents: i64,
}

#[derive(Debug, Deserialize)]
struct LegacyShift {
    #[serde(default)]
    opened_at: String,
    #[serde(default)]
    closed_at: String,
    #[serde(default)]
    opening_cents: i64,
    #[serde(default)]
    expected_cents: i64,
    #[serde(default)]
    counted_cents: i64,
    #[serde(default)]
    diff_cents: i64,
    #[serde(default)]
    open: bool,
    #[serde(default)]
    note: String,
    #[serde(default)]
    close_note: String,
}

#[derive(Debug, Deserialize)]
struct LegacySaleItem {
    sku: String,
    name: String,
    #[serde(default)]
    variant: String,
    #[serde(default)]
    unit: String,
    #[serde(default)]
    qty_milli: i64,
    #[serde(default)]
    unit_price_cents: i64,
    #[serde(default)]
    unit_cost_cents: i64,
    #[serde(default)]
    line_total_cents: i64,
    #[serde(default)]
    note: String,
}

#[derive(Debug, Deserialize)]
struct LegacySale {
    #[serde(default)]
    created_at: String,
    #[serde(default)]
    seller: String,
    #[serde(default)]
    customer_name: String,
    #[serde(default)]
    payment: String,
    #[serde(default)]
    payment1_cents: i64,
    #[serde(default)]
    payment2: String,
    #[serde(default)]
    payment2_cents: i64,
    #[serde(default)]
    subtotal_cents: i64,
    #[serde(default)]
    discount_pct: i64,
    #[serde(default)]
    discount_cents: i64,
    #[serde(default)]
    pay_adj_label: String,
    #[serde(default)]
    pay_adj_cents: i64,
    #[serde(default)]
    rounding_cents: i64,
    #[serde(default)]
    tax_cents: i64,
    #[serde(default)]
    total_cents: i64,
    #[serde(default)]
    cost_total_cents: i64,
    #[serde(default)]
    tendered_cents: i64,
    #[serde(default)]
    change_cents: i64,
    #[serde(default)]
    note: String,
    #[serde(default)]
    voided: bool,
    #[serde(default)]
    items: Vec<LegacySaleItem>,
}

#[derive(Debug, Deserialize)]
struct LegacyAudit {
    #[serde(default)]
    created_at: String,
    #[serde(default)]
    action: String,
    #[serde(default)]
    detail: String,
}

fn verdadero() -> bool {
    true
}

/// Importa un `mostrador.json` (versiones 1 a 7) dentro de una única transacción SQLite.
pub fn migrar_json_legacy(
    conn: &mut Connection,
    raw_json: &str,
) -> Result<ResumenMigracionLegacy, ErrorMostrador> {
    let limpio = raw_json.trim_start_matches('\u{feff}');
    let mut hasher = Sha256::new();
    hasher.update(limpio.as_bytes());
    let hash_hex = hex::encode(hasher.finalize());

    let ya_importado: Option<String> = conn
        .query_row(
            "SELECT importada_en FROM importaciones_legacy WHERE hash_sha256 = ?1",
            [&hash_hex],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(fecha_previa) = ya_importado {
        return Err(ErrorMostrador::Migracion(format!(
            "Este respaldo legacy ya fue importado anteriormente ({fecha_previa}). Se omite para evitar duplicar clientes, turnos y ventas."
        )));
    }

    const MAX_BYTES_JSON_LEGACY: usize = 64 * 1024 * 1024;
    if limpio.len() > MAX_BYTES_JSON_LEGACY {
        return Err(ErrorMostrador::Migracion(format!(
            "El archivo mostrador.json supera el tamaño máximo permitido (64 MiB): {} bytes.",
            limpio.len()
        )));
    }
    let legacy: LegacyStore = serde_json::from_str(limpio)
        .map_err(|e| ErrorMostrador::Migracion(format!("No se pudo leer el JSON heredado: {e}")))?;
    if legacy.schema_version > 7 {
        return Err(ErrorMostrador::Migracion(format!(
            "Versión de esquema legacy no soportada: {}",
            legacy.schema_version
        )));
    }

    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;

    // 1. Perfil del comercio
    if !legacy.config.shop_name.trim().is_empty() {
        let tema = if legacy.config.theme == "obsidiana" {
            "obsidiana"
        } else {
            "papel"
        };
        let ancho = match legacy.config.receipt_width.as_str() {
            "58mm" => "58mm",
            "a4" => "a4",
            _ => "80mm",
        };
        let moneda = if legacy.config.currency.trim().is_empty() {
            "$"
        } else {
            legacy.config.currency.trim()
        };
        tx.execute(
            "UPDATE perfil_comercio SET
                nombre_comercio = ?1,
                subtitulo = ?2,
                cuit = ?3,
                direccion = ?4,
                telefono = ?5,
                contacto = ?6,
                encabezado_ticket = ?7,
                pie_ticket = ?8,
                ancho_ticket = ?9,
                moneda_simbolo = ?10,
                tema = ?11,
                actualizado_en = ?12
             WHERE id = 1",
            params![
                legacy.config.shop_name.trim(),
                if legacy.config.tagline.trim().is_empty() {
                    "ArgenPOS Lite"
                } else {
                    legacy.config.tagline.trim()
                },
                legacy.config.tax_id.trim(),
                legacy.config.address.trim(),
                legacy.config.phone.trim(),
                legacy.config.contact_info.trim(),
                legacy.config.receipt_header.trim(),
                legacy.config.receipt_footer.trim(),
                ancho,
                moneda,
                tema,
                ahora
            ],
        )?;
    }

    // 2. Categorías (resolución por ID legacy y por nombre insensible a mayúsculas)
    let mut mapa_cat_por_id_legacy: HashMap<u64, i64> = HashMap::new();
    let mut mapa_cat_por_nombre: HashMap<String, i64> = HashMap::new();
    for cat in &legacy.categories {
        let nom = cat.name.trim();
        if nom.is_empty() {
            continue;
        }
        let sort_order = i64::try_from(cat.sort_order).map_err(|_| {
            ErrorMostrador::Migracion(format!("Orden inválido en categoría '{nom}'."))
        })?;
        tx.execute(
            "INSERT OR IGNORE INTO categorias (nombre, color, orden, activa) VALUES (?1, ?2, ?3, ?4)",
            params![nom, cat.color.trim(), sort_order, i64::from(cat.active)],
        )?;
        let cid: i64 = tx.query_row(
            "SELECT id FROM categorias WHERE nombre = ?1 COLLATE NOCASE",
            [nom],
            |r| r.get(0),
        )?;
        if cat.id > 0 {
            mapa_cat_por_id_legacy.insert(cat.id, cid);
        }
        mapa_cat_por_nombre.insert(nom.to_lowercase(), cid);
    }

    // 3. Proveedores
    let mut mapa_prov_por_id_legacy: HashMap<u64, i64> = HashMap::new();
    let mut mapa_prov_por_nombre: HashMap<String, i64> = HashMap::new();
    for sup in &legacy.suppliers {
        let nom = sup.name.trim();
        if nom.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT OR IGNORE INTO proveedores (nombre, telefono, email, nota, activo) VALUES (?1, ?2, ?3, ?4, 1)",
            params![nom, sup.phone.trim(), sup.email.trim(), sup.note.trim()],
        )?;
        let sid: i64 = tx.query_row(
            "SELECT id FROM proveedores WHERE nombre = ?1 COLLATE NOCASE",
            [nom],
            |r| r.get(0),
        )?;
        if sup.id > 0 {
            mapa_prov_por_id_legacy.insert(sup.id, sid);
        }
        mapa_prov_por_nombre.insert(nom.to_lowercase(), sid);
    }

    // 4. Vendedores → usuarios
    let cajero_rol_id: i64 =
        tx.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
            r.get(0)
        })?;
    let mut usuarios_migrados = 0_usize;
    for sel in &legacy.sellers {
        let nom = sel.name.trim();
        if nom.is_empty() {
            continue;
        }
        let afectados = tx.execute(
            "INSERT OR IGNORE INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en) VALUES (?1, ?2, '', ?3, ?4)",
            params![nom, cajero_rol_id, i64::from(sel.active), ahora],
        )?;
        if afectados > 0 {
            usuarios_migrados += 1;
        }
    }

    // 5. Productos (reparando FKs si venían en 0 como pasaba con FIN-05 en Blood)
    let mut total_stock_milli = 0_i64;
    let mut productos_migrados = 0_usize;
    for prod in &legacy.products {
        let sku = prod.sku.trim();
        if sku.is_empty() {
            continue;
        }
        let cat_id = mapa_cat_por_id_legacy
            .get(&prod.category_id)
            .copied()
            .or_else(|| {
                mapa_cat_por_nombre
                    .get(&prod.category.trim().to_lowercase())
                    .copied()
            });
        let prov_id = mapa_prov_por_id_legacy
            .get(&prod.supplier_id)
            .copied()
            .or_else(|| {
                mapa_prov_por_nombre
                    .get(&prod.supplier.trim().to_lowercase())
                    .copied()
            });
        let unit_cod = if prod.unit.trim().is_empty() {
            "u."
        } else {
            prod.unit.trim()
        };
        let unit_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM unidades_medida WHERE codigo = ?1 COLLATE NOCASE",
                [unit_cod],
                |r| r.get(0),
            )
            .ok();
        let iva_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM alicuotas_iva WHERE predeterminada = 1 LIMIT 1",
                [],
                |r| r.get(0),
            )
            .ok();

        if prod.cost_cents < 0 || prod.price_cents < 0 {
            return Err(ErrorMostrador::Migracion(format!(
                "Importes negativos inválidos en producto legacy '{sku}'."
            )));
        }
        tx.execute(
            "INSERT OR IGNORE INTO productos
                (sku, nombre, variante, categoria_id, proveedor_id, unidad_id, alicuota_iva_id,
                 costo_centavos, precio_centavos, stock_milli, stock_min_milli, stock_obj_milli,
                 favorito, activo, actualizado_en)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                sku,
                prod.name.trim(),
                prod.variant.trim(),
                cat_id,
                prov_id,
                unit_id,
                iva_id,
                prod.cost_cents,
                prod.price_cents,
                prod.stock_milli,
                prod.min_stock_milli,
                prod.target_stock_milli,
                i64::from(prod.favorite),
                i64::from(prod.active),
                ahora
            ],
        )?;
        let pid: i64 = tx.query_row(
            "SELECT id FROM productos WHERE sku = ?1 COLLATE NOCASE",
            [sku],
            |r| r.get(0),
        )?;
        let barcode = prod.barcode.trim();
        if !barcode.is_empty() {
            tx.execute(
                "INSERT OR IGNORE INTO producto_codigos_barras (producto_id, codigo, es_principal, cantidad_bulto_milli)
                 VALUES (?1, ?2, 1, 1000)",
                params![pid, barcode],
            )?;
        }
        if prod.stock_milli != 0 {
            tx.execute(
                "INSERT INTO movimientos_stock
                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                 VALUES (?1, ?2, ?3, ?4, 'alta', ?5, ?5, 'Stock inicial migrado desde mostrador.json', ?2, NULL)",
                params![ahora, pid, sku, prod.name.trim(), prod.stock_milli],
            )?;
        }
        total_stock_milli = total_stock_milli
            .checked_add(prod.stock_milli)
            .ok_or_else(|| {
                ErrorMostrador::Migracion(
                    "Desbordamiento al acumular stock legacy (total_stock_milli).".to_string(),
                )
            })?;
        productos_migrados += 1;
    }

    // 6. Clientes + movimiento de saldo inicial para mantener conciliación del libro
    let mut saldo_total = 0_i64;
    let mut clientes_migrados = 0_usize;
    for cli in &legacy.customers {
        let nom = cli.name.trim();
        if nom.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO clientes (nombre, documento, telefono, direccion, nota, saldo_centavos, limite_centavos, activo)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
            params![
                nom,
                cli.doc_id.trim(),
                cli.phone.trim(),
                cli.address.trim(),
                cli.note.trim(),
                cli.balance_cents,
                cli.limit_cents
            ],
        )?;
        let cid = tx.last_insert_rowid();
        if cli.balance_cents != 0 {
            tx.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, monto_centavos, nota)
                 VALUES (?1, ?2, 'saldo_inicial_legacy', ?3, 'Saldo importado desde mostrador.json')",
                params![cid, ahora, cli.balance_cents],
            )?;
        }
        saldo_total = saldo_total.checked_add(cli.balance_cents).ok_or_else(|| {
            ErrorMostrador::Migracion(
                "Desbordamiento al acumular saldo legacy (saldo_total).".to_string(),
            )
        })?;
        clientes_migrados += 1;
    }

    // 7. Turnos de caja
    let caja_id: i64 = tx.query_row("SELECT id FROM cajas ORDER BY id ASC LIMIT 1", [], |r| {
        r.get(0)
    })?;
    let mut turnos_migrados = 0_usize;
    for sh in &legacy.shifts {
        let cerrado = if sh.closed_at.trim().is_empty() {
            None
        } else {
            Some(sh.closed_at.trim())
        };
        tx.execute(
            "INSERT INTO turnos_caja
                (caja_id, abierto_en, cerrado_en, fondo_inicial_centavos, esperado_centavos,
                 contado_centavos, diferencia_centavos, nota_apertura, nota_cierre, abierto)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                caja_id,
                if sh.opened_at.trim().is_empty() {
                    &ahora
                } else {
                    sh.opened_at.trim()
                },
                cerrado,
                sh.opening_cents,
                sh.expected_cents,
                sh.counted_cents,
                sh.diff_cents,
                sh.note.trim(),
                sh.close_note.trim(),
                i64::from(sh.open)
            ],
        )?;
        turnos_migrados += 1;
    }

    // 8. Ventas + ítems + pagos
    let mut ventas_migradas = 0_usize;
    for v in &legacy.sales {
        tx.execute(
            "INSERT INTO ventas
                (fecha, vendedor_nombre, cliente_nombre, subtotal_centavos, descuento_bps,
                 descuento_centavos, ajuste_pago_etiqueta, ajuste_pago_centavos, redondeo_centavos,
                 iva_centavos, total_centavos, costo_total_centavos, abonado_centavos, vuelto_centavos,
                 nota, anulada)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                if v.created_at.trim().is_empty() { &ahora } else { v.created_at.trim() },
                v.seller.trim(),
                if v.customer_name.trim().is_empty() { "Consumidor final" } else { v.customer_name.trim() },
                v.subtotal_cents,
                v.discount_pct * 100,
                v.discount_cents,
                v.pay_adj_label.trim(),
                v.pay_adj_cents,
                v.rounding_cents,
                v.tax_cents,
                v.total_cents,
                v.cost_total_cents,
                v.tendered_cents,
                v.change_cents,
                v.note.trim(),
                i64::from(v.voided)
            ],
        )?;
        let vid = tx.last_insert_rowid();
        for it in &v.items {
            tx.execute(
                "INSERT INTO venta_items
                    (venta_id, sku, nombre, variante, unidad, cantidad_milli,
                     precio_unit_centavos, costo_unit_centavos, total_linea_centavos, nota)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    vid,
                    it.sku.trim(),
                    it.name.trim(),
                    it.variant.trim(),
                    if it.unit.trim().is_empty() {
                        "u."
                    } else {
                        it.unit.trim()
                    },
                    it.qty_milli,
                    it.unit_price_cents,
                    it.unit_cost_cents,
                    it.line_total_cents,
                    it.note.trim()
                ],
            )?;
        }
        let codigo_medio_legacy = |raw: &str| -> String {
            let norm = raw.trim().to_lowercase();
            match norm.as_str() {
                "cash" | "efectivo" | "" => "efectivo".to_string(),
                "debit" | "debito" | "tarjeta debito" => "debito".to_string(),
                "credit" | "credito" | "tarjeta credito" => "credito".to_string(),
                "transfer" | "transferencia" | "qr" => "transferencia".to_string(),
                "account" | "cuenta corriente" | "fiado" => "cuenta_corriente".to_string(),
                otro => otro.replace(' ', "_"),
            }
        };
        let asegurar_medio_legacy = |codigo: &str, raw: &str| -> Result<(), ErrorMostrador> {
            let nombre = if raw.trim().is_empty() {
                codigo.to_string()
            } else {
                raw.trim().to_string()
            };
            tx.execute(
                "INSERT OR IGNORE INTO medios_pago
                    (codigo, nombre, tipo, ajuste_bps, impacta_caja_fisica, requiere_cliente, permite_cuotas, cuotas_csv, orden, activo)
                 VALUES (?1, ?2, 'otro', 0, 0, 0, 0, '1', 99, 1)",
                params![codigo, nombre],
            )?;
            Ok(())
        };
        let medio1 = codigo_medio_legacy(&v.payment);
        asegurar_medio_legacy(&medio1, &v.payment)?;
        if !v.payment2.trim().is_empty() && v.payment2_cents > 0 {
            let medio2 = codigo_medio_legacy(&v.payment2);
            asegurar_medio_legacy(&medio2, &v.payment2)?;
            tx.execute(
                "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (?1, ?2, ?3, 1)",
                params![vid, medio1, v.payment1_cents],
            )?;
            tx.execute(
                "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (?1, ?2, ?3, 1)",
                params![vid, medio2, v.payment2_cents],
            )?;
        } else {
            tx.execute(
                "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas)
                 VALUES (?1, ?2, ?3, 1)",
                params![vid, medio1, v.total_cents],
            )?;
        }
        ventas_migradas += 1;
    }

    // 9. Auditoría histórica + registro de migración
    for aud in &legacy.audit {
        tx.execute(
            "INSERT INTO auditoria (fecha, usuario_nombre, rol_codigo, accion, detalle)
             VALUES (?1, 'legacy', 'sistema', ?2, ?3)",
            params![
                if aud.created_at.trim().is_empty() {
                    &ahora
                } else {
                    aud.created_at.trim()
                },
                aud.action.trim(),
                aud.detail.trim()
            ],
        )?;
    }
    tx.execute(
        "INSERT INTO auditoria (fecha, usuario_nombre, rol_codigo, accion, detalle)
         VALUES (?1, 'sistema', 'sistema', 'migracion_legacy', ?2)",
        params![
            ahora,
            format!(
                "Migración desde mostrador.json v{}: {productos_migrados} productos, {clientes_migrados} clientes, {ventas_migradas} ventas",
                legacy.schema_version
            )
        ],
    )?;

    let resumen = ResumenMigracionLegacy {
        schema_origen: legacy.schema_version,
        categorias: legacy.categories.len(),
        usuarios: usuarios_migrados,
        proveedores: legacy.suppliers.len(),
        productos: productos_migrados,
        clientes: clientes_migrados,
        turnos: turnos_migrados,
        ventas: ventas_migradas,
        saldo_total_clientes_centavos: saldo_total,
        total_stock_productos_milli: total_stock_milli,
    };
    let resumen_json = serde_json::to_string(&resumen)?;
    tx.execute(
        "INSERT INTO importaciones_legacy (hash_sha256, schema_origen, resumen_json, importada_en)
         VALUES (?1, ?2, ?3, ?4)",
        params![
            hash_hex,
            i64::try_from(legacy.schema_version).unwrap_or(0),
            resumen_json,
            ahora
        ],
    )?;

    tx.commit()?;

    Ok(resumen)
}
