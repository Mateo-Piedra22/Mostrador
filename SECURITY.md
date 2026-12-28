# Política de Seguridad — Mostrador

## Modelo de seguridad local-first

Mostrador administra dinero real, cuentas corrientes, credenciales fiscales y operación de caja. Todos los controles críticos se ejecutan del lado **nativo (Rust)** sin confiar únicamente en el frontend.

### 1. Controles activos (`v0.5.0`)
- **Invariantes del compilador**: `unsafe_code = "forbid"` en `src-tauri/Cargo.toml`; `clippy::unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"`, `dbg_macro = "deny"`, `todo = "deny"`.
- **Autenticación y sesiones**: **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados como **SHA-256** con comparación en tiempo constante (`subtle`), rate-limiting con bloqueo temporal, revocación automática al cambiar PIN/rol/estado y protección anti-auto-lockout del último Administrador.
- **Autorización estricta (`BE-04`, `BE-06..BE-09`)**:
  - Token **CSPRNG single-use** en servidor para autorizaciones de supervisor (sin bypass booleano).
  - RBAC de mínimo privilegio aplicado en cada `#[tauri::command]` y reflejado en la UI (`tienePermiso`).
  - `costo_centavos: Option<i64>` protegido por `catalog.see_cost` y cierre ciego de caja real sin filtrar subtotales.
- **Secretos en reposo (`arca/secretos.rs`)**: cifrado **DPAPI `CurrentUser`** en Windows (vía variables de entorno y `CREATE_NO_WINDOW`, sin interpolación de shell ni `unsafe`) para clave privada ARCA, tokens TA WSAA y Access Token de Mercado Pago. En SQLite solo se guarda el marcador `'dpapi'`; nunca se devuelven al frontend ni a diagnósticos.
- **Transporte y criptografía pure-Rust**: `reqwest 0.13.5` + `rustls 0.23.49` (`ring`, TLS verificado, solo `https://`, timeouts `15s`/`30s`, cero `danger_accept_invalid_certs`), `quick-xml 0.42.0` (escaping SOAP/XML seguro), `rsa 0.10.0` (cierra **`RUSTSEC-2023-0071`**) y `cms 0.3.0-rc.2` / `x509-cert 0.3.2` sin OpenSSL C.
- **Higiene frontend y anti-XSS**:
  - Reglas ESLint (`no-restricted-syntax`) y `scripts/verificar-ui.mjs` prohíben `dangerouslySetInnerHTML` en `src/` y `.toFixed()` en `src/componentes/`.
  - Etiquetas de barras y `<CodigoQr />` se renderizan como `<svg>` declarativo en React JSX (cero CDN externo).
  - CSP estricta en `src-tauri/tauri.conf.json` (`default-src 'self'`, `script-src 'self'`, `frame-ancestors 'none'`) y capacidades mínimas en `src-tauri/capabilities/default.json`.
- **Protección de datos e importación**: strip completo de metadatos EXIF/GPS/XMP/ICC al re-codificar imágenes a **WebP**, protección anti *formula injection* en CSV (`es-AR`), sanitización contra *path traversal* en respaldos/imágenes y exportación/anonimización de clientes (Ley 25.326).
- **Auditoría de dependencias y cadena de suministro en CI**:
  - Actions pineadas por SHA en Node 24, `permissions` mínimas, `concurrency`, `timeout-minutes` y `--locked` en Cargo.
  - `pnpm audit --audit-level=high` bloqueante (`0` CVEs conocidas) y `cargo audit --file src-tauri/Cargo.lock` bloqueante (`rusqlite 0.44.0` / SQLite `3.55.0` cierra `RUSTSEC-2026-0459`; `rsa 0.10.0` cierra `RUSTSEC-2023-0071`).
  - Actualizador NSIS firmado con **minisign** (`TAURI_SIGNING_PRIVATE_KEY` en GitHub Secrets) + `SHA256SUMS.txt`.
- **Sin secretos en Git**: `.gitignore` bloquea `*.key`, `*.pem`, `*.pfx`, `*.p12`, `*.crt`, `*.sig`, `.env*`, `data/`, bases SQLite reales, `test-results/` y `playwright-report/`.

### 2. Consideraciones pendientes para operación en producción
- **Firma Authenticode de binarios Windows**: opcional y recomendada adicionalmente a minisign para evitar avisos SmartScreen en equipos nuevos.
- **Ruleset / Branch Protection en `main`** y `dependabot_security_updates` en GitHub: activar tras publicar el release estable.
- **Respaldo de secretos DPAPI**: los secretos cifrados con DPAPI `CurrentUser` están atados al usuario de Windows; si se restaura una base en otra PC o usuario, el comercio deberá volver a cargar su clave `.key` ARCA y token de Mercado Pago.
- **Almacenamiento fuera de Windows**: en Linux/pruebas se utiliza un fallback aislado claramente delimitado para tests; la plataforma soportada para comercios es Windows.

*(Detalle normativo completo en [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md).)*

---

## Reportar una vulnerabilidad

Si encontrás un fallo de seguridad, **no abras un Issue público** ni incluyas credenciales, certificados o bases de datos reales.

Abrí un aviso privado en GitHub (**Security → Advisories → Report a vulnerability**) indicando:
1. Descripción del problema e impacto estimado.
2. Versión afectada (`vX.Y.Z`).
3. Pasos mínimos para reproducirlo.

Nos comprometemos a acusar recibo y coordinar una corrección prioritaria antes de divulgar detalles públicos.
