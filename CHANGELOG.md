# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado automáticamente con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [Sin publicar] — Fase 6 (Saneamiento, seguridad base y honestidad documental)

### 🔒 Seguridad
- **fase-6:** Actualización de dependencias frontend (`vitest ^4.1.12`, `@vitest/coverage-v8 ^4.1.12`, `jsdom ^31.3.0`, `@types/node ^22.20.8`) cerrando las **9 vulnerabilidades** reportadas por `pnpm audit` (2 críticas RCE en `tinypool`, 1 alta DoS en `parse5`, 6 moderadas).
- **fase-6:** Actualización de `rusqlite 0.44.0` / `libsqlite3-sys 0.41.0` (SQLite bundled `3.55.0`, MSRV `1.89`) para cerrar `RUSTSEC-2026-0459` (`CVE-2026-119375`).
- **fase-6:** Bloqueo explícito de `ambiente == "produccion"` en `procesar_cola_arca`: la simulación local de homologación nunca fabrica CAEs en producción (implementación real WSAA/WSFEv1 en Fase 10).
- **fase-6:** `ci.yml` y `release.yml` endurecidos: Node 24, actions pineadas por SHA, `pnpm audit --audit-level=high` y `cargo audit --file src-tauri/Cargo.lock` bloqueantes (sin `|| true` ni `continue-on-error`), `permissions` mínimas, `concurrency`, `timeout-minutes`, job `verificar` previo a publicar y `--locked` en Cargo.

### 📚 Documentación y mantenimiento
- **fase-6:** Evolución de `scripts/generar-docs.mjs` (columnas de `ALTER TABLE`, triggers FTS5, índices únicos, constraints, cruce 1:1 con `generate_handler![]` y permisos RBAC por comando).
- **fase-6:** Archivo de `legacy/blood-prototype/` bajo el tag Git anotado `archive/blood-prototype` y retiro de `main`.
- **fase-6:** Documentación (`README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/GUIA_USUARIO.md`, `docs/LANZAMIENTOS.md`, `tasks/{plan,todo}.md`) alineada al estado real `v0.4.0` e incorporación de `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md` y el Plan Maestro Fases 6–10.
- **fase-6:** `package.json` con `engines.node >= 22.0.0`; `eslint.config.js` incluye `scripts/**/*.mjs`; `vitest.config.ts` incluye `src/App.tsx` en cobertura; `cliff.toml` con URLs absolutas a GitHub y soporte de `breaking`.

## [0.4.0] — 2026-12-27

> **Nota de transparencia (auditoría Fase 6):** En `v0.4.0`, la capa ARCA/AFIP funciona únicamente como **simulación local de homologación** (sin firma CMS/PKCS#7 ni comunicación HTTPS/SOAP real), los cobros QR/Mercado Pago son preliminares/estáticos, los respaldos `.sqlite.gz` son manuales (sin scheduler ni restauración todavía) y los 8 flags multirubro aún no adaptan dinámicamente la interfaz.

### 🔒 Seguridad
- **fase-1:** Autenticación local con **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados solo como SHA-256 y comparación en tiempo constante.
- **fase-1:** Rate-limiting y bloqueo temporal tras intentos fallidos consecutivos, revocación automática de sesiones al cambiar PIN/rol o desactivar usuarios, y protección anti-auto-lockout del último Administrador.
- **fase-1:** Matriz dinámica de 25 permisos granulares por rol (`admin`, `supervisor`, `cajero` y roles personalizados) y estructura de autorización puntual por PIN de supervisor.
- **fase-1:** Auditoría inmutable con actor, rol, entidad y detalle en acciones sensibles.

### ✨ Funcionalidades
- **fase-5:** Base de datos y UI preliminar ARCA/AFIP (`arca/{certificados,wsaa,wsfe,cobros_digitales}.rs`) con migración SQL `005_arca_y_cobros_digitales.sql` (`arca_config`, `arca_tokens_ta`, `cobro_digital_config`).
- **fase-5:** Validación y resguardo local de certificados X.509/claves PEM fuera del repositorio, constructor/parser WSAA (sin envío HTTP aún), cola outbox offline `cola_arca` con **simulación local de homologación** y generador preliminar de QR fiscal y payload EMVCo/configuración estática Mercado Pago (`PanelArcaCobros`).
- **fase-4:** Motor térmico ESC/POS (`impresion/escpos.rs`) con codificación PC858/CP850, anchos 58mm/80mm, TCP 9100, intento Spooler Windows (reemplazo nativo USB RAW pendiente en Fase 8), apertura de cajón `ESC p` y QR nativo `GS ( k`.
- **fase-4:** Generador vectorial SVG de etiquetas EAN-13 y Code 128B (`impresion/etiquetas.rs`, `PanelImpresionEtiquetas`).
- **fase-4:** Reporte P&L en centavos (Ventas netas − CMV neto − Gastos operativos), ranking ABC de rotación, conteo de alertas, valorización de inventario (`reportes/pnl.rs`, `PanelReportes`) y respaldos manuales comprimidos `.sqlite.gz` (`reportes/respaldos.rs`).
- **fase-4:** Estilos base responsive y `@media print` inicial (sin regla `@page` aún).
- **fase-3:** Catálogo dinámico (`catalogo/{auxiliares,productos,precios,balanza,compras}.rs`) con migración SQL `003_catalogo_precios_historial.sql` (`historial_precios` y `balanza_config`).
- **fase-3:** Base de categorías, unidades de medida, alícuotas IVA ARCA, listas de precios, productos, promociones, kardex, aumento masivo con vista previa e historial inmutable, parser EAN-13 (`20–29`), interceptor USB HID global (`useEscanerHidGlobal`) y compras multi-ítem con proveedores (`PanelCompras`).
- **fase-2:** Core transaccional ACID en Rust (`transacciones/{medios_pago,carritos,caja,clientes,ventas,devoluciones,presupuestos}.rs`) con carritos/esperas persistidos en SQLite, pagos N-mixtos, devoluciones prorrateadas (`FIN-01`/`02`/`03`), turnos de caja por billetes ARS, cuenta corriente bidireccional (`FIN-08`) y presupuestos con vencimiento real (`FIN-09`).
- **fase-2:** Pantallas operativas iniciales (`PanelPos`, `PanelVentas`, `PanelCaja`, `PanelClientes`, `PanelPresupuestos`).
- **fase-1:** Pantalla de ingreso (`PantallaLogin`), diálogo nativo de supervisor (`ModalSupervisor`) y panel de seguridad en 4 pestañas (`PanelSeguridad`).
- **fase-0:** Fundación en Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite, migrador desde `mostrador.json` (prototipo Blood v1–v7), identidad visual (`assets/logo-mostrador.svg`), temas Papel/Obsidiana, actualizador firmado (`tauri-plugin-updater`) y CI/CD base.
