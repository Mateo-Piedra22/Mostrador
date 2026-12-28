//! Tipos de error unificados de Mostrador, serializables en español hacia el frontend.

use serde::Serialize;

/// Error de dominio o infraestructura retornado por los comandos IPC de Tauri.
#[derive(Debug, thiserror::Error)]
pub enum ErrorMostrador {
    /// Error en operaciones de SQLite o migraciones de esquema.
    #[error("Error de base de datos: {0}")]
    BaseDatos(String),

    /// Datos de entrada inválidos enviados por la interfaz o importación.
    #[error("{0}")]
    Validacion(String),

    /// Error de cálculo, desbordamiento o formato monetario/cuantitativo.
    #[error("{0}")]
    Moneda(String),

    /// Error al importar datos desde el prototipo Blood (`mostrador.json`).
    #[error("Error de migración: {0}")]
    Migracion(String),

    /// Error al consultar o aplicar una actualización de la aplicación.
    #[error("Error de actualización: {0}")]
    Actualizador(String),

    /// Recurso solicitado inexistente.
    #[error("No encontrado: {0}")]
    NoEncontrado(String),

    /// Operación denegada por permisos insuficientes.
    #[error("Permiso denegado: {0}")]
    PermisoDenegado(String),

    /// Falta autenticación válida (sin token, inválido o sesión revocada).
    #[error("{0}")]
    NoAutenticado(String),

    /// La sesión expiró por tiempo de vida o inactividad.
    #[error("{0}")]
    SesionExpirada(String),

    /// Error de lectura/escritura en disco.
    #[error("Error de archivo: {0}")]
    Io(String),

    /// Error al codificar o decodificar JSON.
    #[error("Error de formato JSON: {0}")]
    Serializacion(String),
}

impl ErrorMostrador {
    /// Código estable en mayúsculas para que el frontend pueda reaccionar por tipo.
    #[must_use]
    pub fn codigo(&self) -> &'static str {
        match self {
            Self::BaseDatos(_) => "BASE_DATOS",
            Self::Validacion(_) => "VALIDACION",
            Self::Moneda(_) => "MONEDA",
            Self::Migracion(_) => "MIGRACION",
            Self::Actualizador(_) => "ACTUALIZADOR",
            Self::NoEncontrado(_) => "NO_ENCONTRADO",
            Self::PermisoDenegado(_) => "PERMISO_DENEGADO",
            Self::NoAutenticado(_) => "NO_AUTENTICADO",
            Self::SesionExpirada(_) => "SESION_EXPIRADA",
            Self::Io(_) => "IO",
            Self::Serializacion(_) => "SERIALIZACION",
        }
    }
}

#[derive(Serialize)]
struct ErrorPayload {
    codigo: &'static str,
    mensaje: String,
}

impl Serialize for ErrorMostrador {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        ErrorPayload {
            codigo: self.codigo(),
            mensaje: self.to_string(),
        }
        .serialize(serializer)
    }
}

impl From<rusqlite::Error> for ErrorMostrador {
    fn from(err: rusqlite::Error) -> Self {
        Self::BaseDatos(err.to_string())
    }
}

impl From<std::io::Error> for ErrorMostrador {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err.to_string())
    }
}

impl From<serde_json::Error> for ErrorMostrador {
    fn from(err: serde_json::Error) -> Self {
        Self::Serializacion(err.to_string())
    }
}
