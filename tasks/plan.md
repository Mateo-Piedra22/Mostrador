# Plan Maestro — Mostrador (ArgenPOS Lite Local)

Reestructuración total del prototipo Blood a una aplicación de escritorio **local-first de producción** en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con arquitectura multirubro 100% dinámica, actualizador integrado, CI/CD completo y documentación automatizada en español (`es-AR`).

## Decisiones Arquitectónicas
- **Runtime**: Tauri v2 (Rust edition 2021, `unsafe_code = "forbid"`, sin `unwrap`/`expect` en producción).
- **Persistencia**: SQLite WAL (`rusqlite` bundled), `foreign_keys = ON`, `busy_timeout = 5000`, FTS5 para búsqueda instantánea de productos. Carpeta en `%LOCALAPPDATA%\Mostrador` (nunca dentro de OneDrive).
- **Dinero e impuestos**: `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)` (`1050` = 10,5% IVA), cálculo intermedio `i128` con redondeo half-up.
- **ARCA (ex-AFIP)**: Tablas (`cola_arca`, `alicuotas_iva`) y validador CUIT Módulo 11 desde Fase 0; integración WSAA/WSFEv1 en Fase 5.
- **Actualizador**: `tauri-plugin-updater` + `tauri-plugin-process`, publicación NSIS firmada y `latest.json` desde GitHub Releases, con checkpoint WAL antes de reiniciar.
- **Idioma**: 100% español (`es-AR`) en código, UI, docs, changelogs, CI/CD y commits.

## Fases del Plan
- **Fase 0 — Fundación**: Resguardo Blood, Git, reglas permanentes, identidad visual + iconos, proyecto Tauri v2 + React/TS/Vite/Vitest, SQLite WAL + esquema completo + semilla multirubro + migrador `mostrador.json` v7, motor monetario/fecha/validación con paridad TS, actualizador base, automatización de docs/changelog y CI/CD.
- **Fase 1 — Seguridad Real y RBAC Dinámico**: Argon2id + sesiones CSPRNG revocables, rate limiting, usuarios y roles con matriz granular de permisos, autorización rápida por PIN de supervisor, hardening y auditoría completa.
- **Fase 2 — Core Transaccional**: Ventas atómicas, devoluciones parciales prorrateadas sin doble descuento en caja, pagos N-mixtos dinámicos, caja con arqueo por billetes y cierre ciego, cuenta corriente bidireccional y presupuestos sanos.
- **Fase 3 — Catálogo Dinámico, Precios, Promos, Balanzas y Compras**: Listas de precios, combos/promociones, multi-código de barras, variantes/lotes opcionales por rubro, parser EAN-13 de balanzas (`20–29`), interceptor USB HID, compras multi-ítem y cuenta corriente de proveedores.
- **Fase 4 — UX *Operate*, Impresión Profesional y Reportes P&L**: POS impecable en 1024×768/1366×768/1920×1080/390×844, ESC/POS completo (CP850/PC858, USB Spooler Windows + TCP 9100, cajón `ESC p`, QR), etiquetas EAN-13/Code 128 selectivas, reportes P&L unificados y backups comprimidos.
- **Fase 5 — ARCA/AFIP y Cobros Digitales**: WSAA/WSFEv1 con cola outbox offline, CAE/QR obligatorio, notas de crédito automáticas por devolución e integraciones locales QR/MP.

## Riesgos y Mitigaciones
| Riesgo | Impacto | Mitigación |
|---|---|---|
| Bloqueos de archivo en Windows/OneDrive | Alto | SQLite WAL + `busy_timeout`, DB en `%LOCALAPPDATA%\Mostrador`, checkpoint limpio antes de actualizar |
| Pérdida de datos al migrar desde Blood | Alto | Fixture real `fixtures/legacy_mostrador_v7.json`, migración transaccional atómica y sumas de control |
| Desalineación cliente/servidor en dinero/cantidades | Alto | Vectores de prueba idénticos en Rust y TypeScript |
| Secretos de firma expuestos | Alto | `.gitignore` estricto + GitHub Secrets en `release.yml`, nunca en código fuente |
