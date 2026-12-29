//! Tipos, DTOs y helpers de validación para ventas POS.

use super::*;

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
    /// ID de serie específica solicitada para esta línea (A4).
    #[serde(default)]
    pub serie_id: Option<i64>,
    /// Números de serie específicos solicitados para esta línea (A4).
    #[serde(default)]
    pub series: Vec<String>,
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

pub(crate) fn unidad_defecto() -> String {
    "u.".to_string()
}

/// Profundidad máxima de expansión recursiva de combos (M4, alineada con `devoluciones.rs`).
pub(crate) const MAX_PROFUNDIDAD_COMBO: usize = 16;

/// Hoja expandida de un combo: `(producto_id, cantidad_milli, sku, nombre, controla_stock)`.
pub(crate) type HojaCombo = (i64, i64, String, String, i64);

/// Suma aritmética con error explícito ante desbordamiento `i64`.
pub(crate) fn suma_controlada(a: i64, b: i64, campo: &str) -> Result<i64, ErrorMostrador> {
    a.checked_add(b).ok_or_else(|| {
        ErrorMostrador::Validacion(format!("Desbordamiento numérico al calcular {campo}."))
    })
}

/// Calcula `cant_comp * cantidad_milli / 1000` con error explícito ante overflow.
pub(crate) fn consumo_combo_milli(
    cant_comp: i64,
    cantidad_milli: i64,
    combo_sku: &str,
) -> Result<i64, ErrorMostrador> {
    let valor = crate::core::dinero::div_redondear_half_up_i128(
        i128::from(cant_comp) * i128::from(cantidad_milli),
        1000,
    )?;
    i64::try_from(valor).map_err(|_| {
        ErrorMostrador::Validacion(format!(
            "Desbordamiento al calcular componentes del combo '{combo_sku}'."
        ))
    })
}

/// Expande un combo hasta sus hojas (profundidad máxima 16, detección de ciclos).
/// `cantidad_milli` es la cantidad del nodo a expandir; devuelve `(producto_id,
/// cantidad_milli_consumida, sku, nombre, controla_stock)`.
pub(crate) fn expandir_combo_plano(
    conn: &Connection,
    combo_pid: i64,
    cantidad_milli: i64,
    profundidad: usize,
    en_ruta: &mut HashSet<i64>,
    salida: &mut Vec<HojaCombo>,
) -> Result<(), ErrorMostrador> {
    if profundidad > MAX_PROFUNDIDAD_COMBO {
        return Ok(());
    }
    let mut stmt = conn.prepare(
        "SELECT cc.componente_producto_id, cc.cantidad_milli, p.sku, p.nombre, p.controla_stock, p.es_combo
         FROM combo_componentes cc
         JOIN productos p ON p.id = cc.componente_producto_id
         WHERE cc.combo_producto_id = ?1",
    )?;
    let filas = stmt
        .query_map([combo_pid], |r| {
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
    drop(stmt);
    for (cid, cant_comp, csku, cnom, cctrl, es_sub) in filas {
        let delta = consumo_combo_milli(cant_comp, cantidad_milli, &csku)?;
        if delta <= 0 {
            continue;
        }
        if es_sub != 0 {
            // Misma política que `devoluciones.rs`: ignorar ciclos sin abortar la operación.
            if en_ruta.insert(cid) {
                let res = expandir_combo_plano(conn, cid, delta, profundidad + 1, en_ruta, salida);
                en_ruta.remove(&cid);
                res?;
            }
        } else {
            salida.push((cid, delta, csku, cnom, cctrl));
        }
    }
    Ok(())
}

/// Expande un combo por una unidad (1000 milésimas) a sus componentes hoja.
pub(crate) fn expandir_combo_por_unidad(
    conn: &Connection,
    combo_pid: i64,
) -> Result<Vec<HojaCombo>, ErrorMostrador> {
    let mut salida = Vec::new();
    let mut en_ruta = HashSet::new();
    en_ruta.insert(combo_pid);
    expandir_combo_plano(conn, combo_pid, 1000, 0, &mut en_ruta, &mut salida)?;
    Ok(salida)
}

/// Descuenta lotes vigentes en orden FEFO y registra cada consumo en
/// `venta_item_lotes` para reposición fiel al anular/devolver (M4).
pub(crate) fn descontar_lotes_producto(
    tx: &Connection,
    venta_id: i64,
    producto_id: i64,
    cantidad_milli: i64,
    hoy_ar: &str,
    permitir_negativo: bool,
    nombre_producto: &str,
) -> Result<(), ErrorMostrador> {
    let mut restante = cantidad_milli;
    let mut stmt = tx.prepare(
        "SELECT id, cantidad_milli FROM producto_lotes
         WHERE producto_id = ?1 AND cantidad_milli > 0
           AND (TRIM(vence_el) = '' OR vence_el >= ?2)
         ORDER BY CASE WHEN TRIM(vence_el) = '' THEN 1 ELSE 0 END, vence_el ASC, id ASC",
    )?;
    let lotes = stmt
        .query_map(params![producto_id, hoy_ar], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);
    for (lid, lqty) in lotes {
        if restante <= 0 {
            break;
        }
        let tomar = restante.min(lqty);
        tx.execute(
            "UPDATE producto_lotes SET cantidad_milli = cantidad_milli - ?1 WHERE id = ?2",
            params![tomar, lid],
        )?;
        tx.execute(
            "INSERT INTO venta_item_lotes (venta_id, producto_id, lote_id, cantidad_milli)
             VALUES (?1, ?2, ?3, ?4)",
            params![venta_id, producto_id, lid, tomar],
        )?;
        restante -= tomar;
    }
    if restante > 0 {
        let total_lotes: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_lotes WHERE producto_id = ?1",
            [producto_id],
            |r| r.get(0),
        )?;
        if total_lotes > 0 && !permitir_negativo {
            return Err(ErrorMostrador::Validacion(format!(
                "Stock insuficiente en lotes vigentes para '{nombre_producto}': faltan {restante} milésimas por cubrir."
            )));
        }
    }
    Ok(())
}

pub(crate) fn iva_defecto_bps() -> u32 {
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

pub(crate) fn cuota_uno() -> i64 {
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
pub(crate) fn calcular_payload_hash_venta(
    entrada: &EntradaConfirmarVenta,
) -> Result<String, ErrorMostrador> {
    #[derive(Serialize)]
    struct ItemCanon<'a> {
        producto_id: Option<i64>,
        variante_id: Option<i64>,
        serie_id: Option<i64>,
        series: Vec<&'a str>,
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
                serie_id: it.serie_id,
                series: it
                    .series
                    .iter()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .collect(),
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
pub(crate) fn validar_idempotency_key(
    clave: Option<&str>,
) -> Result<Option<String>, ErrorMostrador> {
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

pub(crate) fn leer_config_i64(conn: &Connection, clave: &str, defecto: i64) -> i64 {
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
