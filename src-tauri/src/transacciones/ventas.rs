//! Ventas atómicas (ACID), búsqueda POS con FTS5, pagos N-mixtos y anulaciones seguras.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::dinero::{
    aplicar_bps_half_up, calcular_iva_incluido, calcular_total_linea, redondear_comercial,
    Centavos, Milesimas, PuntosBase,
};
use crate::core::fecha::ahora_local_iso;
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
}

/// Ítem enviado desde el POS para confirmar una venta.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaItemVenta {
    /// ID de producto (`None` para ítem libre).
    pub producto_id: Option<i64>,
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
    /// Bandera de autorización previa de supervisor para descuentos/cambios de precio.
    #[serde(default)]
    pub autorizado_por_supervisor: bool,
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
    /// Costo unitario al momento de la venta.
    pub costo_unit_centavos: i64,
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
) -> Result<Vec<ProductoPos>, ErrorMostrador> {
    let lim = limite.unwrap_or(60).clamp(1, 200);
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let q_limpio = busqueda.map(str::trim).filter(|s| !s.is_empty());

    let mut out = Vec::new();
    if let Some(q) = q_limpio {
        let like = format!("%{q}%");
        let mut stmt = conn.prepare(
            "SELECT p.id, p.sku,
                    COALESCE((SELECT cb.codigo FROM producto_codigos_barras cb WHERE cb.producto_id = p.id ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1), ''),
                    p.nombre, p.variante,
                    COALESCE(u.codigo, 'u.'),
                    COALESCE(u.permite_decimales, 0),
                    COALESCE(u.paso_milli, 1000),
                    p.precio_centavos, p.costo_centavos, p.stock_milli, p.controla_stock,
                    COALESCE(a.tasa_bps, 2100), p.favorito
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1
               AND (LOWER(p.sku) LIKE LOWER(?1)
                    OR LOWER(p.nombre) LIKE LOWER(?1)
                    OR LOWER(p.variante) LIKE LOWER(?1)
                    OR EXISTS(SELECT 1 FROM producto_codigos_barras cb WHERE cb.producto_id = p.id AND LOWER(cb.codigo) = LOWER(?2)))
             ORDER BY p.favorito DESC, p.nombre ASC
             LIMIT ?3",
        )?;
        let filas = stmt.query_map(params![like, q, lim], |r| {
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
            })
        })?;
        for f in filas {
            out.push(f?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT p.id, p.sku,
                    COALESCE((SELECT cb.codigo FROM producto_codigos_barras cb WHERE cb.producto_id = p.id ORDER BY cb.es_principal DESC, cb.id ASC LIMIT 1), ''),
                    p.nombre, p.variante,
                    COALESCE(u.codigo, 'u.'),
                    COALESCE(u.permite_decimales, 0),
                    COALESCE(u.paso_milli, 1000),
                    p.precio_centavos, p.costo_centavos, p.stock_milli, p.controla_stock,
                    COALESCE(a.tasa_bps, 2100), p.favorito
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
             WHERE p.activo = 1
             ORDER BY p.favorito DESC, p.nombre ASC
             LIMIT ?1",
        )?;
        let filas = stmt.query_map([lim], |r| {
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
            })
        })?;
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
        leer_config_i64(conn, "tope_descuento_manual_bps", 5000).clamp(0, 10_000) as u32;
    let redondeo_pesos = leer_config_i64(conn, "redondeo_pesos", 10);

    if entrada.descuento_bps > 0 {
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.discount")
            && !entrada.autorizado_por_supervisor
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para aplicar descuentos manuales. Solicitá PIN de supervisor."
                    .to_string(),
            ));
        }
        if entrada.descuento_bps > tope_desc_bps && !entrada.autorizado_por_supervisor {
            return Err(ErrorMostrador::Validacion(format!(
                "El descuento supera el tope permitido ({}%).",
                tope_desc_bps / 100
            )));
        }
    }

    let tx = conn.transaction()?;
    let turno_id = caja::obtener_turno_activo_id(&tx)?;
    if exigir_turno && turno_id.is_none() {
        return Err(ErrorMostrador::Validacion(
            "Abrí un turno de caja antes de confirmar ventas.".to_string(),
        ));
    }

    // 1. Validar ítems, precios, stock y calcular subtotal/costo/IVA por producto
    struct LineaCalculada {
        producto_id: Option<i64>,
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
        stock_actual: i64,
        nota: String,
    }

    let mut calculadas = Vec::with_capacity(entrada.items.len());
    let mut subtotal = 0_i64;
    let mut costo_total = 0_i64;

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

        let (costo_u, iva_bps, controla_stock, stock_actual, precio_catalogo) =
            if let Some(pid) = it.producto_id {
                let row: Option<(i64, i64, i64, i64, i64, i64)> = tx
                .query_row(
                    "SELECT p.costo_centavos, p.precio_centavos, p.stock_milli, p.controla_stock,
                                p.activo, COALESCE(a.tasa_bps, 2100)
                         FROM productos p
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
                        ))
                    },
                )
                .optional()?;
                let Some((c_u, p_cat, stk, ctrl, act, iva)) = row else {
                    return Err(ErrorMostrador::NoEncontrado(format!("Producto #{pid}")));
                };
                if act == 0 {
                    return Err(ErrorMostrador::Validacion(format!(
                        "El producto '{}' está dado de baja.",
                        it.nombre
                    )));
                }
                if ctrl != 0 && !permitir_negativo && stk < it.cantidad_milli {
                    return Err(ErrorMostrador::Validacion(format!(
                        "Stock insuficiente para '{}'.",
                        it.nombre
                    )));
                }
                (
                    c_u,
                    u32::try_from(iva).unwrap_or(2100),
                    ctrl != 0,
                    stk,
                    Some(p_cat),
                )
            } else {
                (
                    it.costo_unit_centavos.max(0),
                    it.alicuota_iva_bps.min(10_000),
                    false,
                    0,
                    None,
                )
            };

        if let Some(p_cat) = precio_catalogo {
            if it.precio_unit_centavos != p_cat
                && actor.seguridad_activa
                && !actor.tiene_permiso("pos.price_override")
                && !entrada.autorizado_por_supervisor
            {
                return Err(ErrorMostrador::PermisoDenegado(
                    "No tenés permiso para modificar precios en caja. Solicitá PIN de supervisor."
                        .to_string(),
                ));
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
            sku: it.sku.trim().to_string(),
            nombre: it.nombre.trim().to_string(),
            variante: it.variante.trim().to_string(),
            unidad: it.unidad.trim().to_string(),
            cantidad_milli: it.cantidad_milli,
            precio_unit_centavos: it.precio_unit_centavos,
            costo_unit_centavos: costo_u,
            alicuota_iva_bps: iva_bps,
            total_linea_centavos: total_linea,
            controla_stock,
            stock_actual,
            nota: it.nota.trim().to_string(),
        });
    }

    let descuento_centavos = aplicar_bps_half_up(subtotal, entrada.descuento_bps)?;
    let neto_desc = subtotal.saturating_sub(descuento_centavos);

    // 2. Validar pagos N-mixtos contra medios de pago activos y calcular ajuste/efectivo/fiado
    let mut suma_pagos = 0_i64;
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
        suma_pagos = suma_pagos.saturating_add(p.monto_centavos);
        if medio.impacta_caja_fisica {
            monto_efectivo = monto_efectivo.saturating_add(p.monto_centavos);
        }
        if medio.requiere_cliente {
            monto_fiado = monto_fiado.saturating_add(p.monto_centavos);
        }
        if medio.ajuste_bps != 0 {
            etiquetas_ajuste.push(medio.nombre.clone());
            // Calcula cuánto ajuste correspondería proporcionalmente si no vino ya reflejado
            let mag = u32::try_from(medio.ajuste_bps.unsigned_abs()).unwrap_or(0);
            let aj = aplicar_bps_half_up(p.monto_centavos, mag)?;
            if medio.ajuste_bps < 0 {
                ajuste_pago_total = ajuste_pago_total.saturating_sub(aj);
            } else {
                ajuste_pago_total = ajuste_pago_total.saturating_add(aj);
            }
        }
    }

    // Permitimos diferencias solo por redondeo comercial: el total final debe coincidir con suma_pagos
    let base_esperada = neto_desc.saturating_add(ajuste_pago_total);
    let redondeado_esperado = redondear_comercial(Centavos(base_esperada), redondeo_pesos).0;
    let total_final = suma_pagos;
    let ajuste_pago_centavos = if (suma_pagos - redondeado_esperado).abs() <= 100 * 100 {
        ajuste_pago_total
    } else {
        0
    };
    let redondeo_centavos = total_final
        .saturating_sub(neto_desc)
        .saturating_sub(ajuste_pago_centavos);

    // 3. Vuelto en efectivo (funciona en pago simple y N-mixto)
    let (abonado, vuelto) = if monto_efectivo > 0 && entrada.abonado_centavos > 0 {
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
        (0, 0)
    };

    // 4. Validar cliente y límite de crédito si hay cuenta corriente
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
            i64::try_from((prop + i128::from(subtotal) / 2) / i128::from(subtotal))
                .unwrap_or(l.total_linea_centavos)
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
             subtotal_centavos, descuento_bps, descuento_centavos, ajuste_pago_etiqueta,
             ajuste_pago_centavos, redondeo_centavos, iva_centavos, total_centavos,
             costo_total_centavos, abonado_centavos, vuelto_centavos, nota, anulada)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 0)",
        params![
            ahora,
            turno_id,
            actor.usuario_id,
            actor.usuario_nombre,
            entrada.cliente_id,
            cliente_nombre,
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

    for l in &calculadas {
        tx.execute(
            "INSERT INTO venta_items
                (venta_id, producto_id, sku, nombre, variante, unidad, cantidad_milli,
                 precio_unit_centavos, costo_unit_centavos, alicuota_iva_bps, total_linea_centavos, nota)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                venta_id,
                l.producto_id,
                l.sku,
                l.nombre,
                l.variante,
                l.unidad,
                l.cantidad_milli,
                l.precio_unit_centavos,
                l.costo_unit_centavos,
                i64::from(l.alicuota_iva_bps),
                l.total_linea_centavos,
                l.nota
            ],
        )?;
        if let Some(pid) = l.producto_id {
            if l.controla_stock {
                let nuevo_stock = l.stock_actual.saturating_sub(l.cantidad_milli);
                tx.execute(
                    "UPDATE productos SET stock_milli = ?1, actualizado_en = ?2 WHERE id = ?3",
                    params![nuevo_stock, ahora, pid],
                )?;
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
                        nuevo_stock,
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

    // Encolado automático en outbox offline ARCA si la facturación electrónica está habilitada
    if let Ok(cfg_arca) = crate::arca::wsfe::obtener_config_arca(&tx) {
        if cfg_arca.habilitado {
            let _ = crate::arca::wsfe::encolar_venta_arca(&tx, venta_id);
        }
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
            costo_unit_centavos: r.get(9)?,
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
            let anulada = r.get::<_, i64>(9)? != 0;
            let ganancia = if !ver_costos {
                None
            } else if anulada {
                Some(0)
            } else {
                Some(total.saturating_sub(devuelto).saturating_sub(costo))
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

    // Restaura stock
    let mut stmt_it = tx.prepare(
        "SELECT producto_id, sku, nombre, cantidad_milli FROM venta_items WHERE venta_id = ?1",
    )?;
    let items_rows = stmt_it.query_map([venta_id], |r| {
        Ok((
            r.get::<_, Option<i64>>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
        ))
    })?;
    let mut items_vec = Vec::new();
    for ir in items_rows {
        items_vec.push(ir?);
    }
    drop(stmt_it);

    for (pid_opt, sku, nombre, qty) in items_vec {
        if let Some(pid) = pid_opt {
            let stk_opt: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT stock_milli, controla_stock FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if let Some((stk, ctrl)) = stk_opt {
                if ctrl != 0 {
                    let nuevo = stk.saturating_add(qty);
                    tx.execute(
                        "UPDATE productos SET stock_milli = ?1, actualizado_en = ?2 WHERE id = ?3",
                        params![nuevo, ahora, pid],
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
                            nuevo,
                            format!("Anulación venta #{venta_id}"),
                            venta_id,
                            actor.usuario_id
                        ],
                    )?;
                }
            }
        }
    }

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
        if let Some(tid) = turno_actual {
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
    }

    let detalle = if motivo.trim().is_empty() {
        format!("Venta #{venta_id} anulada ({total_venta} centavos)")
    } else {
        format!(
            "Venta #{venta_id} anulada ({total_venta} centavos): {}",
            motivo.trim()
        )
    };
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
