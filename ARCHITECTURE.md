# Arquitectura Técnica — Mostrador (ArgenPOS Lite Local)

## Estructura del repositorio

```text
Mostrador/
├── assets/                   # Isotipo SVG maestro (logo-mostrador.svg)
├── docs/                     # Guía de usuario, matriz normativa, lanzamientos y docs generados
├── fixtures/                 # Fixture Blood v7 y vectores_paridad.json (SSOT Rust/TS)
├── scripts/                  # generar-iconos.py, generar-docs.mjs y verificar-ui.mjs
├── src/                      # Frontend React 19 + TypeScript estricto + Vite (code-splitting lazy)
│   ├── componentes/          # Paneles operativos (lazy), comprobantes/ y biblioteca ui/
│   ├── estilos/              # tokens.css (Papel/Obsidiana), base.css e impresion.css (@page)
│   ├── lib/                  # dinero, validacion, ipc, arca, perfil, sesion, escanerHid
│   └── test-utils/           # Mock IPC para Vitest
├── tests/e2e/                # Playwright E2E (visual, responsive, break-ui, @media print, axe-core)
└── src-tauri/                # Backend nativo Tauri v2 (Rust edition 2021, unsafe_code = "forbid")
    ├── capabilities/         # Permisos mínimos de ventana
    └── src/
        ├── actualizador/     # Verificación e instalación firmada con checkpoint WAL
        ├── arca/             # DPAPI secretos, certificados X.509, qr_matriz, transporte, wsaa, wsfe, cobros_digitales, mercadopago
        ├── catalogo/         # Auxiliares, FTS5, productos, variantes/lotes/series, WebP, CSV, balanzas, compras
        ├── comandos/         # Superficie #[tauri::command] con RBAC por comando
        ├── core/             # Dinero exacto (i64/i128), fechas locales AR y validaciones SSOT
        ├── db/               # SQLite WAL, migraciones 001–008, perfil_comercio y migrador legacy idempotente
        ├── impresion/        # ESC/POS PC858, winspool.drv RAW Unicode, comprobante.rs y etiquetas.rs
        ├── reportes/         # P&L, ranking ABC, diagnóstico soporte y respaldos/restauración .sqlite.gz
        ├── seguridad/        # Argon2id, sesiones CSPRNG, token supervisor single-use, RBAC y auditoría
        └── transacciones/    # Carritos, caja/Reporte Z, clientes (Ley 25.326), ventas, devoluciones y presupuestos
```

> **Prototipo histórico:** `legacy/blood-prototype/` fue retirado de `main` en Fase 6 y se conserva en el tag Git anotado **`archive/blood-prototype`** (`bad3619`).

---

## Flujo de una venta y emisión/cobro digital

```mermaid
flowchart LR
    POS["POS Frontend (React.lazy)\nF1–F12 · Escáner HID serial"] --> IPC["confirmar_venta\n(exigir_permiso: pos.sell)"]
    IPC --> TX["Transacción SQLite ACID (WAL)"]
    TX --> STK["Descuenta stock + lotes FEFO\n+ registra kardex"]
    TX --> PAG["Guarda pagos N-mixtos\n+ ajuste medio + caja"]
    TX --> CTA["Actualiza cta. cte.\nsi hay tramo fiado"]
    TX --> ARCA["Encola en cola_arca\n(worker opcional si emision_automatica)"]
    TX --> AUD["Auditoría inmutable\n(actor, rol, entidad)"]
    ARCA --> WSAA["WSAA CMS/PKCS#7 (rsa 0.10)\ncache TA en DPAPI"]
    WSAA --> WSFE["WSFEv1 SOAP (quick-xml + rustls)\nRG 5616 / 5614 / QR v1"]
```

---

## Aritmética monetaria y paridad SSOT

- **`Centavos(i64)`**: importes monetarios (`$ 1.245,50` → `124550`).
- **`Milesimas(i64)`**: cantidades enteras o fraccionables (`1,500 kg` → `1500`).
- **`PuntosBase(u32)`**: porcentajes y alícuotas (`10,5% IVA` → `1050`, `21%` → `2100`, `100%` → `10000`).
- **Cálculos intermedios en `i128`** con redondeo *half-up* simétrico (incluye ajustes negativos `bps < 0`, ej. `450000 @ -500 → -22500`).
- **Paridad garantizada**: `src-tauri/src/core/{dinero,validacion}.rs` y `src/lib/{dinero,validacion}.ts` comparten vectores en `fixtures/vectores_paridad.json`.

---

## Invariantes financieros (`FIN-01..FIN-09`)

| Código | Garantía verificada |
| --- | --- |
| **`FIN-01`** | Devolución en efectivo registra un único `movimientos_caja(tipo='devolucion')` dentro de turno abierto. |
| **`FIN-02`** | `anular_venta` rechaza ventas con devoluciones previas. |
| **`FIN-03`** | Devoluciones parciales prorratean descuentos, recargos e IVA por alícuota mixta sin `venta_item_id` duplicados. |
| **`FIN-08`** | Anulación de pagos de clientes enlaza por `referencia_id` exacto. |
| **`FIN-09`** | Vigencia de presupuestos sobre timestamps locales AR (`YYYY-MM-DD HH:MM`) sin reapertura de convertidos. |

---

## Persistencia SQLite WAL (esquema v8)

- **Ubicación**: `%LOCALAPPDATA%\Mostrador\mostrador.sqlite` (sobrescribible con `MOSTRADOR_DATA_DIR`).
- **Pragmas**: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`.
- **Dependencia**: `rusqlite 0.44.0` (`libsqlite3-sys 0.41.0`, SQLite bundled `3.55.0`).
- **Migraciones `001–008`**:
  1. `001_esquema_inicial.sql` — Núcleo multirubro, FTS5, ventas, caja, compras y `cola_arca`.
  2. `002_seguridad_y_sesiones.sql` — Sesiones SHA-256, revocación y auditoría.
  3. `003_catalogo_precios_historial.sql` — `historial_precios` y `balanza_config`.
  4. `004_impresion_y_respaldos.sql` — `impresora_config` y `respaldo_config`.
  5. `005_arca_y_cobros_digitales.sql` — `arca_config`, `arca_tokens_ta` y `cobro_digital_config`.
  6. `006` / `007` — Ampliaciones de `perfil_comercio`, `producto_series`, SKU configurable, respaldo automático y seguridad/dominio. *(Ver detalle exacto en [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md).)*
  7. `008_arca_y_mercadopago_real.sql` — Tabla `cobros_digitales` y columnas de reintento/RG 5616/certificado/Mercado Pago en `arca_config`, `cola_arca` y `cobro_digital_config` (sin almacenar tokens ni claves privadas en texto plano).

---

## Integración ARCA y Cobros Digitales (Rust puro, cero OpenSSL C)

- **Crates de Fase 10**: `reqwest 0.13.5` (`rustls-no-provider`, `blocking`, `json`), `rustls 0.23.49` (`ring`, `std`, `tls12`), `quick-xml 0.42.0`, `qrcode 0.15.0`, `cms 0.3.0-rc.2`, `rsa 0.10.0` (cierra `RUSTSEC-2023-0071`), `x509-cert 0.3.2`, `der 0.8.3`, `pkcs8 0.11.0`, `spki 0.8.1`, `const-oid 0.10.3`, `signature 3.0.0`, `sha2 0.11.3` (`sha2_11`).
- **Secretos (`arca/secretos.rs`)**: cifrado **DPAPI `CurrentUser`** en Windows (vía env vars y `CREATE_NO_WINDOW`, sin `unsafe`) para `arca_privada.key`, `arca_ta_token_*`, `arca_ta_sign_*` y `mp_access_token`. En SQLite solo figura el marcador `'dpapi'`.
- **Transporte inyectable (`arca/transporte.rs`)**: `TransporteHttp` con `TransporteReqwest` (solo `https://`, TLS verificado, timeouts `15s`/`30s`) y `TransporteMock` en `#[cfg(test)]`.
- **WSAA / WSFEv1 (`arca/wsaa.rs`, `arca/wsfe.rs`)**: TRA escapado con `quick-xml`, firma CMS/PKCS#7 SHA-256 + RSA (PKCS#8 y PKCS#1), cache TA (margen 5 min) y manejo de `alreadyAuthenticated`, `FECompUltimoAutorizado`, `FEParamGetCondicionIvaReceptor` cacheado, `FECAESolicitar` con `CondicionIVAReceptorId`, `AlicIva[]`, `CbtesAsoc[]`, backoff exponencial (`1m/5m/15m/1h/6h`), QR fiscal v1 (`arca.gob.ar/fe/qr/`) y cero CAE fabricado en homologación o producción.
- **QR local y cobros (`arca/qr_matriz.rs`, `arca/cobros_digitales.rs`, `arca/mercadopago.rs`)**: run-length horizontal `{ size, rects }` generado localmente con `qrcode`; Transferencias 3.0 EMVCo (`ar.com.coelsa`, ASCII sin acentos/`ñ`, CUIT Módulo 11, CBU/CVU 22 dígitos doble DV BCRA, CRC-16/CCITT-FALSE); Mercado Pago Orders QR y Point con polling y cancelación.

---

## Frontend y code-splitting

- **Carga diferida**: `src/App.tsx` usa `React.lazy` + `<Suspense fallback={<Skeleton />}>` para los 10 paneles secundarios (`dist/assets/index-*.js` bajó de `606,23 kB` a **`399,58 kB`** gzip `119,12 kB`, con `0` warnings de chunk `> 500 kB`).
- **Impresión local**: `@page` nombrados en `src/estilos/impresion.css` (`58 mm`, `80 mm`, `A4`) y `<CodigoQr />` SVG declarativo en `ComprobanteImprimible.tsx`.

Referencia autogenerada: [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) y [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md).
