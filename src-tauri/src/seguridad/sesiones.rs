//! Autenticación, sesiones, bloqueo por intentos y configuración de seguridad.

use super::*;

pub(crate) fn ahora_ar_dt() -> NaiveDateTime {
    Utc::now().with_timezone(&offset_argentina()).naive_local()
}

pub(crate) fn fecha_ahora_mas_min(minutos: i64) -> String {
    (ahora_ar_dt() + Duration::minutes(minutos))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

pub(crate) fn fecha_ahora_mas_seg(segundos: i64) -> String {
    (ahora_ar_dt() + Duration::seconds(segundos))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

pub(crate) fn parsear_fecha_hora(raw: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(raw.trim(), "%Y-%m-%d %H:%M:%S").ok()
}

pub(crate) fn verificar_bloqueo_login(
    conn: &Connection,
    usuario_nombre: &str,
    cfg: &ConfigSeguridad,
) -> Result<(), ErrorMostrador> {
    let corte = (ahora_ar_dt() - Duration::minutes(cfg.bloqueo_login_min))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    let mut stmt = conn.prepare(
        "SELECT exitoso FROM intentos_login
         WHERE LOWER(usuario_nombre) = LOWER(?1) AND fecha >= ?2
         ORDER BY id DESC
         LIMIT ?3",
    )?;
    let filas = stmt.query_map(
        params![usuario_nombre, corte, cfg.max_intentos_login],
        |r| r.get::<_, i64>(0),
    )?;
    let mut fallos_consecutivos = 0_i64;
    for f in filas {
        if f? == 0 {
            fallos_consecutivos += 1;
        } else {
            break;
        }
    }
    if fallos_consecutivos >= cfg.max_intentos_login {
        return Err(ErrorMostrador::PermisoDenegado(format!(
            "Acceso bloqueado temporalmente por {fallos_consecutivos} intentos fallidos. Reintentá en {} minutos.",
            cfg.bloqueo_login_min
        )));
    }
    Ok(())
}

pub(crate) fn registrar_intento_login(
    conn: &Connection,
    usuario_nombre: &str,
    exitoso: bool,
) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT INTO intentos_login (usuario_nombre, exitoso, fecha) VALUES (?1, ?2, ?3)",
        params![usuario_nombre.trim(), i64::from(exitoso), ahora_local_iso()],
    )?;
    Ok(())
}

pub(crate) type FilaSesionResuelta = (i64, String, i64, String, String, String, i64, String);

/// Resuelve el contexto de sesión efectivo a partir de un token opcional.
pub fn resolver_sesion(
    conn: &Connection,
    token: Option<&str>,
) -> Result<ContextoSesion, ErrorMostrador> {
    let cfg = obtener_config_seguridad(conn)?;
    if !cfg.seguridad_activa {
        let fila: Option<(i64, String, i64, String, String)> = conn
            .query_row(
                "SELECT u.id, u.nombre, r.id, r.codigo, r.nombre
                 FROM usuarios u
                 JOIN roles r ON r.id = u.rol_id
                 WHERE u.activo = 1 AND r.codigo = 'admin'
                 ORDER BY u.id ASC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        if let Some((uid, unom, rid, rcod, rnom)) = fila {
            let permisos = cargar_permisos_rol(conn, rid)?;
            return Ok(ContextoSesion {
                usuario_id: uid,
                usuario_nombre: unom,
                rol_codigo: rcod,
                rol_nombre: rnom,
                permisos,
                seguridad_activa: false,
            });
        }
        return Err(ErrorMostrador::BaseDatos(
            "No existe un usuario administrador activo.".to_string(),
        ));
    }

    let Some(token_raw) = token.map(str::trim).filter(|t| !t.is_empty()) else {
        return Err(ErrorMostrador::NoAutenticado(
            "Sesión requerida. Ingresá con tu usuario y PIN.".to_string(),
        ));
    };

    let token_hash = crypto::hashear_token_sesion(token_raw);
    let ahora = ahora_local_iso();
    let fila: Option<FilaSesionResuelta> = conn
        .query_row(
            "SELECT u.id, u.nombre, r.id, r.codigo, r.nombre, s.expira_en, s.revocada, s.ultimo_uso_en
             FROM sesiones s
             JOIN usuarios u ON u.id = s.usuario_id
             JOIN roles r ON r.id = u.rol_id
             WHERE s.token_hash = ?1 AND u.activo = 1",
            [&token_hash],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                ))
            },
        )
        .optional()?;

    let Some((uid, unom, rid, rcod, rnom, expira_en, revocada, ultimo_uso_en)) = fila else {
        return Err(ErrorMostrador::NoAutenticado(
            "Sesión inválida o finalizada. Volvé a ingresar.".to_string(),
        ));
    };
    if revocada != 0 {
        return Err(ErrorMostrador::NoAutenticado(
            "Tu sesión fue cerrada o revocada. Volvé a ingresar.".to_string(),
        ));
    }

    let ahora_dt = ahora_ar_dt();
    let Some(exp_dt) = parsear_fecha_hora(&expira_en) else {
        if let Err(err) = conn.execute(
            "UPDATE sesiones SET revocada = 1 WHERE token_hash = ?1",
            [&token_hash],
        ) {
            eprintln!("No se pudo revocar sesión con expiración inválida: {err}");
        }
        return Err(ErrorMostrador::SesionExpirada(
            "Tu sesión tiene una fecha de vencimiento inválida y fue cerrada por seguridad. Volvé a ingresar."
                .to_string(),
        ));
    };
    if exp_dt <= ahora_dt {
        if let Err(err) = conn.execute(
            "UPDATE sesiones SET revocada = 1 WHERE token_hash = ?1",
            [&token_hash],
        ) {
            eprintln!("No se pudo marcar sesión expirada: {err}");
        }
        return Err(ErrorMostrador::SesionExpirada(
            "Tu sesión expiró por inactividad. Volvé a ingresar.".to_string(),
        ));
    }

    // Ventana deslizante de expiración: solo escribir si pasó más de 1 minuto desde
    // el último uso registrado (o si falta el dato), evitando un UPDATE por cada IPC.
    let debe_renovar = match parsear_fecha_hora(&ultimo_uso_en) {
        Some(ult_dt) => (ahora_dt - ult_dt).num_seconds() >= 60,
        None => true,
    };
    if debe_renovar {
        let nueva_exp = fecha_ahora_mas_min(cfg.sesion_ttl_min);
        if let Err(err) = conn.execute(
            "UPDATE sesiones SET ultimo_uso_en = ?1, expira_en = ?2 WHERE token_hash = ?3",
            params![ahora, nueva_exp, token_hash],
        ) {
            eprintln!("No se pudo renovar último uso de sesión: {err}");
        }
    }

    let permisos = cargar_permisos_rol(conn, rid)?;
    Ok(ContextoSesion {
        usuario_id: uid,
        usuario_nombre: unom,
        rol_codigo: rcod,
        rol_nombre: rnom,
        permisos,
        seguridad_activa: true,
    })
}

/// Exige que la sesión actual sea válida y tenga el permiso solicitado.
pub fn exigir_permiso(
    conn: &Connection,
    token: Option<&str>,
    permiso: &str,
) -> Result<ContextoSesion, ErrorMostrador> {
    let ctx = resolver_sesion(conn, token)?;
    if ctx.seguridad_activa && !ctx.tiene_permiso(permiso) {
        return Err(ErrorMostrador::PermisoDenegado(format!(
            "Tu rol '{}' no tiene permiso para '{permiso}'. Solicitá autorización de supervisor.",
            ctx.rol_nombre
        )));
    }
    Ok(ctx)
}

pub(crate) const HASH_PIN_DUMMY: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

pub(crate) struct DatosUsuarioLogin {
    uid: i64,
    unom: String,
    rid: i64,
    rcod: String,
    rnom: String,
    pin_hash: String,
    activo: i64,
}

pub(crate) fn consultar_usuario_login(
    conn: &Connection,
    nombre: &str,
) -> Result<Option<DatosUsuarioLogin>, ErrorMostrador> {
    let fila: Option<(i64, String, i64, String, String, String, i64)> = conn
        .query_row(
            "SELECT u.id, u.nombre, r.id, r.codigo, r.nombre, u.pin_hash, u.activo
             FROM usuarios u
             JOIN roles r ON r.id = u.rol_id
             WHERE u.nombre = ?1 COLLATE NOCASE",
            [nombre],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;
    Ok(fila.map(
        |(uid, unom, rid, rcod, rnom, pin_hash, activo)| DatosUsuarioLogin {
            uid,
            unom,
            rid,
            rcod,
            rnom,
            pin_hash,
            activo,
        },
    ))
}

pub(crate) fn registrar_login_exitoso(
    conn: &Connection,
    cfg: &ConfigSeguridad,
    usuario: &DatosUsuarioLogin,
) -> Result<ResultadoLogin, ErrorMostrador> {
    registrar_intento_login(conn, &usuario.unom, true)?;
    let (token_plano, token_hash) = crypto::generar_token_sesion();
    let ahora = ahora_local_iso();
    let expira_en = fecha_ahora_mas_min(cfg.sesion_ttl_min);

    conn.execute(
        "INSERT INTO sesiones (token_hash, usuario_id, creada_en, expira_en, revocada, ultimo_uso_en)
         VALUES (?1, ?2, ?3, ?4, 0, ?3)",
        params![token_hash, usuario.uid, ahora, expira_en],
    )?;

    let permisos = cargar_permisos_rol(conn, usuario.rid)?;
    let sesion = ContextoSesion {
        usuario_id: usuario.uid,
        usuario_nombre: usuario.unom.clone(),
        rol_codigo: usuario.rcod.clone(),
        rol_nombre: usuario.rnom.clone(),
        permisos,
        seguridad_activa: cfg.seguridad_activa,
    };

    registrar_auditoria(
        conn,
        Some(&sesion),
        "login",
        "usuario",
        Some(usuario.uid),
        "Inicio de sesión exitoso",
    )?;

    Ok(ResultadoLogin {
        token: token_plano,
        expira_en,
        sesion,
    })
}

pub(crate) fn registrar_login_fallido(
    conn: &Connection,
    usuario: &DatosUsuarioLogin,
) -> Result<(), ErrorMostrador> {
    registrar_intento_login(conn, &usuario.unom, false)?;
    registrar_auditoria(
        conn,
        None,
        "login_fallido",
        "usuario",
        Some(usuario.uid),
        &format!("Intento fallido para '{}'", usuario.unom),
    )?;
    Ok(())
}

/// Autentica un usuario con PIN (Argon2id), aplica rate-limiting y emite token CSPRNG.
pub fn iniciar_sesion(
    conn: &Connection,
    usuario_nombre: &str,
    pin: &str,
) -> Result<ResultadoLogin, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(usuario_nombre, "Usuario", 60)?;
    let cfg = obtener_config_seguridad(conn)?;

    if let Err(err) = verificar_bloqueo_login(conn, &nombre, &cfg) {
        registrar_auditoria(conn, None, "login_bloqueado", "usuario", None, &nombre)?;
        return Err(err);
    }

    let pin_limpio = match validar_pin(pin) {
        Ok(p) => p,
        Err(_) => {
            registrar_intento_login(conn, &nombre, false)?;
            return Err(ErrorMostrador::NoAutenticado(
                "Usuario o PIN incorrectos.".to_string(),
            ));
        }
    };

    let Some(usuario) = consultar_usuario_login(conn, &nombre)? else {
        // Verificación Argon2id dummy para mitigar enumeración temporal de usuarios (BE-06).
        let _verificado = crypto::verificar_pin_hash(&pin_limpio, HASH_PIN_DUMMY);
        registrar_intento_login(conn, &nombre, false)?;
        return Err(ErrorMostrador::NoAutenticado(
            "Usuario o PIN incorrectos.".to_string(),
        ));
    };

    if usuario.activo == 0 || !crypto::verificar_pin_hash(&pin_limpio, &usuario.pin_hash) {
        registrar_login_fallido(conn, &usuario)?;
        return Err(ErrorMostrador::NoAutenticado(
            "Usuario o PIN incorrectos.".to_string(),
        ));
    }

    registrar_login_exitoso(conn, &cfg, &usuario)
}

pub(crate) enum PreparacionLogin {
    Error(ErrorMostrador),
    Verificar {
        cfg: ConfigSeguridad,
        pin_limpio: String,
        usuario: Option<DatosUsuarioLogin>,
    },
}

pub(crate) enum VerificacionPin {
    Ok,
    Fallo,
}

/// Autentica un usuario con PIN ejecutando la verificación Argon2id **fuera del
/// `Mutex<Connection>`** y reteniendo el lock solo para lecturas breves, registro de intentos,
/// auditoría y creación de sesión (`P1-14`).
///
/// Entre la lectura del hash y la verificación Argon2id se libera el lock; al reingresar se
/// revalida el rate-limit y que `pin_hash` no haya cambiado. Si el PIN se edita en esa ventana
/// mínima, la verificación se descarta y el intento se registra como fallido.
pub fn iniciar_sesion_sin_lock(
    bd: &crate::db::BaseDatos,
    usuario_nombre: &str,
    pin: &str,
) -> Result<ResultadoLogin, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(usuario_nombre, "Usuario", 60)?;
    let pin_validado = validar_pin(pin);

    let preparacion = bd.con_conexion(|conn| {
        let cfg = obtener_config_seguridad(conn)?;
        if let Err(err) = verificar_bloqueo_login(conn, &nombre, &cfg) {
            registrar_auditoria(conn, None, "login_bloqueado", "usuario", None, &nombre)?;
            return Ok(PreparacionLogin::Error(err));
        }
        let pin_limpio = match pin_validado {
            Ok(ref p) => p.clone(),
            Err(_) => {
                registrar_intento_login(conn, &nombre, false)?;
                return Ok(PreparacionLogin::Error(ErrorMostrador::NoAutenticado(
                    "Usuario o PIN incorrectos.".to_string(),
                )));
            }
        };
        let usuario = consultar_usuario_login(conn, &nombre)?;
        Ok(PreparacionLogin::Verificar {
            cfg,
            pin_limpio,
            usuario,
        })
    })?;

    let (cfg, pin_limpio, usuario) = match preparacion {
        PreparacionLogin::Error(err) => return Err(err),
        PreparacionLogin::Verificar {
            cfg,
            pin_limpio,
            usuario,
        } => (cfg, pin_limpio, usuario),
    };

    let verificacion = match &usuario {
        Some(u) => {
            if u.activo != 0 && crypto::verificar_pin_hash(&pin_limpio, &u.pin_hash) {
                VerificacionPin::Ok
            } else {
                VerificacionPin::Fallo
            }
        }
        None => {
            // Dummy hash para usuarios inexistentes (mitiga enumeración temporal, BE-06).
            let _verificado = crypto::verificar_pin_hash(&pin_limpio, HASH_PIN_DUMMY);
            VerificacionPin::Fallo
        }
    };

    bd.con_conexion(|conn| {
        // Revalidar bloqueo tras el tiempo de Argon2id fuera de lock.
        if let Err(err) = verificar_bloqueo_login(conn, &nombre, &cfg) {
            registrar_auditoria(conn, None, "login_bloqueado", "usuario", None, &nombre)?;
            return Err(err);
        }
        let Some(usuario) = usuario else {
            registrar_intento_login(conn, &nombre, false)?;
            return Err(ErrorMostrador::NoAutenticado(
                "Usuario o PIN incorrectos.".to_string(),
            ));
        };
        // Revalidar activo, rol vigente y pin_hash tras liberar el lock durante Argon2id (N-P1-16).
        let actual: Option<(String, i64, String, String, String, i64)> = conn
            .query_row(
                "SELECT u.nombre, r.id, r.codigo, r.nombre, u.pin_hash, u.activo
                 FROM usuarios u
                 JOIN roles r ON r.id = u.rol_id
                 WHERE u.id = ?1",
                [usuario.uid],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()?;
        let Some((unom_act, rid_act, rcod_act, rnom_act, hash_actual, activo_actual)) = actual
        else {
            registrar_intento_login(conn, &nombre, false)?;
            return Err(ErrorMostrador::NoAutenticado(
                "Usuario o PIN incorrectos.".to_string(),
            ));
        };
        let hash_vigente = hash_actual == usuario.pin_hash;
        if activo_actual == 0 || !matches!(verificacion, VerificacionPin::Ok) || !hash_vigente {
            registrar_login_fallido(conn, &usuario)?;
            return Err(ErrorMostrador::NoAutenticado(
                "Usuario o PIN incorrectos.".to_string(),
            ));
        }
        let usuario_vigente = DatosUsuarioLogin {
            uid: usuario.uid,
            unom: unom_act,
            rid: rid_act,
            rcod: rcod_act,
            rnom: rnom_act,
            pin_hash: hash_actual,
            activo: activo_actual,
        };
        registrar_login_exitoso(conn, &cfg, &usuario_vigente)
    })
}

/// Revoca explícitamente una sesión activa y devuelve `true` únicamente si existía una
/// sesión válida no revocada (evita que tokens inválidos disparen efectos colaterales como
/// detener el servidor de escáner móvil).
pub fn cerrar_sesion_verificando(conn: &Connection, token: &str) -> Result<bool, ErrorMostrador> {
    let limpio = token.trim();
    if limpio.is_empty() {
        return Ok(false);
    }
    let actor = resolver_sesion(conn, Some(limpio)).ok();
    let hash = crypto::hashear_token_sesion(limpio);
    let actualizadas = conn.execute(
        "UPDATE sesiones SET revocada = 1 WHERE token_hash = ?1 AND revocada = 0",
        [hash],
    )?;
    if actualizadas == 0 {
        return Ok(false);
    }
    if let Some(ctx) = actor {
        registrar_auditoria(
            conn,
            Some(&ctx),
            "logout",
            "usuario",
            Some(ctx.usuario_id),
            "Cierre de sesión",
        )?;
    }
    Ok(true)
}

/// Revoca explícitamente una sesión y registra el cierre en auditoría.
pub fn cerrar_sesion(conn: &Connection, token: &str) -> Result<(), ErrorMostrador> {
    let _revocada = cerrar_sesion_verificando(conn, token)?;
    Ok(())
}

/// Actualiza las políticas de acceso de forma atómica y bloquea activación sin un admin con PIN.
pub fn actualizar_config_seguridad(
    conn: &mut Connection,
    actor: &ContextoSesion,
    cfg: &ConfigSeguridad,
) -> Result<ConfigSeguridad, ErrorMostrador> {
    if !(15..=1440).contains(&cfg.sesion_ttl_min) {
        return Err(ErrorMostrador::Validacion(
            "La duración de sesión debe estar entre 15 y 1440 minutos.".to_string(),
        ));
    }
    if !(3..=10).contains(&cfg.max_intentos_login) {
        return Err(ErrorMostrador::Validacion(
            "Los intentos máximos deben estar entre 3 y 10.".to_string(),
        ));
    }
    if !(1..=60).contains(&cfg.bloqueo_login_min) {
        return Err(ErrorMostrador::Validacion(
            "El tiempo de bloqueo debe estar entre 1 y 60 minutos.".to_string(),
        ));
    }

    let tx = conn.transaction()?;
    if cfg.seguridad_activa && contar_admins_activos_con_pin(&tx)? == 0 {
        return Err(ErrorMostrador::Validacion(
            "Configurá un PIN para al menos un usuario Administrador antes de activar la seguridad."
                .to_string(),
        ));
    }

    guardar_config_str(
        &tx,
        "seguridad_activa",
        if cfg.seguridad_activa { "1" } else { "0" },
    )?;
    guardar_config_str(&tx, "sesion_ttl_min", &cfg.sesion_ttl_min.to_string())?;
    guardar_config_str(
        &tx,
        "max_intentos_login",
        &cfg.max_intentos_login.to_string(),
    )?;
    guardar_config_str(&tx, "bloqueo_login_min", &cfg.bloqueo_login_min.to_string())?;

    registrar_auditoria(
        &tx,
        Some(actor),
        "config_seguridad",
        "configuracion",
        None,
        &format!(
            "Seguridad={}, TTL={}m, max_intentos={}, bloqueo={}m",
            cfg.seguridad_activa, cfg.sesion_ttl_min, cfg.max_intentos_login, cfg.bloqueo_login_min
        ),
    )?;
    tx.commit()?;
    Ok(cfg.clone())
}
