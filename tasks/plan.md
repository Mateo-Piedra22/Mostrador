# Plan Maestro — Mostrador (ArgenPOS Lite Local)

Reestructuración del prototipo Blood a una aplicación de escritorio **local-first de producción** en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con arquitectura multirubro real, cumplimiento normativo verificable, actualizador firmado, CI/CD endurecido y documentación honesta en español (`es-AR`).

---

## Decisiones Arquitectónicas
- **Runtime**: Tauri v2 (Rust edition 2021, `unsafe_code = "forbid"`, cero `unwrap`/`expect`/`panic!` en producción).
- **Persistencia**: SQLite WAL (`rusqlite` bundled parcheado contra `RUSTSEC-2026-0459`), `foreign_keys = ON`, `busy_timeout = 5000`, FTS5 para búsqueda instantánea de productos. Carpeta en `%LOCALAPPDATA%\Mostrador` (nunca dentro de OneDrive).
- **Dinero e impuestos**: `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)` (`1050` = 10,5% IVA), cálculo intermedio `i128` con redondeo *half-up*. Paridad estricta Rust ↔ TypeScript.
- **Honestidad operativa**: ninguna capacidad simulada o preliminar puede mostrarse como `"producción"` o `"completada"` (ej.: `procesar_cola_arca` rechaza `produccion` hasta Fase 10).
- **Actualizador**: `tauri-plugin-updater` + `tauri-plugin-process`, publicación NSIS firmada (minisign) y `latest.json` desde GitHub Releases, con checkpoint WAL antes de reiniciar.
- **Idioma**: 100% español (`es-AR`) en código, UI, docs, changelogs, CI/CD y commits.

---

## Los 19 Mandatos del Producto (Fases 7–10)
1. Comprobantes **`X`, `A`, `B`, `C`** en **`58 mm`, `80 mm` y `A4`** (RG 1415: leyenda no fiscal en `X`).
2. Imágenes de producto locales en **WebP** (sin EXIF, miniaturas rápidas).
3. **Generador automático de SKU** legible y sin colisiones.
4. **Validaciones y automatizaciones reales** (CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13 GS1, fechas locales, teléfonos/emails).
5. **SSOT y cumplimiento normativo** (IRAM 3001/ISO 216, ISO 8601, ISO 4217, BCP 47, GS1, ISO 15417/18004, ISO 25010/27001, OWASP ASVS L2, WCAG 2.2 AA+, Leyes 25.326/24.240/27.743).
6. Controles modernos accesibles: **`Combobox`, `Select`, `MultiSelect` y `DateRangePicker`**.
7. Eliminar `"Fundación · Fase 0"` y abrir directo en **Vender (POS)** (o asistente inicial guiado).
8. Eliminar **jerga de desarrollo y pills decorativas** (`Fase 0/3/5`, `SQLite WAL`, `Esquema vX`, `Integridad: OK`).
9. **Topbar liviana y sidebar comercial** con drawer hamburguesa colapsable para tablet/móvil (`390×844`).
10. **Paleta de comandos (`Ctrl+K`)** para navegación, búsqueda y acciones rápidas.
11. **Multirubro 100% real**: los 8 flags de `perfil_comercio` controlan UI, validaciones y flujos.
12. **Edición completa de `perfil_comercio`** (nombre, CUIT, cond. IVA, dirección, ticket, ancho, moneda y tema persistido).
13. **POS de mostrador ergonómico**: `F1–F12`, `+/-`, edición inline, categorías/favoritos, `ajuste_bps` y vuelto/billetes rápidos en vivo, botón cobrar visible sobre el fold en `1366×768`.
14. **Escáner HID robusto**: guard de inputs, `preventDefault()`, sufijo `Tab`, feedback sonoro Web Audio y cola serial sin pérdida de ráfagas.
15. **Feedback y seguridad UX**: toasts (`Sonner`) y `<dialog>` de confirmación en toda acción destructiva.
16. **Importación/exportación CSV (`es-AR`)** con UTF-8 BOM y `;` (productos, clientes, proveedores, ventas, P&L).
17. **Respaldos confiables**: scheduler automático `.sqlite.gz`, `integrity_check` previo a rotar y restauración atómica desde la UI.
18. **Hardware Windows nativo**: impresión RAW USB real vía **`winspool.drv`**, reimpresión desde Ventas y etiquetas por lote del catálogo (sin `dangerouslySetInnerHTML`).
19. **ARCA y cobros digitales reales**: WSAA CMS/PKCS#7, WSFEv1 RG 5616 (`CondicionIVAReceptorId`) y RG 5614, QR fiscal exacto, Transferencias 3.0 COELSA y Mercado Pago real.

---

## Resumen de Fases

### Historial Fases 0–5 (base implementada en `v0.4.0`, auditoría completada)
- **Fase 0 — Fundación**: Tauri v2, SQLite WAL, migraciones base, paridad `dinero`/`validacion`, migrador Blood v7 (pendiente idempotencia), actualizador firmado.
- **Fase 1 — Seguridad y RBAC**: Argon2id, sesiones CSPRNG, rate-limiting, 25 permisos, auditoría (pendiente cerrar bypass booleano, fugas de costo y `tienePermiso` en UI).
- **Fase 2 — Core transaccional**: POS N-mixto, devoluciones prorrateadas, caja billetes ARS, cta. cte. y presupuestos (pendiente `BE-05/09/10/12`, `F1–F12` y devolución parcial en UI).
- **Fase 3 — Catálogo y compras**: CRUD parcial, aumento masivo, balanzas EAN-13, USB HID, compras/proveedores (pendiente `.table-wrap`, editores completos, FTS5 y race de escáner).
- **Fase 4 — Impresión, UX y P&L**: ESC/POS TCP 9100, etiquetas SVG, P&L, backups manuales `.sqlite.gz` (pendiente `winspool.drv`, `@page`, scheduler/restore y XSS SVG).
- **Fase 5 — ARCA y cobros**: **simulación local preliminar** (pendiente WSAA/WSFEv1, RG 5616/5614, COELSA y MP real en Fase 10).

### Plan Maestro Fases 6–10 (activo)
- **Fase 6 — Saneamiento, CVEs, CI/CD y Honestidad Documental** *(en curso)*: cerrar CVEs `rusqlite`/`pnpm`, bloquear ARCA `produccion`, endurecer `ci.yml`/`release.yml`/`docs-auto.yml`/`dependabot.yml`/`cliff.toml`, evolucionar `scripts/generar-docs.mjs`, archivar `legacy/` en tag `archive/blood-prototype`, crear `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md` y alinear docs/plan.
- **Fase 7 — Rediseño UX/UI *Operate*, Multirubro Real, RBAC en Frontend y Pos Rápido**: mandatos `6..15` + `FE-01..FE-38`, unificación de tablas/labels/contraste WCAG, `perfil_comercio`, `dinero.ts` en todos los formularios, `Sonner`, `<dialog>` de confirmación, `Ctrl+K`, drawer móvil, escáner robusto y eliminación de `dangerouslySetInnerHTML`.
- **Fase 8 — Integridad de Dominio, Hardware USB Nativo, Backups, CSV e Imágenes WebP**: mandatos `1..4, 16..18` + `BE-04..BE-33` (token supervisor single-use, `costo_centavos` protegido, arqueo ciego real, devoluciones sin duplicados, combos/listas/promos al vender, FTS5 real, `winspool.drv` USB RAW, comprobantes `X/A/B/C` `58/80/A4`, scheduler + restauración `.sqlite.gz`, migrador idempotente, imágenes WebP sin EXIF y CSV `es-AR`).
- **Fase 9 — Testing Integral, Paridad JSON, E2E Playwright y Gate WCAG 2.2 AA+**: vectores JSON compartidos Rust/TS, tests de comandos IPC + RBAC + migraciones + concurrencia WAL, thresholds de cobertura Vitest, Playwright E2E + visual en `390×844`/`1024×768`/`1366×768`/`1920×1080` + `@media print`, `axe-core` cero violaciones críticas/serias.
- **Fase 10 — ARCA/AFIP y Cobros Digitales Reales**: mandato `19` (`BE-01..BE-03`, `BE-13`, `BE-17`): WSAA CMS/PKCS#7 + cache TA real, WSFEv1 `FECompUltimoAutorizado`/`FECAESolicitar`/`AlicIva`/`CbtesAsoc`/`CondicionIVAReceptorId` (RG 5616) + Transparencia Fiscal (RG 5614), QR fiscal con `ar.gob.arca` e importe exacto, Transferencias 3.0 COELSA y Mercado Pago OAuth/Orders/webhooks, firma Authenticode y resguardo cifrado de claves.

---

## Riesgos y Mitigaciones
| Riesgo | Impacto | Mitigación |
|---|---|---|
| Regresión de dinero/impuestos al tocar POS y devoluciones | Alto | Pruebas unitarias y vectores JSON compartidos Rust/TS antes de cada merge (Fase 8–9) |
| Emisión fiscal falsa o errores RG 5616 en ARCA | Crítico | `produccion` bloqueada en Fase 6; pruebas de homologación reales previas a habilitar Fase 10 |
| Bloqueo de DB o pérdida en restauración de respaldos | Alto | `WAL` + `%LOCALAPPDATA%\Mostrador`, `integrity_check` previo a rotar/restaurar y copia de resguardo automática antes de pisar DB |
| CVE en dependencias npm/Rust o actions comprometidas | Alto | `pnpm audit` + `cargo audit` bloqueantes, actions pineadas por SHA en Node 24 y `cooldown` en Dependabot |
| Ruptura de impresión térmica en mostrador Windows | Alto | Reemplazo nativo por `winspool.drv` RAW manteniendo fallback TCP 9100 y vista `@media print` `58/80/A4` |
| Pérdida de referencia histórica al retirar `legacy/` | Bajo | Tag anotado `archive/blood-prototype` verificado en Git antes de borrar carpeta en `main` |
