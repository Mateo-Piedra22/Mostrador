<div align="center">
  <img src="assets/logo-mostrador.svg" width="88" height="88" alt="Logo Mostrador" />
  <h1>Mostrador — ArgenPOS Lite Local</h1>
  <p>
    <strong>Sistema de punto de venta (POS) y gestión comercial local-first para comercios minoristas de Argentina.</strong>
  </p>
  <p>
    Rápido, offline, contablemente exacto, adaptable a cualquier rubro y listo para impresión térmica ESC/POS y facturación electrónica ARCA (ex-AFIP).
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

---

## Por qué Mostrador

- **Local-first de verdad**: opera al 100% sin conexión a Internet sobre **SQLite WAL** en `%LOCALAPPDATA%\Mostrador` (fuera de carpetas sincronizadas como OneDrive).
- **Exactitud monetaria e impositiva**: prohibido el uso de flotantes para dinero. Todo se calcula en `Centavos(i64)`, `Milesimas(i64)` y `PuntosBase(u32)` (`1050 = 10,5% IVA`) con intermedios `i128` y redondeo *half-up*.
- **Multirubro 100% adaptable**: 7 perfiles preconfigurados (*General, Kiosco, Almacén/Fiambrería, Indumentaria, Ferretería, Dietética/Farmacia, Electrónica*) con 8 módulos activables en caliente.
- **Seguridad real en mostrador**: **Argon2id**, sesiones **CSPRNG** de 256 bits (solo hash SHA-256 en base), 25 permisos granulares, autorización rápida por PIN de supervisor y auditoría inmutable.
- **Listo para Argentina**: validador CUIT Módulo 11, balanzas EAN-13 (`20–29`), billetes ARS en arqueo de caja, **ARCA/AFIP** (WSAA/WSFEv1 + cola outbox offline + QR oficial) y **QR interoperable EMVCo** (Transferencia 3.0).
- **Actualizaciones firmadas**: instalador Windows NSIS firmado con **minisign** y verificación automática de `latest.json` con checkpoint limpio de SQLite WAL antes de reiniciar.

---

## Capacidades por módulo

| Módulo | Fase | Qué incluye |
| --- | :---: | --- |
| **Fundación y datos** | F0 | Tauri v2 (`unsafe_code = "forbid"`), SQLite WAL + FTS5, migrador `mostrador.json` (prototipo Blood v1–v7), actualizador firmado y CI/CD completo. |
| **Seguridad y RBAC** | F1 | Login con Argon2id, rate-limiting y bloqueo temporal, revocación de sesiones, matriz dinámica de 25 permisos, PIN de supervisor sin cerrar sesión y auditoría. |
| **Core transaccional (POS)** | F2 | Carritos y esperas persistidos en SQLite, pagos N-mixtos con vuelto exacto, devoluciones parciales prorrateadas (`FIN-01`/`02`/`03`), caja con billetes ARS y cierre ciego, cuenta corriente bidireccional (`FIN-08`) y presupuestos con vencimiento real (`FIN-09`). |
| **Catálogo, balanzas y compras** | F3 | Categorías, unidades, alícuotas IVA, listas de precios, multi-código/bulto, variantes, lotes/vencimientos, combos, kardex, aumento masivo con vista previa e historial, parser EAN-13 (`20–29`), interceptor USB HID global en POS, compras multi-ítem y cuenta corriente de proveedores. |
| **Impresión, UX y reportes P&L** | F4 | Temas **Papel** / **Obsidiana** (WCAG 2.2 AA+), responsive + `@media print`, motor **ESC/POS PC858** (58/80 mm, TCP 9100, Windows Print Spooler, cajón `ESC p`, QR nativo), etiquetas SVG **EAN-13 / Code 128B**, reporte **P&L real** con ranking ABC y respaldos `.sqlite.gz` con retención. |
| **ARCA/AFIP y cobros digitales** | F5 | Resguardo PEM fuera del repo, WSAA (TRA XML + cache TA 12 h), WSFEv1 (Factura A/B/C y NC A/B/C automáticas en devoluciones), cola outbox offline `cola_arca`, QR oficial ARCA v1, QR interoperable EMVCo (CRC-16/CCITT-FALSE) y configuración Mercado Pago POS. |

---

## Arquitectura

```mermaid
flowchart LR
    UI["Frontend React 19\n(TypeScript estricto + Vite)"] --> IPC["Comandos IPC Tauri v2\n(Autorización RBAC por permiso)"]
    IPC --> DOM["Módulos Rust de Dominio\ncore · seguridad · transacciones\ncatalogo · impresion · reportes · arca"]
    DOM --> DB[("SQLite WAL + FTS5\n%LOCALAPPDATA%\\Mostrador")]
    DOM --> PRT["Térmica ESC/POS PC858\nTCP 9100 / Spooler Windows"]
    DOM --> ARCA["ARCA / AFIP\nCola Outbox Offline"]
    IPC --> UPD["Actualizador Firmado\nminisign + latest.json"]
```

---

## Instalación rápida (usuarios en Windows)

1. Descargá el último instalador firmado `Mostrador_<versión>_x64-setup.exe` desde [Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutá el instalador (modo usuario actual, no requiere permisos de administrador).
3. Al abrir **Mostrador**:
   - La base de datos se crea en `%LOCALAPPDATA%\Mostrador\mostrador.sqlite`.
   - Los respaldos comprimidos se guardan en `%LOCALAPPDATA%\Mostrador\respaldos\`.
   - Los certificados ARCA (si se cargan) se resguardan en `%LOCALAPPDATA%\Mostrador\certificados\`.
4. Consultá la [Guía de Usuario](docs/GUIA_USUARIO.md) para el paso a paso de configuración y operación diaria.

> **Integridad del instalador**: cada release incluye `SHA256SUMS.txt` y firma criptográfica `.sig` verificada automáticamente por el actualizador.

---

## Desarrollo local y verificación

### Requisitos
- **Node.js** `>= 22` y **pnpm** `11.x`
- **Rust** `>= 1.80` (con `rustfmt` y `clippy`)
- **Python 3** *(opcional, solo para regenerar iconos desde el SVG maestro)*

### Comandos principales
```powershell
pnpm install              # Instala dependencias frontend
pnpm dev                  # Servidor Vite (vista navegador)
pnpm exec tauri dev       # App de escritorio completa (Tauri v2 + Rust)
pnpm exec tauri build     # Compila binario release + instalador Windows NSIS

pnpm docs:generar         # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar       # Verifica sincronización de docs y versiones (CI)
pnpm verificar:todo       # Ejecuta TODOS los checks: TS, ESLint, Vitest, Build, Docs, fmt, clippy y cargo test
```

---

## Documentación

| Documento | Contenido |
| --- | --- |
| [docs/GUIA_USUARIO.md](docs/GUIA_USUARIO.md) | Manual práctico de instalación, puesta en marcha y operación diaria. |
| [PRODUCT.md](PRODUCT.md) | Visión, perfiles multirubro, flujos clave y estado de fases. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Arquitectura por capas, módulos, invariantes financieros y persistencia. |
| [DESIGN.md](DESIGN.md) | Sistema de diseño *Operate*, temas Papel/Obsidiana, responsive y `@media print`. |
| [SECURITY.md](SECURITY.md) | Controles de seguridad, Argon2id, RBAC, resguardo de claves y reportes. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Guía de contribución, convenciones en español y flujo de Pull Requests. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Código de conducta (Contributor Covenant v2.1). |
| [CHANGELOG.md](CHANGELOG.md) | Historial de cambios versionado (`git-cliff`). |
| [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) | Tablas e índices SQLite *(generado automáticamente)*. |
| [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) | Referencia completa de comandos Tauri IPC *(generado automáticamente)*. |
| [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) | Publicación de releases firmados, secretos y actualizador automático. |

---

<div align="center">
  <p>Hecho para el comercio minorista argentino · Licencia <a href="LICENSE">MIT</a></p>
</div>
