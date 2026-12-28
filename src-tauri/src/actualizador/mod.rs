//! Módulo de verificación e instalación segura de actualizaciones (Tauri Updater v2).
//!
//! Antes de reiniciar la aplicación para aplicar una actualización, realiza un checkpoint
//! limpio de SQLite WAL para evitar bloqueos sobre `mostrador.db-wal` en Windows.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::UpdaterExt;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad;

/// Estado estructurado de la verificación de actualizaciones hacia el frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EstadoActualizacion {
    /// Versión instalada actualmente.
    pub version_actual: String,
    /// `true` si existe una versión más reciente lista para descargar.
    pub disponible: bool,
    /// Nueva versión detectada (si corresponde).
    pub version_nueva: Option<String>,
    /// Fecha de publicación reportada por el servidor.
    pub fecha: Option<String>,
    /// Notas de versión en español (si están disponibles).
    pub notas: Option<String>,
    /// Mensaje legible para mostrar al usuario.
    pub mensaje: String,
    /// Error de red/servidor si la consulta no pudo completarse (`None` si se consultó bien).
    #[serde(default)]
    pub error: Option<String>,
}

/// Consulta el endpoint oficial de GitHub Releases (`latest.json`) sin interrumpir la operación.
/// Permite invocarse antes del login para informar versiones disponibles.
#[tauri::command]
pub async fn verificar_actualizacion(
    app: AppHandle,
    token: Option<String>,
) -> Result<EstadoActualizacion, ErrorMostrador> {
    let _ = token;
    let version_actual = app.package_info().version.to_string();
    let updater = match app.updater() {
        Ok(u) => u,
        Err(e) => {
            return Ok(EstadoActualizacion {
                version_actual,
                disponible: false,
                version_nueva: None,
                fecha: None,
                notas: None,
                mensaje: format!("Actualizador no disponible en este entorno: {e}"),
                error: Some("Actualizador no disponible en este entorno.".to_string()),
            });
        }
    };

    match updater.check().await {
        Ok(Some(info)) => Ok(EstadoActualizacion {
            version_actual,
            disponible: true,
            version_nueva: Some(info.version.clone()),
            fecha: info.date.map(|d| d.to_string()),
            notas: info.body.clone(),
            mensaje: format!("Nueva versión {} disponible para instalar.", info.version),
            error: None,
        }),
        Ok(None) => Ok(EstadoActualizacion {
            version_actual,
            disponible: false,
            version_nueva: None,
            fecha: None,
            notas: None,
            mensaje: "Mostrador está actualizado a la última versión.".to_string(),
            error: None,
        }),
        Err(err) => {
            eprintln!("Error al consultar actualizaciones: {err}");
            Ok(EstadoActualizacion {
                version_actual,
                disponible: false,
                version_nueva: None,
                fecha: None,
                notas: None,
                mensaje: "No se pudo consultar actualizaciones ahora (verificá conexión a Internet o releases publicados)."
                    .to_string(),
                error: Some("No se pudo consultar actualizaciones ahora.".to_string()),
            })
        }
    }
}

/// Descarga, instala la actualización disponible, hace checkpoint WAL y reinicia Mostrador.
/// Requiere permiso `config.manage` (`BE-06`).
#[tauri::command]
pub async fn instalar_actualizacion(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<String, ErrorMostrador> {
    bd.con_conexion(|conn| seguridad::exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let updater = app
        .updater()
        .map_err(|e| ErrorMostrador::Actualizador(e.to_string()))?;
    let Some(actualizacion) = updater
        .check()
        .await
        .map_err(|e| ErrorMostrador::Actualizador(e.to_string()))?
    else {
        return Ok("No hay actualizaciones pendientes para instalar.".to_string());
    };

    // Respaldo previo automático fuera del lock SQLite antes de descargar e instalar
    let bd_clon = bd.inner().clone();
    let dir_datos = bd.dir_datos().to_path_buf();
    let res_pre = tauri::async_runtime::spawn_blocking(move || {
        crate::reportes::respaldos::crear_respaldo_con_prefijo_sin_lock(
            &bd_clon,
            &dir_datos,
            "pre_update",
            false,
            false,
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Actualizador(format!("Error ejecutando respaldo previo: {e}")))?;
    if let Err(err) = res_pre {
        eprintln!("Error al crear respaldo previo a actualización: {err}");
        return Err(ErrorMostrador::Actualizador(
            "No se pudo crear el respaldo previo; actualización cancelada.".to_string(),
        ));
    }

    actualizacion
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| ErrorMostrador::Actualizador(e.to_string()))?;

    // Detener escáner móvil y cerrar WAL limpiamente antes de reiniciar el proceso
    if let Some(escaner) = app.try_state::<crate::escaner::servidor::GestorEscanerMovil>() {
        escaner.detener_con_motivo(
            "actualizacion",
            "Mostrador se está actualizando y se detuvo el escáner móvil.",
        );
    }
    if let Some(bd) = app.try_state::<BaseDatos>() {
        bd.cerrar_limpiamente();
    }

    app.restart();
}
