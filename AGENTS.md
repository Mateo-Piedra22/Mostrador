# AGENTS.md — Reglas Permanentes de Mostrador (ArgenPOS Lite Local)

Este archivo define las reglas obligatorias y permanentes para cualquier desarrollador o agente de IA que trabaje en este repositorio.

## 1. Idioma Obligatorio (100% Español `es-AR`)
- **Todo** debe escribirse en español rioplatense neutro (`es-AR`):
  - Textos de interfaz de usuario, etiquetas, botones, alertas y mensajes de error.
  - Comentarios de código (`//`, `/* */`) y comentarios de documentación (`///`, JSDoc).
  - Documentación (`README.md`, `PRODUCT.md`, `DESIGN.md`, `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/*.md`).
  - `CHANGELOG.md`, `cliff.toml`, plantillas de Pull Request e Issues.
  - Nombres de jobs, steps y mensajes en workflows de GitHub Actions.
  - Mensajes de commit (Conventional Commits en español: `feat(fase-16): ...`, `fix(caja): ...`, `docs: ...`).

## 2. Arquitectura y Stack Oficial (Opción A1)
- **Desktop runtime**: Tauri v2 (Rust `edition = 2021`, `rust-version = "1.89"`).
- **Base de datos local-first**: SQLite en modo **WAL**, `foreign_keys = ON`, `busy_timeout = 5000`, `rusqlite 0.44` (`bundled`), esquema `001–016` (**59 tablas**, **64/64 FKs con índice líder**), `usuario_preferencias` y `registro_errores`.
- **Ubicación real de datos en Windows**: `%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db` (por `ProjectDirs::from("ar", "Mostrador", "Mostrador")`, sobrescribible con `MOSTRADOR_DATA_DIR`), protegida por `mostrador.lock` (instancia única). Nunca guardar la base activa dentro de OneDrive. Respaldos en `<dir_datos>\respaldos\`; CA TLS de escáner móvil en `<dir_datos>\escaner_tls\`.
- **Frontend**: React 19 + TypeScript estricto (`tsconfig.json` + `tsconfig.e2e.json`) + Vite (`manualChunks`) + Vitest (`pnpm`, **Node.js `>= 22.22.2`**, `.nvmrc`/`.node-version` = `22.22.2`).
- **Diseño**: Modo *Operate*, temas **Papel** (claro) y **Obsidiana** (oscuro), accesibilidad **WCAG 2.2 AA+**, paleta Cobalto `#1D4ED8` / Celeste `#60A5FA` / Grafito `#0F172A`, tokens únicos en `src/estilos/tokens.css`.
- **Multirubro adaptable**: 8 flags activables por rubro en `perfil_comercio` (variantes, balanzas EAN-13, lotes/vencimientos, series/garantía, listas de precios, combos/promos, cuentas corrientes, ARCA fiscal).
- **ARCA (ex-AFIP) y cobros digitales**: implementación pure-Rust vigente (`src-tauri/src/arca/`) con WSAA CMS/PKCS#7, WSFEv1 (RG 5700/2025, RG 5616/2024, RG 5614/2024 / Ley 27.743), **DPAPI `CurrentUser`**, QR local (`qrcode`), Transferencias 3.0 EMVCo y Mercado Pago Orders/Point. Todos los comandos de red corren en `async` + `spawn_blocking` sin retener `Mutex<Connection>`.
- **Pistola USB HID v2 y Escáner Móvil QR**: `src/lib/escanerHid.ts` + `src-tauri/src/escaner/` (`axum`/`tokio-rustls`/`rcgen`/`rxing`, opt-in HTTPS `48731` + HTTP fallback `48732`).

## 3. Reglas de Calidad e Invariantes
- **`unsafe_code = "forbid"`** y `missing_docs = "warn"` en `src-tauri/Cargo.toml`.
- **Clippy estricto**: `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"`, `dbg_macro = "deny"`, `todo = "deny"` (tampoco usar `unwrap()` ni `expect()` en `#[cfg(test)]`). Evitar `let _ =` silencioso sobre errores reales.
- **Aritmética monetaria exacta**: prohibido usar flotantes (`f32`/`f64`/`number` decimal directo, `parseFloat`, `.toFixed()` en `src/componentes/`) para dinero, cantidades o porcentajes. Usar siempre `Centavos(i64)`, `Milesimas(i64)` y `PuntosBase(u32)` (`10000 = 100%`, `1050 = 10,5%`) con cálculo intermedio `i128` y redondeo *half-up*.
- **Paridad Cliente/Servidor**: `src/lib/dinero.ts` y `src/lib/validacion.ts` deben pasar los mismos vectores de prueba (`fixtures/vectores_paridad.json`) que `src-tauri/src/core/{dinero,validacion}.rs`.
- **Seguridad UI**: cero `dangerouslySetInnerHTML`, cero popups nativos (`alert`/`confirm`/`prompt`), cero `console.log`/`debug`/`info`, cero `target="_blank"` sin `rel="noopener noreferrer"` y cero colores literales fuera de `src/estilos/tokens.css`.
- **Sin secretos en el repositorio**: nunca commitear llaves privadas (`*.key`, `*.pem`, `.env*`), certificados X.509 ni bases de datos reales.

## 4. Disciplina de Ejecución y Concurrencia
- **Máximo 3 subagentes en simultáneo** bajo cualquier circunstancia.
- **Compuerta estricta por fase**: una fase debe completarse al 100% y pasar todos sus checks automáticos antes de iniciar la siguiente.
- **Documentación y changelog automatizados**: cada cambio en SQL o comandos `#[tauri::command]` debe reflejarse ejecutando `pnpm docs:generar` y verificarse con `pnpm docs:verificar`.

## 5. Comandos de Verificación Obligatorios
```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo audit --file src-tauri/Cargo.lock   # obligatorio en CI (cargo-audit@0.23.0); opcional local si no está instalado
pnpm typecheck
pnpm lint
pnpm test:coverage
pnpm build
pnpm docs:verificar
node scripts/verificar-ui.mjs
node scripts/verificar-ipc.mjs
pnpm exec playwright test
pnpm audit --audit-level=high
```
