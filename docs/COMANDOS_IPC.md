# Comandos IPC (Tauri v2)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

| Comando | Tipo | Origen | Descripción |
| --- | --- | --- | --- |
| `obtener_estado_sistema` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve el estado operativo del sistema: versión, ruta SQLite, modo WAL, integridad y conteos. |
| `actualizar_modulos_rubro` | Sync | `src-tauri/src/comandos/mod.rs` | Actualiza el perfil multirubro y los módulos activos del comercio. |
| `desconocido` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve la configuración de módulos sugerida para un perfil de rubro. |
| `migrar_desde_legacy_json` | Sync | `src-tauri/src/comandos/mod.rs` | Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite en una transacción. |
| `desconocido` | Sync | `src-tauri/src/comandos/mod.rs` | Genera un respaldo SQLite consistente en caliente en la carpeta `backups/`. |
| `verificar_actualizacion` | Async | `src-tauri/src/actualizador/mod.rs` | Consulta el endpoint oficial de GitHub Releases (`latest.json`) sin interrumpir la operación. |
| `desconocido` | Sync | `src-tauri/src/actualizador/mod.rs` | Descarga, instala la actualización disponible, hace checkpoint WAL y reinicia Mostrador. |
