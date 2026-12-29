//! Cobros digitales locales: QR Transferencias 3.0 EMVCo (BCRA/COELSA + CRC-16/CCITT-FALSE) y configuración segura.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::arca::qr_matriz::{self, QrGeometria};
use crate::arca::wsfe::centavos_a_decimal_arca;
use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::{validar_cbu_cvu, validar_cuit_argentino};
use crate::error::ErrorMostrador;

fn mcc_defecto() -> String {
    "5411".to_string()
}

fn bool_true() -> bool {
    true
}

/// Configuración de cobros digitales (QR interoperable Transferencias 3.0 y Mercado Pago).
/// **Nunca expone el Access Token secreto de Mercado Pago.**
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigCobroDigital {
    /// Habilita generación de QR interoperable en caja.
    pub qr_habilitado: bool,
    /// Proveedor preferido (`transferencia_3_0`, `mercadopago`, `modo`).
    pub proveedor: String,
    /// Alias opcional de referencia visual.
    pub alias_cbu: String,
    /// Nombre visible del comercio en el QR (se normaliza a ASCII sin acentos ni `ñ`).
    pub nombre_comercio_qr: String,
    /// Ciudad del comercio en el QR (se normaliza a ASCII sin acentos ni `ñ`).
    pub ciudad_qr: String,
    /// CUIT del comercio cobrador (validado Módulo 11 ARCA).
    #[serde(default)]
    pub cuit_comercio: String,
    /// CBU o CVU destino de 22 dígitos (validado doble DV BCRA).
    #[serde(default)]
    pub cbu_cvu: String,
    /// Código MCC de categoría comercial (`5411` = almacenes/minorista).
    #[serde(default = "mcc_defecto")]
    pub mcc: String,
    /// Habilita integración real de Mercado Pago Orders/Point.
    pub mp_habilitado: bool,
    /// `external_id` de la caja en Mercado Pago.
    pub mp_pos_external_id: String,
    /// `user_id` de Mercado Pago (sin tokens secretos).
    pub mp_user_id: String,
    /// ID de terminal Point opcional.
    #[serde(default)]
    pub mp_point_device_id: String,
    /// `true` para ambiente de pruebas / sandbox en Mercado Pago.
    #[serde(default = "bool_true")]
    pub mp_sandbox: bool,
    /// Indica si existe un Access Token de Mercado Pago guardado de forma cifrada.
    #[serde(default)]
    pub mp_token_configurado: bool,
}

impl Default for ConfigCobroDigital {
    fn default() -> Self {
        Self {
            qr_habilitado: false,
            proveedor: "transferencia_3_0".to_string(),
            alias_cbu: String::new(),
            nombre_comercio_qr: "Mostrador".to_string(),
            ciudad_qr: "Buenos Aires".to_string(),
            cuit_comercio: String::new(),
            cbu_cvu: String::new(),
            mcc: "5411".to_string(),
            mp_habilitado: false,
            mp_pos_external_id: String::new(),
            mp_user_id: String::new(),
            mp_point_device_id: String::new(),
            mp_sandbox: true,
            mp_token_configurado: false,
        }
    }
}

/// Payload EMVCo Transferencias 3.0 junto a su matriz QR local para renderizado SVG declarativo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrCobroGenerado {
    /// Cadena EMVCo interoperable completa con CRC-16/CCITT-FALSE.
    pub payload: String,
    /// Geometría local de módulos QR (cero CDN).
    pub qr_geometria: QrGeometria,
}

/// Normaliza un texto a ASCII seguro para campos EMVCo (quita acentos, `ñ` → `n`, solo imprimibles).
#[must_use]
pub fn normalizar_ascii_emvco(raw: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        let m = match ch {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'Á' | 'À' | 'Ä' | 'Â' => 'A',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'É' | 'È' | 'Ë' | 'Ê' => 'E',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'Í' | 'Ì' | 'Ï' | 'Î' => 'I',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'Ó' | 'Ò' | 'Ö' | 'Ô' => 'O',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'Ú' | 'Ù' | 'Ü' | 'Û' => 'U',
            'ñ' => 'n',
            'Ñ' => 'N',
            'ç' => 'c',
            'Ç' => 'C',
            c if c.is_ascii() && (c == ' ' || c.is_ascii_graphic()) => c,
            _ => continue,
        };
        out.push(m);
        if out.len() >= max_chars {
            break;
        }
    }
    out.trim().to_string()
}

/// Calcula CRC-16/CCITT-FALSE (polinomio `0x1021`, inicial `0xFFFF`) requerido por EMVCo QR.
#[must_use]
pub fn crc16_ccitt_false(datos: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &b in datos {
        crc ^= u16::from(b) << 8;
        for _ in 0..8 {
            if crc & 0x8000 != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

fn tlv(id: &str, valor: &str) -> Result<String, ErrorMostrador> {
    let len = valor.len();
    if len > 99 {
        return Err(ErrorMostrador::Validacion(format!(
            "El campo EMVCo '{id}' supera 99 bytes ASCII."
        )));
    }
    Ok(format!("{id}{len:02}{valor}"))
}

/// Construye un payload QR interoperable Transferencias 3.0 (BCRA/COELSA) con validación estricta
/// de **CUIT Módulo 11 + CBU/CVU 22 dígitos doble DV BCRA**, normalización ASCII y CRC-16/CCITT-FALSE.
pub fn generar_payload_qr_cobro(
    cfg: &ConfigCobroDigital,
    monto_centavos: i64,
    referencia: &str,
) -> Result<String, ErrorMostrador> {
    if monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El importe del QR debe ser mayor a cero.".to_string(),
        ));
    }
    let cuit_norm = validar_cuit_argentino(&cfg.cuit_comercio)?;
    let cuit_digitos: String = cuit_norm.chars().filter(char::is_ascii_digit).collect();
    let (tipo_cta, cbu_cvu_digitos) = validar_cbu_cvu(&cfg.cbu_cvu)?;

    let monto_str = centavos_a_decimal_arca(monto_centavos);
    let mcc_limpio: String = cfg
        .mcc
        .chars()
        .filter(char::is_ascii_digit)
        .take(4)
        .collect();
    let mcc = if mcc_limpio.len() == 4 {
        mcc_limpio.as_str()
    } else {
        "5411"
    };

    // Tag doméstico 26 (Transferencias 3.0 / COELSA): GUI + CUIT + CBU/CVU
    let mut info_cuenta = String::new();
    info_cuenta.push_str(&tlv("00", "ar.com.coelsa")?);
    info_cuenta.push_str(&tlv("01", &cuit_digitos)?);
    info_cuenta.push_str(&tlv(
        if tipo_cta == "cvu" { "03" } else { "02" },
        &cbu_cvu_digitos,
    )?);

    let nombre_raw = normalizar_ascii_emvco(&cfg.nombre_comercio_qr, 25);
    let nombre = if nombre_raw.is_empty() {
        "Mostrador"
    } else {
        &nombre_raw
    };
    let ciudad_raw = normalizar_ascii_emvco(&cfg.ciudad_qr, 15);
    let ciudad = if ciudad_raw.is_empty() {
        "Buenos Aires"
    } else {
        &ciudad_raw
    };
    let ref_limpia = normalizar_ascii_emvco(referencia, 25);

    let mut cuerpo = String::new();
    cuerpo.push_str(&tlv("00", "01")?); // Payload Format Indicator
    cuerpo.push_str(&tlv("01", "12")?); // QR dinámico con importe
    cuerpo.push_str(&tlv("26", &info_cuenta)?);
    cuerpo.push_str(&tlv("52", mcc)?); // MCC comercio
    cuerpo.push_str(&tlv("53", "032")?); // Moneda ARS (ISO 4217 = 032)
    cuerpo.push_str(&tlv("54", &monto_str)?); // Monto decimal exacto sin f64
    cuerpo.push_str(&tlv("58", "AR")?);
    cuerpo.push_str(&tlv("59", nombre)?);
    cuerpo.push_str(&tlv("60", ciudad)?);
    if !ref_limpia.is_empty() {
        let extra = tlv("05", &ref_limpia)?;
        cuerpo.push_str(&tlv("62", &extra)?);
    }
    cuerpo.push_str("6304");
    let crc = crc16_ccitt_false(cuerpo.as_bytes());
    Ok(format!("{cuerpo}{crc:04X}"))
}

/// Genera el payload EMVCo junto con la matriz QR local para renderizado SVG declarativo.
pub fn generar_qr_cobro_con_geometria(
    cfg: &ConfigCobroDigital,
    monto_centavos: i64,
    referencia: &str,
) -> Result<QrCobroGenerado, ErrorMostrador> {
    let payload = generar_payload_qr_cobro(cfg, monto_centavos, referencia)?;
    let qr_geometria = qr_matriz::generar_qr_svg_geometria(&payload)?;
    Ok(QrCobroGenerado {
        payload,
        qr_geometria,
    })
}

type FilaCobroDigital = (
    i64,
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    i64,
    String,
    String,
    String,
    i64,
    i64,
);

/// Obtiene la configuración de cobros digitales (sin exponer tokens secretos).
pub fn obtener_config_cobro_digital(
    conn: &Connection,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let row: Option<FilaCobroDigital> = conn
        .query_row(
            "SELECT qr_habilitado, proveedor, alias_cbu, nombre_comercio_qr, ciudad_qr,
                    cuit_comercio, cbu_cvu, mcc,
                    mp_habilitado, mp_pos_external_id, mp_user_id, mp_point_device_id,
                    mp_sandbox, mp_token_configurado
             FROM cobro_digital_config WHERE id = 1",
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
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((
            qr,
            prov,
            alias,
            nom,
            ciu,
            cuit,
            cbu,
            mcc,
            mp,
            pos,
            uid,
            point_id,
            sandbox,
            tok_cfg,
        )) => ConfigCobroDigital {
            qr_habilitado: qr != 0,
            proveedor: prov,
            alias_cbu: alias,
            nombre_comercio_qr: nom,
            ciudad_qr: ciu,
            cuit_comercio: cuit,
            cbu_cvu: cbu,
            mcc,
            mp_habilitado: mp != 0,
            mp_pos_external_id: pos,
            mp_user_id: uid,
            mp_point_device_id: point_id,
            mp_sandbox: sandbox != 0,
            mp_token_configurado: tok_cfg != 0,
        },
        None => ConfigCobroDigital::default(),
    })
}

/// Proveedores de cobro digital admitidos (allowlist explícita).
const PROVEEDORES_COBRO_DIGITAL: &[&str] = &["transferencia_3_0", "mercadopago", "modo"];

/// Guarda la configuración de cobros digitales validando CUIT, CBU/CVU y proveedor permitido.
pub fn guardar_config_cobro_digital(
    conn: &mut Connection,
    actor: &crate::seguridad::ContextoSesion,
    cfg: &ConfigCobroDigital,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let proveedor = if cfg.proveedor.trim().is_empty() {
        "transferencia_3_0".to_string()
    } else {
        cfg.proveedor.trim().to_ascii_lowercase()
    };
    if !PROVEEDORES_COBRO_DIGITAL.contains(&proveedor.as_str()) {
        return Err(ErrorMostrador::Validacion(
            "Proveedor de cobro digital no permitido (use transferencia_3_0, mercadopago o modo)."
                .to_string(),
        ));
    }
    let cuit_norm = if cfg.cuit_comercio.trim().is_empty() {
        String::new()
    } else {
        validar_cuit_argentino(&cfg.cuit_comercio)?
    };
    let cbu_norm = if cfg.cbu_cvu.trim().is_empty() {
        String::new()
    } else {
        validar_cbu_cvu(&cfg.cbu_cvu)?.1
    };
    let mcc_limpio: String = cfg
        .mcc
        .chars()
        .filter(char::is_ascii_digit)
        .take(4)
        .collect();
    let mcc = if mcc_limpio.len() == 4 {
        mcc_limpio
    } else {
        "5411".to_string()
    };

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO cobro_digital_config
            (id, qr_habilitado, proveedor, alias_cbu, nombre_comercio_qr, ciudad_qr,
             cuit_comercio, cbu_cvu, mcc, mp_habilitado, mp_pos_external_id, mp_user_id,
             mp_point_device_id, mp_sandbox, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(id) DO UPDATE SET
            qr_habilitado = excluded.qr_habilitado,
            proveedor = excluded.proveedor,
            alias_cbu = excluded.alias_cbu,
            nombre_comercio_qr = excluded.nombre_comercio_qr,
            ciudad_qr = excluded.ciudad_qr,
            cuit_comercio = excluded.cuit_comercio,
            cbu_cvu = excluded.cbu_cvu,
            mcc = excluded.mcc,
            mp_habilitado = excluded.mp_habilitado,
            mp_pos_external_id = excluded.mp_pos_external_id,
            mp_user_id = excluded.mp_user_id,
            mp_point_device_id = excluded.mp_point_device_id,
            mp_sandbox = excluded.mp_sandbox,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.qr_habilitado),
            proveedor,
            cfg.alias_cbu.trim(),
            cfg.nombre_comercio_qr.trim(),
            cfg.ciudad_qr.trim(),
            cuit_norm,
            cbu_norm,
            mcc,
            i64::from(cfg.mp_habilitado),
            cfg.mp_pos_external_id.trim(),
            cfg.mp_user_id.trim(),
            cfg.mp_point_device_id.trim(),
            i64::from(cfg.mp_sandbox),
            ahora_local_iso(),
        ],
    )?;
    crate::seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "cobro_digital_config_guardar",
        "cobro_digital_config",
        Some(1),
        &format!("Configuración de cobros digitales guardada (proveedor={proveedor})"),
    )?;
    tx.commit()?;
    obtener_config_cobro_digital(conn)
}
