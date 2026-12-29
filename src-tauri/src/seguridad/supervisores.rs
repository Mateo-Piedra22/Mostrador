//! Autorizaciones temporales de supervisor con PIN y consumo de autorizaciones.

use super::*;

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
pub(crate) fn clave_intento_supervisor(actor_id: i64, supervisor_nombre: &str) -> String {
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
