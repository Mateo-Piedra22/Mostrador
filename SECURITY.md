# Política de Seguridad — Mostrador

## Modelo de seguridad local-first

Mostrador administra dinero real, cuentas corrientes, credenciales fiscales y operación de caja. Todos los controles críticos deben ejecutarse del lado **nativo (Rust)** sin confiar únicamente en el frontend.

### 1. Controles activos hoy (`v0.4.0` + Fase 6)
- **`unsafe_code = "forbid"`** en `src-tauri/Cargo.toml`.
- **`clippy::unwrap_used = "deny"`**, **`expect_used = "deny"`**, **`panic = "deny"`**, **`dbg_macro = "deny"`**, **`todo = "deny"`**.
- **Hashing de PIN**: **Argon2id** con salt aleatorio generado por CSPRNG.
- **Sesiones revocables**: tokens aleatorios de 256 bits; en SQLite solo se almacena su hash **SHA-256** con comparación en tiempo constante (`subtle`).
- **Rate-limiting y bloqueo temporal** tras intentos fallidos consecutivos; revocación automática de sesiones al cambiar PIN/rol/estado; anti-auto-lockout del último Administrador.
- **CSP estricta** en `src-tauri/tauri.conf.json`: `default-src 'self'`, `script-src 'self'`, `frame-ancestors 'none'`.
- **Capacidades mínimas** en `src-tauri/capabilities/default.json` (`core:default`, `updater:default`, `process:default`, `dialog:default`).
- **Auditoría de dependencias en CI**:
  - `pnpm audit --audit-level=high` bloqueante (0 CVEs conocidas tras actualizar `vitest`, `@vitest/coverage-v8` y `jsdom` en Fase 6).
  - `cargo audit --file src-tauri/Cargo.lock` bloqueante con binario precompilado (`rusqlite 0.44.0` / `libsqlite3-sys 0.41.0` actualizado en Fase 6 para cerrar `RUSTSEC-2026-0459`).
- **Bloqueo de ARCA producción simulada (Fase 6)**: `procesar_cola_arca` rechaza `ambiente == "produccion"` hasta que se implemente WSAA/WSFEv1 real en Fase 10.
- **Secretos y certificados**: `.gitignore` bloquea `*.key`, `*.pem`, `*.pfx`, `*.p12`, `*.crt`, `*.sig`, `.env*`, `data/` y bases SQLite reales. Los certificados cargados se almacenan en `%LOCALAPPDATA%\Mostrador\certificados\` sin exponer claves privadas al frontend ni a logs.
- **Actualizador firmado**: instaladores NSIS firmados en CI con **minisign** (`TAURI_SIGNING_PRIVATE_KEY` + contraseña en GitHub Secrets); clave pública real en `src-tauri/tauri.conf.json`.

### 2. Brechas conocidas abiertas (con fase de cierre asignada)
La auditoría integral de `v0.4.0` identificó hallazgos reales que **se encuentran planificados para cierre explícito** en [tasks/plan.md](tasks/plan.md):
- **Autorización de supervisor (`BE-04`, Fase 8)**: `confirmar_venta` confía aún en un booleano `autorizado_por_supervisor`; se reemplazará por token single-use emitido por el servidor.
- **RBAC y fuga de costos (`BE-06/07/08`, `FE-05`, Fases 7–8)**: varios comandos IPC y vistas exponen `costo_centavos`, turnos o deudas sin exigir permiso mínimo; `tienePermiso()` aún no filtra la UI y `instalar_actualizacion` requiere gating por `config.manage`.
- **Inyección de atributo SVG (`FE-01`, Fase 7)**: `PanelImpresionEtiquetas.tsx` usa `dangerouslySetInnerHTML` sobre un SVG donde Code 128B no escapa `"` ni `'`. Se migrará a render JSX declarativo.
- **Resguardo cifrado de PEM/TA (Fase 10)** y **firma Authenticode de binarios Windows (Fase 8/10)**.
- **Branch Protection en `main`** (activación recomendada tras el próximo release estable; `dependabot_security_updates` a habilitar en GitHub).

*(Detalle completo contra normas OWASP ASVS L2 / IRAM-ISO/IEC 27001 / Ley 25.326 en [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md).)*

---

## Reportar una vulnerabilidad

Si encontrás un fallo de seguridad, **no abras un Issue público** ni incluyas credenciales, certificados o bases de datos reales.

Abrí un aviso privado en GitHub (**Security → Advisories → Report a vulnerability**) indicando:
1. Descripción del problema e impacto estimado.
2. Versión afectada (`vX.Y.Z`).
3. Pasos mínimos para reproducirlo.

Nos comprometemos a acusar recibo y coordinar una corrección prioritaria antes de divulgar detalles públicos.
