# Guía de Contribución — Mostrador

¡Gracias por contribuir a **Mostrador (ArgenPOS Lite Local)**!

## Requisitos del entorno
- **Node.js** `>= 22` (`jsdom 31.x` requiere `>= 22.22.2`, `>= 24.15.0` o `>= 26.0.0`) y **pnpm** `11.x`
- **Rust** `>= 1.89` (`rust-version` en `src-tauri/Cargo.toml`) con `rustfmt`, `clippy` y, recomendado, `cargo-audit`
- **Git** `>= 2.40`
- **Python 3** *(opcional, solo para regenerar iconos PNG/ICO con `pnpm iconos:generar`)*

---

## Reglas obligatorias
1. **Idioma 100% español (`es-AR`)**: interfaz, mensajes de error, comentarios de código, docstrings (`///`), documentación, workflows y mensajes de commit.
2. **Aritmética monetaria exacta**: prohibido usar floats para dinero, cantidades o porcentajes. Usar siempre `Centavos`, `Milesimas` y `PuntosBase` con paridad entre `src-tauri/src/core/` y `src/lib/`.
3. **Cero `unwrap()` / `expect()` / `panic!`** en código Rust de producción y `unsafe_code = "forbid"`.
4. **Sin secretos en Git**: nunca commitear `*.key`, `*.pem`, `.env*`, certificados fiscales ni bases de datos reales.
5. **Documentación sincronizada**: ante cualquier cambio en `src-tauri/src/db/sql/*.sql`, `src-tauri/src/lib.rs` o comandos `#[tauri::command]`, ejecutá `pnpm docs:generar` e incluí los archivos actualizados en el PR.
6. **Honestidad documental**: nunca marcar como completa o de producción una funcionalidad simulada, parcial o sin pruebas verificables.

*(El prototipo histórico Blood se retiró de `main` y se conserva en el tag anotado `archive/blood-prototype`.)*

---

## Conventional Commits en español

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
pnpm audit --audit-level=high
cargo audit --file src-tauri/Cargo.lock   # si tenés cargo-audit instalado
```

`pnpm verificar:todo` ejecuta en secuencia: `typecheck`, `lint` (incluye `scripts/**/*.mjs`), `test` (Vitest), `build`, `docs:verificar`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` y `cargo test`.

---

## Código de conducta
Al participar en este repositorio aceptás cumplir el [Código de Conducta](CODE_OF_CONDUCT.md).
