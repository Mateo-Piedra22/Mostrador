# Lista de Tareas — Mostrador (ArgenPOS Lite Local)

> **Leyenda:** `[x]` implementado y verificado en código/pruebas automatizadas · `[ ]` pendiente de ejecución de release o validación física/externa.

---

## Fases 0–5 (`v0.4.0` — Base inicial, saneada luego en Fases 6–10)
- [x] Fundación Tauri v2 + SQLite WAL + React 19 + TS estricto + actualizador firmado minisign
- [x] Seguridad Argon2id, sesiones SHA-256, rate-limiting, 25 permisos y auditoría
- [x] Core transaccional ACID (POS N-mixto, devoluciones, caja ARS, cta. cte., presupuestos)
- [x] Catálogo, balanzas EAN-13, USB HID, compras/proveedores, ESC/POS TCP 9100, P&L y backups
- [x] Esquema inicial ARCA y cobros digitales (`005_arca_y_cobros_digitales.sql`)

## Fase 6 — Saneamiento, CVEs, CI/CD y Honestidad Documental (`cdc036b`)
- [x] Actualizar `rusqlite 0.44.0` / SQLite `3.55.0` (cierra `RUSTSEC-2026-0459`) y bloquear temporalmente ARCA `produccion`
- [x] Actualizar deps npm (`vitest ^4.1.12`, `@vitest/coverage-v8 ^4.1.12`, `jsdom ^31.3.0`) cerrando 9 CVEs en `pnpm audit`
- [x] Endurecer `ci.yml`, `release.yml`, `docs-auto.yml`, `dependabot.yml` y `cliff.toml` (Node 24, SHAs, audits bloqueantes)
- [x] Evolucionar `scripts/generar-docs.mjs`, archivar `legacy/blood-prototype/` en tag `archive/blood-prototype` y alinear docs

## Fase 7 — Rediseño *Operate*, Multirubro Real, RBAC y POS Rápido (`f284e49`)
- [x] SSOT `fixtures/vectores_paridad.json`, token supervisor single-use (`BE-04`), RBAC mínimo privilegio (`BE-06..09`), exactitud `FIN-01..09`, FTS5 y Ley 25.326
- [x] Biblioteca `src/componentes/ui/`, `Sonner`, `DialogoConfirmacion`, `Ctrl+K`, drawer móvil, arranque directo en POS, 8 flags multirubro y `perfil_comercio`
- [x] POS ergonómico (`F1–F12`), escáner HID serial con beep Web Audio y reglas ESLint anti `dangerouslySetInnerHTML` / `.toFixed()`
- [x] Tests Vitest reales con `mockTauri.ts` (`ipc.test.ts`, `ModalSupervisor.test.tsx`, `PanelVentas.test.tsx`)

## Fase 8 — Integridad de Dominio, Hardware USB Nativo, Backups, CSV y WebP (`5690dea`)
- [x] Migración `007`, `winspool.drv` RAW Unicode (`BE-14`), comprobantes RG 1415 `X` / Ticket de cambio / Reporte `Z` con `@page` `58/80/A4`
- [x] Imágenes **WebP** locales sin EXIF, SKU automático (5 modos), import/export CSV (`es-AR`, anti *formula injection*)
- [x] Scheduler automático de respaldos `.sqlite.gz` + `.imagenes.zip` + restauración atómica (`BE-15`) y `producto_series`
- [x] Tests `ComprobanteImprimible.test.tsx` (7/7), `ContextoPerfil.test.tsx` (2/2), `escanerHid.test.ts` (3/3) y `fase8_tests.rs`

## Fase 9 — Testing Integral, Playwright E2E y Gate WCAG 2.2 AA+ (`600405d`)
- [x] Backend: `obtener_alertas_operativas`, `buscar_rapido_global`, `exportar_diagnostico_soporte` sin secretos
- [x] Gate estático `scripts/verificar-ui.mjs` integrado en `.github/workflows/ci.yml`
- [x] `src/test-setup.ts`, `coverage.thresholds` en `vitest.config.ts` y fix de `aplicarBpsHalfUp` para `bps < 0`
- [x] Playwright E2E (`tests/e2e/visual-a11y.spec.ts`): 11 vistas Papel/Obsidiana, `axe-core` `0` violaciones, fold POS `1366×768`/`1024×768`, 4 viewports, `break-ui` 1.005 filas y `@media print`

## Fase 10 — ARCA Real, Cobros Digitales Reales, `React.lazy` y Docs `v0.5.0`
- [x] Migración `008_arca_y_mercadopago_real.sql` (`cobros_digitales` + columnas ARCA/MP)
- [x] Crates pure-Rust (`reqwest 0.13.5`, `rustls 0.23.49`, `quick-xml 0.42.0`, `qrcode 0.15.0`, `cms 0.3.0-rc.2`, `rsa 0.10.0` cerrando `RUSTSEC-2023-0071`, `x509-cert 0.3.2`)
- [x] Secretos cifrados DPAPI `CurrentUser` (`arca/secretos.rs`), lectura X.509 real (`cert_vencimiento`, alerta `<= 30d`), `qr_matriz.rs`
- [x] WSAA CMS/PKCS#7 + cache TA + `alreadyAuthenticated` y WSFEv1 RG 5616/5614 (`AlicIva`, `CbtesAsoc`, backoff `1m–6h`, worker automático, `reintentar_item_arca`, cero CAE ficticio)
- [x] Transferencias 3.0 EMVCo (`ar.com.coelsa`, CUIT Módulo 11, CBU/CVU doble DV BCRA, CRC-16) y Mercado Pago Orders/Point (`cargo test --locked`: **54/54 pass**)
- [x] Frontend: `<CodigoQr />` SVG declarativo, `PanelArcaCobros.tsx` (6 sub-pestañas), `ModalCobroDigital.tsx`, integración POS/Ventas/Comprobantes y `React.lazy` (`index` `399,58 kB`, **0** warnings `> 500 kB`)
- [x] Higiene `.gitignore` (`test-results/`, `playwright-report/`), `CodigoQr.test.tsx` (5/5), `PanelArcaCobros.test.tsx` (3/3), `PanelVentas.test.tsx` (6/6, estado fiscal + modal QR)
- [x] Documentación `v0.5.0` fiel (`README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/{GUIA_USUARIO,LANZAMIENTOS,MATRIZ_CUMPLIMIENTO_NORMAS}.md`, `tasks/{plan,todo}.md`)

## Pendientes de cierre `v0.5.0` (coordinador / release)
- [ ] Ejecutar `pnpm docs:generar && pnpm docs:verificar` (`docs/ESQUEMA_BD.md` y `docs/COMANDOS_IPC.md` con migración `008` y comandos Fase 10)
- [ ] Bump de versión a `0.5.0` en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json` + commit y tag `v0.5.0`

## Validaciones externas / físicas pendientes (hacia `v1.0.0`)
- [ ] Emitir Factura A/B/C + NC real en **Homologación / Producción ARCA** con certificado propio y verificar QR `arca.gob.ar`
- [ ] Probar orden QR dinámico, Terminal Point, polling y cancelación en **sandbox / producción Mercado Pago**
- [ ] Escanear y pagar un importe mínimo real con billetera digital sobre QR **Transferencias 3.0** (`ar.com.coelsa`)
- [ ] Probar **impresora térmica USB física Windows (`winspool.drv`)**, corte automático y cajón `ESC p`
- [ ] Activar Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub; evaluar firma **Authenticode** opcional
