//! Construcción estructurada de comprobantes (RG 1415 `X`, fiscales con CAE real, ticket de cambio y Reporte Z).

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::arca::qr_matriz::{self, QrGeometria};
use crate::core::dinero::{
    calcular_iva_incluido, formatear_centavos_es, formatear_milesimas_es, Centavos, Milesimas,
    PuntosBase,
};
use crate::db::perfil;
use crate::error::ErrorMostrador;
use crate::impresion::escpos::{DatosTicket, LineaTicket};
use crate::transacciones::caja::TurnoCaja;
use crate::transacciones::ventas::VentaPagoDetalle;

/// Datos del emisor extraídos de `perfil_comercio` real (nunca hardcoded).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmisorComprobante {
    /// Nombre de fantasía.
    pub nombre_comercio: String,
    /// Razón social.
    pub razon_social: String,
    /// CUIT.
    pub cuit: String,
    /// Condición IVA.
    pub condicion_iva: String,
    /// Ingresos Brutos.
    pub ingresos_brutos: String,
    /// Inicio de actividades.
    pub inicio_actividades: String,
    /// Dirección.
    pub direccion: String,
    /// Teléfono.
    pub telefono: String,
    /// Correo electrónico.
    pub email: String,
    /// Leyenda de encabezado.
    pub encabezado_ticket: String,
    /// Pie de ticket.
    pub pie_ticket: String,
    /// Política de cambios/devoluciones.
    pub politica_cambio: String,
    /// Ancho predeterminado (`58mm`, `80mm`, `a4`).
    pub ancho_ticket: String,
}

/// Datos del cliente receptor incluidos en el comprobante.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClienteComprobante {
    /// ID en padrón (`None` para Consumidor final).
    pub id: Option<i64>,
    /// Nombre o razón social.
    pub nombre: String,
    /// CUIT o DNI (si fue cargado).
    pub documento: String,
    /// Condición IVA del receptor.
    pub condicion_iva: String,
    /// Domicilio.
    pub direccion: String,
}

/// Ítem detallado de un comprobante (incluyendo variante, lote y series vendidas).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItemComprobante {
    /// SKU del producto.
    pub sku: String,
    /// Descripción.
    pub nombre: String,
    /// Variante (`Talle M / Negro`, etc.).
    pub variante: String,
    /// Unidad de medida.
    pub unidad: String,
    /// Cantidad en milésimas.
    pub cantidad_milli: i64,
    /// Precio unitario cobrado en centavos.
    pub precio_unit_centavos: i64,
    /// Total de línea en centavos.
    pub total_linea_centavos: i64,
    /// Alícuota IVA en bps.
    pub alicuota_iva_bps: u32,
    /// Lote más próximo asociado si corresponde.
    pub lote: String,
    /// Números de serie vinculados a esta venta.
    pub series: Vec<String>,
    /// Nota del ítem.
    pub nota: String,
}

/// Subtotal de base imponible e IVA agrupado por alícuota.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DesgloseIvaItem {
    /// Alícuota en basis points (`2100 = 21%`, `1050 = 10,5%`).
    pub alicuota_bps: u32,
    /// Etiqueta legible (`IVA 21%`, `IVA 10,5%`, `Exento / 0%`).
    pub etiqueta: String,
    /// Base imponible neta en centavos.
    pub base_imponible_centavos: i64,
    /// Impuesto IVA contenido en centavos.
    pub iva_centavos: i64,
}

/// DTO estructurado completo de comprobante para renderizado HTML/PDF y térmico ESC/POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComprobanteVenta {
    /// ID de venta interna.
    pub venta_id: i64,
    /// Tipo de comprobante (`"X"` no fiscal o `"A"`, `"B"`, `"C"`, `"NCA"`, `"NCB"`, `"NCC"` si hay CAE real).
    pub tipo: String,
    /// Número formateado (`X-00000001` o `0001-00000042`).
    pub numero_formateado: String,
    /// Fecha/hora local.
    pub fecha: String,
    /// `true` solo si existe un registro fiscal `emitido` con CAE real en `cola_arca`.
    pub es_fiscal: bool,
    /// Leyenda fiscal obligatoria (RG 1415 para `X`).
    pub leyenda_fiscal: String,
    /// Leyenda de transparencia fiscal IVA (RG 5614 / Ley 27.743) cuando corresponde.
    pub leyenda_iva_rg5614: String,
    /// Título estructurado del bloque RG 5614 / Ley 27.743 (vacío si no aplica).
    #[serde(default)]
    pub titulo_rg5614: String,
    /// Otros impuestos nacionales indirectos (RG 5614 / Ley 27.743; `$0,00` cuando no aplica).
    #[serde(default)]
    pub otros_impuestos_indirectos_centavos: i64,
    /// Emisor real desde `perfil_comercio`.
    pub emisor: EmisorComprobante,
    /// Receptor del comprobante.
    pub cliente: ClienteComprobante,
    /// Nombre del vendedor.
    pub vendedor_nombre: String,
    /// Renglones detallados.
    pub items: Vec<ItemComprobante>,
    /// Subtotal bruto en centavos.
    pub subtotal_centavos: i64,
    /// Descuento manual global en bps.
    pub descuento_bps: u32,
    /// Descuento manual global en centavos.
    pub descuento_centavos: i64,
    /// Etiqueta del ajuste por medio de pago.
    pub ajuste_pago_etiqueta: String,
    /// Ajuste por medio de pago en centavos.
    pub ajuste_pago_centavos: i64,
    /// Redondeo comercial en centavos.
    pub redondeo_centavos: i64,
    /// Desglose de IVA por alícuota.
    pub desglose_iva: Vec<DesgloseIvaItem>,
    /// Total de IVA contenido en centavos.
    pub iva_total_centavos: i64,
    /// Total final en centavos.
    pub total_centavos: i64,
    /// Pagos N-mixtos.
    pub pagos: Vec<VentaPagoDetalle>,
    /// Efectivo entregado.
    pub abonado_centavos: i64,
    /// Vuelto entregado.
    pub vuelto_centavos: i64,
    /// Nota del ticket.
    pub nota: String,
    /// `true` si la venta fue anulada.
    pub anulada: bool,
    /// CAE real de ARCA (si existe).
    pub cae: Option<String>,
    /// Fecha de vencimiento del CAE real (si existe).
    pub cae_vencimiento: Option<String>,
    /// URL oficial del QR fiscal ARCA v1 (solo si existe CAE real).
    pub qr_url: Option<String>,
    /// Matriz QR local lista para `<CodigoQr />` (solo si `es_fiscal && qr_url` existe).
    pub qr_geometria: Option<QrGeometria>,
}

fn etiqueta_alicuota(bps: u32) -> String {
    match bps {
        0 => "Exento / 0%".to_string(),
        250 => "IVA 2,5%".to_string(),
        500 => "IVA 5%".to_string(),
        1050 => "IVA 10,5%".to_string(),
        2100 => "IVA 21%".to_string(),
        2700 => "IVA 27%".to_string(),
        otro => {
            let ent = otro / 100;
            let dec = otro % 100;
            if dec == 0 {
                format!("IVA {ent}%")
            } else {
                format!("IVA {ent},{dec:02}%")
            }
        }
    }
}

fn codigo_comprobante(tipo_arca: i64) -> &'static str {
    match tipo_arca {
        1 => "A",
        3 => "NCA",
        6 => "B",
        8 => "NCB",
        11 => "C",
        13 => "NCC",
        _ => "X",
    }
}

/// Construye el DTO completo de comprobante desde SQLite sin inventar jamás un CAE o QR fiscal.
pub fn obtener_comprobante_venta(
    conn: &Connection,
    venta_id: i64,
) -> Result<ComprobanteVenta, ErrorMostrador> {
    let p = perfil::obtener_perfil_completo(conn)?;

    type FilaVenta = (
        String,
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
        String,
        i64,
    );
    let venta_opt: Option<FilaVenta> = conn
        .query_row(
            "SELECT fecha, vendedor_nombre, cliente_id, cliente_nombre,
                    subtotal_centavos, descuento_bps, descuento_centavos,
                    ajuste_pago_etiqueta, ajuste_pago_centavos, redondeo_centavos,
                    iva_centavos, total_centavos, abonado_centavos, vuelto_centavos,
                    nota, anulada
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
                ))
            },
        )
        .optional()?;
    let Some((
        fecha,
        vendedor_nombre,
        cliente_id,
        cliente_nombre,
        subtotal_centavos,
        descuento_bps,
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        iva_total_centavos,
        total_centavos,
        abonado_centavos,
        vuelto_centavos,
        nota,
        anulada_int,
    )) = venta_opt
    else {
        return Err(ErrorMostrador::NoEncontrado(format!("Venta #{venta_id}")));
    };

    let cliente = if let Some(cid) = cliente_id {
        let cli_opt: Option<(String, String, String, String)> = conn
            .query_row(
                "SELECT nombre, documento, condicion_iva, direccion FROM clientes WHERE id = ?1",
                [cid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        match cli_opt {
            Some((nombre, documento, condicion_iva, direccion)) => ClienteComprobante {
                id: Some(cid),
                nombre,
                documento,
                condicion_iva,
                direccion,
            },
            None => ClienteComprobante {
                id: Some(cid),
                nombre: cliente_nombre,
                documento: String::new(),
                condicion_iva: "consumidor_final".to_string(),
                direccion: String::new(),
            },
        }
    } else {
        ClienteComprobante {
            id: None,
            nombre: cliente_nombre,
            documento: String::new(),
            condicion_iva: "consumidor_final".to_string(),
            direccion: String::new(),
        }
    };

    let mut stmt_it = conn.prepare(
        "SELECT vi.producto_id, vi.sku, vi.nombre, vi.variante, vi.unidad,
                vi.cantidad_milli, vi.precio_unit_centavos, vi.total_linea_centavos,
                vi.alicuota_iva_bps, vi.nota
         FROM venta_items vi
         WHERE vi.venta_id = ?1
         ORDER BY vi.id ASC",
    )?;
    let filas_it = stmt_it
        .query_map([venta_id], |r| {
            Ok((
                r.get::<_, Option<i64>>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?,
                r.get::<_, i64>(7)?,
                u32::try_from(r.get::<_, i64>(8)?).unwrap_or(2100),
                r.get::<_, String>(9)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut items = Vec::with_capacity(filas_it.len());
    let mut agrupado_iva: BTreeMap<u32, (i64, i64)> = BTreeMap::new();
    for (pid_opt, sku, nombre, variante, unidad, qty, precio_u, total_linea, iva_bps, nota_it) in
        filas_it
    {
        let (lote, series) = if let Some(pid) = pid_opt {
            let mut stmt_l = conn.prepare(
                "SELECT pl.lote
                 FROM venta_item_lotes vil
                 JOIN producto_lotes pl ON pl.id = vil.lote_id
                 WHERE vil.venta_id = ?1 AND vil.producto_id = ?2
                 ORDER BY vil.id ASC",
            )?;
            let lotes_raw = stmt_l
                .query_map(rusqlite::params![venta_id, pid], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let mut lotes_unicos = Vec::new();
            for lt in lotes_raw {
                let limpio = lt.trim();
                if !limpio.is_empty() && !lotes_unicos.iter().any(|x: &String| x == limpio) {
                    lotes_unicos.push(limpio.to_string());
                }
            }
            let l = lotes_unicos.join(", ");
            let mut stmt_s = conn.prepare(
                "SELECT serie FROM producto_series WHERE venta_id = ?1 AND producto_id = ?2 ORDER BY id ASC",
            )?;
            let s_vec = stmt_s
                .query_map(rusqlite::params![venta_id, pid], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            (l, s_vec)
        } else {
            (String::new(), Vec::new())
        };

        let base_linea = if subtotal_centavos > 0 {
            let prop = i128::from(total_centavos) * i128::from(total_linea);
            let red = crate::core::dinero::div_redondear_half_up_i128(
                prop,
                i128::from(subtotal_centavos),
            )?;
            i64::try_from(red).unwrap_or(total_linea)
        } else {
            total_linea
        };
        let iva_linea = calcular_iva_incluido(Centavos(base_linea), PuntosBase(iva_bps))?.0;
        let neto_linea = base_linea.saturating_sub(iva_linea);
        let entry = agrupado_iva.entry(iva_bps).or_insert((0, 0));
        entry.0 = entry.0.saturating_add(neto_linea);
        entry.1 = entry.1.saturating_add(iva_linea);

        items.push(ItemComprobante {
            sku,
            nombre,
            variante,
            unidad,
            cantidad_milli: qty,
            precio_unit_centavos: precio_u,
            total_linea_centavos: total_linea,
            alicuota_iva_bps: iva_bps,
            lote,
            series,
            nota: nota_it,
        });
    }

    let desglose_iva = agrupado_iva
        .into_iter()
        .map(|(bps, (base, iva))| DesgloseIvaItem {
            alicuota_bps: bps,
            etiqueta: etiqueta_alicuota(bps),
            base_imponible_centavos: base,
            iva_centavos: iva,
        })
        .collect();

    let mut stmt_p = conn.prepare(
        "SELECT vp.id, vp.medio_pago_codigo, COALESCE(mp.nombre, vp.medio_pago_codigo),
                vp.monto_centavos, vp.cuotas, vp.referencia
         FROM venta_pagos vp
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE vp.venta_id = ?1
         ORDER BY vp.id ASC",
    )?;
    let pagos = stmt_p
        .query_map([venta_id], |r| {
            Ok(VentaPagoDetalle {
                id: r.get(0)?,
                medio_pago_codigo: r.get(1)?,
                medio_pago_nombre: r.get(2)?,
                monto_centavos: r.get(3)?,
                cuotas: r.get(4)?,
                referencia: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Verificar si existe comprobante fiscal REAL emitido con CAE en cola_arca
    type FilaArca = (i64, i64, Option<i64>, String, String, String);
    let fiscal_opt: Option<FilaArca> = conn
        .query_row(
            "SELECT tipo_comprobante, punto_venta, numero_comprobante, cae, cae_vencimiento, qr_payload
             FROM cola_arca
             WHERE venta_id = ?1 AND devolucion_id IS NULL AND estado = 'emitido' AND TRIM(cae) <> ''
             ORDER BY id DESC LIMIT 1",
            [venta_id],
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

    let (es_fiscal, tipo, numero_formateado, leyenda_fiscal, cae, cae_vencimiento, qr_url) =
        if let Some((tipo_a, pto, nro, cae_val, vto, qr)) = fiscal_opt {
            let cod = codigo_comprobante(tipo_a);
            let num = format!("{pto:04}-{:08}", nro.unwrap_or(venta_id));
            (
                true,
                cod.to_string(),
                num,
                format!("Comprobante Electrónico Autorizado ARCA — Tipo {cod}"),
                Some(cae_val),
                if vto.trim().is_empty() {
                    None
                } else {
                    Some(vto)
                },
                if qr.trim().is_empty() { None } else { Some(qr) },
            )
        } else {
            (
                false,
                "X".to_string(),
                format!("X-{venta_id:08}"),
                "DOCUMENTO NO VÁLIDO COMO FACTURA (RG 1415)".to_string(),
                None,
                None,
                None,
            )
        };

    let (titulo_rg5614, leyenda_iva_rg5614) = if es_fiscal && tipo == "B" && iva_total_centavos > 0
    {
        (
            "Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)".to_string(),
            format!(
                "IVA Contenido: {} | Otros Impuestos Nacionales Indirectos: {}",
                formatear_centavos_es(Centavos(iva_total_centavos), "$"),
                formatear_centavos_es(Centavos(0), "$")
            ),
        )
    } else if !es_fiscal && iva_total_centavos > 0 && p.condicion_iva == "responsable_inscripto" {
        (
            String::new(),
            format!(
                "Referencia informativa IVA contenido: {}",
                formatear_centavos_es(Centavos(iva_total_centavos), "$")
            ),
        )
    } else {
        (String::new(), String::new())
    };

    Ok(ComprobanteVenta {
        venta_id,
        tipo,
        numero_formateado,
        fecha,
        es_fiscal,
        leyenda_fiscal,
        leyenda_iva_rg5614,
        titulo_rg5614,
        otros_impuestos_indirectos_centavos: 0,
        emisor: EmisorComprobante {
            nombre_comercio: p.nombre_comercio,
            razon_social: p.razon_social,
            cuit: p.cuit,
            condicion_iva: p.condicion_iva,
            ingresos_brutos: p.ingresos_brutos,
            inicio_actividades: p.inicio_actividades,
            direccion: p.direccion,
            telefono: p.telefono,
            email: p.email,
            encabezado_ticket: p.encabezado_ticket,
            pie_ticket: p.pie_ticket,
            politica_cambio: p.politica_cambio,
            ancho_ticket: p.ancho_ticket,
        },
        cliente,
        vendedor_nombre,
        items,
        subtotal_centavos,
        descuento_bps: u32::try_from(descuento_bps).unwrap_or(0),
        descuento_centavos,
        ajuste_pago_etiqueta,
        ajuste_pago_centavos,
        redondeo_centavos,
        desglose_iva,
        iva_total_centavos,
        total_centavos,
        pagos,
        abonado_centavos,
        vuelto_centavos,
        nota,
        anulada: anulada_int != 0,
        cae,
        cae_vencimiento,
        qr_geometria: if es_fiscal {
            qr_url
                .as_deref()
                .and_then(|u| qr_matriz::generar_qr_svg_geometria(u).ok())
        } else {
            None
        },
        qr_url,
    })
}

/// Convierte un [`ComprobanteVenta`] en [`DatosTicket`] ESC/POS (venta normal o **Ticket de cambio sin precios**).
#[must_use]
pub fn datos_ticket_desde_comprobante(cmp: &ComprobanteVenta, es_cambio: bool) -> DatosTicket {
    let mut sub_lineas = Vec::new();
    if !cmp.emisor.razon_social.trim().is_empty() {
        sub_lineas.push(cmp.emisor.razon_social.trim().to_string());
    }
    if !cmp.emisor.cuit.trim().is_empty() {
        sub_lineas.push(format!("CUIT: {}", cmp.emisor.cuit.trim()));
    }
    if !cmp.emisor.direccion.trim().is_empty() {
        sub_lineas.push(cmp.emisor.direccion.trim().to_string());
    }
    sub_lineas.push(if es_cambio {
        "TICKET DE CAMBIO — SIN PRECIOS".to_string()
    } else {
        cmp.leyenda_fiscal.clone()
    });

    let items = cmp
        .items
        .iter()
        .map(|it| {
            let mut nombre = it.nombre.clone();
            if !it.variante.trim().is_empty() {
                nombre.push_str(&format!(" ({})", it.variante.trim()));
            }
            if !it.series.is_empty() {
                nombre.push_str(&format!(" [S/N: {}]", it.series.join(", ")));
            }
            let qty = format!(
                "{} {}",
                formatear_milesimas_es(Milesimas(it.cantidad_milli)),
                it.unidad
            );
            LineaTicket {
                nombre,
                cantidad_texto: qty,
                total_texto: if es_cambio {
                    String::new()
                } else {
                    formatear_centavos_es(Centavos(it.total_linea_centavos), "$")
                },
            }
        })
        .collect();

    let (total_texto, pagos, vuelto_texto, qr_contenido) = if es_cambio {
        (String::new(), Vec::new(), None, None)
    } else {
        let p_vec = cmp
            .pagos
            .iter()
            .map(|p| {
                let mut etq = p.medio_pago_nombre.clone();
                if p.cuotas > 1 {
                    etq.push_str(&format!(" ({}x)", p.cuotas));
                }
                (etq, formatear_centavos_es(Centavos(p.monto_centavos), "$"))
            })
            .collect();
        let v_opt = if cmp.vuelto_centavos > 0 {
            Some(formatear_centavos_es(Centavos(cmp.vuelto_centavos), "$"))
        } else {
            None
        };
        (
            formatear_centavos_es(Centavos(cmp.total_centavos), "$"),
            p_vec,
            v_opt,
            if cmp.es_fiscal {
                cmp.qr_url.clone()
            } else {
                None
            },
        )
    };

    let mut pie_partes = Vec::new();
    if !es_cambio && !cmp.leyenda_iva_rg5614.trim().is_empty() {
        if !cmp.titulo_rg5614.trim().is_empty() {
            pie_partes.push(cmp.titulo_rg5614.trim().to_string());
        }
        pie_partes.push(cmp.leyenda_iva_rg5614.trim().to_string());
    }
    if !es_cambio {
        if let Some(ref cae) = cmp.cae {
            pie_partes.push(format!(
                "CAE: {cae}  Vto: {}",
                cmp.cae_vencimiento.as_deref().unwrap_or("-")
            ));
        }
    }
    if es_cambio && !cmp.emisor.politica_cambio.trim().is_empty() {
        pie_partes.push(cmp.emisor.politica_cambio.trim().to_string());
    } else if !cmp.emisor.pie_ticket.trim().is_empty() {
        pie_partes.push(cmp.emisor.pie_ticket.trim().to_string());
    }

    DatosTicket {
        comercio: cmp.emisor.nombre_comercio.clone(),
        subtitulo: sub_lineas.join("\n"),
        numero: format!("{} {}", cmp.tipo, cmp.numero_formateado),
        fecha: cmp.fecha.clone(),
        cliente: cmp.cliente.nombre.clone(),
        items,
        total_texto,
        pagos,
        vuelto_texto,
        qr_contenido,
        pie: pie_partes.join("\n"),
    }
}

/// Construye un [`DatosTicket`] ESC/POS para el cierre de caja (Reporte Z).
#[must_use]
pub fn datos_ticket_reporte_z(nombre_comercio: &str, cuit: &str, turno: &TurnoCaja) -> DatosTicket {
    let mut sub = vec!["REPORTE Z — CIERRE DE CAJA".to_string()];
    if !cuit.trim().is_empty() {
        sub.push(format!("CUIT: {}", cuit.trim()));
    }
    let mut items = vec![
        LineaTicket {
            nombre: "Fondo inicial".to_string(),
            cantidad_texto: String::new(),
            total_texto: formatear_centavos_es(Centavos(turno.fondo_inicial_centavos), "$"),
        },
        LineaTicket {
            nombre: "Ventas válidas / anuladas".to_string(),
            cantidad_texto: format!(
                "{} / {}",
                turno.totales.cantidad_ventas, turno.totales.cantidad_anuladas
            ),
            total_texto: String::new(),
        },
    ];
    for pm in &turno.totales.por_medio {
        if let Some(m) = pm.monto_centavos {
            items.push(LineaTicket {
                nombre: pm.medio_nombre.clone(),
                cantidad_texto: pm
                    .cantidad_pagos
                    .map(|c| format!("{c} op."))
                    .unwrap_or_default(),
                total_texto: formatear_centavos_es(Centavos(m), "$"),
            });
        }
    }
    if let Some(dev_ef) = turno.totales.devoluciones_efectivo_centavos {
        if dev_ef > 0 {
            items.push(LineaTicket {
                nombre: "Devoluciones en efectivo (incl. en egresos)".to_string(),
                cantidad_texto: String::new(),
                total_texto: formatear_centavos_es(Centavos(dev_ef), "$"),
            });
        }
    }
    let mut pagos = Vec::new();
    if let Some(esp) = turno.esperado_centavos {
        pagos.push((
            "Esperado en caja".to_string(),
            formatear_centavos_es(Centavos(esp), "$"),
        ));
    }
    pagos.push((
        "Contado en caja".to_string(),
        formatear_centavos_es(Centavos(turno.contado_centavos), "$"),
    ));
    if let Some(dif) = turno.diferencia_centavos {
        pagos.push((
            "Diferencia".to_string(),
            formatear_centavos_es(Centavos(dif), "$"),
        ));
    }
    DatosTicket {
        comercio: nombre_comercio.to_string(),
        subtitulo: sub.join("\n"),
        numero: format!("Turno #{}", turno.id),
        fecha: turno
            .cerrado_en
            .clone()
            .unwrap_or_else(|| turno.abierto_en.clone()),
        cliente: if turno.usuario_nombre.trim().is_empty() {
            String::new()
        } else {
            format!("Cajero: {}", turno.usuario_nombre.trim())
        },
        items,
        total_texto: formatear_centavos_es(Centavos(turno.contado_centavos), "$"),
        pagos,
        vuelto_texto: None,
        qr_contenido: None,
        pie: if turno.abierto {
            "Turno abierto — Arqueo parcial".to_string()
        } else {
            "Cierre registrado de forma inmutable.".to_string()
        },
    }
}
