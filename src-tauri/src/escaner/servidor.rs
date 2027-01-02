//! Servidor LAN opt-in bajo demanda: Vía A HTTPS (`48731`) y Vía B HTTP fallback (`48732`).

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Extension, Query, Request, State};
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
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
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
use crate::escaner::webapp_movil::{
    generar_html_bootstrap_http, CSS_MOVIL, HTML_VIA_A, HTML_VIA_B, JS_BOOTSTRAP, JS_MOVIL,
};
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
    tareas_listeners: Vec<tauri::async_runtime::JoinHandle<()>>,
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

/// Construye el builder HTTP/1.1 con `TokioTimer` para que `header_read_timeout`
/// no entre en pánico (`hyper` aborta el proceso en release si falta el temporizador).
pub(crate) fn construir_http1_builder() -> http1::Builder {
    let mut builder = http1::Builder::new();
    builder
        .keep_alive(false)
        .timer(TokioTimer::new())
        .header_read_timeout(TIMEOUT_HEADER_HTTP)
        .max_buf_size(MAX_HTTP_BUF_BYTES);
    builder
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
    /// `true` solo en el listener HTTP `48732`: exige token de bootstrap para
    /// descargar la CA y no expone el router API completo (A1).
    exigir_token_bootstrap: bool,
}

/// Calcula la huella SHA-256 en hexadecimal mayúscula separada por dos puntos.
#[must_use]
pub(crate) fn huella_sha256_ca(ca_der: &[u8]) -> String {
    let digest = Sha256::digest(ca_der);
    digest
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":")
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

        // Detener la sesión previa de forma asíncrona recién después de validar la IP,
        // esperando que los listeners liberen los puertos 48731/48732 para evitar `AddrInUse`.
        self.detener_con_motivo_async("manual", "Reiniciando el servidor del escáner móvil.")
            .await;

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
                tareas_listeners: Vec::new(),
            });
        }

        let sem_blocking = Arc::new(tokio::sync::Semaphore::new(MAX_TAREAS_BLOCKING));
        let router = construir_router(ContextoHttp {
            gestor: self.clone(),
            bd: bd.clone(),
            sem_blocking: Arc::clone(&sem_blocking),
            exigir_token_bootstrap: false,
        });
        // A1: `:48732` solo expone bootstrap/redirect con huella SHA-256 visible y
        // descarga de CA con token de emparejamiento; nunca el router API completo.
        let router_http = construir_router_bootstrap_http(ContextoHttp {
            gestor: self.clone(),
            bd: bd.clone(),
            sem_blocking,
            exigir_token_bootstrap: true,
        });
        let acceptor = TlsAcceptor::from(tls_material.server_config);
        let sem_tcp = Arc::new(tokio::sync::Semaphore::new(MAX_CONEXIONES_TCP));

        // Listener HTTPS (Vía A)
        let router_https = router.clone();
        let mut rx_https = shutdown_rx.clone();
        let conns_https = Arc::clone(&conexiones_activas);
        let sem_tcp_https = Arc::clone(&sem_tcp);
        let tarea_https = tauri::async_runtime::spawn(async move {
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
                            let builder = construir_http1_builder();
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
        let tarea_http = tauri::async_runtime::spawn(async move {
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
                        let app_conn = router_http.clone().layer(Extension(peer.ip()));
                        let mut rx_conn = rx_http.clone();
                        let conns_item = Arc::clone(&conns_http);
                        tauri::async_runtime::spawn(async move {
                            let _permiso_tcp = permiso_tcp;
                            let _guard_conn = GuardConexion::entrar(&conns_item);
                            let io = TokioIo::new(stream);
                            let svc = TowerToHyperService::new(app_conn);
                            let builder = construir_http1_builder();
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

        // Guardar los handles de ambos listeners para esperar la liberación de sockets al detener.
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(ref mut ses) = *guard {
                ses.tareas_listeners = vec![tarea_https, tarea_http];
            }
        }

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
                                gestor_ttl
                                    .detener_con_motivo_async(
                                        "ttl_expirado",
                                        "Se alcanzó el tiempo límite de la sesión del escáner móvil.",
                                    )
                                    .await;
                                break;
                            }
                        }
                    }
                }
            }
        });

        self.obtener_estado(&bd)
    }

    /// Detiene listeners de forma asíncrona sin bloquear hilos de Tokio, esperando que los
    /// sockets `48731`/`48732` se liberen antes de retornar.
    pub async fn detener_con_motivo_async(&self, motivo: &str, mensaje: &str) {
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
        // Esperar a que los accept loops salgan y liberen los `TcpListener` antes de rebindear.
        for handle in ses.tareas_listeners {
            let _res = tokio::time::timeout(Duration::from_millis(600), handle).await;
        }
        // Drenado graceful acotado (máx. 600 ms) sin bloquear workers de Tokio.
        let limite = Instant::now() + Duration::from_millis(600);
        while ses.conexiones_activas.load(AtomicOrdering::SeqCst) > 0 && Instant::now() < limite {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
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
                // Baja: rotar tokens de dispositivos aprobados al extender la sesión.
                for disp in ses.dispositivos.iter_mut().filter(|d| d.aprobado) {
                    let mut nuevo_tok = [0_u8; 32];
                    rand::thread_rng().fill_bytes(&mut nuevo_tok);
                    disp.token_dispositivo = URL_SAFE_NO_PAD.encode(nuevo_tok);
                    disp.ultima_actividad = ahora_local_iso();
                    disp.ultimo_instant = Instant::now();
                }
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
                ca_huella_sha256: String::new(),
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
        let url_cert_crt = format!(
            "http://{}:{}/cert.crt?t={}",
            ses.ip_lan, ses.puerto_http, ses.token_maestro
        );
        let url_cert_ios = format!(
            "http://{}:{}/mostrador-ca.mobileconfig?t={}",
            ses.ip_lan, ses.puerto_http, ses.token_maestro
        );
        let ca_huella_sha256 = huella_sha256_ca(&ses.ca_der);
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
            ca_huella_sha256,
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

#[path = "servidor_http.rs"]
mod servidor_http;
use servidor_http::{construir_router, construir_router_bootstrap_http};
#[cfg(test)]
pub(crate) use servidor_http::{
    construir_router_bootstrap_prueba, construir_router_prueba, instalar_sesion_prueba,
};
