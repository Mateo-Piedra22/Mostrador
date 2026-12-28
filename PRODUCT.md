# Producto — Mostrador (ArgenPOS Lite Local)

## Visión
Ofrecer un sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina: rápido en hora pico, seguro frente a errores humanos, exacto en dinero e impuestos, completamente adaptable por rubro y capaz de operar sin Internet.

---

## Perfiles multirubro y módulos activables

Desde **Fundación**, cada comercio puede elegir un perfil preconfigurado o activar/desactivar cualquiera de los 8 módulos en cualquier momento:

| Perfil | Variantes | Balanzas EAN-13 | Lotes / Vto. | Series / Garantía | Listas de precios | Combos / Promos | Ctas. ctes. | ARCA / AFIP |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **General** | Opcional | Opcional | Opcional | Opcional | Opcional | Opcional | Activo | Opcional |
| **Kiosco** | — | — | Activo | — | — | Activo | Activo | Opcional |
| **Almacén / Fiambrería** | — | Activo | Activo | — | Activo | Activo | Activo | Opcional |
| **Indumentaria** | Activo | — | — | — | Activo | Activo | Activo | Opcional |
| **Ferretería** | Opcional | — | — | — | Activo | — | Activo | Opcional |
| **Dietética / Farmacia** | — | Activo | Activo | — | Opcional | Activo | Activo | Opcional |
| **Electrónica** | Opcional | — | — | Activo | Activo | — | Activo | Opcional |

---

## Flujos operativos implementados

### 1. Punto de venta y ventas atómicas
- Búsqueda instantánea por SKU, nombre, marca o código de barras.
- Escaneo global por **lector USB HID** sin necesidad de enfocar manualmente un campo.
- Soporte de **etiquetas de balanza EAN-13 (`20–29`)** por peso o importe embebido y códigos de bulto.
- Carrito activo y múltiples **tickets en espera** persistidos en SQLite (resisten reinicios o cortes de energía).
- **Pagos N-mixtos** dinámicos con cálculo exacto de vuelto e impacto selectivo en caja física o cuenta corriente.
- **Devoluciones parciales prorrateadas** sin doble descuento en caja y bloqueo de anulación sobre ventas con devoluciones previas.
- **Presupuestos editables** con vencimiento real calculado sobre fecha/hora completa y conversión directa al carrito POS.

### 2. Caja, clientes y proveedores
- Apertura de turno con fondo inicial, ingresos/retiros/gastos con motivo obligatorio y anulación por contra-asiento.
- **Arqueo por billetes ARS** y opción de **cierre ciego** (según permiso `cash.view_expected`).
- **Cuenta corriente bidireccional** de clientes (deuda positiva, saldo a favor/seña negativa) con reversión exacta por `referencia_id`.
- **Compras multi-ítem** con ingreso atómico de stock, actualización de costos (con historial), egreso opcional de caja y cuenta corriente de proveedores.

### 3. Catálogo dinámico y precios
- CRUD de categorías, unidades de medida (enteras o decimales), alícuotas IVA oficiales ARCA (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`) y listas de precios.
- Ficha de producto con múltiples códigos de barras/bulto, variantes, lotes con vencimiento y componentes de combo.
- **Aumento masivo** por porcentaje con redondeo configurable, **vista previa previa a aplicar** e historial inmutable (`historial_precios`).
- **Kardex completo** de movimientos de stock (`alta`, `venta`, `compra`, `devolucion`, `ajuste`).

### 4. Impresión térmica, etiquetas y reportes P&L
- Motor **ESC/POS PC858/CP850** para papel `58mm` (32 cols) y `80mm` (48 cols), salida por **navegador**, **TCP RAW 9100** o **Windows Print Spooler**, apertura de cajón `ESC p` y QR nativo `GS ( k`.
- Plancha selectiva de etiquetas vectoriales SVG en **EAN-13** (con cálculo automático de dígito verificador) y **Code 128B**.
- Reporte **P&L real** exacto en centavos: Ventas netas − CMV neto − Gastos operativos (excluyendo compras a proveedores para no duplicar costo), ranking **ABC** de rotación, valorización de inventario y alertas de stock bajo o lotes próximos a vencer (30 días).
- Respaldos en caliente comprimidos **`.sqlite.gz`** con política de retención configurable.

### 5. ARCA (ex-AFIP) y cobros digitales
- Resguardo local seguro de certificado X.509 (`.crt`/`.pem`) y clave privada (`.key`) en `%LOCALAPPDATA%\Mostrador\certificados\`.
- Constructor y parser **WSAA** (`loginTicketRequest`) con cache de Token/Sign (12 h).
- **WSFEv1**: determinación automática de Factura A/B/C y Nota de Crédito A/B/C, cola outbox offline `cola_arca` y QR fiscal oficial ARCA v1 (`https://www.afip.gob.ar/fe/qr/?p=...`).
- Encolado automático al confirmar ventas y generación automática de Nota de Crédito al registrar devoluciones (cuando ARCA está habilitado).
- **QR interoperable argentino** (EMVCo TLV + CRC-16/CCITT-FALSE `0x1021`) y configuración local de punto de venta Mercado Pago.

---

## Estado de las fases

| Fase | Alcance | Estado |
| --- | --- | :---: |
| **Fase 0 — Fundación** | Tauri v2, SQLite WAL + FTS5, motor monetario/fiscal, migrador Blood v1–v7, actualizador firmado y CI/CD | Completada |
| **Fase 1 — Seguridad y RBAC** | Argon2id, sesiones CSPRNG, rate-limiting, 25 permisos, PIN supervisor y auditoría | Completada |
| **Fase 2 — Core transaccional** | POS N-mixto, devoluciones prorrateadas, caja billetes ARS, cta cte bidireccional y presupuestos | Completada |
| **Fase 3 — Catálogo y compras** | Multi-código/bulto, aumento masivo, balanzas EAN-13, USB HID, compras multi-ítem y proveedores | Completada |
| **Fase 4 — UX, impresión y P&L** | Responsive/`@media print`, ESC/POS PC858, etiquetas SVG, P&L ABC y backups `.sqlite.gz` | Completada |
| **Fase 5 — ARCA y cobros digitales** | WSAA/WSFEv1, cola outbox offline, QR fiscal, NC automáticas y QR EMVCo/MP | Completada |
