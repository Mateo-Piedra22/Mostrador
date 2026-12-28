//! Primitivas criptográficas auditadas: Argon2id, tokens CSPRNG y comparación constante.

use argon2::password_hash::rand_core::{OsRng, RngCore};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::error::ErrorMostrador;

fn instancia_argon2() -> Result<Argon2<'static>, ErrorMostrador> {
    // Parámetros recomendados OWASP (19 MiB RAM, 2 iteraciones, 1 hilo): rápido en mostrador y resistente.
    let params = Params::new(19_456, 2, 1, None)
        .map_err(|e| ErrorMostrador::Validacion(format!("Parámetros Argon2 inválidos: {e}")))?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

/// Deriva un hash Argon2id en formato PHC con salt CSPRNG único.
pub fn hashear_pin(pin: &str) -> Result<String, ErrorMostrador> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = instancia_argon2()?;
    let hash = argon2
        .hash_password(pin.as_bytes(), &salt)
        .map_err(|e| ErrorMostrador::Validacion(format!("No se pudo proteger el PIN: {e}")))?;
    Ok(hash.to_string())
}

/// Verifica un PIN contra un hash Argon2id en formato PHC sin exponer errores internos.
#[must_use]
pub fn verificar_pin_hash(pin: &str, hash_phc: &str) -> bool {
    if pin.is_empty() || hash_phc.is_empty() {
        return false;
    }
    let Ok(parsed) = PasswordHash::new(hash_phc) else {
        return false;
    };
    let Ok(argon2) = instancia_argon2() else {
        return false;
    };
    argon2.verify_password(pin.as_bytes(), &parsed).is_ok()
}

/// Genera un token de sesión CSPRNG de 256 bits y devuelve `(token_plano_hex, token_sha256_hex)`.
///
/// Solo `token_sha256_hex` se persiste en la base de datos SQLite.
#[must_use]
pub fn generar_token_sesion() -> (String, String) {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let plano = hex::encode(bytes);
    let hash = hashear_token_sesion(&plano);
    (plano, hash)
}

/// Calcula el hash SHA-256 en hexadecimal de un token de sesión.
#[must_use]
pub fn hashear_token_sesion(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

/// Comparación en tiempo constante para evitar ataques de temporización.
#[must_use]
pub fn igualdad_tiempo_constante(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}
