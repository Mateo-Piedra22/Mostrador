# Plan Maestro — Mostrador (ArgenPOS Lite Local)

Reestructuración del prototipo Blood a una aplicación de escritorio **local-first de producción** en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con arquitectura multirubro real, cumplimiento normativo verificable, actualizador firmado, CI/CD endurecido y documentación honesta en español (`es-AR`).

---

## Decisiones Arquitectónicas
- **Runtime**: Tauri v2 (Rust edition 2021, `unsafe_code = "forbid"`, cero `unwrap`/`expect`/`panic!`/`let _ =` en producción).
- **Persistencia**: SQLite WAL (`rusqlite 0.44.0`, SQLite `3.55.0`), `foreign_keys = ON`, `busy_timeout = 5000`, FTS5, esquema **v8** en `%LOCALAPPDATA%\Mostrador`.
- **Dinero e impuestos**: `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)` (`1050` = 10,5% IVA), cálculo intermedio `i128` con redondeo *half-up*. Paridad Rust ↔ TypeScript (`fixtures/vectores_paridad.json`).
- **Criptografía y transporte pure-Rust**: `reqwest 0.13.5` + `rustls 0.23.49` (TLS verificado, solo `https://`), `quick-xml 0.42.0`, `qrcode 0.15.0`, `cms 0.3.0-rc.2`, `rsa 0.10.0`, `x509-cert 0.3.2` y **DPAPI `CurrentUser`** en Windows (cero OpenSSL C).
- **Actualizador**: `tauri-plugin-updater` + `tauri-plugin-process`, publicación NSIS firmada (minisign) y `latest.json` + `SHA256SUMS.txt` desde GitHub Releases.
- **Idioma**: 100% español (`es-AR`) en código, UI, docs, changelogs, CI/CD y commits.

---

## Estado de las Fases (Fases 0–10 completadas en código)

| Fase | Estado | Resumen verificable |
| --- | :---: | --- |
| **Fases 0–5 (`v0.4.0`)** | Completadas (saneadas) | Fundación Tauri v2, SQLite WAL, seguridad Argon2id, core transaccional, catálogo, impresión TCP 9100, P&L y base ARCA. |
| **Fase 6 (`cdc036b`)** | Completada | `rusqlite 0.44.0` (`RUSTSEC-2026-0459`), `0` CVEs `pnpm audit`, CI/CD Node 24 + SHAs + audits bloqueantes, `generar-docs.mjs`, archivo Blood (`archive/blood-prototype`). |
| **Fase 7 (`f284e49`)** | Completada | SSOT `vectores_paridad.json`, token supervisor single-use (`BE-04`), RBAC mínimo privilegio (`BE-06..09`), exactitud `FIN-01..09`, FTS5, Ley 25.326, reglas ESLint anti-XSS/toFixed, rediseño *Operate*, multirubro real, POS `F1–F12` y escáner HID robusto. |
| **Fase 8 (`5690dea`)** | Completada | Migración `007`, `perfil_comercio`, `winspool.drv` RAW (`BE-14`), comprobantes RG 1415 `X`/Cambio/Z con `@page`, WebP sin EXIF, SKU automático (5 modos), CSV `es-AR`, scheduler + restauración atómica `.sqlite.gz` (`BE-15`), `producto_series`, `es_turno_dia_anterior`. |
| **Fase 9 (`600405d`)** | Completada | Alertas operativas reales, `Ctrl+K` (`buscar_rapido_global`), diagnóstico soporte sin secretos, Playwright E2E + `axe-core` + `break-ui` + `@media print`, `scripts/verificar-ui.mjs`, `coverage.thresholds` y fix `aplicarBpsHalfUp` (`bps < 0`). |
| **Fase 10 (rumbo a `v0.5.0`)** | Completada en código | Migración `008`, DPAPI `CurrentUser`, `rsa 0.10.0` (`RUSTSEC-2023-0071`), WSAA CMS/PKCS#7 + cache TA, WSFEv1 RG 5616/5614 + QR v1 `arca.gob.ar`, `qrcode` local (`<CodigoQr />`), EMVCo `ar.com.coelsa`, Mercado Pago Orders/Point, `ModalCobroDigital`, `React.lazy` (`index` `399,58 kB`), `CodigoQr.test.tsx` (5/5), `PanelArcaCobros.test.tsx` (3/3), `PanelVentas.test.tsx` (6/6) y docs `v0.5.0`. |

---

## Cierre de `v0.5.0` y validaciones externas/físicas hacia `v1.0.0`

### Cierre técnico de repositorio (`v0.5.0`)
1. Ejecutar `pnpm docs:generar && pnpm docs:verificar` (sincroniza `docs/ESQUEMA_BD.md` y `docs/COMANDOS_IPC.md` con migración `008` y comandos IPC de Fase 10).
2. Incrementar versión `0.5.0` en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`.
3. Publicar tag `v0.5.0` vía `.github/workflows/release.yml` (verifica `ci` + `cargo audit` + `pnpm audit` + firma minisign).

### Validaciones externas/físicas pendientes (no ejecutadas en CI)
- **ARCA Homologación / Producción**: emitir Factura A/B/C + NC con certificado `.crt`/`.key` real y escanear QR `arca.gob.ar`.
- **Mercado Pago sandbox / producción**: probar orden QR dinámico, Terminal Point, polling y cancelación con token real.
- **Transferencias 3.0**: escanear y abonar un importe mínimo real desde una billetera digital sobre un QR `ar.com.coelsa` con CBU/CVU propio.
- **Hardware Windows físico**: probar impresión térmica USB (`winspool.drv` `58 mm`/`80 mm`), corte automático y apertura de cajón `ESC p`.
- **Seguridad/Gobernanza remota**: evaluar firma **Authenticode** opcional para el instalador Windows; activar Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub.
