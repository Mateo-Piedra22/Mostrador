# Lista de Tareas — Mostrador (ArgenPOS Lite Local)

> **Leyenda:** `[x]` implementado y verificado en código/pruebas automatizadas · `[ ]` pendiente de ejecución de release o validación física/externa.

---

## Fases 0–5 (`v0.4.0` — Base inicial, saneada luego en Fases 6–20)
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
- [x] Higiene `.gitignore` (`test-results/`, `playwright-report/`), `CodigoQr.test.tsx`, `PanelArcaCobros.test.tsx`, `PanelVentas.test.tsx`
- [x] Documentación `v0.5.0` fiel (`README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/{GUIA_USUARIO,LANZAMIENTOS,MATRIZ_CUMPLIMIENTO_NORMAS}.md`, `tasks/{plan,todo}.md`)

## Fase 11 — Presupuestos Reales y Reporte Z Real (`v0.6.0`)
- [x] `obtenerPresupuesto` con `alicuota_iva_bps` por ítem y datos fiscales reales del cliente (`cliente_documento`, `cliente_condicion_iva`, `cliente_direccion`), estado `'cerrado'` (`BED-024`)
- [x] Reporte Z con `usuario_nombre`, `cantidad_pagos` y `devoluciones_efectivo_centavos` reales (`CHW-016`)
- [x] Retiro de QR fiscal falso FNV-1a y migración de modales QR a `<dialog showModal()>`
- [x] Lock anti doble cobro, recálculo en vivo de lista de precios, guards de secuencia, validación MIME/10 MB y CSV con tope `15 MB`
- [x] `async` + `spawn_blocking` en los 6 comandos HTTPS de ARCA/Mercado Pago y RBAC de `pos.price_override` en presupuestos

## Fase 12 — Shell Global, Modales y Contraste AA+
- [x] `PopoverAlertas` en topbar reemplazando `.franja-alerta` y `BannerActualizacion` invasivo (`UI-002`)
- [x] Layout POS `100dvh`, pestañas móviles `Catálogo`/`Ticket` + barra sticky en `390×844`
- [x] Drawers amplios en `Ver` (`PanelVentas`, `PanelClientes`, `PanelCompras`, `PanelPresupuestos` con `+ Nuevo`), 7 tablas migradas a `<TablaDatos />`
- [x] `ModalComprobante` flex con footer A4 siempre visible y barras HTML/CSS responsivas en Reportes
- [x] Contraste AA+ de `.btn-filtros-con-activos` y avisos en Obsidiana; retiro de banners fijos en ARCA y urgencia real por vencimiento de certificado

## Fase 13 — POS bajo Presión
- [x] `.pos-prod-card` uniformes (`diff <= 4px`) con borde lateral semántico y pill de stock en la fila del precio (`UI-011`)
- [x] `Vaciar` con `DialogoConfirmacion` (`UI-013`), `paso_milli` real y cantidad inline editable (`UI-014`), `Nota` compacta
- [x] Descuento con debounce y error explícito `>100%`, `onAprobado` en `ModalCobroDigital`, validación `faltanteMulti`/`excedenteMulti` (`UI-015..018`)
- [x] Filtros flotantes en escritorio y pausa de `F2..F12` ante `<dialog open>`

## Fase 14 — Modularización y CRUDs en Drawer
- [x] Descomposición de 5 monolitos (`PanelCatalogo` `2402→487`, `PanelConfiguracionComercio` `1367→345`, `PanelArcaCobros` `1064→462`, `PanelCompras` `855→480`, `PanelSeguridad` `668→390`)
- [x] `<Drawer>` de producto con los 11 campos antes ocultos (`CHW-006`/`CHW-012`), `Drawer` en Clientes (`UI-021`) y Usuarios
- [x] Buscador server-side en Compras sin tope de 200 (`CHW-013`), componentes SSOT `SeccionRespaldos` y `FormularioImpresora`, `src/lib/etiquetas.ts`

## Fase 15 — Pistola USB HID v2 y Escáner Móvil por QR LAN
- [x] `escanerHid.ts` v2: cola FIFO async (`CHW-004`), limpieza de ráfaga en `data-scanner-ok` (`CHW-003`), mapa `ev.code` US ASCII + `CapsLock` (`CHW-018`), GS1-128, QR fiscal/internos (`MST-PRES:`/`MST-VTA:`) y calibrador en vivo
- [x] Migración `009_escaner_movil.sql` (`conteos_moviles` idempotente) y módulo pure-Rust `src-tauri/src/escaner/` (`axum`/`tokio-rustls`/`rcgen`/`rxing`, opt-in, apagado con `tokio::sync::watch`)
- [x] **Vía A** HTTPS `48731` (CA local ECDSA P-256, `.crt`/`.mobileconfig`, `#TOKEN`, `subtle` tiempo constante + SAS 4 dígitos), **Vía B** HTTP `48732`, 4 modos con RBAC mínimo
- [x] 12 comandos IPC + evento `escaner-movil://lectura`, `ModalEscanerMovil.tsx`, botón `Escáner` icon-only y fix de overflow `390×844`

## Fase 16 — Integridad Fiscal, Nativa y Documentación `v0.6.0`
- [x] Migración `010_indices_y_integridad.sql` (38 índices FK + `venta_item_lotes`)
- [x] Bloque RG 5614/Ley 27.743, validación de tope RG 5700/2025 (`$10.000.000`), doble `OCTET STRING` CMS WSAA (`BED-003`) e idempotencia `FECompConsultar` (`BED-005`)
- [x] NC con `estado='emitido'` y `AlicIva` real (`BED-006`/`BED-014`), cuadratura exacta `ImpTotal` (`BED-015`), rechazo de `condicion_iva_receptor_id` desconocido (`BED-016`)
- [x] Consistencia caja/lotes/series (`BED-011`/`BED-012`), CMV en devoluciones sin reposición (`BED-013`), anti *zip-slip* (`BED-023`), DPAPI sin fallback fuera de Windows (`BED-008`), timeouts y `image::Limits` pre-decode
- [x] Documentación `v0.6.0` fiel (`README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/*.md`)

## Fase 17 — Estabilización IPC e Integridad
- [x] 18 claves IPC top-level migradas a `camelCase` (Tauri v2 `ArgumentCase::Camel`)
- [x] Gate estático `scripts/verificar-ipc.mjs` + script `verificar:ipc` + `src/lib/ipc.contrato.test.ts` y mocks endurecidos
- [x] Stock relativo (`UPDATE ... RETURNING`) en ventas, anulaciones y devoluciones
- [x] Idempotencia de ventas (`idempotency_key` + `ventas_idempotencia`, migración `011_integridad_idempotencia.sql`)
- [x] Lease atómico de cola ARCA (`proceso_id`/`lease_expira_en`, recuperación de leases vencidos y reserva propagada como error)

## Fase 18 — Persistencia, Sesión y Contraste
- [x] `guardar_preferencias_ui` + migración `012_preferencias_ui.sql` (tema/paleta SSOT en SQLite, `localStorage` como caché anti-FOUC)
- [x] Paletas **Lino** y **ArgenPOS Cobalto** además de **Predeterminada**
- [x] Contraste WCAG 2.2 AA+ de acciones destructivas y badges de aviso en Obsidiana
- [x] `cerrar_sesion` detiene el servidor LAN del escáner móvil y limpia el estado de UI al salir

## Fase 19 — Escáner, Respaldos y Operación Transaccional
- [x] Eventos `escaner-movil://por-vencer` y `escaner-movil://expirado` + comando `extender_sesion_escaner_movil`
- [x] Respaldos sin retener el lock de conexión y restauración con rollback (`rollback_actual.sqlite`)
- [x] Caja transaccional con turno abierto único por caja física (`uq_turnos_caja_abierto`, migración `013_integridad_operativa.sql`)
- [x] Reposición FEFO exacta de lotes en devoluciones y venta con lotes insuficientes revertida
- [x] Robustez de Mercado Pago (timeouts, sanitización de URLs y manejo de errores)

## Fase 20 — UX/UI Masiva, Avisos y Calidad
- [x] Scrollbars internos con cabecera fija en tablas (`TablaDatos` / `.table-wrap`) y paneles de 2 columnas
- [x] Toasts SSOT (`src/lib/avisos.ts` + `AvisosToast.tsx`) en ubicación cómoda y configurables
- [x] Atajos SSOT en `src/lib/atajos.ts` (guía `?`, documentación y manejadores globales)
- [x] Modal accesible (`useModalAccesible.ts`) y tests de accesibilidad UI (`AccesibilidadUi.test.tsx`, `MenuUsuario.test.tsx`)

## Auditoría Integral R1–R5 (`v0.7.0`)
- [x] R1–R2: `ALERTA_IDS_VALIDAS` SSOT, idempotencia con hash SHA-256, `modo_conteo` (`sumar`/`fijar`), `alertas_descartadas` (`014`), `usuario_preferencias` (`015`), fixes de `ContextoPerfil`, actualizador y restauración de respaldos
- [x] R3–R4: aviso `60 s` escáner móvil + motivos de detención, `Lino Noche`/`ArgenPOS Noche`, `densidad`, `--cat-1..--cat-8`, `AvisoEnLinea`, 6 posiciones toasts, `MenuUsuario` portal sin `label-content-name-mismatch`, migración total fuera de `sonner` y `useModalAccesible` LIFO
- [x] R5 frontend/calidad: `verificar-ipc.mjs` (`.ts`/`.tsx` + `fixtures/contratos.json`), `verificar-ui.mjs` multilínea/seguridad, `generar-docs.mjs` (reconstrucciones SQLite `RENAME TO`), `tsconfig.e2e.json`, `playwright.config.ts` (`reuseExistingServer: false`), `vite.config.ts` `manualChunks` (`index` `225,77 kB`), `.nvmrc`/`.node-version` `22.22.2`, artefactos Playwright + `cargo-audit@0.23.0` + validación `latest.json`, limpieza de código muerto (`Button.tsx`, `MultiSelect.tsx`, `.banner-update`), pisos de cobertura `56/55/52/46` (`156/156` Vitest) y `tests/e2e/r5-blindaje.spec.ts` (`25/25` Playwright)
- [x] R5 backend: migración `016_snapshot_y_fks.sql` (`59` tablas, `64/64` FKs), 5 comandos muertos retirados (`147` IPC), 4 claves nuevas en `fixtures/vectores_paridad.json`, `en_onedrive` en diagnóstico, `series?: string[]` en devoluciones, `allow(clippy::unwrap_used|expect_used)` = 0 y `123/123` tests Rust (`--locked`)

## Cierre `v0.7.0` (coordinador / release)
- [x] `pnpm docs:generar && pnpm docs:verificar` (`docs/ESQUEMA_BD.md` con migraciones `001–016` y `docs/COMANDOS_IPC.md` con 147 comandos)
- [x] Versión `0.7.0` sincronizada en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src/lib/version.ts` (`VERSION_APP`) y `CHANGELOG.md`
- [x] `pnpm verificar:todo` alineado a los gates de `AGENTS.md §5` (coverage, docs, UI, IPC, Playwright, fmt, clippy `--locked`, cargo test `--locked`)
- [x] `release.yml` con 4 jobs de verificación (incluye E2E Playwright con artefactos `if: failure()`), `cargo-audit@0.23.0`, validación `latest.json` y release en **borrador** por defecto en tags `v*`
- [x] Publicar tag `v0.7.0` (superado por `v0.8.0`)

## Remediación Total `v0.8.0` (Fases F1–F8)
- [x] F1: toasts Top Layer (`popover="manual"`), `MenuUsuario` agrupado y compacto, `PopoverAlertas` en portal + snooze `"Indefinido"` real, `@media print`/`beforeprint` sin fondo, RBAC en `App.tsx`/`navegacion.ts`, `cargandoSesion`, `Drawer` anti-drag, `useModalAccesible` + `hayCapaModalAbierta()` en `atajos.ts` (`cb209ca`)
- [x] F2: tokens WCAG 1.4.11 (`--line >= 3,12:1`), sistema de layout (`PageHeader`, `KpiStrip`, `SeccionCard`, `.grid-12`, `.config-rail-layout`), primitivas endurecidas y armonización de las 12 vistas no-POS + 6 tablas crudas migradas a `<TablaDatos>` (`5e0e989`)
- [x] F3: `PanelPos` modularizado en `src/componentes/pos/`, 2 columnas desde `960×640`, `ajuste_bps` mixto e `ivaTotalEstimado` exactos en `BigInt`, `escanerHid.ts` ES/GS1 día `00`, `ModalCobroDigital` endurecido (`e85457d`)
- [x] F4: actualizador directo con `actualizacion://progreso` throttled, `version_esperada`, cierre ordenado de hilos/WAL, errores honestos 404/borrador, `obtener_historial_cambios()` sobre `CHANGELOG.md` embebido, `TabActualizaciones` + `<Drawer>` solo lectura para cajero (`a3b8da3`)
- [x] F5: remediación de flujos operativos y gestión (`condicion_iva`, prefs personales, `Por billetes` vs `Importe manual`, devoluciones parciales, presupuestos, `DrawerProducto`, variantes/combos/CSV, `actualizar_precio_venta` en Compras, `Promise.allSettled`, `FormularioImpresora`, `ModalEscanerMovil`, Etiquetas, contextos e `ipc.ts`) (`9d66e73`)
- [x] F6: `fixtures/contratos.json` SSOT ↔ `constantes.ts` ↔ `contratos.rs`, `CodigoQr` sin colores nombrados, `public/tema-init.js` CSP-safe, `0` `style={{}}` fuera de allowlist, `webapp_movil.rs` synced con `tokens.css`, `verificar-ui`/`verificar-ipc` endurecidos (`9b85ba4`)
- [x] F7: blindaje crítico backend Rust, migración `017_integridad_restricciones.sql` (`59` tablas, `66/66` FKs), ARCA, Mercado Pago, SQLite recovery, `db/perfil.rs`, Seguridad/Argon2id/WebP async, `escpos.rs` + `escaner/*` TLS `NameConstraints`/DPAPI y negocio (`03ef7ef`)
- [x] F8: E2E honestos (`32/32`, cero `waitForTimeout`, `960×640`, `f8-flujos-reales.spec.ts`), cobertura Vitest real (`296/296`, `76,39%` líneas, pisos `74/71/67/66`) y archivo SHA-256 de `data/` fuera de OneDrive (`c2ee529`)

## Cierre y release `v0.8.0`
- [x] `pnpm docs:generar && pnpm docs:verificar` (`docs/ESQUEMA_BD.md` `001–017` y `docs/COMANDOS_IPC.md` `148` comandos)
- [x] Versión `0.8.0` sincronizada en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src/lib/version.ts` y `CHANGELOG.md`
- [x] Push `main` + tag anotado `v0.8.0` disparando `.github/workflows/release.yml`

## Remediación Integral de Auditoría y release `v0.9.0`
- [x] `A1–A5`: bootstrap HTTP seguro con huella SHA-256, `descartar_carrito_espera` atómico, sin tormenta IPC post-venta, series/variantes en venta/presupuesto/devolución, smoke real SQLite y tests unitarios de monolitos
- [x] `M1–M17`: alícuotas WSFEv1 reales, combos `i64/i128` hasta 16 niveles con snapshot, Kardex variantes/lotes, Mercado Pago sandbox/live estricto, carritos por usuario, Ley 25.326 completa, admin fail-closed, respaldos cifrados XChaCha20-Poly1305, respaldo pre-migración, CMS encapsulado, búsqueda normalizada, virtualización POS, lazy/Skeleton
- [x] Baja/Higiene: CSV/colores, CA local, escáner LAN, recuperación SQLite, migrador legacy, `CHECK`s `018`, PIN/email, anulaciones, paginación, compras/precios, etiquetas/tickets Ley 27.743
- [x] Emerald Ledger v2 aplicado en claro/oscuro con contraste WCAG y 6 combinaciones `tema × paleta`
- [x] Monolitos cerrados: CSS, JSX, Rust y tests extensos particionados; `0` archivos `> 1.000 LOC` en `src/` y `src-tauri/src/`
- [x] Visor de novedades/changelog con render inline seguro de `**negrita**` y `` `código` `` + test de regresión
- [x] `pnpm docs:generar && pnpm docs:verificar` (`001–018`, `70/70` FKs, `149` comandos)
- [x] Versión `0.9.0` sincronizada en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src/lib/version.ts` y `CHANGELOG.md`
- [x] Documentación vigente actualizada (`README`, `DESIGN`, `PRODUCT`, `ARCHITECTURE`, `SECURITY`, `AGENTS`, `MATRIZ`, `AUDITORIA`, `LANZAMIENTOS`, `tasks`)

## Pulido UX, accesibilidad y release `v0.9.1`
- [x] Scrollbar POS sin parpadeo ni saltos: filas virtuales absolutas, altura estable por escala y `flex: 0 0 auto` en el lienzo
- [x] Grilla POS hasta 8 columnas con columnas exactas al colapsar sidebar y sin `scrollbar-gutter` global (sin tira blanca derecha)
- [x] Foco accesible `2px` con anillo interno en inputs/selects/textareas (sin recorte en grillas)
- [x] Espaciado uniforme de grillas/campos + ModalEscanerMovil con modo a ancho completo e IP/duración alineados
- [x] Avisos de etiquetas por toast (`notificar`) sin banner inline invasivo
- [x] Impresión A4 de etiquetas sin página en blanco/salto (PDF de 2 etiquetas en 1 página verificado en E2E)
- [x] Legibilidad: piso `0.8rem` en textos secundarios + preferencia **Tamaño de texto** Normal/Grande/XL persistida y validada en backend
- [x] Logo adaptativo por tema/paleta con tokens `--brand-*` (ArgenPOS Emerald claro/noche, Obsidiana y Lino)
- [x] `pnpm docs:generar && pnpm docs:verificar` y versión `0.9.1` sincronizada en package/Cargo/Cargo.lock/tauri.conf/version.ts/CHANGELOG
- [x] Documentación vigente actualizada (`README`, `DESIGN`, `PRODUCT`, `ARCHITECTURE`, `SECURITY`, `AGENTS`, `MATRIZ`, `AUDITORIA`, `LANZAMIENTOS`, `tasks`)
- [x] Compuerta final completa, commit, push de `main`, tag `v0.9.1`, release firmado y promoción a Latest

## Validaciones externas / físicas pendientes (hacia `v1.0.0`)
- [ ] Emitir Factura A/B/C + NC real en **Homologación / Producción ARCA** con certificado propio y verificar QR `arca.gob.ar`
- [ ] Probar orden QR dinámico, Terminal Point, polling y cancelación en **sandbox / producción Mercado Pago**
- [ ] Escanear y pagar un importe mínimo real con billetera digital sobre QR **Transferencias 3.0** (`ar.com.coelsa`)
- [ ] Probar **impresora térmica USB física Windows (`winspool.drv`)**, corte automático y cajón `ESC p`
- [ ] Activar Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub; evaluar firma **Authenticode** opcional
