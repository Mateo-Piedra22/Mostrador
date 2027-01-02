//! Ventas atómicas (ACID), búsqueda POS con FTS5, pagos N-mixtos y anulaciones seguras.

use std::collections::HashSet;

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

#[path = "ventas_tipos.rs"]
mod ventas_tipos;
pub use ventas_tipos::*;
#[path = "ventas_movimientos.rs"]
mod ventas_movimientos;
use ventas_movimientos::LineaCalculada;
#[path = "ventas_operaciones.rs"]
mod ventas_operaciones;
pub use ventas_operaciones::*;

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
        let mut serie_id_res: Option<i64> = None;
        let mut series_ids_res: Vec<i64> = Vec::new();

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
                        p_base
                            .checked_sub(delta)
                            .ok_or_else(|| {
                                ErrorMostrador::Validacion(
                                    "Desbordamiento al aplicar la lista de precios.".to_string(),
                                )
                            })?
                            .max(0)
                    } else {
                        p_base.checked_add(delta).ok_or_else(|| {
                            ErrorMostrador::Validacion(
                                "Desbordamiento al aplicar la lista de precios.".to_string(),
                            )
                        })?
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
                p_resuelto = p_resuelto
                    .checked_add(v_extra)
                    .ok_or_else(|| {
                        ErrorMostrador::Validacion(
                            "Desbordamiento al sumar el extra de variante.".to_string(),
                        )
                    })?
                    .max(0);
            }
            // A4: validar series explícitas (serie_id o series[]) sin fallback FIFO silencioso.
            if it.serie_id.is_some() || !it.series.is_empty() {
                if let Some(sid) = it.serie_id {
                    let fila_serie: Option<(i64, Option<i64>, String)> = tx
                        .query_row(
                            "SELECT producto_id, variante_id, estado FROM producto_series WHERE id = ?1",
                            [sid],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .optional()?;
                    let Some((prod_serie, var_serie, estado_serie)) = fila_serie else {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie #{sid} solicitada no existe."
                        )));
                    };
                    if prod_serie != pid {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie #{sid} no pertenece a '{nombre_db}'."
                        )));
                    }
                    if estado_serie != "disponible" {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie #{sid} de '{nombre_db}' no está disponible (estado '{estado_serie}')."
                        )));
                    }
                    if let (Some(vs), Some(vr)) = (var_serie, it.variante_id) {
                        if vs != vr {
                            return Err(ErrorMostrador::Validacion(format!(
                                "La serie #{sid} no corresponde a la variante seleccionada de '{nombre_db}'."
                            )));
                        }
                    }
                    series_ids_res.push(sid);
                }
                for serie_txt in &it.series {
                    let limpia = serie_txt.trim();
                    if limpia.is_empty() {
                        continue;
                    }
                    let fila_serie: Option<(i64, Option<i64>, String)> = tx
                        .query_row(
                            "SELECT id, variante_id, estado FROM producto_series
                             WHERE producto_id = ?1 AND LOWER(serie) = LOWER(?2)",
                            params![pid, limpia],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .optional()?;
                    let Some((sid, var_serie, estado_serie)) = fila_serie else {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie '{limpia}' no existe para '{nombre_db}'."
                        )));
                    };
                    if estado_serie != "disponible" {
                        return Err(ErrorMostrador::Validacion(format!(
                            "La serie '{limpia}' de '{nombre_db}' no está disponible (estado '{estado_serie}')."
                        )));
                    }
                    if let (Some(vs), Some(vr)) = (var_serie, it.variante_id) {
                        if vs != vr {
                            return Err(ErrorMostrador::Validacion(format!(
                                "La serie '{limpia}' no corresponde a la variante seleccionada de '{nombre_db}'."
                            )));
                        }
                    }
                    if !series_ids_res.contains(&sid) {
                        series_ids_res.push(sid);
                    }
                }
                serie_id_res = series_ids_res.first().copied();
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
                    "precio_fijo" | "combo" => {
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
                            let con_descuento = p_resuelto.checked_sub(d).ok_or_else(|| {
                                ErrorMostrador::Validacion(
                                    "Desbordamiento al aplicar descuento de promoción.".to_string(),
                                )
                            })?;
                            precio_promo = precio_promo.min(con_descuento);
                        }
                    }
                    "nxm" => {
                        let lleva = reglas.get("lleva").and_then(|v| v.as_u64()).unwrap_or(0);
                        let paga = reglas.get("paga").and_then(|v| v.as_u64()).unwrap_or(0);
                        let minimo_milli = lleva.saturating_mul(1000);
                        if lleva >= 2
                            && paga >= 1
                            && paga < lleva
                            && u64::try_from(it.cantidad_milli).unwrap_or(0) >= minimo_milli
                        {
                            let descuento_bps = 10_000_u64
                                .checked_mul(lleva - paga)
                                .map(|n| n.saturating_add(lleva / 2))
                                .map(|n| n / lleva)
                                .unwrap_or(0);
                            let d = aplicar_bps_half_up(
                                p_resuelto,
                                u32::try_from(descuento_bps).unwrap_or(0).min(10_000),
                            )?;
                            let con_promo = p_resuelto.checked_sub(d).ok_or_else(|| {
                                ErrorMostrador::Validacion(
                                    "Desbordamiento al aplicar promoción N×M.".to_string(),
                                )
                            })?;
                            precio_promo = precio_promo.min(con_promo);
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
            if it.serie_id.is_some() || !it.series.is_empty() {
                return Err(ErrorMostrador::Validacion(format!(
                    "No se puede asignar una serie a un ítem libre ('{nombre_libre}')."
                )));
            }
            // M3: un ítem libre no puede venderse en cero ni con costo arbitrario sin autorización.
            if it.precio_unit_centavos <= 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "El precio de un ítem libre ('{nombre_libre}') debe ser mayor a cero."
                )));
            }
            requiere_override = true;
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

        // Auto-aplicar la promoción vigente más favorable cuando el cliente envía el precio de lista.
        let mut precio_linea = it.precio_unit_centavos;
        if let Some((p_lista, p_promo)) = precio_catalogo {
            if precio_linea == p_lista && p_promo < p_lista {
                precio_linea = p_promo;
            }
            if precio_linea != p_lista && precio_linea != p_promo {
                requiere_override = true;
            }
        }

        let total_linea =
            calcular_total_linea(Centavos(precio_linea), Milesimas(it.cantidad_milli))?.0;
        let costo_linea = calcular_total_linea(Centavos(costo_u), Milesimas(it.cantidad_milli))?.0;

        subtotal = suma_controlada(subtotal, total_linea, "el subtotal")?;
        costo_total = suma_controlada(costo_total, costo_linea, "el costo total")?;

        calculadas.push(LineaCalculada {
            producto_id: it.producto_id,
            variante_id: it.variante_id,
            serie_id: serie_id_res,
            series_ids: series_ids_res,
            sku: sku_final,
            nombre: nombre_final,
            variante: variante_final,
            unidad: unidad_final,
            cantidad_milli: it.cantidad_milli,
            precio_unit_centavos: precio_linea,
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
                    *e = suma_controlada(*e, l.cantidad_milli, "el consumo de variante")?;
                }
            }
            if let Some(pid) = l.producto_id {
                if l.es_combo {
                    // M4: expansión recursiva (profundidad máxima 16) igual que devoluciones.
                    let hojas = expandir_combo_por_unidad(&tx, pid)?;
                    for (cid, cant_comp, _csku, _cnom, cctrl) in hojas {
                        if cctrl == 0 {
                            continue;
                        }
                        let c_uso = consumo_combo_milli(cant_comp, l.cantidad_milli, &l.sku)?;
                        let e = consumo_prod.entry(cid).or_insert(0);
                        *e = suma_controlada(*e, c_uso, "el consumo de componentes de combo")?;
                    }
                } else if l.controla_stock {
                    let e = consumo_prod.entry(pid).or_insert(0);
                    *e = suma_controlada(*e, l.cantidad_milli, "el consumo de stock")?;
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
    let neto_desc = subtotal.checked_sub(descuento_centavos).ok_or_else(|| {
        ErrorMostrador::Validacion("Desbordamiento al calcular el neto con descuento.".to_string())
    })?;
    // M3: el override de precio (incluidos ítems libres) exige permiso o token de supervisor.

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

        suma_pagos = suma_controlada(suma_pagos, p.monto_centavos, "la suma de pagos")?;
        if medio.impacta_caja_fisica {
            monto_efectivo =
                suma_controlada(monto_efectivo, p.monto_centavos, "el monto en efectivo")?;
        }
        if medio.requiere_cliente {
            monto_fiado = suma_controlada(monto_fiado, p.monto_centavos, "el monto fiado")?;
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
            let base_i = i64::try_from(base_i128).map_err(|_| {
                ErrorMostrador::Validacion(
                    "Desbordamiento al convertir la base neta del pago.".to_string(),
                )
            })?;
            let aj_i = p.monto_centavos.checked_sub(base_i).ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "Desbordamiento al calcular el ajuste del pago.".to_string(),
                )
            })?;
            suma_base_neta = suma_controlada(suma_base_neta, base_i, "la base neta de pagos")?;
            ajuste_pago_total = suma_controlada(ajuste_pago_total, aj_i, "el ajuste de pagos")?;
        } else {
            suma_base_neta =
                suma_controlada(suma_base_neta, p.monto_centavos, "la base neta de pagos")?;
        }
    }

    // BE-05 / N-P1-27: tolerancia estricta (no admitir subpagos de hasta $51 ARS).
    // `total_esperado` ya incorpora `redondear_comercial`, por lo que solo se admite
    // hasta 1 centavo por tramo de pago para absorber diferencias mínimas de prorrateo.
    let tolerancia_centavos = i64::try_from(entrada.pagos.len()).unwrap_or(1).max(1);
    let total_esperado = if entrada.pagos.len() == 1 {
        let base_1 = suma_controlada(neto_desc, ajuste_pago_total, "la base del pago único")?;
        // Recálculo exacto para pago único desde neto_desc (BE-12)
        if let Some(p0) = entrada.pagos.first() {
            if let Some(m0) = medios_pago::obtener_medio_por_codigo(&tx, &p0.medio_pago_codigo)? {
                let mag = u32::try_from(m0.ajuste_bps.unsigned_abs()).unwrap_or(0);
                let aj_exacto = aplicar_bps_half_up(neto_desc, mag)?;
                let b_exacto = if m0.ajuste_bps < 0 {
                    neto_desc.checked_sub(aj_exacto).ok_or_else(|| {
                        ErrorMostrador::Validacion(
                            "Desbordamiento al aplicar el ajuste del pago.".to_string(),
                        )
                    })?
                } else {
                    suma_controlada(neto_desc, aj_exacto, "el neto con ajuste del pago")?
                };
                ajuste_pago_total = b_exacto.checked_sub(neto_desc).ok_or_else(|| {
                    ErrorMostrador::Validacion(
                        "Desbordamiento al calcular el ajuste exacto del pago.".to_string(),
                    )
                })?;
                redondear_comercial(Centavos(b_exacto), redondeo_pesos).0
            } else {
                redondear_comercial(Centavos(base_1), redondeo_pesos).0
            }
        } else {
            redondear_comercial(Centavos(base_1), redondeo_pesos).0
        }
    } else {
        redondear_comercial(
            Centavos(suma_controlada(
                neto_desc,
                ajuste_pago_total,
                "el total con ajuste de pagos",
            )?),
            redondeo_pesos,
        )
        .0
    };

    // Cerrar bypass `&&`: el total pagado debe coincidir con el total esperado (redondeado);
    // la tolerancia de redondeo solo flexibiliza la reconstrucción de la base neta.
    let tol_u = u64::try_from(tolerancia_centavos).unwrap_or(1);
    let paso_redondeo_u = u64::try_from(redondeo_pesos.max(0))
        .unwrap_or(0)
        .saturating_mul(100);
    let pagos_ok = suma_pagos.abs_diff(total_esperado) <= tol_u;
    let base_ok = suma_base_neta.abs_diff(neto_desc) <= tol_u.saturating_add(paso_redondeo_u);
    if !pagos_ok || !base_ok {
        return Err(ErrorMostrador::Validacion(format!(
            "La suma de los pagos ({suma_pagos} cent.) no coincide con el total esperado ({total_esperado} cent.)."
        )));
    }

    let total_final = suma_pagos;
    let ajuste_pago_centavos = ajuste_pago_total;
    let redondeo_centavos = total_final
        .checked_sub(neto_desc)
        .and_then(|v| v.checked_sub(ajuste_pago_centavos))
        .ok_or_else(|| {
            ErrorMostrador::Validacion(
                "Desbordamiento al calcular el redondeo comercial.".to_string(),
            )
        })?;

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
            let nuevo_saldo =
                suma_controlada(cli.saldo_centavos, monto_fiado, "el saldo del cliente")?;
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
        iva_total = suma_controlada(
            iva_total,
            calcular_iva_incluido(Centavos(base_linea), PuntosBase(l.alicuota_iva_bps))?.0,
            "el IVA total",
        )?;
    }

    ventas_movimientos::validar_presupuesto_origen(&tx, entrada.presupuesto_origen_id)?;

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

    ventas_movimientos::persistir_items_y_stock(
        &tx,
        actor,
        &ahora,
        venta_id,
        &calculadas,
        permitir_negativo,
        mod_series_garantia,
        &hoy_ar,
    )?;
    for p in &entrada.pagos {
        let codigo_canonico = medios_pago::obtener_medio_por_codigo(&tx, &p.medio_pago_codigo)?
            .map(|m| m.codigo)
            .unwrap_or_else(|| p.medio_pago_codigo.trim().to_lowercase());
        tx.execute(
            "INSERT INTO venta_pagos (venta_id, medio_pago_codigo, monto_centavos, cuotas, referencia)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                venta_id,
                codigo_canonico,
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
        let clave_carrito = carritos::clave_sesion_para_actor(
            entrada.clave_sesion_carrito.trim(),
            actor.usuario_id,
        );
        carritos::limpiar_carrito_activo(&tx, &clave_carrito)?;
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
