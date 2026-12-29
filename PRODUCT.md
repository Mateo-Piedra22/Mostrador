# Producto — Mostrador (ArgenPOS Lite Local)

## Visión
Construir un sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina: veloz en hora pico, seguro ante errores humanos, exacto en dinero e impuestos, genuinamente adaptable por rubro, con identidad propia y capaz de operar al 100% sin Internet.

---

## Los 19 mandatos del producto (estado honesto `v0.9.1`)

Los estados distinguen con rigor entre **Implementado y verificado** (código + tests automatizados/E2E) y **Validación física/externa pendiente** (requiere credenciales o hardware real fuera de CI).

| # | Mandato | Estado real |
| --- | --- | :---: |
| 1 | **Comprobantes completos (`X`, `A`, `B`, `C`)** en `58 mm`, `80 mm` y `A4` con `@page`, presupuestos con ítems reales (cero `PRES-`), footer A4 siempre visible, bloque RG 5614/Ley 27.743 y cero QR falso FNV-1a. | Implementado y verificado (`ModalComprobante` + RG 5614 + presupuestos reales) |
| 2 | **Imágenes de producto locales en WebP** con limpieza completa de EXIF/GPS/XMP/ICC, validación MIME/10 MB e `image::Limits` pre-decode. | Implementado y verificado |
| 3 | **Generador automático de SKU** configurable (5 modos) y sin colisiones. | Implementado y verificado |
| 4 | **Validaciones y automatizaciones reales**: CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13/EAN-8 GS1, fechas locales `es-AR`, tope RG 5700 (`$10.000.000`). | Implementado y verificado (`vectores_paridad.json` + RG 5700) |
| 5 | **SSOT y cumplimiento normativo** (IRAM/ISO, BCP 47, OWASP ASVS L2, WCAG 2.2 AA+, Leyes 25.326/24.240/27.743). | Parcial — ver brechas y estado honesto en [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md) |
| 6 | **Controles modernos accesibles**: `Combobox`, `Select`, `DateRangePicker`, `Switch`, `Tabs`, `TablaDatos`, `Drawer`, `PopoverAlertas`, `AvisoEnLinea`, `MenuUsuario` (portal), `CodigoQr`. | Implementado y verificado con `axe-core` (WCAG 2.2 AA+, `0` fallas críticas/serias) |
| 7 | **Arranque orientado a vender**: abre directo en **Vender (POS)** (o asistente inicial guiado). | Implementado y verificado |
| 8 | **Adiós jerga de desarrollo y pills decorativas**: `scripts/verificar-ui.mjs` ampliado (hex, `rgb/hsl/oklch`, colores nombrados, allowlist `style={{}}`, `sonner` SSOT, `eval`/`innerHTML`, `window.open`, flotantes dinero, popups nativos, `console.log`, `target="_blank"`, `src/lib/`). | Implementado y verificado (`127` archivos limpios en `src/`) |
| 9 | **Topbar liviana y sidebar comercial** con alertas persistentes (`Bell` + contador + snooze), botón `Escáner` con aviso `60 s`, `Ctrl+K` y drawer móvil sin overflow (`960×640` y `390×844`). | Implementado y verificado (Playwright `34/34`) |
| 10 | **Paleta de comandos (`Ctrl+K`)** con `buscar_rapido_global`, foco visible y respeto RBAC. | Implementado y verificado |
| 11 | **Multirubro 100% real**: los 8 flags de `perfil_comercio` controlan sidebar, formularios, columnas y reglas backend. | Implementado y verificado |
| 12 | **Edición completa del comercio**: `PanelConfiguracionComercio` modular (`345 LOC`), `FormularioImpresora` y `SeccionRespaldos` SSOT, vista previa `58/80/A4` y tema persistido (`impresion_automatica` persistida). | Implementado y verificado |
| 13 | **POS ergonómico de mostrador**: POS modular (`src/componentes/pos/`), 2 columnas desde `960×640`, tarjetas uniformes con borde semántico y stock inline, `Vaciar` con confirmación, `Nota`, `paso_milli` real, cantidad inline editable, `listaPrecioId` en vivo, idempotencia con hash SHA-256, lock anti doble cobro, validación de pagos mixtos con `ajuste_bps` por tramo, `F1–F12`, `F8` supervisor y tabs móviles `Catálogo`/`Ticket`. | Implementado y verificado (Playwright `34/34`) |
| 14 | **Pistola scanner USB HID v2 + Escáner móvil por QR**: cola FIFO, limpieza `data-scanner-ok`, mapa US `ev.code`, GS1-128, QR interno/ARCA, calibrador y servidor LAN opt-in HTTPS (`48731`) + HTTP fallback (`48732`) con SAS 4 dígitos y conteos idempotentes. | Código listo y probado con mocks *(prueba física con pistola y celulares reales pendiente)* |
| 15 | **Feedback claro y confirmaciones seguras**: `Sonner`, `<DialogoConfirmacion>` (incluyendo `Vaciar`, Aumento Masivo y sobrescritura CSV) y Drawers amplios en `Ver` de Ventas, Clientes, Compras, Presupuestos y Productos. | Implementado y verificado |
| 16 | **Importación y exportación CSV (`es-AR`)** en UTF-8 BOM + `;` con protección anti *formula injection*, tope `15 MB`, invalidación de vista previa y lock anti doble clic. | Implementado y verificado |
| 17 | **Respaldos confiables**: scheduler automático `.sqlite.gz` + `.imagenes.zip` con límites unificados (`1..720 h`, `1..200 copias`), `integrity_check` + `foreign_key_check` y restauración atómica (incluye `.imagenes.zip` anti *zip-slip*). | Implementado y verificado |
| 18 | **Hardware Windows nativo**: `winspool.drv` RAW Unicode con timeout, TCP 9100 con timeout/whitelist, reimpresión desde Ventas y etiquetas JSX por lote. | Código listo *(validación física USB pendiente)* |
| 19 | **ARCA y cobros digitales reales**: WSAA CMS/PKCS#7, WSFEv1 (RG 5700/5616/5614, `FECompConsultar` idempotente), comandos `async` sin retener `Mutex<Connection>`, QR v1 `arca.gob.ar`, Transferencias 3.0 EMVCo (`ar.com.coelsa`) y Mercado Pago Orders/Point. | Código listo + `TransporteMock` *(validación externa real pendiente)* |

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

## Hoja de ruta y fases

| Fase | Alcance principal | Estado |
| --- | --- | :---: |
| **Fases 0–5** | Fundación Tauri v2, SQLite WAL, seguridad base, transacciones, catálogo, impresión, P&L y base ARCA (`v0.4.0`). | Completadas (saneadas en F6–F16) |
| **Fases 6–10** | Seguridad/CVEs, SSOT `vectores_paridad.json`, migraciones `007–008`, `perfil_comercio`, WebP, Playwright + `axe-core`, DPAPI, WSAA/WSFEv1/MP (`v0.5.0`). | Completadas |
| **Fase 11** | Presupuestos con ítems reales y estado `cerrado`, bypass RBAC `price_override` eliminado, red ARCA/MP `async` fuera de `Mutex<Connection>`, aislamiento `autorizar_supervisor`, Ley 25.326 restringida, Reporte Z real, scripts `generar-docs`/`verificar-ui` y CI Playwright. | Completada |
| **Fase 12** | `PopoverAlertas` en topbar, layout `100dvh`, `ModalComprobante` flex, hamburguesa oculta en desktop, contraste `Filtros (1)` en Obsidiana, Drawers en `Ver`, 7 tablas a `<TablaDatos />`, barras HTML en Reportes y fix WCAG 2.5.3. | Completada |
| **Fase 13** | Tarjetas POS uniformes con borde semántico e indicador inline, `Vaciar`, `Nota`, `paso_milli` real, cantidad inline editable, validación descuento `>100%`, `onAprobado` cobro digital y `faltanteMulti`. | Completada |
| **Fase 14** | Descomposición de los 5 monolitos a `< 490 LOC`, CRUDs en `<Drawer>` (11 campos de producto antes ocultos), buscador server-side en Compras, `SeccionRespaldos` y `FormularioImpresora` SSOT, `src/lib/etiquetas.ts`. | Completada |
| **Fase 15** | Pistola USB HID v2 (`escanerHid.ts`), servidor LAN opt-in HTTPS (`48731`) + HTTP fallback (`48732`), migración `009_escaner_movil.sql`, `ModalEscanerMovil` y calibrador HID. | Completada |
| **Fases 11–16** | `BED-001..025`, `UI-001..031`, `CHW-001..033`, rediseño POS/Drawers, modularización `< 490 LOC`, USB HID v2, Escáner móvil QR LAN y docs (`v0.6.0`). | Completadas |
| **Auditoría R1–R5** | Migraciones `014–016` (`59` tablas, `64/64` FKs), `147/147` IPC, `Lino Noche`/`ArgenPOS Noche` + densidad + 6 posiciones toasts, `AvisoEnLinea`, `MenuUsuario` portal, `logging.rs`, `mostrador.lock`, `verificar-ui`/`verificar-ipc` endurecidos, `manualChunks` (`225,77 kB`), `156/156` Vitest, `123/123` Rust y `25/25` Playwright (`v0.7.0`). | Completada |
| **Remediación Total F1–F8 (`v0.8.0`)** | Top Layer e impresión real, `MenuUsuario` agrupado, layout unificado + WCAG `--line >= 3,12:1`, POS modular desde `960×640`, actualizador directo con progreso + `TabActualizaciones`, `fixtures/contratos.json` SSOT, migración `017` (`66/66` FKs), blindaje crítico ARCA/MP/SQLite/Seguridad/Periféricos, `157/157` Rust, `296/296` Vitest (`76,39%` líneas) y `32/32` Playwright E2E (`0` `waitForTimeout`). | Completada |
| **Remediación Integral de Auditoría (`v0.9.0`)** | `A1–A5`, `M1–M17`, Baja/Higiene, migración `018` (`70/70` FKs), paleta **Emerald Ledger v2** en claro/oscuro, respaldos cifrados XChaCha20-Poly1305, render Markdown inline seguro en novedades/changelog, partición completa de monolitos (`0` archivos `> 1.000 LOC`), `171/171` Rust, `333/333` Vitest (`76,40%` líneas), `32/32` Playwright E2E y `127` archivos limpios en `verificar-ui.mjs`. | Completada |
| **Pulido UX y accesibilidad (`v0.9.1`)** | Virtualización POS estable sin parpadeo/huecos, foco accesible de `2px`, espaciado uniforme en formularios y Modal LAN, etiquetas sin banner invasivo y PDF A4 sin salto de página, escala tipográfica **Normal/Grande/XL**, logo adaptativo por tema/paleta, `34/34` E2E y `171` Rust / `333` Vitest. | Completada |
