//! Gestión de proveedores, compras multi-ítem y cuenta corriente de proveedores.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, parsear_fecha_prefijo};
use crate::core::validacion::{validar_cuit_argentino, validar_email, validar_telefono};
use crate::error::ErrorMostrador;
use crate::seguridad::{registrar_auditoria, ContextoSesion};

/// Proveedor comercial.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Proveedor {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Razón social o nombre.
    pub nombre: String,
    /// CUIT opcional (validado Módulo 11 si no está vacío).
    pub cuit: String,
    /// Teléfono.
    pub telefono: String,
    /// Email.
    pub email: String,
    /// Dirección.
    pub direccion: String,
    /// Notas.
    pub nota: String,
    /// Saldo adeudado al proveedor en centavos (`> 0` = deuda nuestra).
    pub saldo_centavos: i64,
    /// Activo.
    pub activo: bool,
}

/// Alerta generada cuando una compra incrementa el costo por encima del umbral configurado.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertaSubaCosto {
    /// ID del producto.
    pub producto_id: i64,
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Costo anterior en centavos.
    pub costo_anterior_centavos: i64,
    /// Costo nuevo en centavos.
    pub costo_nuevo_centavos: i64,
    /// Incremento en basis points (`1500 = 15%`).
    pub suba_bps: i64,
    /// Incremento legible (`"+20,0%"`).
    pub suba_pct_texto: String,
}

/// Información del último costo registrado para un producto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UltimoCostoProducto {
    /// ID del producto.
    pub producto_id: i64,
    /// Costo actual en catálogo en centavos.
    pub costo_actual_centavos: i64,
    /// Último costo de compra registrado en `compra_items` (si existió).
    pub ultimo_costo_compra_centavos: Option<i64>,
    /// Fecha de la última compra (si existió).
    pub fecha_ultima_compra: Option<String>,
    /// Precio actual de venta en centavos.
    pub precio_venta_centavos: i64,
}

/// Ítem de una compra a proveedor.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompraItemEntrada {
    /// Producto vinculado (si actualiza catálogo).
    pub producto_id: Option<i64>,
    /// SKU.
    pub sku: String,
    /// Nombre del ítem.
    pub nombre: String,
    /// Cantidad ingresada en milésimas.
    pub cantidad_milli: i64,
    /// Costo unitario en centavos.
    pub costo_unit_centavos: i64,
    /// Lote opcional (para `mod_lotes_vencimientos`).
    #[serde(default)]
    pub lote: String,
    /// Fecha de vencimiento opcional `YYYY-MM-DD`.
    #[serde(default)]
    pub vence_el: String,
    /// Nuevo precio de venta opcional (si `actualizar_precio_venta == true`).
    #[serde(default)]
    pub nuevo_precio_venta_centavos: Option<i64>,
}

/// Entrada para registrar una compra multi-ítem.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistrarCompraEntrada {
    /// Proveedor asociado.
    pub proveedor_id: Option<i64>,
    /// Nombre libre del proveedor si no está en padrón.
    pub proveedor_nombre: String,
    /// Número de factura/remito del proveedor.
    pub nro_comprobante: String,
    /// Si `true`, descuenta el importe de la caja física abierta.
    pub pagado_de_caja: bool,
    /// Si `true`, actualiza `costo_centavos` de cada producto y deja historial.
    pub actualizar_costo: bool,
    /// Si `true`, actualiza también `precio_centavos` cuando el ítem incluye `nuevo_precio_venta_centavos`.
    #[serde(default)]
    pub actualizar_precio_venta: bool,
    /// Notas.
    pub nota: String,
    /// Renglones comprados.
    pub items: Vec<CompraItemEntrada>,
}

/// Resumen de compra registrada.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompraResumen {
    /// ID de compra.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// Proveedor ID.
    pub proveedor_id: Option<i64>,
    /// Nombre de proveedor.
    pub proveedor_nombre: String,
    /// Número de comprobante.
    pub nro_comprobante: String,
    /// Total en centavos.
    pub total_centavos: i64,
    /// Pagada de caja.
    pub pagado_de_caja: bool,
    /// Nota.
    pub nota: String,
    /// Alertas de suba de costo que superaron `alerta_suba_costo_bps`.
    #[serde(default)]
    pub alertas_suba_costo: Vec<AlertaSubaCosto>,
}

/// Movimiento de cuenta corriente de proveedor.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProveedorMovimiento {
    /// ID del movimiento.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// Tipo (`compra`, `pago`).
    pub tipo: String,
    /// ID de referencia.
    pub referencia_id: Option<i64>,
    /// Monto con signo en centavos (`+` deuda, `-` pago).
    pub monto_centavos: i64,
    /// Nota.
    pub nota: String,
}

/// Lista proveedores.
pub fn listar_proveedores(conn: &Connection) -> Result<Vec<Proveedor>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, nombre, cuit, telefono, email, direccion, nota, saldo_centavos, activo
         FROM proveedores ORDER BY nombre ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Proveedor {
            id: r.get(0)?,
            nombre: r.get(1)?,
            cuit: r.get(2)?,
            telefono: r.get(3)?,
            email: r.get(4)?,
            direccion: r.get(5)?,
            nota: r.get(6)?,
            saldo_centavos: r.get(7)?,
            activo: r.get::<_, i64>(8)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Crea o actualiza un proveedor validando CUIT argentino si fue cargado.
pub fn guardar_proveedor(
    conn: &Connection,
    actor: &ContextoSesion,
    entrada: &Proveedor,
) -> Result<Proveedor, ErrorMostrador> {
    let nombre = entrada.nombre.trim();
    if nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El nombre del proveedor es obligatorio.".to_string(),
        ));
    }
    let cuit_raw = entrada.cuit.trim();
    let cuit = if cuit_raw.is_empty() {
        String::new()
    } else {
        validar_cuit_argentino(cuit_raw)?
    };
    let telefono = validar_telefono(&entrada.telefono)?;
    let email = validar_email(&entrada.email)?;
    let cuit = cuit.as_str();
    let id = if entrada.id > 0 {
        conn.execute(
            "UPDATE proveedores
             SET nombre = ?1, cuit = ?2, telefono = ?3, email = ?4, direccion = ?5, nota = ?6, activo = ?7
             WHERE id = ?8",
            params![
                nombre,
                cuit,
                telefono,
                email,
                entrada.direccion.trim(),
                entrada.nota.trim(),
                i64::from(entrada.activo),
                entrada.id,
            ],
        )?;
        entrada.id
    } else {
        conn.execute(
            "INSERT INTO proveedores (nombre, cuit, telefono, email, direccion, nota, saldo_centavos, activo)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)",
            params![
                nombre,
                cuit,
                telefono,
                email,
                entrada.direccion.trim(),
                entrada.nota.trim(),
                i64::from(entrada.activo),
            ],
        )?;
        conn.last_insert_rowid()
    };
    let saldo: i64 = conn.query_row(
        "SELECT saldo_centavos FROM proveedores WHERE id = ?1",
        [id],
        |r| r.get(0),
    )?;
    crate::seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "proveedor_guardar",
        "proveedor",
        Some(id),
        &format!(
            "Proveedor '{}' {}",
            nombre,
            if entrada.id > 0 {
                "actualizado"
            } else {
                "creado"
            }
        ),
    )?;
    Ok(Proveedor {
        id,
        nombre: nombre.to_string(),
        cuit: cuit.to_string(),
        telefono,
        email,
        direccion: entrada.direccion.trim().to_string(),
        nota: entrada.nota.trim().to_string(),
        saldo_centavos: saldo,
        activo: entrada.activo,
    })
}

/// Registra una compra multi-ítem de forma atómica (stock, kardex, costos, cuenta corriente y caja).
pub fn registrar_compra(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &RegistrarCompraEntrada,
) -> Result<CompraResumen, ErrorMostrador> {
    if entrada.items.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "La compra debe tener al menos un ítem.".to_string(),
        ));
    }
    if entrada.actualizar_precio_venta
        && actor.seguridad_activa
        && !actor.tiene_permiso("catalog.edit")
    {
        return Err(ErrorMostrador::PermisoDenegado(
            "No tenés permiso para modificar precios de venta desde compras (requiere catalog.edit)."
                .to_string(),
        ));
    }

    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;

    let mut total_centavos: i64 = 0;
    let mut totales_linea = Vec::with_capacity(entrada.items.len());
    for it in &entrada.items {
        if it.cantidad_milli <= 0 || it.costo_unit_centavos < 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "Cantidad o costo inválido en '{}'.",
                it.nombre
            )));
        }
        let linea_i128 = crate::core::dinero::div_redondear_half_up_i128(
            i128::from(it.cantidad_milli) * i128::from(it.costo_unit_centavos),
            1000,
        )?;
        let linea = i64::try_from(linea_i128)
            .map_err(|_| ErrorMostrador::Validacion("Overflow en total de línea.".to_string()))?;
        total_centavos = total_centavos.checked_add(linea).ok_or_else(|| {
            ErrorMostrador::Validacion("Overflow en total de compra.".to_string())
        })?;
        totales_linea.push(linea);
    }

    tx.execute(
        "INSERT INTO compras (fecha, proveedor_id, proveedor_nombre, nro_comprobante, total_centavos, pagado_de_caja, nota, usuario_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            ahora,
            entrada.proveedor_id,
            entrada.proveedor_nombre.trim(),
            entrada.nro_comprobante.trim(),
            total_centavos,
            i64::from(entrada.pagado_de_caja),
            entrada.nota.trim(),
            actor.usuario_id,
        ],
    )?;
    let compra_id = tx.last_insert_rowid();

    let umbral_bps: i64 = tx
        .query_row(
            "SELECT alerta_suba_costo_bps FROM perfil_comercio WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(1500);
    let mut alertas_suba_costo = Vec::new();

    for (it, total_linea) in entrada.items.iter().zip(totales_linea.iter()) {
        let lote_limpio = it.lote.trim();
        let vence_limpio = it.vence_el.trim();
        if !vence_limpio.is_empty() && parsear_fecha_prefijo(vence_limpio).is_none() {
            return Err(ErrorMostrador::Validacion(format!(
                "Fecha de vencimiento inválida en '{}' (use YYYY-MM-DD).",
                it.nombre
            )));
        }
        tx.execute(
            "INSERT INTO compra_items
                (compra_id, producto_id, sku, nombre, cantidad_milli, costo_unit_centavos, total_centavos, lote, vence_el)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                compra_id,
                it.producto_id,
                it.sku.trim(),
                it.nombre.trim(),
                it.cantidad_milli,
                it.costo_unit_centavos,
                total_linea,
                lote_limpio,
                vence_limpio,
            ],
        )?;

        if let Some(pid) = it.producto_id {
            let fila: Option<(String, String, i64, i64, i64)> = tx
                .query_row(
                    "SELECT sku, nombre, stock_milli, costo_centavos, precio_centavos FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?;
            if let Some((sku, nombre, stock_ant, costo_ant, precio_ant)) = fila {
                let stock_nuevo = stock_ant.checked_add(it.cantidad_milli).ok_or_else(|| {
                    ErrorMostrador::Validacion(format!(
                        "Desbordamiento al sumar stock de '{nombre}' en la compra."
                    ))
                })?;
                // CPP explícito: costo promedio ponderado por stock previo y cantidad comprada.
                let nuevo_costo = if entrada.actualizar_costo {
                    if stock_ant > 0 {
                        let costo_prev = i128::from(stock_ant) * i128::from(costo_ant);
                        let costo_ingreso =
                            i128::from(it.cantidad_milli) * i128::from(it.costo_unit_centavos);
                        let unidades = i128::from(stock_ant) + i128::from(it.cantidad_milli);
                        let cpp = crate::core::dinero::div_redondear_half_up_i128(
                            costo_prev + costo_ingreso,
                            unidades,
                        )?;
                        i64::try_from(cpp).map_err(|_| {
                            ErrorMostrador::Validacion(format!(
                                "Desbordamiento al calcular el CPP de '{nombre}'."
                            ))
                        })?
                    } else {
                        it.costo_unit_centavos
                    }
                } else {
                    costo_ant
                };
                let nuevo_precio = if entrada.actualizar_precio_venta {
                    if let Some(p_nv) = it.nuevo_precio_venta_centavos {
                        if p_nv < 0 {
                            return Err(ErrorMostrador::Validacion(format!(
                                "El nuevo precio de venta de '{nombre}' no puede ser negativo."
                            )));
                        }
                        p_nv
                    } else {
                        precio_ant
                    }
                } else {
                    precio_ant
                };

                tx.execute(
                    "UPDATE productos SET stock_milli = ?1, costo_centavos = ?2, precio_centavos = ?3, actualizado_en = ?4 WHERE id = ?5",
                    params![stock_nuevo, nuevo_costo, nuevo_precio, ahora, pid],
                )?;

                if !lote_limpio.is_empty() {
                    let lote_ex: Option<i64> = tx
                        .query_row(
                            "SELECT id FROM producto_lotes WHERE producto_id = ?1 AND lote = ?2 AND vence_el = ?3 LIMIT 1",
                            params![pid, lote_limpio, vence_limpio],
                            |r| r.get(0),
                        )
                        .optional()?;
                    if let Some(lid) = lote_ex {
                        let cant_lote: i64 = tx.query_row(
                            "SELECT cantidad_milli FROM producto_lotes WHERE id = ?1",
                            [lid],
                            |r| r.get(0),
                        )?;
                        let nueva_cant_lote =
                            cant_lote.checked_add(it.cantidad_milli).ok_or_else(|| {
                                ErrorMostrador::Validacion(
                                    "Desbordamiento al sumar cantidad de lote.".to_string(),
                                )
                            })?;
                        tx.execute(
                            "UPDATE producto_lotes SET cantidad_milli = ?1 WHERE id = ?2",
                            params![nueva_cant_lote, lid],
                        )?;
                    } else {
                        tx.execute(
                            "INSERT INTO producto_lotes (producto_id, lote, vence_el, cantidad_milli)
                             VALUES (?1, ?2, ?3, ?4)",
                            params![pid, lote_limpio, vence_limpio, it.cantidad_milli],
                        )?;
                    }
                }

                tx.execute(
                    "INSERT INTO movimientos_stock
                        (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                         stock_resultante_milli, motivo, referencia_id, usuario_id)
                     VALUES (?1, ?2, ?3, ?4, 'compra', ?5, ?6, ?7, ?8, ?9)",
                    params![
                        ahora,
                        pid,
                        sku,
                        nombre,
                        it.cantidad_milli,
                        stock_nuevo,
                        format!("Compra #{compra_id}"),
                        compra_id,
                        actor.usuario_id,
                    ],
                )?;

                if costo_ant > 0 && it.costo_unit_centavos > costo_ant {
                    let delta = i128::from(it.costo_unit_centavos - costo_ant) * 10_000;
                    let den = i128::from(costo_ant);
                    let suba_bps = crate::core::dinero::div_redondear_half_up_i128(delta, den)
                        .ok()
                        .and_then(|v| i64::try_from(v).ok())
                        .unwrap_or(0);
                    if suba_bps >= umbral_bps && umbral_bps > 0 {
                        let pct_ent = suba_bps / 100;
                        let pct_dec = (suba_bps % 100) / 10;
                        alertas_suba_costo.push(AlertaSubaCosto {
                            producto_id: pid,
                            sku: sku.clone(),
                            nombre: nombre.clone(),
                            costo_anterior_centavos: costo_ant,
                            costo_nuevo_centavos: it.costo_unit_centavos,
                            suba_bps,
                            suba_pct_texto: format!("+{pct_ent},{pct_dec}%"),
                        });
                    }
                }

                if entrada.actualizar_costo && costo_ant != nuevo_costo {
                    tx.execute(
                        "INSERT INTO historial_precios
                            (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                             valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                         VALUES (?1, ?2, ?3, ?4, 'costo', ?5, ?6, 'compra', ?7, ?8, ?9)",
                        params![
                            ahora,
                            pid,
                            sku,
                            nombre,
                            costo_ant,
                            nuevo_costo,
                            format!("Compra #{compra_id} (CPP; unit. factura: {})", it.costo_unit_centavos),
                            actor.usuario_id,
                            actor.usuario_nombre,
                        ],
                    )?;
                }
                if entrada.actualizar_precio_venta && precio_ant != nuevo_precio {
                    tx.execute(
                        "INSERT INTO historial_precios
                            (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                             valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                         VALUES (?1, ?2, ?3, ?4, 'precio', ?5, ?6, 'compra', ?7, ?8, ?9)",
                        params![
                            ahora,
                            pid,
                            sku,
                            nombre,
                            precio_ant,
                            nuevo_precio,
                            format!("Compra #{compra_id}"),
                            actor.usuario_id,
                            actor.usuario_nombre,
                        ],
                    )?;
                }
            }
        }
    }

    if let Some(prov_id) = entrada.proveedor_id {
        if !entrada.pagado_de_caja {
            tx.execute(
                "INSERT INTO proveedor_movimientos (proveedor_id, fecha, tipo, referencia_id, monto_centavos, nota)
                 VALUES (?1, ?2, 'compra', ?3, ?4, ?5)",
                params![
                    prov_id,
                    ahora,
                    compra_id,
                    total_centavos,
                    format!("Compra #{} {}", compra_id, entrada.nro_comprobante.trim()),
                ],
            )?;
            tx.execute(
                "UPDATE proveedores SET saldo_centavos = saldo_centavos + ?1 WHERE id = ?2",
                params![total_centavos, prov_id],
            )?;
        }
    }

    if entrada.pagado_de_caja {
        let turno_abierto: Option<i64> = tx
            .query_row(
                "SELECT id FROM turnos_caja WHERE abierto = 1 ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let Some(turno_id) = turno_abierto else {
            return Err(ErrorMostrador::Validacion(
                "Para pagar una compra de caja debe haber un turno de caja abierto.".to_string(),
            ));
        };
        tx.execute(
            "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id)
             VALUES (?1, ?2, 'egreso', ?3, ?4, 'compra', ?5)",
            params![
                turno_id,
                ahora,
                format!("Pago compra #{compra_id} — {}", entrada.proveedor_nombre.trim()),
                total_centavos,
                compra_id,
            ],
        )?;
    }

    registrar_auditoria(
        &tx,
        Some(actor),
        "compras.registrada",
        "compra",
        Some(compra_id),
        &format!(
            "Compra #{compra_id} total={total_centavos} proveedor={}",
            entrada.proveedor_nombre.trim()
        ),
    )?;
    tx.commit()?;

    Ok(CompraResumen {
        id: compra_id,
        fecha: ahora,
        proveedor_id: entrada.proveedor_id,
        proveedor_nombre: entrada.proveedor_nombre.trim().to_string(),
        nro_comprobante: entrada.nro_comprobante.trim().to_string(),
        total_centavos,
        pagado_de_caja: entrada.pagado_de_caja,
        nota: entrada.nota.trim().to_string(),
        alertas_suba_costo,
    })
}

/// Devuelve el costo actual y el último costo registrado en compras para un producto.
pub fn obtener_ultimo_costo_producto(
    conn: &Connection,
    producto_id: i64,
) -> Result<UltimoCostoProducto, ErrorMostrador> {
    let prod: Option<(i64, i64)> = conn
        .query_row(
            "SELECT costo_centavos, precio_centavos FROM productos WHERE id = ?1",
            [producto_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((costo_actual_centavos, precio_venta_centavos)) = prod else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{producto_id}"
        )));
    };
    let ult: Option<(i64, String)> = conn
        .query_row(
            "SELECT ci.costo_unit_centavos, c.fecha
             FROM compra_items ci
             JOIN compras c ON c.id = ci.compra_id
             WHERE ci.producto_id = ?1
             ORDER BY ci.id DESC LIMIT 1",
            [producto_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (ultimo_costo_compra_centavos, fecha_ultima_compra) = match ult {
        Some((c, f)) => (Some(c), Some(f)),
        None => (None, None),
    };
    Ok(UltimoCostoProducto {
        producto_id,
        costo_actual_centavos,
        ultimo_costo_compra_centavos,
        fecha_ultima_compra,
        precio_venta_centavos,
    })
}

/// Lista compras registradas.
pub fn listar_compras(
    conn: &Connection,
    limite: i64,
) -> Result<Vec<CompraResumen>, ErrorMostrador> {
    let lim = limite.clamp(1, 300);
    let mut stmt = conn.prepare(
        "SELECT id, fecha, proveedor_id, proveedor_nombre, nro_comprobante, total_centavos, pagado_de_caja, nota
         FROM compras ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([lim], |r| {
        Ok(CompraResumen {
            id: r.get(0)?,
            fecha: r.get(1)?,
            proveedor_id: r.get(2)?,
            proveedor_nombre: r.get(3)?,
            nro_comprobante: r.get(4)?,
            total_centavos: r.get(5)?,
            pagado_de_caja: r.get::<_, i64>(6)? != 0,
            nota: r.get(7)?,
            alertas_suba_costo: Vec::new(),
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Registra un pago a proveedor reduciendo su saldo en cuenta corriente.
pub fn registrar_pago_proveedor(
    conn: &mut Connection,
    actor: &ContextoSesion,
    proveedor_id: i64,
    monto_centavos: i64,
    nota: &str,
    pagado_de_caja: bool,
) -> Result<i64, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto del pago debe ser mayor a cero.".to_string(),
        ));
    }
    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;
    let nombre: Option<String> = tx
        .query_row(
            "SELECT nombre FROM proveedores WHERE id = ?1",
            [proveedor_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(prov_nombre) = nombre else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Proveedor #{proveedor_id}"
        )));
    };
    tx.execute(
        "INSERT INTO proveedor_movimientos (proveedor_id, fecha, tipo, referencia_id, monto_centavos, nota)
         VALUES (?1, ?2, 'pago', NULL, ?3, ?4)",
        params![proveedor_id, ahora, -monto_centavos, nota.trim()],
    )?;
    let mov_id = tx.last_insert_rowid();
    tx.execute(
        "UPDATE proveedores SET saldo_centavos = saldo_centavos - ?1 WHERE id = ?2",
        params![monto_centavos, proveedor_id],
    )?;
    if pagado_de_caja {
        let turno_abierto: Option<i64> = tx
            .query_row(
                "SELECT id FROM turnos_caja WHERE abierto = 1 ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let Some(turno_id) = turno_abierto else {
            return Err(ErrorMostrador::Validacion(
                "No hay turno de caja abierto para registrar el egreso.".to_string(),
            ));
        };
        tx.execute(
            "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id)
             VALUES (?1, ?2, 'egreso', ?3, ?4, 'pago_proveedor', ?5)",
            params![
                turno_id,
                ahora,
                format!("Pago proveedor {prov_nombre}"),
                monto_centavos,
                mov_id,
            ],
        )?;
    }
    registrar_auditoria(
        &tx,
        Some(actor),
        "proveedores.pago",
        "proveedor",
        Some(proveedor_id),
        &format!("{prov_nombre}: -{monto_centavos}"),
    )?;
    tx.commit()?;
    Ok(mov_id)
}

/// Obtiene los movimientos de cuenta corriente de un proveedor.
pub fn listar_movimientos_proveedor(
    conn: &Connection,
    proveedor_id: i64,
) -> Result<Vec<ProveedorMovimiento>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, fecha, tipo, referencia_id, monto_centavos, nota
         FROM proveedor_movimientos
         WHERE proveedor_id = ?1 ORDER BY id DESC LIMIT 200",
    )?;
    let rows = stmt.query_map([proveedor_id], |r| {
        Ok(ProveedorMovimiento {
            id: r.get(0)?,
            fecha: r.get(1)?,
            tipo: r.get(2)?,
            referencia_id: r.get(3)?,
            monto_centavos: r.get(4)?,
            nota: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}
