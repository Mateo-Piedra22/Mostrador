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

    /// Conflicto de estado o reutilización incompatible de clave de idempotencia/lease.
    #[error("Conflicto: {0}")]
    Conflicto(String),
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
            Self::Conflicto(_) => "CONFLICTO",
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
        // El detalle técnico queda solo en consola para diagnóstico local; al usuario
        // se le muestra un mensaje en español es-AR sin filtrar el texto en inglés.
        eprintln!("Error de SQLite: {err}");
        let mensaje = match &err {
            rusqlite::Error::SqliteFailure(ffi_err, _) => match ffi_err.extended_code.get() {
                rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
                | rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY => {
                    "Ya existe un registro con ese dato único."
                }
                rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY => {
                    "No se puede completar la operación porque hay registros relacionados."
                }
                rusqlite::ffi::SQLITE_CONSTRAINT_NOTNULL => "Falta completar un dato obligatorio.",
                rusqlite::ffi::SQLITE_CONSTRAINT_CHECK => {
                    "Uno de los valores ingresados no cumple las reglas permitidas."
                }
                _ => match ffi_err.code {
                    rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked => {
                        "La base de datos está ocupada. Reintentá en un instante."
                    }
                    rusqlite::ErrorCode::DiskFull => {
                        "No hay espacio en disco para guardar los datos."
                    }
                    _ => "No se pudo completar la operación en la base de datos.",
                },
            },
            _ => "No se pudo completar la operación en la base de datos.",
        };
        Self::BaseDatos(mensaje.to_string())
    }
}

impl From<std::io::Error> for ErrorMostrador {
    fn from(err: std::io::Error) -> Self {
        eprintln!("Error de E/S: {err}");
        let mensaje = match err.kind() {
            std::io::ErrorKind::NotFound => "No se encontró el archivo o la carpeta solicitada.",
            std::io::ErrorKind::PermissionDenied => {
                "No tenés permisos para acceder al archivo o la carpeta."
            }
            std::io::ErrorKind::AlreadyExists => "El archivo o la carpeta ya existe.",
            std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData => {
                "Los datos del archivo no son válidos."
            }
            _ => "No se pudo completar la operación en el archivo.",
        };
        Self::Io(mensaje.to_string())
    }
}

impl From<serde_json::Error> for ErrorMostrador {
    fn from(err: serde_json::Error) -> Self {
        eprintln!("Error de JSON: {err}");
        Self::Serializacion("Los datos recibidos no tienen el formato esperado.".to_string())
    }
}
