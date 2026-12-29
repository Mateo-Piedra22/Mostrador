//! Ventas atómicas (ACID), búsqueda POS con FTS5, pagos N-mixtos y anulaciones seguras.

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::catalogo::productos::construir_query_fts;
use crate::core::dinero::{
    aplicar_bps_half_up, calcular_iva_incluido, calcular_total_linea, redondear_comercial,
    Centavos, Milesimas, PuntosBase,
};
use crate::core::fecha::{ahora_local_iso, hoy_ar_ymd};
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};
use crate::transacciones::{caja, carritos, clientes, medios_pago};

/// Producto listo para mostrarse en el catálogo rápido del POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoPos {
    /// Identificador único.
    pub id: i64,
    /// SKU interno.
    pub sku: String,
    /// Código de barras principal (si posee).
    pub codigo_barras: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Variante o presentación.
    pub variante: String,
    /// Unidad de medida (`u.`, `kg`, etc.).
    pub unidad: String,
    /// `true` si la unidad permite cantidades decimales.
    pub permite_decimales: bool,
    /// Paso del stepper en milésimas.
    pub paso_milli: i64,
    /// Precio unitario de venta en centavos.
    pub precio_centavos: i64,
    /// Costo unitario en centavos (`None` si el rol no tiene `catalog.see_cost`).
    pub costo_centavos: Option<i64>,
    /// Stock actual en milésimas (admite valores negativos reales).
    pub stock_milli: i64,
    /// `true` si controla stock.
    pub controla_stock: bool,
    /// Alícuota de IVA en basis points (`1050` = 10,5%, `2100` = 21%).
    pub alicuota_iva_bps: u32,
    /// Destacado en favoritos.
    pub favorito: bool,
    /// ID de categoría asignada (si posee).
    pub categoria_id: Option<i64>,
    /// Nombre de categoría asignada (vacío si no posee).
    pub categoria_nombre: String,
    /// Stock mínimo configurado en milésimas.
    pub stock_min_milli: i64,
    /// `true` si el producto es un combo compuesto.
    pub es_combo: bool,
    /// `true` si el producto es pesable/balanza.
    pub es_pesable: bool,
    /// `true` si tiene variantes activas cargadas.
    pub tiene_variantes: bool,
    /// `true` si el comercio permite vender con stock negativo.
    pub permitir_stock_negativo: bool,
    /// Hash SHA-256 de imagen WebP asociada (vacío si no tiene).
    pub imagen_hash: String,
    /// Texto alternativo de accesibilidad de la imagen.
    pub imagen_alt: String,
}

/// Ítem enviado desde el POS para confirmar una venta.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaItemVenta {
    /// ID de producto (`None` para ítem libre).
    pub producto_id: Option<i64>,
    /// ID de variante (opcional, cuando el producto usa variantes por talle/color).
    #[serde(default)]
    pub variante_id: Option<i64>,
    /// SKU.
    pub sku: String,
    /// Nombre.
    pub nombre: String,
    /// Variante.
    #[serde(default)]
    pub variante: String,
    /// Unidad.
    #[serde(default = "unidad_defecto")]
    pub unidad: String,
    /// Cantidad en milésimas (`> 0`).
    pub cantidad_milli: i64,
    /// Precio unitario en centavos.
    pub precio_unit_centavos: i64,
    /// Costo unitario (usado en ítems libres).
    #[serde(default)]
    pub costo_unit_centavos: i64,
    /// Alícuota IVA en bps.
    #[serde(default = "iva_defecto_bps")]
    pub alicuota_iva_bps: u32,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
}

fn unidad_defecto() -> String {
    "u.".to_string()
}

fn iva_defecto_bps() -> u32 {
    2100
}

/// Tramo de pago dentro de una venta (soporta N medios de pago simultáneos).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntradaPagoVenta {
    /// Código del medio de pago activo.
    pub medio_pago_codigo: String,
    /// Monto asignado a este medio en centavos (`> 0`).
    pub monto_centavos: i64,
    /// Cantidad de cuotas (por defecto `1`).
    #[serde(default = "cuota_uno")]
    pub cuotas: i64,
    /// Referencia opcional (comprobante, lote, alias).
    #[serde(default)]
    pub referencia: String,
}

fn cuota_uno() -> i64 {
    1
}

/// Solicitud completa para confirmar una venta en el POS.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaConfirmarVenta {
    /// Ítems vendidos.
    pub items: Vec<EntradaItemVenta>,
    /// Pagos N-mixtos cuya suma debe coincidir con el total final.
    pub pagos: Vec<EntradaPagoVenta>,
    /// Descuento manual global en basis points.
    #[serde(default)]
    pub descuento_bps: u32,
    /// Cliente asociado (obligatorio si algún pago requiere cliente).
    pub cliente_id: Option<i64>,
    /// Efectivo entregado por el cliente (sirve en pago simple y mixto).
    #[serde(default)]
    pub abonado_centavos: i64,
    /// Nota del ticket.
    #[serde(default)]
    pub nota: String,
    /// Presupuesto origen a marcar como convertido (si aplica).
    pub presupuesto_origen_id: Option<i64>,
    /// Clave de sesión cuyo carrito se limpia al confirmar.
    #[serde(default)]
    pub clave_sesion_carrito: String,
    /// Token CSPRNG single-use emitido por `autorizar_supervisor` (BE-04).
    #[serde(default)]
    pub token_autorizacion: Option<String>,
    /// Lista de precios aplicada en la venta (BE-11).
    #[serde(default)]
    pub lista_precio_id: Option<i64>,
    /// Clave única de idempotencia de la confirmación (`8..=80`, `[A-Za-z0-9_-]`).
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

/// Calcula el hash SHA-256 canónico del payload relevante de `confirmar_venta` (N-P0-03).
fn calcular_payload_hash_venta(entrada: &EntradaConfirmarVenta) -> Result<String, ErrorMostrador> {
    #[derive(Serialize)]
    struct ItemCanon<'a> {
        producto_id: Option<i64>,
        variante_id: Option<i64>,
        sku: &'a str,
        nombre: &'a str,
        variante: &'a str,
        unidad: &'a str,
        cantidad_milli: i64,
        precio_unit_centavos: i64,
        costo_unit_centavos: i64,
        alicuota_iva_bps: u32,
        nota: &'a str,
    }
    #[derive(Serialize)]
    struct PagoCanon<'a> {
        medio_pago_codigo: &'a str,
        monto_centavos: i64,
        cuotas: i64,
        referencia: &'a str,
    }
    #[derive(Serialize)]
    struct PayloadCanon<'a> {
        items: Vec<ItemCanon<'a>>,
        pagos: Vec<PagoCanon<'a>>,
        descuento_bps: u32,
        cliente_id: Option<i64>,
        abonado_centavos: i64,
        nota: &'a str,
        presupuesto_origen_id: Option<i64>,
        lista_precio_id: Option<i64>,
    }

    let canon = PayloadCanon {
        items: entrada
            .items
            .iter()
            .map(|it| ItemCanon {
                producto_id: it.producto_id,
                variante_id: it.variante_id,
                sku: it.sku.trim(),
                nombre: it.nombre.trim(),
                variante: it.variante.trim(),
                unidad: it.unidad.trim(),
                cantidad_milli: it.cantidad_milli,
                precio_unit_centavos: it.precio_unit_centavos,
                costo_unit_centavos: it.costo_unit_centavos,
                alicuota_iva_bps: it.alicuota_iva_bps,
                nota: it.nota.trim(),
            })
            .collect(),
        pagos: entrada
            .pagos
            .iter()
            .map(|p| PagoCanon {
                medio_pago_codigo: p.medio_pago_codigo.trim(),
                monto_centavos: p.monto_centavos,
                cuotas: p.cuotas.max(1),
                referencia: p.referencia.trim(),
            })
            .collect(),
        descuento_bps: entrada.descuento_bps,
        cliente_id: entrada.cliente_id,
        abonado_centavos: entrada.abonado_centavos,
        nota: entrada.nota.trim(),
        presupuesto_origen_id: entrada.presupuesto_origen_id,
        lista_precio_id: entrada.lista_precio_id,
    };
    let json = serde_json::to_vec(&canon)?;
    Ok(hex::encode(Sha256::digest(&json)))
}

/// Valida la clave de idempotencia recibida desde el POS (P0-C).
fn validar_idempotency_key(clave: Option<&str>) -> Result<Option<String>, ErrorMostrador> {
    let Some(raw) = clave else {
        return Ok(None);
    };
    let limpia = raw.trim();
    if !(8..=80).contains(&limpia.len())
        || !limpia
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(ErrorMostrador::Validacion(
            "La clave de idempotencia debe tener entre 8 y 80 caracteres y solo letras, números, guiones o guiones bajos.".to_string(),
        ));
    }
    Ok(Some(limpia.to_string()))
}

/// Línea persistida de una venta.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VentaItemDetalle {
    /// ID único de la línea en `venta_items`.
    pub id: i64,
    /// ID de producto (si no es ítem libre).
    pub producto_id: Option<i64>,
    /// SKU.
    pub sku: String,
    /// Nombre.
    pub nombre: String,
    /// Variante.
    pub variante: String,
    /// Unidad.
    pub unidad: String,
    /// Cantidad vendida en milésimas.
    pub cantidad_milli: i64,
    /// Cantidad ya devuelta en milésimas.
    pub devuelto_milli: i64,
    /// Precio unitario cobrado.
    pub precio_unit_centavos: i64,
    /// Costo unitario al momento de la venta (`None` si falta `catalog.see_cost`).
    pub costo_unit_centavos: Option<i64>,
    /// Alícuota IVA en bps.
    pub alicuota_iva_bps: u32,
    /// Total de la línea en centavos.
    pub total_linea_centavos: i64,
    /// Nota.
    pub nota: String,
}

/// Pago registrado de una venta.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VentaPagoDetalle {
    /// ID único.
    pub id: i64,
    /// Código del medio de pago.
    pub medio_pago_codigo: String,
    /// Nombre visible del medio.
    pub medio_pago_nombre: String,
    /// Monto en centavos.
    pub monto_centavos: i64,
    /// Cuotas.
    pub cuotas: i64,
    /// Referencia.
    pub referencia: String,
}

/// Resumen de venta para listados e historial.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VentaResumen {
    /// ID de venta / ticket.
    pub id: i64,
    /// Fecha y hora local.
    pub fecha: String,
    /// Turno asociado.
    pub turno_id: Option<i64>,
    /// Vendedor.
    pub vendedor_nombre: String,
    /// Cliente.
    pub cliente_nombre: String,
    /// Resumen legible de medios de pago.
    pub medios_resumen: String,
    /// Total final cobrado.
    pub total_centavos: i64,
    /// Ganancia neta (`0` si está anulada; `None` si no puede ver costos).
    pub ganancia_centavos: Option<i64>,
    /// Total ya devuelto en devoluciones parciales.
    pub devuelto_centavos: i64,
    /// `true` si la venta fue anulada.
    pub anulada: bool,
}

/// Detalle completo de una venta.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VentaDetalle {
    /// ID de ticket.
    pub id: i64,
    /// Fecha y hora local.
    pub fecha: String,
    /// Turno asociado.
    pub turno_id: Option<i64>,
    /// Vendedor.
    pub vendedor_nombre: String,
    /// Cliente ID (si corresponde).
    pub cliente_id: Option<i64>,
    /// Cliente nombre.
    pub cliente_nombre: String,
    /// Subtotal bruto.
    pub subtotal_centavos: i64,
    /// Descuento en bps.
    pub descuento_bps: u32,
    /// Descuento en centavos.
    pub descuento_centavos: i64,
    /// Etiqueta del ajuste por medio de pago.
    pub ajuste_pago_etiqueta: String,
    /// Ajuste por medio de pago (`< 0` descuento, `> 0` recargo).
    pub ajuste_pago_centavos: i64,
    /// Ajuste por redondeo comercial.
    pub redondeo_centavos: i64,
    /// IVA total incluido.
    pub iva_centavos: i64,
    /// Total final cobrado.
    pub total_centavos: i64,
    /// Costo total (`None` si no puede ver costos).
    pub costo_total_centavos: Option<i64>,
    /// Efectivo entregado.
    pub abonado_centavos: i64,
    /// Vuelto entregado.
    pub vuelto_centavos: i64,
    /// Total ya devuelto.
    pub ya_devuelto_centavos: i64,
    /// Nota.
    pub nota: String,
    /// Anulada.
    pub anulada: bool,
    /// Fecha de anulación.
    pub anulada_en: Option<String>,
    /// Líneas de la venta.
    pub items: Vec<VentaItemDetalle>,
    /// Pagos N-mixtos de la venta.
    pub pagos: Vec<VentaPagoDetalle>,
    /// Advertencia no bloqueante si falló la impresión térmica automática.
    #[serde(default)]
    pub advertencia_impresion: Option<String>,
}

/// Filtros combinables para el historial de ventas.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct FiltroVentas {
    /// Fecha inicial `YYYY-MM-DD`.
    pub desde: Option<String>,
    /// Fecha final `YYYY-MM-DD`.
    pub hasta: Option<String>,
    /// Estado: `validas`, `anuladas` o vacío (todas).
    pub estado: Option<String>,
    /// Código de medio de pago.
    pub medio_pago: Option<String>,
    /// Búsqueda por texto (ticket, cliente, vendedor, producto).
    pub q: Option<String>,
    /// Límite de filas (`1..=200`).
    pub limite: Option<i64>,
    /// Desplazamiento.
    pub offset: Option<i64>,
}

fn leer_config_i64(conn: &Connection, clave: &str, defecto: i64) -> i64 {
    conn.query_row(
        "SELECT valor FROM configuracion WHERE clave = ?1",
        [clave],
        |r| r.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .and_then(|v| v.parse::<i64>().ok())
    .unwrap_or(defecto)
}

/// Lista productos activos para el catálogo POS usando FTS5 cuando hay búsqueda.
pub fn listar_productos_pos(
    conn: &Connection,
    actor: &ContextoSesion,
    busqueda: Option<&str>,
    limite: Option<i64>,
    categoria_id: Option<i64>,
    ocultar_sin_stock: Option<bool>,
) -> Result<Vec<ProductoPos>, ErrorMostrador> {
    let lim = limite.unwrap_or(120).clamp(1, 500);
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let permitir_neg = leer_config_i64(conn, "permitir_stock_negativo", 0) == 1;
    let q_limpio = busqueda.map(str::trim).filter(|s| !s.is_empty());
    let filtro_cat_sql = if categoria_id.is_some() {
        " AND p.categoria_id = ?4"
    } else {
        ""
    };
    let filtro_stock_sql = if ocultar_sin_stock.unwrap_or(false) && !permitir_neg {
        " AND (p.controla_stock = 0 OR p.es_combo = 1 OR p.stock_milli > 0)"
    } else {
        ""
    };

    let mut out = Vec::new();
    let map_fila = |r: &rusqlite::Row<'_>| -> rusqlite::Result<ProductoPos> {
        Ok(ProductoPos {
            id: r.get(0)?,
            sku: r.get(1)?,
            codigo_barras: r.get(2)?,
            nombre: r.get(3)?,
            variante: r.get(4)?,
            unidad: r.get(5)?,
            permite_decimales: r.get::<_, i64>(6)? != 0,
            paso_milli: r.get(7)?,
            precio_centavos: r.get(8)?,
            costo_centavos: if ver_costos { Some(r.get(9)?) } else { None },
            stock_milli: r.get(10)?,
            controla_stock: r.get::<_, i64>(11)? != 0,
            alicuota_iva_bps: u32::try_from(r.get::<_, i64>(12)?).unwrap_or(2100),
            favorito: r.get::<_, i64>(13)? != 0,
            imagen_hash: r.get(14)?,
            imagen_alt: r.get(15)?,
            categoria_id: r.get(16)?,
            categoria_nombre: r.get(17)?,
            stock_min_milli: r.get(18)?,
            es_combo: r.get::<_, i64>(19)? != 0,
            es_pesable: r.get::<_, i64>(20)? != 0,
            tiene_variantes: r.get::<_, i64>(21)? != 0,
            permitir_stock_negativo: permitir_neg,
        })
    };

    if let Some(q) = q_limpio {
        let fts_q = construir_query_fts(q);
        let like = format!("%{q}%");
        let (where_q, p1) = if !fts_q.is_empty() {
            (
                "(p.id IN (SELECT rowid FROM productos_fts WHERE productos_fts MATCH ?1)
                  OR EXISTS(SELECT 1 FROM producto_codigos_barras cb WHERE cb.producto_id = p.id AND LOWER(cb.codigo) = LOWER(?2)))",
                fts_q.as_str(),
            )
        } else {
            (
                "(LOWER(p.sku) LIKE LOWER(?1)
                  OR LOWER(p.nombre) LIKE LOWER(?1)
                  OR LOWER(p.variante) LIKE LOWER(?1)
                  OR EXISTS(SELECT 1 FROM producto_codigos_barras cb WHERE cb.producto_id = p.id AND LOWER(cb.codigo) = LOWER(?2)))",
                like.as_str(),
            )
        };
        let sql = format!(
            "SELECT p.id, p.sku,
                    COALESCE((SELECT cb.codigo FROM producto_codigos_barras cb WHERE cb.producto_id = p.id ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1), ''),
                    p.nombre, p.variante,
                    COALESCE(u.codigo, 'u.'),
                    COALESCE(u.permite_decimales, 0),
                    COALESCE(u.paso_milli, 1000),
                    p.precio_centavos, p.costo_centavos, p.stock_milli, p.controla_stock,
                    COALESCE(a.tasa_bps, 2100), p.favorito, p.imagen_hash, p.imagen_alt,
                    p.categoria_id, COALESCE(cat.nombre, ''), p.stock_min_milli,
                    p.es_combo, p.es_pesable,
                    EXISTS(SELECT 1 FROM producto_variantes pv WHERE pv.producto_id = p.id AND pv.activa = 1)
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             LEFT JOIN categorias cat ON cat.id = p.categoria_id
             WHERE p.activo = 1 AND {where_q}{filtro_cat_sql}{filtro_stock_sql}
             ORDER BY p.favorito DESC, p.nombre ASC
             LIMIT ?3"
        );
        let mut stmt = conn.prepare(&sql)?;
        let filas = if let Some(cid) = categoria_id {
            stmt.query_map(params![p1, q, lim, cid], map_fila)?
        } else {
            stmt.query_map(params![p1, q, lim], map_fila)?
        };
        for f in filas {
            out.push(f?);
        }
    } else {
        let cat_sin_q = if categoria_id.is_some() {
            " AND p.categoria_id = ?2"
        } else {
            ""
        };
        let sql = format!(
            "SELECT p.id, p.sku,
                    COALESCE((SELECT cb.codigo FROM producto_codigos_barras cb WHERE cb.producto_id = p.id ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1), ''),
                    p.nombre, p.variante,
                    COALESCE(u.codigo, 'u.'),
                    COALESCE(u.permite_decimales, 0),
                    COALESCE(u.paso_milli, 1000),
                    p.precio_centavos, p.costo_centavos, p.stock_milli, p.controla_stock,
                    COALESCE(a.tasa_bps, 2100), p.favorito, p.imagen_hash, p.imagen_alt,
                    p.categoria_id, COALESCE(cat.nombre, ''), p.stock_min_milli,
                    p.es_combo, p.es_pesable,
                    EXISTS(SELECT 1 FROM producto_variantes pv WHERE pv.producto_id = p.id AND pv.activa = 1)
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             LEFT JOIN categorias cat ON cat.id = p.categoria_id
             WHERE p.activo = 1{cat_sin_q}{filtro_stock_sql}
             ORDER BY p.favorito DESC, p.nombre ASC
             LIMIT ?1"
        );
        let mut stmt = conn.prepare(&sql)?;
        let filas = if let Some(cid) = categoria_id {
            stmt.query_map(params![lim, cid], map_fila)?
        } else {
            stmt.query_map([lim], map_fila)?
        };
        for f in filas {
            out.push(f?);
        }
    }
    Ok(out)
}

/// Confirma una venta en una única transacción SQLite ACID.
pub fn confirmar_venta(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaConfirmarVenta,
) -> Result<VentaDetalle, ErrorMostrador> {
    if entrada.items.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El ticket está vacío. Agregá al menos un producto.".to_string(),
        ));
    }
    if entrada.pagos.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Agregá al menos un medio de pago.".to_string(),
        ));
    }

    let exigir_turno = leer_config_i64(conn, "exigir_turno_abierto", 1) == 1;
    let permitir_negativo = leer_config_i64(conn, "permitir_stock_negativo", 0) == 1;
    let tope_desc_bps =
        u32::try_from(leer_config_i64(conn, "tope_descuento_manual_bps", 5000).clamp(0, 10_000))
            .unwrap_or(5000);
    let redondeo_pesos = leer_config_i64(conn, "redondeo_pesos", 10);

    // BE-37: validar rango absoluto de descuento_bps (0..=10000)
    if entrada.descuento_bps > 10_000 {
        return Err(ErrorMostrador::Validacion(
            "El descuento no puede superar el 100%.".to_string(),
        ));
    }
    let idempotency_key = validar_idempotency_key(entrada.idempotency_key.as_deref())?;
    let payload_hash = if idempotency_key.is_some() {
        calcular_payload_hash_venta(entrada)?
    } else {
        String::new()
    };

    // BEGIN IMMEDIATE serializa confirmaciones concurrentes con la misma clave (P0-C).
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    if let Some(ref clave) = idempotency_key {
        let existente: Option<(i64, Option<i64>, String)> = tx
            .query_row(
                "SELECT venta_id, usuario_id, payload_hash FROM ventas_idempotencia WHERE clave = ?1",
                [clave],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some((venta_existente, uid_guardado, hash_guardado)) = existente {
            if let Some(uid) = uid_guardado {
                if uid != actor.usuario_id {
                    return Err(ErrorMostrador::Conflicto(
                        "La clave de idempotencia ya fue utilizada por otro usuario.".to_string(),
                    ));
                }
            }
            if !hash_guardado.is_empty() && hash_guardado != payload_hash {
                return Err(ErrorMostrador::Conflicto(
                    "La clave de idempotencia ya fue utilizada para una venta con datos diferentes."
                        .to_string(),
                ));
            }
            // Replay idempotente válido: devolver el detalle original sin mutar stock ni pagos.
            return obtener_venta_detalle(&tx, actor, venta_existente);
        }
    }

    // BE-04: nunca confiar en un booleano del cliente; validar/consumir token CSPRNG single-use.
    let mut token_desc_usado = false;
    if entrada.descuento_bps > 0
        && ((actor.seguridad_activa && !actor.tiene_permiso("pos.discount"))
            || entrada.descuento_bps > tope_desc_bps)
    {
        seguridad::consumir_autorizacion_supervisor(
            &tx,
            actor.usuario_id,
            entrada.token_autorizacion.as_deref(),
            "pos.discount",
        )?;
        token_desc_usado = true;
    }

    let turno_id = caja::obtener_turno_activo_id(&tx)?;
    if exigir_turno && turno_id.is_none() {
        return Err(ErrorMostrador::Validacion(
            "Abrí un turno de caja antes de confirmar ventas.".to_string(),
        ));
    }

    // BE-11: Resolver lista de precios aplicada (si corresponde) y promociones vigentes hoy (ART)
    let ajuste_lista_bps: i64 = if let Some(lid) = entrada.lista_precio_id {
        tx.query_row(
            "SELECT ajuste_bps FROM listas_precios WHERE id = ?1 AND activa = 1",
            [lid],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| {
            ErrorMostrador::Validacion(
                "La lista de precios seleccionada no existe o está inactiva.".to_string(),
            )
        })?
    } else {
        0
    };
    let hoy_ar = hoy_ar_ymd();
    let mut promos_activas: Vec<(String, serde_json::Value)> = Vec::new();
    {
        let mut stmt_pr = tx.prepare(
            "SELECT tipo, reglas_json FROM promociones
             WHERE activa = 1
               AND (TRIM(desde) = '' OR desde <= ?1)
               AND (TRIM(hasta) = '' OR hasta >= ?1)",
        )?;
        let rows_pr = stmt_pr.query_map([&hoy_ar], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for r in rows_pr {
            let (tipo, raw) = r?;
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                promos_activas.push((tipo, val));
            }
        }
    }

    let mod_series_garantia: bool = tx
        .query_row(
            "SELECT mod_series_garantia FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
        .is_some_and(|v| v != 0);

    // 1. Validar ítems, precios (lista + variante + promo), stock y calcular subtotal/costo/IVA
    struct LineaCalculada {
        producto_id: Option<i64>,
        variante_id: Option<i64>,
        sku: String,
        nombre: String,
        variante: String,
        unidad: String,
        cantidad_milli: i64,
        precio_unit_centavos: i64,
        costo_unit_centavos: i64,
        alicuota_iva_bps: u32,
        total_linea_centavos: i64,
        controla_stock: bool,
        es_combo: bool,
        nota: String,
    }

    let mut calculadas = Vec::with_capacity(entrada.items.len());
    let mut subtotal = 0_i64;
    let mut costo_total = 0_i64;
    let mut requiere_override = false;

    for it in &entrada.items {
        if it.cantidad_milli <= 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "Cantidad inválida para '{}'.",
                it.nombre
            )));
        }
        if it.precio_unit_centavos < 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "El precio de '{}' no puede ser negativo.",
                it.nombre
            )));
        }

        let (
            sku_final,
            nombre_final,
            variante_final,
            unidad_final,
            costo_u,
            iva_bps,
            controla_stock,
            es_combo,
            precio_catalogo,
        ) = if let Some(pid) = it.producto_id {
            type FilaProdVenta = (
                String,
                String,
                String,
                String,
                i64,
                i64,
                i64,
                i64,
                i64,
                i64,
                i64,
            );
            let row: Option<FilaProdVenta> = tx
                .query_row(
                    "SELECT p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                            p.costo_centavos, p.precio_centavos, p.stock_milli, p.controla_stock,
                            p.es_combo, p.activo, COALESCE(a.tasa_bps, 2100)
                     FROM productos p
                     LEFT JOIN unidades_medida u ON u.id = p.unidad_id
                     LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
                     WHERE p.id = ?1",
                    [pid],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                            r.get(6)?,
                            r.get(7)?,
                            r.get(8)?,
                            r.get(9)?,
                            r.get(10)?,
                        ))
                    },
                )
                .optional()?;
            let Some((
                sku_db,
                nombre_db,
                mut variante_db,
                unidad_db,
                c_u,
                p_base,
                stk,
                ctrl,
                combo_i,
                act,
                iva,
            )) = row
            else {
                return Err(ErrorMostrador::NoEncontrado(format!("Producto #{pid}")));
            };
            if act == 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "El producto '{nombre_db}' está dado de baja."
                )));
            }
            let es_c = combo_i != 0;
            if !es_c && ctrl != 0 && !permitir_negativo && stk < it.cantidad_milli {
                return Err(ErrorMostrador::Validacion(format!(
                    "Stock insuficiente para '{nombre_db}'."
                )));
            }
            // Resolver precio por lista de precios (override específico o ajuste_bps)
            let mut p_resuelto = if let Some(lid) = entrada.lista_precio_id {
                let especifico: Option<i64> = tx
                    .query_row(
                        "SELECT precio_centavos FROM producto_precios_lista WHERE producto_id = ?1 AND lista_id = ?2",
                        params![pid, lid],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(p_esp) = especifico {
                    p_esp
                } else if ajuste_lista_bps != 0 {
                    let mag = u32::try_from(ajuste_lista_bps.unsigned_abs()).unwrap_or(0);
                    let delta = aplicar_bps_half_up(p_base, mag)?;
                    if ajuste_lista_bps < 0 {
                        p_base.saturating_sub(delta).max(0)
                    } else {
                        p_base.saturating_add(delta)
                    }
                } else {
                    p_base
                }
            } else {
                p_base
            };
            // Sumar extra de variante y usar su etiqueta autoritativa si se seleccionó variante_id
            if let Some(var_id) = it.variante_id {
                let var_row: Option<(i64, i64, i64, String)> = tx
                    .query_row(
                        "SELECT stock_milli, precio_extra_centavos, activa, atributos_json
                         FROM producto_variantes WHERE id = ?1 AND producto_id = ?2",
                        params![var_id, pid],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                    )
                    .optional()?;
                let Some((v_stk, v_extra, v_act, v_attrs)) = var_row else {
                    return Err(ErrorMostrador::Validacion(format!(
                        "La variante #{var_id} no pertenece a '{nombre_db}'."
                    )));
                };
                if v_act == 0 {
                    return Err(ErrorMostrador::Validacion(format!(
                        "La variante de '{nombre_db}' está inactiva."
                    )));
                }
                if ctrl != 0 && !permitir_negativo && v_stk < it.cantidad_milli {
                    return Err(ErrorMostrador::Validacion(format!(
                        "Stock insuficiente en variante de '{nombre_db}'."
                    )));
                }
                if variante_db.trim().is_empty() && !v_attrs.trim().is_empty() {
                    if let Ok(serde_json::Value::Object(map)) =
                        serde_json::from_str::<serde_json::Value>(&v_attrs)
                    {
                        variante_db = map
                            .into_iter()
                            .map(|(k, v)| match v.as_str() {
                                Some(s) => format!("{k}: {s}"),
                                None => format!("{k}: {v}"),
                            })
                            .collect::<Vec<_>>()
                            .join(" / ");
                    }
                }
                p_resuelto = p_resuelto.saturating_add(v_extra).max(0);
            }
            // Aplicar promoción vigente más favorable al cliente (BE-11; exige producto_id explícito).
            let mut precio_promo = p_resuelto;
            for (tipo_pr, reglas) in &promos_activas {
                let Some(prod_obj) = reglas.get("producto_id").and_then(|v| v.as_i64()) else {
                    continue;
                };
                if prod_obj != pid {
                    continue;
                }
                match tipo_pr.as_str() {
                    "precio_fijo" => {
                        if let Some(pf) = reglas.get("precio_centavos").and_then(|v| v.as_i64()) {
                            if pf >= 0 {
                                precio_promo = precio_promo.min(pf);
                            }
                        }
                    }
                    "descuento_pct" => {
                        if let Some(bps) = reglas.get("bps").and_then(|v| v.as_u64()) {
                            let d = aplicar_bps_half_up(
                                p_resuelto,
                                u32::try_from(bps).unwrap_or(0).min(10_000),
                            )?;
                            precio_promo = precio_promo.min(p_resuelto.saturating_sub(d));
                        }
                    }
                    _ => {}
                }
            }
            (
                sku_db,
                nombre_db,
                variante_db,
                unidad_db,
                c_u,
                u32::try_from(iva).unwrap_or(2100),
                ctrl != 0,
                es_c,
                Some((p_resuelto, precio_promo)),
            )
        } else {
            let nombre_libre = it.nombre.trim();
            if nombre_libre.is_empty() {
                return Err(ErrorMostrador::Validacion(
                    "El nombre de un ítem libre es obligatorio.".to_string(),
                ));
            }
            // BE-37: validar alícuota IVA contra alícuotas activas para ítems libres
            let iva_ok: i64 = tx.query_row(
                "SELECT COUNT(*) FROM alicuotas_iva WHERE tasa_bps = ?1 AND activa = 1",
                [i64::from(it.alicuota_iva_bps)],
                |r| r.get(0),
            )?;
            if iva_ok == 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "Alícuota de IVA inválida ({} bps) en ítem libre '{nombre_libre}'.",
                    it.alicuota_iva_bps
                )));
            }
            (
                it.sku.trim().to_string(),
                nombre_libre.to_string(),
                it.variante.trim().to_string(),
                it.unidad.trim().to_string(),
                it.costo_unit_centavos.max(0),
                it.alicuota_iva_bps,
                false,
                false,
                None,
            )
        };

        if let Some((p_lista, p_promo)) = precio_catalogo {
            if it.precio_unit_centavos != p_lista && it.precio_unit_centavos != p_promo {
                requiere_override = true;
            }
        }

        let total_linea = calcular_total_linea(
            Centavos(it.precio_unit_centavos),
            Milesimas(it.cantidad_milli),
        )?
        .0;
        let costo_linea = calcular_total_linea(Centavos(costo_u), Milesimas(it.cantidad_milli))?.0;

        subtotal = subtotal.saturating_add(total_linea);
        costo_total = costo_total.saturating_add(costo_linea);

        calculadas.push(LineaCalculada {
            producto_id: it.producto_id,
            variante_id: it.variante_id,
            sku: sku_final,
            nombre: nombre_final,
            variante: variante_final,
            unidad: unidad_final,
            cantidad_milli: it.cantidad_milli,
            precio_unit_centavos: it.precio_unit_centavos,
            costo_unit_centavos: costo_u,
            alicuota_iva_bps: iva_bps,
            total_linea_centavos: total_linea,
            controla_stock,
            es_combo,
            nota: it.nota.trim().to_string(),
        });
    }

    if requiere_override && actor.seguridad_activa && !actor.tiene_permiso("pos.price_override") {
        if token_desc_usado {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para modificar precios en caja (solicitá autorización de supervisor específica).".to_string(),
            ));
        }
        seguridad::consumir_autorizacion_supervisor(
            &tx,
            actor.usuario_id,
            entrada.token_autorizacion.as_deref(),
            "pos.price_override",
        )?;
    }

    // Validar consumo acumulado por producto/variante (cierra líneas duplicadas + combos).
    if !permitir_negativo {
        let mut consumo_prod: std::collections::BTreeMap<i64, i64> =
            std::collections::BTreeMap::new();
        let mut consumo_var: std::collections::BTreeMap<i64, i64> =
            std::collections::BTreeMap::new();
        for l in &calculadas {
            if let Some(vid) = l.variante_id {
                if l.controla_stock {
                    let e = consumo_var.entry(vid).or_insert(0);
                    *e = e.saturating_add(l.cantidad_milli);
                }
            }
            if let Some(pid) = l.producto_id {
                if l.es_combo {
                    let mut stmt_cc = tx.prepare(
                        "SELECT cc.componente_producto_id, cc.cantidad_milli, p.controla_stock
                         FROM combo_componentes cc
                         JOIN productos p ON p.id = cc.componente_producto_id
                         WHERE cc.combo_producto_id = ?1",
                    )?;
                    let comps = stmt_cc
                        .query_map([pid], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, i64>(1)?,
                                r.get::<_, i64>(2)?,
                            ))
                        })?
                        .collect::<Result<Vec<_>, _>>()?;
                    for (cid, cant_comp, cctrl) in comps {
                        if cctrl == 0 {
                            continue;
                        }
                        let c_uso = crate::core::dinero::div_redondear_half_up_i128(
                            i128::from(cant_comp) * i128::from(l.cantidad_milli),
                            1000,
                        )
                        .ok()
                        .and_then(|v| i64::try_from(v).ok())
                        .unwrap_or(0);
                        let e = consumo_prod.entry(cid).or_insert(0);
                        *e = e.saturating_add(c_uso);
                    }
                } else if l.controla_stock {
                    let e = consumo_prod.entry(pid).or_insert(0);
                    *e = e.saturating_add(l.cantidad_milli);
                }
            }
        }
        for (pid, req) in consumo_prod {
            let (nom, stk): (String, i64) = tx.query_row(
                "SELECT nombre, stock_milli FROM productos WHERE id = ?1",
                [pid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if stk < req {
                return Err(ErrorMostrador::Validacion(format!(
                    "Stock insuficiente para '{nom}': disponible {}.",
                    crate::core::dinero::formatear_milesimas_es(Milesimas(stk.max(0)))
                )));
            }
        }
        for (vid, req) in consumo_var {
            let (sku_v, stk_v): (String, i64) = tx.query_row(
                "SELECT sku_variante, stock_milli FROM producto_variantes WHERE id = ?1",
                [vid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if stk_v < req {
                return Err(ErrorMostrador::Validacion(format!(
                    "Stock insuficiente en la variante '{sku_v}': disponible {}.",
                    crate::core::dinero::formatear_milesimas_es(Milesimas(stk_v.max(0)))
                )));
            }
        }
    }

    let descuento_centavos = aplicar_bps_half_up(subtotal, entrada.descuento_bps)?;
    let neto_desc = subtotal.saturating_sub(descuento_centavos);

    // 2. Validar pagos N-mixtos, cuotas y recalcular ajuste sobre BASE NETA antes del ajuste (BE-05, BE-12, BE-37)
    let mut suma_pagos = 0_i64;
    let mut suma_base_neta = 0_i64;
    let mut monto_efectivo = 0_i64;
    let mut monto_fiado = 0_i64;
    let mut ajuste_pago_total = 0_i64;
    let mut etiquetas_ajuste = Vec::new();

    for p in &entrada.pagos {
        if p.monto_centavos <= 0 {
            return Err(ErrorMostrador::Validacion(
                "Cada medio de pago debe tener un monto mayor a cero.".to_string(),
            ));
        }
        let medio = medios_pago::obtener_medio_por_codigo(&tx, &p.medio_pago_codigo)?
            .filter(|m| m.activo)
            .ok_or_else(|| {
                ErrorMostrador::Validacion(format!(
                    "El medio de pago '{}' no está habilitado.",
                    p.medio_pago_codigo
                ))
            })?;
        let cuotas_req = p.cuotas.max(1);
        if medio.permite_cuotas {
            let permitidas: Vec<i64> = medio
                .cuotas_csv
                .split(',')
                .filter_map(|s| s.trim().parse::<i64>().ok())
                .collect();
            if !permitidas.is_empty() && !permitidas.contains(&cuotas_req) {
                return Err(ErrorMostrador::Validacion(format!(
                    "Cuotas ({cuotas_req}) no habilitadas para '{}'.",
                    medio.nombre
                )));
            }
        } else if cuotas_req != 1 {
            return Err(ErrorMostrador::Validacion(format!(
                "El medio '{}' no admite cuotas.",
                medio.nombre
            )));
        }

        suma_pagos = suma_pagos.saturating_add(p.monto_centavos);
        if medio.impacta_caja_fisica {
            monto_efectivo = monto_efectivo.saturating_add(p.monto_centavos);
        }
        if medio.requiere_cliente {
            monto_fiado = monto_fiado.saturating_add(p.monto_centavos);
        }
        if medio.ajuste_bps != 0 {
            etiquetas_ajuste.push(medio.nombre.clone());
            // BE-12: revertir el factor (10000 + ajuste_bps) / 10000 para hallar base neta exacta
            let denom = 10_000_i128 + i128::from(medio.ajuste_bps);
            if denom <= 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "Ajuste inválido en medio '{}'.",
                    medio.nombre
                )));
            }
            let base_i128 = crate::core::dinero::div_redondear_half_up_i128(
                i128::from(p.monto_centavos) * 10_000,
                denom,
            )?;
            let base_i = i64::try_from(base_i128).unwrap_or(p.monto_centavos);
            let aj_i = p.monto_centavos.saturating_sub(base_i);
            suma_base_neta = suma_base_neta.saturating_add(base_i);
            ajuste_pago_total = ajuste_pago_total.saturating_add(aj_i);
        } else {
            suma_base_neta = suma_base_neta.saturating_add(p.monto_centavos);
        }
    }

    // BE-05 / N-P1-27: tolerancia estricta (no admitir subpagos de hasta $51 ARS).
    // `total_esperado` ya incorpora `redondear_comercial`, por lo que solo se admite
    // hasta 1 centavo por tramo de pago para absorber diferencias mínimas de prorrateo.
    let tolerancia_centavos = i64::try_from(entrada.pagos.len()).unwrap_or(1).max(1);
    let total_esperado = if entrada.pagos.len() == 1 {
        let base_1 = neto_desc.saturating_add(ajuste_pago_total);
        // Recálculo exacto para pago único desde neto_desc (BE-12)
        if let Some(p0) = entrada.pagos.first() {
            if let Some(m0) = medios_pago::obtener_medio_por_codigo(&tx, &p0.medio_pago_codigo)? {
                let mag = u32::try_from(m0.ajuste_bps.unsigned_abs()).unwrap_or(0);
                let aj_exacto = aplicar_bps_half_up(neto_desc, mag)?;
                let b_exacto = if m0.ajuste_bps < 0 {
                    neto_desc.saturating_sub(aj_exacto)
                } else {
                    neto_desc.saturating_add(aj_exacto)
                };
                ajuste_pago_total = b_exacto.saturating_sub(neto_desc);
                redondear_comercial(Centavos(b_exacto), redondeo_pesos).0
            } else {
                redondear_comercial(Centavos(base_1), redondeo_pesos).0
            }
        } else {
            redondear_comercial(Centavos(base_1), redondeo_pesos).0
        }
    } else {
        redondear_comercial(
            Centavos(neto_desc.saturating_add(ajuste_pago_total)),
            redondeo_pesos,
        )
        .0
    };

    if (suma_pagos - total_esperado).abs() > tolerancia_centavos
        && (suma_base_neta - neto_desc).abs() > tolerancia_centavos
    {
        return Err(ErrorMostrador::Validacion(format!(
            "La suma de los pagos ({suma_pagos} cent.) no coincide con el total esperado ({total_esperado} cent.)."
        )));
    }

    let total_final = suma_pagos;
    let ajuste_pago_centavos = ajuste_pago_total;
    let redondeo_centavos = total_final
        .saturating_sub(neto_desc)
        .saturating_sub(ajuste_pago_centavos);

    // 3. Vuelto en efectivo (rechaza abonado negativo; 0 en efectivo normaliza al monto efectivo)
    if entrada.abonado_centavos < 0 {
        return Err(ErrorMostrador::Validacion(
            "El efectivo abonado no puede ser negativo.".to_string(),
        ));
    }
    let (abonado, vuelto) = if monto_efectivo > 0 {
        if entrada.abonado_centavos > 0 {
            if entrada.abonado_centavos < monto_efectivo {
                return Err(ErrorMostrador::Validacion(
                    "El efectivo abonado no cubre la porción en efectivo.".to_string(),
                ));
            }
            (
                entrada.abonado_centavos,
                entrada.abonado_centavos - monto_efectivo,
            )
        } else {
            (monto_efectivo, 0)
        }
    } else {
        (0, 0)
    };

    // 4. Validar módulo de cuentas corrientes, cliente y límite de crédito si hay cuenta corriente
    if monto_fiado > 0 {
        let mod_cc: i64 = tx
            .query_row(
                "SELECT mod_cuentas_corrientes FROM perfil_comercio WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(1);
        if mod_cc == 0 {
            return Err(ErrorMostrador::Validacion(
                "El módulo de Cuentas Corrientes está desactivado en Configuración.".to_string(),
            ));
        }
    }
    let cliente_nombre = if let Some(cid) = entrada.cliente_id {
        let cli = clientes::obtener_cliente(&tx, cid)?;
        if monto_fiado > 0 && cli.limite_centavos > 0 {
            let nuevo_saldo = cli.saldo_centavos.saturating_add(monto_fiado);
            if nuevo_saldo > cli.limite_centavos {
                return Err(ErrorMostrador::Validacion(format!(
                    "'{}' supera su límite de crédito.",
                    cli.nombre
                )));
            }
        }
        cli.nombre
    } else {
        if monto_fiado > 0 {
            return Err(ErrorMostrador::Validacion(
                "Seleccioná un cliente para cargar en Cuenta Corriente.".to_string(),
            ));
        }
        "Consumidor final".to_string()
    };

    // 5. Calcular IVA total incluido prorrateado por línea
    let mut iva_total = 0_i64;
    for l in &calculadas {
        let base_linea = if subtotal > 0 {
            let prop = i128::from(total_final) * i128::from(l.total_linea_centavos);
            let red = crate::core::dinero::div_redondear_half_up_i128(prop, i128::from(subtotal))?;
            i64::try_from(red).unwrap_or(l.total_linea_centavos)
        } else {
            l.total_linea_centavos
        };
        iva_total = iva_total.saturating_add(
            calcular_iva_incluido(Centavos(base_linea), PuntosBase(l.alicuota_iva_bps))?.0,
        );
    }

    // 6. Validar presupuesto origen si corresponde
    if let Some(qid) = entrada.presupuesto_origen_id {
        let estado_q: Option<(String, Option<i64>)> = tx
            .query_row(
                "SELECT estado, venta_id_convertida FROM presupuestos WHERE id = ?1",
                [qid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((est, vid_prev)) = estado_q else {
            return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{qid}")));
        };
        if est != "abierto" || vid_prev.is_some() {
            return Err(ErrorMostrador::Validacion(format!(
                "El presupuesto #{qid} ya fue convertido o no está abierto."
            )));
        }
    }

    let ahora = ahora_local_iso();
    tx.execute(
        "INSERT INTO ventas
            (fecha, turno_id, usuario_id, vendedor_nombre, cliente_id, cliente_nombre,
             lista_precio_id, subtotal_centavos, descuento_bps, descuento_centavos,
             ajuste_pago_etiqueta, ajuste_pago_centavos, redondeo_centavos, iva_centavos,
             total_centavos, costo_total_centavos, abonado_centavos, vuelto_centavos, nota, anulada)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, 0)",
        params![
            ahora,
            turno_id,
            actor.usuario_id,
            actor.usuario_nombre,
            entrada.cliente_id,
            cliente_nombre,
            entrada.lista_precio_id,
            subtotal,
            i64::from(entrada.descuento_bps),
            descuento_centavos,
            etiquetas_ajuste.join(" + "),
            ajuste_pago_centavos,
            redondeo_centavos,
            iva_total,
            total_final,
            costo_total,
            abonado,
            vuelto,
            entrada.nota.trim(),
        ],
    )?;
    let venta_id = tx.last_insert_rowid();

    // P0-C: reservar la clave antes de cualquier mutación de stock o pagos.
    // Si la transacción revierte, la reserva también se revierte.
    if let Some(ref clave) = idempotency_key {
        tx.execute(
            "INSERT INTO ventas_idempotencia (clave, venta_id, usuario_id, payload_hash, creado_en)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![clave, venta_id, actor.usuario_id, payload_hash, ahora],
        )?;
    }

    for l in &calculadas {
        let mut componentes_snapshot_json: Option<String> = None;
        let comps_combo: Vec<(i64, i64, String, String, i64, i64)> = if let (true, Some(pid)) =
            (l.es_combo, l.producto_id)
        {
            let mut stmt_cc = tx.prepare(
                    "SELECT cc.componente_producto_id, cc.cantidad_milli, p.sku, p.nombre, p.stock_milli, p.controla_stock
                     FROM combo_componentes cc
                     JOIN productos p ON p.id = cc.componente_producto_id
                     WHERE cc.combo_producto_id = ?1",
                )?;
            let filas = stmt_cc
                .query_map([pid], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt_cc);
            if !filas.is_empty() {
                let snap: Vec<serde_json::Value> = filas
                    .iter()
                    .map(|(cid, cant_comp, csku, cnom, _, cctrl)| {
                        serde_json::json!({
                            "producto_id": cid,
                            "cantidad_milli": cant_comp,
                            "sku": csku,
                            "nombre": cnom,
                            "controla_stock": *cctrl != 0,
                        })
                    })
                    .collect();
                componentes_snapshot_json = Some(serde_json::to_string(&snap)?);
            }
            filas
        } else {
            Vec::new()
        };

        tx.execute(
            "INSERT INTO venta_items
                (venta_id, producto_id, variante_id, sku, nombre, variante, unidad, cantidad_milli,
                 precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos,
                 nota, componentes_snapshot_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                venta_id,
                l.producto_id,
                l.variante_id,
                l.sku,
                l.nombre,
                l.variante,
                l.unidad,
                l.cantidad_milli,
                l.precio_unit_centavos,
                l.costo_unit_centavos,
                i64::from(l.alicuota_iva_bps),
                l.total_linea_centavos,
                l.nota,
                componentes_snapshot_json
            ],
        )?;
        if let Some(var_id) = l.variante_id {
            tx.execute(
                "UPDATE producto_variantes SET stock_milli = stock_milli - ?1 WHERE id = ?2",
                params![l.cantidad_milli, var_id],
            )?;
        }
        if let Some(pid) = l.producto_id {
            if l.es_combo {
                // BE-11: descontar componentes de combo en stock y kardex
                for (cid, cant_comp, csku, cnom, cstk, cctrl) in comps_combo {
                    if cctrl == 0 {
                        continue;
                    }
                    let consumo = crate::core::dinero::div_redondear_half_up_i128(
                        i128::from(cant_comp) * i128::from(l.cantidad_milli),
                        1000,
                    )
                    .ok()
                    .and_then(|v| i64::try_from(v).ok())
                    .unwrap_or(0);
                    if consumo <= 0 {
                        continue;
                    }
                    if !permitir_negativo && cstk < consumo {
                        return Err(ErrorMostrador::Validacion(format!(
                            "Stock insuficiente del componente '{cnom}' para combo '{}'.",
                            l.nombre
                        )));
                    }
                    // P0-B: descuento relativo para no pisar stock de líneas previas del mismo ticket.
                    let stock_resultante: i64 = tx.query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli - ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![consumo, ahora, cid],
                        |r| r.get(0),
                    )?;
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'venta', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            cid,
                            csku,
                            cnom,
                            -consumo,
                            stock_resultante,
                            format!("Venta #{venta_id} (combo '{}')", l.sku),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            } else if l.controla_stock {
                // P0-B: descuento relativo + RETURNING para kardex coherente con líneas repetidas.
                let stock_resultante: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = stock_milli - ?1, actualizado_en = ?2
                     WHERE id = ?3 RETURNING stock_milli",
                    params![l.cantidad_milli, ahora, pid],
                    |r| r.get(0),
                )?;
                // BE-11: descontar lotes no vencidos por orden FEFO si el producto tiene lotes cargados
                let mut restante = l.cantidad_milli;
                let mut stmt_l = tx.prepare(
                    "SELECT id, cantidad_milli FROM producto_lotes
                     WHERE producto_id = ?1 AND cantidad_milli > 0
                       AND (TRIM(vence_el) = '' OR vence_el >= ?2)
                     ORDER BY CASE WHEN TRIM(vence_el) = '' THEN 1 ELSE 0 END, vence_el ASC, id ASC",
                )?;
                let lotes_disp = stmt_l
                    .query_map(params![pid, &hoy_ar], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
                    })?
                    .collect::<Result<Vec<_>, _>>()?;
                drop(stmt_l);
                for (lid, lqty) in lotes_disp {
                    if restante <= 0 {
                        break;
                    }
                    let tomar = restante.min(lqty);
                    tx.execute(
                        "UPDATE producto_lotes SET cantidad_milli = cantidad_milli - ?1 WHERE id = ?2",
                        params![tomar, lid],
                    )?;
                    // BED-012: registrar lote exacto descontado para reversión fiel al anular/devolver.
                    tx.execute(
                        "INSERT INTO venta_item_lotes (venta_id, producto_id, lote_id, cantidad_milli)
                         VALUES (?1, ?2, ?3, ?4)",
                        params![venta_id, pid, lid, tomar],
                    )?;
                    restante -= tomar;
                }
                if restante > 0 {
                    // P1-16: si el producto usa lotes y no alcanzan los vigentes, abortar la venta
                    // (la transacción revierte el descuento de stock ya aplicado).
                    let total_lotes: i64 = tx.query_row(
                        "SELECT COUNT(*) FROM producto_lotes WHERE producto_id = ?1",
                        [pid],
                        |r| r.get(0),
                    )?;
                    if total_lotes > 0 && !permitir_negativo {
                        return Err(ErrorMostrador::Validacion(format!(
                            "Stock insuficiente en lotes vigentes para '{}': faltan {} milésimas por cubrir.",
                            l.nombre, restante
                        )));
                    }
                }
                // BED-012: marcar series disponibles como vendidas (coincidencia en nota o FIFO si hay unidades enteras).
                let nota_limpia = l.nota.trim();
                let mut marcadas = 0_i64;
                if !nota_limpia.is_empty() {
                    let act = tx.execute(
                        "UPDATE producto_series SET estado = 'vendida', venta_id = ?1
                         WHERE producto_id = ?2 AND estado = 'disponible' AND LOWER(serie) = LOWER(?3)",
                        params![venta_id, pid, nota_limpia],
                    )?;
                    marcadas = i64::try_from(act).unwrap_or(0);
                }
                let unidades_pend = (l.cantidad_milli / 1000).saturating_sub(marcadas);
                // Solo asignar series automáticamente por FIFO si el módulo de series/garantía está activo.
                if mod_series_garantia && unidades_pend > 0 {
                    let mut stmt_s = tx.prepare(
                        "SELECT id FROM producto_series
                         WHERE producto_id = ?1 AND estado = 'disponible'
                         ORDER BY id ASC LIMIT ?2",
                    )?;
                    let ids_serie = stmt_s
                        .query_map(params![pid, unidades_pend], |r| r.get::<_, i64>(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    drop(stmt_s);
                    for sid in ids_serie {
                        tx.execute(
                            "UPDATE producto_series SET estado = 'vendida', venta_id = ?1 WHERE id = ?2",
                            params![venta_id, sid],
                        )?;
                    }
                }
                tx.execute(
                    "INSERT INTO movimientos_stock
                        (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                         stock_resultante_milli, motivo, referencia_id, usuario_id)
                     VALUES (?1, ?2, ?3, ?4, 'venta', ?5, ?6, ?7, ?8, ?9)",
                    params![
                        ahora,
                        pid,
                        l.sku,
                        l.nombre,
                        -l.cantidad_milli,
                        stock_resultante,
                        format!("Venta #{venta_id}"),
                        venta_id,
                        actor.usuario_id
                    ],
                )?;
            }
        }
    }

    for p in &entrada.pagos {
        tx.execute(
            "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas, referencia)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                venta_id,
                p.medio_pago_codigo.trim(),
                p.monto_centavos,
                p.cuotas.max(1),
                p.referencia.trim()
            ],
        )?;
    }

    if monto_fiado > 0 {
        if let Some(cid) = entrada.cliente_id {
            tx.execute(
                "UPDATE clientes SET saldo_centavos = saldo_centavos + ?1 WHERE id = ?2",
                params![monto_fiado, cid],
            )?;
            tx.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
                 VALUES (?1, ?2, 'venta_fiado', ?3, ?4, 'fiado', ?5)",
                params![cid, ahora, venta_id, monto_fiado, format!("Venta #{venta_id}")],
            )?;
        }
    }

    if let Some(qid) = entrada.presupuesto_origen_id {
        tx.execute(
            "UPDATE presupuestos SET estado = 'convertido', venta_id_convertida = ?1 WHERE id = ?2",
            params![venta_id, qid],
        )?;
    }

    if !entrada.clave_sesion_carrito.trim().is_empty() {
        carritos::limpiar_carrito_activo(&tx, entrada.clave_sesion_carrito.trim())?;
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "venta_confirmar",
        "venta",
        Some(venta_id),
        &format!(
            "Venta #{venta_id} por {total_final} centavos ({})",
            cliente_nombre
        ),
    )?;

    // Encolado automático en outbox offline ARCA si está habilitada (BE-18: no silenciar errores)
    let cfg_arca = crate::arca::wsfe::obtener_config_arca(&tx)?;
    if cfg_arca.habilitado {
        crate::arca::wsfe::encolar_venta_arca(&tx, venta_id)?;
    }

    tx.commit()?;
    obtener_venta_detalle(conn, actor, venta_id)
}

/// Obtiene el detalle completo de una venta, incluyendo cantidades ya devueltas por línea.
pub fn obtener_venta_detalle(
    conn: &Connection,
    actor: &ContextoSesion,
    venta_id: i64,
) -> Result<VentaDetalle, ErrorMostrador> {
    type FilaVentaDetalle = (
        String,
        Option<i64>,
        String,
        Option<i64>,
        String,
        i64,
        i64,
        i64,
        String,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        String,
        i64,
        Option<String>,
    );

    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let row: Option<FilaVentaDetalle> = conn
        .query_row(
            "SELECT fecha, turno_id, vendedor_nombre, cliente_id, cliente_nombre,
                    subtotal_centavos, descuento_bps, descuento_centavos, ajuste_pago_etiqueta,
                    ajuste_pago_centavos, redondeo_centavos, iva_centavos, total_centavos,
                    costo_total_centavos, abonado_centavos, vuelto_centavos, nota, anulada, anulada_en
             FROM ventas WHERE id = ?1",
            [venta_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                    r.get(15)?,
                    r.get(16)?,
                    r.get(17)?,
                    r.get(18)?,
                ))
            },
        )
        .optional()?;

    let Some((
        fecha,
        turno_id,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps,
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        iva_centavos,
        total_centavos,
        costo_total_centavos,
        abonado_centavos,
        vuelto_centavos,
        nota,
        anulada_int,
        anulada_en,
    )) = row
    else {
        return Err(ErrorMostrador::NoEncontrado(format!("Venta #{venta_id}")));
    };

    let ya_devuelto_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(reembolso_centavos), 0) FROM devoluciones WHERE venta_id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;

    let mut stmt_items = conn.prepare(
        "SELECT vi.id, vi.producto_id, vi.sku, vi.nombre, vi.variante, vi.unidad,
                vi.cantidad_milli,
                COALESCE((SELECT SUM(di.cantidad_milli) FROM devolucion_items di WHERE di.venta_item_id = vi.id), 0),
                vi.precio_unit_centavos, vi.costo_unit_centavos, vi.alicuota_iva_bps,
                vi.total_linea_centavos, vi.nota
         FROM venta_items vi
         WHERE vi.venta_id = ?1
         ORDER BY vi.id ASC",
    )?;
    let filas_items = stmt_items.query_map([venta_id], |r| {
        Ok(VentaItemDetalle {
            id: r.get(0)?,
            producto_id: r.get(1)?,
            sku: r.get(2)?,
            nombre: r.get(3)?,
            variante: r.get(4)?,
            unidad: r.get(5)?,
            cantidad_milli: r.get(6)?,
            devuelto_milli: r.get(7)?,
            precio_unit_centavos: r.get(8)?,
            costo_unit_centavos: if ver_costos { Some(r.get(9)?) } else { None },
            alicuota_iva_bps: u32::try_from(r.get::<_, i64>(10)?).unwrap_or(2100),
            total_linea_centavos: r.get(11)?,
            nota: r.get(12)?,
        })
    })?;
    let mut items = Vec::new();
    for f in filas_items {
        items.push(f?);
    }

    let mut stmt_pagos = conn.prepare(
        "SELECT vp.id, vp.medio_pago_codigo, COALESCE(mp.nombre, vp.medio_pago_codigo),
                vp.monto_centavos, vp.cuotas, vp.referencia
         FROM venta_pagos vp
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE vp.venta_id = ?1
         ORDER BY vp.id ASC",
    )?;
    let filas_pagos = stmt_pagos.query_map([venta_id], |r| {
        Ok(VentaPagoDetalle {
            id: r.get(0)?,
            medio_pago_codigo: r.get(1)?,
            medio_pago_nombre: r.get(2)?,
            monto_centavos: r.get(3)?,
            cuotas: r.get(4)?,
            referencia: r.get(5)?,
        })
    })?;
    let mut pagos = Vec::new();
    for f in filas_pagos {
        pagos.push(f?);
    }

    Ok(VentaDetalle {
        id: venta_id,
        fecha,
        turno_id,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps: u32::try_from(descuento_bps).unwrap_or(0),
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        iva_centavos,
        total_centavos,
        costo_total_centavos: if ver_costos {
            Some(costo_total_centavos)
        } else {
            None
        },
        abonado_centavos,
        vuelto_centavos,
        ya_devuelto_centavos,
        nota,
        anulada: anulada_int != 0,
        anulada_en,
        items,
        pagos,
        advertencia_impresion: None,
    })
}

/// Lista ventas con filtros combinables (sin ganancia falsa en ventas anuladas).
pub fn listar_ventas(
    conn: &Connection,
    actor: &ContextoSesion,
    filtro: &FiltroVentas,
) -> Result<Vec<VentaResumen>, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let limite = filtro.limite.unwrap_or(50).clamp(1, 200);
    let offset = filtro.offset.unwrap_or(0).max(0);
    let desde = filtro
        .desde
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let hasta = filtro
        .hasta
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let estado = filtro.estado.as_deref().map(str::trim).unwrap_or("");
    let medio = filtro
        .medio_pago
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let q_like = filtro
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let mut stmt = conn.prepare(
        "SELECT v.id, v.fecha, v.turno_id, v.vendedor_nombre, v.cliente_nombre,
                COALESCE((SELECT GROUP_CONCAT(COALESCE(mp.nombre, vp.medio_pago_codigo), ' + ')
                          FROM venta_pagos vp
                          LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
                          WHERE vp.venta_id = v.id), ''),
                v.total_centavos, v.costo_total_centavos,
                COALESCE((SELECT SUM(d.reembolso_centavos) FROM devoluciones d WHERE d.venta_id = v.id), 0),
                COALESCE((SELECT SUM(CASE WHEN d.repone_stock = 1 THEN d.costo_centavos ELSE 0 END)
                          FROM devoluciones d WHERE d.venta_id = v.id), 0),
                v.anulada
         FROM ventas v
         WHERE (?1 IS NULL OR substr(v.fecha, 1, 10) >= ?1)
           AND (?2 IS NULL OR substr(v.fecha, 1, 10) <= ?2)
           AND (?3 = '' OR (?3 = 'validas' AND v.anulada = 0) OR (?3 = 'anuladas' AND v.anulada = 1))
           AND (?4 IS NULL OR EXISTS(SELECT 1 FROM venta_pagos vp WHERE vp.venta_id = v.id AND LOWER(vp.medio_pago_codigo) = LOWER(?4)))
           AND (?5 IS NULL OR CAST(v.id AS TEXT) LIKE ?5 OR LOWER(v.cliente_nombre) LIKE LOWER(?5) OR LOWER(v.vendedor_nombre) LIKE LOWER(?5))
         ORDER BY v.id DESC
         LIMIT ?6 OFFSET ?7",
    )?;
    let filas = stmt.query_map(
        params![desde, hasta, estado, medio, q_like, limite, offset],
        |r| {
            let total: i64 = r.get(6)?;
            let costo: i64 = r.get(7)?;
            let devuelto: i64 = r.get(8)?;
            let costo_devuelto_repuesto: i64 = r.get(9)?;
            let anulada = r.get::<_, i64>(10)? != 0;
            let ganancia = if !ver_costos {
                None
            } else if anulada {
                Some(0)
            } else {
                let ingreso_neto = total.saturating_sub(devuelto);
                let costo_neto = costo.saturating_sub(costo_devuelto_repuesto);
                Some(ingreso_neto.saturating_sub(costo_neto))
            };
            Ok(VentaResumen {
                id: r.get(0)?,
                fecha: r.get(1)?,
                turno_id: r.get(2)?,
                vendedor_nombre: r.get(3)?,
                cliente_nombre: r.get(4)?,
                medios_resumen: r.get(5)?,
                total_centavos: total,
                ganancia_centavos: ganancia,
                devuelto_centavos: devuelto,
                anulada,
            })
        },
    )?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Tupla con los campos persistidos en el snapshot JSON de un componente de combo.
pub(crate) type ComponenteSnapshot = (i64, i64, String, String, i64);

/// Parsea el snapshot JSON de componentes de un combo guardado en `venta_items`.
pub(crate) fn parsear_snapshot_combo(json: &str) -> Option<Vec<ComponenteSnapshot>> {
    let val: serde_json::Value = serde_json::from_str(json).ok()?;
    let arr = val.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let cid = item.get("producto_id")?.as_i64()?;
        let cant_comp = item.get("cantidad_milli")?.as_i64()?;
        let csku = item.get("sku")?.as_str()?.to_string();
        let cnom = item.get("nombre")?.as_str()?.to_string();
        let cctrl = i64::from(
            item.get("controla_stock")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true),
        );
        out.push((cid, cant_comp, csku, cnom, cctrl));
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Anula una venta de forma atómica; **bloquea anular ventas con devoluciones parciales (`FIN-02`)**.
pub fn anular_venta(
    conn: &mut Connection,
    actor: &ContextoSesion,
    venta_id: i64,
    motivo: &str,
) -> Result<VentaDetalle, ErrorMostrador> {
    let tx = conn.transaction()?;
    let fila: Option<(Option<i64>, Option<i64>, i64, i64)> = tx
        .query_row(
            "SELECT turno_id, cliente_id, total_centavos, anulada FROM ventas WHERE id = ?1",
            [venta_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((turno_orig, cliente_id, total_venta, ya_anulada)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!("Venta #{venta_id}")));
    };
    if ya_anulada != 0 {
        return Err(ErrorMostrador::Validacion(
            "Esta venta ya estaba anulada.".to_string(),
        ));
    }

    let cant_devs: i64 = tx.query_row(
        "SELECT COUNT(*) FROM devoluciones WHERE venta_id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;
    if cant_devs > 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede anular una venta que ya tiene devoluciones parciales. Registrá la devolución de los ítems restantes."
                .to_string(),
        ));
    }

    let ahora = ahora_local_iso();
    tx.execute(
        "UPDATE ventas SET anulada = 1, anulada_en = ?1 WHERE id = ?2",
        params![ahora, venta_id],
    )?;

    // Restaura stock (productos, variantes y receta vendida de combos — N-P2-18).
    let mut stmt_it = tx.prepare(
        "SELECT producto_id, variante_id, sku, nombre, cantidad_milli, componentes_snapshot_json
         FROM venta_items WHERE venta_id = ?1",
    )?;
    let items_rows = stmt_it.query_map([venta_id], |r| {
        Ok((
            r.get::<_, Option<i64>>(0)?,
            r.get::<_, Option<i64>>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, Option<String>>(5)?,
        ))
    })?;
    let mut items_vec = Vec::new();
    for ir in items_rows {
        items_vec.push(ir?);
    }
    drop(stmt_it);

    for (pid_opt, var_opt, sku, nombre, qty, snapshot_opt) in items_vec {
        if let Some(var_id) = var_opt {
            tx.execute(
                "UPDATE producto_variantes SET stock_milli = stock_milli + ?1 WHERE id = ?2",
                params![qty, var_id],
            )?;
        }
        // Si la venta guardó snapshot de componentes (migración 016), restaurar exactamente esa receta.
        let comps_snapshot = snapshot_opt.as_deref().and_then(parsear_snapshot_combo);

        if let Some(comps) = comps_snapshot {
            for (cid, cant_comp, csku, cnom, cctrl) in comps {
                if cctrl == 0 {
                    continue;
                }
                let delta_c = crate::core::dinero::div_redondear_half_up_i128(
                    i128::from(cant_comp) * i128::from(qty),
                    1000,
                )
                .ok()
                .and_then(|v| i64::try_from(v).ok())
                .unwrap_or(0);
                if delta_c <= 0 {
                    continue;
                }
                let stock_resultante_opt: Option<i64> = tx
                    .query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![delta_c, ahora, cid],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(stock_resultante) = stock_resultante_opt {
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            cid,
                            csku,
                            cnom,
                            delta_c,
                            stock_resultante,
                            format!("Anulación venta #{venta_id} (combo '{sku}')"),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            }
            continue;
        }

        if let Some(pid) = pid_opt {
            let ctrl_combo: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT controla_stock, es_combo FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if let Some((ctrl, es_combo)) = ctrl_combo {
                if es_combo != 0 {
                    let mut stmt_cc = tx.prepare(
                        "SELECT cc.componente_producto_id, cc.cantidad_milli, p.sku, p.nombre, p.controla_stock
                         FROM combo_componentes cc
                         JOIN productos p ON p.id = cc.componente_producto_id
                         WHERE cc.combo_producto_id = ?1",
                    )?;
                    let comps = stmt_cc
                        .query_map([pid], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, i64>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, String>(3)?,
                                r.get::<_, i64>(4)?,
                            ))
                        })?
                        .collect::<Result<Vec<_>, _>>()?;
                    drop(stmt_cc);
                    for (cid, cant_comp, csku, cnom, cctrl) in comps {
                        if cctrl == 0 {
                            continue;
                        }
                        let delta_c = crate::core::dinero::div_redondear_half_up_i128(
                            i128::from(cant_comp) * i128::from(qty),
                            1000,
                        )
                        .ok()
                        .and_then(|v| i64::try_from(v).ok())
                        .unwrap_or(0);
                        if delta_c <= 0 {
                            continue;
                        }
                        // P0-B: reposición relativa + RETURNING opcional para kardex coherente.
                        let stock_resultante_opt: Option<i64> = tx
                            .query_row(
                                "UPDATE productos
                                 SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                                 WHERE id = ?3 RETURNING stock_milli",
                                params![delta_c, ahora, cid],
                                |r| r.get(0),
                            )
                            .optional()?;
                        if let Some(stock_resultante) = stock_resultante_opt {
                            tx.execute(
                                "INSERT INTO movimientos_stock
                                    (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                                     stock_resultante_milli, motivo, referencia_id, usuario_id)
                                 VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                                params![
                                    ahora,
                                    cid,
                                    csku,
                                    cnom,
                                    delta_c,
                                    stock_resultante,
                                    format!("Anulación venta #{venta_id} (combo '{sku}')"),
                                    venta_id,
                                    actor.usuario_id
                                ],
                            )?;
                        }
                    }
                } else if ctrl != 0 {
                    // P0-B: reposición relativa + RETURNING para kardex coherente.
                    let stock_resultante: i64 = tx.query_row(
                        "UPDATE productos
                         SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                         WHERE id = ?3 RETURNING stock_milli",
                        params![qty, ahora, pid],
                        |r| r.get(0),
                    )?;
                    tx.execute(
                        "INSERT INTO movimientos_stock
                            (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                             stock_resultante_milli, motivo, referencia_id, usuario_id)
                         VALUES (?1, ?2, ?3, ?4, 'anulacion', ?5, ?6, ?7, ?8, ?9)",
                        params![
                            ahora,
                            pid,
                            sku,
                            nombre,
                            qty,
                            stock_resultante,
                            format!("Anulación venta #{venta_id}"),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            }
        }
    }

    // BED-012: reponer lotes FEFO exactos y liberar series vendidas de la venta anulada.
    let mut stmt_vil =
        tx.prepare("SELECT lote_id, cantidad_milli FROM venta_item_lotes WHERE venta_id = ?1")?;
    let lotes_reponer = stmt_vil
        .query_map([venta_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt_vil);
    for (lid, qty_l) in lotes_reponer {
        tx.execute(
            "UPDATE producto_lotes SET cantidad_milli = cantidad_milli + ?1 WHERE id = ?2",
            params![qty_l, lid],
        )?;
    }
    tx.execute(
        "DELETE FROM venta_item_lotes WHERE venta_id = ?1",
        [venta_id],
    )?;
    tx.execute(
        "UPDATE producto_series SET estado = 'disponible', venta_id = NULL
         WHERE venta_id = ?1 AND estado = 'vendida'",
        [venta_id],
    )?;

    // Reversión de pagos en cuenta corriente y caja física si la venta pertenecía a un turno anterior
    let mut stmt_p = tx.prepare(
        "SELECT vp.monto_centavos, COALESCE(mp.requiere_cliente, 0), COALESCE(mp.impacta_caja_fisica, 0)
         FROM venta_pagos vp
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE vp.venta_id = ?1",
    )?;
    let pagos_rows = stmt_p.query_map([venta_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    let mut fiado_revertir = 0_i64;
    let mut efectivo_revertir = 0_i64;
    for pr in pagos_rows {
        let (monto, req_cli, imp_caja) = pr?;
        if req_cli != 0 {
            fiado_revertir = fiado_revertir.saturating_add(monto);
        }
        if imp_caja != 0 {
            efectivo_revertir = efectivo_revertir.saturating_add(monto);
        }
    }
    drop(stmt_p);

    if fiado_revertir > 0 {
        if let Some(cid) = cliente_id {
            tx.execute(
                "UPDATE clientes SET saldo_centavos = saldo_centavos - ?1 WHERE id = ?2",
                params![fiado_revertir, cid],
            )?;
            tx.execute(
                "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
                 VALUES (?1, ?2, 'anulacion_venta', ?3, ?4, 'fiado', ?5)",
                params![
                    cid,
                    ahora,
                    venta_id,
                    -fiado_revertir,
                    format!("Anulación venta #{venta_id}")
                ],
            )?;
        }
    }

    let turno_actual = caja::obtener_turno_activo_id(&tx)?;
    if efectivo_revertir > 0 && turno_orig != turno_actual {
        // BED-011: exigir turno abierto para registrar el egreso de devolución en efectivo.
        let tid = turno_actual.ok_or_else(|| {
            ErrorMostrador::Validacion(
                "Abrí un turno de caja antes de anular una venta en efectivo de un turno cerrado."
                    .to_string(),
            )
        })?;
        tx.execute(
            "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado)
             VALUES (?1, ?2, 'anulacion', ?3, ?4, 'venta', ?5, 0)",
            params![
                tid,
                ahora,
                format!("Devolución efectivo venta anulada #{venta_id}"),
                efectivo_revertir,
                venta_id
            ],
        )?;
    }

    let detalle = if motivo.trim().is_empty() {
        format!("Venta #{venta_id} anulada ({total_venta} centavos)")
    } else {
        format!(
            "Venta #{venta_id} anulada ({total_venta} centavos): {}",
            motivo.trim()
        )
    };
    // BE-18: Cancelar cola pendiente o encolar Nota de Crédito referenciando original si ya tenía CAE
    crate::arca::wsfe::cancelar_o_nc_venta_anulada(&tx, venta_id)?;

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "venta_anular",
        "venta",
        Some(venta_id),
        &detalle,
    )?;
    tx.commit()?;
    obtener_venta_detalle(conn, actor, venta_id)
}
