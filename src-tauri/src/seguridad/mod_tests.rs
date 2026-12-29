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
                pin: Some("4826".to_string()),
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
                pin: Some("2580".to_string()),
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
        let login_c = iniciar_sesion(conn, "Lucia", "2580")?;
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
        let err = iniciar_sesion(conn, "Lucia", "2580")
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
        let login_c = iniciar_sesion(conn, "Lucia", "2580")?;
        let login_a = iniciar_sesion(conn, "Mostrador", "4826")?;

        // Supervisor autoriza sales.void y emite token single-use ligado a (cajero, permiso)
        let auth = autorizar_supervisor(
            conn,
            &login_c.sesion,
            "Mostrador",
            "4826",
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
                pin: Some("7391".to_string()),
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
fn supervisor_invalido_bloquea_solo_ese_usuario_y_no_el_sistema() -> Result<(), ErrorMostrador> {
    let bd = preparar_bd_con_admin_y_cajero()?;
    bd.con_conexion(|conn| {
        let login_c = iniciar_sesion(conn, "Lucia", "2580")?;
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
            "4826",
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
        let login_c = iniciar_sesion(conn, "Lucia", "2580")?;
        let roles = listar_roles(conn)?;
        let cajero_rol = roles
            .iter()
            .find(|r| r.codigo == "cajero")
            .map(|r| r.id)
            .ok_or_else(|| ErrorMostrador::NoEncontrado("rol cajero".to_string()))?;
        let login_a = iniciar_sesion(conn, "Mostrador", "4826")?;
        guardar_usuario(
            conn,
            &login_a.sesion,
            &EntradaUsuario {
                id: None,
                nombre: "Tomas".to_string(),
                rol_id: cajero_rol,
                pin: Some("7391".to_string()),
                activo: true,
            },
        )?;
        let login_t = iniciar_sesion(conn, "Tomas", "7391")?;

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
            "4826",
            "pos.discount",
            "bloqueado",
        );
        assert!(err_lucia.is_err());
        assert!(err_lucia
            .err()
            .is_some_and(|e| e.to_string().contains("bloqueado")));

        // El login principal del admin "Mostrador" sigue funcionando normalmente.
        let nuevo_login_admin = iniciar_sesion(conn, "Mostrador", "4826")?;
        assert_eq!(nuevo_login_admin.sesion.usuario_nombre, "Mostrador");

        // Otro cajero ("Tomas") tampoco queda bloqueado para pedir autorización a "Mostrador".
        let auth_tomas = autorizar_supervisor(
            conn,
            &login_t.sesion,
            "Mostrador",
            "4826",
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
fn config_seguridad_falla_cerrado_ante_error_sqlite_o_corrupcion() -> Result<(), ErrorMostrador> {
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
        iniciar_sesion_sin_lock(&bd, "Lucia", "2580"),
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
    let res = iniciar_sesion_sin_lock(&bd, "Lucia", "2580")?;
    assert_eq!(res.sesion.rol_codigo, "supervisor");
    Ok(())
}

#[test]
fn expiracion_corrupta_falla_cerrado_y_cerrar_sesion_verifica_token() -> Result<(), ErrorMostrador>
{
    let bd = preparar_bd_con_admin_y_cajero()?;
    bd.con_conexion(|conn| {
        let login_c = iniciar_sesion(conn, "Lucia", "2580")?;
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

        let login_c2 = iniciar_sesion(conn, "Lucia", "2580")?;
        assert!(cerrar_sesion_verificando(conn, &login_c2.token)?);
        assert!(!cerrar_sesion_verificando(conn, &login_c2.token)?);
        Ok(())
    })
}

#[test]
fn bloquea_escalamiento_users_y_roles_manage_a_admin() -> Result<(), ErrorMostrador> {
    let bd = preparar_bd_con_admin_y_cajero()?;
    bd.con_conexion(|conn| {
        let login_a = iniciar_sesion(conn, "Mostrador", "4826")?;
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
                pin: Some("2806".to_string()),
                activo: true,
            },
        )?;
        let login_g = iniciar_sesion(conn, "Gestor", "2806")?;

        // No puede crear usuario admin.
        assert!(matches!(
            guardar_usuario(
                conn,
                &login_g.sesion,
                &EntradaUsuario {
                    id: None,
                    nombre: "Escalado".to_string(),
                    rol_id: rol_admin.id,
                    pin: Some("4826".to_string()),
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
                    pin: Some("7391".to_string()),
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
