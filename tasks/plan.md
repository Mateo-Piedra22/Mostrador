# Plan Maestro — Mostrador (ArgenPOS Lite Local)

Reestructuración del prototipo Blood a una aplicación de escritorio **local-first de producción** en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con arquitectura multirubro real, cumplimiento normativo verificable, actualizador firmado, CI/CD endurecido y documentación honesta en español (`es-AR`).

---

## Decisiones Arquitectónicas
- **Runtime**: Tauri v2 (Rust edition 2021, `unsafe_code = "forbid"`, cero `unwrap`/`expect`/`panic!`/`let _ =` en producción).
- **Persistencia**: SQLite WAL (`rusqlite 0.44.0`, SQLite `3.55.0`), `foreign_keys = ON`, `busy_timeout = 5000`, FTS5, esquema **`001–018`** (`59` tablas, `70/70` FKs con índice líder), respaldo pre-migración y respaldos cifrados XChaCha20-Poly1305 en `%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db`, protegido por `mostrador.lock`.
- **Dinero e impuestos**: `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)` (`1050` = 10,5% IVA), cálculo intermedio `i128` con redondeo *half-up* exacto (`(2*num + denom) / (2*denom)`) para denominadores pares e impares. Paridad Rust ↔ TypeScript (`fixtures/vectores_paridad.json`).
- **Criptografía y transporte pure-Rust**: `reqwest 0.13.5` + `rustls 0.23.49` (TLS verificado, solo `https://`), `quick-xml 0.42.0`, `qrcode 0.15.0`, `cms 0.3.0-rc.2`, `rsa 0.10.0`, `x509-cert 0.3.2` y **DPAPI `CurrentUser`** en Windows (cero OpenSSL C).
- **Actualizador**: `tauri-plugin-updater` + `tauri-plugin-process`, publicación NSIS firmada (minisign) y `latest.json` + `SHA256SUMS.txt` desde GitHub Releases (borrador por defecto en tags `v*`).
- **Idioma**: 100% español (`es-AR`) en código, UI, docs, changelogs, CI/CD y commits.

---

## Estado de las Fases (Fases 0–20 completadas en código)

| Fase | Estado | Resumen verificable |
| --- | :---: | --- |
| **Fases 0–5 (`v0.4.0`)** | Completadas (saneadas) | Fundación Tauri v2, SQLite WAL, seguridad Argon2id, core transaccional, catálogo, impresión TCP 9100, P&L y base ARCA. |
| **Fase 6 (`cdc036b`)** | Completada | `rusqlite 0.44.0` (`RUSTSEC-2026-0459`), `0` CVEs `pnpm audit`, CI/CD Node 24 + SHAs + audits bloqueantes, `generar-docs.mjs`, archivo Blood (`archive/blood-prototype`). |
| **Fase 7 (`f284e49`)** | Completada | SSOT `vectores_paridad.json`, token supervisor single-use (`BE-04`), RBAC mínimo privilegio (`BE-06..09`), exactitud `FIN-01..09`, FTS5, Ley 25.326, reglas ESLint anti-XSS/toFixed, rediseño *Operate*, multirubro real, POS `F1–F12` y escáner HID robusto. |
| **Fase 8 (`5690dea`)** | Completada | Migración `007`, `perfil_comercio`, `winspool.drv` RAW (`BE-14`), comprobantes RG 1415 `X`/Cambio/Z con `@page`, WebP sin EXIF, SKU automático (5 modos), CSV `es-AR`, scheduler + restauración atómica `.sqlite.gz` (`BE-15`), `producto_series`, `es_turno_dia_anterior`. |
| **Fase 9 (`600405d`)** | Completada | Alertas operativas reales, `Ctrl+K` (`buscar_rapido_global`), diagnóstico soporte sin secretos, Playwright E2E + `axe-core` + `break-ui` + `@media print`, `scripts/verificar-ui.mjs`, `coverage.thresholds` y fix `aplicarBpsHalfUp` (`bps < 0`). |
| **Fase 10 (`v0.5.0`)** | Completada | Migración `008`, DPAPI `CurrentUser`, `rsa 0.10.0` (`RUSTSEC-2023-0071`), WSAA CMS/PKCS#7 + cache TA, WSFEv1 RG 5616/5614 + QR v1 `arca.gob.ar`, `qrcode` local (`<CodigoQr />`), EMVCo `ar.com.coelsa`, Mercado Pago Orders/Point, `ModalCobroDigital`, `React.lazy` (`index` `399,58 kB`), `CodigoQr.test.tsx`, `PanelArcaCobros.test.tsx`, `PanelVentas.test.tsx` y docs `v0.5.0`. |
| **Fase 11 (`v0.6.0`)** | Completada | Presupuestos reales con `alicuota_iva_bps` por ítem y datos fiscales del cliente, estado `cerrado` (`BED-024`), Reporte Z con `usuario_nombre`/`cantidad_pagos`/`devoluciones_efectivo_centavos`; retiro de QR fiscal falso, lock anti doble cobro, fixes UI/BED y comandos ARCA/MP `async` + `spawn_blocking`. |
| **Fase 12** | Completada | `PopoverAlertas` en topbar reemplazando franjas fijas, layout POS `100dvh`, pestañas móviles `Catálogo`/`Ticket` y barra sticky en `390×844`, Drawers amplios en `Ver`, 7 tablas migradas a `<TablaDatos />`, `ModalComprobante` flex con footer A4 siempre visible, barras responsivas y contraste AA+ en Obsidiana. |
| **Fase 13** | Completada | POS bajo presión: `.pos-prod-card` uniformes con borde semántico y pill de stock, `Vaciar` con confirmación, `paso_milli` real con cantidad inline editable, `Nota`, descuento con debounce y error `>100%`, `onAprobado` en `ModalCobroDigital`, validación `faltanteMulti`/`excedenteMulti`, filtros flotantes y pausa de `F2..F12` ante `<dialog open>`. |
| **Fase 14** | Completada | Descomposición de 5 monolitos (`PanelCatalogo`, `PanelConfiguracionComercio`, `PanelArcaCobros`, `PanelCompras`, `PanelSeguridad`), `<Drawer>` de producto con los 11 campos antes ocultos, buscador server-side en Compras sin tope de 200, `Drawer` en Clientes/Usuarios, componentes SSOT `SeccionRespaldos`/`FormularioImpresora` y `src/lib/etiquetas.ts`. |
| **Fase 15** | Completada | Pistola USB HID v2 (`escanerHid.ts`: cola FIFO, limpieza `data-scanner-ok`, mapa `ev.code` US ASCII, GS1-128, QR fiscal/internos, calibrador) y Escáner Móvil QR LAN pure-Rust (Vía A HTTPS `48731` con CA ECDSA P-256 + SAS, Vía B HTTP `48732`, 4 modos RBAC, migración `009_escaner_movil.sql`, `ModalEscanerMovil.tsx`). |
| **Fase 16** | Completada | Migración `010_indices_y_integridad.sql` (38 índices FK + `venta_item_lotes`), bloque RG 5614/Ley 27.743, tope RG 5700/2025 (`$10.000.000`), anti *zip-slip*, doble `OCTET STRING` CMS WSAA, idempotencia `FECompConsultar`, DPAPI sin fallback en texto plano fuera de Windows, timeouts y `image::Limits`; documentación `v0.6.0`. |
| **Fase 17** | Completada | Estabilización IPC e integridad: 18 claves IPC top-level en `camelCase` + `scripts/verificar-ipc.mjs` + `src/lib/ipc.contrato.test.ts` + mocks endurecidos; stock relativo (`UPDATE ... RETURNING`), idempotencia de ventas (`ventas_idempotencia`, migración `011`), lease atómico de cola ARCA (`proceso_id`/`lease_expira_en`). |
| **Fase 18** | Completada | Persistencia y sesión: `guardar_preferencias_ui` + migración `012_preferencias_ui.sql` (tema/paleta como SSOT en SQLite), paletas **Lino** y **ArgenPOS Cobalto**, contraste WCAG AA+ de acciones destructivas y avisos en Obsidiana y `cerrar_sesion` detiene el servidor del escáner móvil. |
| **Fase 19** | Completada | Escáner, respaldos y operación: eventos `escaner-movil://por-vencer` y `escaner-movil://expirado`, `extender_sesion_escaner_movil`, respaldos sin retener lock de conexión, restauración con rollback (`rollback_actual.sqlite`), caja transaccional con turno abierto único (migración `013_integridad_operativa.sql`), reposición FEFO exacta y robustez Mercado Pago. |
| **Fase 20** | Completada | UX/UI masiva, avisos y calidad: scrollbars internos con cabecera fija en tablas, paneles de 2 columnas, toasts SSOT (`avisos.ts`/`AvisosToast.tsx`), atajos SSOT (`atajos.ts`), modal accesible (`useModalAccesible.ts`) y tests de accesibilidad UI. |
| **Auditoría R1–R5 (`v0.7.0`)** | Completada | Migraciones `014–016` (`59` tablas, `64/64` FKs, `ON DELETE RESTRICT` + snapshot combos), 5 comandos muertos retirados (`147` IPC), `fixtures/contratos.json`, paletas `Lino Noche`/`ArgenPOS Noche` + densidad + 6 posiciones de toasts, `AvisoEnLinea`, `MenuUsuario` portal, `verificar-ui`/`verificar-ipc` endurecidos, `tsconfig.e2e.json`, `manualChunks` (`index` `225,77 kB`), `.nvmrc` `22.22.2`, `123/123` Rust, `156/156` Vitest (`57,37%` líneas), `25/25` Playwright (`axe-core`) y docs sincronizadas. |
| **Remediación Total F1–F8 (`v0.8.0`)** | Completada | Top Layer e impresión real, `MenuUsuario` agrupado, layout unificado + `--line >= 3,12:1`, POS modular desde `960×640`, actualizador directo con progreso + `TabActualizaciones`, `fixtures/contratos.json` SSOT, `0` `style={{}}` fuera de allowlist, migración `017` (`66/66` FKs), blindaje crítico ARCA/MP/SQLite/Seguridad/Periféricos, limpieza de `data/` en OneDrive, `157/157` Rust, `296/296` Vitest (`76,39%` líneas) y `32/32` Playwright E2E (`0` `waitForTimeout`). |
| **Remediación Integral de Auditoría (`v0.9.0`)** | Completada | `A1–A5`, `M1–M17`, Baja/Higiene, migración `018` (`59` tablas, `70/70` FKs), Emerald Ledger v2 claro/oscuro, respaldos cifrados, monolitos `< 1.000 LOC`, render inline de changelog/notas, `171/171` Rust, `333/333` Vitest (`76,40%` líneas), `32/32` E2E, `149` IPC y `127` archivos UI. |
| **Pulido UX y accesibilidad (`v0.9.1`)** | Completada | POS virtualizado estable sin parpadeo/huecos, grilla hasta 8 columnas y sidebar colapsada sin hueco, sin tira blanca derecha, foco `2px` interno, espaciado uniforme y Modal LAN alineado, toasts en etiquetas, PDF A4 sin salto de página, texto mínimo `0.8rem` + escala Normal/Grande/XL, logo adaptativo por tema/paleta, `171/171` Rust, `333/333` Vitest (`76,48%` líneas), `34/34` E2E. |

---

## Cierre de `v0.9.1` y validaciones externas/físicas hacia `v1.0.0`

### Cierre técnico de repositorio (`v0.9.1`)
1. Ejecutar `pnpm docs:generar && pnpm docs:verificar` (sincroniza `docs/ESQUEMA_BD.md` con migraciones `001–018` y `docs/COMANDOS_IPC.md` con los 149 comandos IPC).
2. Mantener la versión `0.9.1` sincronizada en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src/lib/version.ts` (`VERSION_APP`) y `CHANGELOG.md` (verificado por `scripts/generar-docs.mjs`).
3. Ejecutar `pnpm verificar:todo` / compuerta `AGENTS.md §5` (typecheck, lint, coverage, build, docs, UI, IPC, Playwright, `cargo fmt`, `cargo clippy --locked` y `cargo test --locked`).
4. Publicar `main` + tag `v0.9.1` vía `.github/workflows/release.yml` (4 jobs de verificación + `cargo-audit@0.23.0` + `pnpm audit` + firma minisign + validación `latest.json`; el release queda como **borrador** por defecto para promoción manual).

### Validaciones externas/físicas pendientes (no ejecutadas en CI)
- **ARCA Homologación / Producción**: emitir Factura A/B/C + NC con certificado `.crt`/`.key` real y escanear QR `arca.gob.ar`.
- **Mercado Pago sandbox / producción**: probar orden QR dinámico, Terminal Point, polling y cancelación con token real.
- **Transferencias 3.0**: escanear y abonar un importe mínimo real desde una billetera digital sobre un QR `ar.com.coelsa` con CBU/CVU propio.
- **Hardware Windows físico**: probar impresión térmica USB (`winspool.drv` `58 mm`/`80 mm`), corte automático y apertura de cajón `ESC p`.
- **Seguridad/Gobernanza remota**: evaluar firma **Authenticode** opcional para el instalador Windows; activar Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub.
