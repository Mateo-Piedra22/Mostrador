# Arquitectura Técnica — Mostrador (ArgenPOS Lite Local)

## Estructura del repositorio

```text
Mostrador/
├── assets/                       # Isotipo SVG maestro (logo-mostrador.svg)
├── docs/                         # Guía de usuario, matriz normativa, lanzamientos y docs generados
├── fixtures/                     # Fixture Blood v7 y vectores_paridad.json (SSOT Rust/TS)
├── scripts/                      # generar-iconos.py, generar-docs.mjs y verificar-ui.mjs
├── src/                          # Frontend React 19 + TypeScript estricto + Vite (code-splitting lazy)
│   ├── componentes/
│   │   ├── arca/                 # utilidadesArca, TabColaArca, TabTransferenciasMp, TabCobrosHistorial
│   │   ├── catalogo/             # DrawerProducto, TabProductos, TabAuxiliares, TabAumentos, TabBalanzasPromos, TabImportacionCsv
│   │   ├── compartidos/          # SeccionRespaldos, FormularioImpresora, ModalEscanerMovil (SSOT)
│   │   ├── comprobantes/         # ComprobanteImprimible, ModalComprobante
│   │   ├── compras/              # DrawerProveedor, FormNuevaCompra
│   │   ├── configuracion/        # TabComercioTicket, TabModulosSku, TabAvanzado, SeccionDiagnostico
│   │   ├── seguridad/            # TabUsuarios, TabRoles, TabAuditoria
│   │   └── ui/                   # PopoverAlertas, Drawer, TablaDatos, FiltrosBar, CodigoQr, DialogoConfirmacion, etc.
│   ├── estilos/                  # tokens.css (Papel/Obsidiana), base.css, ui.css, impresion.css (@page)
│   ├── lib/                      # dinero, validacion, etiquetas, ipc, escanerHid (v2), escaner_movil, arca, transacciones, perfil, sesion
│   └── test-utils/               # Mock IPC para Vitest
├── tests/e2e/                    # Playwright E2E (visual, responsive, break-ui, @media print, axe-core, Fases 12–15)
└── src-tauri/                    # Backend nativo Tauri v2 (Rust edition 2021, MSRV 1.89, unsafe_code = "forbid")
    ├── capabilities/             # Permisos mínimos de ventana
    └── src/
        ├── actualizador/         # Verificación e instalación firmada con checkpoint WAL
        ├── arca/                 # DPAPI secretos, certificados X.509, qr_matriz, transporte, wsaa, wsfe, cobros_digitales, mercadopago
        ├── catalogo/             # Auxiliares, FTS5, productos, variantes/lotes/series, WebP, CSV, balanzas, compras
        ├── comandos/             # 149 comandos #[tauri::command] con RBAC explícito (incl. comandos/escaner.rs)
        ├── core/                 # Dinero exacto (i64/i128), fechas locales AR y validaciones SSOT
        ├── db/                   # SQLite WAL, migraciones 001–018 (59 tablas), perfil_comercio y migrador legacy
        ├── escaner/              # Servidor LAN opt-in (mod.rs, certificados.rs, servidor.rs, servidor_http.rs, consultas.rs, webapp_movil.rs)
        ├── impresion/            # ESC/POS PC858, winspool.drv RAW Unicode, comprobante.rs y etiquetas.rs
        ├── logging.rs            # Registro de errores con scrubbing en `registro_errores` y archivo rotativo
        ├── reportes/             # P&L, ranking ABC, diagnóstico soporte (en_onedrive) y respaldos/restauración .sqlite.gz
        ├── seguridad/            # Argon2id, sesiones CSPRNG, token supervisor single-use, RBAC y auditoría
        └── transacciones/        # Carritos, caja/Reporte Z, clientes (Ley 25.326), ventas, devoluciones y presupuestos
```

> **Prototipo histórico:** `legacy/blood-prototype/` fue retirado de `main` en Fase 6 y se conserva en el tag Git anotado **`archive/blood-prototype`** (`bad3619`).

---

## Concurrencia y separación de I/O de red (`BED-004`)

- `BaseDatos` mantiene `Arc<Mutex<Connection>>` y expone `Clone` para tareas `async` / `tokio::task::spawn_blocking`.
- Los 6 comandos de red de `comandos/arca.rs` (`procesar_cola_arca`, `reintentar_item_arca`, `crear_orden_mercadopago_qr`, `crear_intencion_mercadopago_point`, `consultar_estado_cobro_digital`, `cancelar_cobro_digital`) y el comando `iniciar_servidor_escaner_movil` son **`async`** y siguen el patrón estricto:
  1. **Fase 1 (lock breve):** leer estado / validar permisos / preparar payload en SQLite.
  2. **Fase 2 (sin lock):** ejecutar DPAPI / HTTPS (`reqwest::blocking` con timeouts `15s`/`30s`) o I/O de red LAN (`axum`/`tokio-rustls`).
  3. **Fase 3 (lock breve):** re-adquirir `Mutex<Connection>` solo para persistir resultados y auditoría.
- El worker automático de `cola_arca` en `lib.rs` usa `procesar_cola_arca_sin_lock` para nunca congelar el POS.

---

## Flujo de una venta, presupuestos, devoluciones y emisión digital

```mermaid
flowchart LR
    POS["POS Frontend (React.lazy)\nF1–F12 · HID v2 (FIFO) · Escáner QR LAN"] --> IPC["confirmar_venta\n(exigir_permiso: pos.sell)"]
    IPC --> TX["Transacción SQLite ACID (WAL)"]
    TX --> STK["Descuenta stock + lotes FEFO + series\n+ registra kardex"]
    TX --> PAG["Guarda pagos N-mixtos\n+ ajuste medio + caja"]
    TX --> CTA["Actualiza cta. cte.\nsi hay tramo fiado"]
    TX --> ARCA["Encola en cola_arca\n(worker async fuera de Mutex)"]
    TX --> AUD["Auditoría inmutable\n(actor, rol, entidad)"]
    ARCA --> WSAA["WSAA CMS/PKCS#7 (rsa 0.10)\ncache TA en DPAPI"]
    WSAA --> WSFE["WSFEv1 SOAP (quick-xml + rustls)\nRG 5700 / 5616 / 5614 / QR v1"]
```

- **Presupuestos (`presupuestos.rs`):** `obtener_presupuesto` devuelve `PresupuestoDetalle` completo con `alicuota_iva_bps` por ítem (vía `LEFT JOIN productos + alicuotas_iva`) y `cliente_documento`, `cliente_condicion_iva`, `cliente_direccion`; soporta estados `abierto`, `cerrado` y `convertido`; `guardar_presupuesto` impide usar un token de `pos.discount` para alterar precios (`pos.price_override`, `BED-002`).
- **Caja y Reporte Z (`caja.rs`, `comprobante.rs`):** `TotalPorMedio.cantidad_pagos`, `TotalesTurno.devoluciones_efectivo_centavos` (informativo dentro de `egresos_centavos`, sin doble descuento) y `TurnoCaja.usuario_nombre`.

---

## Aritmética monetaria y paridad SSOT

- **`Centavos(i64)`**: importes monetarios (`$ 1.245,50` → `124550`).
- **`Milesimas(i64)`**: cantidades enteras o fraccionables (`1,500 kg` → `1500`).
- **`PuntosBase(u32)`**: porcentajes y alícuotas (`10,5% IVA` → `1050`, `21%` → `2100`, `100%` → `10000`).
- **Cálculos intermedios en `i128`** con redondeo *half-up* simétrico (incluye ajustes negativos `bps < 0`).
- **Paridad garantizada**: `src-tauri/src/core/{dinero,validacion}.rs` y `src/lib/{dinero,validacion}.ts` comparten vectores en `fixtures/vectores_paridad.json`.

---

## Invariantes financieros (`FIN-01..FIN-09`)

| Código | Garantía verificada |
| --- | --- |
| **`FIN-01`** | Devolución en efectivo registra un único `movimientos_caja(tipo='devolucion')` dentro de turno abierto. |
| **`FIN-02`** | `anular_venta` rechaza ventas con devoluciones previas. |
| **`FIN-03`** | Devoluciones parciales prorratean descuentos, recargos e IVA por alícuota mixta sin `venta_item_id` duplicados. |
| **`FIN-08`** | Anulación de pagos de clientes enlaza por `referencia_id` exacto. |
| **`FIN-09`** | Vigencia de presupuestos sobre timestamps locales AR (`YYYY-MM-DD HH:MM`) sin reapertura de convertidos ni edición de cerrados. |

---

## Persistencia SQLite WAL

- **Ubicación real en Windows**: **`%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db`** (generada por `directories::ProjectDirs::from("ar", "Mostrador", "Mostrador")`, sobrescribible con `MOSTRADOR_DATA_DIR`).
  - Respaldos: `<dir_datos>\respaldos\`
  - CA TLS local del escáner móvil: `<dir_datos>\escaner_tls\`
- **Pragmas**: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`.
- **Dependencia**: `rusqlite 0.44.0` (`libsqlite3-sys 0.41.0`, SQLite bundled `3.55.0`).
- **Migraciones**:
  1. `001_esquema_inicial.sql` — Núcleo multirubro, FTS5, ventas, caja, compras y `cola_arca`.
  2. `002_seguridad_y_sesiones.sql` — Sesiones SHA-256, revocación y auditoría.
  3. `003_catalogo_precios_historial.sql` — `historial_precios` y `balanza_config`.
  4. `004_impresion_y_respaldos.sql` — `impresora_config` y `respaldo_config`.
  5. `005_arca_y_cobros_digitales.sql` — `arca_config`, `arca_tokens_ta` y `cobro_digital_config`.
  6. `006_integridad_y_ley25326.sql` — `autorizaciones_supervisor`, `compras.usuario_id`, `venta_items.variante_id` y columnas de privacidad.
  7. `007_perfil_imagenes_sku_series.sql` — Ampliaciones de `perfil_comercio`, imágenes WebP, SKU configurable y `producto_series`.
  8. `008_arca_y_mercadopago_real.sql` — `cobros_digitales`, columnas de reintento/RG 5616/certificado/Mercado Pago.
  9. `009_escaner_movil.sql` — `conteos_moviles` (borradores idempotentes con `idempotency_key UNIQUE` sin mutar stock vivo hasta `aplicar_conteo_movil`).
  10. `010_indices_y_integridad.sql` — Índices para claves foráneas previas sin índice líder y tabla `venta_item_lotes`.
  11. `011_integridad_idempotencia.sql` — `ventas_idempotencia` (`idempotency_key` + hash canónico) y lease atómico de `cola_arca`.
  12. `012_preferencias_ui.sql` — Preferencias visuales por defecto en `perfil_comercio` (con `WHERE` guard anti-WAL).
  13. `013_integridad_operativa.sql` — Tabla `registro_errores` e índice parcial único de turno abierto por caja física.
  14. `014_alertas_descartadas.sql` — Persistencia de alertas operativas descartadas/snooze por `(id, clave_entidad)`.
  15. `015_usuario_preferencias.sql` — Preferencias UI aisladas por usuario autenticado (máx. 64 KiB, deep-merge estricto).
  16. `016_snapshot_y_fks.sql` — `venta_items.componentes_snapshot_json` (receta de combos vendidos) y `ON DELETE RESTRICT` en `venta_item_lotes.{producto_id,lote_id}` y `cliente_movimientos.cliente_id`.
17. `017_integridad_restricciones.sql` — `ON DELETE RESTRICT` en `proveedor_movimientos`, `movimientos_stock`, `historial_precios` y `producto_series`; FKs `medio_pago_codigo -> medios_pago(codigo)` con índice líder en `venta_pagos` y `devoluciones`; `CHECK`s de montos, cuotas, estados y `repone_stock`.
18. `018_vinculos_items_series.sql` — `venta_items.serie_id`, `presupuesto_items.{variante_id,serie_id}`, `movimientos_stock.variante_id`, 4 índices líderes, `CHECK`s de `presupuestos.estado`/`cola_arca.estado` y tokenización de colores categóricos (**`59` tablas, `70/70` FKs indexadas, `0` sin índice líder**).

*(Detalle exacto autogenerado en [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md); duplicaciones de configuración conocidas marcadas allí bajo estado SSOT.)*

### SSOT de configuración duplicada (migración 018)

- `perfil_comercio` es la **fuente de verdad** para `condicion_iva`, `ancho_ticket`, `copias_ticket`, `abrir_cajon_efectivo` y `redondeo_comercial_centavos`. Las copias históricas en `impresora_config` (`ancho_mm`, `abrir_cajon_en_efectivo`, `copias`) y `arca_config` (`condicion_iva`) se mantienen por compatibilidad de impresión/fiscal y deben escribirse en la misma operación de guardado; nunca son fuente para cálculos de venta.
- `configuracion.redondeo_pesos` quedó como clave legada de solo lectura para migraciones/importación; el cálculo de ventas usa exclusivamente `perfil_comercio.redondeo_comercial_centavos`.
- Las restricciones `CHECK` de dominio para `presupuestos.estado` (`abierto`/`cerrado`/`convertido`) y `cola_arca.estado` (`pendiente`/`en_proceso`/`emitido`/`error`/`anulado`) se aplican en la migración `018` reconstruyendo ambas tablas con verificación `PRAGMA foreign_key_check`.

---

## Escáner Móvil por QR en LAN (`src-tauri/src/escaner/`)

- **100% opt-in y pure-Rust** (apagado por defecto al abrir Mostrador; apagado limpio con `tokio::sync::watch` al salir o vencer TTL).
- **Crates de Fase 15**: `axum 0.8`, `hyper 1`, `hyper-util 0.1`, `tokio 1`, `tokio-rustls 0.26` (`ring`, `tls12`), `rustls-pki-types 1`, `rcgen 0.14`, `local-ip-address 0.6`, `rxing 0.9` (`qrcode`, `oned`, `datamatrix`).
- **Doble vía**:
  - **Vía A — HTTPS (`48731`)**: CA local ECDSA P-256 + certificado hoja con SAN de IPs privadas RFC1918 + `127.0.0.1` + `localhost` + `mostrador.local`. Sirve `/s` (cámara en vivo con `BarcodeDetector` + fallback automático de imagen en la misma vía), `/cert.crt` (Android) y `/mostrador-ca.mobileconfig` (iOS, XML escapado).
  - **Vía B — HTTP (`48732`)**: solo bootstrap/redirección con huella SHA-256 visible; sin API autenticada ni descarga de CA sin token. La captura nativa `<input type="file" accept="image/*" capture="environment">` y la decodificación QR/EAN-13/Code128/DataMatrix con `rxing` + `image::Limits` corren bajo la vía HTTPS y el bootstrap explícito.
- **4 modos operativos con RBAC mínimo**: `pos_venta` (emite evento Tauri `escaner-movil://lectura`), `consulta_precio` (solo nombre/SKU/precio/stock, cero costos ni PII), `conteo_rapido` (tabla `conteos_moviles` idempotente; aplicar stock exige `catalog.edit`) y `alta_catalogo` (código + foto WebP validada `<= 3 MB`).
- **Integración con UI**: `src/lib/escaner_movil.ts` (12 comandos IPC) y `ModalEscanerMovil.tsx` (QR Vía A/B, dispositivos con código SAS 4 dígitos, borradores de conteo, guía de firewall `Private` y calibrador HID v2).

---

## Integración ARCA y Cobros Digitales (Rust puro, cero OpenSSL C)

- **Crates**: `reqwest 0.13` (`rustls-no-provider`, `blocking`, `json`), `rustls 0.23` (`ring`, `tls12`), `quick-xml 0.42`, `qrcode 0.15`, `cms 0.3.0-rc.2` *(firmado encapsulado en `firmar_tra_cms_der`)*, `rsa 0.10`, `x509-cert 0.3`, `der 0.8`, `pkcs8 0.11`, `spki 0.8`, `const-oid 0.10`, `signature 3`, `sha2 0.11` (`sha2_11`).
- **Secretos (`arca/secretos.rs`)**: cifrado **DPAPI `CurrentUser`** en Windows para `arca_privada.key`, `arca_ta_token_*`, `arca_ta_sign_*` y `mp_access_token`. En SQLite solo figura `'dpapi'`.
- **Transporte inyectable (`arca/transporte.rs`)**: `TransporteReqwest` (solo `https://`, timeouts `15s`/`30s`) y `TransporteMock` en `#[cfg(test)]`.
- **WSAA / WSFEv1 (`arca/wsaa.rs`, `arca/wsfe.rs`)**: firma CMS/PKCS#7 SHA-256 + RSA, cache TA, `FECompUltimoAutorizado`, `FEParamGetCondicionIvaReceptor`, `FECAESolicitar`, backoff (`1m/5m/15m/1h/6h`), QR fiscal v1 (`arca.gob.ar/fe/qr/`). Fase 16 corrige doble `OCTET STRING` DER (`BED-003`), agrega `FECompConsultar` idempotente (`BED-005`), NC con `AlicIva` real (`BED-006`/`BED-014`), cuadratura exacta `ImpTotal` (`BED-015`), rechazo explícito de condición IVA inválida (`BED-016`) y tope RG 5700/2025 `$10.000.000` (`BED-017`).
- **QR local y cobros**: `{ size, rects }` generado localmente con `qrcode`; Transferencias 3.0 EMVCo (`ar.com.coelsa`, CRC-16/CCITT-FALSE); Mercado Pago Orders QR y Point con polling y cancelación.

---

## Frontend modular y code-splitting

- **Descomposición (Fase 14 + v0.9.0)**: los 5 monolitos principales quedaron debajo de `490 LOC` (`PanelCatalogo`: `487`, `PanelCompras`: `480`, `PanelArcaCobros`: `462`, `PanelSeguridad`: `390`, `PanelConfiguracionComercio`: `345`), y en `v0.9.0` se particionaron `PanelPos`, `DrawerProducto`, `App`, `ModalEscanerMovil`, `PanelVentas` y los módulos Rust/CSS extensos. **Ningún archivo de `src/` ni `src-tauri/src/` supera `1.000 LOC`.**
- **Carga diferida y chunks**: `React.lazy` + `<Suspense fallback={<Skeleton />}>` para paneles secundarios y `manualChunks` (`vendor-react`, `vendor-ui`, `vendor-tauri`, `vendor`); `vite build` compila sin warnings `> 500 kB` (`index-*.js` ~`226 kB`, `vendor-react` ~`219 kB`).

Referencia autogenerada: [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) y [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md).
