//! Gestión de proveedores, compras multi-ítem y cuenta corriente de proveedores.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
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
        let linea_i128 =
            (i128::from(it.cantidad_milli) * i128::from(it.costo_unit_centavos) + 500) / 1000;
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

    for (it, total_linea) in entrada.items.iter().zip(totales_linea.iter()) {
        tx.execute(
            "INSERT INTO compra_items (compra_id, producto_id, sku, nombre, cantidad_milli, costo_unit_centavos, total_centavos)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                compra_id,
                it.producto_id,
                it.sku.trim(),
                it.nombre.trim(),
                it.cantidad_milli,
                it.costo_unit_centavos,
                total_linea,
            ],
        )?;

        if let Some(pid) = it.producto_id {
            let fila: Option<(String, String, i64, i64)> = tx
                .query_row(
                    "SELECT sku, nombre, stock_milli, costo_centavos FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            if let Some((sku, nombre, stock_ant, costo_ant)) = fila {
                let stock_nuevo = stock_ant + it.cantidad_milli;
                let nuevo_costo = if entrada.actualizar_costo {
                    it.costo_unit_centavos
                } else {
                    costo_ant
                };
                tx.execute(
                    "UPDATE productos SET stock_milli = ?1, costo_centavos = ?2, actualizado_en = ?3 WHERE id = ?4",
                    params![stock_nuevo, nuevo_costo, ahora, pid],
                )?;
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
                if entrada.actualizar_costo && costo_ant != it.costo_unit_centavos {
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
                            it.costo_unit_centavos,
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
