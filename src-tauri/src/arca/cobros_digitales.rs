//! Cobros digitales locales: QR interoperable argentino (EMVCo TLV + CRC-16/CCITT-FALSE) y Mercado Pago.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::arca::wsfe::centavos_a_decimal_arca;
use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Configuración de cobros digitales (QR interoperable y Mercado Pago POS).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigCobroDigital {
    /// Habilita generación de QR interoperable en caja.
    pub qr_habilitado: bool,
    /// Proveedor preferido (`transferencia_3_0`, `mercadopago`, `modo`).
    pub proveedor: String,
    /// Alias o CBU/CVU destino.
    pub alias_cbu: String,
    /// Nombre visible del comercio en el QR.
    pub nombre_comercio_qr: String,
    /// Ciudad del comercio en el QR.
    pub ciudad_qr: String,
    /// Habilita integración local de punto de venta Mercado Pago.
    pub mp_habilitado: bool,
    /// `external_id` de la caja en Mercado Pago.
    pub mp_pos_external_id: String,
    /// `user_id` de Mercado Pago (sin tokens secretos).
    pub mp_user_id: String,
}

impl Default for ConfigCobroDigital {
    fn default() -> Self {
        Self {
            qr_habilitado: false,
            proveedor: "transferencia_3_0".to_string(),
            alias_cbu: String::new(),
            nombre_comercio_qr: "Mostrador".to_string(),
            ciudad_qr: "Buenos Aires".to_string(),
            mp_habilitado: false,
            mp_pos_external_id: String::new(),
            mp_user_id: String::new(),
        }
    }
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

fn tlv(id: &str, valor: &str) -> String {
    format!("{id}{:02}{valor}", valor.len())
}

/// Construye un payload QR interoperable EMVCo con CRC-16 exacto.
pub fn generar_payload_qr_cobro(
    cfg: &ConfigCobroDigital,
    monto_centavos: i64,
    referencia: &str,
) -> Result<String, ErrorMostrador> {
    if cfg.alias_cbu.trim().is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Configurá un alias o CBU/CVU antes de generar el QR de cobro.".to_string(),
        ));
    }
    let monto_str = centavos_a_decimal_arca(monto_centavos.max(0));
    let info_cuenta = tlv("00", "ar.com.transferencia") + &tlv("01", cfg.alias_cbu.trim());
    let nombre: String = cfg.nombre_comercio_qr.trim().chars().take(25).collect();
    let ciudad: String = cfg.ciudad_qr.trim().chars().take(15).collect();
    let ref_limpia: String = referencia.trim().chars().take(25).collect();

    let mut cuerpo = String::new();
    cuerpo.push_str(&tlv("00", "01")); // Payload Format Indicator
    cuerpo.push_str(&tlv("01", "12")); // Dinámico (con monto)
    cuerpo.push_str(&tlv("26", &info_cuenta));
    cuerpo.push_str(&tlv("52", "5411")); // MCC comercio minorista
    cuerpo.push_str(&tlv("53", "032")); // Moneda ARS (ISO 4217 = 032)
    cuerpo.push_str(&tlv("54", &monto_str));
    cuerpo.push_str(&tlv("58", "AR"));
    cuerpo.push_str(&tlv(
        "59",
        if nombre.is_empty() {
            "Mostrador"
        } else {
            &nombre
        },
    ));
    cuerpo.push_str(&tlv(
        "60",
        if ciudad.is_empty() {
            "Argentina"
        } else {
            &ciudad
        },
    ));
    if !ref_limpia.is_empty() {
        let extra = tlv("05", &ref_limpia);
        cuerpo.push_str(&tlv("62", &extra));
    }
    cuerpo.push_str("6304");
    let crc = crc16_ccitt_false(cuerpo.as_bytes());
    Ok(format!("{cuerpo}{crc:04X}"))
}

type FilaCobroDigital = (i64, String, String, String, String, i64, String, String);

/// Obtiene la configuración de cobros digitales.
pub fn obtener_config_cobro_digital(
    conn: &Connection,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    let row: Option<FilaCobroDigital> = conn
        .query_row(
            "SELECT qr_habilitado, proveedor, alias_cbu, nombre_comercio_qr, ciudad_qr,
                    mp_habilitado, mp_pos_external_id, mp_user_id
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
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((qr, prov, alias, nom, ciu, mp, pos, uid)) => ConfigCobroDigital {
            qr_habilitado: qr != 0,
            proveedor: prov,
            alias_cbu: alias,
            nombre_comercio_qr: nom,
            ciudad_qr: ciu,
            mp_habilitado: mp != 0,
            mp_pos_external_id: pos,
            mp_user_id: uid,
        },
        None => ConfigCobroDigital::default(),
    })
}

/// Guarda la configuración de cobros digitales.
pub fn guardar_config_cobro_digital(
    conn: &Connection,
    cfg: &ConfigCobroDigital,
) -> Result<ConfigCobroDigital, ErrorMostrador> {
    conn.execute(
        "INSERT INTO cobro_digital_config
            (id, qr_habilitado, proveedor, alias_cbu, nombre_comercio_qr, ciudad_qr,
             mp_habilitado, mp_pos_external_id, mp_user_id, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
            qr_habilitado = excluded.qr_habilitado,
            proveedor = excluded.proveedor,
            alias_cbu = excluded.alias_cbu,
            nombre_comercio_qr = excluded.nombre_comercio_qr,
            ciudad_qr = excluded.ciudad_qr,
            mp_habilitado = excluded.mp_habilitado,
            mp_pos_external_id = excluded.mp_pos_external_id,
            mp_user_id = excluded.mp_user_id,
            actualizado_en = excluded.actualizado_en",
        params![
            i64::from(cfg.qr_habilitado),
            cfg.proveedor.trim(),
            cfg.alias_cbu.trim(),
            cfg.nombre_comercio_qr.trim(),
            cfg.ciudad_qr.trim(),
            i64::from(cfg.mp_habilitado),
            cfg.mp_pos_external_id.trim(),
            cfg.mp_user_id.trim(),
            ahora_local_iso(),
        ],
    )?;
    obtener_config_cobro_digital(conn)
}
