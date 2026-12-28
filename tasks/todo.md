# Lista de Tareas — Mostrador (ArgenPOS Lite Local)

> **Leyenda de estado honesto:** `[x]` implementado y verificado · `[~]` base parcial / simulada en `v0.4.0` (se completa en Fases 6–10) · `[ ]` pendiente.

---

## Historial Fases 0–5 (`v0.4.0` — Auditoría integral completada)

### Fase 0 — Fundación (Base operativa, ajustes pendientes en F8–F9)
- [x] Inicializar Git (`main`), `.gitignore`, `AGENTS.md`, `assets/logo-mostrador.svg` y `scripts/generar-iconos.py`
- [x] Proyecto base Tauri v2 + SQLite WAL + React 19 + TS estricto + Vite + Vitest + actualizador firmado
- [x] Motor monetario/fecha/validación base (`Centavos`, `Milesimas`, `PuntosBase`) con paridad inicial Rust/TS
- [~] Búsqueda FTS5 creada con triggers, pero **no consultada** (usa `LIKE '%q%'` → Fase 8)
- [~] Migrador `mostrador.json` (Blood v1–v7) funcional en primera corrida, pero **no idempotente** (→ Fase 8)

### Fase 1 — Seguridad y RBAC (Parcial en `v0.4.0`)
- [x] Argon2id con salt CSPRNG, sesiones SHA-256 revocables, rate-limiting y anti-auto-lockout
- [x] Catálogo de 25 permisos granulares y tabla `auditoria`
- [~] `ModalSupervisor` existe, pero `confirmar_venta` confía en booleano `autorizado_por_supervisor` (`BE-04` → Fase 8)
- [~] `tienePermiso()` **sin usos** en frontend y fugas de `costo_centavos` (`BE-07/08`, `FE-05` → Fases 7–8)

### Fase 2 — Core Transaccional (Parcial en `v0.4.0`)
- [x] Carritos/esperas persistidos en SQLite, caja billetes ARS, cta. cte. bidireccional (`FIN-08`) y presupuestos (`FIN-09`)
- [~] `PanelPos` sin `F1–F12`, sin `+/-`, sin `ajuste_bps`/vuelto en vivo, `Total`/cobrar bajo el fold (`FE-08/09` → Fase 7)
- [~] Faltan cierre de `BE-05` (cota pagos), `BE-09` (arqueo ciego real), `BE-10` (duplicado `venta_item_id`), `BE-12` (`ajuste_pago_total`) y devoluciones parciales en UI (`FE-19` → Fases 7–8)

### Fase 3 — Catálogo, Balanzas y Compras (Parcial en `v0.4.0`)
- [x] Alta/edición básica de productos, categorías, listas, aumento masivo con vista previa e historial, parser EAN-13 y compras multi-ítem
- [~] 4 paneles con typo `.tabla-wrap` sin CSS (`FE-07`), errores de Rust tragados (`FE-02`), flotantes (`FE-03`) y pérdida de metadatos al editar (`FE-21` → Fase 7)
- [~] `useEscanerHidGlobal` sin guard de inputs/`Tab`/beep y con race condition sobre `lineas` stale (`FE-06` → Fase 7)
- [~] Combos, variantes, lotes, listas y promos desconectados de ventas/devoluciones (`BE-11` → Fase 8)

### Fase 4 — UX *Operate*, Impresión y P&L (Parcial en `v0.4.0`)
- [x] Temas Papel/Obsidiana, ESC/POS TCP 9100, etiquetas SVG, P&L básico y respaldos **manuales** `.sqlite.gz`
- [~] `dangerouslySetInnerHTML` + comillas sin escapar en Code 128B (`FE-01` → Fase 7)
- [~] `enviar_spooler_windows` usa PowerShell sobre recurso compartido (`BE-14` → Fase 8)
- [~] Sin `@page`, sin impresión desde POS/Ventas, sin scheduler ni restauración `.sqlite.gz` (`FE-13`, `BE-15` → Fases 7–8)

### Fase 5 — ARCA/AFIP y Cobros Digitales (Simulado / preliminar en `v0.4.0`)
- [x] Resguardo local de archivos PEM y tablas `arca_config`, `arca_tokens_ta`, `cobro_digital_config`, `cola_arca`
- [~] **Simulación local sin CMS/PKCS#7 ni HTTP/SOAP**; `produccion` bloqueada en Fase 6; real en **Fase 10** (`BE-01..BE-03`, `BE-13`)

---

## Fase 6 — Saneamiento, CVEs, CI/CD y Honestidad Documental (EN CURSO)

### Task 6.1: Actualizar `rusqlite` y bloquear ARCA `produccion` (`backend`)
- [x] Actualizar `rusqlite 0.44.0` / `libsqlite3-sys 0.41.0` (SQLite `3.55.0`, `rust-version = "1.89"`) en `src-tauri/Cargo.toml` y `Cargo.lock` cerrando `RUSTSEC-2026-0459`
- [x] Bloquear `ambiente == "produccion"` en `procesar_cola_arca` con `ErrorMostrador::Validacion` claro en `es-AR` y test dedicado
- **Verificación:** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (36/36) en exit 0.

### Task 6.2: Cerrar 9 CVEs de npm y alinear tooling (`frontend`)
- [x] Actualizar `vitest ^4.1.12`, `@vitest/coverage-v8 ^4.1.12`, `jsdom ^31.3.0`, `@types/node ^22.20.8` y agregar `engines.node >= 22.0.0` en `package.json`
- [x] Incluir `scripts/**/*.mjs` en `eslint.config.js` y `src/App.tsx` en `vitest.config.ts`
- **Verificación:** `pnpm audit --audit-level=high` exit 0 (`No known vulnerabilities found`), `pnpm typecheck && pnpm lint && pnpm test && pnpm build` en exit 0.

### Task 6.3: Endurecer CI/CD, Dependabot, `cliff.toml`, scripts y archivo Blood (`ci-qa`)
- [x] Migrar workflows a Node 24 con commit SHAs reales verificados por `gh api` (sin `Node.js 20 is deprecated`)
- [x] Quitar `|| true` de `pnpm audit` y reemplazar `rustsec/audit-check@v2` por `taiki-e/install-action` (`cargo-audit`) sin `continue-on-error`
- [x] Endurecer `release.yml` (`permissions` mínimas, `concurrency`, `timeout-minutes`, job `verificar`, validación de tag, `workflow_dispatch` seguro con `es_borrador`)
- [x] Ampliar `docs-auto.yml` (`paths:` completos), agregar `cooldown`/política en `dependabot.yml` y arreglar `cliff.toml` (URLs absolutas + `breaking`)
- [x] Evolucionar `scripts/generar-docs.mjs` (`ALTER TABLE`, triggers, índices únicos, constraints, cruce `generate_handler![]`, permisos RBAC), limpiar `generar-iconos.py`, crear tag `archive/blood-prototype` y `git rm -r legacy/blood-prototype`
- **Verificación:** `node scripts/generar-docs.mjs --check`, `python -m py_compile scripts/generar-iconos.py`, validación YAML de workflows y `pnpm lint` sobre `scripts/generar-docs.mjs`.

### Task 6.4: Matriz normativa y documentación honesta (`backend` + `frontend`)
- [x] Crear `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md` con estado real contra IRAM/ISO, OWASP, WCAG, ARCA y leyes AR (`backend`)
- [x] Actualizar `README.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/GUIA_USUARIO.md`, `docs/LANZAMIENTOS.md`, `tasks/plan.md` y `tasks/todo.md` (`frontend`)
- **Verificación:** cero afirmaciones falsas de ARCA/backups/multirubro, enlaces internos válidos y `CHANGELOG.md` cita `003_catalogo_precios_historial.sql`.

### Checkpoint: Fase 6
- [ ] `pnpm verificar:todo` exit 0
- [ ] `pnpm audit --audit-level=high` exit 0 (0 CVEs)
- [ ] `cargo audit --file src-tauri/Cargo.lock` limpio de `RUSTSEC-2026-0459` (en CI/local)
- [ ] Commit y revisión humana antes de iniciar Fase 7

---

## Fase 7 — Rediseño UX/UI *Operate*, Multirubro Real, RBAC en Frontend y POS Rápido

### Task 7.1: Infraestructura frontend común (`src/lib/` + `src/componentes/ui/`)
- [ ] Crear `src/lib/ipc.ts` (guard `enEntornoTauri()`, token único, extractor `{ codigo, mensaje }` y re-login en sesión expirada) — cierra `FE-02`, `FE-10`, `FE-33`, `FE-37`
- [ ] Extender `src/lib/dinero.ts` (`multiplicarCantidadPrecio`, `aplicarBpsHalfUp`, `formatearBpsEs`, `formatearEnteroEs`, `pluralEs`) y eliminar TODO float/toFixed monetario en `Panel*` — cierra `FE-03`, `FE-32`
- [ ] Crear `ErrorBoundary`, `useRutaHash()`, `ContextoSesion`, `ContextoPerfil`, `Sonner` (`<Toaster />`) y `<DialogoConfirmacion>` — cierra `FE-17`, `FE-30`, `FE-33`
- [ ] Corregir contrastes WCAG (`tokens.css`: sidebar `--focus-ring`, Obsidiana `--accent-hover`), unificar `.table-wrap` + `table.data` (componente `TablaDatos`), `Campo`, `BadgeEstado`, `Combobox`, `Select`, `MultiSelect`, `DateRangePicker` — cierra `FE-07`, `FE-15`, `FE-18`, `FE-31`, `FE-35`, `FE-36`
- **Verificación:** `pnpm typecheck && pnpm lint && pnpm build` + 0 tablas `.tabla-wrap` restantes + contraste WCAG ≥ 4.5:1 / 3:1 en todas las parejas.

### Task 7.2: Shell comercial limpio, `Ctrl+K`, drawer móvil y `perfil_comercio`
- [ ] Renombrar `Fundación` → `Configuración`, eliminar copy `"Fase 0/3/5"` y pills técnicas (`SQLite WAL`, `Esquema vX`, `Integridad: OK`), abrir en `Vender (POS)` por defecto — mandatos `7, 8, 9` (`FE-29`)
- [ ] Implementar sidebar dinámica (8 flags `mod_*` + `tienePermiso`), drawer hamburguesa `< 1024px` (cero overflow en `390×844`) y paleta `Ctrl+K` — mandatos `9, 10, 11` (`FE-04`, `FE-05`, `FE-11`)
- [ ] Crear pantalla **Comercio y Ticket** (edición completa de `perfil_comercio` + tema Papel/Obsidiana persistido + preview `58/80mm`) — mandato `12` (`FE-16`)
- **Verificación:** toggle de cada uno de los 8 flags altera sidebar/formularios en vivo; `scrollW <= innerW` en `390×844`, `1024×768`, `1366×768`, `1920×1080`.

### Task 7.3: POS ergonómico (`F1–F12`) y escáner HID robusto
- [ ] Rehacer `useEscanerHidGlobal` (ignora inputs, `ev.preventDefault()`, soporta `Tab`/prefijos, beep Web Audio) y cola serial en `PanelPos` sin race condition — mandato `14` (`FE-06`)
- [ ] Layout POS fijo con footer sticky (`Total` + `Confirmar venta (F12)` sobre el fold en `1366×768`), atajos `F1–F12`, `+/-`/edición inline, favoritos/categorías, ajuste `ajuste_bps` y vuelto/billetes rápidos en vivo, quitar tramo/cuotas/referencia, persistencia de `clienteId`/`descuentoPct`/`nota` y `ModalSupervisor` real — mandato `13` (`FE-08`, `FE-09`)
- **Verificación:** 2 escaneos rápidos en <100ms suman ambos ítems; escribir rápido en buscador no dispara falsa lectura; `Confirmar venta` visible sin scroll en `1366×768`.

### Task 7.4: Catálogo, Ventas, Caja, Clientes, Presupuestos, Compras, Reportes, Etiquetas y Seguridad
- [ ] Eliminar `dangerouslySetInnerHTML` en `PanelImpresionEtiquetas.tsx` (JSX declarativo + escape `"`/`'` en Rust) y agregar selector multi-producto del catálogo — mandato `18` (`FE-01`, `FE-13`)
- [ ] Completar `PanelCatalogo` (virtualización/paginación >100 filas, debounce búsqueda sin 9 IPCs, preservar metadatos al editar, editores de variantes/lotes/combos/unidades, desactivar producto, ocultamiento de `Costo` sin `catalog.see_cost`) — (`FE-12`, `FE-20`, `FE-21`)
- [ ] Completar `PanelVentas` (cantidad parcial en devolución, filtros, desglose, reimpresión), `PanelCaja` (`try/catch`, Reporte Z, arqueo ciego real), `PanelClientes` (editar, `condicion_iva`, filtros), `PanelCompras` (precarga costo, pago parcial, editar proveedor), `PanelPresupuestos` (detalle, aviso vencido), `PanelReportes` (fecha local AR, presets, tablas alertas, gráficos SVG, color negativo) y `PanelSeguridad` (flechas `tablist`, paginación auditoría) — (`FE-19..FE-28`)
- **Verificación:** 1.005 productos en Catálogo renderizan < 100ms sin overflow ni botón `Editar` cortado; Cajero no ve `Costo` ni `Descuento` libre.

### Checkpoint: Fase 7
- [ ] Los 19 mandatos de UI/UX/Multirubro reflejados (excepto los de Fase 8 y 10)
- [ ] Cero `FE-*` Críticos o Altos abiertos

---

## Fase 8 — Integridad de Dominio, Hardware USB Nativo, Backups, CSV e Imágenes WebP

### Task 8.1: Cierre de hallazgos de seguridad e integridad financiera (`backend`)
- [ ] Reemplazar `autorizado_por_supervisor: bool` por token single-use server-side (`BE-04`), exigir auth/permiso en `instalar_actualizacion`, `obtener_estado_sistema`, `listar_turnos`, `listar_clientes`, `obtener_libro_cliente` y `obtener_config_seguridad` (`BE-06`)
- [ ] Ocultar `costo_centavos`/deudas sin `catalog.see_cost` (`BE-07`), no pisar costo a `0` al editar sin permiso (`BE-08`), cierre ciego real sin filtrar subtotales (`BE-09`), validar `venta_item_id` duplicado y turno en devoluciones (`BE-10`), cota de `total_final` (`BE-05`), `ajuste_pago_total` exacto (`BE-12`) e impedir reabrir presupuestos convertidos
- [ ] Conectar combos, variantes, lotes FEFO, `listas_precios` y `promociones` en ventas/anulaciones/devoluciones (`BE-11`) y evitar `DELETE+INSERT` destructivo en tablas satélite
- **Verificación:** tests negativos Rust prueban cada bypass y cada invariante `FIN-01..FIN-09`.

### Task 8.2: FTS5 real, migrador idempotente, SKU automático, imágenes WebP y CSV (`es-AR`)
- [ ] Conectar `productos_fts` a búsquedas de catálogo y POS (eliminando `LIKE '%q%'` como ruta principal)
- [ ] Hacer idempotente `migracion_legacy.rs` y eliminar fallback silencioso a `"data"` relativo en `db/mod.rs`
- [ ] Implementar generador automático de SKU (`mandato 3`), almacenamiento local de imágenes **WebP** con strip EXIF (`mandato 2`) y export/import **CSV (`es-AR`)** UTF-8 BOM + `;` (`mandato 16`)
- **Verificación:** importar `fixtures/legacy_mostrador_v7.json` dos veces no duplica registros; imagen JPEG con EXIF se guarda WebP sin EXIF; CSV exportado abre en Excel con acentos y comas decimales intactos.

### Task 8.3: Hardware USB RAW (`winspool.drv`), comprobantes `X/A/B/C` y respaldos confiables
- [ ] Reemplazar `enviar_spooler_windows` PowerShell por llamada nativa `winspool.drv` RAW (impresoras USB locales no compartidas, sin ventana visible, sin race por PID) — `BE-14` (`mandato 18`)
- [ ] Implementar comando `imprimir_venta_ticket` + `@page` `58 mm`/`80 mm`/`A4` y leyenda RG 1415 en comprobante `X` (`mandato 1`)
- [ ] Unificar carpeta `respaldos/`, implementar scheduler automático real + `integrity_check` previo a rotar + restauración atómica verificada desde `.sqlite.gz` — `BE-15` (`mandato 17`)
- **Verificación:** `cargo test` valida ciclo backup → corrupción simulada → restauración exacta; comprobante `X` muestra `"DOCUMENTO NO VÁLIDO COMO FACTURA"`.

### Checkpoint: Fase 8
- [ ] Cero `BE-*` Críticos o Altos abiertos fuera de ARCA/Cobros (Fase 10)
- [ ] `pnpm docs:generar && pnpm verificar:todo` en exit 0

---

## Fase 9 — Testing Integral, Paridad JSON, E2E Playwright y Gate WCAG 2.2 AA+

### Task 9.1: Paridad compartida y suite Rust/Vitest real
- [ ] Crear fixture JSON compartido de vectores `dinero`/`validacion` (incluye markup, margen, half-up, `validarSku`, CBU/CVU doble DV) consumido por Rust y Vitest
- [ ] Agregar tests Rust de comandos IPC + RBAC por endpoint, migraciones v1–v6/corruptas y concurrencia WAL
- [ ] Reemplazar smoke tests frontend por tests con mocks IPC reales (`PanelVentas`, `ModalSupervisor`, `useEscanerHidGlobal`, `PanelPos`, `PanelCatalogo`) y fijar `coverage.thresholds` en `vitest.config.ts`
- **Verificación:** cobertura Vitest `>= 75%` líneas/funciones críticas; 0 tests silenciosos sobre stubs sin mock.

### Task 9.2: Playwright E2E, visual, `@media print` y `axe-core` en CI
- [ ] Configurar suite Playwright con `axe-core` en `390×844`, `1024×768`, `1366×768`, `1920×1080` (Papel y Obsidiana) + captura `@media print` (`58 mm`, `80 mm`, `A4`)
- [ ] Agregar job E2E/a11y a `ci.yml` y validar 0 violaciones WCAG 2.2 AA+ críticas/serias
- **Verificación:** job Playwright/a11y verde en CI; `pnpm docs:verificar` en exit 0.

---

## Fase 10 — ARCA/AFIP y Cobros Digitales Reales (Mandato 19)

### Task 10.1: WSAA y WSFEv1 reales (RG 5616 / RG 5614)
- [ ] Implementar firma CMS/PKCS#7 real, cliente HTTPS/SOAP (con TLS estricto y timeouts) y cache persistente real de `arca_tokens_ta` (cifrado en reposo)
- [ ] Implementar `FECompUltimoAutorizado`, `FECAESolicitar`, `AlicIva`, `CbtesAsoc` (NC), DNI tipo `96`, `CondicionIVAReceptorId` obligatorio (RG 5616) y Transparencia Fiscal (RG 5614)
- [ ] Corregir QR fiscal v1 (`ar.gob.arca`, importe exacto sin `f64`) y recién entonces habilitar `ambiente == "produccion"` detrás de validación explícita de homologación previa
- **Verificación:** emisión real exitosa en ambiente **Homologación** ARCA (Factura A/B/C + NC + QR verificable) y tests de error/reintento offline en `cola_arca`.

### Task 10.2: Transferencias 3.0 COELSA y Mercado Pago real
- [ ] Corregir EMVCo TLV por longitud de caracteres + GUI oficial COELSA/CUIT/CBU-CVU + render QR SVG local
- [ ] Integrar OAuth/Orders/estado de cobro Mercado Pago (o deshabilitar explícitamente con mensaje claro si no hay credenciales) y evaluar firma Authenticode del instalador Windows
- **Verificación:** payload EMVCo validado con lector/parser CRC-16 y flujo de cobro verificado en sandbox MP.

### Checkpoint Final (v1.0.0)
- [ ] Todos los checks de `ci.yml`, Playwright/`axe-core`, `cargo audit` y `pnpm audit` verdes
- [ ] `docs/MATRIZ_CUMPLIMIENTO_NORMAS.md` sin ítems Críticos en `Incumple`/`Simulado`
- [ ] Tag `v1.0.0` publicado vía `release.yml`, `latest.json` y `SHA256SUMS.txt` verificados en vivo
