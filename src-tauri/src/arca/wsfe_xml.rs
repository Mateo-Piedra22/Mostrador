//! Construcción, parseo y utilidades XML/WSFEv1 (comprobantes, alícuotas, CAE, QR).

use super::*;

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

/// Mapea una alícuota en basis points al código oficial de tabla `AlicIva` de ARCA.
///
/// Rechaza explícitamente alícuotas desconocidas en lugar de asumir 21% (`M1`).
pub fn codigo_alicuota_arca(bps: i64) -> Result<i64, ErrorMostrador> {
    match bps {
        0 => Ok(3),
        250 => Ok(9),
        500 => Ok(8),
        1050 => Ok(4),
        2100 => Ok(5),
        2700 => Ok(6),
        otro => Err(ErrorMostrador::Validacion(format!(
            "Alícuota IVA de {otro} bps no soportada por la tabla oficial de ARCA (AlicIva)."
        ))),
    }
}

/// Tope legal RG 5700/2025 para emitir a Consumidor Final sin identificar (`$10.000.000`).
pub const TOPE_CONSUMIDOR_FINAL_SIN_ID_CENTAVOS: i64 = 1_000_000_000;

/// Mapea la condición frente al IVA del receptor al identificador oficial RG 5616 (`CondicionIVAReceptorId`).
/// Rechaza valores desconocidos en lugar de hacer fallback silencioso a Consumidor Final (`BED-016`).
pub fn condicion_iva_receptor_id(cond_iva: &str) -> Result<i64, ErrorMostrador> {
    match cond_iva.trim().to_ascii_lowercase().as_str() {
        "responsable_inscripto" | "ri" => Ok(1),
        "exento" | "sujeto_exento" => Ok(4),
        "consumidor_final" | "cf" => Ok(5),
        "monotributo" | "responsable_monotributo" => Ok(6),
        "no_categorizado" => Ok(7),
        "proveedor_exterior" => Ok(8),
        "cliente_exterior" => Ok(9),
        "iva_no_alcanzado" => Ok(15),
        otro => Err(ErrorMostrador::Validacion(format!(
            "Condición frente al IVA del receptor no reconocida ('{otro}') para ARCA RG 5616."
        ))),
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

/// Calcula el próximo delay de backoff exponencial (`1m`, `5m`, `15m`, `1h`, `6h`).
#[must_use]
pub fn backoff_reintento_minutos(intentos: i64) -> i64 {
    match intentos {
        0 | 1 => 1,
        2 => 5,
        3 => 15,
        4 => 60,
        _ => 360,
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

/// Construye el envelope SOAP `FECompUltimoAutorizado`.
#[must_use]
pub fn construir_soap_ultimo_autorizado(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    punto_venta: i64,
    tipo_comprobante: i64,
) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECompUltimoAutorizado><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:PtoVta>{punto_venta}</ar:PtoVta><ar:CbteTipo>{tipo_comprobante}</ar:CbteTipo></ar:FECompUltimoAutorizado></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Construye el envelope SOAP `FECompConsultar` para verificar idempotencia antes de reenviar (`BED-005`).
#[must_use]
pub fn construir_soap_fe_comp_consultar(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    punto_venta: i64,
    tipo_comprobante: i64,
    numero_comprobante: i64,
) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECompConsultar><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:FeCompConsReq><ar:CbteTipo>{tipo_comprobante}</ar:CbteTipo><ar:CbteNro>{numero_comprobante}</ar:CbteNro><ar:PtoVta>{punto_venta}</ar:PtoVta></ar:FeCompConsReq></ar:FECompConsultar></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Resultado estructurado de `FECompConsultar` para distinguir inexistencia real (`602`/`R`)
/// de fallos de transporte, HTTP 5xx, SOAP Fault o respuestas malformadas.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResultadoConsultaArca {
    /// ARCA confirmó que el comprobante ya fue autorizado.
    Aprobado {
        /// Código de autorización electrónico (CAE).
        cae: String,
        /// Vencimiento del CAE (`YYYY-MM-DD`).
        cae_vto: String,
        /// Fecha real del comprobante (`YYYY-MM-DD`) si vino en `<CbteFch>`.
        cbte_fch: Option<String>,
    },
    /// ARCA confirmó explícitamente que el comprobante no existe (`Err 602` o `Resultado = R` sin error de servidor).
    NoExiste,
    /// Respuesta HTTP no exitosa, SOAP Fault, XML inválido u otro error de ARCA: NO reemitir a ciegas.
    Error {
        /// Descripción legible del problema.
        mensaje: String,
    },
}

pub(crate) fn formatear_fecha_arca_yyyymmdd(raw: &str) -> Option<String> {
    let limpio = raw.trim();
    if limpio.len() == 8 && limpio.bytes().all(|b| b.is_ascii_digit()) {
        Some(format!(
            "{}-{}-{}",
            &limpio[0..4],
            &limpio[4..6],
            &limpio[6..8]
        ))
    } else {
        None
    }
}

/// Interpreta una respuesta HTTP/SOAP de `FECompConsultar` con criterio *fail-closed*:
/// solo devuelve [`ResultadoConsultaArca::NoExiste`] ante código `602` o rechazo `R` explícito
/// con HTTP 2xx y XML válido sin `<faultstring>`.
#[must_use]
pub fn interpretar_respuesta_fe_comp_consultar(status: u16, xml: &str) -> ResultadoConsultaArca {
    if status >= 400 {
        let fault = extraer_primer_tag(xml, "faultstring");
        let mensaje = match fault {
            Some(f) => format!("FECompConsultar devolvió HTTP {status} (SOAP Fault): {f}"),
            None => format!("FECompConsultar devolvió HTTP {status}."),
        };
        return ResultadoConsultaArca::Error { mensaje };
    }
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return ResultadoConsultaArca::Error {
            mensaje: format!("Error SOAP de ARCA en FECompConsultar: {fault}"),
        };
    }

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut tag = String::new();
    let mut en_err = false;
    let mut resultado = String::new();
    let mut cae = String::new();
    let mut fch_vto = String::new();
    let mut cbte_fch = String::new();
    let mut err_codes: Vec<String> = Vec::new();
    let mut err_msgs: Vec<String> = Vec::new();
    let mut buf = Vec::new();
    let mut error_xml: Option<String> = None;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == "Err" {
                    en_err = true;
                }
                tag = loc;
            }
            Ok(Event::Text(e)) => {
                let val = e
                    .xml_content(quick_xml::XmlVersion::Implicit1_0)
                    .into_owned();
                if en_err {
                    match tag.as_str() {
                        "Code" => err_codes.push(val.trim().to_string()),
                        "Msg" => err_msgs.push(val.trim().to_string()),
                        _ => {}
                    }
                } else {
                    match tag.as_str() {
                        "Resultado" => resultado = val,
                        "CodAutorizacion" | "CAE" => cae = val,
                        "FchVto" | "CAEFchVto" => fch_vto = val,
                        "CbteFch" => cbte_fch = val,
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == "Err" {
                    en_err = false;
                }
                tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                error_xml = Some(e.to_string());
                break;
            }
            _ => {}
        }
        buf.clear();
    }
    if let Some(err) = error_xml {
        return ResultadoConsultaArca::Error {
            mensaje: format!("XML inválido en respuesta FECompConsultar: {err}"),
        };
    }

    let cae_limpio = cae.trim().to_string();
    if resultado.trim() == "A" && !cae_limpio.is_empty() {
        let vto = formatear_fecha_arca_yyyymmdd(&fch_vto).unwrap_or(fch_vto);
        let fch = formatear_fecha_arca_yyyymmdd(&cbte_fch);
        return ResultadoConsultaArca::Aprobado {
            cae: cae_limpio,
            cae_vto: vto,
            cbte_fch: fch,
        };
    }

    if !err_codes.is_empty() {
        // Código oficial ARCA 602 = "Sin Resultados" (el comprobante realmente no existe).
        if err_codes.iter().all(|c| c == "602") {
            return ResultadoConsultaArca::NoExiste;
        }
        let detalle = err_codes
            .iter()
            .zip(err_msgs.iter().chain(std::iter::repeat(&String::new())))
            .map(|(c, m)| format!("[{c}] {m}").trim().to_string())
            .collect::<Vec<_>>()
            .join("; ");
        return ResultadoConsultaArca::Error {
            mensaje: format!("FECompConsultar devolvió error de ARCA: {detalle}"),
        };
    }

    if resultado.trim() == "R" {
        return ResultadoConsultaArca::NoExiste;
    }

    ResultadoConsultaArca::Error {
        mensaje: "Respuesta ambigua de FECompConsultar (sin CAE, ni código 602, ni resultado R)."
            .to_string(),
    }
}

/// Parsea `FECompConsultarResponse` y devuelve `Some((cae, cae_vto))` si ARCA ya aprobó ese comprobante.
#[must_use]
pub fn parsear_respuesta_fe_comp_consultar(xml: &str) -> Option<(String, String)> {
    match interpretar_respuesta_fe_comp_consultar(200, xml) {
        ResultadoConsultaArca::Aprobado { cae, cae_vto, .. } => Some((cae, cae_vto)),
        _ => None,
    }
}

/// Construye el envelope SOAP `FEParamGetCondicionIvaReceptor` (RG 5616).
#[must_use]
pub fn construir_soap_condiciones_iva_receptor(
    token: &str,
    sign: &str,
    cuit_digitos: &str,
    clase_cmp: Option<&str>,
) -> String {
    let clase_tag = clase_cmp
        .map(|c| format!("<ar:ClaseCmp>{}</ar:ClaseCmp>", escape(c)))
        .unwrap_or_default();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FEParamGetCondicionIvaReceptor><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth>{clase_tag}</ar:FEParamGetCondicionIvaReceptor></soapenv:Body></soapenv:Envelope>",
        escape(token),
        escape(sign),
        escape(cuit_digitos)
    )
}

/// Datos para construir un envelope SOAP `FECAESolicitar` conforme a RG 5616 y RG 5614.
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
    /// Tipo de documento receptor (`80`, `96`, `99`).
    pub doc_tipo: i64,
    /// Número de documento receptor (`0` si `doc_tipo == 99`).
    pub doc_nro: &'a str,
    /// Identificador `CondicionIVAReceptorId` obligatorio (RG 5616).
    pub condicion_iva_receptor_id: i64,
    /// Importe total en centavos enteros.
    pub total_centavos: i64,
    /// Importe de IVA en centavos enteros.
    pub iva_centavos: i64,
    /// Desglose `AlicIva[]` por alícuota (obligatorio en Factura A/B y NC A/B).
    pub alicuotas_iva: Vec<AlicuotaIvaWsfe>,
    /// Comprobantes asociados (obligatorio en NC/ND).
    pub cbtes_asoc: Vec<ComprobanteAsociadoWsfe>,
}

/// Construye el envelope SOAP `FECAESolicitar` completo con `quick-xml` escaping y montos exactos.
#[must_use]
pub fn construir_soap_fecae(req: &SolicitudFecae<'_>) -> String {
    // M1: operaciones exentas de Responsable Inscripto van en `ImpOpEx` (código 3 = 0%),
    // fuera de `ImpNeto` y de `AlicIva[]`; Factura/NC C mantiene ImpNeto = ImpTotal.
    let es_c = matches!(req.tipo_comprobante, 11 | 13);
    let (neto_centavos, iva_centavos, op_ex_centavos) = if !req.alicuotas_iva.is_empty() && !es_c {
        let mut suma_neto = 0_i64;
        let mut suma_iva = 0_i64;
        let mut suma_ex = 0_i64;
        for a in &req.alicuotas_iva {
            if a.id == 3 {
                suma_ex = suma_ex.saturating_add(a.base_imp_centavos);
            } else {
                suma_neto = suma_neto.saturating_add(a.base_imp_centavos);
                suma_iva = suma_iva.saturating_add(a.importe_centavos);
            }
        }
        (suma_neto, suma_iva, suma_ex)
    } else {
        (
            (req.total_centavos - req.iva_centavos).max(0),
            req.iva_centavos,
            0,
        )
    };
    let imp_total = centavos_a_decimal_arca(req.total_centavos);
    let imp_neto = centavos_a_decimal_arca(neto_centavos);
    let imp_iva = centavos_a_decimal_arca(iva_centavos);
    let imp_op_ex = centavos_a_decimal_arca(op_ex_centavos);

    let alic_xml = if !req.alicuotas_iva.is_empty() && !es_c {
        let inner: String = req
            .alicuotas_iva
            .iter()
            .filter(|a| a.id != 3)
            .map(|a| {
                format!(
                    "<ar:AlicIva><ar:Id>{}</ar:Id><ar:BaseImp>{}</ar:BaseImp><ar:Importe>{}</ar:Importe></ar:AlicIva>",
                    a.id,
                    centavos_a_decimal_arca(a.base_imp_centavos),
                    centavos_a_decimal_arca(a.importe_centavos)
                )
            })
            .collect();
        if inner.is_empty() {
            String::new()
        } else {
            format!("<ar:Iva>{inner}</ar:Iva>")
        }
    } else {
        String::new()
    };

    let cbtes_asoc_xml = if !req.cbtes_asoc.is_empty() {
        let inner: String = req
            .cbtes_asoc
            .iter()
            .map(|c| {
                format!(
                    "<ar:CbteAsoc><ar:Tipo>{}</ar:Tipo><ar:PtoVta>{}</ar:PtoVta><ar:Nro>{}</ar:Nro></ar:CbteAsoc>",
                    c.tipo, c.pto_vta, c.nro
                )
            })
            .collect();
        format!("<ar:CbtesAsoc>{inner}</ar:CbtesAsoc>")
    } else {
        String::new()
    };

    // Factura C (11) y NC C (13) informan ImpIVA = 0.00 e ImpNeto = ImpTotal según especificación ARCA
    let (neto_xml, iva_xml) = if matches!(req.tipo_comprobante, 11 | 13) {
        (imp_total.as_str(), "0.00")
    } else {
        (imp_neto.as_str(), imp_iva.as_str())
    };

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\" xmlns:ar=\"http://ar.gov.afip.dif.FEV1/\"><soapenv:Header/><soapenv:Body><ar:FECAESolicitar><ar:Auth><ar:Token>{}</ar:Token><ar:Sign>{}</ar:Sign><ar:Cuit>{}</ar:Cuit></ar:Auth><ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>{}</ar:PtoVta><ar:CbteTipo>{}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest><ar:Concepto>1</ar:Concepto><ar:DocTipo>{}</ar:DocTipo><ar:DocNro>{}</ar:DocNro><ar:CbteDesde>{}</ar:CbteDesde><ar:CbteHasta>{}</ar:CbteHasta><ar:CbteFch>{}</ar:CbteFch><ar:ImpTotal>{imp_total}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>{neto_xml}</ar:ImpNeto><ar:ImpOpEx>{imp_op_ex}</ar:ImpOpEx><ar:ImpIVA>{iva_xml}</ar:ImpIVA><ar:ImpTrib>0.00</ar:ImpTrib><ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>{}</ar:CondicionIVAReceptorId>{cbtes_asoc_xml}{alic_xml}</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar></soapenv:Body></soapenv:Envelope>",
        escape(req.token),
        escape(req.sign),
        escape(req.cuit_emisor_digitos),
        req.punto_venta,
        req.tipo_comprobante,
        req.doc_tipo,
        escape(req.doc_nro),
        req.numero_comprobante,
        req.numero_comprobante,
        escape(req.fecha_yyyymmdd),
        req.condicion_iva_receptor_id
    )
}

/// Respuesta estructurada de `FECAESolicitar`.
#[derive(Debug, Clone)]
pub struct RespuestaFecae {
    /// Resultado (`"A"` aprobado, `"R"` rechazado).
    pub resultado: String,
    /// Número de CAE si fue aprobado.
    pub cae: String,
    /// Vencimiento del CAE (`YYYY-MM-DD`).
    pub cae_vto: String,
    /// Observaciones informativas.
    pub observaciones: Vec<String>,
    /// Errores reportados por ARCA.
    pub errores: Vec<String>,
}

pub(crate) fn resolver_general_ref(e: &quick_xml::events::BytesRef<'_>, dst: &mut String) {
    if let Some(ch) = e.resolve_char_ref().ok().flatten() {
        dst.push(ch);
    } else {
        match e.as_ref() {
            "lt" => dst.push('<'),
            "gt" => dst.push('>'),
            "amp" => dst.push('&'),
            "quot" => dst.push('"'),
            "apos" => dst.push('\''),
            otro => {
                dst.push('&');
                dst.push_str(otro);
                dst.push(';');
            }
        }
    }
}

pub(crate) fn extraer_primer_tag(xml: &str, tag_local: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut dentro = false;
    let mut acum = String::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) if e.local_name().as_ref() == tag_local => {
                dentro = true;
                acum.clear();
            }
            Ok(Event::Text(e)) if dentro => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                acum.push_str(&decoded);
            }
            Ok(Event::GeneralRef(e)) if dentro => resolver_general_ref(&e, &mut acum),
            Ok(Event::CData(e)) if dentro => acum.push_str(e.as_ref()),
            Ok(Event::End(e)) if e.local_name().as_ref() == tag_local => {
                return Some(acum);
            }
            Ok(Event::Eof) | Err(_) => return None,
            _ => {}
        }
        buf.clear();
    }
}

pub(crate) fn extraer_bloques_code_msg(xml: &str, tag_padre: &str) -> Vec<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut en_padre = false;
    let mut tag_actual = String::new();
    let mut code = String::new();
    let mut msg = String::new();
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == tag_padre {
                    en_padre = true;
                    code.clear();
                    msg.clear();
                } else if en_padre {
                    tag_actual = loc;
                }
            }
            Ok(Event::Text(e)) if en_padre => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                if tag_actual == "Code" {
                    code.push_str(&decoded);
                } else if tag_actual == "Msg" {
                    msg.push_str(&decoded);
                }
            }
            Ok(Event::GeneralRef(e)) if en_padre => {
                if tag_actual == "Code" {
                    resolver_general_ref(&e, &mut code);
                } else if tag_actual == "Msg" {
                    resolver_general_ref(&e, &mut msg);
                }
            }
            Ok(Event::End(e)) => {
                let loc = e.local_name();
                if loc.as_ref() == tag_padre {
                    en_padre = false;
                    if !code.is_empty() || !msg.is_empty() {
                        out.push(format!("[{code}] {msg}").trim().to_string());
                    }
                }
                tag_actual.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Parsea `CbteNro` de la respuesta SOAP `FECompUltimoAutorizado`.
pub fn parsear_ultimo_autorizado(xml: &str) -> Result<i64, ErrorMostrador> {
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return Err(ErrorMostrador::Validacion(format!(
            "Error SOAP de ARCA en FECompUltimoAutorizado: {fault}"
        )));
    }
    let errores = extraer_bloques_code_msg(xml, "Err");
    if let Some(nro_str) = extraer_primer_tag(xml, "CbteNro") {
        let nro = nro_str.trim().parse::<i64>().map_err(|_| {
            ErrorMostrador::Validacion(format!("CbteNro inválido devuelto por ARCA: '{nro_str}'."))
        })?;
        return Ok(nro);
    }
    if !errores.is_empty() {
        return Err(ErrorMostrador::Validacion(format!(
            "FECompUltimoAutorizado rechazado por ARCA: {}",
            errores.join("; ")
        )));
    }
    Err(ErrorMostrador::Validacion(
        "Respuesta inesperada de FECompUltimoAutorizado (sin CbteNro).".to_string(),
    ))
}

/// Parsea el resultado completo de `FECAESolicitar` incluyendo observaciones, errores y `<faultstring>`.
pub fn parsear_respuesta_fecae(xml: &str) -> Result<RespuestaFecae, ErrorMostrador> {
    if let Some(fault) = extraer_primer_tag(xml, "faultstring") {
        return Err(ErrorMostrador::Validacion(format!(
            "Error SOAP de ARCA en FECAESolicitar: {fault}"
        )));
    }
    let errores = extraer_bloques_code_msg(xml, "Err");
    let observaciones = extraer_bloques_code_msg(xml, "Obs");
    let resultado = extraer_primer_tag(xml, "Resultado").unwrap_or_else(|| "R".to_string());
    let cae = extraer_primer_tag(xml, "CAE").unwrap_or_default();
    let cae_vto_raw = extraer_primer_tag(xml, "CAEFchVto").unwrap_or_default();
    let cae_vto = if cae_vto_raw.len() == 8 && cae_vto_raw.bytes().all(|b| b.is_ascii_digit()) {
        format!(
            "{}-{}-{}",
            &cae_vto_raw[0..4],
            &cae_vto_raw[4..6],
            &cae_vto_raw[6..8]
        )
    } else {
        cae_vto_raw
    };
    Ok(RespuestaFecae {
        resultado,
        cae,
        cae_vto,
        observaciones,
        errores,
    })
}

/// Parsea las condiciones IVA receptor devueltas por `FEParamGetCondicionIvaReceptor`.
pub fn parsear_condiciones_iva_receptor(xml: &str) -> Vec<(i64, String)> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut en_item = false;
    let mut tag_actual = String::new();
    let mut id_str = String::new();
    let mut desc = String::new();
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let loc = e.local_name().as_ref().to_string();
                if loc == "CondicionIvaReceptor" {
                    en_item = true;
                    id_str.clear();
                    desc.clear();
                } else if en_item {
                    tag_actual = loc;
                }
            }
            Ok(Event::Text(e)) if en_item => {
                let decoded = e.xml_content(quick_xml::XmlVersion::Implicit1_0);
                let val = quick_xml::escape::unescape(&decoded)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| decoded.into_owned());
                if tag_actual == "Id" {
                    id_str = val;
                } else if tag_actual == "Desc" {
                    desc = val;
                }
            }
            Ok(Event::End(e)) => {
                let loc = e.local_name();
                if loc.as_ref() == "CondicionIvaReceptor" {
                    en_item = false;
                    if let Ok(id) = id_str.parse::<i64>() {
                        out.push((id, desc.clone()));
                    }
                }
                tag_actual.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Agrupa líneas `(alicuota_iva_bps, total_linea_centavos)` en `AlicIva[]`
/// y ajusta cualquier diferencia de redondeo en el bucket de mayor peso para que
/// `SUM(BaseImp + Importe) == total_final` exacto ±0¢ (`BED-015`).
pub fn agrupar_alicuotas_exacto(
    lineas: &[(i64, i64)],
    subtotal_base: i64,
    total_final: i64,
) -> Result<Vec<AlicuotaIvaWsfe>, ErrorMostrador> {
    let mut mapa: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    for &(bps, total_linea) in lineas {
        let base_linea = if subtotal_base > 0 {
            let prop = i128::from(total_final) * i128::from(total_linea);
            let red =
                crate::core::dinero::div_redondear_half_up_i128(prop, i128::from(subtotal_base))?;
            i64::try_from(red).unwrap_or(total_linea)
        } else {
            total_linea
        };
        let iva_linea = crate::core::dinero::calcular_iva_incluido(
            crate::core::dinero::Centavos(base_linea),
            crate::core::dinero::PuntosBase(u32::try_from(bps.max(0)).unwrap_or(2100)),
        )?
        .0;
        let neto = base_linea.saturating_sub(iva_linea);
        let id_arca = codigo_alicuota_arca(bps)?;
        let e = mapa.entry(id_arca).or_insert((0, 0));
        e.0 = e.0.saturating_add(neto);
        e.1 = e.1.saturating_add(iva_linea);
    }

    let mut alicuotas: Vec<AlicuotaIvaWsfe> = mapa
        .into_iter()
        .map(
            |(id, (base_imp_centavos, importe_centavos))| AlicuotaIvaWsfe {
                id,
                base_imp_centavos,
                importe_centavos,
            },
        )
        .collect();

    if !alicuotas.is_empty() {
        let suma: i64 = alicuotas.iter().fold(0_i64, |acc, a| {
            acc.saturating_add(a.base_imp_centavos)
                .saturating_add(a.importe_centavos)
        });
        let diff = total_final.saturating_sub(suma);
        if diff != 0 {
            if let Some(bucket_mayor) = alicuotas
                .iter_mut()
                .max_by_key(|a| a.base_imp_centavos.saturating_add(a.importe_centavos))
            {
                bucket_mayor.base_imp_centavos =
                    bucket_mayor.base_imp_centavos.saturating_add(diff);
            }
        }
    }
    Ok(alicuotas)
}

/// Calcula el desglose `AlicIva[]` agrupado por alícuota para una venta.
pub(super) fn construir_alicuotas_venta(
    conn: &Connection,
    venta_id: i64,
    total_final: i64,
) -> Result<Vec<AlicuotaIvaWsfe>, ErrorMostrador> {
    let subtotal: i64 = conn.query_row(
        "SELECT subtotal_centavos FROM ventas WHERE id = ?1",
        [venta_id],
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(
        "SELECT alicuota_iva_bps, total_linea_centavos FROM venta_items WHERE venta_id = ?1",
    )?;
    let rows = stmt
        .query_map([venta_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    agrupar_alicuotas_exacto(&rows, subtotal, total_final)
}
