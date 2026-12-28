<div align="center">
  <img src="assets/logo-mostrador.svg" width="88" height="88" alt="Logo Mostrador" />
  <h1>Mostrador — ArgenPOS Lite Local</h1>
  <p>
    <strong>Sistema de punto de venta (POS) y gestión comercial local-first para comercios minoristas de Argentina.</strong>
  </p>
  <p>
    Offline, con aritmética exacta en enteros, arquitectura multirubro en evolución hacia operación profesional completa, impresión térmica ESC/POS y preparación fiscal para ARCA (ex-AFIP).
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

> **Estado honesto de `v0.4.0` (en saneamiento — Fase 6):** Mostrador ya compila, ejecuta operaciones locales con SQLite WAL y cuenta con base de seguridad Argon2id, ventas/caja/clientes/catálogo/compras/reportes e impresión ESC/POS por TCP. Sin embargo, tras la auditoría integral de `v0.4.0`:
> - **ARCA / AFIP:** actualmente es **simulación local de homologación** (`produccion` quedó bloqueada explícitamente en Fase 6). La firma CMS/PKCS#7, WSAA real y WSFEv1 (RG 5616 / RG 5614) llegan en **Fase 10**.
> - **Cobros digitales:** QR EMVCo es preliminar (ajuste COELSA/CUIT/CBU-CVU en Fase 10) y Mercado Pago almacena solo configuración estática (sin API/OAuth/webhooks todavía).
> - **Respaldos:** hoy funcionan las copias **manuales** `.sqlite.gz`; el scheduler automático y la restauración atómica verificada llegan en **Fase 8**.
> - **Multirubro y UX/UI:** los 8 flags de `perfil_comercio` aún se persisten sin adaptar dinámicamente la UI, y el frontend requiere el rediseño operativo, gating RBAC visual y pruebas E2E de **Fases 7–9**. Ver hoja de ruta en [tasks/plan.md](tasks/plan.md).

---

## Por qué Mostrador

- **Local-first**: opera sin Internet sobre **SQLite WAL** en `%LOCALAPPDATA%\Mostrador` (fuera de carpetas sincronizadas como OneDrive).
- **Exactitud monetaria e impositiva en el núcleo**: todo importe se almacena y opera en `Centavos(i64)`, `Milesimas(i64)` y `PuntosBase(u32)` (`1050 = 10,5% IVA`) con cálculo intermedio `i128` y redondeo *half-up*. *(La migración total de inputs en formularios frontend heredados se completa en Fase 7.)*
- **Seguridad nativa**: **Argon2id**, sesiones **CSPRNG** de 256 bits (hash SHA-256 en SQLite), matriz de 25 permisos granulares en backend y auditoría. *(Endurecimiento adicional de bypasses y gating frontend en Fases 7–9.)*
- **Base argentina**: validador CUIT Módulo 11, parser de balanzas EAN-13 (`20–29`), billetes ARS en arqueo y esquema listo para ARCA/AFIP y QR interoperable.
- **Actualizaciones firmadas**: instalador Windows NSIS firmado con **minisign** y verificación de `latest.json` con checkpoint limpio de SQLite WAL antes de reiniciar.

---

## Estado real por módulo (`v0.4.0` + Fase 6)

| Módulo | Estado real | Qué incluye hoy y qué falta |
| --- | :---: | --- |
| **Fundación y datos** | Operativo (con ajustes) | Tauri v2 (`unsafe_code = "forbid"`), SQLite WAL (`rusqlite 0.44.0` / `libsqlite3-sys 0.41.0`, SQLite `3.55.0`), migrador `mostrador.json` (prototipo Blood v1–v7, no idempotente aún), actualizador firmado y CI/CD endurecido en Fase 6. |
| **Seguridad y RBAC** | Parcial | Argon2id, sesiones revocables, rate-limiting, 25 permisos y auditoría en backend. Pendiente: cerrar bypass booleano de supervisor, fugas de costos, gating `tienePermiso` en frontend y escape estricto SVG (Fases 7–9). |
| **Core transaccional (POS)** | Parcial | Carritos/esperas persistidos, pagos N-mixtos, devoluciones prorrateadas (`FIN-01/02/03`), caja por billetes ARS, cta. cte. bidireccional (`FIN-08`) y presupuestos (`FIN-09`). Pendiente: rediseño POS `F1–F12`, combos/listas/promos al vender y corrección de ajuste de medios de pago (Fases 7–8). |
| **Catálogo, balanzas y compras** | Parcial | Categorías, unidades, IVA, listas, productos, historial, aumento masivo, parser EAN-13, USB HID, compras y proveedores. Pendiente: tablas estiladas, editores de variantes/lotes/combos, FTS5 real y virtualización (Fases 7–8). |
| **Impresión, UX y P&L** | Parcial | Temas **Papel** / **Obsidiana**, ESC/POS PC858 (TCP 9100 funcional; Spooler USB Windows nativo `winspool.drv` en Fase 8), etiquetas SVG, P&L y backups manuales `.sqlite.gz`. Pendiente: comprobante X/A/B/C en `58/80/A4`, `@page`, scheduler/restauración, `axe-core` y E2E Playwright (Fases 7–9). |
| **ARCA/AFIP y cobros digitales** | Simulado / preliminar | Resguardo PEM, `cola_arca` y simulación local de homologación (**producción bloqueada** en Fase 6). WSAA/WSFEv1 reales (RG 5616 / RG 5614), QR fiscal con importe exacto, Transferencias 3.0 COELSA y Mercado Pago real en **Fase 10**. |

---

## Arquitectura

```mermaid
flowchart LR
    UI["Frontend React 19\n(TypeScript estricto + Vite)"] --> IPC["Comandos IPC Tauri v2\n(Autorización RBAC por permiso)"]
    IPC --> DOM["Módulos Rust de Dominio\ncore · seguridad · transacciones\ncatalogo · impresion · reportes · arca"]
    DOM --> DB[("SQLite WAL + FTS5\n%LOCALAPPDATA%\\Mostrador")]
    DOM --> PRT["Térmica ESC/POS PC858\nTCP 9100 / Spooler (Fase 8 USB RAW)"]
    DOM --> ARCA["ARCA / AFIP\nCola Outbox (Real en Fase 10)"]
    IPC --> UPD["Actualizador Firmado\nminisign + latest.json"]
```

*(El prototipo histórico Blood ya no reside en `main`; se conserva en el tag anotado `archive/blood-prototype`.)*

---

## Instalación rápida (usuarios en Windows)

1. Descargá el último instalador firmado `Mostrador_<versión>_x64-setup.exe` desde [Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutá el instalador (modo usuario actual, no requiere permisos de administrador).
3. Al abrir **Mostrador**:
   - La base de datos se crea en `%LOCALAPPDATA%\Mostrador\mostrador.sqlite`.
   - Los respaldos `.sqlite.gz` se guardan en `%LOCALAPPDATA%\Mostrador\respaldos\`.
   - Los certificados ARCA (si se cargan) se resguardan en `%LOCALAPPDATA%\Mostrador\certificados\`.
4. Consultá la [Guía de Usuario](docs/GUIA_USUARIO.md) para puesta en marcha y operación diaria.

> **Integridad del instalador**: cada release incluye `SHA256SUMS.txt` y firma criptográfica `.sig` verificada automáticamente por el actualizador.

---

## Desarrollo local y verificación

### Requisitos
- **Node.js** `>= 22` (`engines` en `package.json`; `jsdom 31.x` requiere `>= 22.22.2`, `>= 24.15.0` o `>= 26.0.0`) y **pnpm** `11.x`
- **Rust** `>= 1.89` (exigido por `rusqlite 0.44.0`, con `rustfmt`, `clippy` y, recomendado, `cargo-audit`)
- **Python 3** *(opcional, solo para regenerar iconos desde el SVG maestro)*

### Comandos principales
```powershell
pnpm install              # Instala dependencias frontend (0 CVEs en Fase 6)
pnpm dev                  # Servidor Vite (vista navegador en modo vista previa)
pnpm exec tauri dev       # App de escritorio completa (Tauri v2 + Rust)
pnpm exec tauri build     # Compila binario release + instalador Windows NSIS

pnpm docs:generar         # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar       # Verifica sincronización de docs, comandos y versiones (CI)
pnpm audit --audit-level=high
pnpm verificar:todo       # Ejecuta TS, ESLint, Vitest, Build, Docs, fmt, clippy y cargo test
```

---

## Documentación

| Documento | Contenido |
| --- | --- |
| [docs/GUIA_USUARIO.md](docs/GUIA_USUARIO.md) | Manual práctico honesto de instalación, uso y limitaciones actuales. |
| [PRODUCT.md](PRODUCT.md) | Visión, 19 mandatos de producto, perfiles multirubro y estado real. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Arquitectura por capas, invariantes financieros, SQLite WAL y deuda conocida. |
| [DESIGN.md](DESIGN.md) | Tokens reales de `tokens.css`, contrastes detectados y sistema de diseño objetivo. |
| [SECURITY.md](SECURITY.md) | Controles activos, hallazgos abiertos de auditoría y reporte de vulnerabilidades. |
| [docs/MATRIZ_CUMPLIMIENTO_NORMAS.md](docs/MATRIZ_CUMPLIMIENTO_NORMAS.md) | Matriz retroactiva SSOT, IRAM/ISO, OWASP, WCAG y normativa ARCA/leyes AR. |
| [tasks/plan.md](tasks/plan.md) | Plan maestro Fases 0–5 (historial) y Fases 6–10 (hoja de ruta verificable). |
| [tasks/todo.md](tasks/todo.md) | Checklist operativo con criterios binarios de aceptación. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Guía de contribución, convenciones en español y flujo de Pull Requests. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Código de conducta (Contributor Covenant v2.1). |
| [CHANGELOG.md](CHANGELOG.md) | Historial de cambios versionado (`git-cliff`). |
| [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) | Tablas, columnas (incluidas migraciones), índices y triggers *(autogenerado)*. |
| [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) | Comandos Tauri IPC y permisos RBAC *(autogenerado)*. |
| [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) | Publicación segura de releases firmados y actualizador automático. |

---

<div align="center">
  <p>Hecho para el comercio minorista argentino · Licencia <a href="LICENSE">MIT</a></p>
</div>
