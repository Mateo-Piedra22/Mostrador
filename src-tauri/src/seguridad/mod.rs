//! Servicio de seguridad, sesiones revocables, RBAC dinámico, PIN de supervisor y auditoría.

pub mod crypto;
pub mod permisos;

use chrono::{Duration, NaiveDateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, offset_argentina};
use crate::core::validacion::{validar_pin, validar_texto_obligatorio};
use crate::error::ErrorMostrador;
use crate::seguridad::permisos::{es_permiso_valido, PERMISOS_PROTEGIDOS_ADMIN};

/// Contexto autenticado de quien ejecuta un comando IPC.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextoSesion {
    /// Identificador del usuario activo.
    pub usuario_id: i64,
    /// Nombre visible del usuario.
    pub usuario_nombre: String,
    /// Código estable del rol (`admin`, `supervisor`, `cajero` o custom).
    pub rol_codigo: String,
    /// Nombre legible del rol.
    pub rol_nombre: String,
    /// Lista efectiva de permisos asignados al rol.
    pub permisos: Vec<String>,
    /// `true` cuando el acceso con PIN está habilitado.
    pub seguridad_activa: bool,
}

impl ContextoSesion {
    /// Indica si el actor posee un permiso específico.
    #[must_use]
    pub fn tiene_permiso(&self, permiso: &str) -> bool {
        self.permisos.iter().any(|p| p == permiso)
    }
}

/// Respuesta de un inicio de sesión exitoso.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultadoLogin {
    /// Token CSPRNG en texto plano (solo se devuelve una vez al cliente).
    pub token: String,
    /// Fecha/hora de expiración (`YYYY-MM-DD HH:MM:SS`).
    pub expira_en: String,
    /// Contexto efectivo de sesión.
    pub sesion: ContextoSesion,
}

/// Datos públicos de un usuario (nunca incluye `pin_hash`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsuarioResumen {
    /// Identificador único.
    pub id: i64,
    /// Nombre visible.
    pub nombre: String,
    /// ID del rol asignado.
    pub rol_id: i64,
    /// Código del rol.
    pub rol_codigo: String,
    /// Nombre del rol.
    pub rol_nombre: String,
    /// Indica si ya tiene un PIN protegido configurado.
    pub tiene_pin: bool,
    /// Estado lógico del usuario.
    pub activo: bool,
    /// Fecha de alta.
    pub creado_en: String,
}

/// Datos mínimos para poblar el selector de usuarios en la pantalla de ingreso.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsuarioLogin {
    /// Identificador único.
    pub id: i64,
    /// Nombre visible.
    pub nombre: String,
}

/// Entrada para crear o actualizar un usuario.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaUsuario {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// Nombre visible único.
    pub nombre: String,
    /// Rol asignado.
    pub rol_id: i64,
    /// PIN nuevo opcional (vacío conserva el actual en edición).
    pub pin: Option<String>,
    /// Estado activo/inactivo.
    pub activo: bool,
}

/// Rol con su matriz completa de permisos.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RolDetalle {
    /// Identificador único.
    pub id: i64,
    /// Código interno único.
    pub codigo: String,
    /// Nombre legible en español.
    pub nombre: String,
    /// Descripción breve.
    pub descripcion: String,
    /// `true` para roles base del sistema (`admin`, `supervisor`, `cajero`).
    pub sistema: bool,
    /// Permisos asignados.
    pub permisos: Vec<String>,
    /// Cantidad de usuarios asignados a este rol.
    pub usuarios_asignados: i64,
}

/// Entrada para crear o actualizar un rol personalizado o de sistema.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaRol {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// Código interno (ej. `encargado_deposito`).
    pub codigo: String,
    /// Nombre visible.
    pub nombre: String,
    /// Descripción opcional.
    pub descripcion: String,
    /// Lista de códigos de permiso seleccionados.
    pub permisos: Vec<String>,
}

/// Parámetros de seguridad y políticas de sesión.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigSeguridad {
    /// `true` exige usuario y PIN para operar la aplicación.
    pub seguridad_activa: bool,
    /// Duración de la sesión en minutos (`15..=1440`).
    pub sesion_ttl_min: i64,
    /// Intentos fallidos antes del bloqueo temporal (`3..=10`).
    pub max_intentos_login: i64,
    /// Minutos de bloqueo temporal tras fallos consecutivos (`1..=60`).
    pub bloqueo_login_min: i64,
}

/// Resultado de una autorización puntual por PIN de supervisor.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutorizacionSupervisor {
    /// ID del supervisor que autorizó.
    pub supervisor_id: i64,
    /// Nombre visible del supervisor.
    pub supervisor_nombre: String,
    /// Rol del supervisor.
    pub rol_codigo: String,
    /// Permiso autorizado.
    pub permiso: String,
    /// Fecha/hora de la autorización.
    pub autorizada_en: String,
    /// Token CSPRNG de un solo uso (TTL 120 s) ligado a `(cajero, permiso)`.
    pub token_autorizacion: String,
    /// Fecha/hora de expiración (`YYYY-MM-DD HH:MM:SS`).
    pub expira_en: String,
}

/// Filtro para consultar el registro de auditoría.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct FiltroAuditoria {
    /// Filtro opcional por acción exacta.
    pub accion: Option<String>,
    /// Filtro opcional por subcadena de usuario.
    pub usuario: Option<String>,
    /// Cantidad máxima de registros (`1..=200`).
    pub limite: Option<i64>,
    /// Desplazamiento para paginación.
    pub offset: Option<i64>,
}

/// Fila del registro de auditoría.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntradaAuditoria {
    /// Identificador único.
    pub id: i64,
    /// Fecha y hora local.
    pub fecha: String,
    /// Nombre del usuario actor.
    pub usuario_nombre: String,
    /// Código del rol al momento del evento.
    pub rol_codigo: String,
    /// Tipo de acción registrada.
    pub accion: String,
    /// Entidad afectada (opcional).
    pub entidad: String,
    /// ID de la entidad afectada (opcional).
    pub entidad_id: Option<i64>,
    /// Descripción detallada.
    pub detalle: String,
}

fn leer_config_str(
    conn: &Connection,
    clave: &str,
    defecto: &str,
) -> Result<String, ErrorMostrador> {
    let valor = conn
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = ?1",
            [clave],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(valor.unwrap_or_else(|| defecto.to_string()))
}

fn guardar_config_str(conn: &Connection, clave: &str, valor: &str) -> Result<(), ErrorMostrador> {
    conn.execute(
        "INSERT INTO configuracion (clave, valor, descripcion, actualizado_en)
         VALUES (?1, ?2, '', ?3)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en",
        params![clave, valor, ahora_local_iso()],
    )?;
    Ok(())
}

/// Lee las políticas de seguridad persistidas en `configuracion`.
///
/// Falla cerrado: ante cualquier error de SQLite, un valor corrupto en `seguridad_activa`,
/// o ausencia de la fila `seguridad_activa` habiendo administradores activos con PIN,
/// devuelve `Err` en lugar de degradar silenciosamente a acceso sin PIN.
pub fn obtener_config_seguridad(conn: &Connection) -> Result<ConfigSeguridad, ErrorMostrador> {
    let activa_opt: Option<String> = conn
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = 'seguridad_activa'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let activa = match activa_opt.as_deref().map(str::trim) {
        Some("0") => false,
        Some("1") => true,
        None => {
            if contar_admins_activos_con_pin(conn)? > 0 {
                return Err(ErrorMostrador::BaseDatos(
                    "Falta la clave 'seguridad_activa' mientras existen administradores con PIN. Por seguridad el acceso quedó cerrado."
                        .to_string(),
                ));
            }
            false
        }
        Some(_) => {
            return Err(ErrorMostrador::BaseDatos(
                "La configuración de seguridad está dañada. Revisá la base de datos antes de ingresar."
                    .to_string(),
            ));
        }
    };
    let ttl = leer_config_str(conn, "sesion_ttl_min", "480")?
        .parse::<i64>()
        .unwrap_or(480)
        .clamp(15, 1440);
    let max_intentos = leer_config_str(conn, "max_intentos_login", "5")?
        .parse::<i64>()
        .unwrap_or(5)
        .clamp(3, 10);
    let bloqueo = leer_config_str(conn, "bloqueo_login_min", "5")?
        .parse::<i64>()
        .unwrap_or(5)
        .clamp(1, 60);

    Ok(ConfigSeguridad {
        seguridad_activa: activa,
        sesion_ttl_min: ttl,
        max_intentos_login: max_intentos,
        bloqueo_login_min: bloqueo,
    })
}

/// Registra un evento inmutable en `auditoria` con actor, rol, entidad y detalle.
pub fn registrar_auditoria(
    conn: &Connection,
    actor: Option<&ContextoSesion>,
    accion: &str,
    entidad: &str,
    entidad_id: Option<i64>,
    detalle: &str,
) -> Result<(), ErrorMostrador> {
    let (uid, unom, rcod) = match actor {
        Some(ctx) => (
            Some(ctx.usuario_id),
            ctx.usuario_nombre.as_str(),
            ctx.rol_codigo.as_str(),
        ),
        None => (None, "sistema", "sistema"),
    };
    conn.execute(
        "INSERT INTO auditoria (fecha, usuario_id, usuario_nombre, rol_codigo, accion, entidad, entidad_id, detalle)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![ahora_local_iso(), uid, unom, rcod, accion, entidad, entidad_id, detalle],
    )?;
    Ok(())
}

fn cargar_permisos_rol(conn: &Connection, rol_id: i64) -> Result<Vec<String>, ErrorMostrador> {
    let mut stmt =
        conn.prepare("SELECT permiso FROM rol_permisos WHERE rol_id = ?1 ORDER BY permiso ASC")?;
    let filas = stmt.query_map([rol_id], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

fn contar_admins_activos_con_pin(conn: &Connection) -> Result<i64, ErrorMostrador> {
    let cant: i64 = conn.query_row(
        "SELECT COUNT(*) FROM usuarios u
         JOIN roles r ON r.id = u.rol_id
         WHERE u.activo = 1 AND r.codigo = 'admin' AND u.pin_hash <> ''",
        [],
        |r| r.get(0),
    )?;
    Ok(cant)
}

/// Revoca todas las sesiones activas de un usuario específico.
pub fn revocar_sesiones_usuario(conn: &Connection, usuario_id: i64) -> Result<(), ErrorMostrador> {
    conn.execute(
        "UPDATE sesiones SET revocada = 1 WHERE usuario_id = ?1 AND revocada = 0",
        [usuario_id],
    )?;
    Ok(())
}

/// Revoca todas las sesiones activas de un rol (por ejemplo al reducir sus permisos).
pub fn revocar_sesiones_rol(conn: &Connection, rol_id: i64) -> Result<(), ErrorMostrador> {
    conn.execute(
        "UPDATE sesiones SET revocada = 1
         WHERE revocada = 0 AND usuario_id IN (SELECT id FROM usuarios WHERE rol_id = ?1)",
        [rol_id],
    )?;
    Ok(())
}

/// Revoca todas las sesiones del sistema (tras restauraciones o migraciones).
pub fn revocar_todas_las_sesiones(conn: &Connection) -> Result<(), ErrorMostrador> {
    conn.execute("UPDATE sesiones SET revocada = 1 WHERE revocada = 0", [])?;
    Ok(())
}

fn ahora_ar_dt() -> NaiveDateTime {
    Utc::now().with_timezone(&offset_argentina()).naive_local()
}

fn fecha_ahora_mas_min(minutos: i64) -> String {
    (ahora_ar_dt() + Duration::minutes(minutos))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

fn fecha_ahora_mas_seg(segundos: i64) -> String {
    (ahora_ar_dt() + Duration::seconds(segundos))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

fn parsear_fecha_hora(raw: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(raw.trim(), "%Y-%m-%d %H:%M:%S").ok()
}

fn verificar_bloqueo_login(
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

fn registrar_intento_login(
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

type FilaSesionResuelta = (i64, String, i64, String, String, String, i64, String);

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

const HASH_PIN_DUMMY: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

struct DatosUsuarioLogin {
    uid: i64,
    unom: String,
    rid: i64,
    rcod: String,
    rnom: String,
    pin_hash: String,
    activo: i64,
}

fn consultar_usuario_login(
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

fn registrar_login_exitoso(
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

fn registrar_login_fallido(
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

enum PreparacionLogin {
    Error(ErrorMostrador),
    Verificar {
        cfg: ConfigSeguridad,
        pin_limpio: String,
        usuario: Option<DatosUsuarioLogin>,
    },
}

enum VerificacionPin {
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

/// Lista usuarios activos con PIN cuyo rol posee el permiso indicado (para `ModalSupervisor`).
pub fn listar_supervisores_autorizacion(
    conn: &Connection,
    permiso: &str,
) -> Result<Vec<UsuarioLogin>, ErrorMostrador> {
    if !es_permiso_valido(permiso) {
        return Err(ErrorMostrador::Validacion(format!(
            "Permiso desconocido: '{permiso}'."
        )));
    }
    let mut stmt = conn.prepare(
        "SELECT DISTINCT u.id, u.nombre
         FROM usuarios u
         JOIN rol_permisos rp ON rp.rol_id = u.rol_id
         WHERE u.activo = 1 AND u.pin_hash <> '' AND rp.permiso = ?1
         ORDER BY u.nombre ASC",
    )?;
    let filas = stmt.query_map([permiso], |r| {
        Ok(UsuarioLogin {
            id: r.get(0)?,
            nombre: r.get(1)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Clave sintética por `(actor, supervisor)` para limitar intentos de autorización
/// sin incrementar ni bloquear `intentos_login` del login principal del supervisor (`BED-019`).
fn clave_intento_supervisor(actor_id: i64, supervisor_nombre: &str) -> String {
    format!(
        "__sup_auth__:{actor_id}:{}",
        supervisor_nombre.trim().to_ascii_lowercase()
    )
}

/// Igual que [`autorizar_supervisor`], ejecutando la verificación Argon2id fuera del
/// `Mutex<Connection>` de SQLite (`N-P1-22`).
pub fn autorizar_supervisor_sin_lock(
    bd: &crate::db::BaseDatos,
    actor: &ContextoSesion,
    usuario_supervisor: &str,
    pin: &str,
    permiso: &str,
    motivo: &str,
) -> Result<AutorizacionSupervisor, ErrorMostrador> {
    if !es_permiso_valido(permiso) {
        return Err(ErrorMostrador::Validacion(format!(
            "Permiso desconocido: '{permiso}'."
        )));
    }
    let sup_nombre_req = validar_texto_obligatorio(usuario_supervisor, "Supervisor", 60)?;
    let pin_limpio = validar_pin(pin)?;
    let clave_limite = clave_intento_supervisor(actor.usuario_id, &sup_nombre_req);

    let (cfg, fila) = bd.con_conexion(|conn| {
        let cfg = obtener_config_seguridad(conn)?;
        verificar_bloqueo_login(conn, &clave_limite, &cfg)?;
        let fila: Option<(i64, String, String, String)> = conn
            .query_row(
                "SELECT u.id, u.nombre, r.codigo, u.pin_hash
                 FROM usuarios u
                 JOIN roles r ON r.id = u.rol_id
                 JOIN rol_permisos rp ON rp.rol_id = u.rol_id AND rp.permiso = ?2
                 WHERE u.activo = 1 AND u.pin_hash <> ''
                   AND LOWER(u.nombre) = LOWER(?1)
                 LIMIT 1",
                params![&sup_nombre_req, permiso],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        Ok((cfg, fila))
    })?;

    let pin_ok = match &fila {
        Some((_, _, _, hash)) => crypto::verificar_pin_hash(&pin_limpio, hash),
        None => {
            let _ver = crypto::verificar_pin_hash(&pin_limpio, HASH_PIN_DUMMY);
            false
        }
    };

    bd.con_conexion(|conn| {
        verificar_bloqueo_login(conn, &clave_limite, &cfg)?;
        let Some((sup_id, sup_nombre, sup_rol, hash_leido)) = fila else {
            registrar_intento_login(conn, &clave_limite, false)?;
            registrar_auditoria(
                conn,
                Some(actor),
                "autorizacion_denegada",
                "permiso",
                None,
                &format!("Intento denegado para '{permiso}' (supervisor='{sup_nombre_req}')"),
            )?;
            return Err(ErrorMostrador::PermisoDenegado(
                "PIN inválido o el usuario no tiene el permiso requerido.".to_string(),
            ));
        };
        let sigue_vigente: Option<String> = conn
            .query_row(
                "SELECT u.pin_hash
                 FROM usuarios u
                 JOIN rol_permisos rp ON rp.rol_id = u.rol_id AND rp.permiso = ?2
                 WHERE u.id = ?1 AND u.activo = 1 AND u.pin_hash <> ''",
                params![sup_id, permiso],
                |r| r.get(0),
            )
            .optional()?;
        if !pin_ok || sigue_vigente.as_deref() != Some(hash_leido.as_str()) {
            registrar_intento_login(conn, &clave_limite, false)?;
            registrar_auditoria(
                conn,
                Some(actor),
                "autorizacion_denegada",
                "usuario",
                Some(sup_id),
                &format!("PIN inválido de supervisor para '{permiso}'"),
            )?;
            return Err(ErrorMostrador::PermisoDenegado(
                "PIN inválido o el usuario no tiene el permiso requerido.".to_string(),
            ));
        }

        registrar_intento_login(conn, &clave_limite, true)?;
        let ahora = ahora_local_iso();
        let expira_en = fecha_ahora_mas_seg(120);
        let (token_plano, token_hash) = crypto::generar_token_sesion();
        conn.execute(
            "INSERT INTO autorizaciones_supervisor
                (token_hash, cajero_usuario_id, supervisor_usuario_id, permiso, creada_en, expira_en, usada)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
            params![token_hash, actor.usuario_id, sup_id, permiso, ahora, expira_en],
        )?;

        let motivo_limpio = motivo.trim();
        let detalle = if motivo_limpio.is_empty() {
            format!("Autorizado '{permiso}' por {sup_nombre}")
        } else {
            format!("Autorizado '{permiso}' por {sup_nombre}: {motivo_limpio}")
        };
        registrar_auditoria(
            conn,
            Some(actor),
            "autorizacion_supervisor",
            "usuario",
            Some(sup_id),
            &detalle,
        )?;

        Ok(AutorizacionSupervisor {
            supervisor_id: sup_id,
            supervisor_nombre: sup_nombre,
            rol_codigo: sup_rol,
            permiso: permiso.to_string(),
            autorizada_en: ahora,
            token_autorizacion: token_plano,
            expira_en,
        })
    })
}

/// Autoriza una acción puntual con PIN de supervisor y emite token CSPRNG single-use (TTL 120s).
/// Exige `usuario_supervisor` explícito y aísla los fallos por `(actor, supervisor)` para impedir
/// DoS sobre la cuenta del supervisor o sobre otros cajeros (`BE-04`, `BE-19`, `BED-019`).
pub fn autorizar_supervisor(
    conn: &Connection,
    actor: &ContextoSesion,
    usuario_supervisor: &str,
    pin: &str,
    permiso: &str,
    motivo: &str,
) -> Result<AutorizacionSupervisor, ErrorMostrador> {
    if !es_permiso_valido(permiso) {
        return Err(ErrorMostrador::Validacion(format!(
            "Permiso desconocido: '{permiso}'."
        )));
    }
    let sup_nombre_req = validar_texto_obligatorio(usuario_supervisor, "Supervisor", 60)?;
    let pin_limpio = validar_pin(pin)?;
    let cfg = obtener_config_seguridad(conn)?;
    let clave_limite = clave_intento_supervisor(actor.usuario_id, &sup_nombre_req);

    verificar_bloqueo_login(conn, &clave_limite, &cfg)?;

    let fila: Option<(i64, String, String, String)> = conn
        .query_row(
            "SELECT u.id, u.nombre, r.codigo, u.pin_hash
             FROM usuarios u
             JOIN roles r ON r.id = u.rol_id
             JOIN rol_permisos rp ON rp.rol_id = u.rol_id AND rp.permiso = ?2
             WHERE u.activo = 1 AND u.pin_hash <> ''
               AND LOWER(u.nombre) = LOWER(?1)
             LIMIT 1",
            params![&sup_nombre_req, permiso],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let Some((sup_id, sup_nombre, sup_rol, hash)) = fila else {
        registrar_intento_login(conn, &clave_limite, false)?;
        registrar_auditoria(
            conn,
            Some(actor),
            "autorizacion_denegada",
            "permiso",
            None,
            &format!("Intento denegado para '{permiso}' (supervisor='{sup_nombre_req}')"),
        )?;
        return Err(ErrorMostrador::PermisoDenegado(
            "PIN inválido o el usuario no tiene el permiso requerido.".to_string(),
        ));
    };

    if !crypto::verificar_pin_hash(&pin_limpio, &hash) {
        registrar_intento_login(conn, &clave_limite, false)?;
        registrar_auditoria(
            conn,
            Some(actor),
            "autorizacion_denegada",
            "usuario",
            Some(sup_id),
            &format!("PIN inválido de supervisor para '{permiso}'"),
        )?;
        return Err(ErrorMostrador::PermisoDenegado(
            "PIN inválido o el usuario no tiene el permiso requerido.".to_string(),
        ));
    }

    registrar_intento_login(conn, &clave_limite, true)?;
    let ahora = ahora_local_iso();
    let expira_en = fecha_ahora_mas_seg(120);
    let (token_plano, token_hash) = crypto::generar_token_sesion();
    conn.execute(
        "INSERT INTO autorizaciones_supervisor
            (token_hash, cajero_usuario_id, supervisor_usuario_id, permiso, creada_en, expira_en, usada)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
        params![token_hash, actor.usuario_id, sup_id, permiso, ahora, expira_en],
    )?;

    let motivo_limpio = motivo.trim();
    let detalle = if motivo_limpio.is_empty() {
        format!("Autorizado '{permiso}' por {sup_nombre}")
    } else {
        format!("Autorizado '{permiso}' por {sup_nombre}: {motivo_limpio}")
    };
    registrar_auditoria(
        conn,
        Some(actor),
        "autorizacion_supervisor",
        "usuario",
        Some(sup_id),
        &detalle,
    )?;

    Ok(AutorizacionSupervisor {
        supervisor_id: sup_id,
        supervisor_nombre: sup_nombre,
        rol_codigo: sup_rol,
        permiso: permiso.to_string(),
        autorizada_en: ahora,
        token_autorizacion: token_plano,
        expira_en,
    })
}

/// Valida y consume atómicamente un token de autorización single-use ligado a `(cajero_id, permiso)`.
pub fn consumir_autorizacion_supervisor(
    conn: &Connection,
    cajero_usuario_id: i64,
    token_autorizacion: Option<&str>,
    permiso: &str,
) -> Result<i64, ErrorMostrador> {
    let Some(raw) = token_autorizacion.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(ErrorMostrador::PermisoDenegado(format!(
            "No tenés permiso para '{permiso}'. Solicitá autorización de supervisor."
        )));
    };
    let hash = crypto::hashear_token_sesion(raw);
    let fila: Option<(i64, i64, String, String, i64)> = conn
        .query_row(
            "SELECT cajero_usuario_id, supervisor_usuario_id, permiso, expira_en, usada
             FROM autorizaciones_supervisor WHERE token_hash = ?1",
            [&hash],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((cajero_db, sup_id, perm_db, expira_en, usada)) = fila else {
        return Err(ErrorMostrador::PermisoDenegado(
            "Autorización de supervisor inválida.".to_string(),
        ));
    };
    if usada != 0 {
        return Err(ErrorMostrador::PermisoDenegado(
            "La autorización de supervisor ya fue utilizada.".to_string(),
        ));
    }
    if cajero_db != cajero_usuario_id || perm_db != permiso {
        return Err(ErrorMostrador::PermisoDenegado(
            "La autorización de supervisor no corresponde a esta operación o usuario.".to_string(),
        ));
    }
    if let Some(exp_dt) = parsear_fecha_hora(&expira_en) {
        if exp_dt <= ahora_ar_dt() {
            return Err(ErrorMostrador::PermisoDenegado(
                "La autorización de supervisor venció (120 s). Solicitá un nuevo PIN.".to_string(),
            ));
        }
    } else {
        return Err(ErrorMostrador::PermisoDenegado(
            "Autorización de supervisor corrupta.".to_string(),
        ));
    }
    let actualizadas = conn.execute(
        "UPDATE autorizaciones_supervisor SET usada = 1 WHERE token_hash = ?1 AND usada = 0",
        [&hash],
    )?;
    if actualizadas != 1 {
        return Err(ErrorMostrador::PermisoDenegado(
            "La autorización de supervisor ya fue consumida.".to_string(),
        ));
    }
    Ok(sup_id)
}

/// Lista usuarios activos que tienen PIN configurado (solo `id` y `nombre`, apto para login).
pub fn listar_usuarios_login(conn: &Connection) -> Result<Vec<UsuarioLogin>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, nombre FROM usuarios WHERE activo = 1 AND pin_hash <> '' ORDER BY nombre ASC",
    )?;
    let filas = stmt.query_map([], |r| {
        Ok(UsuarioLogin {
            id: r.get(0)?,
            nombre: r.get(1)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Lista todos los usuarios con su rol (sin exponer `pin_hash`).
pub fn listar_usuarios(conn: &Connection) -> Result<Vec<UsuarioResumen>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT u.id, u.nombre, u.rol_id, r.codigo, r.nombre, (u.pin_hash <> ''), u.activo, u.creado_en
         FROM usuarios u
         JOIN roles r ON r.id = u.rol_id
         ORDER BY u.activo DESC, u.nombre ASC",
    )?;
    let filas = stmt.query_map([], |r| {
        Ok(UsuarioResumen {
            id: r.get(0)?,
            nombre: r.get(1)?,
            rol_id: r.get(2)?,
            rol_codigo: r.get(3)?,
            rol_nombre: r.get(4)?,
            tiene_pin: r.get::<_, i64>(5)? != 0,
            activo: r.get::<_, i64>(6)? != 0,
            creado_en: r.get(7)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Bloquea escalamiento de privilegios: un actor no-`admin` nunca puede asignar el rol `admin`,
/// editar cuentas `admin` ni asignar roles con permisos que él mismo no posee.
fn verificar_no_escalamiento_usuario(
    conn: &Connection,
    actor: &ContextoSesion,
    rol_destino_id: i64,
    rol_destino_codigo: &str,
    rol_previo_codigo: Option<&str>,
) -> Result<(), ErrorMostrador> {
    if !actor.seguridad_activa || actor.rol_codigo == "admin" {
        return Ok(());
    }
    if rol_previo_codigo == Some("admin") {
        return Err(ErrorMostrador::PermisoDenegado(
            "Solo un Administrador puede modificar una cuenta con rol Administrador.".to_string(),
        ));
    }
    if rol_destino_codigo == "admin" {
        return Err(ErrorMostrador::PermisoDenegado(
            "Solo un Administrador puede asignar el rol Administrador.".to_string(),
        ));
    }
    let permisos_rol = cargar_permisos_rol(conn, rol_destino_id)?;
    for p in permisos_rol {
        if !actor.tiene_permiso(&p) {
            return Err(ErrorMostrador::PermisoDenegado(format!(
                "No podés asignar un rol que incluye el permiso '{p}' porque tu rol no lo posee."
            )));
        }
    }
    Ok(())
}

fn persistir_usuario_con_hash(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaUsuario,
    nombre: &str,
    pin_nuevo: Option<&str>,
) -> Result<UsuarioResumen, ErrorMostrador> {
    let tx = conn.transaction()?;
    let rol_codigo: String = tx
        .query_row(
            "SELECT codigo FROM roles WHERE id = ?1",
            [entrada.rol_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| ErrorMostrador::Validacion("El rol seleccionado no existe.".to_string()))?;

    let cfg = obtener_config_seguridad(&tx)?;
    let uid = if let Some(id) = entrada.id {
        let previo: Option<(String, i64, i64, String)> = tx
            .query_row(
                "SELECT r.codigo, u.rol_id, u.activo, u.pin_hash
                 FROM usuarios u JOIN roles r ON r.id = u.rol_id
                 WHERE u.id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((rol_previo, rol_id_previo, activo_previo, hash_previo)) = previo else {
            return Err(ErrorMostrador::NoEncontrado(format!("Usuario #{id}")));
        };

        verificar_no_escalamiento_usuario(
            &tx,
            actor,
            entrada.rol_id,
            &rol_codigo,
            Some(&rol_previo),
        )?;

        // Evita dejar el sistema sin administrador activo con PIN
        let pierde_admin = rol_previo == "admin"
            && (!entrada.activo || rol_codigo != "admin")
            && !hash_previo.is_empty()
            && activo_previo != 0;
        if cfg.seguridad_activa && pierde_admin && contar_admins_activos_con_pin(&tx)? <= 1 {
            return Err(ErrorMostrador::Validacion(
                "No podés desactivar ni cambiar el rol del último Administrador con PIN."
                    .to_string(),
            ));
        }

        if let Some(hash) = pin_nuevo {
            tx.execute(
                "UPDATE usuarios SET nombre = ?1, rol_id = ?2, pin_hash = ?3, activo = ?4 WHERE id = ?5",
                params![nombre, entrada.rol_id, hash, i64::from(entrada.activo), id],
            )?;
        } else {
            tx.execute(
                "UPDATE usuarios SET nombre = ?1, rol_id = ?2, activo = ?3 WHERE id = ?4",
                params![nombre, entrada.rol_id, i64::from(entrada.activo), id],
            )?;
        }

        if pin_nuevo.is_some() || !entrada.activo || rol_id_previo != entrada.rol_id {
            revocar_sesiones_usuario(&tx, id)?;
        }
        registrar_auditoria(
            &tx,
            Some(actor),
            "usuario_editar",
            "usuario",
            Some(id),
            &format!(
                "Usuario '{nombre}' actualizado (rol={rol_codigo}, activo={})",
                entrada.activo
            ),
        )?;
        id
    } else {
        verificar_no_escalamiento_usuario(&tx, actor, entrada.rol_id, &rol_codigo, None)?;
        let hash = pin_nuevo.unwrap_or("");
        tx.execute(
            "INSERT INTO usuarios (nombre, rol_id, pin_hash, activo, creado_en)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                nombre,
                entrada.rol_id,
                hash,
                i64::from(entrada.activo),
                ahora_local_iso()
            ],
        )?;
        let nuevo_id = tx.last_insert_rowid();
        registrar_auditoria(
            &tx,
            Some(actor),
            "usuario_crear",
            "usuario",
            Some(nuevo_id),
            &format!("Usuario '{nombre}' creado con rol '{rol_codigo}'"),
        )?;
        nuevo_id
    };

    let resumen = listar_usuarios(&tx)?
        .into_iter()
        .find(|u| u.id == uid)
        .ok_or_else(|| ErrorMostrador::NoEncontrado("Usuario recién guardado".to_string()))?;
    tx.commit()?;
    Ok(resumen)
}

/// Crea o actualiza un usuario ejecutando el hash Argon2id **fuera** del `Mutex<Connection>`
/// y confirmando las escrituras + auditoría en una sola transacción SQLite.
pub fn guardar_usuario_sin_lock(
    bd: &crate::db::BaseDatos,
    actor: &ContextoSesion,
    entrada: &EntradaUsuario,
) -> Result<UsuarioResumen, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre, "Nombre de usuario", 60)?;
    let pin_nuevo = match entrada
        .pin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(p) => Some(crypto::hashear_pin(&validar_pin(p)?)?),
        None => None,
    };
    bd.con_conexion(|conn| {
        persistir_usuario_con_hash(conn, actor, entrada, &nombre, pin_nuevo.as_deref())
    })
}

/// Crea o actualiza un usuario de forma transaccional; revoca sus sesiones si cambia PIN, rol o se desactiva.
pub fn guardar_usuario(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaUsuario,
) -> Result<UsuarioResumen, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre, "Nombre de usuario", 60)?;
    let pin_nuevo = match entrada
        .pin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(p) => Some(crypto::hashear_pin(&validar_pin(p)?)?),
        None => None,
    };
    persistir_usuario_con_hash(conn, actor, entrada, &nombre, pin_nuevo.as_deref())
}

/// Lista todos los roles con sus permisos y cantidad de usuarios asignados.
pub fn listar_roles(conn: &Connection) -> Result<Vec<RolDetalle>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT r.id, r.codigo, r.nombre, r.descripcion, r.sistema,
                (SELECT COUNT(*) FROM usuarios u WHERE u.rol_id = r.id)
         FROM roles r
         ORDER BY r.sistema DESC, r.nombre ASC",
    )?;
    let filas = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, i64>(4)? != 0,
            r.get::<_, i64>(5)?,
        ))
    })?;
    let mut out = Vec::new();
    for f in filas {
        let (id, codigo, nombre, descripcion, sistema, usuarios_asignados) = f?;
        let permisos = cargar_permisos_rol(conn, id)?;
        out.push(RolDetalle {
            id,
            codigo,
            nombre,
            descripcion,
            sistema,
            permisos,
            usuarios_asignados,
        });
    }
    Ok(out)
}

/// Crea o actualiza un rol y su matriz de permisos en una transacción atómica,
/// protegiendo al rol `admin` y evitando escalamiento de privilegios.
pub fn guardar_rol(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaRol,
) -> Result<RolDetalle, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre, "Nombre del rol", 50)?;
    let codigo = validar_texto_obligatorio(&entrada.codigo, "Código del rol", 40)?
        .to_ascii_lowercase()
        .replace(' ', "_");
    if !codigo
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(ErrorMostrador::Validacion(
            "El código del rol solo admite letras, números, guion y guion bajo.".to_string(),
        ));
    }

    for p in &entrada.permisos {
        if !es_permiso_valido(p) {
            return Err(ErrorMostrador::Validacion(format!(
                "Permiso inválido: '{p}'."
            )));
        }
        if actor.seguridad_activa && actor.rol_codigo != "admin" && !actor.tiene_permiso(p) {
            return Err(ErrorMostrador::PermisoDenegado(format!(
                "No podés otorgar el permiso '{p}' porque tu rol no lo posee."
            )));
        }
    }

    let tx = conn.transaction()?;
    let rid = if let Some(id) = entrada.id {
        let existente: Option<(String, i64)> = tx
            .query_row(
                "SELECT codigo, sistema FROM roles WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((codigo_actual, es_sistema)) = existente else {
            return Err(ErrorMostrador::NoEncontrado(format!("Rol #{id}")));
        };
        if codigo_actual == "admin" {
            if actor.seguridad_activa && actor.rol_codigo != "admin" {
                return Err(ErrorMostrador::PermisoDenegado(
                    "Solo un Administrador puede modificar el rol Administrador.".to_string(),
                ));
            }
            for prot in PERMISOS_PROTEGIDOS_ADMIN {
                if !entrada.permisos.iter().any(|p| p == prot) {
                    return Err(ErrorMostrador::Validacion(format!(
                        "No se puede quitar el permiso crítico '{prot}' al rol Administrador."
                    )));
                }
            }
        }
        let codigo_final = if es_sistema != 0 {
            codigo_actual
        } else {
            if codigo == "admin" {
                return Err(ErrorMostrador::Validacion(
                    "El código 'admin' está reservado para el rol del sistema.".to_string(),
                ));
            }
            codigo
        };
        tx.execute(
            "UPDATE roles SET codigo = ?1, nombre = ?2, descripcion = ?3 WHERE id = ?4",
            params![codigo_final, nombre, entrada.descripcion.trim(), id],
        )?;
        tx.execute("DELETE FROM rol_permisos WHERE rol_id = ?1", [id])?;
        for p in &entrada.permisos {
            tx.execute(
                "INSERT OR IGNORE INTO rol_permisos (rol_id, permiso) VALUES (?1, ?2)",
                params![id, p],
            )?;
        }
        revocar_sesiones_rol(&tx, id)?;
        registrar_auditoria(
            &tx,
            Some(actor),
            "rol_editar",
            "rol",
            Some(id),
            &format!(
                "Rol '{nombre}' actualizado ({} permisos)",
                entrada.permisos.len()
            ),
        )?;
        id
    } else {
        if codigo == "admin" {
            return Err(ErrorMostrador::Validacion(
                "El código 'admin' está reservado para el rol del sistema.".to_string(),
            ));
        }
        tx.execute(
            "INSERT INTO roles (codigo, nombre, descripcion, sistema) VALUES (?1, ?2, ?3, 0)",
            params![codigo, nombre, entrada.descripcion.trim()],
        )?;
        let nuevo_id = tx.last_insert_rowid();
        for p in &entrada.permisos {
            tx.execute(
                "INSERT OR IGNORE INTO rol_permisos (rol_id, permiso) VALUES (?1, ?2)",
                params![nuevo_id, p],
            )?;
        }
        registrar_auditoria(
            &tx,
            Some(actor),
            "rol_crear",
            "rol",
            Some(nuevo_id),
            &format!(
                "Rol '{nombre}' creado ({} permisos)",
                entrada.permisos.len()
            ),
        )?;
        nuevo_id
    };

    let detalle = listar_roles(&tx)?
        .into_iter()
        .find(|r| r.id == rid)
        .ok_or_else(|| ErrorMostrador::NoEncontrado("Rol recién guardado".to_string()))?;
    tx.commit()?;
    Ok(detalle)
}

/// Elimina un rol personalizado si no tiene usuarios asignados.
pub fn eliminar_rol(
    conn: &Connection,
    actor: &ContextoSesion,
    rol_id: i64,
) -> Result<(), ErrorMostrador> {
    let fila: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT r.nombre, r.sistema, (SELECT COUNT(*) FROM usuarios u WHERE u.rol_id = r.id)
             FROM roles r WHERE r.id = ?1",
            [rol_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((nombre, sistema, en_uso)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!("Rol #{rol_id}")));
    };
    if sistema != 0 {
        return Err(ErrorMostrador::Validacion(
            "Los roles base del sistema no se pueden eliminar.".to_string(),
        ));
    }
    if en_uso > 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede eliminar un rol que tiene usuarios asignados.".to_string(),
        ));
    }
    conn.execute("DELETE FROM roles WHERE id = ?1", [rol_id])?;
    registrar_auditoria(
        conn,
        Some(actor),
        "rol_eliminar",
        "rol",
        Some(rol_id),
        &format!("Rol '{nombre}' eliminado"),
    )?;
    Ok(())
}

/// Consulta entradas de auditoría en orden cronológico inverso con filtros opcionales.
pub fn listar_auditoria(
    conn: &Connection,
    filtro: &FiltroAuditoria,
) -> Result<Vec<EntradaAuditoria>, ErrorMostrador> {
    let limite = filtro.limite.unwrap_or(50).clamp(1, 200);
    let offset = filtro.offset.unwrap_or(0).max(0);
    let accion = filtro
        .accion
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let usuario = filtro
        .usuario
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let patron_usuario = usuario.map(|u| format!("%{u}%"));

    let mut stmt = conn.prepare(
        "SELECT id, fecha, usuario_nombre, rol_codigo, accion, entidad, entidad_id, detalle
         FROM auditoria
         WHERE (?1 IS NULL OR accion = ?1)
           AND (?2 IS NULL OR LOWER(usuario_nombre) LIKE LOWER(?2))
         ORDER BY id DESC
         LIMIT ?3 OFFSET ?4",
    )?;
    let filas = stmt.query_map(params![accion, patron_usuario, limite, offset], |r| {
        Ok(EntradaAuditoria {
            id: r.get(0)?,
            fecha: r.get(1)?,
            usuario_nombre: r.get(2)?,
            rol_codigo: r.get(3)?,
            accion: r.get(4)?,
            entidad: r.get(5)?,
            entidad_id: r.get(6)?,
            detalle: r.get(7)?,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;

    fn preparar_bd_con_admin_y_cajero() -> Result<BaseDatos, ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let admin_id: i64 = conn.query_row(
                "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
                [],
                |r| r.get(0),
            )?;
            let admin_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'admin'", [], |r| {
                    r.get(0)
                })?;
            let cajero_rol: i64 =
                conn.query_row("SELECT id FROM roles WHERE codigo = 'cajero'", [], |r| {
                    r.get(0)
                })?;
            let ctx = resolver_sesion(conn, None)?;
            guardar_usuario(
                conn,
                &ctx,
                &EntradaUsuario {
                    id: Some(admin_id),
                    nombre: "Mostrador".to_string(),
                    rol_id: admin_rol,
                    pin: Some("123456".to_string()),
                    activo: true,
                },
            )?;
            guardar_usuario(
                conn,
                &ctx,
                &EntradaUsuario {
                    id: None,
                    nombre: "Lucia".to_string(),
                    rol_id: cajero_rol,
                    pin: Some("4321".to_string()),
                    activo: true,
                },
            )?;
            actualizar_config_seguridad(
                conn,
                &ctx,
                &ConfigSeguridad {
                    seguridad_activa: true,
                    sesion_ttl_min: 60,
                    max_intentos_login: 3,
                    bloqueo_login_min: 5,
                },
            )?;
            Ok(())
        })?;
        Ok(bd)
    }

    #[test]
    fn login_token_hasheado_y_rbac_estricto() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            // Sin token debe fallar
            assert!(resolver_sesion(conn, None).is_err());

            // Login cajero
            let login_c = iniciar_sesion(conn, "Lucia", "4321")?;
            assert_eq!(login_c.sesion.rol_codigo, "cajero");

            // Token guardado en DB nunca es texto plano
            let en_db: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sesiones WHERE token_hash = ?1",
                [&login_c.token],
                |r| r.get(0),
            )?;
            assert_eq!(en_db, 0);

            // Cajero puede vender pero NO configurar ni ver costos ni usuarios
            assert!(exigir_permiso(conn, Some(&login_c.token), "pos.sell").is_ok());
            assert!(exigir_permiso(conn, Some(&login_c.token), "catalog.see_cost").is_err());
            assert!(exigir_permiso(conn, Some(&login_c.token), "config.manage").is_err());

            // Logout revoca inmediatamente
            cerrar_sesion(conn, &login_c.token)?;
            assert!(resolver_sesion(conn, Some(&login_c.token)).is_err());
            Ok(())
        })
    }

    #[test]
    fn rate_limiting_bloquea_tras_intentos_fallidos() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            assert!(iniciar_sesion(conn, "Lucia", "0000").is_err());
            assert!(iniciar_sesion(conn, "Lucia", "0001").is_err());
            assert!(iniciar_sesion(conn, "Lucia", "0002").is_err());
            let err = iniciar_sesion(conn, "Lucia", "4321")
                .err()
                .ok_or_else(|| ErrorMostrador::Validacion("Se esperaba bloqueo.".to_string()))?;
            assert!(err.to_string().contains("bloqueado"));
            Ok(())
        })
    }

    #[test]
    fn autorizacion_supervisor_y_revocacion_por_cambio_pin() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            let login_c = iniciar_sesion(conn, "Lucia", "4321")?;
            let login_a = iniciar_sesion(conn, "Mostrador", "123456")?;

            // Supervisor autoriza sales.void y emite token single-use ligado a (cajero, permiso)
            let auth = autorizar_supervisor(
                conn,
                &login_c.sesion,
                "Mostrador",
                "123456",
                "sales.void",
                "Error de carga",
            )?;
            assert_eq!(auth.rol_codigo, "admin");
            assert!(!auth.token_autorizacion.is_empty());
            assert!(resolver_sesion(conn, Some(&login_c.token)).is_ok());

            // No permite consumir el token para otro permiso ni para otro cajero
            assert!(consumir_autorizacion_supervisor(
                conn,
                login_c.sesion.usuario_id,
                Some(&auth.token_autorizacion),
                "pos.discount",
            )
            .is_err());
            assert!(consumir_autorizacion_supervisor(
                conn,
                login_a.sesion.usuario_id,
                Some(&auth.token_autorizacion),
                "sales.void",
            )
            .is_err());
            // Primera vez consume OK, segunda vez falla (single-use)
            assert!(consumir_autorizacion_supervisor(
                conn,
                login_c.sesion.usuario_id,
                Some(&auth.token_autorizacion),
                "sales.void",
            )
            .is_ok());
            assert!(consumir_autorizacion_supervisor(
                conn,
                login_c.sesion.usuario_id,
                Some(&auth.token_autorizacion),
                "sales.void",
            )
            .is_err());

            // Cambiar PIN revoca la sesión previa del cajero
            let cajero_rol_id = listar_roles(conn)?
                .into_iter()
                .find(|r| r.codigo == "cajero")
                .map(|r| r.id)
                .ok_or_else(|| ErrorMostrador::NoEncontrado("rol cajero".to_string()))?;
            guardar_usuario(
                conn,
                &login_a.sesion,
                &EntradaUsuario {
                    id: Some(login_c.sesion.usuario_id),
                    nombre: "Lucia".to_string(),
                    rol_id: cajero_rol_id,
                    pin: Some("9876".to_string()),
                    activo: true,
                },
            )?;
            assert!(resolver_sesion(conn, Some(&login_c.token)).is_err());

            // No permite quitar permisos críticos al rol admin
            let rol_admin = listar_roles(conn)?
                .into_iter()
                .find(|r| r.codigo == "admin")
                .ok_or_else(|| ErrorMostrador::NoEncontrado("rol admin".to_string()))?;
            assert!(guardar_rol(
                conn,
                &login_a.sesion,
                &EntradaRol {
                    id: Some(rol_admin.id),
                    codigo: "admin".to_string(),
                    nombre: "Administrador".to_string(),
                    descripcion: "Desc".to_string(),
                    permisos: vec!["pos.sell".to_string()],
                }
            )
            .is_err());

            // Auditoría registra los eventos
            let aud = listar_auditoria(conn, &FiltroAuditoria::default())?;
            assert!(aud.iter().any(|e| e.accion == "autorizacion_supervisor"));
            Ok(())
        })
    }

    #[test]
    fn supervisor_invalido_bloquea_solo_ese_usuario_y_no_el_sistema() -> Result<(), ErrorMostrador>
    {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            let login_c = iniciar_sesion(conn, "Lucia", "4321")?;
            // 3 fallos con un nombre inexistente no deben bloquear a "Mostrador"
            for _ in 0..3 {
                assert!(autorizar_supervisor(
                    conn,
                    &login_c.sesion,
                    "Inexistente",
                    "0000",
                    "pos.discount",
                    "prueba",
                )
                .is_err());
            }
            let auth = autorizar_supervisor(
                conn,
                &login_c.sesion,
                "Mostrador",
                "123456",
                "pos.discount",
                "ok",
            )?;
            assert_eq!(auth.supervisor_nombre, "Mostrador");
            Ok(())
        })
    }

    #[test]
    fn pin_fallido_supervisor_no_bloquea_login_del_supervisor() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            let login_c = iniciar_sesion(conn, "Lucia", "4321")?;
            let roles = listar_roles(conn)?;
            let cajero_rol = roles
                .iter()
                .find(|r| r.codigo == "cajero")
                .map(|r| r.id)
                .ok_or_else(|| ErrorMostrador::NoEncontrado("rol cajero".to_string()))?;
            let login_a = iniciar_sesion(conn, "Mostrador", "123456")?;
            guardar_usuario(
                conn,
                &login_a.sesion,
                &EntradaUsuario {
                    id: None,
                    nombre: "Tomas".to_string(),
                    rol_id: cajero_rol,
                    pin: Some("5555".to_string()),
                    activo: true,
                },
            )?;
            let login_t = iniciar_sesion(conn, "Tomas", "5555")?;

            // Lucia falla 3 veces (max_intentos_login = 3) contra el supervisor "Mostrador".
            for _ in 0..3 {
                assert!(autorizar_supervisor(
                    conn,
                    &login_c.sesion,
                    "Mostrador",
                    "9999",
                    "pos.discount",
                    "fallo",
                )
                .is_err());
            }

            // Lucia queda bloqueada solo en su propio par (Lucia, Mostrador).
            let err_lucia = autorizar_supervisor(
                conn,
                &login_c.sesion,
                "Mostrador",
                "123456",
                "pos.discount",
                "bloqueado",
            );
            assert!(err_lucia.is_err());
            assert!(err_lucia
                .err()
                .is_some_and(|e| e.to_string().contains("bloqueado")));

            // El login principal del admin "Mostrador" sigue funcionando normalmente.
            let nuevo_login_admin = iniciar_sesion(conn, "Mostrador", "123456")?;
            assert_eq!(nuevo_login_admin.sesion.usuario_nombre, "Mostrador");

            // Otro cajero ("Tomas") tampoco queda bloqueado para pedir autorización a "Mostrador".
            let auth_tomas = autorizar_supervisor(
                conn,
                &login_t.sesion,
                "Mostrador",
                "123456",
                "pos.discount",
                "ok otro cajero",
            )?;
            assert_eq!(auth_tomas.supervisor_nombre, "Mostrador");
            Ok(())
        })
    }

    #[test]
    fn impide_activar_seguridad_sin_admin_con_pin() -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let ctx = resolver_sesion(conn, None)?;
            assert!(actualizar_config_seguridad(
                conn,
                &ctx,
                &ConfigSeguridad {
                    seguridad_activa: true,
                    sesion_ttl_min: 120,
                    max_intentos_login: 5,
                    bloqueo_login_min: 5,
                }
            )
            .is_err());
            Ok(())
        })
    }

    #[test]
    fn config_seguridad_falla_cerrado_ante_error_sqlite_o_corrupcion() -> Result<(), ErrorMostrador>
    {
        // Caso 1: fallo de lectura SQLite (tabla configuracion inexistente).
        let bd_sin_tabla = BaseDatos::en_memoria()?;
        bd_sin_tabla.con_conexion(|conn| {
            conn.execute_batch("DROP TABLE configuracion;")?;
            assert!(matches!(
                obtener_config_seguridad(conn),
                Err(ErrorMostrador::BaseDatos(_))
            ));
            assert!(matches!(
                resolver_sesion(conn, None),
                Err(ErrorMostrador::BaseDatos(_))
            ));
            Ok(())
        })?;

        // Caso 2: valor corrupto en seguridad_activa no habilita acceso admin sin PIN.
        let bd_corrupta = BaseDatos::en_memoria()?;
        bd_corrupta.con_conexion(|conn| {
            guardar_config_str(conn, "seguridad_activa", "valor_corrupto")?;
            assert!(matches!(
                obtener_config_seguridad(conn),
                Err(ErrorMostrador::BaseDatos(_))
            ));
            assert!(matches!(
                resolver_sesion(conn, None),
                Err(ErrorMostrador::BaseDatos(_))
            ));
            Ok(())
        })?;
        Ok(())
    }

    #[test]
    fn iniciar_sesion_sin_lock_revalida_activo_y_rol_vigente() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        // Desactivar usuario: iniciar_sesion_sin_lock debe rechazarlo.
        bd.con_conexion(|conn| {
            conn.execute("UPDATE usuarios SET activo = 0 WHERE nombre = 'Lucia'", [])?;
            Ok(())
        })?;
        assert!(matches!(
            iniciar_sesion_sin_lock(&bd, "Lucia", "4321"),
            Err(ErrorMostrador::NoAutenticado(_))
        ));
        // Reactivar y degradar/cambiar rol: la sesión refleja el rol vigente leído de SQLite.
        bd.con_conexion(|conn| {
            let sup_rol: i64 = conn.query_row(
                "SELECT id FROM roles WHERE codigo = 'supervisor'",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "UPDATE usuarios SET activo = 1, rol_id = ?1 WHERE nombre = 'Lucia'",
                [sup_rol],
            )?;
            Ok(())
        })?;
        let res = iniciar_sesion_sin_lock(&bd, "Lucia", "4321")?;
        assert_eq!(res.sesion.rol_codigo, "supervisor");
        Ok(())
    }

    #[test]
    fn expiracion_corrupta_falla_cerrado_y_cerrar_sesion_verifica_token(
    ) -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            let login_c = iniciar_sesion(conn, "Lucia", "4321")?;
            assert!(!cerrar_sesion_verificando(conn, "token-inexistente")?);
            assert!(!cerrar_sesion_verificando(conn, "")?);
            assert!(resolver_sesion(conn, Some(&login_c.token)).is_ok());

            // Corromper expira_en -> resolver_sesion debe fallar cerrado y revocarla.
            let hash = crypto::hashear_token_sesion(&login_c.token);
            conn.execute(
                "UPDATE sesiones SET expira_en = 'fecha-corrupta' WHERE token_hash = ?1",
                [&hash],
            )?;
            assert!(matches!(
                resolver_sesion(conn, Some(&login_c.token)),
                Err(ErrorMostrador::SesionExpirada(_))
            ));
            let revocada: i64 = conn.query_row(
                "SELECT revocada FROM sesiones WHERE token_hash = ?1",
                [&hash],
                |r| r.get(0),
            )?;
            assert_eq!(revocada, 1);

            let login_c2 = iniciar_sesion(conn, "Lucia", "4321")?;
            assert!(cerrar_sesion_verificando(conn, &login_c2.token)?);
            assert!(!cerrar_sesion_verificando(conn, &login_c2.token)?);
            Ok(())
        })
    }

    #[test]
    fn bloquea_escalamiento_users_y_roles_manage_a_admin() -> Result<(), ErrorMostrador> {
        let bd = preparar_bd_con_admin_y_cajero()?;
        bd.con_conexion(|conn| {
            let login_a = iniciar_sesion(conn, "Mostrador", "123456")?;
            let rol_gestor = guardar_rol(
                conn,
                &login_a.sesion,
                &EntradaRol {
                    id: None,
                    codigo: "gestor_usuarios".to_string(),
                    nombre: "Gestor Usuarios".to_string(),
                    descripcion: "Solo gestiona cuentas básicas".to_string(),
                    permisos: vec![
                        "users.manage".to_string(),
                        "roles.manage".to_string(),
                        "pos.sell".to_string(),
                    ],
                },
            )?;
            let rol_admin = listar_roles(conn)?
                .into_iter()
                .find(|r| r.codigo == "admin")
                .ok_or_else(|| ErrorMostrador::NoEncontrado("rol admin".to_string()))?;
            let admin_id: i64 = conn.query_row(
                "SELECT id FROM usuarios WHERE nombre = 'Mostrador'",
                [],
                |r| r.get(0),
            )?;

            guardar_usuario(
                conn,
                &login_a.sesion,
                &EntradaUsuario {
                    id: None,
                    nombre: "Gestor".to_string(),
                    rol_id: rol_gestor.id,
                    pin: Some("6543".to_string()),
                    activo: true,
                },
            )?;
            let login_g = iniciar_sesion(conn, "Gestor", "6543")?;

            // No puede crear usuario admin.
            assert!(matches!(
                guardar_usuario(
                    conn,
                    &login_g.sesion,
                    &EntradaUsuario {
                        id: None,
                        nombre: "Escalado".to_string(),
                        rol_id: rol_admin.id,
                        pin: Some("1111".to_string()),
                        activo: true,
                    },
                ),
                Err(ErrorMostrador::PermisoDenegado(_))
            ));
            // No puede modificar al usuario admin existente.
            assert!(matches!(
                guardar_usuario(
                    conn,
                    &login_g.sesion,
                    &EntradaUsuario {
                        id: Some(admin_id),
                        nombre: "Mostrador".to_string(),
                        rol_id: rol_admin.id,
                        pin: Some("9999".to_string()),
                        activo: true,
                    },
                ),
                Err(ErrorMostrador::PermisoDenegado(_))
            ));
            // No puede modificar el rol admin ni crear un rol con permisos que no posee.
            assert!(matches!(
                guardar_rol(
                    conn,
                    &login_g.sesion,
                    &EntradaRol {
                        id: Some(rol_admin.id),
                        codigo: "admin".to_string(),
                        nombre: "Administrador".to_string(),
                        descripcion: "hack".to_string(),
                        permisos: vec![
                            "config.manage".to_string(),
                            "users.manage".to_string(),
                            "roles.manage".to_string(),
                        ],
                    },
                ),
                Err(ErrorMostrador::PermisoDenegado(_))
            ));
            assert!(matches!(
                guardar_rol(
                    conn,
                    &login_g.sesion,
                    &EntradaRol {
                        id: None,
                        codigo: "falso_admin".to_string(),
                        nombre: "Falso Admin".to_string(),
                        descripcion: "desc".to_string(),
                        permisos: vec!["config.manage".to_string()],
                    },
                ),
                Err(ErrorMostrador::PermisoDenegado(_))
            ));
            Ok(())
        })
    }
}
