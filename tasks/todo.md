# Lista de Tareas — Mostrador (ArgenPOS Lite Local)

## Fase 0 — Fundación (COMPLETADA)
- [x] Resguardar prototipo Blood en `legacy/blood-prototype/` y copiar fixture `fixtures/legacy_mostrador_v7.json`
- [x] Inicializar Git (`main`), `.gitignore`, `AGENTS.md`, `tasks/plan.md` y reglas permanentes
- [x] Crear logo SVG (`assets/logo-mostrador.svg`) y script generador de iconos Tauri (`scripts/generar-iconos.py`)
- [x] Configurar `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js` e `index.html`
- [x] Implementar backend Rust (`src-tauri/`): `error.rs`, `core/{dinero,fecha,validacion}.rs`, `db/{sql/001_esquema_inicial.sql,mod.rs,migraciones.rs,semilla.rs,migracion_legacy.rs}`, `actualizador/mod.rs`, `comandos/mod.rs`, `lib.rs`
- [x] Implementar frontend base (`src/`): tokens CSS Papel/Obsidiana WCAG 2.2, `lib/{dinero,validacion,tauri}.ts`, `LogoMostrador`, `BannerActualizacion`, `App.tsx`
- [x] Configurar automatización de docs/changelogs (`cliff.toml`, `scripts/generar-docs.mjs`, docs `.md`) y CI/CD completo (`.github/`)
- [x] Verificar `cargo fmt`, `cargo clippy -D warnings`, `cargo test`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm docs:verificar` y crear commit de Fase 0

### Checkpoint: Fase 0
- [x] Todos los tests Rust (16/16) y Vitest (10/10) pasan
- [x] Documentación generada y verificada sin drift
- [x] Commit limpio en rama `main`

## Fase 1 — Seguridad Real y RBAC Dinámico (COMPLETADA)
- [x] Argon2id + sesiones CSPRNG revocables + rate limiting
- [x] CRUD de usuarios y roles con matriz granular de permisos
- [x] Autorización rápida por PIN de supervisor en caja
- [x] Hardening, auditoría con actor y tests negativos de seguridad

### Checkpoint: Fase 1
- [x] Todos los tests Rust (20/20) y Vitest (12/12) pasan
- [x] Documentación generada y verificada (`docs/COMANDOS_IPC.md` sin `desconocido`)
- [x] Commit limpio en rama `main`

## Fase 2 — Core Transaccional (COMPLETADA)
- [x] Ventas atómicas con carrito/esperas persistidos en SQLite
- [x] Devoluciones parciales prorrateadas sin doble descuento en caja (`FIN-01`, `FIN-02`, `FIN-03`)
- [x] Pagos N-mixtos dinámicos con vuelto correcto
- [x] Caja con arqueo por billetes ARS y cierre ciego
- [x] Cuenta corriente bidireccional (`FIN-08`) y presupuestos editables con vencimiento real (`FIN-09`)

### Checkpoint: Fase 2
- [x] Todos los tests Rust y Vitest (15/15) pasan con cero warnings
- [x] Documentación generada y verificada (`docs/COMANDOS_IPC.md`, `docs/ESQUEMA_BD.md`)
- [x] Commit limpio en rama `main`

## Fase 3 — Catálogo Dinámico, Precios, Promos, Balanzas y Compras (COMPLETADA)
- [x] CRUD de categorías, unidades, alícuotas IVA y listas de precios
- [x] Productos con multi-código de barras, variantes, lotes/vencimientos y combos
- [x] Aumento masivo con vista previa e historial inmutable (`historial_precios`)
- [x] Parser EAN-13 balanzas (`20–29`) configurable e interceptor USB HID global
- [x] Compras multi-ítem con actualización de stock/costos y cuenta corriente de proveedores

### Checkpoint: Fase 3
- [x] Todos los tests Rust (27/27) y Vitest (17/17) pasan con cero warnings
- [x] Documentación generada y verificada (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`)
- [x] Commit limpio en rama `main`

## Fase 4 — UX *Operate*, Impresión Profesional y Reportes P&L (COMPLETADA)
- [x] Pantallas completas y pulido responsive (`390×844` / `1024×768` / `1366×768` / `1920×1080`) + `@media print`
- [x] ESC/POS completo (PC858/CP850, TCP 9100, Windows Print Spooler, cajón `ESC p`, QR nativo)
- [x] Etiquetas vectoriales SVG EAN-13 y Code 128B selectivas
- [x] Reportes P&L unificados, ranking ABC y respaldos comprimidos `.sqlite.gz` con retención

### Checkpoint: Fase 4
- [x] Todos los tests Rust (32/32) y Vitest (19/19) pasan con cero warnings
- [x] Documentación generada y verificada (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`)
- [x] Commit limpio en rama `main`

## Fase 5 — ARCA/AFIP y Cobros Digitales (COMPLETADA)
- [x] Certificados X.509 PEM fuera del repo, WSAA (TRA XML y cache TA 12h) y WSFEv1 con cola outbox offline (`cola_arca`)
- [x] Emisión Factura A/B/C, Notas de Crédito automáticas en devoluciones y QR fiscal oficial Base64
- [x] Integración local QR interoperable (EMVCo TLV + CRC-16/CCITT-FALSE) y configuración Mercado Pago POS

### Checkpoint: Fase 5 (PROYECTO COMPLETO Fases 0–5)
- [x] Todos los tests Rust y Vitest pasan con cero warnings
- [x] Documentación generada y verificada (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`)
- [x] Commit limpio en rama `main`
