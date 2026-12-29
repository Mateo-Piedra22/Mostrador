# Auditoría Integral — Mostrador (`v0.8.0`)

**Fecha:** 2026-12-29 · **Commit auditado:** `9d375cc` (`v0.8.0`, post-remediación F1–F8) · **Tipo:** Auditoría estática *read-only* sobre código real en disco (`src/`, `src-tauri/src/`, `tauri.conf.json`, `capabilities/default.json`, `dist/`, `tests/e2e/`, `scripts/`).

> **Criterio:** no se asumió como cierto ningún claim de `CHANGELOG.md`, `PRODUCT.md`, `ARCHITECTURE.md` ni comentarios de código sin contrastarlo contra las líneas reales. Donde documentación y código divergieron, se reporta lo que ejecuta el código.

---

## 1. Métricas Verificadas

| Métrica | Valor real medido |
| --- | --- |
| Frontend (`src/`) | `153` archivos totales (`107` no-test `39.707` líneas no-vacías + `46` test `12.209` líneas no-vacías) · `51.916 LOC` totales |
| Backend Rust (`src-tauri/src/`) | `89` archivos (`72` `.rs`, `46.345 LOC` incl. `4.741 LOC` en `fase*_tests.rs`) · `44.987 LOC` vía `Measure-Object -Line` |
| Bundle inicial `dist/` (raw / gzip) | **`691,3 KB` raw / `197,1 KB` gz** (`index` `275,9 / 83,1`, `vendor-react` `214,0 / 67,1`, `vendor-ui` `68,2 / 17,2`, `vendor` `47,4 / 14,0`, `vendor-tauri` `1,1 / 0,5`, `index.css` `84,7 / 15,2`) |
| Deps runtime JS | `7` (`@tanstack/react-virtual`, `@tauri-apps/api`, `plugin-process`, `plugin-updater`, `lucide-react`, `react`, `react-dom`, `sonner`) |
| Comandos IPC Tauri | `148` `#[tauri::command]` vs `148` entradas en `generate_handler![]` (`UNREG=0`, `MISSING=0`, `DUP=0`) |
| Esquema SQLite | `17` migraciones (`001`–`017`), `59` tablas (excl. `*_nueva`), `80` índices, `3` triggers FTS5 (`trg_productos_ad/ai/au`) |
| Tests declarados | `157` tests Rust en `32` archivos (`#[ignore]: 0`, `assert!(true): 0`) · `46` archivos Vitest · `3` specs E2E Playwright *(mockeados)* |
| Higiene estática Rust | `#[allow(...)]`: `6` · `let _ =`: `14` (`7` en prod, `0` errores graves silenciados) · `TODO`/`FIXME`/`todo!`/`unimplemented!`: `0` reales · `Command::new`/`thread::sleep`: `8` · `.ok()`/`unwrap_or*`: `256` *(no auditados exhaustivamente)* |
| Higiene estática Frontend | `0` `parseFloat`, `0` `.toFixed(`, `0` `dangerouslySetInnerHTML`, `0` `innerHTML`/`outerHTML`/`document.write`, `0` `eval`/`new Function`, `0` `target="_blank"`, `0` `console.*`, `0` `alert`/`confirm`/`prompt`, `0` `any`, `0` `!.`, `0` `catch {}`, `0` `TODO`/`FIXME`/`HACK`/`XXX`, `0` hex fuera de `tokens.css` |

---

## 2. Fortalezas Verificadas

### Backend Rust, SQLite y Seguridad
- **Hardening de compilación (`src-tauri/Cargo.toml:64-75`):** `unsafe_code = "forbid"`, `clippy::unwrap_used/expect_used/panic/dbg_macro/todo = "deny"`, `panic = "abort"`, `lto = true`, `opt-level = "s"`, `strip = true`.
- **Capabilities y CSP mínimas (`tauri.conf.json`, `capabilities/default.json`):** `core:default` y `updater:default` solo en `main`; CSP `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` (solo `style-src 'unsafe-inline'` residual); updater firmado con minisign.
- **Instancia única y logs (`logging.rs`):** `mostrador.lock`, aviso `en_onedrive`, rotación a `2 MiB`, redacción de PEM/Bearer/JSON/kv y paso de texto fatal por env vars (sin interpolación PowerShell).
- **Aritmética exacta (`core/dinero.rs`, `fixtures/vectores_paridad.json`):** `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)` con cálculo intermedio `i128` y redondeo *half-up* simétrico; `parsear_milesimas` evita corrupción `1000×` (`"1.000"` = `1` unidad).
- **SQLite WAL robusto (`db/mod.rs:156-159, 562-580`, `db/migraciones.rs`):** `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `CACHE_INTEGRIDAD` `10 min`, migraciones atómicas por archivo, rechazo de esquemas más nuevos (`user_version` y `schema_migrations`), `016`/`017` con `foreign_keys = OFF` fuera de tx + `PRAGMA foreign_key_check`.
- **Preferencias aisladas (`db/perfil.rs:968-986`):** `guardar_preferencias_ui` aísla por usuario cuando `seguridad_activa = true`.
- **Transacciones (`transacciones/`):** `confirmar_venta` en `BEGIN IMMEDIATE`, idempotencia SHA-256 ligada a `usuario_id`, validación acumulada de stock entre líneas repetidas + combos, `componentes_snapshot_json`, FEFO `venta_item_lotes`, `encolar_venta_arca` fail-closed dentro de tx; `caja.rs` con `es_arqueo_ciego` fail-closed sin doble descuento de devoluciones (`FIN-01`); `devoluciones.rs` consolida `venta_item_id`, limita reembolso no-fiado, IVA mixto por línea, series explícitas y restauración recursiva de combos (`MAX_PROFUNDIDAD_COMBO = 16`).
- **Catálogo (`catalogo/`):** FTS5 sanitizado, `productos.stock_milli` inmutable al editar (solo vía Kardex), detección de ciclos DFS en combos, `imagenes.rs` con magic bytes (JPEG/PNG/WebP), `image::Limits` pre-decode (`8192×8192`, `64 MiB`), re-encode WebP sin EXIF/GPS/XMP/ICC fuera de Mutex; `importacion_csv.rs` tope `10 MiB` / `10k` líneas, neutraliza formula injection preservando números negativos y respeta `catalog.see_cost`.
- **ARCA & Mercado Pago pure-Rust (`arca/`):** sin OpenSSL C; firma real CMS/PKCS#7 RSA (`wsaa.rs`), `simular_homologacion_local` confinado a `#[cfg(test)]` (`wsfe.rs:2503`); RG 5616 `CondicionIVAReceptorId`, RG 5700/2025 `$10M`, `AlicIva[]` multi-alícuota, lease atómico en `cola_arca` (`proceso_id` + `lease_expira_en`), `FECompConsultar` (`602`/`R` solamente) antes de pedir nuevo número; DPAPI `CurrentUser` por `stdin`/`stdout` con drenado concurrente (timeout `10 s`, sin fallback texto plano fuera de Windows); allowlist HTTPS estricta (`4` hosts ARCA + `api.mercadopago.com`, puerto `443`, `Policy::none()`, `rustls` + `ring`); MP `X-Idempotency-Key` y rechazo de `TEST-` en `produccion`.
- **Escáner móvil LAN (`escaner/`):** bind solo a IP privada RFC1918 (nunca `0.0.0.0`), CA ECDSA P-256 (`pathLen=0`, `NameConstraints` crítica), clave CA con DPAPI en Windows, tokens CSPRNG 256-bit comparados en tiempo constante, `#token` en fragmento URL, aprobación manual SAS 4 dígitos, middleware pre-auth antes de leer body, `MAX_CONEXIONES_TCP=64`, `MAX_TAREAS_BLOCKING=8`, `webapp_movil.rs` sin `innerHTML`/`eval`/`unsafe-inline`.
- **Auth & RBAC (`seguridad/`):** Argon2id (`19 MiB`, `2` iter, `1` lane) ejecutado **fuera** del mutex SQLite con revalidación posterior de lockout/activo/rol/`pin_hash`, dummy Argon2id contra enumeración, `obtener_config_seguridad` fail-closed, sesiones 256-bit SHA-256, token supervisor single-use (`120 s`) ligado a `(cajero_usuario_id, permiso)` con rate-limit aislado `__sup_auth__:{actor_id}:{sup_name}`, anti-escalamiento en `guardar_usuario`/`guardar_rol`.
- **Impresión, P&L, Respaldos y Actualizador:** `winspool.drv` RAW Unicode (`15 s` timeout, drenado concurrente, archivo temp CSPRNG), TCP `9100`/`9101` RFC1918, codepages `19/2/0/16` + ASCII, cajón `ESC p 0 25 250`, QR `GS ( k`, RG 1415 `X` y RG 5614/Ley 27.743 en fiscal `B`; `pnl.rs` con `i128` sin doble conteo de compras; `respaldos.rs` con Backup API en caliente, `integrity_check` + `foreign_key_check`, anti gzip-bomb (`512 MiB`), anti zip-slip (`.webp` only); `actualizador/mod.rs` exige `config.manage`, valida `version_esperada` y aborta si falla `pre_update`.

### Frontend, UX, Performance y A11y
- **Arranque sin FOUC y rápido:** `/tema-init.js` síncrono (`public/tema-init.js:1-72`), `React.lazy` en 10 paneles secundarios (`PanelPos` eager), `Promise.all` de 9 llamadas en `PanelPos.cargarInicial()` (`PanelPos.tsx:390-407`), polling de alertas pausado con tab oculto (`App.tsx:377, 384`), colas FIFO async en `ContextoPerfil.tsx` y `PanelPos.tsx`.
- **Exactitud `BigInt` en cliente:** `src/lib/dinero.ts` (`389 LOC`) y `src/componentes/pos/posCalculos.ts` (`376 LOC`) con pagos N-mixtos, `ajuste_bps` por tramo e IVA prorrateado post-descuento/ajuste.
- **Idempotencia persistente:** `src/lib/transacciones.ts:520-596` calcula SHA-256 canónico (`crypto.subtle.digest`) y reutiliza `idempotency_key` solo ante reintento idéntico.
- **Motor USB HID v2 (`src/lib/escanerHid.ts`, `693 LOC`):** remap US `ev.code` + `CapsLock` + `Dead` keys para teclados `es-AR`, GS1-128 AI `(01)/(10)/(17)` (día `00` = fin de mes + bisiestos), QR `MST-PRES:`/`MST-VTA:`/ARCA, FIFO async, `AudioContext` singleton, `esCodigoHidPlausible` y restauración en inputs `data-scanner-ok="true"`.
- **Top Layer, Tokens y A11y:** `<dialog showModal()>` en todos los modales/drawers, Sonner en `<div popover="manual">` con `MutationObserver`, `pilaCapas` LIFO en `useModalAccesible.ts`, 6 combinaciones `tema × paleta` con `--line >= 3,1:1`, sidebar auto-colapsable en `960–1100px`, `@page` en 5 formatos (`ticket58/80`, `comprobanteA4`, `etiquetasA4`, `reporteA4`), `CodigoQr.tsx` SVG declarativo local, `forced-colors`, `prefers-reduced-motion`, `dvh`, `tabular-nums`.
- **Validaciones AR y gates:** CUIT Módulo 11 (`resto===1` rechazado), CBU/CVU doble DV BCRA, RG 5700/2025 `$10M`, Ley 25.326 UI, `scripts/verificar-ui.mjs` (`608 LOC`), `scripts/verificar-ipc.mjs` (`637 LOC`) y `docs-auto.yml` con SHA pinneados.

---

## 3. Problemas y Brechas Verificadas (Priorizadas)

### Severidad Alta (`5`)

- [x] **A1 — Fallback HTTP plano (`48732`) comparte el router completo y descarga CA sin auth en LAN**
  - **Ubicación:** `src-tauri/src/escaner/servidor.rs:373, 424, 491, 823-827, 934, 959-960, 1189`.
  - **Detalle:** `:48732` se levanta en simultáneo con HTTPS `:48731` y monta el mismo `construir_router(ctx_http)`. En una Wi-Fi compartida o comprometida permite interceptar tokens Bearer, `token_maestro`, catálogo/fotos o hacer MITM de `/cert.crt` y `/mostrador-ca.mobileconfig`.
  - **Fix:** restringir `:48732` a bootstrap/redirect con verificación SHA-256 visible en pantalla, o gatear el fallback HTTP completo detrás de un toggle opt-in explícito con advertencia.

- [x] **A2 — Workaround frágil al descartar carrito en espera**
  - **Ubicación:** `src/componentes/PanelPos.tsx:1722-1768` (`manejarDescartarEspera`).
  - **Detalle:** al no existir comando IPC `descartar_espera` (fue eliminado en R5 como "muerto"), retoma el carrito a descartar (lo cual aparca el activo), vacía el activo y busca `autoEspera` para retomarlo. Si falla el paso 2/3 o cambian IDs concurrentemente, el carrito activo del cajero queda aparcado o borrado.
  - **Fix:** restaurar un comando IPC atómico dedicado `descartar_carrito_espera(id)`.

- [x] **A3 — Doble tormenta IPC tras cada venta confirmada**
  - **Ubicación:** `src/componentes/PanelPos.tsx:1584-1585` + `:463-470`.
  - **Detalle:** `manejarCobrar` ejecuta `await cargarInicial()` (9 IPCs en paralelo) e inmediatamente `emitirDatosActualizados()`, que dispara el listener propio de `PanelPos` (`:463`), volviendo a correr `cargarCatalogoPos` + `cargarTurno` (`11+` IPCs por venta) más `cargarAlertas()` en `App.tsx:379`.
  - **Fix:** filtrar auto-emisión propia (origen/token) o unificar en una única recarga incremental.

- [x] **A4 — Brechas de variantes y números de serie en POS y presupuestos**
  - **Ubicación:** `src/componentes/PanelPos.tsx:560-590, 1791-1814`, `src/componentes/pos/PosTicket.tsx:368-375`, `src/lib/transacciones.ts:455-475`, `src-tauri/src/transacciones/ventas.rs:1500-1511`.
  - **Detalle:**
    1. `stockRestanteDe` y `lineasConExcesoStock` validan contra `p.stock_milli` global ignorando `variante.stock_milli`.
    2. `PosTicket.tsx` guarda la serie seleccionada **sobrescribiendo `l.nota`** (pisa notas reales de renglón).
    3. `EntradaConfirmarVenta` no tiene campo `serie_id`; el backend cae a FIFO silencioso si el texto en `l.nota` no coincide con ninguna serie.
    4. `guardarPresupuesto` desde POS omite `variante_id` (y `serie_id`).
  - **Fix:** agregar `serie_id?: number` / `series?: string[]` en contrato venta/presupuesto, separar `nota` de `serie`, validar stock por `variante_id` cuando exista, y fallar explícito si se indicó serie inexistente.

- [x] **A5 — E2E 100% mockeados y monolitos críticos sin tests unitarios directos**
  - **Ubicación:** `playwright.config.ts:36-41`, `tests/e2e/utils/mockTauri.ts` (`1.488 LOC`), `vitest.config.ts:15-40`.
  - **Detalle:** Playwright corre `vite preview` con mocks de `window.__TAURI_INTERNALS__`; **cero** E2E contra Tauri WebView2 o Rust/SQLite real. Tampoco existen archivos `*.test.tsx` directos (ni piso por archivo) para `PanelPos.tsx` (`2.382 LOC`), `DrawerProducto.tsx` (`1.447`), `App.tsx` (`1.387`), `ModalEscanerMovil.tsx` (`1.381`), `PanelVentas.tsx` (`1.130`), `PanelCompras.tsx` (`728`), `PanelCatalogo.tsx` (`695`), `PanelArcaCobros.tsx` (`650`), `PanelSeguridad.tsx` (`522`), `ContextoPerfil.tsx` (`546`), `PanelReportes.tsx` (`389`), `TabProductos.tsx`, `PosCatalogo`, `PosTicket`, `PosFooterCobro`, `Combobox`, `MoneyInput`, `DateRangePicker`, `TablaDatos` ni `useModalAccesible`. Además `ipc.contrato.test.ts:45-65` testea solo `19` comandos reparados.
  - **Fix:** agregar al menos un smoke E2E real contra binario Tauri + SQLite temporal, tests unitarios sobre `PanelPos`/`DrawerProducto`/`ContextoPerfil`/`useModalAccesible`, y pisos individuales en `vitest.config.ts`.

---

### Severidad Media (`17`)

#### Backend / Fiscal / Seguridad / Persistencia (`12`)
- [x] **M1 — `COALESCE` fijo a `21%`, `_ => 5` y `ImpOpEx` en WSFEv1** — `src-tauri/src/arca/wsfe.rs:230-239, 641, 1370-1375`. El comentario dice *"cero fallback fijo a 21%"*, pero la query ejecuta `COALESCE(vi.alicuota_iva_bps, 2100)`. `codigo_alicuota_arca` mapea valores desconocidos a `5` (21%). `FECAESolicitar` (`:641`) hardcodea `<ar:ImpOpEx>0.00</ar:ImpOpEx>` (validar operaciones exentas RI `Id=3` en homologación ARCA).
- [x] **M2 — 4 `unwrap_or(0)` silenciosos en consumo/reposición de combos** — `src-tauri/src/transacciones/ventas.rs:1021-1027, 1403-1409, 1988-1994, 2062-2068`. `div_redondear_half_up_i128(...).ok().and_then(|v| i64::try_from(v).ok()).unwrap_or(0)` silencia overflow `i64` como `0` en vez de devolver `Err`.
- [x] **M3 — Ítem libre (`producto_id = None`) evade `pos.price_override`** — `src-tauri/src/transacciones/ventas.rs:918-941`. Deja `requiere_override = false`, permitiendo `precio_unit_centavos = 0` y `costo_unit_centavos.max(0)` arbitrario (distorsión de P&L o ventas en cero).
- [x] **M4 — Descalce de profundidad de combos** — `src-tauri/src/transacciones/ventas.rs:1004, 1330, 2042` vs `devoluciones.rs`. `confirmar_venta` y `anular_venta` expanden **1 nivel**, mientras `devoluciones.rs` recurre hasta `MAX_PROFUNDIDAD_COMBO = 16`.
- [x] **M5 — Mutación directa de stock en variantes/lotes sin Kardex** — `src-tauri/src/catalogo/productos.rs:789-796, 809-816, 842-855`. `guardar_producto` sobrescribe `producto_variantes.stock_milli` y `producto_lotes.cantidad_milli` sin asientos en Kardex ni check no-negativo (inconsistente con `productos.stock_milli`).
- [x] **M6 — Mercado Pago admite token live (`APP_USR-`) con `mp_sandbox == true`** — `src-tauri/src/arca/mercadopago.rs:183-187, 458-461`. `validar_token_ambiente_mp` bloquea `TEST-` en `produccion`, pero no bloquea `APP_USR-` en sandbox.
- [x] **M7 — `clave_sesion` de carritos no atada a `actor.usuario_id`** — `src-tauri/src/transacciones/carritos.rs:88-237`. Cualquier usuario con `pos.sell` que conozca otra `clave_sesion` puede leerla, sobrescribirla, aparcarla, retomarla o borrarla.
- [x] **M8 — Anonimización Ley 25.326 incompleta** — `src-tauri/src/transacciones/clientes.rs:613-679`. No depura PII en `auditoria.detalle`, `carritos_activos.estado_json` ni `cola_arca.payload_json` pendiente.
- [x] **M9 — Modo abierto `admin` sin PIN por defecto** — `src-tauri/src/db/semilla.rs:306-308, 354`, `src-tauri/src/seguridad/mod.rs:421-441`. `seguridad_activa = '0'` permite operar como `admin` sin autenticación hasta que el operador active PINs.
- [x] **M10 — Respaldos `.sqlite.gz` y `.imagenes.zip` sin cifrar** — `src-tauri/src/reportes/respaldos.rs:53, 413-450`. Contienen PII de clientes, ventas y auditoría en claro sobre disco.
- [x] **M11 — Sin respaldo automático pre-migración** — `src-tauri/src/db/mod.rs:128-159`. Cada migración es atómica en rollback SQL, pero no genera copia `.sqlite` previa ante reconstrucciones (`016`/`017`).
- [x] **M12 — Dependencia criptográfica pre-release `cms = "0.3.0-rc.2"`** — `src-tauri/Cargo.toml:40`. Usada directamente para firmar CMS/PKCS#7 de WSAA (definir migración a `0.3.x` estable o builder DER propio).

#### Frontend / Performance / UX (`5`)
- [x] **M13 — `PosTicket` pierde `paso_milli` y `permite_decimales` cuando el filtro oculta el producto** — `src/componentes/pos/PosTicket.tsx:215, 282` (y oculta dropdown de variantes `:310+`). Debe usar fallback a `l.paso_milli` / `l.permite_decimales` del snapshot en `LineaCarrito`.
- [x] **M14 — Polling de `ModalCobroDigital` sin backoff ni pausa en background** — `src/componentes/ui/ModalCobroDigital.tsx:157, 170-172`. `setInterval(..., 3000)` corre indefinidamente con pestaña oculta y sin backoff exponencial ni tope sobre `fallosConsecutivos`.
- [x] **M15 — Búsqueda sensible a acentos en 3 paneles** — `PanelClientes.tsx:172-175`, `PanelPresupuestos.tsx:127-129`, `PanelVentas.tsx:181, 187-189` usan `.toLowerCase().includes()` en vez de `normalizarTextoBusqueda()` (`lib/soporte.ts:109-115`).
- [x] **M16 — Sin virtualización en `PosCatalogo` y topes duros sin paginación/"cargar más"** — Solo `TabProductos.tsx` usa `@tanstack/react-virtual`; `PosCatalogo` renderiza hasta `500` cards en DOM. Topes fijos en `PanelCompras.tsx:102` (`50`), `PanelArcaCobros.tsx:124, 126` (`100`/`50`), `PanelSeguridad.tsx:103, 257, 276` (`50|100`), `lib/transacciones.ts:648` (`50`). `TabProductos.tsx:242-250` filtra `inactivos`/`sin_stock`/`tipo` solo sobre la página de `250`.
- [x] **M17 — Imports estáticos pesados en `App.tsx` y `<Skeleton>` faltantes** — `App.tsx:21-24` importa `ModalEscanerMovil` (`1.381 LOC`) y `TabActualizaciones` (`477 LOC`) de forma eager en vez de `React.lazy`. Sin `<Skeleton>`: `PanelReportes`, `PanelCompras`, `PanelImpresionEtiquetas`, `PanelConfiguracionComercio`, `PanelArcaCobros`, `PanelSeguridad`.

---

### Severidad Baja / Deuda de Mantenibilidad e Higiene

#### Backend
- `src-tauri/src/catalogo/importacion_csv.rs:398-407, 523`: no limpia `%` de `iva_raw` y **todavía crea categorías con `color = 'a'`** (residuo no corregido al arreglar `semilla.rs`).
- `src-tauri/src/escaner/certificados.rs:109-121`: fuera de Windows guarda la clave privada de la CA en texto plano (`0600`), inconsistente con `arca/secretos.rs`.
- `src-tauri/src/escaner/servidor.rs:54, 650-679, 1244`: `MAX_DISPOSITIVOS = 12` cuenta dispositivos pendientes sin aprobar (slot DoS); `extender_sesion` rota `token_maestro` sin rotar tokens aprobados.
- `src-tauri/src/escaner/mod.rs:671-707, 884-940`: `buscar_consulta_precio` no verifica `lec.digito_verificador_valido`; `registrar_conteo_movil_idempotente` no resuelve SKU de variante ni EAN-13 balanza.
- `src-tauri/src/db/mod.rs:255, 375-380`: ante doble fallo de reapertura, `*guard` abre `respaldos/rollback_actual.sqlite` mientras `self.ruta` conserva la ruta principal.
- `src-tauri/src/db/migracion_legacy.rs:431, 525-530, 558, 656, 667`: sin tope de tamaño JSON, `+=` sin check en `total_stock_milli`/`saldo_total`, `v.payment.trim()` crudo puede fallar la FK `017` `medio_pago_codigo`.
- `src-tauri/src/db/sql/001_esquema_inicial.sql:445, 540`: `presupuestos.estado` y `cola_arca.estado` sin `CHECK`. Columnas de configuración duplicadas entre `perfil_comercio`, `impresora_config` y `arca_config` (`condicion_iva`, `ancho_ticket`/`ancho_mm`, `abrir_cajon_efectivo`, `copias`/`copias_ticket`, `redondeo_comercial_centavos` ↔ `configuracion.redondeo_pesos`).
- `src-tauri/src/core/validacion.rs:216-232, 246-250, 294`: permite PINs triviales (`"1234"`, `"0000"`); validación básica de email (permite puntos consecutivos / no-ASCII).
- `src-tauri/src/transacciones/ventas.rs:2205-2208`: `anular_venta` con `turno_orig == None` y `turno_actual == Some(tid)` imputa egreso de efectivo al turno actual; `:952-953, 1110-1166, 1229, 1257` usan `saturating_add` en lugar de error explícito.
- `src-tauri/src/transacciones/presupuestos.rs:178-190`: `listar_presupuestos` sin `LIMIT` SQL.
- `src-tauri/src/catalogo/compras.rs:358, 380`: último costo en vez de CPP, suma sin check, `guardar_proveedor` sin auditoría.
- `src-tauri/src/catalogo/precios.rs:305-378`: acepta `"nxm"`/`"combo"` no ejecutados en `ventas.rs`, sin validación de esquema `reglas_json` ni auditoría.
- `src-tauri/src/catalogo/auxiliares.rs:266-315`: sin cota en `ajuste_bps`. `catalogo/series.rs:100-211`: update + auditoría fuera de transacción.
- `src-tauri/src/arca/wsfe.rs`: mezcla `ahora_local_iso()` y `ahora_utc_rfc3339()` en `cola_arca.actualizado_en`; `:1777` `fecha_ymd` usa fecha de hoy (atención si cola supera ventana 5 días); `wsaa.rs:281` `unique_id` resolución 1 s.
- `src-tauri/src/arca/mercadopago.rs:244-245`: `mapear_estado_mp_json` devuelve `"aprobado"` al primer pago aprobado en `transactions.payments[]` aunque haya otro rechazado; `cobros_digitales.rs:319-368` sin allowlist de `proveedor` ni auditoría.
- `src-tauri/src/reportes/pnl.rs:179-197, 248, 289`: `ventas_netas_centavos` IVA-incluido (gestión, no neto de IVA para RI); `ranking_abc` trunca `LIMIT 100` usando `total_abc` completo.
- `src-tauri/src/reportes/respaldos.rs:327-370`: `empaquetar_imagenes_zip` no filtra `.webp` al empaquetar (solo al restaurar).
- `src-tauri/src/core/dinero.rs:464-472, 735-738`: `redondear_comercial` satura a `±MAX_CENTAVOS` intencionalmente (documentado).

#### Frontend
- `src/componentes/pos/ModalAltaRapidaPos.tsx:168` + `PanelPos.tsx:2254, 2271`: `linea_id` usa `Date.now()` sin sufijo aleatorio; hardcodea `permitir_stock_negativo`, `permite_decimales`, `paso_milli`.
- `src/componentes/PanelConfiguracionComercio.tsx:176-184`: heurística `soloPreferencias` puede omitir resync si cambian campos fuera de los 6 comparados sin cambiar `actualizado_en`.
- `src/lib/escanerHid.ts:490`: caracteres `1..5` entran brevemente a inputs `data-scanner-ok="true"` y disparan debounce antes de revertirse en `Enter`/`Tab`.
- `App.tsx:353-360`: `cargarAlertas()` espera a `obtenerSesionActual()` en lugar de correr en paralelo cuando ya hay token.
- `43` `<select>` nativos vs `9` `<Select>` wrapper; `0` guardias `isComposing`; `URL.revokeObjectURL` síncrono tras `a.click()` (`CodigoQr.tsx:86`, `reportes_impresion.ts:383`).
- `PanelPos.tsx:398-405`, `PanelVentas.tsx:144`, `PanelCatalogo.tsx:269, 274`: `.catch(() => [])` silencia fallos parciales de BD.
- `visual-a11y.spec.ts:111-113`: omite chequeo de jerga técnica en todo `#/configuracion` (no solo tab `Avanzado`).

#### Monolitos (`> 1.000 LOC`) — cerrado
- **CSS:** `ui.css` → `ui-controles.css`, `ui-pos.css`, `ui-overlays.css`, `ui-vistas.css` + índice `@import`; `base.css` → `base-shell.css`, `base-componentes.css`, `base-formularios.css` + índice `@import`. Todos `< 1.000`.
- **Frontend JSX:** `PanelPos.tsx` → wrapper + `pos/usePanelPos{Estado,Carga,Acciones,Efectos}.ts(x)` + `pos/PanelPosVista.tsx`; `DrawerProducto.tsx` → wrapper + `useDrawerProducto.tsx` + `DrawerProductoVista.tsx`; `App.tsx` → wrapper `App`/`AppInterna` + `app/useApp{Estado,Acciones}.tsx` + `AppInternaVista.tsx`; `ModalEscanerMovil.tsx` → wrapper + `useModalEscanerMovil.tsx` + `ModalEscanerMovilVista.tsx`; `PanelVentas.tsx` → wrapper + `usePanelVentas.tsx` + `PanelVentasVista.tsx`; `PanelPos.test.tsx` → `PanelPos.fixtures.ts` + `PanelPos.test.tsx` + `PanelPos.extra.test.tsx`. Todos `< 1.000`.
- **Rust:** `wsfe.rs` → `wsfe_xml.rs`, `wsfe_envio.rs`, `wsfe_procesamiento.rs`; `seguridad/mod.rs` → `sesiones.rs`, `supervisores.rs`, tests divididos en `mod_tests.rs` + `mod_tests_extra.rs`; `ventas.rs` → `ventas_tipos.rs`, `ventas_movimientos.rs`, `ventas_operaciones.rs`; `escaner/mod.rs` → `consultas.rs`; `escaner/servidor.rs` → `servidor_http.rs`; `transacciones/mod.rs` → tests externos divididos; `db/perfil.rs` → `perfil_defaults.rs` + tests externos; `db/migraciones.rs` → tests externos; `catalogo/productos.rs` → `productos_tipos.rs`, `productos_resolucion.rs`; `arca/mercadopago.rs` → `mercadopago_cobros.rs`; `arca/mod.rs` → tests externos divididos; `catalogo/importacion_csv.rs` → `importacion_csv_parseo.rs`; `reportes/respaldos.rs` → `respaldos_restauracion.rs`. Todos `< 1.000`.

---

## 4. Orden Sugerido Antes de `v1.0.0` / Pilotos Reales

1. **Bloque P0 (Seguridad + Integridad fiscal/venta):** A1 (`:48732`), A2 (`descartar_carrito_espera`), A4 (`variante.stock_milli`, `serie_id` propio, `variante_id` en presupuestos), M1 (`COALESCE` 21% + `ImpOpEx`), M2 (4 `unwrap_or(0)` combos), M3 (`producto_id = None` override), M6 (`APP_USR-` en sandbox).
2. **Bloque P1 (Consistencia + UX + Respaldos):** A3 (doble tormenta IPC), M4 (combos recursivos), M5 (Kardex variantes/lotes), M7 (`clave_sesion` por usuario), M8 (Ley 25.326), M10 (backups cifrados), M11 (backup pre-migración), M12 (plan salida `cms 0.3.0-rc.2`), M13 (`PosTicket` snapshot), M14 (`ModalCobroDigital` backoff/visibility), M15 (`normalizarTextoBusqueda`), `importacion_csv.rs` (`color = 'a'` y `%`).
3. **Bloque P2 (Confianza real + Escala):** A5 (E2E real Tauri/SQLite + unit tests de monolitos), M16 (virtualización `PosCatalogo` + paginación), M17 (`React.lazy` + `<Skeleton>`), validación física de pistola HID / impresora USB `winspool.drv` / homologación ARCA / sandbox MP.

---

## 5. Alcance No Verificado
- No se ejecutaron `cargo test`, `cargo clippy`, `cargo audit`, `pnpm typecheck`, `pnpm lint`, `pnpm test:coverage`, `pnpm build`, `verificar-ui.mjs`, `verificar-ipc.mjs` ni `playwright test` (auditoría 100% *read-only*).
- No se probaron credenciales reales ARCA/MP ni hardware físico USB/LAN.
- No se auditaron individualmente las `256` ocurrencias de `.ok()`/`unwrap_or*` ni las colas de los módulos de tests (`fase*_tests.rs` inspeccionados cuantitativamente).

---

## 6. Hoja de Ruta Post-Fixes — Integración como *ArgenPOS Lite* (Pago Único)

> **Estado: EN ESPERA — ejecutar SOLO cuando el usuario lo explicite.**
> **Arquitectura multi-repo:** Mostrador y ArgenPOS **viven y seguirán viviendo en repositorios separados** (`Mostrador/` y `ArgenPOS/`). Toda comunicación es por contratos HTTP/JSON versionados (sin monorepo ni acceso directo a la BD del otro).
> Plan espejo del lado ArgenPOS: `ArgenPOS/docs/plans/plan-mejoras-desde-mostrador-2026-12-29.md` (§13).

1. **Temas Claro y Oscuro con colores oficiales *Emerald Ledger v2* de ArgenPOS**
   - **Hallazgo:** hoy `data-paleta="argenpos"` en `src/estilos/tokens.css:262-327` usa **Cobalto viejo** (`#1244a5` / `#1d4ed8`).
   - **Cambio:** actualizar claro/oscuro a la paleta oficial de ArgenPOS (`globals.css`):
     - Claro: `--background: #f8f9fa`, `--surface: #ffffff`, `--muted: #f3f4f5`, `--ink: #191c1d`, `--ink-muted: #555f70`, `--accent: #006948`, `--accent-hover: #005137` (con `--line` reforzado WCAG 1.4.11 `>= 3,1:1`).
     - Oscuro: `--background: #111415`, `--surface: #191c1d`, `--muted: #1e2122`, `--ink: #e1e3e4`, `--accent: #68dba9` (texto oscuro sobre acento claro para contraste AA+).
2. **Sistema de tickets de soporte conectado al `/admin/support` de ArgenPOS**
   - En Mostrador: cola local offline en SQLite (`soporte_tickets_outbox`) + envío opt-in HTTPS a `/api/lite/support/tickets` + adjunto opcional `exportar_diagnostico_soporte` (depurado de secretos) + auth por `license_key`/email.
   - **Adaptaciones obligatorias en ArgenPOS (no existen hoy):** tabla aislada `lite_support_tickets` (sin tocar `SupportTicket` que exige `TenantMixin` + `FORCE RLS`), KPIs globales en `admin-support.tsx`, filtro/badge `Cloud | Lite`, `tenant_id` nullable sin impersonación ni links rotos, `<FilterBar>` con búsqueda libre y quick replies específicas de Lite.
3. **Adaptaciones comerciales, `/admin` y sitio público en ArgenPOS**
   - **`/admin/lite`:** gestión de licencias pago único (emisión, revocación, ventana de `12 meses` de updates/soporte, reasignación de PC), releases/checksums y métricas separadas de MRR SaaS.
   - **Sitio público (`_marketing/`):** página `/lite`, comparativa `/elegir` (Pago único 1 PC offline vs Cloud multi-sucursal), `/precios`, descargas `.exe` + changelog, FAQs, OG/SEO y **legales** (`/legal/terminos`, `/legal/privacidad`, `/legal/arrepentimiento`, `/legal/dpa`) adaptados a software local perpetuo + ventana de updates/soporte + aviso **DPAPI** al formatear PC.
   - **Distribución:** GitHub Releases o R2 con `latest.json` minisign, `SHA256SUMS.txt` y firma **Authenticode** (SmartScreen).
   - **Migración Lite → Cloud:** contrato JSON/ZIP versionado (`schema_version`) de catálogo, categorías, clientes, saldos, lotes y combos.
4. **Pendiente de cierre técnico previo al lanzamiento Lite:** ejecutar los bloques P0/P1 de §4 + validación física real (ARCA homologación, MP sandbox, pistola HID `es-AR`, impresora USB `winspool.drv` y E2E real contra binario Tauri/SQLite).

---

## 7. Estado de remediación verificado (2026-12-29)

- **Remediación publicada en `v0.9.0`:** **A1–A5, M1–M17 y todos los ítems de Baja/Higiene backend y frontend:** implementados en código y cubiertos por tests de regresión (Rust `171` tests, Vitest `333` tests en `49` archivos con cobertura, `32` E2E Playwright + smoke real `smoke_real_tests.rs` sobre SQLite en disco temporal).
- **Emerald Ledger v2:** aplicado en `src/estilos/tokens.css` (claro `#006948` / blanco; oscuro `#68dba9` / `#003824`), etiquetas de `MenuUsuario`, `TabComercioTicket` y `DESIGN.md`; matriz `tema × paleta` validada con `axe-core` (`32/32` E2E).
- **M12 (`cms`):** crates.io mantiene `0.3.0-rc.2` como última versión (verificado con `cargo search cms`); uso encapsulado en `wsaa.rs::firmar_tra_cms_der` y DER validado por test existente.
- **Monolitos:** cerrado. CSS, JSX y Rust originalmente `> 1.000 LOC` quedaron particionados en módulos cohesivos y todos los archivos de `src/` y `src-tauri/src/` quedaron por debajo de `1.000 LOC`, con `cargo test` (`171 passed`), Vitest (`333 passed`) y E2E (`32 passed`) en verde.
- **Visor de novedades/changelog:** corregido el render de Markdown inline para `**negrita**` y `` `código` `` sin delimitadores visibles ni HTML crudo, con test de regresión en `TabActualizaciones.test.tsx`.
- **Pulido UX/accesibilidad `v0.9.1`:** virtualización POS estable sin parpadeo ni huecos, grilla hasta 8 columnas sin columna vacía al colapsar sidebar, sin tira blanca derecha, foco de `2px` interno, espaciado uniforme y Modal LAN alineado, toasts en etiquetas, PDF A4 de etiquetas en una página sin salto, textos secundarios `>= 0.8rem`, escala tipográfica **Normal/Grande/XL** persistida en `usuario_preferencias` y logo adaptativo por tema/paleta; E2E `34/34`.
- **Validación final `v0.9.0`:** `cargo fmt --check` OK; `cargo clippy --all-targets --locked -- -D warnings` OK; `cargo test --locked` `171 passed`; `cargo audit` `0 vulnerabilities` (`1 allowed warning`: `chrono` unmaintained `RUSTSEC-2026-0543`); `pnpm typecheck`, `lint`, `test:coverage` (`333 passed`, `76,40%` líneas), `build` OK; `docs:verificar`, `verificar-ui.mjs` (`127` archivos), `verificar-ipc.mjs` (`149` comandos) OK; `playwright test` `32 passed`; `pnpm audit --audit-level=high` sin vulnerabilidades. Esquema `001–018`: `59` tablas, `70/70` FKs con índice líder.
- **Validación final `v0.9.1`:** `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked` (`171 passed`), `cargo audit` (`0 vulnerabilities`, warning permitido `chrono`), `pnpm typecheck`, `lint`, `test:coverage` (`333 passed`, `76,48%` líneas), `build`, `docs:verificar`, `verificar-ui.mjs` (`127` archivos), `verificar-ipc.mjs` (`149` comandos) y `playwright test` (`34 passed`, incluido PDF A4 de etiquetas en una página).
- **Pendientes externos reales (fuera de código):** homologación ARCA, sandbox Mercado Pago, impresora USB `winspool.drv`, pistola HID física y celulares LAN reales. La cobertura real de backend/SQLite corre en `smoke_real_tests.rs`; §6 (tickets/licencias/Cloud) permanece **EN ESPERA**.

