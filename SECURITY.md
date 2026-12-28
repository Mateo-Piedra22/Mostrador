# Política de Seguridad — Mostrador

## Modelo de seguridad local-first

Mostrador administra dinero real, cuentas corrientes, credenciales fiscales y operación de caja. Todos los controles críticos se ejecutan del lado **nativo (Rust)** y nunca confían únicamente en el frontend.

### 1. Hardening del backend Rust
- **`unsafe_code = "forbid"`** en `src-tauri/Cargo.toml`.
- **`clippy::unwrap_used = "deny"`**, **`expect_used = "deny"`**, **`panic = "deny"`**, **`dbg_macro = "deny"`**, **`todo = "deny"`**.
- Errores de dominio tipados (`ErrorMostrador`) serializados en español hacia la interfaz.

### 2. Autenticación, sesiones y RBAC dinámico
- **Hashing de PIN**: **Argon2id** con salt aleatorio generado por CSPRNG.
- **Sesiones revocables**: tokens aleatorios de 256 bits; en SQLite solo se almacena su hash **SHA-256** con comparación en tiempo constante (`subtle`).
- **Rate-limiting y bloqueo temporal** tras intentos fallidos consecutivos.
- **Revocación automática** de sesiones activas al cambiar PIN, rol o estado de un usuario.
- **Anti-auto-lockout**: el sistema impide desactivar, degradar o quitar permisos críticos al último Administrador.
- **Autorización inline por PIN de supervisor** para operaciones sensibles sin cerrar la sesión del cajero.
- **Matriz granular de 25 permisos** verificada en cada comando `#[tauri::command]` mediante `exigir_permiso`.
- **Auditoría inmutable** con actor, rol, acción, entidad y detalle.

### 3. Shell Tauri v2 y superficie mínima
- Capacidades mínimas en `src-tauri/capabilities/default.json` (`core:default`, `updater:default`, `process:default`, `dialog:default`).
- **CSP estricta**: `default-src 'self'`, `frame-ancestors 'none'`, conexiones externas limitadas a GitHub Releases para el actualizador firmado.

### 4. Secretos, certificados ARCA y firmas
- `.gitignore` bloquea `*.key`, `*.pem`, `*.pfx`, `*.p12`, `*.crt`, `*.sig`, `.env*`, `data/` y bases SQLite reales.
- **Certificados ARCA/AFIP**: se validan sus encabezados PEM y se almacenan exclusivamente en `%LOCALAPPDATA%\Mostrador\certificados\`. La clave privada nunca se devuelve al frontend ni se escribe en logs.
- **Actualizador firmado**: los instaladores NSIS se firman en CI con **minisign** usando los secretos de GitHub Actions `TAURI_SIGNING_PRIVATE_KEY` y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. La clave pública real reside en `src-tauri/tauri.conf.json`.

---

## Reportar una vulnerabilidad

Si encontrás un fallo de seguridad, **no abras un Issue público** ni incluyas credenciales, certificados o bases de datos reales.

Abrí un aviso privado en GitHub (**Security → Advisories → Report a vulnerability**) indicando:
1. Descripción del problema e impacto estimado.
2. Versión afectada (`vX.Y.Z`).
3. Pasos mínimos para reproducirlo.

Nos comprometemos a acusar recibo y coordinar una corrección prioritaria antes de divulgar detalles públicos.
