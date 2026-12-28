# Producto — Mostrador (ArgenPOS Lite Local)

## Visión
Construir un sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina: veloz en hora pico, seguro ante errores humanos, exacto en dinero e impuestos, genuinamente adaptable por rubro, con identidad propia y capaz de operar al 100% sin Internet.

---

## Los 19 mandatos del producto (estado real `v0.5.0`)

Todos los mandatos fueron implementados en código y cubiertos por pruebas automatizadas en Fases 6–10. Se indica explícitamente cuando resta una validación externa o física del comercio.

| # | Mandato | Estado `v0.5.0` |
| --- | --- | :---: |
| 1 | **Comprobantes completos (`X`, `A`, `B`, `C`)** en `58 mm`, `80 mm` y `A4` con `@page` y leyenda RG 1415 en `X`. | Implementado y probado |
| 2 | **Imágenes de producto locales en WebP** con limpieza completa de EXIF/GPS/XMP/ICC. | Implementado y probado |
| 3 | **Generador automático de SKU** configurable (5 modos) y sin colisiones. | Implementado y probado |
| 4 | **Validaciones y automatizaciones reales**: CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13/EAN-8 GS1, fechas locales `es-AR`. | Implementado y probado (`vectores_paridad.json`) |
| 5 | **SSOT y cumplimiento normativo** (IRAM/ISO, BCP 47, OWASP ASVS L2, WCAG 2.2 AA+, Leyes 25.326/24.240/27.743). | Implementado ([matriz](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md)) |
| 6 | **Controles modernos accesibles**: `Combobox`, `Select`, `MultiSelect`, `DateRangePicker`, `Switch`, `Tabs`, `TablaDatos`, `CodigoQr`. | Implementado y verificado con `axe-core` |
| 7 | **Arranque orientado a vender**: abre directo en **Vender (POS)** (o asistente inicial guiado). | Implementado y probado |
| 8 | **Adiós jerga de desarrollo y pills decorativas**: gate estático `scripts/verificar-ui.mjs`. | Implementado (`67` archivos limpios) |
| 9 | **Topbar liviana y sidebar comercial** con drawer móvil (`390×844`). | Implementado y probado (Playwright) |
| 10 | **Paleta de comandos (`Ctrl+K`)** con `buscar_rapido_global` y respeto RBAC. | Implementado |
| 11 | **Multirubro 100% real**: los 8 flags de `perfil_comercio` controlan sidebar, formularios, columnas y reglas backend. | Implementado y probado |
| 12 | **Edición completa del comercio**: `PanelConfiguracionComercio` con vista previa `58/80/A4` y tema persistido. | Implementado |
| 13 | **POS ergonómico de mostrador**: `F1–F12`, `+/-`, ajuste por medio en vivo, vuelto/billetes rápidos y botón cobrar sobre el fold en `1366×768` y `1024×768`. | Implementado y probado (Playwright) |
| 14 | **Escáner HID robusto**: guard de inputs, `preventDefault()`, `Tab`, beep Web Audio y cola serial. | Implementado y probado |
| 15 | **Feedback claro y confirmaciones seguras**: `Sonner` + `<DialogoConfirmacion>` en acciones destructivas. | Implementado y probado |
| 16 | **Importación y exportación CSV (`es-AR`)** en UTF-8 BOM + `;` con protección anti *formula injection*. | Implementado y probado |
| 17 | **Respaldos confiables**: scheduler automático `.sqlite.gz` + `.imagenes.zip`, `integrity_check` y restauración atómica. | Implementado y probado (`fase8_tests.rs`) |
| 18 | **Hardware Windows nativo**: `winspool.drv` RAW Unicode, TCP 9100, reimpresión desde Ventas y etiquetas JSX por lote. | Código listo *(validación física USB pendiente)* |
| 19 | **ARCA y cobros digitales reales**: WSAA CMS/PKCS#7, WSFEv1 RG 5616/5614, QR v1 `arca.gob.ar`, Transferencias 3.0 EMVCo (`ar.com.coelsa`) y Mercado Pago Orders/Point. | Código listo + `TransporteMock` *(validación externa con credenciales reales pendiente)* |

---

## Perfiles multirubro conectados

| Perfil | Variantes | Balanzas EAN-13 | Lotes / Vto. | Series / Garantía | Listas de precios | Combos / Promos | Ctas. ctes. | ARCA / AFIP |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **General** | Opcional | Opcional | Opcional | Opcional | Opcional | Opcional | Activo | Opcional |
| **Kiosco** | — | — | Activo | — | — | Activo | Activo | Opcional |
| **Almacén / Fiambrería** | — | Activo | Activo | — | Activo | Activo | Activo | Opcional |
| **Indumentaria** | Activo | — | — | — | Activo | Activo | Activo | Opcional |
| **Ferretería** | Opcional | — | — | — | Activo | — | Activo | Opcional |
| **Dietética / Farmacia** | — | Activo | Activo | — | Opcional | Activo | Activo | Opcional |
| **Electrónica** | Opcional | — | — | Activo | Activo | — | Activo | Opcional |

Los 8 flags (`mod_*`) de `perfil_comercio` controlan dinámicamente navegación, formularios, columnas, búsquedas y validaciones en cliente y servidor.

---

## Resumen de fases completadas (`v0.5.0`)

| Fase | Alcance principal | Estado |
| --- | --- | :---: |
| **Fases 0–5** | Fundación Tauri v2, SQLite WAL, seguridad base, transacciones, catálogo, impresión, P&L y base ARCA (`v0.4.0`) | Completadas (saneadas en F6–F10) |
| **Fase 6 (`cdc036b`)** | CVEs `rusqlite`/`pnpm`, bloqueo temporal ARCA prod, CI/CD Node 24 + SHAs, `generar-docs.mjs`, archivo Blood y honestidad documental | Completada |
| **Fase 7 (`f284e49`)** | SSOT `vectores_paridad.json`, token single-use supervisor, RBAC integral, `Option<i64>` costos, exactitud `FIN-*`, FTS5, Ley 25.326 y reglas ESLint | Completada |
| **Fase 8 (`5690dea`)** | Migración `007`, `perfil_comercio`, `winspool.drv`, comprobantes RG 1415 `X`/Z/Cambio, WebP sin EXIF, SKU, CSV, scheduler/restauración backups, `producto_series` y tests | Completada |
| **Fase 9 (`600405d`)** | Alertas reales, `Ctrl+K`, diagnóstico sin secretos, Playwright E2E + `axe-core` + `break-ui` + `@media print`, `verificar-ui.mjs` y `coverage.thresholds` | Completada |
| **Fase 10** | Migración `008`, DPAPI `CurrentUser`, WSAA CMS/PKCS#7 + WSFEv1 RG 5616/5614, `qrcode` local (`<CodigoQr />`), EMVCo `ar.com.coelsa`, Mercado Pago Orders/Point y `React.lazy` | Completada en código *(pruebas externas/físicas pendientes)* |
