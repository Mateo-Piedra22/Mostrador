<div align="center">
  <img src="assets/logo-mostrador.svg" width="88" height="88" alt="Logo Mostrador" />
  <h1>Mostrador — ArgenPOS Lite Local</h1>
  <p>
    <strong>Sistema de punto de venta (POS) y gestión comercial local-first para comercios minoristas de Argentina.</strong>
  </p>
  <p>
    Offline, con aritmética exacta en enteros, arquitectura multirubro real, impresión térmica Windows RAW / ESC-POS, pistola USB HID v2, escáner móvil por QR en red local, accesibilidad WCAG 2.2 AA+ e integración en Rust puro para ARCA (ex-AFIP), Transferencias 3.0 y Mercado Pago.
  </p>

  <p>
    <a href="https://github.com/Mateo-Piedra22/Mostrador/actions/workflows/ci.yml">
      <img src="https://github.com/Mateo-Piedra22/Mostrador/actions/workflows/ci.yml/badge.svg" alt="CI — Verificación Integral" />
    </a>
    <a href="https://github.com/Mateo-Piedra22/Mostrador/actions/workflows/docs-auto.yml">
      <img src="https://github.com/Mateo-Piedra22/Mostrador/actions/workflows/docs-auto.yml/badge.svg" alt="Documentación Automática" />
    </a>
    <a href="https://github.com/Mateo-Piedra22/Mostrador/releases/latest">
      <img src="https://img.shields.io/github/v/release/Mateo-Piedra22/Mostrador?label=Versi%C3%B3n&color=1D4ED8" alt="Último Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/Licencia-MIT-0F172A.svg" alt="Licencia MIT" />
    </a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Rust-2021%20(%E2%89%A51.89)-000000?logo=rust&logoColor=white" alt="Rust 2021" />
    <img src="https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-003B57?logo=sqlite&logoColor=white" alt="SQLite WAL + FTS5" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0F172A" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  </p>
</div>

> **Estado honesto (`v0.9.1` — Fases 11–20 + Auditoría R1–R5 + Remediación Total F1–F8 + Remediación Integral de Auditoría `A1–A5`/`M1–M17`/Baja completadas en código y compuerta automatizada):** Mostrador implementa en código la totalidad de los módulos operativos locales, sistema de layout unificado WCAG 2.2 AA+, POS modular desde `960×640`, actualizador directo con progreso y changelogs integrados con render Markdown seguro, pistola USB HID v2, escáner móvil por QR en LAN (HTTPS Vía A + bootstrap HTTP con huella SHA-256), seguridad endurecida, respaldos cifrados y clientes pure-Rust para **ARCA WSAA/WSFEv1 (RG 5700 / RG 5616 / RG 5614 / QR v1 `arca.gob.ar`)**, **QR Transferencias 3.0 EMVCo (`ar.com.coelsa`)** y **Mercado Pago Orders/Point**. Paleta **Emerald Ledger v2** en claro/oscuro, pulido visual/accesible `v0.9.1`, logo adaptativo por tema y **0 archivos `> 1.000 LOC`**.
>
> **Validaciones externas y físicas pendientes (no ejecutadas en CI ni en este entorno):**
> - Emisión en vivo con **certificado `.crt`/`.key` real de homologación o producción ARCA**.
> - Cobros en vivo con **credenciales sandbox/producción de Mercado Pago** (token cifrado vía DPAPI).
> - Escaneo y pago real con **billetera digital sobre Transferencias 3.0**.
> - Prueba física con **impresora térmica USB Windows (`winspool.drv`)** y cajón de dinero `ESC p`.
> - Prueba física con **pistola scanner USB/BT** y **celular real en red local Wi-Fi** (iOS Safari / Android Chrome con instalación de perfil/certificado Vía A y fallback Vía B).
> - **Firma Authenticode** opcional para el instalador Windows (adicional a la firma minisign del actualizador).

---

## Por qué Mostrador

- **Local-first**: opera sin Internet sobre **SQLite WAL + FTS5** en `%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db` (fuera de carpetas sincronizadas como OneDrive, con detección `en_onedrive` en diagnóstico y lock de instancia única `mostrador.lock`; sobrescribible con `MOSTRADOR_DATA_DIR`). Esquema **`001–018`** (**59 tablas**, **70/70 FKs con índice líder**), respaldo automático pre-migración y respaldos cifrados con **XChaCha20-Poly1305** (DPAPI o passphrase Argon2id).
- **Exactitud monetaria e impositiva**: todo importe se opera en `Centavos(i64)`, `Milesimas(i64)` y `PuntosBase(u32)` (`1050 = 10,5% IVA`) con cálculo intermedio `i128` y redondeo *half-up*, validado contra vectores compartidos (`fixtures/vectores_paridad.json`).
- **Ergonomía de mostrador**: asistente inicial de 3 pasos (rubro, datos mínimos y ancho de ticket), arranque directo en **Vender**, temas **Papel**/**Obsidiana**, paletas **Lino**/**Lino Noche** y **ArgenPOS Esmeralda**/**ArgenPOS Esmeralda Noche** (**Emerald Ledger v2**), **densidad** (`comoda`/`compacta`), **tamaño de texto** (`normal`/`grande`/`extra`), toasts SSOT en 6 posiciones configurables, alertas persistentes con snooze (`1h`/`hoy`/`24h`/`7d`/`indefinido`) en la topbar, `AvisoEnLinea` reutilizable, tarjetas uniformes, filtros colapsables flotantes, `Confirmar venta (F12)` sobre el fold (`1366×768` y `1024×768`), pestañas móviles `Catálogo`/`Ticket` en `390×844` y CRUDs modulares en `<Drawer>`.
- **Pistola USB HID v2 y Escáner Móvil por QR**: cola FIFO async, limpieza automática en inputs `data-scanner-ok`, mapeo `ev.code` para teclados `es-AR`, GS1-128, QR fiscal/interno (`MST-PRES:`, `MST-VTA:`), calibrador en vivo y servidor LAN opt-in pure-Rust con **Vía A** (HTTPS ECDSA P-256 + SAS 4 dígitos), **Vía B** (bootstrap/redirección HTTP con huella SHA-256 visible, sin API autenticada ni CA sin token), aviso de `60 s` en topbar, conteo rápido `sumar`/`fijar` con preview `actual → nuevo (delta)` y apagado limpio al cerrar sesión o restaurar respaldos.
- **Seguridad nativa**: **Argon2id**, sesiones **CSPRNG** (SHA-256), token single-use de supervisor (aislado por actor), matriz de 25 permisos, **DPAPI `CurrentUser`** en Windows (sin fallback en texto plano fuera de Windows), `logging.rs` con scrubbing de secretos, `unsafe_code = "forbid"` y `clippy::unwrap_used` / `expect_used` / `panic` denegados (incluyendo tests).
- **Base argentina**: CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13/EAN-8 GS1, balanzas EAN-13 (`20–29`), billetes ARS en arqueo, comprobante X RG 1415, RG 5700/2025 (`$10.000.000` CF sin identificar), RG 5616 (`CondicionIVAReceptorId`) y RG 5614 (Ley 27.743 Transparencia Fiscal).
- **Gates automatizados (`v0.9.1`, incluye pulido UX/accesibilidad)**: **`171/171`** tests Rust (`--locked`), **`333/333`** tests Vitest (`49/49` archivos, cobertura **76,48 % Lines / 74,03 % Stmts / 69,17 % Branch / 70,26 % Funcs**), **`34/34`** tests Playwright E2E + **`axe-core`** (WCAG 2.2 AA+, 6 combinaciones `tema × paleta`, viewport **`960×640`**, `0` `waitForTimeout`, `0` violaciones críticas/serias), **`149/149`** comandos IPC (`4` eventos) documentados y verificados con `fixtures/contratos.json`, **`70/70`** FKs con índice líder (`0` sin índice), `scripts/verificar-ui.mjs` (`127` archivos en `src/`, colores nombrados + allowlist `style={{}}`), `0` vulnerabilidades en `pnpm audit --audit-level=high`, `vite build` sin warnings `> 500 kB` y `0` errores de TypeScript (`src/` + `tests/e2e/`), ESLint y Clippy, y **`0` archivos `> 1.000 LOC`** en `src/` y `src-tauri/src/`.

---

## Estado real por módulo

| Módulo | Estado en código | Qué incluye hoy y verificación |
| --- | :---: | --- |
| **Fundación y datos** | Completo | Tauri v2 (`unsafe_code = "forbid"`), SQLite WAL (`rusqlite 0.44.0` / SQLite `3.55.0`), migraciones `001–018` (`59` tablas, `70/70` FKs con índice líder, `ON DELETE RESTRICT` en tablas históricas), respaldo automático pre-migración y respaldos cifrados XChaCha20-Poly1305, `mostrador.lock`, `logging.rs`, migrador Blood v1–v7, actualizador directo firmado minisign con progreso en vivo + `TabActualizaciones` con Markdown inline seguro, y CI/CD con Playwright (`if: failure()`), `cargo-audit@0.23.0` y cobertura. |
| **Auditoría Integral (`v0.9.0`)** | Completo | `A1–A5`, `M1–M17`, Baja/Higiene, migración `018`, paleta **Emerald Ledger v2** en claro/oscuro, partición total de monolitos (`0` archivos `> 1.000 LOC`), render inline de `**negrita**`/`` `código` `` en novedades y changelog; `171/171` Rust, `333/333` Vitest y `32/32` E2E. |
| **Pulido UX y accesibilidad (`v0.9.1`)** | Completo | Virtualización POS estable (`scroll` sin saltos, filas absolutas), grilla hasta 8 columnas sin hueco al colapsar sidebar, foco de `2px` interno en controles, espaciado uniforme y modal LAN alineado, avisos de etiquetas por toasts, impresión A4 sin página en blanco (PDF verificado), escala tipográfica **Normal/Grande/XL** persistida y logo adaptativo por tema/paleta; `34/34` E2E. |
| **Seguridad y RBAC** | Completo | Argon2id, sesiones revocables, rate-limiting aislado en `autorizar_supervisor`, token single-use de supervisor sin bypass entre `pos.discount` y `pos.price_override`, 25 permisos, Ley 25.326 restringida (`audit.view` / `config.manage`), costos protegidos (`Option<i64>`), cierre ciego real y DPAPI `CurrentUser`. |
| **Core transaccional (POS)** | Completo | Asistente inicial de 3 pasos y arranque directo en Vender, atajos `Ctrl+K`, `Ctrl+L`, `?`, `Escape`, `F2`, `F4`, `F6`, `F8`, `F9`, `F10` (reimprimir último comprobante) y `F12` (pausados ante `<dialog open>`), tarjetas uniformes con stock inline, `Vaciar`, `Nota`, `paso_milli` real, cantidad inline editable, recálculo en vivo de lista de precios, lock anti doble cobro, validación `faltanteMulti`/`excedenteMulti`, presupuestos reales con `Ver`/Imprimir/`+ Nuevo` y estado `cerrado`, Drawers en Ventas/Clientes/Compras. |
| **Catálogo, balanzas, CSV e imágenes** | Completo | 5 monolitos descompuestos en submódulos `< 490 LOC` y todos los módulos restantes (JSX/Rust/CSS) en archivos `< 1.000 LOC`, `<Drawer>` de producto con los 11 campos antes ocultos, buscador server-side en Compras (sin tope de 200), FTS5 sanitizado, SKU automático (5 modos), WebP local sin EXIF (límites pre-decode en Fase 16), variantes/lotes FEFO/series/combos/listas/promos, balanzas EAN-13 y CSV (`es-AR`, anti *formula injection*). |
| **Pistola HID v2 y Escáner Móvil QR** | Código listo *(prueba física pendiente)* | `escanerHid.ts` v2 (cola FIFO, limpieza `data-scanner-ok`, mapa US `ev.code`, GS1-128, QR interno/ARCA, calibrador) y servidor LAN pure-Rust (`axum`/`rustls`/`rcgen`/`rxing`): Vía A HTTPS `48731` (`.crt`/`.mobileconfig`, `#TOKEN`, SAS 4 dígitos), Vía B HTTP `48732` (bootstrap/redirección con huella SHA-256 y sin API/CA abiertas), 4 modos con RBAC mínimo y borradores idempotentes `conteos_moviles`. |
| **Impresión, UX y P&L** | Código listo *(USB físico pendiente)* | Temas **Papel** / **Obsidiana**, `PopoverAlertas` en topbar, `ModalComprobante` flex con footer siempre visible, `SeccionRespaldos` y `FormularioImpresora` SSOT, comprobantes `X`/`A`/`B`/`C` en `58/80/A4` (`@page`), ESC/POS TCP 9100 + `winspool.drv` RAW, etiquetas JSX (`EAN-13`/`Code 128B`), QR SVG local (`qrcode`), P&L ABC y backups `.sqlite.gz` + `.imagenes.zip`. |
| **ARCA/AFIP y cobros digitales** | Implementado *(validación externa pendiente)* | Comandos de red `async` + `spawn_blocking` (nunca retienen `Mutex<Connection>`), WSAA CMS/PKCS#7, WSFEv1 (RG 5700/5616/5614, `AlicIva`, `CbtesAsoc`, `FECompConsultar` idempotente en Fase 16), QR fiscal v1 `arca.gob.ar` (sin fallback QR falso), EMVCo `ar.com.coelsa` y Mercado Pago Orders/Point con `TransporteMock`. |

---

## Arquitectura

```mermaid
flowchart LR
    UI["Frontend React 19 (lazy)\nTypeScript estricto + Vite + ui/"] --> IPC["Comandos IPC Tauri v2\n(149 comandos · RBAC por permiso)"]
    IPC --> DOM["Módulos Rust de Dominio\ncore · seguridad · transacciones · catalogo\nimpresion · reportes · arca · escaner"]
    DOM --> DB[("SQLite WAL + FTS5\n...\\Mostrador\\Mostrador\\data\\mostrador.db")]
    DOM --> SEC["DPAPI CurrentUser\nClave ARCA · TA · Token MP"]
    DOM --> PRT["Térmica ESC/POS PC858\nwinspool.drv RAW / TCP 9100"]
    DOM --> LAN["Escáner Móvil LAN (opt-in)\nHTTPS 48731 / HTTP 48732 (rxing)"]
    DOM --> ARCA["ARCA WSAA / WSFEv1 (async)\nTLS rustls + quick-xml"]
    DOM --> MP["Mercado Pago Orders / Point (async)\nHTTPS rustls + QR local"]
    IPC --> UPD["Actualizador Firmado\nminisign + latest.json"]
```

*(El prototipo histórico Blood no reside en `main`; se conserva en el tag anotado `archive/blood-prototype`.)*

---

## Instalación rápida (usuarios en Windows)

1. Descargá el instalador firmado `Mostrador_<versión>_x64-setup.exe` desde [Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutá el instalador (modo usuario actual, no requiere permisos de administrador).
3. Al abrir **Mostrador**:
   - La base de datos se crea en **`%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db`**.
   - Los respaldos `.sqlite.gz` y `.imagenes.zip` se guardan en **`%LOCALAPPDATA%\Mostrador\Mostrador\data\respaldos\`**.
   - La CA local opcional del escáner móvil se guarda en **`%LOCALAPPDATA%\Mostrador\Mostrador\data\escaner_tls\`** (solo si encendés el servidor LAN).
   - Los secretos (clave privada ARCA, TA y token de Mercado Pago) se cifran con **DPAPI `CurrentUser`** en el equipo.
4. Consultá la [Guía de Usuario](docs/GUIA_USUARIO.md) para puesta en marcha, calibración de escáneres, ARCA y operación diaria.

---

## Desarrollo local y verificación

### Requisitos
- **Node.js** `>= 22.22.2` (`engines` en `package.json` y workflows; exigido por `jsdom 31.3.0`) y **pnpm** `11.x`
- **Rust** `>= 1.89` (`rust-version` en `src-tauri/Cargo.toml`, con `rustfmt`, `clippy` y, recomendado, `cargo-audit`)
- **Python 3** *(opcional, solo para regenerar iconos desde el SVG maestro)*

### Comandos principales
```powershell
pnpm install                   # Instala dependencias frontend
pnpm dev                       # Servidor Vite (modo vista previa)
pnpm exec tauri dev            # App de escritorio completa (Tauri v2 + Rust)
pnpm exec tauri build          # Compila binario release + instalador Windows NSIS

pnpm docs:generar              # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar            # Verifica sincronización de docs, comandos y versiones
node scripts/verificar-ui.mjs  # Gate estático de tokens, colores, popups, XSS y copy humano
node scripts/verificar-ipc.mjs # Gate estático de contrato IPC (claves camelCase)
pnpm test:coverage             # Vitest + umbrales de cobertura V8
pnpm exec playwright test      # E2E visual, responsive, @media print y axe-core
pnpm audit --audit-level=high
cargo audit --file src-tauri/Cargo.lock   # si tenés cargo-audit instalado
pnpm verificar:todo            # Suite integral (typecheck, lint, coverage, build, docs, UI/IPC, E2E, fmt, clippy, cargo test)
```

---

## Documentación

| Documento | Contenido |
| --- | --- |
| [docs/GUIA_USUARIO.md](docs/GUIA_USUARIO.md) | Manual práctico: operación diaria, POS, presupuestos, Drawers, pistola USB, escáner QR móvil, ARCA y cobros. |
| [PRODUCT.md](PRODUCT.md) | Visión, los 19 mandatos de producto, perfiles multirubro y estado honesto actual. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Arquitectura por capas, concurrencia sin lock en red, migraciones `001–018`, escáner LAN y clientes reales. |
| [DESIGN.md](DESIGN.md) | Sistema *Operate*, tokens Papel/Obsidiana, `PopoverAlertas`, `Drawer`, POS compacto y gates visuales/WCAG. |
| [SECURITY.md](SECURITY.md) | Controles activos, modelo de amenaza de escáner LAN, DPAPI, RustCrypto, Ley 25.326 y reporte privado. |
| [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md) | Matriz normativa honesta (`Cumple` / `Parcial` / `Implementado`), incluyendo RG 5700/2025 e ISO 9241-110/210. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Guía de contribución, reglas en español, `cliff.toml` y flujo de Pull Requests. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Código de conducta (Contributor Covenant v2.1). |
| [CHANGELOG.md](CHANGELOG.md) | Historial de cambios versionado (`v0.9.1`, `v0.9.0`, `v0.8.0`, `v0.7.0`, `v0.6.0`, `v0.5.0` y `v0.4.0`). |
| [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) | Tablas, columnas, índices, FKs sin índice líder, duplicaciones SSOT y triggers *(autogenerado)*. |
| [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) | Comandos Tauri IPC (`Sync`/`Async`) y permisos RBAC efectivos *(autogenerado)*. |
| [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) | Flujo de CI/CD, 4 jobs de verificación de `release.yml` (frontend, Rust, seguridad y E2E Playwright), firma minisign, verificación post-release y rollback. |

---

<div align="center">
  <p>Hecho para el comercio minorista argentino · Licencia <a href="LICENSE">MIT</a></p>
</div>
