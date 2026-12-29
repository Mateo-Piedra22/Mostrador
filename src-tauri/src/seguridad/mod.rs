//! Servicio de seguridad, sesiones revocables, RBAC dinámico, PIN de supervisor y auditoría.

pub mod crypto;
pub mod permisos;

use chrono::{Duration, NaiveDateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, offset_argentina};
use crate::core::validacion::{validar_pin, validar_pin_nuevo, validar_texto_obligatorio};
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

#[path = "sesiones.rs"]
mod sesiones;
pub use sesiones::*;
#[path = "supervisores.rs"]
mod supervisores;
pub use supervisores::*;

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
        Some(p) => Some(crypto::hashear_pin(&validar_pin_nuevo(p)?)?),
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
        Some(p) => Some(crypto::hashear_pin(&validar_pin_nuevo(p)?)?),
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
#[path = "mod_tests.rs"]
mod tests;
