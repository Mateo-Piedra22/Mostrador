# Política de Seguridad — Mostrador

## Modelo de seguridad local-first

Mostrador administra dinero real, cuentas corrientes, credenciales fiscales y operación de caja. Todos los controles críticos se ejecutan del lado **nativo (Rust)** sin confiar únicamente en el frontend.

### 1. Controles activos
- **Invariantes del compilador (`src-tauri/Cargo.toml`)**: `unsafe_code = "forbid"`, `missing_docs = "warn"`; `clippy::unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"`, `dbg_macro = "deny"`, `todo = "deny"` (aplicados incluso en tests).
- **Autenticación y sesiones**: **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados como **SHA-256** con comparación en tiempo constante (`subtle`), rate-limiting con bloqueo temporal, revocación automática al cambiar PIN/rol/estado y protección anti-auto-lockout del último Administrador.
- **Autorización estricta (`BE-04`, `BE-06..09`, `BED-002`, `BED-019`, `BED-020`)**:
  - Token **CSPRNG single-use** de supervisor sin bypass entre operaciones: un token emitido para `pos.discount` no autoriza `pos.price_override` (`presupuestos.rs` y `ventas.rs`).
  - Aislamiento de fallos en `autorizar_supervisor` por `(actor_id, supervisor)` para impedir que un cajero bloquee el login del Administrador (DoS interno).
  - RBAC de mínimo privilegio verificado en los **147 comandos** (`docs/COMANDOS_IPC.md`), incluyendo helpers locales (`exigir_operador_escaner`).
  - **Ley 25.326**: `exportar_datos_cliente` exige `audit.view` y `anonimizar_cliente` exige `config.manage` (prohibidos para `cajero`).
  - `costo_centavos: Option<i64>` protegido por `catalog.see_cost` y cierre ciego de caja real sin filtrar subtotales.
- **Secretos en reposo (`arca/secretos.rs`)**: cifrado **DPAPI `CurrentUser`** en Windows (por `stdin`, sin env/args CLI de secretos, timeout `10 s`, `CREATE_NO_WINDOW`, sin `unsafe`) para clave privada ARCA, tokens TA WSAA y Access Token de Mercado Pago. En SQLite solo se guarda el marcador `'dpapi'`; fuera de Windows en producción se rechaza guardar secretos en texto plano (sin fallback `MST_LOCAL_V1:`).
- **Transporte y criptografía pure-Rust**: `reqwest 0.13` + `rustls 0.23` (`ring`, TLS verificado, solo `https://`, timeouts `15s`/`30s`, cero `danger_accept_invalid_certs`), `quick-xml 0.42`, `rsa 0.10` (cierra **`RUSTSEC-2023-0071`**) y `cms 0.3.0-rc.2` / `x509-cert 0.3` sin OpenSSL C. CMS WSAA corregido sin doble `OCTET STRING` DER (`BED-003`) y `mp_point_device_id`/`order_id` validados con whitelist estricta `[A-Za-z0-9_-]{1,80}` (`BED-007`).
- **I/O nativo y archivos (`BED-010`, `BED-021`, `BED-022`, `BED-023`)**:
  - Imágenes WebP re-codificadas sin EXIF/GPS/XMP/ICC con `image::Limits` (`8192×8192`, `64 MiB`) aplicados **antes** de `decode()` contra bombas de descompresión (`BED-021`).
  - TCP 9100 con timeouts `3 s`, bloqueo de loopback y whitelist de puertos `9100`/`9101`; spooler Windows con timeout `15 s` y enumerador `10 s` (`BED-010`, `BED-022`).
  - Restauración atómica de `.sqlite.gz` + `.imagenes.zip` con `PRAGMA foreign_key_check`, validación anti *zip-slip*, solo `.webp` y topes `10 MB`/archivo y `256 MB` total (`BED-023`).
  - CSV (`es-AR`) con neutralización anti *formula injection* y tope de `15 MB` en frontend.
- **Concurrencia sin bloqueo**: comandos HTTPS de ARCA/Mercado Pago y `iniciar_servidor_escaner_movil` se ejecutan en `async`/`spawn_blocking` sin retener `Mutex<Connection>` durante I/O de red (`BED-004`).
- **Higiene frontend y anti-XSS**:
  - ESLint (`no-restricted-syntax`) y `scripts/verificar-ui.mjs` (`91` archivos) prohíben `dangerouslySetInnerHTML`, `.toFixed()` en `src/componentes/`, `alert/confirm/prompt`, `console.log/debug/info`, `target="_blank"` sin `rel="noopener noreferrer"` y colores literales fuera de `tokens.css`.
  - Etiquetas de barras y `<CodigoQr />` se renderizan como `<svg>` declarativo en React JSX (cero CDN externo; cero QR falso FNV-1a).
  - CSP estricta en `src-tauri/tauri.conf.json` y capacidades mínimas en `src-tauri/capabilities/default.json`.
- **Auditoría de dependencias y cadena de suministro en CI**:
  - Actions pineadas por SHA en Node `22.22.2` / acciones Node 24, `permissions` mínimas, `concurrency`, `timeout-minutes` y `--locked` en Cargo.
  - `ci.yml` ejecuta `typecheck`, `lint`, `test:coverage`, `build`, `docs:verificar`, `verificar-ui.mjs`, `playwright test` (`axe-core` WCAG 2.2 AA+), `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked`, `pnpm audit --audit-level=high` y `cargo audit --file src-tauri/Cargo.lock` (ambos audits bloqueantes).
  - Actualizador NSIS firmado con **minisign** (`TAURI_SIGNING_PRIVATE_KEY`) + `SHA256SUMS.txt`.
- **Sin secretos en Git**: `.gitignore` bloquea `*.key`, `*.pem`, `*.pfx`, `*.p12`, `*.crt`, `*.sig`, `.env*`, `data/`, bases SQLite reales, `test-results/` y `playwright-report/`.

### 2. Modelo de amenaza del Escáner Móvil por QR en LAN (`src-tauri/src/escaner/`)
- **Apagado por defecto (opt-in)**: Mostrador no abre ningún puerto TCP al iniciar. El servidor se enciende solo bajo acción explícita del usuario y se apaga al cerrar la app o al vencer su TTL (`tokio::sync::watch`).
- **Cifrado y certificados (Vía A, puerto `48731`)**: CA local ECDSA P-256 generada en el equipo (`escaner_tls/`) y certificado hoja con SAN limitado a IPs privadas RFC1918 + loopback. Descarga `.mobileconfig` (iOS, XML escapado) y `.crt` (Android).
- **Emparejamiento y autenticación**:
  - Token efímero de 32 bytes CSPRNG entregado únicamente en el **fragmento `#TOKEN`** del QR (los navegadores no lo envían en la línea HTTP ni queda en logs de servidor).
  - Verificación en tiempo constante (`subtle`) sobre SHA-256 del token y aprobación manual con **código SAS de 4 dígitos** desde el escritorio antes de permitir lecturas.
  - Tokens revocables individualmente o en lote (`"*"`).
- **Vía B (HTTP fallback, puerto `48732`)**: expuesta solo cuando el servidor LAN está encendido, únicamente para captura nativa `<input capture="environment">` y descarga de certificados locales. **Riesgo residual explícito:** al ser HTTP plano en la Wi-Fi del comercio, solo debe usarse en redes privadas de confianza (la UI prioriza Vía A HTTPS).
- **Mínimo privilegio del teléfono**: los endpoints móviles **nunca** devuelven `costo_centavos`, datos personales de clientes, PINs, claves ni datos fiscales ARCA. `conteo_rapido` solo escribe borradores idempotentes en `conteos_moviles`; aplicar stock exige `catalog.edit` desde escritorio.
- **Protecciones web**: rate-limit por IP y bucket, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP estricta sin `'unsafe-inline'`, cero CDN y cero `innerHTML` en `webapp_movil.rs`.
- **Firewall Windows**: se ofrece únicamente un comando PowerShell de ayuda limitado al perfil **`Private`** (nunca auto-eleva UAC).

### 3. Limitaciones conocidas y consideraciones de producción
- **Logging interno**: aún persisten usos de `eprintln!` en producción en Windows GUI (donde `stderr` no se ve); la migración a log rotativo con `tracing-appender` queda para un ciclo posterior (`BED-089`).
- **Crate pre-release en ARCA**: `cms = "0.3.0-rc.2"` requiere seguimiento para migrar apenas salga versión estable (`BED-078`).
- **CSP `style-src` / `img-src`**: revisar retiro progresivo de `'unsafe-inline'` y `asset:` si no se usa `assetProtocol` (`BED-072`).
- **Firma Authenticode** de binarios Windows: opcional y recomendada junto con minisign para evitar advertencias SmartScreen.
- **Respaldo de secretos DPAPI**: atados al usuario de Windows; al restaurar en otra PC o usuario se deben volver a cargar `.key` ARCA y token de Mercado Pago.
- **Ruleset / Branch Protection en `main`** y `dependabot_security_updates` en GitHub: activar al estabilizar `v1.0.0`.
- **`cargo-audit` local**: verificar su disponibilidad en entornos Windows locales (`ci.yml` y `release.yml` siempre lo ejecutan de forma bloqueante).

*(Detalle normativo completo en [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md).)*

---

## Reportar una vulnerabilidad

Si encontrás un fallo de seguridad, **no abras un Issue público** ni incluyas credenciales, certificados o bases de datos reales.

Abrí un aviso privado en GitHub (**Security → Advisories → Report a vulnerability**) indicando:
1. Descripción del problema e impacto estimado.
2. Versión afectada (`vX.Y.Z`).
3. Pasos mínimos para reproducirlo.

Nos comprometemos a acusar recibo y coordinar una corrección prioritaria antes de divulgar detalles públicos.
