//! Router HTTP/HTTPS y handlers del servidor de escáner móvil.

use super::*;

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

pub(super) fn construir_router(ctx: ContextoHttp) -> Router {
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

/// Router del puerto HTTP `48732` (A1): solo bootstrap/redirect con huella
/// SHA-256 visible y descarga de CA protegida por el token del QR. No monta
/// `/api/*` ni sirve la app móvil sobre HTTP plano.
pub(super) fn construir_router_bootstrap_http(ctx: ContextoHttp) -> Router {
    Router::new()
        .route("/", get(ruta_bootstrap_http))
        .route("/f", get(ruta_bootstrap_http))
        .route("/estilos.css", get(ruta_css))
        .route("/bootstrap.js", get(ruta_bootstrap_js))
        .route("/cert.crt", get(ruta_cert_crt))
        .route("/mostrador-ca.mobileconfig", get(ruta_mobileconfig))
        .with_state(ctx)
}

/// Construye un router real para pruebas de integración TCP en `127.0.0.1:0` (sin Tauri `AppHandle`).
#[cfg(test)]
pub(crate) fn construir_router_prueba(gestor: GestorEscanerMovil, bd: BaseDatos) -> Router {
    construir_router(ContextoHttp {
        gestor,
        bd,
        sem_blocking: Arc::new(tokio::sync::Semaphore::new(MAX_TAREAS_BLOCKING)),
        exigir_token_bootstrap: false,
    })
}

/// Construye el router bootstrap HTTP para pruebas TCP reales (A1).
#[cfg(test)]
pub(crate) fn construir_router_bootstrap_prueba(
    gestor: GestorEscanerMovil,
    bd: BaseDatos,
) -> Router {
    construir_router_bootstrap_http(ContextoHttp {
        gestor,
        bd,
        sem_blocking: Arc::new(tokio::sync::Semaphore::new(MAX_TAREAS_BLOCKING)),
        exigir_token_bootstrap: true,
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
            tareas_listeners: Vec::new(),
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

async fn ruta_bootstrap_http(State(ctx): State<ContextoHttp>) -> Response {
    let datos = ctx.gestor.inner.lock().ok().and_then(|g| {
        g.as_ref().map(|s| {
            (
                s.ip_lan.clone(),
                s.puerto_https,
                s.nombre_comercio.clone(),
                s.ca_der.clone(),
            )
        })
    });
    let Some((ip, puerto_https, nombre, ca_der)) = datos else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let huella = huella_sha256_ca(&ca_der);
    let html = generar_html_bootstrap_http(&ip, puerto_https, &huella, &nombre);
    con_headers_seguridad(([(CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response())
}

async fn ruta_bootstrap_js() -> Response {
    con_headers_seguridad(
        (
            [(CONTENT_TYPE, "application/javascript; charset=utf-8")],
            JS_BOOTSTRAP,
        )
            .into_response(),
    )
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

#[derive(Deserialize)]
struct QueryBootstrap {
    t: Option<String>,
}

fn validar_token_bootstrap(ctx: &ContextoHttp, q: &QueryBootstrap) -> Result<(), Response> {
    if !ctx.exigir_token_bootstrap {
        return Ok(());
    }
    let esperado = ctx
        .gestor
        .inner
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.token_maestro.clone()));
    let Some(token_maestro) = esperado else {
        return Err(respuesta_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Servidor detenido.",
        ));
    };
    let recibido = q.t.as_deref().unwrap_or("");
    if recibido.is_empty() || !escaner::token_coincide_tiempo_constante(&token_maestro, recibido) {
        return Err(respuesta_error(
            StatusCode::FORBIDDEN,
            "Descarga de certificado no autorizada: falta el token del QR vigente.",
        ));
    }
    Ok(())
}

async fn ruta_cert_crt(
    State(ctx): State<ContextoHttp>,
    Query(q): Query<QueryBootstrap>,
) -> Response {
    if let Err(resp) = validar_token_bootstrap(&ctx, &q) {
        return resp;
    }
    let der = ctx
        .gestor
        .inner
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.ca_der.clone()));
    let Some(bytes) = der else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let huella = huella_sha256_ca(&bytes);
    let mut resp = ([(CONTENT_TYPE, "application/x-x509-ca-cert")], bytes).into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("content-disposition"),
        HeaderValue::from_static("attachment; filename=\"mostrador-ca.crt\""),
    );
    if let Ok(val) = HeaderValue::from_str(&huella) {
        resp.headers_mut()
            .insert(HeaderName::from_static("x-mostrador-ca-sha256"), val);
    }
    con_headers_seguridad(resp)
}

async fn ruta_mobileconfig(
    State(ctx): State<ContextoHttp>,
    Query(q): Query<QueryBootstrap>,
) -> Response {
    if let Err(resp) = validar_token_bootstrap(&ctx, &q) {
        return resp;
    }
    let data = ctx.gestor.inner.lock().ok().and_then(|g| {
        g.as_ref()
            .map(|s| (s.ca_der.clone(), s.nombre_comercio.clone()))
    });
    let Some((ca_der, nombre)) = data else {
        return respuesta_error(StatusCode::SERVICE_UNAVAILABLE, "Servidor detenido.");
    };
    let huella = huella_sha256_ca(&ca_der);
    let xml = generar_mobileconfig_ios(&ca_der, &nombre);
    let mut resp = ([(CONTENT_TYPE, "application/x-apple-aspen-config")], xml).into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("content-disposition"),
        HeaderValue::from_static("attachment; filename=\"mostrador-ca.mobileconfig\""),
    );
    if let Ok(val) = HeaderValue::from_str(&huella) {
        resp.headers_mut()
            .insert(HeaderName::from_static("x-mostrador-ca-sha256"), val);
    }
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
    // Baja: pendientes expiran a los 120 s y MAX_DISPOSITIVOS cuenta solo aprobados.
    let ahora_instante = Instant::now();
    purgar_dispositivos(
        &mut ses.dispositivos,
        ahora_instante,
        Duration::from_secs(120),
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
    let aprobados = ses.dispositivos.iter().filter(|d| d.aprobado).count();
    if aprobados >= MAX_DISPOSITIVOS {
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
    if codigo.is_empty() || codigo.len() > 120 {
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
