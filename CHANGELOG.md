# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [0.7.0] - 2026-12-28

> Remediación integral de auditoría **R1–R5**, blindaje de calidad/CI, paletas nocturnas y mejoras de accesibilidad sobre `v0.6.0`.
> Verificado al cierre de `v0.7.0`: **`59` tablas / `545` columnas / `64/64` FKs con índice líder (`0` sin índice) / esquema `001–016`**, **`147/147` comandos IPC**, **`123/123` tests Rust (`--locked`)**, **`156/156` tests Vitest (`28/28` archivos; `57,37% lines / 55,68% stmts / 53,20% branches / 47,27% funcs`)**, **`25/25` tests E2E Playwright (`axe-core` WCAG 2.2 AA+)**, **`95` archivos limpios en `verificar-ui.mjs`** y **`0` vulnerabilidades en `pnpm audit --audit-level=high`**.

### ✨ Funcionalidades
- **Alertas y preferencias por usuario (R1–R2):** migraciones `014_alertas_descartadas.sql` (snooze `1h`/`hoy`/`24h`/`7d`/`indefinido` por `(id, clave_entidad)` con RBAC en alertas críticas) y `015_usuario_preferencias.sql` (aisladas por usuario, máx. 64 KiB, deep-merge estricto; `obtener_perfil_comercio` devuelve perfil mínimo `publico: true` pre-login).
- **Escáner móvil y conteo rápido (R1–R3):** selector `modo_conteo` (`sumar`/`fijar`) con preview `actual → nuevo (delta)` y confirmación al fijar en `0` o cambios grandes; aviso previo de `60 s` en topbar con extensión rápida y motivos de detención (`ttl_expirado`, `sesion_cerrada`, `respaldo_restaurado`, `actualizacion`, `manual`).
- **Diseño, paletas y componentes (R4):** variantes oscuras **Lino Noche** y **ArgenPOS Noche**, selector de **densidad** (`comoda`/`compacta`), tokens `--cat-1..--cat-8` en las 6 combinaciones `tema × paleta`, `--danger-focus-ring`, `--line-strong` AA+ en Obsidiana, `AvisoEnLinea` reutilizable, **6 posiciones de toasts** (`top/bottom × left/center/right`), `MenuUsuario` en portal (`createPortal(..., document.body)`) y `useModalAccesible` con pila `Escape` LIFO y `noModal`.

### 🐛 Correcciones
- **Aritmética monetaria:** `calcular_iva_incluido` y `calcular_margen_bps` usan redondeo *half-up* exacto para cualquier denominador (`(2*num + denom) / (2*denom)`) en `src-tauri/src/core/dinero.rs` y `src/lib/dinero.ts`, con vectores de paridad adicionales (`parsear_bps_es`, `formatear_bps_es`, `rechazos_bps_negativo`, `overflow_limites`).
- **Redondeo comercial:** el flujo fallible (`precio_desde_markup`) devuelve `ErrorMostrador::Moneda` si el importe supera el máximo representable, sin `unwrap_or(MAX_CENTAVOS)`.
- **Operación e integridad (R1–R5):** idempotencia `confirmarVenta` con hash canónico SHA-256 en `sessionStorage`; `guardar_preferencias_ui` con cola FIFO y rollback por campo; `verificarActualizacion` informa campo `error`; restauración de respaldos limpia sesión/idempotencia/escáner y emite evento `respaldo_restaurado`; `buscar_rapido_global` filtra presupuestos en SQL; snapshot de componentes de combos en `venta_items.componentes_snapshot_json` (`016_snapshot_y_fks.sql`); `ON DELETE RESTRICT` en `venta_item_lotes.{producto_id,lote_id}` y `cliente_movimientos.cliente_id`; `series?: string[]` en devoluciones; guardia `WHERE` anti-WAL en `012_preferencias_ui.sql`; `escapar_celda_csv` preserva números negativos; `logging.rs` con scrubbing y detección `en_onedrive`; traducción de errores `ENOSPC`/OS 28/39/112 en respaldos.
- **Accesibilidad, limpieza y layout (R4–R5):** migrado último import de `sonner` (`FormularioImpresora.tsx`) a `notificar()`; eliminado `label-content-name-mismatch` en `MenuUsuario.tsx` (`.sr-only` + ocultación accesible en sidebar colapsada); ajustado `.panel-dos-columnas.solo-wide` de `1279px` a `1439px` para evitar colapso de tabla Ventas a tarjetas en `1366×768`; eliminados 5 comandos IPC muertos (`descartar_espera`, `encolar_venta_arca`, `generar_etiqueta_svg`, `guardar_medio_pago`, `guardar_unidad` → **`147/147`**), `Button.tsx`, `MultiSelect.tsx`, `.banner-update` y todos los `#[allow(clippy::unwrap_used|expect_used)]` en Rust.

### ⚙️ CI/CD, versiones y documentación
- **release.yml / ci.yml:** `verificar-frontend` ejecuta `pnpm test:coverage`, `pnpm docs:verificar`, `node scripts/verificar-ui.mjs`, `node scripts/verificar-ipc.mjs` y `pnpm build`; job `e2e` Playwright sube artefactos con `if: failure()`; `cargo-audit@0.23.0` fijado; `release.yml` valida estructura de `latest.json` y publica como **borrador por defecto** en tags `v*`.
- **Herramientas y versión SSOT:** `.nvmrc`/`.node-version` (`22.22.2`), `tsconfig.e2e.json` en `pnpm typecheck`, `playwright.config.ts` (`reuseExistingServer: false`), `vite.config.ts` `manualChunks` (`index` **`225,77 kB`**, 0 warnings `> 500 kB`), `scripts/verificar-ipc.mjs` (`.ts`/`.tsx` + `fixtures/contratos.json`), `scripts/verificar-ui.mjs` multilínea/seguridad, `scripts/generar-docs.mjs` (reconstrucciones SQLite `RENAME TO` + `VERSION_APP`), `src/lib/version.ts` en `0.7.0` y documentación actualizada.

### ✅ Pruebas
- **Cobertura Vitest:** umbrales de `vitest.config.ts` elevados a **56% lines / 55% statements / 52% branches / 46% functions** (medido: **57,37% / 55,68% / 53,20% / 47,27%**, **`156/156` tests en `28/28` archivos**), sumando `ComponentesR5.test.tsx`, `TabComercioTicket.test.tsx` y los 4 nuevos vectores SSOT en `dinero.test.ts`.
- **E2E Playwright:** nueva suite `tests/e2e/r5-blindaje.spec.ts` (**`25/25` pass**): 6 combinaciones `tema × paleta` (WCAG 2.2 AA+), `MenuUsuario` portal dentro de drawer móvil `390×844`, `@media print` en etiquetas, `PaletaComandos` sin filtrar `nav-*`, `thead th` sticky tras scroll interno, aviso `60 s` del escáner móvil en topbar + `respaldo_restaurado` y vistas clave sin overflow.
- **Backend Rust:** **`123/123` pass** (`cargo test --locked`), `0` warnings en Clippy estricto y `0` `allow(clippy::unwrap_used|expect_used)`.

## [0.6.0] - 2026-12-28

> Ciclo de calidad, ergonomía, modularización, escáneres y robustecimiento fiscal/nativo (Fases 11–16).
> Verificado al cierre de Fase 16: **`55` tablas**, **`60/60` FKs con índice líder (`0` sin índice líder)**, **`147/147` comandos IPC**, **`75/75` tests Rust (`--locked`)**, **`83/83` tests Vitest (`19/19` archivos con cobertura)**, **`13/13` tests E2E Playwright (`axe-core` WCAG 2.2 AA+)** y **`0` vulnerabilidades npm**.

### ✨ Funcionalidades
- **fase-15 (Pistola USB HID v2):** `src/lib/escanerHid.ts` con cola FIFO async (`CHW-004`), limpieza automática de ráfaga en inputs `data-scanner-ok="true"` (`CHW-003`), mapeo opcional `ev.code` US ASCII + `CapsLock` para teclados `es-AR` (`CHW-018`), parsers **GS1-128** (`\x1D` / `(01)(17)(10)`), QR fiscal ARCA y QR internos (`MST-PRES:<id>`, `MST-VTA:<id>`), pausa con `<dialog open>`, `AudioContext` singleton (`ok`/`warn`/`error`), calibrador en vivo e integración en POS, Catálogo, Compras, Etiquetas y Ventas.
- **fase-15 (Escáner Móvil por QR LAN):** migración `009_escaner_movil.sql` (`conteos_moviles` idempotente), módulo pure-Rust `src-tauri/src/escaner/` (`axum`/`tokio-rustls`/`rcgen`/`rxing`, opt-in, apagado limpio con `tokio::sync::watch`), **Vía A** HTTPS (`48731`, CA local ECDSA P-256 + `.crt`/`.mobileconfig`, `#TOKEN`, `subtle` tiempo constante + SAS 4 dígitos), **Vía B** HTTP fallback (`48732`, captura nativa sin certificado), 4 modos con RBAC mínimo (`pos_venta`, `consulta_precio`, `conteo_rapido`, `alta_catalogo`), 12 comandos IPC + evento `escaner-movil://lectura` y `ModalEscanerMovil.tsx`.
- **fase-14 (Modularización y CRUDs en Drawer):** descomposición de los 5 monolitos (`PanelCatalogo` `2402→487`, `PanelConfiguracionComercio` `1367→345`, `PanelArcaCobros` `1064→462`, `PanelCompras` `855→480`, `PanelSeguridad` `668→390`); `<Drawer>` de producto con los 11 campos antes ocultos (`CHW-006`/`CHW-012`); buscador server-side en Compras sin tope de 200 (`CHW-013`); `Drawer` en Clientes (`UI-021`) y Usuarios; componentes SSOT `SeccionRespaldos` y `FormularioImpresora`; `src/lib/etiquetas.ts` para copy humano en Reportes, Clientes y Caja.
- **fase-13 (POS bajo presión):** `.pos-prod-card` uniformes (`diff <= 4px`) con borde lateral semántico y pill de stock en la fila del precio (`UI-011`), `Vaciar` con `DialogoConfirmacion` (`UI-013`), `paso_milli` real y cantidad inline editable (`UI-014`), `Nota` compacta, descuento con debounce y error explícito `>100%`, `onAprobado` en `ModalCobroDigital`, validación `faltanteMulti`/`excedenteMulti` (`UI-015..018`), filtros flotantes en desktop y pausa de `F2..F12` ante `<dialog open>`.
- **fase-12 (Shell global y modales):** `PopoverAlertas` en topbar reemplazando `.franja-alerta` y `BannerActualizacion` invasivo (`UI-002`), layout POS `100dvh`, pestañas móviles `Catálogo`/`Ticket` + barra sticky en `390×844`, Drawers amplios en `Ver` (`PanelVentas`, `PanelClientes`, `PanelCompras`, `PanelPresupuestos` con `+ Nuevo`), 7 tablas migradas a `<TablaDatos />`, `ModalComprobante` flex con footer A4 siempre visible (`UI-004`) y barras HTML/CSS responsivas en Reportes (`CHW-031`).
- **fase-11 (Presupuestos reales y Reporte Z):** wrapper `obtenerPresupuesto` (`obtener_presupuesto`) con `alicuota_iva_bps` por ítem y datos fiscales reales del cliente (`cliente_documento`, `cliente_condicion_iva`, `cliente_direccion`), estado `'cerrado'` soportado (`BED-024`), y Reporte Z con `usuario_nombre`, `cantidad_pagos` y `devoluciones_efectivo_centavos` reales (`CHW-016`).
- **fase-16 (integrada):** migración `010_indices_y_integridad.sql` (38 índices FK + `venta_item_lotes`), bloque estructurado RG 5614/Ley 27.743 (`Otros Impuestos Nacionales Indirectos`), validación de tope RG 5700/2025 (`$10.000.000`) y restauración de `.imagenes.zip` anti *zip-slip*.

### 🐛 Correcciones
- **fase-11 (`BED-001` / `UI-001`):** presupuestos impresos muestran todos los productos reales en lugar del ítem ficticio `PRES-${id}`.
- **fase-11 (`UI-003` / `UI-005` / `CHW-015`):** eliminado QR fiscal falso FNV-1a (muestra `"QR fiscal no disponible"` sin `qr_geometria` oficial); modales QR migrados a `<dialog showModal()>`.
- **fase-11 (`UI-006..008`, `CHW-005/007..011/014/017`):** lock anti doble cobro, recálculo en vivo de `listaPrecioId`, stock inicial en `Alta rápida`, persistencia de `impresion_automatica`, guards de secuencia en Catálogo, validación MIME/10 MB en fotos de variante, preservación de `predeterminada`/`activa`/`color`/`nota` al editar, `Aumento Masivo` con filtros reales + confirmación y CSV con tope `15 MB` + confirmación.
- **fase-12 (`UI-009`, `UI-010`, `CHW-027`, `CHW-047`, WCAG 2.5.3):** `.btn-hamburguesa` oculta en desktop, contraste AA+ de `.btn-filtros-con-activos` en Obsidiana, `--line` reforzado, retiro de banners fijos en ARCA, urgencia real por vencimiento de certificado y fix `label-content-name-mismatch` en `PopoverAlertas`.
- **fase-15:** botón `Escáner` icon-only y `<kbd>Ctrl+K</kbd>` oculto en `<= 640px` eliminando overflow `390×844` (`pos` y `#/caja`), y mock `__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener` en E2E.
- **fase-16:** doble `OCTET STRING` DER en CMS WSAA (`BED-003`), idempotencia `FECompConsultar` (`BED-005`), NC con `estado = 'emitido'` y `AlicIva` real (`BED-006`/`BED-014`), cuadratura exacta `ImpTotal` (`BED-015`), rechazo de `condicion_iva_receptor_id` desconocido (`BED-016`), consistencia de caja/lotes/series (`BED-011`/`BED-012`) y CMV en devoluciones sin reposición (`BED-013`).

### 🔒 Seguridad y concurrencia
- **fase-11 (`BED-002`, `BED-004`, `BED-019`, `BED-020`):** eliminado bypass RBAC de `pos.price_override` en presupuestos; los 6 comandos HTTPS de ARCA/Mercado Pago pasaron a `async` + `spawn_blocking` liberando `Mutex<Connection>` durante red; `autorizar_supervisor` aísla fallos por `(actor_id, supervisor)`; `exportar_datos_cliente` exige `audit.view` y `anonimizar_cliente` exige `config.manage`.
- **fase-16:** sanitización de URLs Mercado Pago (`BED-007`), retiro de fallback texto plano `MST_LOCAL_V1:` fuera de Windows (`BED-008`), timeouts en DPAPI/spooler/TCP 9100 (`BED-009`/`BED-010`/`BED-022`), `image::Limits` pre-decode (`BED-021`) y anti *zip-slip* en `.imagenes.zip` (`BED-023`).

### ⚙️ CI/CD, scripts y documentación
- **fase-11 / fase-15 (`BED-076`, `BED-077`, `BED-079`, `BED-080`):** `engines.node >= 22.22.2` y `node-version: "22.22.2"` en los 3 workflows; job `e2e` Playwright + `pnpm test:coverage` en `ci.yml`; `scripts/generar-docs.mjs` detecta `exportar_csv_reporte`, 20+ permisos `OR`, helpers `fn exigir_*`, accesos públicos parciales, FKs sin índice líder y duplicaciones SSOT; `scripts/verificar-ui.mjs` ampliado a `rgb/hsl/oklch`, popups nativos, `console.log`, `target="_blank"` y `src/lib/`.
- **fase-16 (`BED-026`, `BED-096..103`):** actualización integral y honesta de `README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/GUIA_USUARIO.md`, `docs/LANZAMIENTOS.md` y `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md` (ruta real `%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db`, RG 5700/2025 e ISO 9241-110/210).

## [0.5.0] — 2026-12-28

> Las integraciones externas (**ARCA WSAA/WSFEv1**, **Transferencias 3.0 EMVCo**, **Mercado Pago Orders/Point**) y la impresión USB física (**`winspool.drv`**) están implementadas en código y verificadas mediante pruebas automatizadas (`TransporteMock`); requieren validación final con credenciales y hardware reales de cada comercio.

### ✨ Funcionalidades (Fases 7–10)
- **fase-10 (ARCA real, pure-Rust):** Migración `008_arca_y_mercadopago_real.sql` (`cobros_digitales` y columnas de reintento/RG 5616/certificado/MP); transporte HTTPS `reqwest 0.13.5` + `rustls 0.23.49` (TLS verificado, timeouts `15s`/`30s`, `TransporteMock` en tests); parser/constructor `quick-xml 0.42.0`; firma real **CMS/PKCS#7 `SignedData` SHA-256 + RSA** (`cms 0.3.0-rc.2`, `rsa 0.10.0`, `x509-cert 0.3.2`, PKCS#8 y PKCS#1); cache cifrado de TA con `alreadyAuthenticated`; WSFEv1 completo (`FECompUltimoAutorizado`, `FEParamGetCondicionIvaReceptor`, `FECAESolicitar`, **`CondicionIVAReceptorId` RG 5616**, **`AlicIva[]`**, **`CbtesAsoc[]`**, **RG 5614**, backoff exponencial `1m–6h`, worker automático opcional y `reintentar_item_arca`); cero CAE ficticio en homologación o producción.
- **fase-10 (QR local y cobros digitales):** Generación local `qrcode 0.15.0` (`{ size, rects }`) sin CDN y componente `<CodigoQr />` SVG declarativo blanco/negro apto para escáner en Papel y Obsidiana; Transferencias 3.0 EMVCo (`ar.com.coelsa`, ASCII sin acentos/`ñ`, CUIT Módulo 11 + CBU/CVU doble DV BCRA, CRC-16/CCITT-FALSE); Mercado Pago Orders QR dinámico y Point `payment-intents` con polling cada `3s`, cancelación e historial (`ModalCobroDigital.tsx`, `PanelArcaCobros.tsx`, integración en `PanelPos.tsx`, `PanelVentas.tsx` y `ComprobanteImprimible.tsx`).
- **fase-10 (Frontend):** Code-splitting `React.lazy` + `<Suspense fallback={<Skeleton />}>` en los 10 paneles secundarios (`dist/assets/index-*.js` de `606,23 kB` a `399,58 kB`, `0` warnings de chunk `> 500 kB`) y alerta operativa por vencimiento de certificado ARCA (`cert_arca_vence_dias <= 30`).
- **fase-9:** `obtener_alertas_operativas`, `buscar_rapido_global` (`Ctrl+K` con RBAC), `exportar_diagnostico_soporte` sin secretos, gate estático `scripts/verificar-ui.mjs` en CI, suite Playwright E2E con `axe-core` (11 vistas Papel/Obsidiana, `break-ui` 1.005 productos, `@media print`) y `coverage.thresholds` en `vitest.config.ts`.
- **fase-8:** Migración `007`, `perfil_comercio` completo, `winspool.drv` RAW Unicode (`BE-14`), comprobantes RG 1415 `X` / Ticket de cambio / Reporte `Z` con `@page` `58/80/A4`, imágenes **WebP** locales sin EXIF, generador automático de SKU (5 modos), import/export CSV (`es-AR`, anti *formula injection*), scheduler automático de respaldos `.sqlite.gz` + `.imagenes.zip` + restauración atómica (`BE-15`), `producto_series`, `es_turno_dia_anterior` y lotes/alertas en compras.
- **fase-7:** Rediseño *Operate* completo (biblioteca `src/componentes/ui/`, `Sonner`, `DialogoConfirmacion`, `Ctrl+K`, drawer móvil, arranque directo en POS), multirubro real (8 flags `mod_*`), POS rápido (`F1–F12`, fold `1366×768` y `1024×768`), escáner HID serial con beep Web Audio, FTS5 sanitizado, Ley 25.326 (exportación/anonimización de clientes) y SSOT `fixtures/vectores_paridad.json`.

### 🐛 Correcciones
- **fase-9:** Corrección de redondeo en `aplicarBpsHalfUp` (`src/lib/dinero.ts`) para `bps < 0` (`450000 @ -500 → -$225,00`), fold POS en `1024×768`, violaciones `axe-core` (`aria-required-children`/`parent`, `label-content-name-mismatch`, `Tabs.tsx` `aria-controls`) y visualización completa de pestaña `Avanzado`.
- **fase-10:** Tests nuevos `CodigoQr.test.tsx` (5/5) y actualización de `PanelArcaCobros.test.tsx` (3/3) y `PanelVentas.test.tsx` (6/6, estado fiscal + modal QR).

### 🔒 Seguridad
- **fase-10:** Almacén de secretos **DPAPI `CurrentUser`** en Windows (`src-tauri/src/arca/secretos.rs`, `CREATE_NO_WINDOW`, env vars sin `unsafe`) para clave privada ARCA, tokens TA y Access Token de Mercado Pago (SQLite solo almacena `'dpapi'`).
- **fase-10:** Actualización a `rsa 0.10.0` (cierra **`RUSTSEC-2023-0071`**).
- **fase-7/8:** Token CSPRNG single-use para supervisor (`BE-04`), RBAC de mínimo privilegio por comando (`BE-06`), `costo_centavos: Option<i64>` (`BE-07`/`BE-08`), cierre ciego real (`BE-09`), reglas ESLint prohibiendo `dangerouslySetInnerHTML` y `.toFixed()` en `src/componentes/`.
- **fase-6:** Actualización de dependencias frontend (`vitest ^4.1.12`, `@vitest/coverage-v8 ^4.1.12`, `jsdom ^31.3.0`, `@types/node ^22.20.8`) cerrando **9 vulnerabilidades** de `pnpm audit`; actualización `rusqlite 0.44.0` / SQLite `3.55.0` cerrando **`RUSTSEC-2026-0459`**; CI/CD Node 24 pineado por SHA con `pnpm audit` y `cargo audit` bloqueantes (sin `|| true` ni `continue-on-error`).

### 📚 Documentación y mantenimiento
- **fase-10:** Higiene `.gitignore` (`test-results/`, `playwright-report/`); documentación completa actualizada al estado real `v0.5.0`.
- **fase-6:** Evolución de `scripts/generar-docs.mjs`, archivo de `legacy/blood-prototype/` en tag `archive/blood-prototype`, `cliff.toml` con URLs absolutas y `engines.node >= 22.0.0`.

## [0.4.0] — 2026-12-27

> **Nota histórica (auditoría Fase 6):** En `v0.4.0`, la capa ARCA/AFIP funcionaba únicamente como simulación local de homologación (sin firma CMS/PKCS#7 ni comunicación HTTPS/SOAP real), los cobros QR/Mercado Pago eran preliminares, los respaldos `.sqlite.gz` eran manuales y los 8 flags multirubro no adaptaban la interfaz. Estas brechas quedaron resueltas en Fases 6–10 (`v0.5.0`).

### 🔒 Seguridad
- **fase-1:** Autenticación local con **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados solo como SHA-256 y comparación en tiempo constante.
- **fase-1:** Rate-limiting y bloqueo temporal, revocación automática de sesiones y protección anti-auto-lockout del último Administrador.
- **fase-1:** Matriz dinámica de 25 permisos granulares por rol y auditoría inmutable.

### ✨ Funcionalidades
- **fase-5:** Base de datos y UI preliminar ARCA/AFIP con migración SQL `005_arca_y_cobros_digitales.sql`.
- **fase-4:** Motor térmico ESC/POS PC858 TCP 9100, etiquetas SVG EAN-13/Code 128B, reporte P&L ABC y respaldos manuales `.sqlite.gz`.
- **fase-3:** Catálogo dinámico con migración `003_catalogo_precios_historial.sql`, balanzas EAN-13, interceptor USB HID y compras multi-ítem.
- **fase-2:** Core transaccional ACID, carritos/esperas, pagos N-mixtos, devoluciones prorrateadas, caja ARS, cta. cte. y presupuestos.
- **fase-1:** Pantalla de ingreso (`PantallaLogin`), `ModalSupervisor` y `PanelSeguridad`.
- **fase-0:** Fundación en Tauri v2 + SQLite WAL + React 19 + TypeScript + Vite, migrador Blood v1–v7 y actualizador firmado.
