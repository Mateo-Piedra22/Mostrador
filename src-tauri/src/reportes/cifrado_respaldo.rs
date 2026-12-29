//! Cifrado autenticado de respaldos (M10).
//!
//! Formato contenedor `MOSTRADOR_ENC_V1`:
//! - magic (16 bytes) + modo (1 byte) + largo material de clave (4 bytes LE)
//! - material de clave (DPAPI local o salt Argon2id) + nonce XChaCha20-Poly1305 (24 bytes)
//! - ciphertext + tag Poly1305.
//!
//! Modo 1 (local): clave aleatoria de 32 bytes envuelta con DPAPI `CurrentUser`.
//! Modo 2 (portable): clave derivada con Argon2id de una contraseña elegida por el usuario.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::RngCore;

use crate::arca::secretos;
use crate::error::ErrorMostrador;

/// Cabecera mágica que identifica un respaldo cifrado por Mostrador.
pub const MAGIC: &[u8; 16] = b"MOSTRADOR_ENC_V1";
const MODO_DPAPI: u8 = 1;
const MODO_PASSPHRASE: u8 = 2;
const LARGO_CLAVE: usize = 32;
const LARGO_NONCE: usize = 24;
const LARGO_SALT: usize = 16;
const LARGO_TAG: usize = 16;

/// Indica si un archivo de respaldo comienza con la cabecera cifrada de Mostrador.
#[must_use]
pub fn es_respaldo_cifrado(datos: &[u8]) -> bool {
    datos.len() >= MAGIC.len() && &datos[..MAGIC.len()] == MAGIC
}

fn derivar_clave(passphrase: &str, salt: &[u8]) -> Result<[u8; LARGO_CLAVE], ErrorMostrador> {
    let params = Params::new(19_456, 2, 1, Some(LARGO_CLAVE))
        .map_err(|e| ErrorMostrador::Validacion(format!("Parámetros Argon2id inválidos: {e}")))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut clave = [0_u8; LARGO_CLAVE];
    argon
        .hash_password_into(passphrase.as_bytes(), salt, &mut clave)
        .map_err(|_| {
            ErrorMostrador::Validacion(
                "No se pudo derivar la clave de cifrado del respaldo.".to_string(),
            )
        })?;
    Ok(clave)
}

fn clave_desde_bytes(bytes: &[u8]) -> Result<[u8; LARGO_CLAVE], ErrorMostrador> {
    if bytes.len() != LARGO_CLAVE {
        return Err(ErrorMostrador::Validacion(
            "Clave de cifrado del respaldo inválida.".to_string(),
        ));
    }
    let mut clave = [0_u8; LARGO_CLAVE];
    clave.copy_from_slice(bytes);
    Ok(clave)
}

/// Cifra los bytes de un respaldo.
///
/// Si se provee `passphrase`, usa modo portable Argon2id + XChaCha20-Poly1305.
/// Si es `None` o vacía, usa una clave aleatoria envuelta con DPAPI `CurrentUser`.
pub fn cifrar_respaldo(datos: &[u8], passphrase: Option<&str>) -> Result<Vec<u8>, ErrorMostrador> {
    let mut rng = rand::rngs::OsRng;
    let mut nonce_bytes = [0_u8; LARGO_NONCE];
    rng.fill_bytes(&mut nonce_bytes);

    let (modo, material_clave, clave_cifrado) =
        match passphrase.map(str::trim).filter(|p| !p.is_empty()) {
            Some(pass) => {
                let mut salt = [0_u8; LARGO_SALT];
                rng.fill_bytes(&mut salt);
                let clave = derivar_clave(pass, &salt)?;
                (MODO_PASSPHRASE, salt.to_vec(), clave)
            }
            None => {
                let mut clave_aleatoria = [0_u8; LARGO_CLAVE];
                rng.fill_bytes(&mut clave_aleatoria);
                let envuelta = secretos::proteger_bytes_dpapi(&clave_aleatoria)?;
                (MODO_DPAPI, envuelta, clave_aleatoria)
            }
        };

    let largo_material = u32::try_from(material_clave.len()).map_err(|_| {
        ErrorMostrador::Io("La clave envuelta del respaldo excede el tamaño máximo.".to_string())
    })?;
    let mut salida = Vec::with_capacity(
        MAGIC.len() + 1 + 4 + material_clave.len() + LARGO_NONCE + datos.len() + LARGO_TAG,
    );
    salida.extend_from_slice(MAGIC);
    salida.push(modo);
    salida.extend_from_slice(&largo_material.to_le_bytes());
    salida.extend_from_slice(&material_clave);
    salida.extend_from_slice(&nonce_bytes);

    let cipher = XChaCha20Poly1305::new((&clave_cifrado).into());
    let cifrado = cipher
        .encrypt(XNonce::from_slice(&nonce_bytes), datos)
        .map_err(|_| ErrorMostrador::Io("No se pudo cifrar el respaldo.".to_string()))?;
    salida.extend_from_slice(&cifrado);
    Ok(salida)
}

/// Descifra los bytes de un respaldo cifrado con [`cifrar_respaldo`].
pub fn descifrar_respaldo(
    datos: &[u8],
    passphrase: Option<&str>,
) -> Result<Vec<u8>, ErrorMostrador> {
    if !es_respaldo_cifrado(datos) {
        return Err(ErrorMostrador::Validacion(
            "El archivo no tiene el formato de respaldo cifrado de Mostrador.".to_string(),
        ));
    }
    let mut pos = MAGIC.len();
    if datos.len() < pos + 5 {
        return Err(ErrorMostrador::Validacion(
            "Cabecera de respaldo cifrado incompleta.".to_string(),
        ));
    }
    let modo = datos[pos];
    pos += 1;
    let mut largo_bytes = [0_u8; 4];
    largo_bytes.copy_from_slice(&datos[pos..pos + 4]);
    pos += 4;
    let largo_material = usize::try_from(u32::from_le_bytes(largo_bytes)).map_err(|_| {
        ErrorMostrador::Validacion("Longitud de clave inválida en el respaldo.".to_string())
    })?;
    if datos.len() < pos + largo_material + LARGO_NONCE + LARGO_TAG {
        return Err(ErrorMostrador::Validacion(
            "Archivo de respaldo cifrado truncado.".to_string(),
        ));
    }
    let material = &datos[pos..pos + largo_material];
    pos += largo_material;
    let nonce_bytes = &datos[pos..pos + LARGO_NONCE];
    pos += LARGO_NONCE;
    let ciphertext = &datos[pos..];

    let clave = match modo {
        MODO_DPAPI => {
            let abierta = secretos::desproteger_bytes_dpapi(material)?;
            clave_desde_bytes(&abierta)?
        }
        MODO_PASSPHRASE => {
            let pass = passphrase
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .ok_or_else(|| {
                    ErrorMostrador::Validacion(
                        "Este respaldo está cifrado con contraseña portable. Ingresá la contraseña para restaurarlo."
                            .to_string(),
                    )
                })?;
            if material.len() != LARGO_SALT {
                return Err(ErrorMostrador::Validacion(
                    "Sal Argon2id inválida en el respaldo.".to_string(),
                ));
            }
            derivar_clave(pass, material)?
        }
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Modo de cifrado de respaldo desconocido.".to_string(),
            ));
        }
    };
    let cipher = XChaCha20Poly1305::new((&clave).into());
    cipher
        .decrypt(XNonce::from_slice(nonce_bytes), ciphertext)
        .map_err(|_| {
            ErrorMostrador::Validacion(
                "Contraseña incorrecta o respaldo dañado: no se pudo descifrar.".to_string(),
            )
        })
}
