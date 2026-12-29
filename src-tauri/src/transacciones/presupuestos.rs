//! Presupuestos editables con cálculo real de vencimiento (corrige `FIN-09`).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::dinero::{aplicar_bps_half_up, calcular_total_linea, Centavos, Milesimas};
use crate::core::fecha::{ahora_local_iso, dias_hasta_vencimiento, hoy_ar_naive};
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};
use crate::transacciones::carritos::{EstadoCarrito, LineaCarrito};
use crate::transacciones::clientes;

/// Resumen de presupuesto con estado de vencimiento real.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresupuestoResumen {
    /// Identificador único.
    pub id: i64,
    /// Fecha de creación.
    pub fecha: String,
    /// Días de validez.
    pub valido_dias: i64,
    /// Días restantes (`>0` vigente, `0` vence hoy, `<0` vencido).
    pub dias_restantes: Option<i64>,
    /// `true` si el presupuesto está abierto y ya venció.
    pub vencido: bool,
    /// Vendedor.
    pub vendedor_nombre: String,
    /// Cliente.
    pub cliente_nombre: String,
    /// Total final.
    pub total_centavos: i64,
    /// Estado (`abierto`, `cerrado`, `convertido`).
    pub estado: String,
    /// ID de venta generada (si se convirtió).
    pub venta_id_convertida: Option<i64>,
    /// Nota.
    pub nota: String,
}

/// Ítem de presupuesto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresupuestoItem {
    /// ID de producto (si corresponde).
    pub producto_id: Option<i64>,
    /// ID de variante seleccionada (A4).
    #[serde(default)]
    pub variante_id: Option<i64>,
    /// ID de serie seleccionada (A4).
    #[serde(default)]
    pub serie_id: Option<i64>,
    /// SKU.
    pub sku: String,
    /// Nombre.
    pub nombre: String,
    /// Variante.
    pub variante: String,
    /// Unidad.
    pub unidad: String,
    /// Cantidad en milésimas.
    pub cantidad_milli: i64,
    /// Precio unitario.
    pub precio_unit_centavos: i64,
    /// Costo unitario (`None` si el actor no posee `catalog.see_cost`).
    #[serde(default)]
    pub costo_unit_centavos: Option<i64>,
    /// Alícuota IVA en basis points (`2100 = 21%`, `1050 = 10,5%`, `0 = exento`).
    #[serde(default = "alicuota_iva_defecto")]
    pub alicuota_iva_bps: u32,
    /// Total de línea.
    pub total_linea_centavos: i64,
}

fn alicuota_iva_defecto() -> u32 {
    2100
}

fn condicion_iva_defecto() -> String {
    "consumidor_final".to_string()
}

/// Detalle completo de un presupuesto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresupuestoDetalle {
    /// Resumen y estado de vencimiento.
    pub resumen: PresupuestoResumen,
    /// ID de cliente opcional.
    pub cliente_id: Option<i64>,
    /// CUIT o DNI del cliente (vacío si es consumidor final sin cargar).
    #[serde(default)]
    pub cliente_documento: String,
    /// Condición frente al IVA del cliente.
    #[serde(default = "condicion_iva_defecto")]
    pub cliente_condicion_iva: String,
    /// Dirección del cliente (vacía si no fue cargada).
    #[serde(default)]
    pub cliente_direccion: String,
    /// Subtotal bruto.
    pub subtotal_centavos: i64,
    /// Descuento en bps.
    pub descuento_bps: u32,
    /// Descuento en centavos.
    pub descuento_centavos: i64,
    /// Líneas incluidas.
    pub items: Vec<PresupuestoItem>,
}

/// Entrada para crear o editar un presupuesto.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaPresupuesto {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// Días de validez (`1..=90`).
    #[serde(default = "validez_defecto")]
    pub valido_dias: i64,
    /// Cliente opcional.
    pub cliente_id: Option<i64>,
    /// Descuento en basis points.
    #[serde(default)]
    pub descuento_bps: u32,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
    /// Ítems del presupuesto.
    pub items: Vec<PresupuestoItem>,
    /// Token CSPRNG single-use de supervisor si aplica descuento o cambio de precio sin permiso.
    #[serde(default)]
    pub token_autorizacion: Option<String>,
}

fn validez_defecto() -> i64 {
    7
}

/// Busca presupuestos directamente en SQL (evita cargar todo el historial en RAM, N-P2-17).
pub fn buscar_presupuestos(
    conn: &Connection,
    q: &str,
    limite: i64,
) -> Result<Vec<PresupuestoResumen>, ErrorMostrador> {
    let hoy = hoy_ar_naive();
    let limpio = q.trim().to_lowercase();
    let patron = format!("%{limpio}%");
    let lim = limite.clamp(1, 50);
    let mut stmt = conn.prepare(
        "SELECT id, fecha, valido_dias, vendedor_nombre, cliente_nombre, total_centavos,
                estado, venta_id_convertida, nota
         FROM presupuestos
         WHERE (?1 = ''
                OR CAST(id AS TEXT) LIKE ?2
                OR LOWER(cliente_nombre) LIKE ?2
                OR LOWER(vendedor_nombre) LIKE ?2
                OR LOWER(nota) LIKE ?2)
         ORDER BY id DESC
         LIMIT ?3",
    )?;
    let filas = stmt.query_map(params![&limpio, &patron, lim], |r| {
        let fecha: String = r.get(1)?;
        let valido_dias: i64 = r.get(2)?;
        let estado_db: String = r.get(6)?;
        let dias_restantes = dias_hasta_vencimiento(&fecha, valido_dias, hoy);
        let vencido = estado_db == "abierto" && dias_restantes.is_some_and(|d| d < 0);
        Ok(PresupuestoResumen {
            id: r.get(0)?,
            fecha,
            valido_dias,
            dias_restantes,
            vencido,
            vendedor_nombre: r.get(3)?,
            cliente_nombre: r.get(4)?,
            total_centavos: r.get(5)?,
            estado: estado_db,
            venta_id_convertida: r.get(7)?,
            nota: r.get(8)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Lista presupuestos calculando `dias_restantes` con la fecha local actual.
pub fn listar_presupuestos(
    conn: &Connection,
    estado: Option<&str>,
    limite: Option<i64>,
) -> Result<Vec<PresupuestoResumen>, ErrorMostrador> {
    let hoy = hoy_ar_naive();
    let est_filtro = estado.map(str::trim).unwrap_or("");
    let limite_sql = limite.unwrap_or(200).clamp(1, 500);
    let mut stmt = conn.prepare(
        "SELECT id, fecha, valido_dias, vendedor_nombre, cliente_nombre, total_centavos,
                estado, venta_id_convertida, nota
         FROM presupuestos
         ORDER BY id DESC
         LIMIT ?1",
    )?;
    let filas = stmt.query_map([limite_sql], |r| {
        let fecha: String = r.get(1)?;
        let valido_dias: i64 = r.get(2)?;
        let estado_db: String = r.get(6)?;
        let dias_restantes = dias_hasta_vencimiento(&fecha, valido_dias, hoy);
        let vencido = estado_db == "abierto" && dias_restantes.is_some_and(|d| d < 0);
        Ok(PresupuestoResumen {
            id: r.get(0)?,
            fecha,
            valido_dias,
            dias_restantes,
            vencido,
            vendedor_nombre: r.get(3)?,
            cliente_nombre: r.get(4)?,
            total_centavos: r.get(5)?,
            estado: estado_db,
            venta_id_convertida: r.get(7)?,
            nota: r.get(8)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        let item = f?;
        let coincide = match est_filtro {
            "abiertos" => item.estado == "abierto" && !item.vencido,
            "vencidos" => item.vencido,
            "cerrados" => item.estado == "cerrado",
            "convertidos" => item.estado == "convertido",
            _ => true,
        };
        if coincide {
            out.push(item);
        }
    }
    Ok(out)
}

type FilaPresupuesto = (
    String,
    i64,
    String,
    Option<i64>,
    String,
    i64,
    i64,
    i64,
    i64,
    String,
    Option<i64>,
    String,
);

/// Obtiene el detalle completo de un presupuesto enmascarando costos sin `catalog.see_cost`.
pub fn obtener_presupuesto(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let hoy = hoy_ar_naive();
    let row: Option<FilaPresupuesto> = conn
        .query_row(
            "SELECT fecha, valido_dias, vendedor_nombre, cliente_id, cliente_nombre,
                    subtotal_centavos, descuento_bps, descuento_centavos, total_centavos,
                    estado, venta_id_convertida, nota
             FROM presupuestos WHERE id = ?1",
            [id],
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
                ))
            },
        )
        .optional()?;

    let Some((
        fecha,
        valido_dias,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps,
        descuento_centavos,
        total_centavos,
        estado,
        venta_id_convertida,
        nota,
    )) = row
    else {
        return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{id}")));
    };

    let dias_restantes = dias_hasta_vencimiento(&fecha, valido_dias, hoy);
    let vencido = estado == "abierto" && dias_restantes.is_some_and(|d| d < 0);

    let (cliente_documento, cliente_condicion_iva, cliente_direccion) =
        if let Some(cid) = cliente_id {
            conn.query_row(
                "SELECT documento, condicion_iva, direccion FROM clientes WHERE id = ?1",
                [cid],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?
            .unwrap_or_else(|| (String::new(), condicion_iva_defecto(), String::new()))
        } else {
            (String::new(), condicion_iva_defecto(), String::new())
        };

    let mut stmt_it = conn.prepare(
        "SELECT pi.producto_id, pi.variante_id, pi.serie_id, pi.sku, pi.nombre, pi.variante,
                pi.unidad, pi.cantidad_milli, pi.precio_unit_centavos, pi.costo_unit_centavos,
                COALESCE(a.tasa_bps, 2100), pi.total_linea_centavos
         FROM presupuesto_items pi
         LEFT JOIN productos p ON p.id = pi.producto_id
         LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
         WHERE pi.presupuesto_id = ?1
         ORDER BY pi.id ASC",
    )?;
    let filas_it = stmt_it.query_map([id], |r| {
        Ok(PresupuestoItem {
            producto_id: r.get(0)?,
            variante_id: r.get(1)?,
            serie_id: r.get(2)?,
            sku: r.get(3)?,
            nombre: r.get(4)?,
            variante: r.get(5)?,
            unidad: r.get(6)?,
            cantidad_milli: r.get(7)?,
            precio_unit_centavos: r.get(8)?,
            costo_unit_centavos: if ver_costos { Some(r.get(9)?) } else { None },
            alicuota_iva_bps: u32::try_from(r.get::<_, i64>(10)?).unwrap_or(2100),
            total_linea_centavos: r.get(11)?,
        })
    })?;
    let mut items = Vec::new();
    for f in filas_it {
        items.push(f?);
    }

    Ok(PresupuestoDetalle {
        resumen: PresupuestoResumen {
            id,
            fecha,
            valido_dias,
            dias_restantes,
            vencido,
            vendedor_nombre,
            cliente_nombre,
            total_centavos,
            estado,
            venta_id_convertida,
            nota,
        },
        cliente_id,
        cliente_documento,
        cliente_condicion_iva,
        cliente_direccion,
        subtotal_centavos,
        descuento_bps: u32::try_from(descuento_bps).unwrap_or(0),
        descuento_centavos,
        items,
    })
}

/// Crea o actualiza un presupuesto de forma atómica.
pub fn guardar_presupuesto(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaPresupuesto,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    if entrada.items.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Agregá al menos un ítem al presupuesto.".to_string(),
        ));
    }
    let valido_dias = entrada.valido_dias.clamp(1, 90);
    if entrada.descuento_bps > 10_000 {
        return Err(ErrorMostrador::Validacion(
            "El descuento no puede superar el 100%.".to_string(),
        ));
    }
    let tx = conn.transaction()?;

    // BE-25: Verificar tope/permiso de descuento con token CSPRNG si no posee pos.discount
    let tope_desc_bps = tx
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = 'tope_descuento_manual_bps'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(5000)
        .min(10_000);
    let mut token_consumido = false;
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
        token_consumido = true;
    }

    if let Some(eid) = entrada.id {
        let est_prev: Option<String> = tx
            .query_row(
                "SELECT estado FROM presupuestos WHERE id = ?1",
                [eid],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(est) = est_prev {
            match est.as_str() {
                "convertido" => {
                    return Err(ErrorMostrador::Validacion(
                        "No se puede editar un presupuesto que ya fue convertido a venta."
                            .to_string(),
                    ));
                }
                "cerrado" => {
                    return Err(ErrorMostrador::Validacion(
                        "No se puede editar un presupuesto cerrado. Reabrilo primero para modificarlo."
                            .to_string(),
                    ));
                }
                "abierto" => {}
                otro => {
                    return Err(ErrorMostrador::Validacion(format!(
                        "No se puede editar un presupuesto en estado '{otro}'."
                    )));
                }
            }
        } else {
            return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{eid}")));
        }
    }

    let cliente_nombre = match entrada.cliente_id {
        Some(cid) => clientes::obtener_cliente(&tx, cid)?.nombre,
        None => "Consumidor final".to_string(),
    };

    let mut subtotal = 0_i64;
    let mut items_calc = Vec::with_capacity(entrada.items.len());
    let mut requiere_price_override = false;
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
        let costo_real = if let Some(pid) = it.producto_id {
            let row_prod: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT precio_centavos, costo_centavos FROM productos WHERE id = ?1",
                    [pid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if let Some((p_cat, c_cat)) = row_prod {
                if let Some(vid) = it.variante_id {
                    let pertenece: i64 = tx.query_row(
                        "SELECT COUNT(*) FROM producto_variantes WHERE id = ?1 AND producto_id = ?2",
                        params![vid, pid],
                        |r| r.get(0),
                    )?;
                    if pertenece == 0 {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La variante #{vid} no pertenece a '{}'.",
                            it.nombre
                        )));
                    }
                }
                if let Some(sid) = it.serie_id {
                    let serie: Option<(i64, String)> = tx
                        .query_row(
                            "SELECT producto_id, estado FROM producto_series WHERE id = ?1",
                            [sid],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .optional()?;
                    let Some((prod_serie, estado_serie)) = serie else {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie #{sid} no existe."
                        )));
                    };
                    if prod_serie != pid || estado_serie != "disponible" {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie #{sid} no está disponible para '{}'.",
                            it.nombre
                        )));
                    }
                }
                if it.precio_unit_centavos != p_cat {
                    requiere_price_override = true;
                }
                c_cat
            } else {
                it.costo_unit_centavos.unwrap_or(0).max(0)
            }
        } else {
            if it.variante_id.is_some() || it.serie_id.is_some() {
                return Err(ErrorMostrador::Validacion(
                    "Un ítem libre no puede tener variante ni serie.".to_string(),
                ));
            }
            it.costo_unit_centavos.unwrap_or(0).max(0)
        };
        let linea = calcular_total_linea(
            Centavos(it.precio_unit_centavos),
            Milesimas(it.cantidad_milli),
        )?
        .0;
        subtotal = subtotal.saturating_add(linea);
        items_calc.push((it, linea, costo_real));
    }
    if requiere_price_override
        && actor.seguridad_activa
        && !actor.tiene_permiso("pos.price_override")
    {
        if token_consumido {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para modificar precios en presupuestos (solicitá autorización de supervisor específica).".to_string(),
            ));
        }
        seguridad::consumir_autorizacion_supervisor(
            &tx,
            actor.usuario_id,
            entrada.token_autorizacion.as_deref(),
            "pos.price_override",
        )?;
    }
    let desc_c = aplicar_bps_half_up(subtotal, entrada.descuento_bps)?;
    let total = subtotal.saturating_sub(desc_c);
    let ahora = ahora_local_iso();

    let qid = if let Some(id) = entrada.id {
        tx.execute(
            "UPDATE presupuestos SET
                valido_dias = ?1, cliente_id = ?2, cliente_nombre = ?3,
                subtotal_centavos = ?4, descuento_bps = ?5, descuento_centavos = ?6,
                total_centavos = ?7, nota = ?8
             WHERE id = ?9",
            params![
                valido_dias,
                entrada.cliente_id,
                cliente_nombre,
                subtotal,
                i64::from(entrada.descuento_bps),
                desc_c,
                total,
                entrada.nota.trim(),
                id
            ],
        )?;
        tx.execute(
            "DELETE FROM presupuesto_items WHERE presupuesto_id = ?1",
            [id],
        )?;
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "presupuesto_editar",
            "presupuesto",
            Some(id),
            &format!("Presupuesto #{id} actualizado ({total} centavos)"),
        )?;
        id
    } else {
        tx.execute(
            "INSERT INTO presupuestos
                (fecha, valido_dias, vendedor_nombre, cliente_id, cliente_nombre,
                 subtotal_centavos, descuento_bps, descuento_centavos, total_centavos, estado, nota)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'abierto', ?10)",
            params![
                ahora,
                valido_dias,
                actor.usuario_nombre,
                entrada.cliente_id,
                cliente_nombre,
                subtotal,
                i64::from(entrada.descuento_bps),
                desc_c,
                total,
                entrada.nota.trim()
            ],
        )?;
        let nuevo_id = tx.last_insert_rowid();
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "presupuesto_crear",
            "presupuesto",
            Some(nuevo_id),
            &format!("Presupuesto #{nuevo_id} creado ({total} centavos)"),
        )?;
        nuevo_id
    };

    for (it, linea, costo_real) in items_calc {
        tx.execute(
            "INSERT INTO presupuesto_items
                (presupuesto_id, producto_id, variante_id, serie_id, sku, nombre, variante, unidad,
                 cantidad_milli, precio_unit_centavos, costo_unit_centavos, total_linea_centavos)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                qid,
                it.producto_id,
                it.variante_id,
                it.serie_id,
                it.sku.trim(),
                it.nombre.trim(),
                it.variante.trim(),
                it.unidad.trim(),
                it.cantidad_milli,
                it.precio_unit_centavos,
                costo_real,
                linea
            ],
        )?;
    }

    tx.commit()?;
    obtener_presupuesto(conn, actor, qid)
}

/// Reabre un presupuesto convertido solo si la venta asociada fue anulada o no existe (`BE-25`).
pub fn reabrir_presupuesto(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    let vid_opt: Option<Option<i64>> = conn
        .query_row(
            "SELECT venta_id_convertida FROM presupuestos WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(vid_inner) = vid_opt else {
        return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{id}")));
    };
    if let Some(vid) = vid_inner {
        let anulada: Option<i64> = conn
            .query_row("SELECT anulada FROM ventas WHERE id = ?1", [vid], |r| {
                r.get(0)
            })
            .optional()?;
        if anulada == Some(0) {
            return Err(ErrorMostrador::Validacion(format!(
                "No se puede reabrir el presupuesto #{id}: la venta #{vid} sigue activa."
            )));
        }
    }
    conn.execute(
        "UPDATE presupuestos SET estado = 'abierto', venta_id_convertida = NULL WHERE id = ?1",
        [id],
    )?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "presupuesto_reabrir",
        "presupuesto",
        Some(id),
        &format!("Presupuesto #{id} reabierto"),
    )?;
    obtener_presupuesto(conn, actor, id)
}

/// Elimina un presupuesto no convertido (`BE-25`).
pub fn eliminar_presupuesto(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
) -> Result<(), ErrorMostrador> {
    let estado: Option<String> = conn
        .query_row("SELECT estado FROM presupuestos WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .optional()?;
    let Some(est) = estado else {
        return Err(ErrorMostrador::NoEncontrado(format!("Presupuesto #{id}")));
    };
    if est == "convertido" {
        return Err(ErrorMostrador::Validacion(
            "No se puede eliminar un presupuesto que ya fue convertido a venta.".to_string(),
        ));
    }
    conn.execute("DELETE FROM presupuestos WHERE id = ?1", [id])?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "presupuesto_eliminar",
        "presupuesto",
        Some(id),
        &format!("Presupuesto #{id} eliminado"),
    )?;
    Ok(())
}

/// Prepara un [`EstadoCarrito`] para cargar un presupuesto en el POS leyendo siempre alícuota IVA real (`BE-25`).
pub fn preparar_conversion_presupuesto(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
    refrescar_precios: bool,
    forzar_vencido: bool,
) -> Result<EstadoCarrito, ErrorMostrador> {
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let det = obtener_presupuesto(conn, actor, id)?;
    if det.resumen.estado == "cerrado" {
        return Err(ErrorMostrador::Validacion(format!(
            "El presupuesto #{id} está cerrado. Reabrilo antes de convertirlo a venta."
        )));
    }
    if det.resumen.estado != "abierto" || det.resumen.venta_id_convertida.is_some() {
        return Err(ErrorMostrador::Validacion(format!(
            "El presupuesto #{id} ya fue convertido a venta."
        )));
    }
    if det.resumen.vencido && !forzar_vencido {
        return Err(ErrorMostrador::Validacion(format!(
            "El presupuesto #{id} está vencido. Reabrilo o confirmá cargarlo con precios actualizados."
        )));
    }

    let mut lineas = Vec::with_capacity(det.items.len());
    for (idx, it) in det.items.iter().enumerate() {
        let row_prod = if let Some(pid) = it.producto_id {
            conn.query_row(
                "SELECT p.precio_centavos, p.costo_centavos, COALESCE(a.tasa_bps, 2100)
                 FROM productos p
                 LEFT JOIN alicuotas_iva a ON a.id = p.alicuota_iva_id
                 WHERE p.id = ?1",
                [pid],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()?
        } else {
            None
        };
        let (precio, costo_opt, iva_bps) = match (refrescar_precios, row_prod) {
            (true, Some((p, c, i))) => (
                p,
                if ver_costos { Some(c) } else { None },
                u32::try_from(i).unwrap_or(2100),
            ),
            (false, Some((_, _, i))) => (
                it.precio_unit_centavos,
                if ver_costos {
                    it.costo_unit_centavos
                } else {
                    None
                },
                u32::try_from(i).unwrap_or(2100),
            ),
            (_, None) => (
                it.precio_unit_centavos,
                if ver_costos {
                    it.costo_unit_centavos
                } else {
                    None
                },
                2100,
            ),
        };

        let serie_txt = if let Some(sid) = it.serie_id {
            conn.query_row(
                "SELECT serie FROM producto_series WHERE id = ?1",
                [sid],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .unwrap_or_default()
        } else {
            String::new()
        };
        lineas.push(LineaCarrito {
            linea_id: format!("pres-{id}-{idx}"),
            producto_id: it.producto_id,
            variante_id: it.variante_id,
            serie_id: it.serie_id,
            serie: serie_txt,
            sku: it.sku.clone(),
            nombre: it.nombre.clone(),
            variante: it.variante.clone(),
            unidad: it.unidad.clone(),
            cantidad_milli: it.cantidad_milli,
            precio_unit_centavos: precio,
            precio_orig_centavos: precio,
            costo_unit_centavos: costo_opt,
            alicuota_iva_bps: iva_bps,
            nota: String::new(),
        });
    }

    Ok(EstadoCarrito {
        lineas,
        descuento_bps: det.descuento_bps,
        cliente_id: det.cliente_id,
        nota: format!("Presupuesto #{id}"),
        presupuesto_origen_id: Some(id),
    })
}
