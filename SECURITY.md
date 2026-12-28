# Política de Seguridad — Mostrador

## Principios Aplicados desde Fase 0
- **Sin código inseguro en Rust**: `unsafe_code = "forbid"` en `src-tauri/Cargo.toml`.
- **Sin panics evitables**: `clippy::unwrap_used = "deny"`, `clippy::expect_used = "deny"`, `clippy::panic = "deny"`.
- **Capacidades mínimas Tauri v2**: Solo se conceden `core:default`, `updater:default`, `process:default` y `dialog:default`.
- **CSP estricta**: Bloqueo de orígenes no autorizados y `frame-ancestors 'none'`.
- **Validación en dos capas**: Paridad entre `src/lib/validacion.ts` y `src-tauri/src/core/validacion.rs`.
- **Protección de llaves y secretos**: `.gitignore` bloquea `*.key`, `*.pem`, `*.pfx`, `*.p12`, `.env*` y `data/`. Las firmas de releases solo residen en GitHub Secrets (`TAURI_SIGNING_PRIVATE_KEY`).

## Reportar una Vulnerabilidad
Abrí un aviso privado al equipo mantenedor indicando pasos para reproducir, impacto y versión afectada (`Settings → Security` o contacto directo del repositorio). No publiques credenciales, bases reales ni datos fiscales en Issues públicos.
