# Mostrador — Producto (ArgenPOS Lite Local)

## Objetivo
Ofrecer un POS **local-first, rápido, seguro y 100% adaptable a cualquier rubro minorista de Argentina**, funcionando sin depender de Internet y con arquitectura lista para facturación electrónica **ARCA (ex-AFIP)** en la Fase 5.

## Perfiles Multirubro Adaptables
Cada comercio puede activar un perfil o alternar módulos individualmente sin recargar la pantalla de caja:
- **General / Kiosco**: Venta ultrarrápida por código de barras, combos/packs y vencimientos.
- **Almacén / Fiambrería**: Balanzas EAN-13 (prefijos `20–29`), lotes y listas de precios.
- **Indumentaria**: Variantes por talle y color, listas minorista/mayorista y promos.
- **Ferretería**: Unidades fraccionables (`m`, `kg`, `lt`), precios por bulto y listas de gremio.
- **Dietética / Farmacia**: Pesables, control de vencimientos y lotes.
- **Electrónica**: Números de serie, trazabilidad de garantía y presupuestos.

## Hoja de Ruta por Fases
- **Fase 0 — Fundación**: Tauri v2, SQLite WAL, motor monetario/fiscal, migrador legacy Blood, actualizador, docs y CI/CD.
- **Fase 1 — Seguridad y Roles**: Argon2id, sesiones CSPRNG, rate limiting, matriz de permisos granular y PIN de supervisor.
- **Fase 2 — Core Transaccional**: Ventas atómicas, devoluciones parciales prorrateadas sin doble descuento, pagos N-mixtos, arqueo por billetes ARS y cierre ciego, cuenta corriente bidireccional y presupuestos editables.
- **Fase 3 — Catálogo Dinámico y Compras**: Listas de precios, combos, promociones, balanzas EAN-13, interceptor USB HID, compras multi-ítem y cuenta corriente de proveedores.
- **Fase 4 — UX *Operate*, Impresión y Reportes P&L**: ESC/POS completo (USB Spooler + TCP 9100 + cajón + QR), etiquetas EAN-13/Code 128 selectivas, estado de resultados P&L y backups comprimidos.
- **Fase 5 — ARCA/AFIP y Cobros Digitales**: WSAA/WSFEv1 con cola outbox offline, CAE/QR obligatorio y notas de crédito automáticas.
