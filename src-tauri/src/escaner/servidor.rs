//! Servidor LAN opt-in bajo demanda: Vía A HTTPS (`48731`) y Vía B HTTP fallback (`48732`).

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Extension, Request, State};
use axum::http::header::{
    HeaderName, HeaderValue, CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{Duration as ChronoDuration, Utc};
use hyper::server::conn::http1;
use hyper_util::rt::TokioIo;
use hyper_util::service::TowerToHyperService;
use rand::RngCore;
use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio_rustls::TlsAcceptor;

use crate::arca::qr_matriz;
use crate::core::fecha::ahora_local_iso;
use crate::db::{perfil, BaseDatos};
use crate::error::ErrorMostrador;
use crate::escaner::certificados::{
    emitir_material_tls_lan, generar_mobileconfig_ios, generar_o_cargar_ca,
};
use crate::escaner::webapp_movil::{CSS_MOVIL, HTML_VIA_A, HTML_VIA_B, JS_MOVIL};
use crate::escaner::{
    self, DispositivoEscaner, EstadoServidorEscaner, EventoExpiradoEscanerMovil,
    EventoLecturaEscanerMovil, EventoPorVencerEscanerMovil, ModoEscanerMovil, MAX_DECODE_BYTES,
    PUERTO_HTTPS_DEFECTO, PUERTO_HTTP_FALLBACK_DEFECTO,
};

const CSP_MOVIL: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'";

/// Segundos antes del vencimiento en que se emite el aviso previo al corte.
const AVISO_PREVIO_SEGUNDOS: i64 = 60;
/// Tiempo máximo de inactividad de un dispositivo antes de liberar su cupo.
const INACTIVIDAD_PURGA_SEGUNDOS: u64 = 15 * 60;
/// Retención de cubetas inactivas del limitador de tasa.
const RETENCION_LIMITADOR_SEGUNDOS: u64 = 15 * 60;
/// Cantidad máxima de dispositivos vinculados simultáneamente.
pub(crate) const MAX_DISPOSITIVOS: usize = 12;
/// Máximo de conexiones TCP concurrentes entre HTTPS y HTTP fallback.
const MAX_CONEXIONES_TCP: usize = 64;
/// Máximo de tareas `spawn_blocking` concurrentes (decodificación, imágenes, consultas BD).
const MAX_TAREAS_BLOCKING: usize = 8;
/// Tiempo máximo para leer encabezados HTTP (protección contra slowloris).
const TIMEOUT_HEADER_HTTP: Duration = Duration::from_secs(10);
/// Tiempo máximo total de lectura/escritura de una conexión HTTP/1.1.
const TIMEOUT_CONEXION_HTTP: Duration = Duration::from_secs(30);
/// Tamaño máximo de buffer HTTP/1.1 en bytes.
const MAX_HTTP_BUF_BYTES: usize = 64 * 1024;

/// Limitador de tasa en memoria por `(ip, bucket)` con ventana deslizante simple.
#[derive(Default)]
pub struct LimitadorTasa {
    cubetas: HashMap<(IpAddr, String), (Instant, u32)>,
}

impl LimitadorTasa {
    /// Crea un limitador vacío.
    #[must_use]
    pub fn nuevo() -> Self {
        Self::default()
    }

    /// Devuelve `true` si el request entra dentro de `max_hits` por `ventana_seg`.
    pub fn permitir(&mut self, ip: IpAddr, bucket: &str, max_hits: u32, ventana_seg: u64) -> bool {
        self.permitir_en(ip, bucket, max_hits, ventana_seg, Instant::now())
    }

    /// Variante testeable de [`Self::permitir`] con instante explícito.
    pub(crate) fn permitir_en(
        &mut self,
        ip: IpAddr,
        bucket: &str,
        max_hits: u32,
        ventana_seg: u64,
        ahora: Instant,
    ) -> bool {
        let clave = (ip, bucket.to_string());
        let entry = self.cubetas.entry(clave).or_insert((ahora, 0));
        if ahora.saturating_duration_since(entry.0) >= Duration::from_secs(ventana_seg) {
            *entry = (ahora, 1);
            return true;
        }
        if entry.1 >= max_hits {
            return false;
        }
        entry.1 += 1;
        true
    }

    /// Elimina cubetas sin actividad reciente para evitar crecimiento indefinido en memoria.
    pub fn podar(&mut self, ahora: Instant) {
        self.podar_con_retencion(ahora, Duration::from_secs(RETENCION_LIMITADOR_SEGUNDOS));
    }

    /// Variante testeable de [`Self::podar`] con retención explícita.
    pub(crate) fn podar_con_retencion(&mut self, ahora: Instant, retencion: Duration) {
        self.cubetas
            .retain(|_, (inicio, _)| ahora.saturating_duration_since(*inicio) < retencion);
    }

    /// Cantidad de cubetas actualmente en memoria (solo para pruebas).
    #[cfg(test)]
    pub(crate) fn cantidad_cubetas(&self) -> usize {
        self.cubetas.len()
    }
}

/// Dispositivo vinculado a una sesión activa del escáner móvil.
pub(crate) struct DispositivoInterno {
    pub(crate) id: String,
    pub(crate) token_dispositivo: String,
    pub(crate) nombre: String,
    pub(crate) ip: String,
    pub(crate) aprobado: bool,
    pub(crate) codigo_sas: String,
    pub(crate) lecturas: u64,
    pub(crate) ultima_actividad: String,
    pub(crate) ultimo_instant: Instant,
    /// Vencimiento opcional propio; si es `None` hereda el de la sesión.
    pub(crate) expira_en_utc: Option<chrono::DateTime<Utc>>,
}

/// Dispositivo ya autenticado y aprobado inyectado por el middleware pre-auth.
#[derive(Clone)]
struct DispositivoAutenticado {
    id: String,
    nombre: String,
    modo: ModoEscanerMovil,
}

/// Guardia RAII para contabilizar conexiones HTTP en vuelo y drenarlas al detener.
struct GuardConexion(Arc<AtomicUsize>);

impl GuardConexion {
    fn entrar(contador: &Arc<AtomicUsize>) -> Self {
        contador.fetch_add(1, AtomicOrdering::SeqCst);
        Self(Arc::clone(contador))
    }
}

impl Drop for GuardConexion {
    fn drop(&mut self) {
        self.0.fetch_sub(1, AtomicOrdering::SeqCst);
    }
}

struct SesionActiva {
    ip_lan: String,
    puerto_https: u16,
    puerto_http: u16,
    token_maestro: String,
    modo: ModoEscanerMovil,
    nombre_comercio: String,
    ca_der: Vec<u8>,
    expira_en_iso: String,
    expira_en_utc: chrono::DateTime<Utc>,
    aviso_en_utc: chrono::DateTime<Utc>,
    aviso_emitido: bool,
    ttl_min: i64,
    dispositivos: Vec<DispositivoInterno>,
    limitador: LimitadorTasa,
    shutdown_tx: watch::Sender<bool>,
    app: Option<AppHandle>,
    conexiones_activas: Arc<AtomicUsize>,
}

impl SesionActiva {
    /// Elimina solo dispositivos **pendientes** sin actividad dentro de `timeout`.
    /// Los dispositivos ya aprobados permanecen válidos mientras la sesión siga activa (`N-P1-19`).
    fn purgar_dispositivos_inactivos(
        &mut self,
        ahora_instant: Instant,
        timeout: Duration,
    ) -> usize {
        purgar_dispositivos(&mut self.dispositivos, ahora_instant, timeout)
    }
}

/// Purga únicamente dispositivos **no aprobados** (`!d.aprobado`) inactivos dentro de `timeout`.
/// Los dispositivos aprobados nunca se purgan durante la vigencia de la sesión (`N-P1-19`).
pub(crate) fn purgar_dispositivos(
    dispositivos: &mut Vec<DispositivoInterno>,
    ahora_instant: Instant,
    timeout: Duration,
) -> usize {
    let antes = dispositivos.len();
    dispositivos.retain(|d| {
        d.aprobado || ahora_instant.saturating_duration_since(d.ultimo_instant) <= timeout
    });
    antes.saturating_sub(dispositivos.len())
}

/// Calcula el instante del aviso previo al corte (`expira - 60 s`).
pub(crate) fn calcular_aviso_en_utc(expira_en_utc: chrono::DateTime<Utc>) -> chrono::DateTime<Utc> {
    expira_en_utc - ChronoDuration::seconds(AVISO_PREVIO_SEGUNDOS)
}

/// Segundos restantes hasta el vencimiento (nunca negativos).
pub(crate) fn segundos_restantes(
    ahora: chrono::DateTime<Utc>,
    expira_en_utc: chrono::DateTime<Utc>,
) -> i64 {
    (expira_en_utc - ahora).num_seconds().max(0)
}

/// Código de estado de la sesión móvil: `"OK"`, `"AVISO_CORTE"` o `"SESION_EXPIRADA"`.
pub(crate) fn codigo_estado_sesion(
    ahora: chrono::DateTime<Utc>,
    aviso_en_utc: chrono::DateTime<Utc>,
    expira_en_utc: chrono::DateTime<Utc>,
) -> &'static str {
    if ahora >= expira_en_utc {
        "SESION_EXPIRADA"
    } else if ahora >= aviso_en_utc {
        "AVISO_CORTE"
    } else {
        "OK"
    }
}

/// Devuelve `true` si la sesión ya alcanzó su instante de expiración.
pub(crate) fn sesion_expirada(
    ahora: chrono::DateTime<Utc>,
    expira_en_utc: chrono::DateTime<Utc>,
) -> bool {
    ahora >= expira_en_utc
}

/// Devuelve `true` si el dispositivo venció (por su vencimiento propio o el de la sesión).
pub(crate) fn dispositivo_expirado(
    ahora: chrono::DateTime<Utc>,
    expira_dispositivo: Option<chrono::DateTime<Utc>>,
    expira_sesion: chrono::DateTime<Utc>,
) -> bool {
    ahora >= expira_dispositivo.unwrap_or(expira_sesion)
}

/// Construye el JSON de contrato de `GET /api/estado` (función pura testeable).
pub(crate) fn estado_json(
    estado_dispositivo: &str,
    modo: ModoEscanerMovil,
    nombre_comercio: &str,
    expira_en_utc: chrono::DateTime<Utc>,
    aviso_en_utc: chrono::DateTime<Utc>,
    ahora: chrono::DateTime<Utc>,
) -> serde_json::Value {
    let codigo = codigo_estado_sesion(ahora, aviso_en_utc, expira_en_utc);
    serde_json::json!({
        "ok": true,
        "activo": true,
        "estado": estado_dispositivo,
        "modo": modo.as_str(),
        "nombre_comercio": nombre_comercio,
        "expira_en_utc": expira_en_utc.to_rfc3339(),
        "segundos_restantes": segundos_restantes(ahora, expira_en_utc),
        "aviso_corte": codigo == "AVISO_CORTE",
        "codigo": codigo
    })
}

/// Acción que debe ejecutar el temporizador de sesión en cada tick.
enum AccionTick {
    SinSesion,
    Nada,
    Aviso(EventoPorVencerEscanerMovil),
    Expirado,
}

/// Estado global thread-safe del servidor LAN de escáner móvil administrado por Tauri.
#[derive(Clone, Default)]
pub struct GestorEscanerMovil {
    inner: Arc<Mutex<Option<SesionActiva>>>,
}

#[derive(Clone)]
struct ContextoHttp {
    gestor: GestorEscanerMovil,
    bd: BaseDatos,
    sem_blocking: Arc<tokio::sync::Semaphore>,
}

impl GestorEscanerMovil {
    /// Crea un gestor detenido por defecto (cero puertos abiertos al iniciar Mostrador).
    #[must_use]
    pub fn nuevo() -> Self {
        Self::default()
    }

    /// Inicia el servidor HTTPS (Vía A) y HTTP fallback (Vía B) bajo demanda.
    pub async fn iniciar(
        &self,
        app: AppHandle,
        bd: BaseDatos,
        ip_lan_opt: Option<String>,
        modo: ModoEscanerMovil,
        ttl_min: Option<i64>,
    ) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        self.detener_con_motivo("manual", "Reiniciando el servidor del escáner móvil.");

        let interfaces = escaner::listar_interfaces_privadas();
        let ip_str = match ip_lan_opt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(sel) => {
                let ip_p: IpAddr = sel.parse().map_err(|_| {
                    ErrorMostrador::Validacion("Dirección IP LAN inválida.".to_string())
                })?;
                if !escaner::es_ip_privada_rfc1918(ip_p) {
                    return Err(ErrorMostrador::Validacion(
                        "Solo se permiten direcciones IP privadas RFC1918 (192.168.x.x, 10.x.x.x, 172.16–31.x.x).".to_string(),
                    ));
                }
                ip_p.to_string()
            }
            None => interfaces.first().map(|i| i.ip.clone()).ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "No se detectó ninguna red Wi-Fi o Ethernet privada (RFC1918).".to_string(),
                )
            })?,
        };
        let ip_bind: IpAddr = ip_str
            .parse()
            .map_err(|_| ErrorMostrador::Validacion("IP LAN inválida.".to_string()))?;

        let nombre_comercio = bd.con_conexion(|conn| {
            Ok(perfil::obtener_perfil_completo(conn)
                .map(|p| p.nombre_comercio)
                .unwrap_or_else(|_| "Mostrador".to_string()))
        })?;

        let dir_datos = bd.dir_datos().to_path_buf();
        let mut ips_san: Vec<IpAddr> = interfaces
            .iter()
            .filter_map(|i| i.ip.parse::<IpAddr>().ok())
            .collect();
        if !ips_san.contains(&ip_bind) {
            ips_san.push(ip_bind);
        }

        let nombre_clon = nombre_comercio.clone();
        let tls_material = tokio::task::spawn_blocking(move || {
            let ca = generar_o_cargar_ca(&dir_datos, &nombre_clon)?;
            emitir_material_tls_lan(&ca, &ips_san)
        })
        .await
        .map_err(|e| ErrorMostrador::Io(format!("Error preparando TLS LAN: {e}")))??;

        let listener_https = TcpListener::bind(SocketAddr::new(ip_bind, PUERTO_HTTPS_DEFECTO))
            .await
            .map_err(|e| {
                ErrorMostrador::Io(format!(
                    "No se pudo abrir el puerto HTTPS {PUERTO_HTTPS_DEFECTO} en {ip_str}: {e}"
                ))
            })?;
        let listener_http =
            TcpListener::bind(SocketAddr::new(ip_bind, PUERTO_HTTP_FALLBACK_DEFECTO))
                .await
                .map_err(|e| {
                    ErrorMostrador::Io(format!(
                "No se pudo abrir el puerto HTTP {PUERTO_HTTP_FALLBACK_DEFECTO} en {ip_str}: {e}"
            ))
                })?;

        let mut token_bytes = [0_u8; 32];
        rand::thread_rng().fill_bytes(&mut token_bytes);
        let token_maestro = URL_SAFE_NO_PAD.encode(token_bytes);

        let mins = ttl_min.unwrap_or(60).clamp(5, 720);
        let expira_en_utc = Utc::now() + ChronoDuration::minutes(mins);
        let expira_en_iso = expira_en_utc.to_rfc3339();
        let aviso_en_utc = calcular_aviso_en_utc(expira_en_utc);
        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let conexiones_activas = Arc::new(AtomicUsize::new(0));

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            *guard = Some(SesionActiva {
                ip_lan: ip_str,
                puerto_https: PUERTO_HTTPS_DEFECTO,
                puerto_http: PUERTO_HTTP_FALLBACK_DEFECTO,
                token_maestro,
                modo,
                nombre_comercio,
                ca_der: tls_material.ca_der,
                expira_en_iso,
                expira_en_utc,
                aviso_en_utc,
                aviso_emitido: false,
                ttl_min: mins,
                dispositivos: Vec::new(),
                limitador: LimitadorTasa::nuevo(),
                shutdown_tx: shutdown_tx.clone(),
                app: Some(app),
                conexiones_activas: Arc::clone(&conexiones_activas),
            });
        }

        let ctx_http = ContextoHttp {
            gestor: self.clone(),
            bd: bd.clone(),
            sem_blocking: Arc::new(tokio::sync::Semaphore::new(MAX_TAREAS_BLOCKING)),
        };
        let router = construir_router(ctx_http);
        let acceptor = TlsAcceptor::from(tls_material.server_config);
        let sem_tcp = Arc::new(tokio::sync::Semaphore::new(MAX_CONEXIONES_TCP));

        // Listener HTTPS (Vía A)
        let router_https = router.clone();
        let mut rx_https = shutdown_rx.clone();
        let conns_https = Arc::clone(&conexiones_activas);
        let sem_tcp_https = Arc::clone(&sem_tcp);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = rx_https.changed() => {
                        if *rx_https.borrow() {
                            break;
                        }
                    }
                    res = listener_https.accept() => {
                        let Ok((stream, peer)) = res else { break; };
                        let Ok(permiso_tcp) = Arc::clone(&sem_tcp_https).try_acquire_owned() else {
                            drop(stream);
                            continue;
                        };
                        let acc = acceptor.clone();
                        let app_conn = router_https.clone().layer(Extension(peer.ip()));
                        let mut rx_conn = rx_https.clone();
                        let conns_item = Arc::clone(&conns_https);
                        tauri::async_runtime::spawn(async move {
                            let _permiso_tcp = permiso_tcp;
                            let _guard_conn = GuardConexion::entrar(&conns_item);
                            let Ok(Ok(tls_stream)) = tokio::time::timeout(
                                Duration::from_secs(10),
                                acc.accept(stream),
                            ).await else { return; };
                            let io = TokioIo::new(tls_stream);
                            let svc = TowerToHyperService::new(app_conn);
                            let mut builder = http1::Builder::new();
                            builder
                                .keep_alive(false)
                                .header_read_timeout(TIMEOUT_HEADER_HTTP)
                                .max_buf_size(MAX_HTTP_BUF_BYTES);
                            let mut conn = Box::pin(builder.serve_connection(io, svc));
                            tokio::select! {
                                _ = tokio::time::timeout(TIMEOUT_CONEXION_HTTP, &mut conn) => {}
                                _ = rx_conn.changed() => {
                                    // Margen corto de drenado para respuestas en vuelo.
                                    let _drenado = tokio::time::timeout(Duration::from_millis(500), conn).await;
                                }
                            }
                        });
                    }
                }
            }
        });

        // Listener HTTP fallback (Vía B + descarga certificado)
        let mut rx_http = shutdown_rx.clone();
        let conns_http = Arc::clone(&conexiones_activas);
        let sem_tcp_http = Arc::clone(&sem_tcp);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = rx_http.changed() => {
                        if *rx_http.borrow() {
                            break;
                        }
                    }
                    res = listener_http.accept() => {
                        let Ok((stream, peer)) = res else { break; };
                        let Ok(permiso_tcp) = Arc::clone(&sem_tcp_http).try_acquire_owned() else {
                            drop(stream);
                            continue;
                        };
                        let app_conn = router.clone().layer(Extension(peer.ip()));
                        let mut rx_conn = rx_http.clone();
                        let conns_item = Arc::clone(&conns_http);
                        tauri::async_runtime::spawn(async move {
                            let _permiso_tcp = permiso_tcp;
                            let _guard_conn = GuardConexion::entrar(&conns_item);
                            let io = TokioIo::new(stream);
                            let svc = TowerToHyperService::new(app_conn);
                            let mut builder = http1::Builder::new();
                            builder
                                .keep_alive(false)
                                .header_read_timeout(TIMEOUT_HEADER_HTTP)
                                .max_buf_size(MAX_HTTP_BUF_BYTES);
                            let mut conn = Box::pin(builder.serve_connection(io, svc));
                            tokio::select! {
                                _ = tokio::time::timeout(TIMEOUT_CONEXION_HTTP, &mut conn) => {}
                                _ = rx_conn.changed() => {
                                    let _drenado = tokio::time::timeout(Duration::from_millis(500), conn).await;
                                }
                            }
                        });
                    }
                }
            }
        });

        // Temporizador de sesión: aviso a los 60 s previos, corte al vencer y purga periódica.
        let gestor_ttl = self.clone();
        let mut rx_ttl = shutdown_rx;
        tauri::async_runtime::spawn(async move {
            let mut intervalo = tokio::time::interval(Duration::from_secs(1));
            intervalo.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut ticks_desde_purga: u32 = 0;
            loop {
                tokio::select! {
                    cambio = rx_ttl.changed() => {
                        if cambio.is_err() || *rx_ttl.borrow() {
                            break;
                        }
                    }
                    _ = intervalo.tick() => {
                        ticks_desde_purga = ticks_desde_purga.wrapping_add(1);
                        let hacer_purga = ticks_desde_purga >= 60;
                        if hacer_purga {
                            ticks_desde_purga = 0;
                        }
                        let ahora = Utc::now();
                        let accion = {
                            let Ok(mut guard) = gestor_ttl.inner.lock() else {
                                break;
                            };
                            match guard.as_mut() {
                                None => AccionTick::SinSesion,
                                Some(ses) => {
                                    if hacer_purga {
                                        let ahora_instant = Instant::now();
                                        ses.limitador.podar(ahora_instant);
                                        ses.purgar_dispositivos_inactivos(
                                            ahora_instant,
                                            Duration::from_secs(INACTIVIDAD_PURGA_SEGUNDOS),
                                        );
                                    }
                                    if sesion_expirada(ahora, ses.expira_en_utc) {
                                        AccionTick::Expirado
                                    } else if ahora >= ses.aviso_en_utc && !ses.aviso_emitido {
                                        ses.aviso_emitido = true;
                                        AccionTick::Aviso(EventoPorVencerEscanerMovil {
                                            expira_en_utc: ses.expira_en_utc.to_rfc3339(),
                                            segundos_restantes: segundos_restantes(
                                                ahora,
                                                ses.expira_en_utc,
                                            ),
                                            modo: ses.modo,
                                            nombre_comercio: ses.nombre_comercio.clone(),
                                        })
                                    } else {
                                        AccionTick::Nada
                                    }
                                }
                            }
                        };
                        match accion {
                            AccionTick::SinSesion => break,
                            AccionTick::Nada => {}
                            AccionTick::Aviso(payload) => {
                                let app_opt = gestor_ttl
                                    .inner
                                    .lock()
                                    .ok()
                                    .and_then(|g| g.as_ref().and_then(|s| s.app.clone()));
                                if let Some(app_ev) = app_opt {
                                    if let Err(err) =
                                        app_ev.emit("escaner-movil://por-vencer", payload)
                                    {
                                        eprintln!(
                                            "No se pudo emitir el evento escaner-movil://por-vencer: {err}"
                                        );
                                    }
                                }
                            }
                            AccionTick::Expirado => {
                                gestor_ttl.detener_con_motivo(
                                    "ttl_expirado",
                                    "Se alcanzó el tiempo límite de la sesión del escáner móvil.",
                                );
                                break;
                            }
                        }
                    }
                }
            }
        });

        self.obtener_estado(&bd)
    }

    /// Detiene listeners con drenado acotado, revoca tokens y emite `escaner-movil://expirado`
    /// si había una sesión activa (`N-P1-17`, `N-P1-19`).
    pub fn detener_con_motivo(&self, motivo: &str, mensaje: &str) {
        let sesion_opt = self.inner.lock().ok().and_then(|mut guard| guard.take());
        let Some(ses) = sesion_opt else {
            return;
        };
        if let Err(err) = ses.shutdown_tx.send(true) {
            eprintln!("Aviso deteniendo servidor escáner móvil: {err}");
        }
        if let Some(app_ev) = ses.app {
            if let Err(err) = app_ev.emit(
                "escaner-movil://expirado",
                EventoExpiradoEscanerMovil {
                    motivo: motivo.to_string(),
                    mensaje: mensaje.to_string(),
                },
            ) {
                eprintln!("No se pudo emitir el evento escaner-movil://expirado: {err}");
            }
        }
        // Drenado graceful acotado (máx. 600 ms) para no cortar respuestas HTTP en vuelo.
        let limite = Instant::now() + Duration::from_millis(600);
        while ses.conexiones_activas.load(AtomicOrdering::SeqCst) > 0 && Instant::now() < limite {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Detiene listeners y revoca tokens efímeros en memoria de forma síncrona (motivo `"manual"`).
    pub fn detener_sincrono(&self) {
        self.detener_con_motivo("manual", "El servidor del escáner móvil se detuvo.");
    }

    /// Extiende la vigencia de la sesión activa, regenera el token maestro y devuelve el estado.
    ///
    /// `minutos` se acota a `5..=720`; si es `None` conserva el TTL configurado al iniciar.
    /// Si la sesión ya venció, la detiene limpiamente y devuelve `SESION_EXPIRADA`.
    pub fn extender_sesion(
        &self,
        bd: &BaseDatos,
        minutos: Option<i64>,
    ) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        let vencida = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            let Some(ref mut ses) = *guard else {
                return Err(ErrorMostrador::Validacion(
                    "El servidor de escáner móvil no está encendido.".to_string(),
                ));
            };
            let ahora = Utc::now();
            if sesion_expirada(ahora, ses.expira_en_utc) {
                true
            } else {
                let mins = minutos.unwrap_or(ses.ttl_min).clamp(5, 720);
                let expira_en_utc = ahora + ChronoDuration::minutes(mins);
                let mut token_bytes = [0_u8; 32];
                rand::thread_rng().fill_bytes(&mut token_bytes);
                let token_maestro = URL_SAFE_NO_PAD.encode(token_bytes);
                ses.ttl_min = mins;
                ses.expira_en_utc = expira_en_utc;
                ses.expira_en_iso = expira_en_utc.to_rfc3339();
                ses.aviso_en_utc = calcular_aviso_en_utc(expira_en_utc);
                ses.aviso_emitido = false;
                ses.token_maestro = token_maestro;
                false
            }
        };
        if vencida {
            self.detener_con_motivo(
                "ttl_expirado",
                "La sesión del escáner móvil venció. Iniciá una nueva sesión.",
            );
            return Err(ErrorMostrador::SesionExpirada(
                "La sesión del escáner venció. Volvé a escanear el QR.".to_string(),
            ));
        }
        self.obtener_estado(bd)
    }

    /// Cambia el modo operativo del servidor activo.
    pub fn cambiar_modo(
        &self,
        bd: &BaseDatos,
        modo: ModoEscanerMovil,
    ) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            if let Some(ref mut ses) = *guard {
                ses.modo = modo;
            } else {
                return Err(ErrorMostrador::Validacion(
                    "El servidor de escáner móvil no está encendido.".to_string(),
                ));
            }
        }
        self.obtener_estado(bd)
    }

    /// Aprueba un dispositivo pendiente tras verificar el SAS de 4 dígitos.
    pub fn aprobar_dispositivo(
        &self,
        bd: &BaseDatos,
        dispositivo_id: &str,
    ) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            let Some(ref mut ses) = *guard else {
                return Err(ErrorMostrador::Validacion(
                    "El servidor de escáner móvil está apagado.".to_string(),
                ));
            };
            let Some(disp) = ses.dispositivos.iter_mut().find(|d| d.id == dispositivo_id) else {
                return Err(ErrorMostrador::NoEncontrado(format!(
                    "Dispositivo '{dispositivo_id}'"
                )));
            };
            disp.aprobado = true;
            disp.ultima_actividad = ahora_local_iso();
            disp.ultimo_instant = Instant::now();
        }
        self.obtener_estado(bd)
    }

    /// Revoca un dispositivo concreto (si `dispositivo_id == "*"`, revoca todos).
    pub fn revocar_dispositivo(
        &self,
        bd: &BaseDatos,
        dispositivo_id: &str,
    ) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            if let Some(ref mut ses) = *guard {
                if dispositivo_id == "*" {
                    ses.dispositivos.clear();
                } else {
                    ses.dispositivos.retain(|d| d.id != dispositivo_id);
                }
            }
        }
        self.obtener_estado(bd)
    }

    /// Construye el DTO público de estado del servidor para el modal de escritorio.
    pub fn obtener_estado(&self, bd: &BaseDatos) -> Result<EstadoServidorEscaner, ErrorMostrador> {
        let conteos_pendientes = bd
            .con_conexion(|conn| escaner::contar_conteos_pendientes(conn))
            .unwrap_or(0);
        let interfaces_disponibles = escaner::listar_interfaces_privadas();
        let comando_firewall =
            escaner::comando_firewall_windows(PUERTO_HTTPS_DEFECTO, PUERTO_HTTP_FALLBACK_DEFECTO);

        let expirado = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
            guard
                .as_ref()
                .is_some_and(|s| Utc::now() >= s.expira_en_utc)
        };
        if expirado {
            self.detener_con_motivo(
                "ttl_expirado",
                "Se alcanzó el tiempo límite de la sesión del escáner móvil.",
            );
        }

        let guard = self
            .inner
            .lock()
            .map_err(|_| ErrorMostrador::Io("Lock de escáner móvil".to_string()))?;
        let Some(ref ses) = *guard else {
            return Ok(EstadoServidorEscaner {
                activo: false,
                ip_lan: None,
                interfaces_disponibles,
                puerto_https: PUERTO_HTTPS_DEFECTO,
                puerto_http_fallback: PUERTO_HTTP_FALLBACK_DEFECTO,
                url_https: None,
                url_http_fallback: None,
                url_cert_crt: None,
                url_cert_ios: None,
                qr_https: None,
                qr_http_fallback: None,
                modo: ModoEscanerMovil::PosVenta,
                expira_en: None,
                dispositivos: Vec::new(),
                conteos_pendientes,
                comando_firewall,
            });
        };

        let url_https = format!(
            "https://{}:{}/s#{}",
            ses.ip_lan, ses.puerto_https, ses.token_maestro
        );
        let url_http = format!(
            "http://{}:{}/f#{}",
            ses.ip_lan, ses.puerto_http, ses.token_maestro
        );
        let url_cert_crt = format!("http://{}:{}/cert.crt", ses.ip_lan, ses.puerto_http);
        let url_cert_ios = format!(
            "http://{}:{}/mostrador-ca.mobileconfig",
            ses.ip_lan, ses.puerto_http
        );
        let qr_https = qr_matriz::generar_qr_svg_geometria(&url_https).ok();
        let qr_http_fallback = qr_matriz::generar_qr_svg_geometria(&url_http).ok();
        let ahora = Instant::now();
        let dispositivos = ses
            .dispositivos
            .iter()
            .map(|d| DispositivoEscaner {
                id: d.id.clone(),
                nombre: d.nombre.clone(),
                ip: d.ip.clone(),
                estado: if d.aprobado {
                    "aprobado".to_string()
                } else {
                    "pendiente".to_string()
                },
                codigo_sas: d.codigo_sas.clone(),
                conectado: ahora.duration_since(d.ultimo_instant) < Duration::from_secs(30),
                lecturas: d.lecturas,
                ultima_actividad: d.ultima_actividad.clone(),
            })
            .collect();

        Ok(EstadoServidorEscaner {
            activo: true,
            ip_lan: Some(ses.ip_lan.clone()),
            interfaces_disponibles,
            puerto_https: ses.puerto_https,
            puerto_http_fallback: ses.puerto_http,
            url_https: Some(url_https),
            url_http_fallback: Some(url_http),
            url_cert_crt: Some(url_cert_crt),
            url_cert_ios: Some(url_cert_ios),
            qr_https,
            qr_http_fallback,
            modo: ses.modo,
            expira_en: Some(ses.expira_en_iso.clone()),
            dispositivos,
            conteos_pendientes,
            comando_firewall,
        })
    }
}

fn con_headers_seguridad(mut resp: Response) -> Response {
    let h = resp.headers_mut();
    h.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    h.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP_MOVIL));
    resp
}

fn codigo_error_por_status(status: StatusCode) -> &'static str {
    match status {
        StatusCode::BAD_REQUEST => "SOLICITUD_INVALIDA",
        StatusCode::UNAUTHORIZED => "NO_AUTORIZADO",
        StatusCode::FORBIDDEN => "PROHIBIDO",
        StatusCode::NOT_FOUND => "NO_ENCONTRADO",
        StatusCode::GONE => "SESION_EXPIRADA",
        StatusCode::TOO_MANY_REQUESTS => "DEMASIADOS_INTENTOS",
        StatusCode::SERVICE_UNAVAILABLE => "SERVIDOR_DETENIDO",
        _ => "ERROR_INTERNO",
    }
}

fn respuesta_error_codigo(status: StatusCode, codigo: &str, msg: &str) -> Response {
    con_headers_seguridad(
        (
            status,
            Json(serde_json::json!({ "ok": false, "codigo": codigo, "error": msg })),
        )
            .into_response(),
    )
}

fn respuesta_error(status: StatusCode, msg: &str) -> Response {
    respuesta_error_codigo(status, codigo_error_por_status(status), msg)
}

fn respuesta_sesion_expirada() -> Response {
    respuesta_error_codigo(
        StatusCode::GONE,
        "SESION_EXPIRADA",
        "La sesión del escáner venció. Volvé a escanear el QR.",
    )
}

fn extraer_bearer(headers: &HeaderMap) -> Option<&str> {
    let val = headers.get("authorization")?.to_str().ok()?;
    val.strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn construir_router(ctx: ContextoHttp) -> Router {
    let rutas_lectura = Router::new()
        .route(
            "/api/lectura",
            post(ruta_lectura).layer(DefaultBodyLimit::max(4_500_000)),
        )
        .layer(middleware::from_fn_with_state(
            ctx.clone(),
            middleware_preauth_lectura,
        ));
    let rutas_imagen = Router::new()
        .route(
            "/api/decodificar-imagen",
            post(ruta_decodificar_imagen).layer(DefaultBodyLimit::max(MAX_DECODE_BYTES)),
        )
        .layer(middleware::from_fn_with_state(
            ctx.clone(),
            middleware_preauth_imagen,
        ));
    Router::new()
        .route("/", get(ruta_via_a))
        .route("/s", get(ruta_via_a))
        .route("/f", get(ruta_via_b))
        .route("/estilos.css", get(ruta_css))
        .route("/app.js", get(ruta_js))
        .route("/cert.crt", get(ruta_cert_crt))
        .route("/mostrador-ca.mobileconfig", get(ruta_mobileconfig))
        .route(
            "/api/emparejar",
            post(ruta_emparejar).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route("/api/estado", get(ruta_estado))
        .merge(rutas_lectura)
        .merge(rutas_imagen)
        .with_state(ctx)
}

/// Construye un router real para pruebas de integración TCP en `127.0.0.1:0` (sin Tauri `AppHandle`).
#[cfg(test)]
pub(crate) fn construir_router_prueba(gestor: GestorEscanerMovil, bd: BaseDatos) -> Router {
    construir_router(ContextoHttp {
        gestor,
        bd,
        sem_blocking: Arc::new(tokio::sync::Semaphore::new(MAX_TAREAS_BLOCKING)),
    })
}

/// Inicializa una sesión activa sintética para pruebas TCP reales (`axum`).
#[cfg(test)]
pub(crate) fn instalar_sesion_prueba(
    gestor: &GestorEscanerMovil,
    modo: ModoEscanerMovil,
    expira_en_utc: chrono::DateTime<Utc>,
    token_dispositivo: &str,
) {
    let (shutdown_tx, _rx) = watch::channel(false);
    if let Ok(mut guard) = gestor.inner.lock() {
        *guard = Some(SesionActiva {
            ip_lan: "127.0.0.1".to_string(),
            puerto_https: PUERTO_HTTPS_DEFECTO,
            puerto_http: PUERTO_HTTP_FALLBACK_DEFECTO,
            token_maestro: "tok-maestro-test".to_string(),
            modo,
            nombre_comercio: "Mostrador Test".to_string(),
            ca_der: Vec::new(),
            expira_en_iso: expira_en_utc.to_rfc3339(),
            expira_en_utc,
            aviso_en_utc: calcular_aviso_en_utc(expira_en_utc),
            aviso_emitido: false,
            ttl_min: 10,
            dispositivos: vec![DispositivoInterno {
                id: "dev-test-1".to_string(),
                token_dispositivo: token_dispositivo.to_string(),
                nombre: "Celular Test".to_string(),
                ip: "127.0.0.1".to_string(),
                aprobado: true,
                codigo_sas: "1234".to_string(),
                lecturas: 0,
                ultima_actividad: ahora_local_iso(),
                ultimo_instant: Instant::now(),
                expira_en_utc: None,
            }],
            limitador: LimitadorTasa::nuevo(),
            shutdown_tx,
            app: None,
            conexiones_activas: Arc::new(AtomicUsize::new(0)),
        });
    }
}

/// Valida Bearer, vigencia, aprobación y rate-limit **antes** de leer cuerpos grandes (`N-P1-20`).
fn validar_preauth_y_rate_limit(
    ctx: &ContextoHttp,
    peer_ip: IpAddr,
    headers: &HeaderMap,
    bucket_prefijo: &str,
    max_hits: u32,
    contar_lectura: bool,
) -> Result<DispositivoAutenticado, Response> {
    let Some(tok) = extraer_bearer(headers) else {
        return Err(respuesta_error(
            StatusCode::UNAUTHORIZED,
            "Falta token de dispositivo.",
        ));
    };
    let Ok(mut guard) = ctx.gestor.inner.lock() else {
        return Err(respuesta_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Error interno.",
        ));
    };
    let Some(ref mut ses) = *guard else {
        return Err(respuesta_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Servidor detenido.",
        ));
    };
    if !ses
        .limitador
        .permitir(peer_ip, &format!("{bucket_prefijo}:ip"), max_hits, 60)
    {
        return Err(respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Límite de solicitudes excedido. Esperá unos segundos.",
        ));
    }
    let ahora = Utc::now();
    if sesion_expirada(ahora, ses.expira_en_utc) {
        return Err(respuesta_sesion_expirada());
    }
    let Some(idx) = ses
        .dispositivos
        .iter()
        .position(|d| escaner::token_coincide_tiempo_constante(&d.token_dispositivo, tok))
    else {
        return Err(respuesta_error(
            StatusCode::UNAUTHORIZED,
            "Dispositivo no autorizado.",
        ));
    };
    if dispositivo_expirado(
        ahora,
        ses.dispositivos[idx].expira_en_utc,
        ses.expira_en_utc,
    ) {
        return Err(respuesta_sesion_expirada());
    }
    let bucket_dev = format!("{bucket_prefijo}:{}", ses.dispositivos[idx].id);
    if !ses.limitador.permitir(peer_ip, &bucket_dev, max_hits, 60) {
        return Err(respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Límite de solicitudes excedido. Esperá unos segundos.",
        ));
    }
    let disp = &mut ses.dispositivos[idx];
    if !disp.aprobado {
        return Err(respuesta_error(
            StatusCode::FORBIDDEN,
            "Aprobá primero este celular desde Mostrador.",
        ));
    }
    if contar_lectura {
        disp.lecturas += 1;
    }
    disp.ultima_actividad = ahora_local_iso();
    disp.ultimo_instant = Instant::now();
    Ok(DispositivoAutenticado {
        id: disp.id.clone(),
        nombre: disp.nombre.clone(),
        modo: ses.modo,
    })
}

async fn middleware_preauth_lectura(
    State(ctx): State<ContextoHttp>,
    mut req: Request,
    next: Next,
) -> Response {
    let peer_ip = req
        .extensions()
        .get::<IpAddr>()
        .copied()
        .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    match validar_preauth_y_rate_limit(&ctx, peer_ip, req.headers(), "lectura", 180, true) {
        Ok(auth) => {
            req.extensions_mut().insert(auth);
            next.run(req).await
        }
        Err(resp) => resp,
    }
}

async fn middleware_preauth_imagen(
    State(ctx): State<ContextoHttp>,
    mut req: Request,
    next: Next,
) -> Response {
    let peer_ip = req
        .extensions()
        .get::<IpAddr>()
        .copied()
        .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    match validar_preauth_y_rate_limit(&ctx, peer_ip, req.headers(), "decodificar", 60, false) {
        Ok(auth) => {
            req.extensions_mut().insert(auth);
            next.run(req).await
        }
        Err(resp) => resp,
    }
}

async fn ruta_via_a() -> Response {
    con_headers_seguridad(
        ([(CONTENT_TYPE, "text/html; charset=utf-8")], HTML_VIA_A).into_response(),
    )
}

async fn ruta_via_b() -> Response {
    con_headers_seguridad(
        ([(CONTENT_TYPE, "text/html; charset=utf-8")], HTML_VIA_B).into_response(),
    )
}

async fn ruta_css() -> Response {
    con_headers_seguridad(([(CONTENT_TYPE, "text/css; charset=utf-8")], CSS_MOVIL).into_response())
}

async fn ruta_js() -> Response {
    con_headers_seguridad(
        (
            [(CONTENT_TYPE, "application/javascript; charset=utf-8")],
            JS_MOVIL,
        )
            .into_response(),
    )
}

async fn ruta_cert_crt(State(ctx): State<ContextoHttp>) -> Response {
    let der = ctx
        .gestor
        .inner
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.ca_der.clone()));
    let Some(bytes) = der else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let mut resp = ([(CONTENT_TYPE, "application/x-x509-ca-cert")], bytes).into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("content-disposition"),
        HeaderValue::from_static("attachment; filename=\"mostrador-ca.crt\""),
    );
    con_headers_seguridad(resp)
}

async fn ruta_mobileconfig(State(ctx): State<ContextoHttp>) -> Response {
    let data = ctx.gestor.inner.lock().ok().and_then(|g| {
        g.as_ref()
            .map(|s| (s.ca_der.clone(), s.nombre_comercio.clone()))
    });
    let Some((ca_der, nombre)) = data else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let xml = generar_mobileconfig_ios(&ca_der, &nombre);
    let mut resp = ([(CONTENT_TYPE, "application/x-apple-aspen-config")], xml).into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("content-disposition"),
        HeaderValue::from_static("attachment; filename=\"mostrador-ca.mobileconfig\""),
    );
    con_headers_seguridad(resp)
}

#[derive(Deserialize)]
struct ReqEmparejar {
    token: String,
    #[serde(default)]
    nombre_dispositivo: String,
}

async fn ruta_emparejar(
    State(ctx): State<ContextoHttp>,
    Extension(peer_ip): Extension<IpAddr>,
    Json(req): Json<ReqEmparejar>,
) -> Response {
    let Ok(mut guard) = ctx.gestor.inner.lock() else {
        return respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, "Error interno.");
    };
    let Some(ref mut ses) = *guard else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    if sesion_expirada(Utc::now(), ses.expira_en_utc) {
        return respuesta_sesion_expirada();
    }
    // Libera cupo de dispositivos inactivos (>15 min) antes de evaluar el tope de 12.
    ses.purgar_dispositivos_inactivos(
        Instant::now(),
        Duration::from_secs(INACTIVIDAD_PURGA_SEGUNDOS),
    );
    if !ses.limitador.permitir(peer_ip, "emparejar", 20, 60) {
        return respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Demasiados intentos. Esperá un minuto.",
        );
    }
    if !escaner::token_coincide_tiempo_constante(&ses.token_maestro, req.token.trim()) {
        return respuesta_error(
            StatusCode::UNAUTHORIZED,
            "Token de emparejamiento inválido.",
        );
    }
    if ses.dispositivos.len() >= MAX_DISPOSITIVOS {
        return respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Se alcanzó el máximo de 12 dispositivos vinculados.",
        );
    }

    let mut id_bytes = [0_u8; 8];
    let mut dev_tok_bytes = [0_u8; 32];
    rand::thread_rng().fill_bytes(&mut id_bytes);
    rand::thread_rng().fill_bytes(&mut dev_tok_bytes);
    let dispositivo_id = hex::encode(id_bytes);
    let dispositivo_token = URL_SAFE_NO_PAD.encode(dev_tok_bytes);
    let codigo_sas = escaner::generar_codigo_sas(&ses.token_maestro, &dispositivo_id);
    let nombre: String = req
        .nombre_dispositivo
        .trim()
        .chars()
        .take(40)
        .collect::<String>();
    let nombre_final = if nombre.is_empty() {
        "Celular".to_string()
    } else {
        nombre
    };
    let modo = ses.modo;

    ses.dispositivos.push(DispositivoInterno {
        id: dispositivo_id.clone(),
        token_dispositivo: dispositivo_token.clone(),
        nombre: nombre_final,
        ip: peer_ip.to_string(),
        aprobado: false,
        codigo_sas: codigo_sas.clone(),
        lecturas: 0,
        ultima_actividad: ahora_local_iso(),
        ultimo_instant: Instant::now(),
        expira_en_utc: None,
    });

    con_headers_seguridad(
        Json(serde_json::json!({
            "ok": true,
            "dispositivo_id": dispositivo_id,
            "dispositivo_token": dispositivo_token,
            "codigo_sas": codigo_sas,
            "estado": "pendiente",
            "modo": modo.as_str()
        }))
        .into_response(),
    )
}

async fn ruta_estado(
    State(ctx): State<ContextoHttp>,
    Extension(peer_ip): Extension<IpAddr>,
    headers: HeaderMap,
) -> Response {
    let Some(tok) = extraer_bearer(&headers) else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Falta token de dispositivo.");
    };
    let Ok(mut guard) = ctx.gestor.inner.lock() else {
        return respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, "Error interno.");
    };
    let Some(ref mut ses) = *guard else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    if !ses.limitador.permitir(peer_ip, "estado:ip", 120, 60) {
        return respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Demasiadas consultas de estado. Esperá unos segundos.",
        );
    }
    let ahora = Utc::now();
    if sesion_expirada(ahora, ses.expira_en_utc) {
        return respuesta_sesion_expirada();
    }
    let Some(idx) = ses
        .dispositivos
        .iter()
        .position(|d| escaner::token_coincide_tiempo_constante(&d.token_dispositivo, tok))
    else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Dispositivo no autorizado.");
    };
    if dispositivo_expirado(
        ahora,
        ses.dispositivos[idx].expira_en_utc,
        ses.expira_en_utc,
    ) {
        return respuesta_sesion_expirada();
    }
    let bucket = format!("estado:{}", ses.dispositivos[idx].id);
    if !ses.limitador.permitir(peer_ip, &bucket, 120, 60) {
        return respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Demasiadas consultas de estado. Esperá unos segundos.",
        );
    }
    let (estado_dispositivo, modo, nombre_comercio, expira_en_utc, aviso_en_utc) = {
        let disp = &mut ses.dispositivos[idx];
        disp.ultima_actividad = ahora_local_iso();
        disp.ultimo_instant = Instant::now();
        (
            if disp.aprobado {
                "aprobado"
            } else {
                "pendiente"
            },
            ses.modo,
            ses.nombre_comercio.clone(),
            ses.expira_en_utc,
            ses.aviso_en_utc,
        )
    };
    con_headers_seguridad(
        Json(estado_json(
            estado_dispositivo,
            modo,
            &nombre_comercio,
            expira_en_utc,
            aviso_en_utc,
            ahora,
        ))
        .into_response(),
    )
}

#[derive(Deserialize)]
struct ReqLectura {
    idempotency_key: String,
    codigo: String,
    #[serde(default = "cantidad_defecto")]
    cantidad_milli: i64,
    #[serde(default)]
    imagen_base64: Option<String>,
}

fn cantidad_defecto() -> i64 {
    1000
}

async fn ruta_lectura(
    State(ctx): State<ContextoHttp>,
    Extension(auth): Extension<DispositivoAutenticado>,
    Json(req): Json<ReqLectura>,
) -> Response {
    let disp_id = auth.id;
    let disp_nombre = auth.nombre;
    let modo = auth.modo;

    let codigo = req.codigo.trim().to_string();
    if codigo.is_empty() || codigo.len() > 128 {
        return respuesta_error(StatusCode::BAD_REQUEST, "Código vacío o demasiado largo.");
    }
    let key = req.idempotency_key.trim().to_string();
    let qty = if modo == ModoEscanerMovil::ConteoRapido {
        if !(0..=100_000_000).contains(&req.cantidad_milli) {
            return respuesta_error(
                StatusCode::BAD_REQUEST,
                "La cantidad de conteo debe estar entre 0 y 100.000.",
            );
        }
        req.cantidad_milli
    } else {
        req.cantidad_milli.clamp(1, 100_000_000)
    };

    let imagen_sanitizada = if modo == ModoEscanerMovil::AltaCatalogo {
        if let Some(ref b64) = req.imagen_base64 {
            let Ok(permiso_img) = Arc::clone(&ctx.sem_blocking).try_acquire_owned() else {
                return respuesta_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Servidor ocupado procesando lecturas. Reintentá en un segundo.",
                );
            };
            let b64_clon = b64.clone();
            match tokio::task::spawn_blocking(move || {
                let _permiso = permiso_img;
                escaner::validar_y_sanitizar_foto_alta(&b64_clon)
            })
            .await
            {
                Ok(Ok(webp)) => Some(webp),
                Ok(Err(err)) => {
                    return respuesta_error(StatusCode::BAD_REQUEST, &err.to_string());
                }
                Err(_) => {
                    return respuesta_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Error procesando imagen.",
                    );
                }
            }
        } else {
            None
        }
    } else {
        None
    };

    match modo {
        ModoEscanerMovil::ConsultaPrecio => {
            let Ok(permiso_blk) = Arc::clone(&ctx.sem_blocking).try_acquire_owned() else {
                return respuesta_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Servidor ocupado procesando lecturas. Reintentá en un segundo.",
                );
            };
            let bd_clon = ctx.bd.clone();
            let cod_clon = codigo.clone();
            let res = tokio::task::spawn_blocking(move || {
                let _permiso = permiso_blk;
                bd_clon.con_conexion(|conn| escaner::buscar_consulta_precio(conn, &cod_clon))
            })
            .await;
            match res {
                Ok(Ok(prod)) => con_headers_seguridad(
                    Json(serde_json::json!({ "ok": true, "producto": prod })).into_response(),
                ),
                Ok(Err(err)) => {
                    let msg = format!("Error consultando precio para '{codigo}': {err}");
                    crate::logging::escribir_log_archivo(
                        ctx.bd.dir_datos(),
                        "ERROR",
                        "escaner",
                        &msg,
                    );
                    respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, &err.to_string())
                }
                Err(join_err) => {
                    let msg = format!("Fallo de tarea en consulta de precio: {join_err}");
                    crate::logging::escribir_log_archivo(
                        ctx.bd.dir_datos(),
                        "ERROR",
                        "escaner",
                        &msg,
                    );
                    respuesta_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "La consulta de precio no pudo completarse.",
                    )
                }
            }
        }
        ModoEscanerMovil::ConteoRapido => {
            let Ok(permiso_blk) = Arc::clone(&ctx.sem_blocking).try_acquire_owned() else {
                return respuesta_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Servidor ocupado procesando lecturas. Reintentá en un segundo.",
                );
            };
            let bd_clon = ctx.bd.clone();
            let cod_clon = codigo.clone();
            let key_clon = key.clone();
            let disp_clon = disp_nombre.clone();
            let res = tokio::task::spawn_blocking(move || {
                let _permiso = permiso_blk;
                bd_clon.con_conexion(|conn| {
                    escaner::registrar_conteo_movil_idempotente(
                        conn, &key_clon, &cod_clon, qty, &disp_clon,
                    )
                })
            })
            .await;
            match res {
                Ok(Ok(item)) => {
                    let app_opt = ctx
                        .gestor
                        .inner
                        .lock()
                        .ok()
                        .and_then(|g| g.as_ref().and_then(|s| s.app.clone()));
                    if let Some(app_ev) = app_opt {
                        if let Err(err) = app_ev.emit(
                            "escaner-movil://lectura",
                            EventoLecturaEscanerMovil {
                                idempotency_key: item.idempotency_key,
                                codigo: item.codigo,
                                modo,
                                cantidad_milli: item.cantidad_milli,
                                dispositivo_id: disp_id,
                                dispositivo_nombre: disp_nombre,
                                imagen_base64: None,
                                recibido_en: ahora_local_iso(),
                            },
                        ) {
                            eprintln!("No se pudo emitir el evento escaner-movil://lectura: {err}");
                        }
                    }
                    con_headers_seguridad(
                        Json(serde_json::json!({
                            "ok": true,
                            "mensaje": "Registrado en borrador de conteo."
                        }))
                        .into_response(),
                    )
                }
                Ok(Err(err)) => respuesta_error(StatusCode::BAD_REQUEST, &err.to_string()),
                Err(_) => respuesta_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Error guardando borrador.",
                ),
            }
        }
        ModoEscanerMovil::PosVenta | ModoEscanerMovil::AltaCatalogo => {
            let app_opt = ctx
                .gestor
                .inner
                .lock()
                .ok()
                .and_then(|g| g.as_ref().and_then(|s| s.app.clone()));
            if let Some(app_ev) = app_opt {
                if let Err(err) = app_ev.emit(
                    "escaner-movil://lectura",
                    EventoLecturaEscanerMovil {
                        idempotency_key: key,
                        codigo: codigo.clone(),
                        modo,
                        cantidad_milli: qty,
                        dispositivo_id: disp_id,
                        dispositivo_nombre: disp_nombre,
                        imagen_base64: imagen_sanitizada,
                        recibido_en: ahora_local_iso(),
                    },
                ) {
                    eprintln!("No se pudo emitir el evento escaner-movil://lectura: {err}");
                }
            }
            con_headers_seguridad(
                Json(serde_json::json!({
                    "ok": true,
                    "mensaje": format!("Enviado: {codigo}")
                }))
                .into_response(),
            )
        }
    }
}

async fn ruta_decodificar_imagen(State(ctx): State<ContextoHttp>, body: Bytes) -> Response {
    let Ok(permiso_blk) = Arc::clone(&ctx.sem_blocking).try_acquire_owned() else {
        return respuesta_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Servidor ocupado decodificando imágenes. Reintentá en un segundo.",
        );
    };
    let bytes = body.to_vec();
    match tokio::task::spawn_blocking(move || {
        let _permiso = permiso_blk;
        escaner::decodificar_codigo_desde_imagen(&bytes)
    })
    .await
    {
        Ok(Ok(codigos)) => con_headers_seguridad(
            Json(serde_json::json!({ "ok": true, "codigos": codigos })).into_response(),
        ),
        Ok(Err(err)) => respuesta_error(StatusCode::BAD_REQUEST, &err.to_string()),
        Err(_) => respuesta_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Error decodificando imagen.",
        ),
    }
}
