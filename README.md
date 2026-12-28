<div align="center">
  <img src="assets/logo-mostrador.svg" width="88" height="88" alt="Logo Mostrador" />
  <h1>Mostrador — ArgenPOS Lite Local</h1>
  <p>
    <strong>Sistema de punto de venta (POS) y gestión comercial local-first para comercios minoristas de Argentina.</strong>
  </p>
  <p>
    Offline, con aritmética exacta en enteros, arquitectura multirubro real, impresión térmica Windows RAW / ESC-POS, accesibilidad WCAG 2.2 AA+ e integración real preparada para ARCA (ex-AFIP), Transferencias 3.0 y Mercado Pago.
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
    <img src="https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white" alt="Rust 2021" />
    <img src="https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-003B57?logo=sqlite&logoColor=white" alt="SQLite WAL + FTS5" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0F172A" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  </p>
</div>

> **Estado honesto rumbo a `v0.5.0` (Fases 6–10 completadas en código y pruebas automatizadas):** Mostrador implementa en código la totalidad de los módulos operativos locales, seguridad endurecida, pruebas automatizadas unitarias/E2E/`axe-core` y los clientes reales en Rust puro para **ARCA WSAA/WSFEv1 (RG 5616 / RG 5614 / QR v1 `arca.gob.ar`)**, **QR Transferencias 3.0 EMVCo (`ar.com.coelsa`)** y **Mercado Pago Orders/Point**.
>
> **Validaciones externas/físicas pendientes por cada comercio (no ejecutadas en CI ni en este entorno):**
> - Emisión en vivo con **certificado `.crt`/`.key` real de homologación o producción ARCA**.
> - Cobros en vivo con **credenciales sandbox/producción de Mercado Pago** (token guardado vía DPAPI).
> - Escaneo y pago real con **billetera digital sobre Transferencias 3.0**.
> - Prueba física con **impresora térmica USB Windows (`winspool.drv`)** y cajón de dinero `ESC p`.
> - **Firma Authenticode** opcional para el instalador Windows (adicional a la firma minisign del actualizador).

---

## Por qué Mostrador

- **Local-first**: opera sin Internet sobre **SQLite WAL + FTS5** en `%LOCALAPPDATA%\Mostrador` (fuera de carpetas sincronizadas como OneDrive), con esquema en **versión 8**.
- **Exactitud monetaria e impositiva**: todo importe se opera en `Centavos(i64)`, `Milesimas(i64)` y `PuntosBase(u32)` (`1050 = 10,5% IVA`) con cálculo intermedio `i128` y redondeo *half-up*, validado contra vectores compartidos (`fixtures/vectores_paridad.json`).
- **Seguridad nativa**: **Argon2id**, sesiones **CSPRNG** (hash SHA-256), token single-use de supervisor (`BE-04`), matriz de 25 permisos en backend y frontend, secretos en reposo cifrados con **DPAPI `CurrentUser`** en Windows y `unsafe_code = "forbid"`.
- **Base argentina**: CUIT Módulo 11, CBU/CVU doble DV BCRA, EAN-13/EAN-8 GS1, balanzas EAN-13 (`20–29`), billetes ARS en arqueo, comprobante X RG 1415, RG 5616 (`CondicionIVAReceptorId`) y RG 5614 (Transparencia Fiscal).
- **Calidad verificada**: `54/54` tests Rust (`--locked`), `56/56` tests Vitest (`15/15` archivos con umbrales de cobertura), `6/6` tests Playwright E2E con **`axe-core`** (WCAG 2.2 AA+, `0` violaciones críticas/serias), gate estático `scripts/verificar-ui.mjs` y `0` warnings de chunks `> 500 kB` en Vite.

---

## Estado real por módulo (`v0.5.0`)

| Módulo | Estado en código | Qué incluye hoy y verificación |
| --- | :---: | --- |
| **Fundación y datos** | Completo | Tauri v2 (`unsafe_code = "forbid"`), SQLite WAL (`rusqlite 0.44.0` / SQLite `3.55.0`), migraciones idempotentes `001–008`, migrador Blood v1–v7, actualizador firmado minisign y CI/CD endurecido (Node 24 + SHAs + audits bloqueantes). |
| **Seguridad y RBAC** | Completo | Argon2id, sesiones revocables, rate-limiting, token single-use de supervisor, 25 permisos en Rust y UI, costos protegidos (`Option<i64>`), cierre ciego real, DPAPI `CurrentUser` y exportación de diagnóstico sin secretos. |
| **Core transaccional (POS)** | Completo | Arranque directo en Vender, atajos `F1–F12`, carrito/esperas persistidos, pagos N-mixtos con ajuste por medio en vivo, devoluciones parciales prorrateadas (`FIN-01..FIN-03`), caja billetes ARS con Reporte Z, cta. cte. (`FIN-08`), presupuestos (`FIN-09`) y escáner HID serial con beep Web Audio. |
| **Catálogo, balanzas, CSV e imágenes** | Completo | FTS5 sanitizado + paginación, tabla virtualizada, SKU automático (5 modos), imágenes **WebP** locales sin EXIF, variantes/lotes FEFO/series/combos/listas/promos conectados a ventas, balanzas EAN-13, compras multi-ítem e import/export CSV (`es-AR`, UTF-8 BOM + `;`). |
| **Impresión, UX y P&L** | Completo *(USB físico pendiente)* | Temas **Papel** / **Obsidiana**, `ui/` accesible + `Sonner` + `Ctrl+K` + drawer móvil, comprobantes `X`/`A`/`B`/`C` en `58/80/A4` con `@page`, ESC/POS TCP 9100 + `winspool.drv` RAW Unicode, etiquetas JSX (`EAN-13`/`Code 128B`), QR SVG declarativo local (`qrcode`), P&L ABC y scheduler/restauración atómica `.sqlite.gz`. |
| **ARCA/AFIP y cobros digitales** | Implementado *(validación externa pendiente)* | RustCrypto pure-Rust (`cms`, `rsa 0.10.0`, `x509-cert`), WSAA CMS/PKCS#7 + cache TA cifrado, WSFEv1 (`FECompUltimoAutorizado`, `FEParamGetCondicionIvaReceptor`, `FECAESolicitar`, RG 5616/5614, `AlicIva`, `CbtesAsoc`, backoff `1m–6h`), QR fiscal v1 `arca.gob.ar`, EMVCo `ar.com.coelsa` y Mercado Pago Orders/Point verificados con `TransporteMock` (cero CAE ficticio). |

---

## Arquitectura

```mermaid
flowchart LR
    UI["Frontend React 19 (code-splitting lazy)\nTypeScript estricto + Vite + ui/"] --> IPC["Comandos IPC Tauri v2\n(Autorización RBAC por permiso)"]
    IPC --> DOM["Módulos Rust de Dominio\ncore · seguridad · transacciones\ncatalogo · impresion · reportes · arca"]
    DOM --> DB[("SQLite WAL + FTS5 (v8)\n%LOCALAPPDATA%\\Mostrador")]
    DOM --> SEC["DPAPI CurrentUser\nClave ARCA · TA · Token MP"]
    DOM --> PRT["Térmica ESC/POS PC858\nwinspool.drv RAW / TCP 9100"]
    DOM --> ARCA["ARCA WSAA / WSFEv1\nTLS rustls + quick-xml"]
    DOM --> MP["Mercado Pago Orders / Point\nHTTPS rustls + QR local"]
    IPC --> UPD["Actualizador Firmado\nminisign + latest.json"]
```

*(El prototipo histórico Blood no reside en `main`; se conserva en el tag anotado `archive/blood-prototype`.)*

---

## Instalación rápida (usuarios en Windows)

1. Descargá el instalador firmado `Mostrador_<versión>_x64-setup.exe` desde [Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutá el instalador (modo usuario actual, no requiere permisos de administrador).
3. Al abrir **Mostrador**:
   - La base de datos se crea en `%LOCALAPPDATA%\Mostrador\mostrador.sqlite`.
   - Los respaldos `.sqlite.gz` se guardan en `%LOCALAPPDATA%\Mostrador\respaldos\`.
   - Los secretos (clave privada ARCA, TA y token de Mercado Pago) se cifran con **DPAPI `CurrentUser`** en el equipo.
4. Consultá la [Guía de Usuario](docs/GUIA_USUARIO.md) para puesta en marcha, credenciales reales de ARCA/Mercado Pago y operación diaria.

---

## Desarrollo local y verificación

### Requisitos
- **Node.js** `>= 22` (`engines` en `package.json`; `jsdom 31.x` requiere `>= 22.22.2`, `>= 24.15.0` o `>= 26.0.0`) y **pnpm** `11.x`
- **Rust** `>= 1.89` (exigido por `rusqlite 0.44.0`, con `rustfmt`, `clippy` y, recomendado, `cargo-audit`)
- **Python 3** *(opcional, solo para regenerar iconos desde el SVG maestro)*

### Comandos principales
```powershell
pnpm install              # Instala dependencias frontend
pnpm dev                  # Servidor Vite (modo vista previa)
pnpm exec tauri dev       # App de escritorio completa (Tauri v2 + Rust)
pnpm exec tauri build     # Compila binario release + instalador Windows NSIS

pnpm docs:generar         # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar       # Verifica sincronización de docs, comandos y versiones
node scripts/verificar-ui.mjs  # Gate estático de tokens, tablas, XSS y copy humano
pnpm test:coverage        # Vitest + umbrales de cobertura V8
pnpm exec playwright test # E2E visual, responsive, @media print y axe-core
pnpm audit --audit-level=high
pnpm verificar:todo       # Suite integral de verificación
```

---

## Documentación

| Documento | Contenido |
| --- | --- |
| [docs/GUIA_USUARIO.md](docs/GUIA_USUARIO.md) | Manual práctico de instalación, operación diaria, ARCA y cobros digitales. |
| [PRODUCT.md](PRODUCT.md) | Visión, los 19 mandatos de producto, perfiles multirubro y estado real `v0.5.0`. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Arquitectura por capas, migraciones `001–008`, invariantes `FIN-*` y clientes reales. |
| [DESIGN.md](DESIGN.md) | Sistema *Operate*, tokens Papel/Obsidiana, biblioteca `ui/`, `Sonner`, `axe-core` y `verificar-ui.mjs`. |
| [SECURITY.md](SECURITY.md) | Controles activos, DPAPI, RustCrypto, `cargo audit` y reporte de vulnerabilidades. |
| [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md) | Matriz normativa SSOT, IRAM/ISO, OWASP, WCAG 2.2 AA+, ARCA y leyes AR. |
| [tasks/plan.md](tasks/plan.md) | Plan maestro Fases 0–10 y checklist de validación externa/física. |
| [tasks/todo.md](tasks/todo.md) | Checklist operativo con criterios binarios de aceptación. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Guía de contribución, convenciones en español y flujo de Pull Requests. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Código de conducta (Contributor Covenant v2.1). |
| [CHANGELOG.md](CHANGELOG.md) | Historial de cambios versionado (`git-cliff`). |
| [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) | Tablas, columnas, índices y triggers *(autogenerado)*. |
| [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) | Comandos Tauri IPC y permisos RBAC *(autogenerado)*. |
| [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) | Publicación segura de releases firmados y actualizador automático. |

---

<div align="center">
  <p>Hecho para el comercio minorista argentino · Licencia <a href="LICENSE">MIT</a></p>
</div>
