//! Servidor LAN opt-in bajo demanda: Vía A HTTPS (`48731`) y Vía B HTTP fallback (`48732`).

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Extension, State};
use axum::http::header::{
    HeaderName, HeaderValue, CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
};
use axum::http::{HeaderMap, StatusCode};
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
    self, DispositivoEscaner, EstadoServidorEscaner, EventoLecturaEscanerMovil, ModoEscanerMovil,
    MAX_DECODE_BYTES, PUERTO_HTTPS_DEFECTO, PUERTO_HTTP_FALLBACK_DEFECTO,
};

const CSP_MOVIL: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'";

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
        let ahora = Instant::now();
        let clave = (ip, bucket.to_string());
        let entry = self.cubetas.entry(clave).or_insert((ahora, 0));
        if ahora.duration_since(entry.0) >= Duration::from_secs(ventana_seg) {
            *entry = (ahora, 1);
            return true;
        }
        if entry.1 >= max_hits {
            return false;
        }
        entry.1 += 1;
        true
    }
}

struct DispositivoInterno {
    id: String,
    token_dispositivo: String,
    nombre: String,
    ip: String,
    aprobado: bool,
    codigo_sas: String,
    lecturas: u64,
    ultima_actividad: String,
    ultimo_instant: Instant,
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
    dispositivos: Vec<DispositivoInterno>,
    limitador: LimitadorTasa,
    shutdown_tx: watch::Sender<bool>,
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
    app: AppHandle,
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
        self.detener_sincrono();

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
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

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
                dispositivos: Vec::new(),
                limitador: LimitadorTasa::nuevo(),
                shutdown_tx: shutdown_tx.clone(),
            });
        }

        let ctx_http = ContextoHttp {
            gestor: self.clone(),
            bd: bd.clone(),
            app,
        };
        let router = construir_router(ctx_http);
        let acceptor = TlsAcceptor::from(tls_material.server_config);

        // Listener HTTPS (Vía A)
        let router_https = router.clone();
        let mut rx_https = shutdown_rx.clone();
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
                        let acc = acceptor.clone();
                        let app_conn = router_https.clone().layer(Extension(peer.ip()));
                        let mut rx_conn = rx_https.clone();
                        tauri::async_runtime::spawn(async move {
                            let Ok(Ok(tls_stream)) = tokio::time::timeout(
                                Duration::from_secs(10),
                                acc.accept(stream),
                            ).await else { return; };
                            let io = TokioIo::new(tls_stream);
                            let svc = TowerToHyperService::new(app_conn);
                            let conn = http1::Builder::new().serve_connection(io, svc);
                            tokio::select! {
                                _ = conn => {}
                                _ = rx_conn.changed() => {}
                            }
                        });
                    }
                }
            }
        });

        // Listener HTTP fallback (Vía B + descarga certificado)
        let mut rx_http = shutdown_rx.clone();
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
                        let app_conn = router.clone().layer(Extension(peer.ip()));
                        let mut rx_conn = rx_http.clone();
                        tauri::async_runtime::spawn(async move {
                            let io = TokioIo::new(stream);
                            let svc = TowerToHyperService::new(app_conn);
                            let conn = http1::Builder::new().serve_connection(io, svc);
                            tokio::select! {
                                _ = conn => {}
                                _ = rx_conn.changed() => {}
                            }
                        });
                    }
                }
            }
        });

        // Temporizador de apagado automático al vencer TTL.
        let gestor_ttl = self.clone();
        let mut rx_ttl = shutdown_rx;
        tauri::async_runtime::spawn(async move {
            let sleep_fut = tokio::time::sleep(Duration::from_secs(
                u64::try_from(mins).unwrap_or(60).saturating_mul(60),
            ));
            tokio::select! {
                _ = sleep_fut => {
                    gestor_ttl.detener_sincrono();
                }
                _ = rx_ttl.changed() => {}
            }
        });

        self.obtener_estado(&bd)
    }

    /// Detiene listeners y revoca tokens efímeros en memoria de forma síncrona (seguro al cerrar app).
    pub fn detener_sincrono(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(ses) = guard.take() {
                if let Err(err) = ses.shutdown_tx.send(true) {
                    eprintln!("Aviso deteniendo servidor escáner móvil: {err}");
                }
            }
        }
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
            self.detener_sincrono();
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

fn respuesta_error(status: StatusCode, msg: &str) -> Response {
    con_headers_seguridad(
        (
            status,
            Json(serde_json::json!({ "ok": false, "error": msg })),
        )
            .into_response(),
    )
}

fn extraer_bearer(headers: &HeaderMap) -> Option<&str> {
    let val = headers.get("authorization")?.to_str().ok()?;
    val.strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn construir_router(ctx: ContextoHttp) -> Router {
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
        .route(
            "/api/lectura",
            post(ruta_lectura).layer(DefaultBodyLimit::max(4_500_000)),
        )
        .route(
            "/api/decodificar-imagen",
            post(ruta_decodificar_imagen).layer(DefaultBodyLimit::max(MAX_DECODE_BYTES)),
        )
        .with_state(ctx)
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
    if ses.dispositivos.len() >= 12 {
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

async fn ruta_estado(State(ctx): State<ContextoHttp>, headers: HeaderMap) -> Response {
    let Some(tok) = extraer_bearer(&headers) else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Falta token de dispositivo.");
    };
    let Ok(mut guard) = ctx.gestor.inner.lock() else {
        return respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, "Error interno.");
    };
    let Some(ref mut ses) = *guard else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let Some(disp) = ses
        .dispositivos
        .iter_mut()
        .find(|d| escaner::token_coincide_tiempo_constante(&d.token_dispositivo, tok))
    else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Dispositivo no autorizado.");
    };
    disp.ultima_actividad = ahora_local_iso();
    disp.ultimo_instant = Instant::now();
    con_headers_seguridad(
        Json(serde_json::json!({
            "ok": true,
            "activo": true,
            "estado": if disp.aprobado { "aprobado" } else { "pendiente" },
            "modo": ses.modo.as_str(),
            "nombre_comercio": ses.nombre_comercio
        }))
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
    Extension(peer_ip): Extension<IpAddr>,
    headers: HeaderMap,
    Json(req): Json<ReqLectura>,
) -> Response {
    let Some(tok) = extraer_bearer(&headers) else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Falta token de dispositivo.");
    };

    let (disp_id, disp_nombre, modo) = {
        let Ok(mut guard) = ctx.gestor.inner.lock() else {
            return respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, "Error interno.");
        };
        let Some(ref mut ses) = *guard else {
            return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
        };
        if !ses.limitador.permitir(peer_ip, "lectura", 180, 60) {
            return respuesta_error(
                StatusCode::TOO_MANY_REQUESTS,
                "Límite de lecturas excedido.",
            );
        }
        let Some(disp) = ses
            .dispositivos
            .iter_mut()
            .find(|d| escaner::token_coincide_tiempo_constante(&d.token_dispositivo, tok))
        else {
            return respuesta_error(StatusCode::UNAUTHORIZED, "Dispositivo no autorizado.");
        };
        if !disp.aprobado {
            return respuesta_error(
                StatusCode::FORBIDDEN,
                "Aprobá primero este celular desde Mostrador.",
            );
        }
        disp.lecturas += 1;
        disp.ultima_actividad = ahora_local_iso();
        disp.ultimo_instant = Instant::now();
        (disp.id.clone(), disp.nombre.clone(), ses.modo)
    };

    let codigo = req.codigo.trim().to_string();
    if codigo.is_empty() || codigo.len() > 128 {
        return respuesta_error(StatusCode::BAD_REQUEST, "Código vacío o demasiado largo.");
    }
    let key = req.idempotency_key.trim().to_string();
    let qty = req.cantidad_milli.clamp(1, 100_000_000);

    let imagen_sanitizada = if modo == ModoEscanerMovil::AltaCatalogo {
        if let Some(ref b64) = req.imagen_base64 {
            let b64_clon = b64.clone();
            match tokio::task::spawn_blocking(move || {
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
            let bd_clon = ctx.bd.clone();
            let cod_clon = codigo.clone();
            let res = tokio::task::spawn_blocking(move || {
                bd_clon.con_conexion(|conn| escaner::buscar_consulta_precio(conn, &cod_clon))
            })
            .await;
            match res {
                Ok(Ok(prod)) => con_headers_seguridad(
                    Json(serde_json::json!({ "ok": true, "producto": prod })).into_response(),
                ),
                _ => respuesta_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Error consultando precio.",
                ),
            }
        }
        ModoEscanerMovil::ConteoRapido => {
            let bd_clon = ctx.bd.clone();
            let cod_clon = codigo.clone();
            let key_clon = key.clone();
            let disp_clon = disp_nombre.clone();
            let res = tokio::task::spawn_blocking(move || {
                bd_clon.con_conexion(|conn| {
                    escaner::registrar_conteo_movil_idempotente(
                        conn, &key_clon, &cod_clon, qty, &disp_clon,
                    )
                })
            })
            .await;
            match res {
                Ok(Ok(item)) => {
                    let _emit = ctx.app.emit(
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
                    );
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
            let _emit = ctx.app.emit(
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
            );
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

async fn ruta_decodificar_imagen(
    State(ctx): State<ContextoHttp>,
    Extension(peer_ip): Extension<IpAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(tok) = extraer_bearer(&headers) else {
        return respuesta_error(StatusCode::UNAUTHORIZED, "Falta token de dispositivo.");
    };
    {
        let Ok(mut guard) = ctx.gestor.inner.lock() else {
            return respuesta_error(StatusCode::INTERNAL_SERVER_ERROR, "Error interno.");
        };
        let Some(ref mut ses) = *guard else {
            return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
        };
        if !ses.limitador.permitir(peer_ip, "decodificar", 60, 60) {
            return respuesta_error(
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas imágenes seguidas. Esperá unos segundos.",
            );
        }
        let Some(disp) = ses
            .dispositivos
            .iter_mut()
            .find(|d| escaner::token_coincide_tiempo_constante(&d.token_dispositivo, tok))
        else {
            return respuesta_error(StatusCode::UNAUTHORIZED, "Dispositivo no autorizado.");
        };
        if !disp.aprobado {
            return respuesta_error(
                StatusCode::FORBIDDEN,
                "Aprobá primero este celular desde Mostrador.",
            );
        }
        disp.ultimo_instant = Instant::now();
    }

    let bytes = body.to_vec();
    match tokio::task::spawn_blocking(move || escaner::decodificar_codigo_desde_imagen(&bytes))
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
