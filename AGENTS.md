# AGENTS.md — Reglas Permanentes de Mostrador (ArgenPOS Lite Local)

Este archivo define las reglas obligatorias y permanentes para cualquier desarrollador o agente de IA que trabaje en este repositorio.

## 1. Idioma Obligatorio (100% Español `es-AR`)
- **Todo** debe escribirse en español rioplatense neutro (`es-AR`):
  - Textos de interfaz de usuario, etiquetas, botones, alertas y mensajes de error.
  - Comentarios de código (`//`, `/* */`) y comentarios de documentación (`///`, JSDoc).
  - Documentación (`README.md`, `PRODUCT.md`, `DESIGN.md`, `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/*.md`).
  - `CHANGELOG.md`, `cliff.toml`, plantillas de Pull Request e Issues.
  - Nombres de jobs, steps y mensajes en workflows de GitHub Actions.
  - Mensajes de commit (Conventional Commits en español: `feat(fase-0): ...`, `fix(caja): ...`, `docs: ...`).

## 2. Arquitectura y Stack Oficial (Opción A1)
- **Desktop runtime**: Tauri v2 (Rust `edition = 2021`).
- **Base de datos local-first**: SQLite con modo **WAL**, `foreign_keys = ON`, `busy_timeout = 5000`, `rusqlite` compilado en modo `bundled`.
- **Ubicación de datos**: `%LOCALAPPDATA%\Mostrador` (sobrescribible con `MOSTRADOR_DATA_DIR`). Nunca guardar la base activa dentro de OneDrive.
- **Frontend**: React 19 + TypeScript estricto + Vite + Vitest (`pnpm` como gestor de paquetes).
- **Diseño**: Modo *Operate*, temas **Papel** (claro) y **Obsidiana** (oscuro), accesibilidad **WCAG 2.2 AA+**, paleta Cobalto `#1D4ED8` / Celeste `#60A5FA` / Grafito `#0F172A`.
- **Multirubro adaptable**: Módulos activables por rubro (kiosco, almacén/fiambrería con balanzas EAN-13, indumentaria con talles/colores, ferretería con fraccionables, dietética/farmacia con lotes/vencimientos, electrónica con series).
- **ARCA (ex-AFIP)**: Modelado en la base de datos desde la Fase 0 (`cola_arca`, `alicuotas_iva` en basis points incluyendo `10,5%`, `validar_cuit_argentino` Módulo 11). Implementación completa de WSAA/WSFEv1 en Fase 5.

## 3. Reglas de Calidad e Invariantes
- **Cero `unwrap()` ni `expect()`** en código Rust de producción (solo permitidos en `#[cfg(test)]`).
- **`unsafe_code = "forbid"`** en `Cargo.toml`.
- **Aritmética monetaria exacta**: Prohibido usar flotantes (`f32`/`f64`/`number` decimal directo) para dinero. Usar siempre centavos enteros (`Centavos(i64)`), cantidades en milésimas (`Milesimas(i64)`) y porcentajes en basis points (`PuntosBase(u32)` con `10000 = 100%`, `1050 = 10,5%`), con cálculo intermedio `i128` y redondeo half-up.
- **Paridad Cliente/Servidor**: `src/lib/dinero.ts` y `src/lib/validacion.ts` deben pasar los mismos vectores de prueba que `src-tauri/src/core/dinero.rs` y `validacion.rs`.
- **Sin secretos en el repositorio**: Nunca commitear llaves privadas (`*.key`, `*.pem`, `.env*`), certificados X.509 ni bases de datos reales.

## 4. Disciplina de Ejecución y Concurrencia
- **Máximo 3 subagentes en simultáneo** bajo cualquier circunstancia.
- **Compuerta estricta por fase**: Una fase debe completarse al 100% y pasar todos sus checks automáticos antes de iniciar la siguiente.
- **Documentación y changelog automatizados**: Cada cambio en SQL o comandos `#[tauri::command]` debe reflejarse ejecutando `pnpm docs:generar` y verificarse con `pnpm docs:verificar`.

## 5. Comandos de Verificación Obligatorios
```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm docs:verificar
```
