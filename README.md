# Mostrador — ArgenPOS Lite

Sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina (kiosco, almacén, fiambrería, indumentaria, ferretería, dietética, farmacia y electrónica).

Reconstruido en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con aritmética monetaria y fiscal exacta, perfiles multirubro activables dinámicamente, migrador desde el prototipo Blood (`mostrador.json` v1–v7), actualizador automático firmado y documentación/CI/CD automatizados **100% en español**.

## Estado actual: Fase 0 — Fundación completada
- Núcleo Rust seguro (`unsafe_code = "forbid"`, sin `unwrap`/`expect` en producción).
- Base SQLite **WAL** con `foreign_keys = ON`, búsqueda instantánea **FTS5**, respaldo en caliente y checkpoint limpio antes de actualizar.
- Esquema completo multirubro y preparado para **ARCA (ex-AFIP)** (Fase 5), incluyendo alícuotas reales en basis points (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`) y validador de **CUIT Módulo 11**.
- Migrador transaccional desde `mostrador.json` (prototipo Blood v1–v7, resguardado en `legacy/blood-prototype/`).
- Frontend base accesible (**WCAG 2.2 AA+**), temas **Papel** y **Obsidiana**, y banner de actualizaciones firmadas.
- Automatización completa de docs (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`), `CHANGELOG.md` (`git-cliff`) y pipelines de GitHub Actions.

## Comandos principales
```powershell
pnpm dev              # Servidor de desarrollo Vite
pnpm typecheck        # Verificación estricta de TypeScript
pnpm lint             # ESLint sin warnings
pnpm test             # Pruebas Vitest
pnpm build            # Compilación de producción frontend
pnpm iconos:generar   # Regenera iconos PNG/ICO y favicon
pnpm docs:generar     # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar   # Verifica sincronización de docs y versiones (CI)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Documentación
- [PRODUCT.md](PRODUCT.md) — Visión y alcance funcional por fases.
- [DESIGN.md](DESIGN.md) — Sistema de diseño *Operate*, paleta y accesibilidad.
- [ARCHITECTURE.md](ARCHITECTURE.md) — Arquitectura técnica y decisiones de diseño.
- [SECURITY.md](SECURITY.md) — Política de seguridad y manejo de llaves.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Guía de contribución y convenciones en español.
- [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) — Esquema SQLite (generado automáticamente).
- [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) — Comandos IPC Tauri (generado automáticamente).
- [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) — Publicación de releases firmados y actualizador.
- [CHANGELOG.md](CHANGELOG.md) — Historial de cambios.
