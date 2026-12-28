# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado automáticamente con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [Sin publicar] — Preparado para `v0.5.0` (Fases 6–10)

> El bump numérico de versión `0.5.0` en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json` (más `pnpm docs:generar`) se ejecuta al cerrar el release.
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
- **fase-10:** Higiene `.gitignore` (`test-results/`, `playwright-report/`); documentación completa actualizada al estado real `v0.5.0` (`README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/GUIA_USUARIO.md`, `docs/LANZAMIENTOS.md`, `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md`, `tasks/{plan,todo}.md`).
- **fase-6:** Evolución de `scripts/generar-docs.mjs` (`ALTER TABLE`, triggers FTS5, cruce `generate_handler![]`, RBAC), archivo de `legacy/blood-prototype/` en tag `archive/blood-prototype`, `cliff.toml` con URLs absolutas y `engines.node >= 22.0.0`.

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
