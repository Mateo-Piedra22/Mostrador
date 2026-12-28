# Comandos IPC (Tauri v2)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

| Comando | Tipo | Origen | Descripción |
| --- | --- | --- | --- |
| `obtener_estado_sistema` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve el estado operativo del sistema: versión, ruta SQLite, modo WAL, integridad y conteos. |
| `actualizar_modulos_rubro` | Sync | `src-tauri/src/comandos/mod.rs` | Actualiza el perfil multirubro y los módulos activos del comercio (requiere `config.manage`). |
| `obtener_preset_rubro` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve la configuración de módulos sugerida para un perfil de rubro. |
| `migrar_desde_legacy_json` | Sync | `src-tauri/src/comandos/mod.rs` | Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite (requiere `backup.manage`). |
| `crear_respaldo_manual` | Sync | `src-tauri/src/comandos/mod.rs` | Genera un respaldo SQLite consistente en caliente en la carpeta `backups/` (requiere `backup.manage`). |
| `listar_catalogo_permisos` | Sync | `src-tauri/src/comandos/seguridad.rs` | Devuelve el catálogo oficial de permisos granulares en español. |
| `listar_usuarios_login` | Sync | `src-tauri/src/comandos/seguridad.rs` | Devuelve la lista mínima de usuarios activos con PIN para la pantalla de ingreso. |
| `obtener_sesion_actual` | Sync | `src-tauri/src/comandos/seguridad.rs` | Resuelve el contexto de sesión efectivo a partir del token guardado en el cliente. |
| `iniciar_sesion` | Sync | `src-tauri/src/comandos/seguridad.rs` | Inicia sesión con usuario y PIN (Argon2id + rate-limiting) y devuelve un token CSPRNG. |
| `cerrar_sesion` | Sync | `src-tauri/src/comandos/seguridad.rs` | Cierra y revoca la sesión activa. |
| `autorizar_supervisor` | Sync | `src-tauri/src/comandos/seguridad.rs` | Solicita autorización puntual con PIN de supervisor sin cambiar la sesión actual. |
| `obtener_config_seguridad` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lee las políticas de seguridad vigentes. |
| `actualizar_config_seguridad` | Sync | `src-tauri/src/comandos/seguridad.rs` | Actualiza las políticas de acceso (requiere `config.manage`). |
| `listar_roles` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lista roles con su matriz de permisos (requiere `roles.manage` o `users.manage`). |
| `guardar_rol` | Sync | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un rol y sus permisos (requiere `roles.manage`). |
| `eliminar_rol` | Sync | `src-tauri/src/comandos/seguridad.rs` | Elimina un rol personalizado sin usuarios asignados (requiere `roles.manage`). |
| `listar_usuarios` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lista todos los usuarios del sistema sin exponer hashes (requiere `users.manage`). |
| `guardar_usuario` | Sync | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un usuario y su PIN Argon2id (requiere `users.manage`). |
| `listar_auditoria` | Sync | `src-tauri/src/comandos/seguridad.rs` | Consulta el registro inmutable de auditoría (requiere `audit.view`). |
| `verificar_actualizacion` | Async | `src-tauri/src/actualizador/mod.rs` | Consulta el endpoint oficial de GitHub Releases (`latest.json`) sin interrumpir la operación. |
| `instalar_actualizacion` | Async | `src-tauri/src/actualizador/mod.rs` | Descarga, instala la actualización disponible, hace checkpoint WAL y reinicia Mostrador. |
