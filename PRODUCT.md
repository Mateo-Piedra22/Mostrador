# Producto — Mostrador (ArgenPOS Lite Local)

## Visión
Construir un sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina: veloz en hora pico, seguro ante errores humanos, exacto en dinero e impuestos, genuinamente adaptable por rubro, con identidad propia y capaz de operar al 100% sin Internet.

---

## Los 19 mandatos del producto (objetivo Fases 7–10)

Las mejoras posteriores al saneamiento de Fase 6 se rigen por 19 mandatos explícitos:

1. **Comprobantes completos (`X`, `A`, `B`, `C`)**: emisión e impresión en `58 mm`, `80 mm` y `A4` respetando RG 1415 (comprobante no fiscal `"DOCUMENTO NO VÁLIDO COMO FACTURA"`).
2. **Imágenes de producto**: almacenamiento local optimizado en **WebP** con limpieza de metadatos EXIF y miniaturas nítidas en catálogo/POS.
3. **Generador automático de SKU**: esquema legible y determinístico sin colisiones, con edición manual opcional.
4. **Validaciones y automatizaciones reales**: CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13 GS1, fechas locales, teléfonos/emails y saneamiento de entradas en cliente y servidor.
5. **SSOT y cumplimiento normativo**: trazabilidad contra IRAM/ISO (`3001`/`216`, `8601`, `4217`, `15417`, `18004`, `25010`, `27001`), BCP 47 (`es-AR`), OWASP ASVS L2, WCAG 2.2 AA+ y leyes argentinas (`25.326`, `24.240`, `27.743`).
6. **Controles modernos de entrada**: componentes accesibles `Combobox`, `Select`, `MultiSelect` y `DateRangePicker` en lugar de `<select>`/`<input type="date">` planos.
7. **Arranque orientado a vender**: eliminar la pantalla `"Fundación · Fase 0"` y abrir directo en POS (o asistente inicial guiado si es primera corrida).
8. **Adiós jerga de desarrollo y pills decorativas**: cero menciones a `"Fase 0/3/5"`, `"SQLite WAL"`, `"Esquema vX"` o `"Integridad: OK"` en la vista del comerciante.
9. **Topbar liviana y sidebar comercial**: quitar la topbar obesa y la jerga técnica del menú lateral; agregar drawer colapsable para tablet/móvil (`390×844`).
10. **Paleta de comandos (`Ctrl+K`)**: navegación rápida, búsqueda de productos/clientes y acciones frecuentes por teclado.
11. **Multirubro 100% real**: los 8 flags de `perfil_comercio` deben adaptar efectivamente sidebar, formularios, tablas, POS, validaciones y reportes.
12. **Edición completa del comercio**: pantalla para `nombre_comercio`, CUIT, condición IVA, dirección, teléfono, encabezado/pie de ticket, ancho y tema persistido.
13. **POS ergonómico de mostrador**: `F1–F12`, `+/-`, edición inline, favoritos/categorías, ajuste por medio de pago en vivo, vuelto/billetes rápidos, botón cobrar visible sobre el fold en `1366×768` e impresión directa.
14. **Escáner HID robusto**: sin romper inputs, `preventDefault()` en Enter, soporte `Tab`, feedback sonoro Web Audio y cola serial sin pérdida de ráfagas.
15. **Feedback claro y confirmaciones seguras**: toasts (`Sonner`) para eventos transitorios y `<dialog>` de confirmación en toda acción destructiva.
16. **Importación y exportación CSV (`es-AR`)**: productos, clientes, proveedores, ventas y reportes P&L en UTF-8 con BOM y separador `;` para Excel.
17. **Respaldos confiables**: copias programadas automáticas `.sqlite.gz` con `integrity_check` previo a rotar y restauración atómica desde la app.
18. **Hardware Windows nativo**: impresión RAW USB real vía `winspool.drv` (sin PowerShell ni impresora compartida), reimpresión desde Ventas y etiquetas por lote del catálogo.
19. **ARCA y cobros digitales reales (sin simulaciones ocultas)**: WSAA CMS/PKCS#7, WSFEv1 con `CondicionIVAReceptorId` (RG 5616), Transparencia Fiscal (RG 5614), QR fiscal con `Decimal`/entero, Transferencias 3.0 COELSA y Mercado Pago real (o estado explícitamente deshabilitado).

---

## Perfiles multirubro previstos

| Perfil | Variantes | Balanzas EAN-13 | Lotes / Vto. | Series / Garantía | Listas de precios | Combos / Promos | Ctas. ctes. | ARCA / AFIP |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **General** | Opcional | Opcional | Opcional | Opcional | Opcional | Opcional | Activo | Opcional |
| **Kiosco** | — | — | Activo | — | — | Activo | Activo | Opcional |
| **Almacén / Fiambrería** | — | Activo | Activo | — | Activo | Activo | Activo | Opcional |
| **Indumentaria** | Activo | — | — | — | Activo | Activo | Activo | Opcional |
| **Ferretería** | Opcional | — | — | — | Activo | — | Activo | Opcional |
| **Dietética / Farmacia** | — | Activo | Activo | — | Opcional | Activo | Activo | Opcional |
| **Electrónica** | Opcional | — | — | Activo | Activo | — | Activo | Opcional |

> **Realidad en `v0.4.0`:** estos 8 flags se guardan y recuperan en `perfil_comercio`, pero **todavía no ocultan ni habilitan pantallas, columnas ni reglas de negocio** (0/8 conectados en UI y comandos). La conexión real se ejecuta en **Fase 7** y **Fase 8**.

---

## Estado real de las fases (`v0.4.0`)

| Fase | Alcance | Estado real |
| --- | --- | :---: |
| **Fase 0 — Fundación** | Tauri v2, SQLite WAL, esquema SQL, motor monetario/fiscal, migrador Blood v1–v7, actualizador firmado y CI | Base completada *(migrador aún no idempotente; FTS5 indexado pero sin consulta)* |
| **Fase 1 — Seguridad y RBAC** | Argon2id, sesiones CSPRNG, rate-limiting, 25 permisos, PIN supervisor y auditoría | Parcial *(fugas de costo, bypass booleano en `confirmar_venta` y `tienePermiso` sin uso en UI)* |
| **Fase 2 — Core transaccional** | POS N-mixto, devoluciones prorrateadas, caja billetes ARS, cta. cte. y presupuestos | Parcial *(faltan `ajuste_bps`/vuelto en vivo, `F1–F12`, devolución parcial en UI y cierre de `BE-05/09/10/12`)* |
| **Fase 3 — Catálogo y compras** | Multi-código/bulto, aumento masivo, balanzas EAN-13, USB HID, compras y proveedores | Parcial *(tablas `.tabla-wrap` rotas, errores tragados, pérdida de campos al editar, sin editores variantes/lotes/combos)* |
| **Fase 4 — UX, impresión y P&L** | Responsive/`@media print`, ESC/POS, etiquetas SVG, P&L ABC y backups `.sqlite.gz` | Parcial *(spooler USB vía PowerShell roto, sin `@page`, sin scheduler ni restore, `dangerouslySetInnerHTML` SVG)* |
| **Fase 5 — ARCA y cobros** | WSAA/WSFEv1, cola outbox, QR fiscal, NC automáticas, QR EMVCo y MP | **Simulado / preliminar** *(sin CMS ni HTTP/SOAP; `produccion` bloqueada en Fase 6; real en Fase 10)* |
| **Fase 6 — Saneamiento** | CVEs `rusqlite`/`pnpm`, bloqueo ARCA producción, CI/CD Node 24 + SHAs, `generar-docs.mjs`, archivo Blood y plan honesto | **En curso** |
| **Fase 7 — UX/UI, Multirubro y RBAC** | Rediseño completo, los 19 mandatos visuales, gating RBAC, `perfil_comercio`, toasts/modales y POS rápido | Planificada |
| **Fase 8 — Integridad, Hardware y Backups** | Combos/listas/promos en venta, FTS5 real, `winspool.drv` USB RAW, scheduler/restore `.sqlite.gz`, CSV y WebP | Planificada |
| **Fase 9 — Testing, A11y y Calidad** | Suite unitaria/integración SQLite real, Playwright E2E/visual/`@media print`, `axe-core` WCAG 2.2 AA+ | Planificada |
| **Fase 10 — ARCA y Cobros Reales** | WSAA CMS/PKCS#7, WSFEv1 RG 5616/5614, QR fiscal exacto, Transferencias 3.0 COELSA y Mercado Pago real | Planificada |
