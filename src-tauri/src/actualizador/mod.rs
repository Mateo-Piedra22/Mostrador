//! Módulo de verificación e instalación segura de actualizaciones (Tauri Updater v2).
//!
//! Antes de reiniciar la aplicación para aplicar una actualización, emite progreso
//! en vivo (`actualizacion://progreso`), realiza un respaldo previo `pre_update`,
//! detiene el escáner móvil y los hilos de fondo, y hace checkpoint limpio de SQLite WAL
//! para evitar bloqueos sobre `mostrador.db-wal` en Windows.
//!
//! También expone el historial local de versiones embebido desde `CHANGELOG.md`.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::UpdaterExt;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad;

/// Nombre del evento Tauri emitido durante el flujo de instalación de una actualización.
pub const EVENTO_PROGRESO_ACTUALIZACION: &str = "actualizacion://progreso";

/// Contenido de `CHANGELOG.md` embebido en compilación como fuente única de verdad.
const CHANGELOG_MD: &str = include_str!("../../../CHANGELOG.md");

/// Intervalo mínimo entre emisiones de progreso durante la descarga (ms).
const THROTTLE_PROGRESO_MS: u128 = 100;

/// Avance porcentual mínimo para emitir antes de cumplir el intervalo temporal.
const THROTTLE_PROGRESO_PCT: u8 = 2;

/// Etapas del proceso de descarga, instalación y reinicio de una actualización.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FaseActualizacion {
    /// Generación del respaldo preventivo `pre_update` antes de descargar.
    Respaldo,
    /// Descarga del paquete firmado de actualización.
    Descargando,
    /// Verificación y aplicación del instalador descargado.
    Instalando,
    /// Cierre ordenado de workers, SQLite WAL y reinicio de Mostrador.
    Reiniciando,
}

/// Payload del evento Tauri `actualizacion://progreso`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProgresoActualizacion {
    /// Fase actual del proceso de actualización.
    pub fase: FaseActualizacion,
    /// Cantidad acumulada de bytes descargados.
    pub bytes_descargados: u64,
    /// Tamaño total informado por el servidor, si está disponible.
    pub bytes_total: Option<u64>,
    /// Porcentaje entero `0..=100`, si se conoce `bytes_total > 0`.
    pub porcentaje: Option<u8>,
}

/// Subsección temática dentro de una versión del historial de cambios.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeccionChangelog {
    /// Título de la subsección (por ejemplo, `✨ Funcionalidades`).
    pub titulo: String,
    /// Ítems descriptivos de la subsección en texto plano Markdown.
    pub items: Vec<String>,
}

/// Entrada estructurada de una versión en `CHANGELOG.md`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntradaChangelog {
    /// Número de versión semántico (sin prefijo `v`).
    pub version: String,
    /// Fecha de lanzamiento en formato `YYYY-MM-DD`.
    pub fecha: String,
    /// Resumen citado (`> ...`) de la versión, si existe.
    pub resumen: Option<String>,
    /// Secciones e ítems publicados en la versión.
    pub secciones: Vec<SeccionChangelog>,
}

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

/// Controla el throttling de eventos de descarga sin perder el inicio ni el 100 %.
struct ControladorProgreso {
    ultimo_emitido: Option<Instant>,
    ultimo_porcentaje: Option<u8>,
    emitio_inicio: bool,
    emitio_fin: bool,
}

impl ControladorProgreso {
    fn nuevo() -> Self {
        Self {
            ultimo_emitido: None,
            ultimo_porcentaje: None,
            emitio_inicio: false,
            emitio_fin: false,
        }
    }

    fn evaluar(
        &mut self,
        ahora: Instant,
        bytes_descargados: u64,
        bytes_total: Option<u64>,
    ) -> Option<ProgresoActualizacion> {
        let porcentaje = calcular_porcentaje(bytes_descargados, bytes_total);
        let es_inicio = !self.emitio_inicio;
        let es_fin = porcentaje == Some(100) && !self.emitio_fin;
        let paso_tiempo = self.ultimo_emitido.is_some_and(|prev| {
            ahora.saturating_duration_since(prev).as_millis() >= THROTTLE_PROGRESO_MS
        });
        let paso_porcentaje = match (porcentaje, self.ultimo_porcentaje) {
            (Some(actual), Some(previo)) => actual.saturating_sub(previo) >= THROTTLE_PROGRESO_PCT,
            _ => false,
        };

        if !es_inicio && !es_fin && !paso_tiempo && !paso_porcentaje {
            return None;
        }

        self.emitio_inicio = true;
        if porcentaje == Some(100) {
            self.emitio_fin = true;
        }
        self.ultimo_emitido = Some(ahora);
        self.ultimo_porcentaje = porcentaje;

        Some(ProgresoActualizacion {
            fase: FaseActualizacion::Descargando,
            bytes_descargados,
            bytes_total,
            porcentaje,
        })
    }
}

/// Calcula el porcentaje entero `0..=100` usando aritmética `u128` exacta (sin flotantes).
fn calcular_porcentaje(bytes_descargados: u64, bytes_total: Option<u64>) -> Option<u8> {
    let total = bytes_total.filter(|t| *t > 0)?;
    let pct = (u128::from(bytes_descargados) * 100) / u128::from(total);
    u8::try_from(pct.min(100)).ok()
}

/// Normaliza un número de versión quitando espacios y posible prefijo `v`/`V`.
fn normalizar_version(version: &str) -> &str {
    let recortada = version.trim();
    recortada.strip_prefix(['v', 'V']).unwrap_or(recortada)
}

/// Verifica que la versión remota siga coincidiendo con la confirmada por el usuario.
fn validar_version_esperada(
    version_esperada: Option<&str>,
    version_remota: &str,
) -> Result<(), ErrorMostrador> {
    let Some(esperada_raw) = version_esperada else {
        return Ok(());
    };
    let esperada = normalizar_version(esperada_raw);
    if esperada.is_empty() {
        return Ok(());
    }
    let remota = normalizar_version(version_remota);
    if esperada != remota {
        return Err(ErrorMostrador::Actualizador(format!(
            "La versión disponible cambió en el servidor (confirmaste {esperada} y ahora figura {remota}). Revisá las novedades antes de instalar."
        )));
    }
    Ok(())
}

/// Traduce condiciones de error de red/manifest del actualizador a mensajes honestos en `es-AR`.
fn clasificar_detalle_error(
    codigo_http: Option<u16>,
    es_release_no_encontrado: bool,
    es_conexion: bool,
    es_timeout: bool,
    es_target_no_encontrado: bool,
    detalle_texto: &str,
) -> (String, String) {
    let texto_min = detalle_texto.to_lowercase();
    let es_404 = es_release_no_encontrado
        || codigo_http == Some(404)
        || (texto_min.contains("404") && texto_min.contains("latest"));

    if es_404 {
        return (
            "Todavía no hay una versión publicada para descargar (es posible que el último lanzamiento aún esté en borrador).".to_string(),
            "Aún no hay una versión publicada disponible (error 404).".to_string(),
        );
    }
    if es_conexion {
        return (
            "No se pudo conectar con el servidor de actualizaciones. Verificá tu conexión a Internet y volvé a intentar.".to_string(),
            "Sin conexión con el servidor de actualizaciones.".to_string(),
        );
    }
    if es_timeout {
        return (
            "El servidor de actualizaciones tardó demasiado en responder. Volvé a intentar en unos minutos.".to_string(),
            "Tiempo de espera agotado al consultar actualizaciones.".to_string(),
        );
    }
    if es_target_no_encontrado {
        return (
            "Hay una versión publicada, pero todavía no incluye un instalador compatible con este equipo.".to_string(),
            "No hay un instalador compatible para esta plataforma.".to_string(),
        );
    }
    if let Some(codigo) = codigo_http {
        if codigo >= 500 {
            return (
                format!("El servidor de actualizaciones tuvo un problema temporal (HTTP {codigo}). Intentá más tarde."),
                format!("Error del servidor de actualizaciones (HTTP {codigo})."),
            );
        }
    }
    (
        "No se pudo consultar actualizaciones ahora. Verificá tu conexión a Internet o intentá más tarde.".to_string(),
        "No se pudo consultar actualizaciones ahora.".to_string(),
    )
}

/// Extrae el diagnóstico relevante de `tauri_plugin_updater::Error` sin filtrar texto técnico crudo.
fn clasificar_error_actualizador(err: &tauri_plugin_updater::Error) -> (String, String) {
    use tauri_plugin_updater::Error as UpdaterError;
    let detalle = err.to_string();
    match err {
        UpdaterError::ReleaseNotFound => {
            clasificar_detalle_error(None, true, false, false, false, &detalle)
        }
        UpdaterError::TargetNotFound(_) | UpdaterError::TargetsNotFound(_) => {
            clasificar_detalle_error(None, false, false, false, true, &detalle)
        }
        UpdaterError::Reqwest(req_err) => clasificar_detalle_error(
            req_err.status().map(|s| s.as_u16()),
            false,
            req_err.is_connect(),
            req_err.is_timeout(),
            false,
            &detalle,
        ),
        UpdaterError::Network(_) => {
            clasificar_detalle_error(None, false, true, false, false, &detalle)
        }
        _ => clasificar_detalle_error(None, false, false, false, false, &detalle),
    }
}

/// Emite un evento de progreso hacia el frontend registrando cualquier error en stderr.
fn emitir_progreso(app: &AppHandle, progreso: ProgresoActualizacion) {
    if let Err(err) = app.emit(EVENTO_PROGRESO_ACTUALIZACION, progreso) {
        eprintln!("No se pudo emitir el evento {EVENTO_PROGRESO_ACTUALIZACION}: {err}");
    }
}

/// Verifica si una fecha tiene exactamente la forma `YYYY-MM-DD`.
fn es_fecha_iso_simple(fecha: &str) -> bool {
    let bytes = fecha.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(idx, b)| idx == 4 || idx == 7 || b.is_ascii_digit())
}

/// Parsea un encabezado `## [X.Y.Z] (-|—|–) YYYY-MM-DD`.
fn parsear_encabezado_version(linea: &str) -> Option<(String, String)> {
    let resto = linea.strip_prefix("## [")?;
    let (version_raw, despues_corchete) = resto.split_once(']')?;
    let version = version_raw.trim();
    if version.is_empty() {
        return None;
    }
    let tras_espacios = despues_corchete.trim_start();
    let tras_guion = tras_espacios
        .strip_prefix('-')
        .or_else(|| tras_espacios.strip_prefix('\u{2014}'))
        .or_else(|| tras_espacios.strip_prefix('\u{2013}'))?;
    let fecha = tras_guion.trim();
    if !es_fecha_iso_simple(fecha) {
        return None;
    }
    Some((version.to_string(), fecha.to_string()))
}

/// Parsea el contenido Markdown de `CHANGELOG.md` en entradas estructuradas y seguras.
fn parsear_changelog(markdown: &str) -> Vec<EntradaChangelog> {
    let mut entradas: Vec<EntradaChangelog> = Vec::new();
    let mut entrada_actual: Option<EntradaChangelog> = None;
    let mut resumen_lineas: Vec<String> = Vec::new();
    let mut seccion_actual: Option<SeccionChangelog> = None;

    let cerrar_seccion = |entrada: &mut EntradaChangelog,
                          seccion: &mut Option<SeccionChangelog>| {
        if let Some(sec) = seccion.take() {
            if !sec.titulo.is_empty() && !sec.items.is_empty() {
                entrada.secciones.push(sec);
            }
        }
    };

    let cerrar_entrada = |entradas: &mut Vec<EntradaChangelog>,
                          entrada: &mut Option<EntradaChangelog>,
                          resumen: &mut Vec<String>,
                          seccion: &mut Option<SeccionChangelog>| {
        if let Some(mut ent) = entrada.take() {
            cerrar_seccion(&mut ent, seccion);
            if !resumen.is_empty() {
                ent.resumen = Some(resumen.join("\n"));
                resumen.clear();
            }
            entradas.push(ent);
        }
    };

    for linea_raw in markdown.lines() {
        let linea = linea_raw.trim_end_matches('\r');
        let recortada = linea.trim();

        if let Some((version, fecha)) = parsear_encabezado_version(recortada) {
            cerrar_entrada(
                &mut entradas,
                &mut entrada_actual,
                &mut resumen_lineas,
                &mut seccion_actual,
            );
            entrada_actual = Some(EntradaChangelog {
                version,
                fecha,
                resumen: None,
                secciones: Vec::new(),
            });
            continue;
        }

        if recortada.starts_with("## ") {
            cerrar_entrada(
                &mut entradas,
                &mut entrada_actual,
                &mut resumen_lineas,
                &mut seccion_actual,
            );
            continue;
        }

        let Some(ent) = entrada_actual.as_mut() else {
            continue;
        };

        if let Some(titulo_raw) = recortada.strip_prefix("### ") {
            cerrar_seccion(ent, &mut seccion_actual);
            let titulo = titulo_raw.trim();
            if !titulo.is_empty() {
                seccion_actual = Some(SeccionChangelog {
                    titulo: titulo.to_string(),
                    items: Vec::new(),
                });
            }
            continue;
        }

        if seccion_actual.is_none() {
            if let Some(cita_raw) = recortada.strip_prefix('>') {
                let cita = cita_raw.trim();
                if !cita.is_empty() {
                    resumen_lineas.push(cita.to_string());
                }
            }
            continue;
        }

        if let Some(sec) = seccion_actual.as_mut() {
            if let Some(item_raw) = recortada
                .strip_prefix("- ")
                .or_else(|| recortada.strip_prefix("* "))
            {
                let item = item_raw.trim();
                if !item.is_empty() {
                    sec.items.push(item.to_string());
                }
            } else if !recortada.is_empty() && (linea.starts_with("  ") || linea.starts_with('\t'))
            {
                if let Some(ultimo) = sec.items.last_mut() {
                    ultimo.push(' ');
                    ultimo.push_str(recortada);
                }
            }
        }
    }

    cerrar_entrada(
        &mut entradas,
        &mut entrada_actual,
        &mut resumen_lineas,
        &mut seccion_actual,
    );

    entradas
}

/// Devuelve el historial local de versiones embebido desde `CHANGELOG.md`.
/// Accesible tanto con sesión iniciada como antes del login.
#[tauri::command]
pub fn obtener_historial_cambios() -> Vec<EntradaChangelog> {
    parsear_changelog(CHANGELOG_MD)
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
            let (mensaje, error) = clasificar_error_actualizador(&err);
            Ok(EstadoActualizacion {
                version_actual,
                disponible: false,
                version_nueva: None,
                fecha: None,
                notas: None,
                mensaje,
                error: Some(error),
            })
        }
    }
}

/// Descarga, instala la actualización disponible emitiendo progreso en vivo,
/// detiene hilos de fondo, hace checkpoint WAL y reinicia Mostrador.
/// Requiere permiso `config.manage` (`BE-06`).
#[tauri::command]
pub async fn instalar_actualizacion(
    app: AppHandle,
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    version_esperada: Option<String>,
) -> Result<String, ErrorMostrador> {
    bd.con_conexion(|conn| seguridad::exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let bytes_descargados_ref = Arc::new(AtomicU64::new(0));
    let bytes_total_ref = Arc::new(AtomicU64::new(0));
    let limpieza_ejecutada = Arc::new(AtomicBool::new(false));
    let ejecutar_cierre_limpio = {
        let app_cierre = app.clone();
        let bytes_cierre = Arc::clone(&bytes_descargados_ref);
        let total_cierre = Arc::clone(&bytes_total_ref);
        let hecho = Arc::clone(&limpieza_ejecutada);
        move || {
            if hecho.swap(true, Ordering::SeqCst) {
                return;
            }
            let bytes_finales = bytes_cierre.load(Ordering::Relaxed);
            let total_final = match total_cierre.load(Ordering::Relaxed) {
                0 => None,
                t => Some(t),
            };
            emitir_progreso(
                &app_cierre,
                ProgresoActualizacion {
                    fase: FaseActualizacion::Reiniciando,
                    bytes_descargados: bytes_finales,
                    bytes_total: total_final,
                    porcentaje: Some(100),
                },
            );
            // Detener escáner móvil, hilos de fondo y cerrar WAL limpiamente antes de salir/reiniciar.
            if let Some(escaner) =
                app_cierre.try_state::<crate::escaner::servidor::GestorEscanerMovil>()
            {
                escaner.detener_con_motivo(
                    "actualizacion",
                    "Mostrador se está actualizando y se detuvo el escáner móvil.",
                );
            }
            if let Some(ctrl) = app_cierre.try_state::<crate::ControlHilosFondo>() {
                ctrl.detener_y_esperar();
            }
            if let Some(bd_state) = app_cierre.try_state::<BaseDatos>() {
                bd_state.cerrar_limpiamente();
            }
        }
    };

    // En Windows `download_and_install` lanza el instalador y llama `std::process::exit(0)`
    // inmediatamente después de `on_before_exit`, por lo que el cierre limpio debe
    // registrarse en `updater_builder().on_before_exit(...)`.
    let cierre_hook = ejecutar_cierre_limpio.clone();
    let updater = app
        .updater_builder()
        .on_before_exit(cierre_hook)
        .build()
        .map_err(|e| ErrorMostrador::Actualizador(e.to_string()))?;
    let Some(actualizacion) = updater.check().await.map_err(|err| {
        eprintln!("Error al revalidar actualización antes de instalar: {err}");
        let (mensaje, _) = clasificar_error_actualizador(&err);
        ErrorMostrador::Actualizador(mensaje)
    })?
    else {
        return Ok("No hay actualizaciones pendientes para instalar.".to_string());
    };

    validar_version_esperada(version_esperada.as_deref(), &actualizacion.version)?;

    // Notificar respaldo preventivo antes de iniciar `pre_update`
    emitir_progreso(
        &app,
        ProgresoActualizacion {
            fase: FaseActualizacion::Respaldo,
            bytes_descargados: 0,
            bytes_total: None,
            porcentaje: None,
        },
    );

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

    let mut controlador = ControladorProgreso::nuevo();

    let app_chunk = app.clone();
    let bytes_chunk = Arc::clone(&bytes_descargados_ref);
    let total_chunk = Arc::clone(&bytes_total_ref);

    let app_fin = app.clone();
    let bytes_fin = Arc::clone(&bytes_descargados_ref);
    let total_fin = Arc::clone(&bytes_total_ref);

    actualizacion
        .download_and_install(
            move |chunk_len, content_len| {
                let incremento = u64::try_from(chunk_len).unwrap_or(u64::MAX);
                let acumulado = bytes_chunk
                    .fetch_add(incremento, Ordering::Relaxed)
                    .saturating_add(incremento);
                if let Some(total) = content_len {
                    total_chunk.store(total, Ordering::Relaxed);
                }
                let total_conocido = match total_chunk.load(Ordering::Relaxed) {
                    0 => content_len,
                    t => Some(t),
                };
                if let Some(progreso) =
                    controlador.evaluar(Instant::now(), acumulado, total_conocido)
                {
                    emitir_progreso(&app_chunk, progreso);
                }
            },
            move || {
                let descargados = bytes_fin.load(Ordering::Relaxed);
                let total = match total_fin.load(Ordering::Relaxed) {
                    0 => None,
                    t => Some(t),
                };
                emitir_progreso(
                    &app_fin,
                    ProgresoActualizacion {
                        fase: FaseActualizacion::Instalando,
                        bytes_descargados: descargados,
                        bytes_total: total,
                        porcentaje: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|err| {
            eprintln!("Error al descargar o instalar actualización: {err}");
            let (mensaje, _) = clasificar_error_actualizador(&err);
            ErrorMostrador::Actualizador(mensaje)
        })?;

    ejecutar_cierre_limpio();
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn changelog_embebido_parsea_versiones_reales() {
        let entradas = obtener_historial_cambios();
        let versiones: Vec<&str> = entradas.iter().map(|e| e.version.as_str()).collect();
        assert_eq!(
            versiones,
            vec!["0.9.2", "0.9.1", "0.9.0", "0.8.0", "0.7.0", "0.6.0", "0.5.0", "0.4.0"]
        );

        let fechas: Vec<&str> = entradas.iter().map(|e| e.fecha.as_str()).collect();
        assert_eq!(
            fechas,
            vec![
                "2027-01-02",
                "2026-12-29",
                "2026-12-29",
                "2026-12-29",
                "2026-12-28",
                "2026-12-28",
                "2026-12-28",
                "2026-12-27"
            ]
        );

        for entrada in &entradas {
            assert!(
                entrada
                    .resumen
                    .as_deref()
                    .is_some_and(|r| !r.trim().is_empty()),
                "Falta resumen en {}",
                entrada.version
            );
            assert!(
                !entrada.secciones.is_empty(),
                "Faltan secciones en {}",
                entrada.version
            );
            for seccion in &entrada.secciones {
                assert!(!seccion.titulo.is_empty());
                assert!(!seccion.items.is_empty());
            }
        }
    }

    #[test]
    fn parsear_changelog_tolera_guiones_crlf_y_continuaciones() {
        let muestra = concat!(
            "# Historial\r\n",
            "\r\n",
            "## Sin publicar\r\n",
            "- Ignorar\r\n",
            "\r\n",
            "## [1.2.3] - 2026-01-10\r\n",
            "> Línea uno.\r\n",
            "> Línea dos.\r\n",
            "\r\n",
            "### Novedades\r\n",
            "- Primer ítem\r\n",
            "  con continuación.\r\n",
            "\r\n",
            "## [1.2.2] \u{2014} 2026-01-05\r\n",
            "### Arreglos\r\n",
            "* Segundo ítem\r\n",
            "\r\n",
            "## [1.2.1] \u{2013} 2026-01-01\r\n",
            "### Notas\r\n",
            "- Tercer ítem\r\n",
        );

        let entradas = parsear_changelog(muestra);
        assert_eq!(entradas.len(), 3);
        assert_eq!(entradas[0].version, "1.2.3");
        assert_eq!(entradas[0].fecha, "2026-01-10");
        assert_eq!(
            entradas[0].resumen.as_deref(),
            Some("Línea uno.\nLínea dos.")
        );
        assert_eq!(
            entradas[0].secciones[0].items,
            vec!["Primer ítem con continuación."]
        );
        assert_eq!(entradas[1].version, "1.2.2");
        assert_eq!(entradas[1].fecha, "2026-01-05");
        assert_eq!(entradas[1].secciones[0].items, vec!["Segundo ítem"]);
        assert_eq!(entradas[2].version, "1.2.1");
        assert_eq!(entradas[2].fecha, "2026-01-01");
        assert_eq!(entradas[2].secciones[0].items, vec!["Tercer ítem"]);
    }

    #[test]
    fn calcular_porcentaje_es_exacto_y_sin_overflow() {
        assert_eq!(calcular_porcentaje(50, None), None);
        assert_eq!(calcular_porcentaje(50, Some(0)), None);
        assert_eq!(calcular_porcentaje(0, Some(100)), Some(0));
        assert_eq!(calcular_porcentaje(50, Some(100)), Some(50));
        assert_eq!(calcular_porcentaje(1, Some(3)), Some(33));
        assert_eq!(calcular_porcentaje(100, Some(100)), Some(100));
        assert_eq!(calcular_porcentaje(150, Some(100)), Some(100));
        assert_eq!(calcular_porcentaje(u64::MAX / 2, Some(u64::MAX)), Some(49));
    }

    #[test]
    fn controlador_progreso_aplica_throttling_y_garantiza_inicio_y_fin() {
        let mut ctrl = ControladorProgreso::nuevo();
        let t0 = Instant::now();

        let p0 = ctrl.evaluar(t0, 0, Some(1000));
        assert_eq!(
            p0,
            Some(ProgresoActualizacion {
                fase: FaseActualizacion::Descargando,
                bytes_descargados: 0,
                bytes_total: Some(1000),
                porcentaje: Some(0),
            })
        );

        // Avance de 1 % y solo 20 ms: debe omitirse.
        assert_eq!(
            ctrl.evaluar(t0 + Duration::from_millis(20), 10, Some(1000)),
            None
        );

        // Avance acumulado de 2 % antes de 100 ms: debe emitirse.
        let p1 = ctrl.evaluar(t0 + Duration::from_millis(30), 20, Some(1000));
        assert_eq!(p1.as_ref().and_then(|p| p.porcentaje), Some(2));

        // Avance chico (< 2 %) pero tras >= 100 ms: debe emitirse.
        let p2 = ctrl.evaluar(t0 + Duration::from_millis(140), 25, Some(1000));
        assert_eq!(p2.as_ref().and_then(|p| p.porcentaje), Some(2));

        // Preparar en 99 % tras avance >= 2 % y verificar que 100 % se emita siempre aunque falte tiempo y sea +1 %.
        let p99 = ctrl.evaluar(t0 + Duration::from_millis(150), 990, Some(1000));
        assert_eq!(p99.as_ref().and_then(|p| p.porcentaje), Some(99));

        let p100 = ctrl.evaluar(t0 + Duration::from_millis(155), 1000, Some(1000));
        assert_eq!(p100.as_ref().and_then(|p| p.porcentaje), Some(100));

        // Un segundo 100 % inmediato no se duplica.
        assert_eq!(
            ctrl.evaluar(t0 + Duration::from_millis(160), 1000, Some(1000)),
            None
        );
    }

    #[test]
    fn validar_version_esperada_permite_coincidencia_y_bloquea_cambio() {
        assert!(validar_version_esperada(None, "0.8.0").is_ok());
        assert!(validar_version_esperada(Some("   "), "0.8.0").is_ok());
        assert!(validar_version_esperada(Some("0.8.0"), "0.8.0").is_ok());
        assert!(validar_version_esperada(Some("v0.8.0"), "0.8.0").is_ok());
        assert!(validar_version_esperada(Some("0.8.0"), "v0.8.0").is_ok());

        let err = validar_version_esperada(Some("0.8.0"), "0.8.1");
        assert!(err.is_err());
        if let Err(e) = err {
            let texto = e.to_string();
            assert!(texto.contains("0.8.0"));
            assert!(texto.contains("0.8.1"));
        }
    }

    #[test]
    fn clasificar_detalle_error_retorna_mensajes_honestos() {
        let (m404, e404) = clasificar_detalle_error(Some(404), false, false, false, false, "");
        assert!(m404.contains("borrador"));
        assert!(e404.contains("404"));

        let (m_rel, e_rel) = clasificar_detalle_error(None, true, false, false, false, "");
        assert!(m_rel.contains("borrador"));
        assert!(e_rel.contains("404"));

        let (m_conn, e_conn) = clasificar_detalle_error(None, false, true, false, false, "");
        assert!(m_conn.contains("conectar"));
        assert!(e_conn.contains("conexión"));

        let (m_time, _) = clasificar_detalle_error(None, false, false, true, false, "");
        assert!(m_time.contains("tardó demasiado"));

        let (m_tgt, _) = clasificar_detalle_error(None, false, false, false, true, "");
        assert!(m_tgt.contains("instalador compatible"));

        let (m_503, e_503) = clasificar_detalle_error(Some(503), false, false, false, false, "");
        assert!(m_503.contains("HTTP 503"));
        assert!(e_503.contains("HTTP 503"));

        let (m_gen, _) = clasificar_detalle_error(None, false, false, false, false, "fallo");
        assert!(m_gen.contains("No se pudo consultar actualizaciones"));
    }

    #[test]
    fn evento_actualizador_coincide_con_contratos_json() -> Result<(), ErrorMostrador> {
        let raw = include_str!("../../../fixtures/contratos.json");
        let doc: serde_json::Value = serde_json::from_str(raw)?;
        let eventos: Vec<String> = doc["eventos_actualizador"]
            .as_array()
            .ok_or_else(|| ErrorMostrador::Validacion("Falta eventos_actualizador.".to_string()))?
            .iter()
            .map(|v| {
                v.as_str().map(ToString::to_string).ok_or_else(|| {
                    ErrorMostrador::Validacion("Evento actualizador no textual.".to_string())
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        assert_eq!(eventos, vec![EVENTO_PROGRESO_ACTUALIZACION.to_string()]);
        Ok(())
    }

    #[test]
    fn serializacion_progreso_usa_contrato_snake_case() -> Result<(), ErrorMostrador> {
        let payload = ProgresoActualizacion {
            fase: FaseActualizacion::Respaldo,
            bytes_descargados: 1024,
            bytes_total: Some(2048),
            porcentaje: Some(50),
        };
        let json = serde_json::to_value(payload)?;
        assert_eq!(json["fase"], "respaldo");
        assert_eq!(json["bytes_descargados"], 1024);
        assert_eq!(json["bytes_total"], 2048);
        assert_eq!(json["porcentaje"], 50);
        Ok(())
    }
}
