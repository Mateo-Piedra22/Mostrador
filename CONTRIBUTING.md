# Guía de Contribución — Mostrador

¡Gracias por contribuir a **Mostrador (ArgenPOS Lite Local)**!

## Requisitos del entorno
- **Node.js** `>= 22.22.2` (`.nvmrc`/`.node-version` = `22.22.2`, `engines` en `package.json` y workflows; exigido por `jsdom 31.3.0`) y **pnpm** `11.x`
- **Rust** `>= 1.89` (`rust-version` en `src-tauri/Cargo.toml`) con `rustfmt`, `clippy` y, recomendado, `cargo-audit@0.23.0`
- **Git** `>= 2.40`
- **Playwright Chromium** *(para E2E local: `pnpm exec playwright install chromium`)*
- **Python 3** *(opcional, solo para regenerar iconos PNG/ICO con `pnpm iconos:generar`)*

---

## Reglas obligatorias
1. **Idioma 100% español (`es-AR`)**: interfaz, mensajes de error, comentarios de código, docstrings (`///`), documentación, workflows y mensajes de commit.
2. **Aritmética monetaria exacta**: prohibido usar floats (`f32`/`f64`/decimales JS) para dinero, cantidades o porcentajes. Usar siempre `Centavos`, `Milesimas` y `PuntosBase` con paridad entre `src-tauri/src/core/` y `src/lib/` (`fixtures/vectores_paridad.json`).
3. **Invariantes Rust**: `unsafe_code = "forbid"`, `missing_docs = "warn"`, y cero `unwrap()`, `expect()`, `panic!`, `dbg_macro` ni `todo!` (en producción y tests, pues `clippy::expect_used` está denegado en `Cargo.toml`). Evitar `let _ =` silencioso sobre errores críticos.
4. **Concurrencia sin bloqueo**: nunca retener `Mutex<Connection>` durante llamadas HTTPS (`arca/`, `mercadopago/`) ni I/O de red LAN (`escaner/`); usar el patrón leer SQL → red sin lock → persistir SQL en comandos `async` + `spawn_blocking`.
5. **Higiene frontend y UI**: cero `dangerouslySetInnerHTML`, cero `.toFixed()` en `src/componentes/`, cero popups nativos (`alert`/`confirm`/`prompt`), cero `console.log`/`debug`/`info`, cero `target="_blank"` sin `rel="noopener noreferrer"` y cero colores literales (`#hex`, `rgb/hsl/oklch`) fuera de `src/estilos/tokens.css` (verificado por ESLint y `scripts/verificar-ui.mjs`).
6. **Taxonomía de auditoría**: usar `modulo.verbo` consistente en nuevas llamadas a `seguridad::registrar_auditoria` (sin registrar jamás secretos, tokens ni PINs).
7. **Sin secretos en Git**: nunca commitear `*.key`, `*.pem`, `*.pfx`, `*.crt`, `.env*`, certificados fiscales ni bases de datos reales.
8. **Documentación sincronizada**: ante cualquier cambio en `src-tauri/src/db/sql/*.sql`, `src-tauri/src/lib.rs` o comandos `#[tauri::command]`, ejecutá `pnpm docs:generar` e incluí `docs/ESQUEMA_BD.md` y `docs/COMANDOS_IPC.md` actualizados en el PR.
9. **Honestidad documental**: distinguir siempre entre pruebas automatizadas/mock y validaciones físicas o externas con credenciales reales.

*(El prototipo histórico Blood se retiró de `main` y se conserva en el tag anotado `archive/blood-prototype`.)*

---

## Conventional Commits en español

> `cliff.toml` tiene `filter_unconventional = true`: cualquier commit que no siga este formato será omitido al generar notas de release automáticas con `git-cliff`.

| Prefijo | Cuándo usarlo |
| --- | --- |
| `feat(alcance): ...` | Nueva funcionalidad |
| `fix(alcance): ...` | Corrección de bug |
| `sec(alcance): ...` | Mejora o corrección de seguridad |
| `perf(alcance): ...` | Optimización de rendimiento |
| `refactor(alcance): ...` | Refactor sin cambio funcional |
| `docs: ...` | Cambios en documentación |
| `test: ...` | Nuevas pruebas o mejoras de cobertura |
| `ci: ...` | Cambios en workflows de GitHub Actions |
| `chore(alcance): ...` | Mantenimiento, dependencias o releases |

---

## Flujo de trabajo y verificación

```powershell
# 1. Instalar dependencias
pnpm install

# 2. Desarrollar
pnpm exec tauri dev

# 3. Antes de abrir Pull Request, verificar TODOS los gates:
pnpm verificar:todo
node scripts/verificar-ui.mjs
pnpm test:coverage
pnpm exec playwright test
pnpm audit --audit-level=high
cargo audit --file src-tauri/Cargo.lock   # si tenés cargo-audit instalado
```

`pnpm verificar:todo` ejecuta: `typecheck` (`tsconfig.json` + `tsconfig.e2e.json`), `lint`, `test:coverage` (Vitest), `build`, `docs:verificar`, `verificar-ui.mjs`, `verificar-ipc.mjs`, `playwright test`, `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` y `cargo test --locked`.
En `.github/workflows/ci.yml` también corren los audits bloqueantes de `pnpm` y `cargo-audit@0.23.0` y se suben artefactos de Playwright ante fallos (`if: failure()`).

*(Nota sobre `scripts/generar-docs.mjs`: resuelve permisos fijos, `match` dinámicos como `exportar_csv_reporte`, expresiones `OR`, helpers locales `fn exigir_*` y accesos públicos parciales; también reporta claves foráneas sin índice líder y duplicaciones SSOT en `docs/ESQUEMA_BD.md`.)*

---

## Código de conducta
Al participar en este repositorio aceptás cumplir el [Código de Conducta](CODE_OF_CONDUCT.md).
