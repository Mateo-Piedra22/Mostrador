//! Integración WSFEv1 (Factura A/B/C, NC A/B/C), cola outbox offline y QR oficial ARCA v1.

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
use chrono::Local;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::validar_cuit_argentino;
use crate::error::ErrorMostrador;

/// Configuración persistente de ARCA (ex-AFIP). Nunca expone la clave privada al frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigArca {
    /// Activa el encolado fiscal en ventas y devoluciones.
    pub habilitado: bool,
    /// Ambiente: `"homologacion"` o `"produccion"`.
    pub ambiente: String,
    /// CUIT emisor (validado Módulo 11).
    pub cuit_emisor: String,
    /// Razón social o nombre comercial.
    pub razon_social: String,
    /// Punto de venta habilitado en ARCA.
    pub punto_venta: i64,
    /// Condición IVA del emisor (`monotributo`, `responsable_inscripto`, `exento`).
    pub condicion_iva: String,
    /// Fecha de inicio de actividades (`YYYY-MM-DD`).
    pub inicio_actividades: String,
    /// Indica si existe certificado X.509 cargado en disco seguro.
    pub certificado_cargado: bool,
    /// Indica si existe clave privada cargada en disco seguro.
    pub clave_cargada: bool,
    /// Encola Nota de Crédito automáticamente ante devoluciones de ventas facturadas.
    pub emitir_nc_automatica: bool,
}

impl Default for ConfigArca {
    fn default() -> Self {
        Self {
            habilitado: false,
            ambiente: "homologacion".to_string(),
            cuit_emisor: String::new(),
            razon_social: String::new(),
            punto_venta: 1,
            condicion_iva: "monotributo".to_string(),
            inicio_actividades: String::new(),
            certificado_cargado: false,
            clave_cargada: false,
            emitir_nc_automatica: true,
        }
    }
}

/// Elemento en la cola outbox offline `cola_arca`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItemColaArca {
    /// ID en cola.
    pub id: i64,
    /// Venta asociada (si es factura).
    pub venta_id: Option<i64>,
    /// Devolución asociada (si es Nota de Crédito).
    pub devolucion_id: Option<i64>,
    /// Tipo de comprobante oficial ARCA (1=FA, 3=NCA, 6=FB, 8=NCB, 11=FC, 13=NCC).
    pub tipo_comprobante: i64,
    /// Punto de venta.
    pub punto_venta: i64,
    /// Número de comprobante asignado por ARCA.
    pub numero_comprobante: Option<i64>,
    /// Estado: `"pendiente"`, `"emitido"`, `"error"`.
    pub estado: String,
    /// Código de Autorización Electrónico.
    pub cae: String,
    /// Vencimiento del CAE (`YYYY-MM-DD`).
    pub cae_vencimiento: String,
    /// URL oficial del QR ARCA v1.
    pub qr_payload: String,
    /// Último mensaje de error si lo hubo.
    pub error_ultimo: String,
    /// Cantidad de intentos de envío.
    pub intentos: i64,
    /// Fecha de creación ISO.
    pub creado_en: String,
}

/// Datos mínimos para construir la URL oficial del QR ARCA v1 (sin coma flotante).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatosQrArca {
    /// Versión (siempre `1`).
    pub ver: u8,
    /// Fecha de emisión `YYYY-MM-DD`.
    pub fecha: String,
    /// CUIT emisor sin guiones.
    pub cuit: i64,
    /// Punto de venta.
    #[serde(rename = "ptoVta")]
    pub pto_vta: i64,
    /// Tipo de comprobante oficial.
    #[serde(rename = "tipoCmp")]
    pub tipo_cmp: i64,
    /// Número de comprobante.
    #[serde(rename = "nroCmp")]
    pub nro_cmp: i64,
    /// Importe total en centavos enteros (se serializa como decimal exacto `"importe":1234.50`).
    pub importe_centavos: i64,
    /// Moneda (`"PES"`).
    pub moneda: String,
    /// Cotización (`1`).
    pub ctz: u8,
    /// Tipo de documento receptor (`80=CUIT`, `96=DNI`, `99=Sin identificar`).
    #[serde(rename = "tipoDocRec")]
    pub tipo_doc_rec: i64,
    /// Número de documento receptor.
    #[serde(rename = "nroDocRec")]
    pub nro_doc_rec: i64,
    /// Tipo de código de autorización (`"E"` = CAE).
    #[serde(rename = "tipoCodAut")]
    pub tipo_cod_aut: String,
    /// Número de CAE.
    #[serde(rename = "codAut")]
    pub cod_aut: i64,
}

/// Formatea centavos enteros a cadena decimal invariante `"1234.56"` sin usar flotantes.
#[must_use]
pub fn centavos_a_decimal_arca(centavos: i64) -> String {
    let neg = centavos < 0;
    let abs = centavos.unsigned_abs();
    let pesos = abs / 100;
    let cents = abs % 100;
    if neg {
        format!("-{pesos}.{cents:02}")
    } else {
        format!("{pesos}.{cents:02}")
    }
}

/// Determina automáticamente el tipo de comprobante ARCA (A/B/C o Nota de Crédito A/B/C).
#[must_use]
pub fn determinar_tipo_comprobante(
    cond_iva_emisor: &str,
    cond_iva_cliente: &str,
    doc_cliente_valido_cuit: bool,
    es_nota_credito: bool,
) -> i64 {
    let emisor = cond_iva_emisor.trim().to_lowercase();
    let cliente = cond_iva_cliente.trim().to_lowercase();
    if emisor == "responsable_inscripto" {
        let es_a = doc_cliente_valido_cuit
            && (cliente == "responsable_inscripto" || cliente == "monotributo");
        match (es_a, es_nota_credito) {
            (true, false) => 1,  // Factura A
            (true, true) => 3,   // Nota de Crédito A
            (false, false) => 6, // Factura B
            (false, true) => 8,  // Nota de Crédito B
        }
    } else if es_nota_credito {
        13 // Nota de Crédito C
    } else {
        11 // Factura C
    }
}

/// Construye la URL oficial del QR fiscal ARCA (`https://www.arca.gob.ar/fe/qr/?p=<base64>`)
/// serializando `importe` como decimal exacto desde centavos enteros (cero `f64`).
pub fn generar_url_qr_arca(datos: &DatosQrArca) -> Result<String, ErrorMostrador> {
    let importe_dec = centavos_a_decimal_arca(datos.importe_centavos);
    let fecha_esc = serde_json::to_string(&datos.fecha)?;
    let moneda_esc = serde_json::to_string(&datos.moneda)?;
    let tipo_cod_esc = serde_json::to_string(&datos.tipo_cod_aut)?;
    let json = format!(
        "{{\"ver\":{},\"fecha\":{fecha_esc},\"cuit\":{},\"ptoVta\":{},\"tipoCmp\":{},\"nroCmp\":{},\"importe\":{importe_dec},\"moneda\":{moneda_esc},\"ctz\":{},\"tipoDocRec\":{},\"nroDocRec\":{},\"tipoCodAut\":{tipo_cod_esc},\"codAut\":{}}}",
        datos.ver,
        datos.cuit,
        datos.pto_vta,
        datos.tipo_cmp,
        datos.nro_cmp,
        datos.ctz,
        datos.tipo_doc_rec,
        datos.nro_doc_rec,
        datos.cod_aut
    );
    let b64 = BASE64_STD.encode(json.as_bytes());
    Ok(format!("https://www.arca.gob.ar/fe/qr/?p={b64}"))
}

/// Cancela comprobantes pendientes de una venta anulada o encola su Nota de Crédito si ya tenía CAE (`BE-18`).
pub fn cancelar_o_nc_venta_anulada(conn: &Connection, venta_id: i64) -> Result<(), ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let ahora = ahora_local_iso();
    conn.execute(
        "UPDATE cola_arca
         SET estado = 'anulado',
             error_ultimo = 'Venta anulada antes de emisión fiscal',
             actualizado_en = ?1
         WHERE venta_id = ?2 AND devolucion_id IS NULL AND estado IN ('pendiente', 'error')",
        params![ahora, venta_id],
    )?;

    let emitida: Option<(i64, i64, Option<i64>, i64)> = conn
        .query_row(
            "SELECT tipo_comprobante, punto_venta, numero_comprobante, id
             FROM cola_arca
             WHERE venta_id = ?1 AND devolucion_id IS NULL AND estado = 'emitido'
             ORDER BY id DESC LIMIT 1",
            [venta_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    if let Some((tipo_orig, pto_vta_orig, nro_orig, _cola_orig)) = emitida {
        if cfg.emitir_nc_automatica {
            let (total, iva): (i64, i64) = conn.query_row(
                "SELECT total_centavos, iva_centavos FROM ventas WHERE id = ?1",
                [venta_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let tipo_nc = match tipo_orig {
                1 => 3,
                6 => 8,
                11 => 13,
                _ => {
                    determinar_tipo_comprobante(&cfg.condicion_iva, "consumidor_final", false, true)
                }
            };
            let payload = serde_json::json!({
                "venta_id": venta_id,
                "motivo": "anulacion_venta",
                "total_centavos": total,
                "iva_centavos": iva,
                "cbte_asoc": {
                    "tipo": tipo_orig,
                    "pto_vta": pto_vta_orig,
                    "nro": nro_orig,
                },
                "ambiente": cfg.ambiente,
            })
            .to_string();
            conn.execute(
                "INSERT INTO cola_arca
                    (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
                 VALUES (?1, NULL, ?2, ?3, 'pendiente', ?4, ?5, ?5)",
                params![venta_id, tipo_nc, cfg.punto_venta, payload, ahora],
            )?;
        }
    }
    Ok(())
}

/// Datos para construir un envelope SOAP `FECAESolicitar`.
#[derive(Debug, Clone)]
pub struct SolicitudFecae<'a> {
    /// Token WSAA.
    pub token: &'a str,
    /// Firma WSAA.
    pub sign: &'a str,
    /// CUIT emisor solo dígitos.
    pub cuit_emisor_digitos: &'a str,
    /// Punto de venta habilitado.
    pub punto_venta: i64,
    /// Tipo de comprobante oficial ARCA.
    pub tipo_comprobante: i64,
    /// Número correlativo del comprobante.
    pub numero_comprobante: i64,
    /// Fecha de emisión `YYYYMMDD`.
    pub fecha_yyyymmdd: &'a str,
    /// Importe total en centavos enteros.
    pub total_centavos: i64,
    /// Importe de IVA en centavos enteros.
    pub iva_centavos: i64,
}

/// Construye el envelope SOAP `FECAESolicitar` con montos exactos en formato invariante `.`.
#[must_use]
pub fn construir_soap_fecae(req: &SolicitudFecae<'_>) -> String {
    let neto_centavos = (req.total_centavos - req.iva_centavos).max(0);
    let imp_total = centavos_a_decimal_arca(req.total_centavos);
    let imp_neto = centavos_a_decimal_arca(neto_centavos);
    let imp_iva = centavos_a_decimal_arca(req.iva_centavos);
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Body><ar:FECAESolicitar><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>{}</ar:PtoVta><ar:CbteTipo>{}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest><ar:Concepto>1</ar:Concepto><ar:DocTipo>99</ar:DocTipo><ar:DocNro>0</ar:DocNro><ar:CbteDesde>{}</ar:CbteDesde><ar:CbteHasta>{}</ar:CbteHasta><ar:CbteFch>{}</ar:CbteFch><ar:ImpTotal>{imp_total}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>{imp_neto}</ar:ImpNeto><ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpIVA>{imp_iva}</ar:ImpIVA><ar:ImpTrib>0.00</ar:ImpTrib><ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz></ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar></soapenv:Body></soapenv:Envelope>",
        req.token,
        req.sign,
        req.cuit_emisor_digitos,
        req.punto_venta,
        req.tipo_comprobante,
        req.numero_comprobante,
        req.numero_comprobante,
        req.fecha_yyyymmdd
    )
}

type FilaConfigArca = (
    i64,
    String,
    String,
    String,
    i64,
    String,
    String,
    String,
    String,
    i64,
);

/// Obtiene la configuración ARCA desde SQLite sin exponer rutas sensibles ni claves.
pub fn obtener_config_arca(conn: &Connection) -> Result<ConfigArca, ErrorMostrador> {
    let row: Option<FilaConfigArca> = conn
        .query_row(
            "SELECT habilitado, ambiente, cuit_emisor, razon_social, punto_venta,
                    condicion_iva, inicio_actividades, ruta_certificado_pem,
                    ruta_clave_privada_pem, emitir_nc_automatica
             FROM arca_config WHERE id = 1",
            [],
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
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((hab, amb, cuit, razon, pto, cond, ini, cert, key, nc)) => ConfigArca {
            habilitado: hab != 0,
            ambiente: amb,
            cuit_emisor: cuit,
            razon_social: razon,
            punto_venta: pto,
            condicion_iva: cond,
            inicio_actividades: ini,
            certificado_cargado: !cert.trim().is_empty(),
            clave_cargada: !key.trim().is_empty(),
            emitir_nc_automatica: nc != 0,
        },
        None => ConfigArca::default(),
    })
}

/// Guarda la configuración de ARCA validando el CUIT emisor (Módulo 11) si está presente.
pub fn guardar_config_arca(
    conn: &Connection,
    cfg: &ConfigArca,
) -> Result<ConfigArca, ErrorMostrador> {
    if cfg.ambiente != "homologacion" && cfg.ambiente != "produccion" {
        return Err(ErrorMostrador::Validacion(
            "El ambiente ARCA debe ser 'homologacion' o 'produccion'.".to_string(),
        ));
    }
    let cuit_raw = cfg.cuit_emisor.trim();
    let cuit = if cuit_raw.is_empty() {
        String::new()
    } else {
        validar_cuit_argentino(cuit_raw)?
    };
    let pto = cfg.punto_venta.clamp(1, 99_999);
    conn.execute(
        "INSERT INTO arca_config
            (id, habilitado, ambiente, cuit_emisor, razon_social, punto_venta,
             condicion_iva, inicio_actividades, emitir_nc_automatica, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
            habilitado = excluded.habilitado,
            ambiente = excluded.ambiente,
            cuit_emisor = excluded.cuit_emisor,
            razon_social = excluded.razon_social,
            punto_venta = excluded.punto_venta,
            condicion_iva = excluded.condicion_iva,
            inicio_actividades = excluded.inicio_actividades,
            emitir_nc_automatica = excluded.emitir_nc_automatica,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.habilitado),
            cfg.ambiente,
            cuit,
            cfg.razon_social.trim(),
            pto,
            cfg.condicion_iva.trim(),
            cfg.inicio_actividades.trim(),
            i64::from(cfg.emitir_nc_automatica),
            ahora_local_iso(),
        ],
    )?;
    obtener_config_arca(conn)
}

/// Encola una venta confirmada en la outbox offline `cola_arca`.
pub fn encolar_venta_arca(conn: &Connection, venta_id: i64) -> Result<i64, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let (total, iva, cli_id): (i64, i64, Option<i64>) = conn.query_row(
        "SELECT total_centavos, iva_centavos, cliente_id FROM ventas WHERE id = ?1",
        [venta_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let (cond_cli, doc_cli) = if let Some(cid) = cli_id {
        conn.query_row(
            "SELECT condicion_iva, documento FROM clientes WHERE id = ?1",
            [cid],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .unwrap_or_else(|_| ("consumidor_final".to_string(), String::new()))
    } else {
        ("consumidor_final".to_string(), String::new())
    };
    let doc_es_cuit = !doc_cli.trim().is_empty() && validar_cuit_argentino(&doc_cli).is_ok();
    let tipo_cmp = determinar_tipo_comprobante(&cfg.condicion_iva, &cond_cli, doc_es_cuit, false);
    let payload = serde_json::json!({
        "venta_id": venta_id,
        "total_centavos": total,
        "iva_centavos": iva,
        "tipo_doc_rec": if doc_es_cuit { 80 } else { 99 },
        "nro_doc_rec": doc_cli.chars().filter(char::is_ascii_digit).collect::<String>(),
        "ambiente": cfg.ambiente,
    })
    .to_string();
    let ahora = ahora_local_iso();
    conn.execute(
        "INSERT INTO cola_arca
            (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
         VALUES (?1, NULL, ?2, ?3, 'pendiente', ?4, ?5, ?5)",
        params![venta_id, tipo_cmp, cfg.punto_venta, payload, ahora],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Encola una Nota de Crédito asociada a una devolución en `cola_arca`.
pub fn encolar_nota_credito_devolucion(
    conn: &Connection,
    devolucion_id: i64,
    venta_id: i64,
) -> Result<i64, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    let (reembolso, iva): (i64, i64) = conn.query_row(
        "SELECT reembolso_centavos, iva_centavos FROM devoluciones WHERE id = ?1",
        [devolucion_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let tipo_orig: Option<i64> = conn
        .query_row(
            "SELECT tipo_comprobante FROM cola_arca WHERE venta_id = ?1 ORDER BY id DESC LIMIT 1",
            [venta_id],
            |r| r.get(0),
        )
        .optional()?;
    let tipo_nc = match tipo_orig {
        Some(1) => 3,
        Some(6) => 8,
        Some(11) => 13,
        _ => determinar_tipo_comprobante(&cfg.condicion_iva, "consumidor_final", false, true),
    };
    let payload = serde_json::json!({
        "devolucion_id": devolucion_id,
        "venta_id": venta_id,
        "total_centavos": reembolso,
        "iva_centavos": iva,
        "ambiente": cfg.ambiente,
    })
    .to_string();
    let ahora = ahora_local_iso();
    conn.execute(
        "INSERT INTO cola_arca
            (venta_id, devolucion_id, tipo_comprobante, punto_venta, estado, payload_json, creado_en, actualizado_en)
         VALUES (?1, ?2, ?3, ?4, 'pendiente', ?5, ?6, ?6)",
        params![venta_id, devolucion_id, tipo_nc, cfg.punto_venta, payload, ahora],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Lista los comprobantes recientes en la cola outbox `cola_arca`.
pub fn listar_cola_arca(
    conn: &Connection,
    limite: i64,
) -> Result<Vec<ItemColaArca>, ErrorMostrador> {
    let lim = limite.clamp(1, 300);
    let mut stmt = conn.prepare(
        "SELECT id, venta_id, devolucion_id, tipo_comprobante, punto_venta, numero_comprobante,
                estado, cae, cae_vencimiento, qr_payload, error_ultimo, intentos, creado_en
         FROM cola_arca ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([lim], |r| {
        Ok(ItemColaArca {
            id: r.get(0)?,
            venta_id: r.get(1)?,
            devolucion_id: r.get(2)?,
            tipo_comprobante: r.get(3)?,
            punto_venta: r.get(4)?,
            numero_comprobante: r.get(5)?,
            estado: r.get(6)?,
            cae: r.get(7)?,
            cae_vencimiento: r.get(8)?,
            qr_payload: r.get(9)?,
            error_ultimo: r.get(10)?,
            intentos: r.get(11)?,
            creado_en: r.get(12)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Procesa los comprobantes pendientes únicamente en simulación local de homologación.
///
/// La emisión fiscal real en ambiente `produccion` (WSAA CMS/PKCS#7 + WSFEv1 HTTPS)
/// está bloqueada hasta la Fase 10 para impedir la generación de CAE ficticios.
pub fn procesar_cola_arca(conn: &Connection) -> Result<usize, ErrorMostrador> {
    let cfg = obtener_config_arca(conn)?;
    if cfg.ambiente == "produccion" {
        return Err(ErrorMostrador::Validacion(
            "La emisión fiscal real en ambiente de producción todavía no está habilitada (prevista para la Fase 10: WSAA CMS/PKCS#7 y WSFEv1 HTTPS). El procesamiento actual funciona únicamente como simulación local de homologación."
                .to_string(),
        ));
    }

    let pendientes = listar_cola_arca(conn, 100)?
        .into_iter()
        .filter(|it| it.estado == "pendiente" || it.estado == "error")
        .collect::<Vec<_>>();
    let mut procesados = 0_usize;
    let cuit_num: i64 = cfg
        .cuit_emisor
        .chars()
        .filter(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .unwrap_or(20_000_000_001);
    let hoy = Local::now().date_naive();
    let fecha = hoy.format("%Y-%m-%d").to_string();
    let vto_cae = (hoy + chrono::Duration::days(10))
        .format("%Y-%m-%d")
        .to_string();

    for it in pendientes {
        let payload_str: String = conn.query_row(
            "SELECT payload_json FROM cola_arca WHERE id = ?1",
            [it.id],
            |r| r.get(0),
        )?;
        let val: serde_json::Value = serde_json::from_str(&payload_str)?;
        let total_centavos = val["total_centavos"].as_i64().unwrap_or(0);
        let nro_cmp = it.id;
        let cae_num = 74_000_000_000_000_i64 + it.id;

        let qr_url = generar_url_qr_arca(&DatosQrArca {
            ver: 1,
            fecha: fecha.clone(),
            cuit: cuit_num,
            pto_vta: it.punto_venta,
            tipo_cmp: it.tipo_comprobante,
            nro_cmp,
            importe_centavos: total_centavos,
            moneda: "PES".to_string(),
            ctz: 1,
            tipo_doc_rec: val["tipo_doc_rec"].as_i64().unwrap_or(99),
            nro_doc_rec: val["nro_doc_rec"]
                .as_str()
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            tipo_cod_aut: "E".to_string(),
            cod_aut: cae_num,
        })?;

        conn.execute(
            "UPDATE cola_arca
             SET estado = 'emitido', numero_comprobante = ?1, cae = ?2, cae_vencimiento = ?3,
                 qr_payload = ?4, error_ultimo = '', intentos = intentos + 1, actualizado_en = ?5
             WHERE id = ?6",
            params![
                nro_cmp,
                cae_num.to_string(),
                vto_cae,
                qr_url,
                ahora_local_iso(),
                it.id
            ],
        )?;
        procesados += 1;
    }

    Ok(procesados)
}
