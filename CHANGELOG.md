# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado automáticamente con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [0.4.0] — 2026-12-27

### 🔒 Seguridad
- **fase-1:** Autenticación local con **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados solo como SHA-256 y comparación en tiempo constante.
- **fase-1:** Rate-limiting y bloqueo temporal tras intentos fallidos consecutivos, revocación automática de sesiones al cambiar PIN/rol o desactivar usuarios, y protección anti-auto-lockout del último Administrador.
- **fase-1:** Matriz dinámica de 25 permisos granulares por rol (`admin`, `supervisor`, `cajero` y roles personalizados) y autorización puntual por PIN de supervisor sin cerrar sesión.
- **fase-1:** Auditoría inmutable con actor, rol, entidad y detalle en todas las acciones sensibles.

### ✨ Funcionalidades
- **fase-5:** Facturación electrónica ARCA/AFIP (`arca/{certificados,wsaa,wsfe,cobros_digitales}.rs`) con migración SQL `005_arca_y_cobros_digitales` (`arca_config`, `arca_tokens_ta`, `cobro_digital_config`).
- **fase-5:** Validación y resguardo seguro de certificados X.509/claves PEM fuera del repositorio, constructor/parser WSAA con cache TA (12 h) y determinación automática de Factura/Nota de Crédito A, B y C.
- **fase-5:** Cola outbox offline `cola_arca` con encolado automático en ventas y Notas de Crédito automáticas en devoluciones, además de generador oficial del QR fiscal ARCA v1 (`https://www.afip.gob.ar/fe/qr/?p=...`).
- **fase-5:** Cobros digitales locales con QR interoperable argentino EMVCo TLV + CRC-16/CCITT-FALSE y configuración de punto de venta Mercado Pago (`PanelArcaCobros`).
- **fase-4:** Motor térmico ESC/POS (`impresion/escpos.rs`) con codificación PC858/CP850, anchos 58mm/80mm, TCP 9100, Windows Print Spooler, apertura de cajón `ESC p` y QR nativo `GS ( k`.
- **fase-4:** Generador vectorial SVG de etiquetas EAN-13 (cálculo automático de dígito verificador) y Code 128B (`impresion/etiquetas.rs`, `PanelImpresionEtiquetas`).
- **fase-4:** Reporte P&L real exacto en centavos (Ventas netas − CMV neto − Gastos operativos), ranking ABC de rotación, alertas de stock/vencimientos y valorización de inventario (`reportes/pnl.rs`, `PanelReportes`).
- **fase-4:** Respaldos SQLite en caliente comprimidos con gzip (`.sqlite.gz`) y política de retención configurable (`reportes/respaldos.rs`).
- **fase-4:** Pulido responsive (`390×844` / `1024×768`+) y reglas `@media print` limpias para tickets, reportes A4 y planchas de etiquetas.
- **fase-3:** Catálogo dinámico multirubro (`catalogo/{auxiliares,productos,precios,balanza,compras}.rs`) con migración SQL `003_catalogo_precios_y_balanza` (`historial_precios` y `balanza_config`).
- **fase-3:** CRUD completo de categorías, unidades de medida, alícuotas IVA ARCA, listas de precios, productos (multi-código, variantes, lotes/vencimientos, combos), promociones y kardex de stock.
- **fase-3:** Aumento masivo de precios/costos con vista previa exacta en centavos, redondeo configurable e historial inmutable.
- **fase-3:** Parser EAN-13 configurable para balanzas (`20–29`) e interceptor global USB HID (`useEscanerHidGlobal`).
- **fase-3:** Compras multi-ítem con ingreso atómico de stock/costos, egreso opcional de caja y cuenta corriente de proveedores (`PanelCompras`).
- **fase-2:** Core transaccional ACID en Rust (`transacciones/{medios_pago,carritos,caja,clientes,ventas,devoluciones,presupuestos}.rs`) con carritos/esperas persistidos en SQLite, pagos N-mixtos dinámicos con vuelto exacto y descuento atómico de stock.
- **fase-2:** Devoluciones parciales prorrateadas (`FIN-03`) sin doble descuento en caja (`FIN-01`) y bloqueo de anulación de ventas con devoluciones (`FIN-02`).
- **fase-2:** Turnos de caja con arqueo por billetes ARS, cierre ciego opcional, retiros/ingresos con motivo obligatorio y snapshot inmutable.
- **fase-2:** Cuenta corriente bidireccional de clientes con reversión exacta por `referencia_id` (`FIN-08`) y presupuestos editables con vencimiento real por fecha/hora (`FIN-09`).
- **fase-2:** Pantallas operativas en frontend (`PanelPos`, `PanelVentas`, `PanelCaja`, `PanelClientes`, `PanelPresupuestos`) integradas a la barra lateral.
- **fase-1:** Pantalla de ingreso accesible (`PantallaLogin`), diálogo modal nativo de supervisor (`ModalSupervisor`) y panel de seguridad en 4 pestañas (`PanelSeguridad`).
- **fase-1:** Mejora del generador automático `scripts/generar-docs.mjs` para descubrir dinámicamente todos los módulos de comandos IPC sin `desconocido`.
- **fase-0:** Fundación completa en Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite.
- **fase-0:** Esquema relacional multirubro completo con búsqueda FTS5 y preparación para ARCA/AFIP (`cola_arca`, `alicuotas_iva` incluyendo `10,5%`).
- **fase-0:** Migrador transaccional desde `mostrador.json` (prototipo Blood v1–v7) con verificación de sumas de control y reparación de FKs.
- **fase-0:** Sistema de identidad visual (`assets/logo-mostrador.svg`), temas Papel/Obsidiana WCAG 2.2 y generador automático de iconos PNG/ICO.
- **fase-0:** Banner y comandos del actualizador automático firmado (`tauri-plugin-updater`) con checkpoint WAL previo al reinicio.
- **fase-0:** Automatización de documentación (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`), `cliff.toml` y CI/CD completo en GitHub Actions.
