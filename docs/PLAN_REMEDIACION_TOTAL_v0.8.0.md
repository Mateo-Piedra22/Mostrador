# Plan Maestro de Remediación Total — Mostrador (`v0.8.0`)

**Fecha:** 2026-12-28 · **Base auditada:** `v0.7.0` (`HEAD ffedeed`) · **Idioma obligatorio:** `es-AR`  
**Alcance:** Auditoría integral en frío de **todo** el repositorio: estilos y primitivas UI (**42 archivos**), paneles de gestión/contextos/`src/lib/` (**51 archivos**), backend Rust completo + **16 migraciones SQL (`001`–`016`)**, scripts de verificación, workflows CI/CD, capturas reales en Chromium vía Playwright, y los **5 ejes adicionales** exigidos por el usuario (actualizador directo con progreso, changelogs en Configuración, armonización total de bloques/tablas/pestañas, rediseño agrupado de `MenuUsuario`, y erradicación de hardcodeos/estilos inline con SSOT obligatorio).

> **Estado final (2026-12-29):** **EJECUTADO AL 100 % EN `v0.8.0` (Fases F1–F8 completadas y verificadas en verde).** `157/157` tests Rust (`--locked`), `296/296` tests Vitest (`76,39%` líneas), `32/32` tests Playwright E2E (`960×640`, cero `waitForTimeout`), `148/148` comandos IPC, `59` tablas / `66/66` FKs (`001–017`), `data/` archivada fuera de OneDrive.

---

## 1. Portada y Veredicto Ejecutivo

### 1.1 Conteo consolidado de hallazgos verificados

| Capa auditada | Críticos | Altos | Medios | Bajos | Total aprox. |
| --- | :---: | :---: | :---: | :---: | :---: |
| UX/UI, CSS, Top Layer, Impresión y POS Core | 8 | 21 | 21 | 16 | 66 |
| Gestión Frontend, Estado React y Contratos IPC | 6 | 20 | 18 | 12 | 56 |
| Backend Rust, SQLite (`001`–`016`), Seguridad, ARCA y Periféricos | 9 | 32 | 23 | 9 | 73 |
| **Total consolidado (con cruces entre capas)** | **23** | **73** | **62** | **37** | **195** |

A esto se suman los **5 ejes transversales** detallados en §2:
1. **Actualizador automático directo** (auto-check, progreso en vivo, descarga e instalación con confirmación y RBAC).
2. **Changelogs y Novedades en Configuración** (parseo SSOT de `CHANGELOG.md` + notas de nueva versión en JSX declarativo seguro).
3. **Armonización estructural de todas las vistas, bloques, pestañas y tablas** (14 fallas globales + rediseño vista por vista de las 13 vistas).
4. **Rediseño compacto y agrupado del dropdown de perfil (`MenuUsuario`)** (sin lista plana de 18 ítems y visible en `< 1024px`).
5. **Erradicación de hardcodeos, 233 estilos inline y blindaje SSOT obligatorio** (`fixtures/contratos.json` + 100 % dinámico desde BD/config + gates automáticos).

### 1.2 Diagnóstico crudo: por qué hoy "todo está en verde" pero la app falla en mostrador

Actualmente los checks reportan PASS (`tsc`, `eslint`, `verificar-ui`, `verificar-ipc`, `docs:verificar`, `156` tests Vitest, `123` tests Rust, `25` tests Playwright), pero **ese verde es engañoso**:

- **Cobertura frontend real maquillada (`55,68 %` líneas / `47,27 %` funciones):** los pisos en `vitest.config.ts` (`56/55/52/46`) dejan sin pruebas reales a módulos críticos: `PanelConfiguracionComercio` (`0 %`), `TabUsuarios` (`0 %`), `TabAvanzado` (`0 %`), `TabModulosSku` (`0 %`), `TabCobrosHistorial` (`0 %`), `TabImportacionCsv` (`1,8 %`), `AsistenteInicial` (`2,2 %`), `TabAuxiliares` (`4,3 %`), `PanelCaja` (`17,5 %`), `PanelImpresionEtiquetas` (`18,5 %`) y `PanelClientes` (`25,1 %`).
- **Playwright con falsos positivos comprobados en capturas reales:**
  - `tests/e2e/visual-a11y.spec.ts` usa `waitForTimeout(250)` en vez de esperar contenido real. En la captura `productos_worst_cajero_1366x768.png`, el test validó *"sin columna Costo"* sobre un `<Skeleton>` de carga vacío antes de que renderizara la tabla.
  - En `reportes_worst_obsidiana_1366x768.png`, un usuario con rol **Cajero** accedió y visualizó todo el P&L (`Ventas netas`, `CMV neto`, `Gastos operativos`, `Resultado neto`) y las **11 secciones** en el sidebar.
  - El viewport mínimo oficial declarado en `src-tauri/tauri.conf.json:15-18` (**`960×640`**) **no se testea nunca** en E2E.
  - Tampoco se prueban flujos reales de Top Layer (toasts sobre `<dialog showModal()>`, `MenuUsuario` dentro del drawer móvil), pago mixto, arqueo con `contadoManual`, devoluciones parciales ni `window.print()` con modal abierto.
- **`scripts/verificar-ipc.mjs` tiene puntos ciegos críticos:** valida nombres top-level `camelCase`, pero no detecta descalces de enums (`condicion_iva` en `TabComercioTicket.tsx`), structs anidados, campos opcionales/nullable ni flags placebo (`actualizar_precio_venta` en Compras).
- **Residuos en OneDrive:** existe una carpeta local `data/` (`mostrador.json`, `.mostrador.lock`, `data/backups/`) sin seguimiento de git dentro del repo en OneDrive, además de `.workbuddy-ai/memory/`.

---

## 2. Arquitectura de Solución para los 5 Ejes Transversales

### Eje 1 — Actualizador directo con descarga, progreso e instalación (`F4`)

#### Las 7 brechas exactas detectadas
1. **Sin auto-check al iniciar ni periódico:** `src/App.tsx:745-777` solo llama `verificarActualizacion()` dentro de `manejarBuscarActualizacion()`, atado exclusivamente al botón `"Buscar actualizaciones"` de `MenuUsuario` (`src/App.tsx:908,1052`).
2. **Toast `actualizacion-disponible` sin acción y fugaz:** `src/App.tsx:758-762` dispara `notificar({ id: "actualizacion-disponible", tono: "info", texto: ... })` sin `accion`, y en `src/lib/avisos.ts:25` el tono `info` se autocierra en **`4.500 ms`**.
3. **`MenuUsuario` re-verifica en vez de actualizar:** `src/componentes/ui/MenuUsuario.tsx:321-330` cambia la etiqueta a `"Actualización disponible"` pero sigue llamando `onBuscarActualizaciones()` en vez de abrir la vista de actualización/descarga.
4. **`PopoverAlertas` es el único con `onInstalarActualizacion`, pero con fallas graves de UX y RBAC:** `src/componentes/ui/PopoverAlertas.tsx:245-258` + `src/App.tsx:926-937`:
   - No muestra `fecha` ni `notas` ni pide `DialogoConfirmacion` antes de reiniciar (puede cortar una venta en curso).
   - `"Más tarde"` ejecuta `setActualizacion(null)` (`App.tsx:934`), **borrando el estado global** en toda la app (desaparece también de `MenuUsuario`).
   - La `X` descarta `"actualizacion"` sin versionar (`App.tsx:582-593`), ocultando también versiones futuras.
   - Muestra el botón `"Actualizar"` a **todos** los roles, aunque `src-tauri/src/actualizador/mod.rs:101` exige `config.manage` (un Cajero recibe error `PermisoDenegado`).
5. **Backend Rust sin progreso ni validación de versión ni shutdown ordenado:** `src-tauri/src/actualizador/mod.rs:134-137` pasa callbacks vacíos `|_, _| {}, || {}` a `download_and_install`; líneas `105-108` vuelven a llamar `updater.check()` desde cero sin validar `version_esperada`; y línea `148` ejecuta `app.restart()` sin llamar `ControlHilosFondo::detener_y_esperar()` (arriesgando cortar workers ARCA/respaldos en vuelo).
6. **Cero UI de actualizaciones en Configuración:** `src/componentes/PanelConfiguracionComercio.tsx:317-326` no tiene pestaña/sección de actualizaciones; `src/componentes/configuracion/TabAvanzado.tsx:31-34` solo muestra un texto estático.
7. **Comportamiento de borrador en releases:** `.github/workflows/release.yml:242` publica como **borrador por defecto** (`releaseDraft: true` en tags `v*`), mientras `src-tauri/tauri.conf.json:50` apunta a `.../releases/latest/download/latest.json`. Hasta promover manualmente el release, GitHub devuelve 404; la UI debe informar este caso con claridad en vez de un error críptico. *(Nota: `src-tauri/capabilities/default.json:8` sí tiene `"updater:default"`.)*

#### Diseño objetivo
- **Contrato de eventos en `fixtures/contratos.json`:** agregar `eventos_actualizador: ["actualizacion://progreso"]` con payload `{ fase: "respaldo" | "descargando" | "instalando" | "reiniciando", bytes_descargados: number, bytes_total: number | null, porcentaje: number | null }`.
- **Backend (`src-tauri/src/actualizador/mod.rs`):**
  - Emitir `actualizacion://progreso` con throttling (~100 ms o 2 %) desde los callbacks de `download_and_install`.
  - Soportar parámetro opcional `version_esperada: Option<String>` en `instalar_actualizacion` para abortar si cambió la versión remota respecto a lo confirmado por el usuario.
  - Llamar `ControlHilosFondo::detener_y_esperar()` antes de `app.restart()`.
  - Devolver mensaje honesto en `error` cuando `latest.json` no exista o el release sea borrador / no haya conexión.
- **Estado unificado en frontend:**
  - Auto-check **una sola vez al iniciar sesión** (delay no bloqueante de `5 s`, solo en `enEntornoTauri()`, silencioso si falla por red; toggle opcional *"Buscar actualizaciones automáticamente"* en Configuración).
  - Separar `actualizacion` (estado real persistido en memoria) de `actualizacionPospuestaVersion` (solo oculta el badge/toast para esa versión exacta, **nunca** oculta una versión más nueva).
  - Toast `actualizacion-disponible` con duración extendida y botón de acción `"Ver novedades e instalar"` (navega a Configuración → `Actualizaciones y Novedades`).
  - `PopoverAlertas`: si `puede("config.manage")`, muestra botón `"Ver novedades e instalar"` + fecha + resumen; si NO tiene `config.manage`, muestra aviso informativo `"Hay una nueva versión disponible. Avisá a un administrador para instalarla."` sin botón de descarga.
  - `MenuUsuario`: si `hayActualizacion`, al hacer clic navega directo a Configuración → `Actualizaciones y Novedades`.
  - `DialogoConfirmacion` antes de instalar advirtiendo que se generará respaldo previo `pre_update` y se reiniciará la aplicación (bloqueando o advirtiendo si hay venta en curso).

---

### Eje 2 — Changelogs y Novedades en Configuración (`F4`)

- **SSOT único:** embeber `CHANGELOG.md` en tiempo de compilación en Rust:
  ```rust
  const CHANGELOG_MD: &str = include_str!("../../../CHANGELOG.md");
  ```
- **Nuevo comando IPC `obtener_historial_cambios()`** (accesible con sesión o pre-login):
  - Parsea `## [X.Y.Z] (-|—) YYYY-MM-DD` (tolerando tanto `-` de `0.7.0` como `—` de `0.6.0`/`0.5.0`/`0.4.0` generado por `cliff.toml:12`), citas `> ...` y subsecciones `### ...` con ítems `- ...`.
  - Devuelve `Vec<EntradaChangelog>` tipada: `{ version, fecha, resumen, secciones: [{ titulo, items }] }`.
  - Incluye unit tests Rust verificando el parseo real del `CHANGELOG.md` embebido.
- **Renderizado seguro:** 100 % JSX declarativo (cero `dangerouslySetInnerHTML`, compatible con `scripts/verificar-ui.mjs`).
- **Nueva pestaña `Actualizaciones y Novedades` (`TabActualizaciones.tsx`) en `PanelConfiguracionComercio.tsx`:**
  - Visible para todos los roles (solo lectura de versión + changelog para cajeros; botón de instalación habilitado solo con `config.manage`).
  - 4 bloques armónicos:
    1. **Estado actual:** versión instalada (`VERSION_APP`), último chequeo, toggle auto-check, botón `"Buscar actualizaciones"` y botón `"Descargar e instalar vX.Y.Z"` (cuando `disponible`).
    2. **Progreso en vivo:** visible durante `respaldo` → `descargando` → `instalando` → `reiniciando` (`role="progressbar"`, `aria-valuenow`, texto de bytes/porcentaje).
    3. **Nueva versión disponible:** `version_nueva`, `fecha` y notas de `actualizacion.notas` (generadas por `git-cliff`).
    4. **Historial de versiones (Changelog local):** acordeón `<details>` con la versión actual abierta por defecto (`0.7.0`, `0.6.0`, `0.5.0`, `0.4.0`) y badge `"Instalada"` en `VERSION_APP`.
- **Deep-link:** registrar tab destino en `src/lib/navegacion.ts` para navegar directo a `configuracion → actualizaciones` desde `MenuUsuario`, toast y `PopoverAlertas`.

---

### Eje 3 — Armonización Total de Bloques, Tablas y Pestañas Frontend (`F2`)

#### Las 14 fallas estructurales globales
1. **Doble encabezado en las 10 vistas:** `App.tsx:928` (`header.vista-header`) ya muestra `TITULOS_VISTA[vista]` y debajo cada panel repite `.encabezado-pagina > h1 + p`, perdiendo `85–100 px` verticales sobre el fold.
2. **`<h2>` / `<h3>` gigantes sin `.card-head`:** `base.css:541-551` solo estiliza `.card-head h2`. En 15+ archivos (`PanelCaja`, `TabProductos`, `TabAuxiliares`, `TabAumentos`, `TabBalanzasPromos`, `PanelCompras`, `FormNuevaCompra`, `PanelReportes`, `PanelImpresionEtiquetas`, `TabColaArca`, `TabTransferenciasMp`, `TabAvanzado`, `TabComercioTicket`, `ModalEscanerMovil`), los `<h2>` heredan `1.5em` y `margin-block: 0.83em` del navegador.
3. **`.panel-dos-columnas.solo-wide` roto en `1280–1366px` y `>= 1440px`:** `base.css:938-941` aplica `max-height: var(--tabla-max-h-sec)` (`28dvh` ≈ `179–200px`) **sin** condicionar a `@media (min-width: 1440px)`, castrando tablas apiladas (Devoluciones, Arqueo). En `>= 1440px`, comprime tablas de 7–8 columnas en `~430px`.
4. **Abuso de `.modulos-grid` (`minmax(240px, 1fr)`) para formularios y cards completas:** en `TabAuxiliares`, `TabBalanzasPromos`, `TabTransferenciasMp`, `PanelCaja`, `TabRoles` y `ModalEscanerMovil` comprime formularios y deja huecos blancos gigantes entre cards de altura desigual.
5. **`.acciones-fila > input, .acciones-fila > select { flex: 1 1 150px }` (`base.css:627-631`):** estira campos cortos (monto, porcentaje, tipo) al mismo ancho que campos largos (concepto, nombre), aplastando botones vecinos.
6. **`.form-grid` con campos huérfanos estirados al 100 %:** `repeat(auto-fit, minmax(210px, 1fr))` deja 1 campo suelto ancho en formularios de 3, 5, 7, 9, 13 o 16 campos.
7. **Tablas crudas y virtualizada rota:** `PanelReportes` (×4) y `PanelImpresionEtiquetas` (×2) usan `<table className="data">` crudo sin `TablaDatos`, sin `text-align: right` en números ni `data-label`. En `TabProductos`, `@container (min-width: 640px)` (`ui.css:912-917`) **pisa el layout desktop** limitando SKU (`76px`), Categoría (`76px`), Stock (`48px`), Precio (`88px`) y Costo (`72px`) incluso en Full HD.
8. **Celdas `Acciones` sobrecargadas:** `PanelPresupuestos`, `PanelClientes`, `PanelCompras`, `TabColaArca` y `TabCobrosHistorial` meten 2–4 botones con texto completo (`flex-shrink: 0`), forzando scroll horizontal o filas dobles.
9. **`data-densidad="compacta"` inconsistente (`base.css:1045-1051`):** achica inputs dentro de `.campo` pero deja los sueltos en `40px`, desalineando barras y filtros.
10. **Sistemas de 2 columnas duplicados:** `.pos-grid` (`base.css:1182-1187`) compite con `.panel-dos-columnas` con distintos breakpoints y proporciones.
11. **Pestañas anidadas (`Tabs` dentro de `Tabs`):** `PanelConfiguracionComercio.tsx:311-381` muestra 8 tabs con `PanelArcaCobros` (6 sub-tabs) y `PanelSeguridad` (4 sub-tabs) adentro, además de tener `Facturación` duplicada en el sidebar principal.
12. **`scrollbar-gutter: stable` en `.table-wrap` y `.lista-scroll`:** reserva una franja vacía a la derecha incluso cuando no hay scroll.
13. **`FiltrosColapsables` y `DateRangePicker` desalineados:** `SegmentedControl` de 4 opciones se aplasta en `minmax(160px, 1fr)` y `DateRangePicker` envuelve presets en 2 filas irregulares.
14. **Falta de estados `loading` (`Skeleton`) en paneles core:** `PanelPos`, `PanelCaja`, `PanelVentas`, `PanelClientes` y `PanelPresupuestos` flashean estados vacíos falsos o *"Abrir turno"* mientras cargan.

#### Sistema de layout unificado objetivo
- **`<PageHeader>` único:** `header.vista-header` muestra el título compacto en móvil (`< 1024px`), alertas, escáner y `Buscar Ctrl+K`; `<PageHeader>` único (o título unificado en desktop) aporta subtítulo corto, badges y `acciones` a la derecha sin duplicar.
- **`<KpiStrip>`:** `repeat(4, minmax(0, 1fr))` en `>= 1024px`, `2` en `< 1024px`, `1` en `< 420px`. Variante `.metric-val-compacta` para drawers (elimina `fontSize` inline).
- **Reset `.card > h2, .card > h3` + `<SeccionCard>`:** `margin: 0; font-size: 1.02rem; font-weight: 700;` + cabecera unificada `titulo`, `subtitulo`, `acciones`.
- **Grilla `.grid-12` + `.form-grid-{2,3,4}` + `.toolbar-inline`:** reemplaza `.panel-dos-columnas`, `.pos-grid` y el abuso de `.modulos-grid`. Quitar `max-height: var(--tabla-max-h-sec)` cuando la columna se apila en 1 columna. Ampliar `.contenido` a `max-width: 1440px` (o `100%` con padding fluido). Quitar `flex: 1 1 150px` global de `.acciones-fila > input/select`.
- **`<TablaDatos>` estandarizada:** agregar `ancho?`, `minAncho?`, `nowrap?`, `tipo?: "texto" | "numero" | "codigo" | "estado" | "acciones"`, `ocultarEnMovil?`. Regla: en `acciones`, máximo **1 botón con texto + resto `btn-icon` con `title`/`aria-label`**; números alineados a la derecha con padding de respiro respecto a la columna siguiente; empty state con `<EmptyState>` compacto.
- **`.drawer-footer` sticky obligatorio** en `DrawerProducto`, `PanelClientes`, `DrawerProveedor` y `TabUsuarios`.
- **`data-densidad="compacta"`** cubriendo también inputs sueltos y buscadores fuera de `.campo`.

#### Rediseño concreto de las 13 vistas

| Vista | Problema clave actual | Armonización objetivo |
| --- | --- | --- |
| **1. POS (`PanelPos`)** | Footer rígido expulsa `F12`, 2 tarjetas en `1280×800`, 1 col en `1024×768`, tabs móviles en `960×640`, `.pos-shortcuts` recorta `F12`, `En espera` sin scroll. | 2 columnas reales desde `960px` (sidebar colapsada auto), header ticket compacto (`⋯`/iconos), `En espera` scrollable horizontal, controles secundarios colapsables garantizando `>= 220px` al carrito, `.pos-shortcuts` completo sin recorte. |
| **2. Ventas (`PanelVentas`)** | `.panel-dos-columnas.solo-wide` corta Devoluciones a `28dvh` y aplasta Ventas (8 cols); `DateRangePicker` raro; Drawer mezcla acciones. | **Tabs `Ventas \| Devoluciones`** a 100 % de ancho, `<KpiStrip>` arriba, Drawer con acciones agrupadas (izq.: imprimir/QR; der.: `Anular` destructivo) y form devolución en `form-grid-3` + `.drawer-footer`. |
| **3. Caja (`PanelCaja`)** | `metric-grid` 3+1 huérfana; arqueo 1 col desperdiciada; form turno cerrado desalineado; `h2` gigantes; tabla historial sin badges. | `<KpiStrip>` 4 cols full-width arriba; **tabs `Turno actual \| Historial de turnos`**; en Turno actual split 7/5 (`Movimientos` con `.toolbar-inline` \| `Arqueo` en grid 2 cols compacta con total sticky). |
| **4. Clientes (`PanelClientes`)** | Drawer sin secciones ni `.drawer-footer`; `tipo` crudo en Libro; `acciones-fila` desalineada en pagos. | `<PageHeader>` + `<KpiStrip>` deuda; Drawer agrupado (`Identidad`, `Contacto`, `Crédito y notas`) + `.drawer-footer`; Libro con `.toolbar-inline` y `<BadgeEstado>` para `tipo`. |
| **5. Presupuestos (`PanelPresupuestos`)** | 4 botones de texto en `Acciones` (~350px); `SegmentedControl` aplastado en filtros; `metric-grid` en Drawer. | Solo `Cargar en POS`/`Reabrir` con texto + `btn-icon` para Ver/Imprimir/Borrar; `<SegmentedControl>` de estado visible arriba; totales en bloque resumen derecho compacto. |
| **6. Catálogo (`PanelCatalogo` + 5 subtabs + `DrawerProducto`)** | `virtual-fila-grid` aplasta Precio/Stock/SKU/Categoría; Kardex enterrado abajo; `TabAuxiliares` 3 cols desiguales; `TabAumentos` trunca y aplasta historial; `TabBalanzasPromos` hueco enorme; `DrawerProducto` con `gridColumn: "1 / -1"` en botones agregar. | Redefinir `.virtual-fila-grid` (`110px minmax(200px,2fr) minmax(120px,1fr) 68px 118px 104px 88px`); Kardex como tab/drawer; `TabAuxiliares` 2 arriba + IVA abajo; `TabAumentos` 8/4 arriba + tablas full-width abajo; `TabBalanzasPromos` 2 filas full-width; `DrawerProducto` con `.drawer-grid-2` y filas inline sin botones gigantes. |
| **7. Compras (`PanelCompras` + `FormNuevaCompra` + `DrawerProveedor`)** | `Nuevo proveedor` visible en tab Compras; doble buscador (input + `Combobox`); `Agregar renglón` suelto; 3 botones texto en `Proveedores`; Drawer sin `.drawer-footer`. | Acción contextual según tab; unificar búsqueda en único `Combobox`; fila de carga proporcional (`[Producto 2fr \| Cant \| Costo \| (+Lote/Vto) \| + Agregar]`); `Origen` como badge; DrawerProveedor agrupado con `.drawer-footer`. |
| **8. Reportes (`PanelReportes`)** | En `< 1440px` `Período y exportación` se cae **al final del reporte**; 6 `h2` gigantes; 4 tablas crudas sin `TablaDatos` ni alineación derecha; duplica medios de pago. | Barra de período/export **fija arriba**; `<KpiStrip>` 4 cols; fila 6/6 (`Medios de pago` + `Valorización` con `metric-cell`); `Ranking ABC`, `Stock bajo` y `Vencimientos` full-width en `<TablaDatos>`. |
| **9. Etiquetas (`PanelImpresionEtiquetas`)** | `FormularioImpresora` come 320px arriba; vista previa cortada a `28dvh`; 6 inputs sin `<label>`; 2 tablas crudas. | **Tabs `Etiquetas \| Impresora y cajón`**; split 7/5 con vista previa `60dvh` (`sticky-aside`); form manual con labels explícitos; ambas tablas migradas a `<TablaDatos>`. |
| **10. ARCA/Cobros (`PanelArcaCobros` + 3 subtabs)** | Tabs anidados si entra por Configuración; `.modulos-grid` deja hueco vacío sin QR; `TabColaArca` 8 cols apretadas; `TabMercadoPago` baja botones sin motivo. | Quitar duplicación de tabs anidados; grid 7/5 en `TabTransferenciasQr` con `EmptyState`; `TabConfigFiscal` en `form-grid-3` (6 campos sin huérfano); `TabColaArca` compactada y con `alineacion: "right"`. |
| **11. Seguridad (`PanelSeguridad` + 3 subtabs)** | Tabs anidados; `Políticas` estira 3 inputs numéricos a 310px; `TabRoles` huecos desiguales; `TabAuditoria` sin filtros ni wrap. | `Políticas` en `repeat(3, minmax(150px, 220px))`; `TabRoles` **Master/Detail** (`aside` roles 220px + matriz permisos 2 cols); `TabAuditoria` con `FiltrosColapsables` + `overflow-wrap: anywhere`; `TabUsuarios` con `.drawer-footer`. |
| **12. Configuración (`PanelConfiguracionComercio` + 3 subtabs + nueva `Actualizaciones`)** | 8 tabs horizontales con scroll + tabs anidados adentro; `TabComercioTicket` 16 campos sin agrupar (~1100px) con preview cortando A4; `Limpiar huérfanas` duplicado. | Rail vertical de navegación (`220px`) o 6 tabs sin anidar (dejando `Facturación` y `Seguridad` como vistas de 1.º nivel); `TabComercioTicket` en 3 `FormSection`s + preview sticky escalada en A4; quitar botón duplicado; agregar **`Actualizaciones y Novedades`**. |
| **13. Compartidos (`FormularioImpresora`, `SeccionRespaldos`, `ModalEscanerMovil`)** | `FormularioImpresora` checkboxes desalineados; `SeccionRespaldos` 2 inputs al 50%; `ModalEscanerMovil` 5 cards largas, Vía A/B desparejas, doble tabla conteo y métricas desbordadas. | Agrupar `FormularioImpresora` (`Conexión`, `Hardware`, `Pruebas`); compactar política de `SeccionRespaldos`; en `ModalEscanerMovil` Vía A/B simétricas con `margin-top: auto`, tabla conteos unificada con toggle `Detalle/Resumen`, separar tonos de prueba del `Guardar`. |

---

### Eje 4 — Rediseño Agrupado y Compacto del Dropdown de Perfil (`MenuUsuario`, `F1`)

#### Problema actual (`src/componentes/ui/MenuUsuario.tsx:177-357`)
- Lista plana de **18 botones + 4 separadores + 4 títulos** (~680px de alto → scroll forzado en `640–800px`).
- **Cero indicador visual** de opción activa (`[aria-checked="true"]` no tiene check ni estilo en `ui.css:109-135`).
- Usa `temaPreferido === "obsidiana"` en vez de `temaEfectivo` (etiquetas equivocadas en modo `"sistema"`).
- Hace `createPortal(..., document.body)` con `z-index: 90` **atrapado detrás del `<Drawer>` móvil (`showModal()`)** en `< 1024px` (`960×640`), impidiendo cerrar sesión, bloquear o cambiar preferencias.

#### Diseño objetivo (`width: 288px`, alto `~340–380px`, cero scroll en `640px`)
- **Top Layer seguro:** si está dentro de un `<dialog>` abierto (`Drawer` móvil), renderizar el popover **dentro del propio `<dialog>`** (o usar Popover API `popover="auto"` en Top Layer) para que nunca quede detrás del backdrop.
- **3 bloques claros y agrupados:**
  1. **Identidad:** Avatar + Nombre + Rol + badge `v0.7.0` (o pill clicable `"vX.Y.Z disponible"` si hay actualización).
  2. **Apariencia (controles compactos horizontales, NO lista vertical):**
     - **Tema:** `SegmentedControl` compacto de 3 opciones (`Papel` / `Obsidiana` / `Sistema`) con iconos `Sun`/`Moon`/`Monitor`.
     - **Paleta:** fila de 3 swatches visuales circulares/pill (`Cobalto`, `Lino`, `ArgenPOS`) con marca `Check` activa y nombre dinámico según **`temaEfectivo`**.
     - **Densidad:** `SegmentedControl` de 2 opciones (`Cómoda` / `Compacta`).
     - **Posición de avisos:** grilla visual compacta `3×2` de 6 mini-botones representando las esquinas/centros de la pantalla (con `aria-label` y estado activo claro), reemplazando 6 filas de texto largas.
  3. **Acciones:**
     - `Actualizaciones y novedades` (navega directo a Configuración → Actualizaciones; con punto si `hayActualizacion`).
     - `Atajos de teclado (?)`.
     - Separador.
     - `Bloquear pantalla (Ctrl+L)`.
     - `Cerrar sesión` (estilo destructivo sutil).

---

### Eje 5 — Erradicación de Hardcodeos, 233 Estilos Inline y SSOT Obligatorio (`F6`)

#### 5.1 Colores y tokens (`tokens.css` y archivos externos)
- **`src/estilos/tokens.css`:**
  - Redefinir `--cat-default-bg` y `--cat-default-ink` en `obsidiana` (hoy son cuadrados blancos/celestes encandilantes en `pos_obsidiana_1366x768.png`).
  - Redefinir `--backdrop` y `--shadow-sm/md/lg` en `obsidiana`, `lino` noche y `argenpos` noche.
  - Elevar `--line` en los **6 temas/paletas** para cumplir **WCAG 1.4.11 (`>= 3:1`)**: hoy mide `1,80` (Papel), `1,89` (Obsidiana), `1,79` (Lino Papel), `1,78` (Lino Noche), `1,73` (ArgenPOS Papel), `1,93` (ArgenPOS Noche) y `--paper-line` `1,48`.
- **`src/componentes/ui/CodigoQr.tsx:30`:** eliminar colores nombrados `fill="white"` / `fill="black"` en `construirSvgDescarga()` (evaden `verificar-ui.mjs`); leer desde `tokens.css` (`--paper-pure-bg` / `--paper-pure-ink`).
- **`src-tauri/src/db/semilla.rs:326`:** corregir `color = 'a'` (no existe en `COLORES_CATEGORIA` ni `MAPA_COLORES_LEGACY`) a `'var(--cat-1)'` o clave semántica SSOT `'cat-1'` y migrar categorías legadas.
- **`src-tauri/src/escaner/webapp_movil.rs:141-172`:** sincronizar colores hex (`#0f172a`, `#1e293b`, `#16a34a`, `#dc2626`, `#fbbf24`, etc., que hoy ni coinciden con `--ok`/`--err` de Obsidiana) con `tokens.css` vía `fixtures/tokens.json` o `build.rs`.
- **`src-tauri/src/impresion/etiquetas.rs:183,256`:** extraer helper único `renderizar_svg_etiqueta` con constantes compartidas.
- **`index.html:7`:** alinear `<meta name="theme-color" content="#f4f5f7">` mediante script anti-FOUC mínimo o cache de tema para evitar flash claro en Obsidiana.

#### 5.2 Migración de `202` `style={{...}}` + `31` `style={var}` (`233` usos en `41` archivos)
Prioridad por volumen:
- `PanelPos.tsx` (`37`) → `.pos-linea-nombre`, `.pos-linea-meta`, `.pos-desc-input`, `.pos-ctrl-compacto`, `.pos-resumen-estado`, `.pos-tramo-select`.
- `TabProductos.tsx` (`20`) → `.num`, `.truncar`, `.icono-fijo` y reglas de `.virtual-fila-grid` en CSS (conservar solo `height`/`transform` virtualizado).
- `ModalEscanerMovil.tsx` (`15`) → clases de grillas, encabezados y Vía A/B simétricas.
- `DrawerProducto.tsx` (`14` + `20` `style={var}`) → eliminar `ESTILO_CAMPO_DRAWER`/`ESTILO_BOTON_FILA` usando `.campo-full` / `.toolbar-inline`.
- `PanelImpresionEtiquetas.tsx` (`9`) → `.input-copias-sm` y `.etiquetas-preview-scroll`.
- `TabBalanzasPromos.tsx` (`8`) → `.input-num-sm`.
- `PopoverAlertas.tsx` (`8`) → mover estilos de `.popover-alertas-snooze` a `ui.css`.
- `PanelPresupuestos.tsx` (`7+1`), `TabAumentos.tsx` (`7`, `.resumen-dl`), `PanelVentas.tsx` (`6`, `.metric-val-compacta`), `ComprobanteImprimible.tsx` (`6`, `.comp-qr-vacio`, `.comp-seccion-sep`), `SelectorImagenProducto.tsx` (`5`), `PaletaComandos.tsx` (`5`), `TabAuxiliares.tsx` (`4`, `.cat-swatch`), `PanelClientes.tsx` (`4+1`), `TabTransferenciasMp.tsx` (`4`), `Combobox.tsx` (`4`), `App.tsx` (`4`, `.drawer-sidebar-wrap`).
- Únicos `style={var}` permitidos: `AvisosToast.tsx` (`VARIABLES_SONNER`), `MenuUsuario.tsx` (`posEstilo` si usa coordenadas dinámicas), `TablaDatos.tsx` (`maxHeight` opcional) y virtualización en `TabProductos.tsx`.

#### 5.3 SSOT Contractual (`fixtures/contratos.json` ↔ `src/lib/constantes.ts` ↔ `src-tauri/src/core/contratos.rs`)
Unificar en una sola fuente validada por CI y test Rust:
- `condiciones_iva` (código, `id_arca`, etiqueta larga, etiqueta corta) — **elimina el bug crítico de `TabComercioTicket.tsx:168-170`** y borra duplicados en `impresion_helpers.ts`, `PanelClientes.tsx` y `TabColaArca.tsx`.
- `limites_paginacion` (resolver discrepancias `500/250/200/120/100/50/30/20/12`, copias máx `40`, billetes/TTL `100_000` vs `720`).
- `topes_normativos` (`rg5700_consumidor_final_centavos = 1_000_000_000`, `redondeo_opciones_centavos`, `prefijos_cuit`, `max_pesos_enteros`, `max_cantidad_entera`, `umbrales_cert_arca_dias: { critico: 15, aviso: 30 }` eliminando el `45` divergente de `utilidadesArca.ts:63-68`).
- `estados_*`: `estados_cobro_digital`, `estados_arca`, `estados_serie`, `estados_presupuesto`, `estados_conteo_movil`.
- `eventos_actualizador`: `["actualizacion://progreso"]`.
- `presets_rubro`: eliminar duplicación entre `src/lib/tauri.ts:96-119` y `src-tauri/src/db/semilla.rs:34-114`.
- Alinear `PERFIL_PREVIEW_DEFAULT` (`src/lib/perfil.ts`) con los defaults reales de SQL `001`/`007` (`formato_sku_prefijo`, `formato_sku_plantilla`, `alerta_suba_costo_bps`, `politica_cambio`, `encabezado_ticket`, `pie_ticket`).

#### 5.4 Valores 100 % dinámicos desde BD/config
- `billetesRapidos` en `PanelPos.tsx:743-745`: calcular desde la tabla `denominaciones_efectivo` existente en SQLite.
- `clave_sesion_carrito`: obtener de la caja activa (`cajas`) en lugar de `"caja-1"` ×16 en `PanelPos.tsx` y 4 defaults en `src/lib/transacciones.ts`.
- Fondo inicial en `PanelCaja.tsx:42`: sugerir desde el último cierre o configuración (eliminar `"50000"`).
- Medio de pago inicial (`PanelPos.tsx:191`, `PanelVentas.tsx:74`, `PanelClientes.tsx:70`): derivar del primer medio activo según `orden` en `medios_pago` (eliminar `"efectivo"` fijo).
- Umbral de stock bajo: unificar entre `PanelPos.tsx:517,1731` y `reportes/operacion.rs:144` (eliminar fallback mágico `5000` si `stock_min_milli == 0`).
- `respaldo_atrasado_horas`: separar `ultimo_respaldo_hace_horas` y `horas_atraso` en backend y `PopoverAlertas.tsx:235-238`.
- Vista previa de `TabComercioTicket.tsx`: usar `hoyArgentinaYmd()` y usuario de sesión en lugar de `"2026-12-28 10:30"` y `"Mostrador Principal"`.

#### 5.5 Nuevos gates automáticos
- Ampliar `scripts/verificar-ui.mjs`: detectar colores nombrados en CSS/SVG (`white`, `black`, etc.) fuera de `tokens.css` y controlar `style={{...}}` fuera de allowlist dinámica.
- Ampliar `scripts/verificar-ipc.mjs` + test Rust `#[test]` leyendo `include_str!("../../fixtures/contratos.json")`: verificar paridad exacta de `condiciones_iva`, `limites_paginacion`, `topes_normativos`, `estados_*` y `eventos_actualizador`.

---

## 3. Plan de Ejecución por Fases (Compuerta Estricta F1 → F8)

Cada fase debe pasar **al 100 %** sus criterios de aceptación y verificaciones antes de iniciar la siguiente.

### Fase F1 — Top Layer, Impresión Real, RBAC de Navegación y `MenuUsuario` Agrupado
- **Objetivo:** eliminar los bloqueos críticos de usabilidad que hoy hacen invisible el feedback, atrapan al usuario en `< 1024px`, rompen `window.print()` y exponen secciones prohibidas al Cajero.
- **Archivos clave:** `src/componentes/ui/AvisosToast.tsx`, `src/componentes/ui/MenuUsuario.tsx`, `src/componentes/ui/Drawer.tsx`, `src/componentes/ui/PopoverAlertas.tsx`, `src/componentes/ui/useModalAccesible.ts`, `src/componentes/comprobantes/ModalComprobante.tsx`, `src/estilos/base.css`, `src/estilos/ui.css`, `src/estilos/impresion.css`, `src/App.tsx`, `src/lib/atajos.ts`.
- **Cambios concretos:**
  1. Renderizar toasts de forma visible sobre cualquier `<dialog showModal()>` (contenedor en Top Layer / Popover API o migración controlada de capas).
  2. Implementar el nuevo `MenuUsuario` agrupado y compacto (§2 Eje 4), visible dentro del `<Drawer>` móvil en `< 1024px` (`960×640`), usando `temaEfectivo` y con indicador visual activo.
  3. Reparar `impresion.css` + `ModalComprobante.tsx`: resetear `overflow: visible !important` y `max-height: none !important` en `html`, `body`, `dialog.modal-comprobante[open]` y `.modal-body`; ocultar el contenido del panel de fondo cuando imprime un modal; asignar `data-print-mode` también en evento `beforeprint` (`Ctrl+P`).
  4. Reparar `PopoverAlertas`: sacarlo del stacking context `z-index: 20` de `.vista-header` (portal o posicionamiento que no se corte a la izquierda) y corregir `"Indefinido"` → `horas = 24` en `App.tsx:560`.
  5. En `App.tsx`: aplicar **RBAC real en `itemsNav`** (ocultar Compras, Reportes, Facturación, Configuración según permisos); arreglar el orden de efectos para `preferenciasUi.tabs.vista` (`App.tsx:215-241`); agregar estado `cargandoSesion` eliminando el flash autenticado pre-login.
  6. En `useModalAccesible.ts`: filtrar nodos ocultos (`display:none`/`hidden`), no devolver foco a nodos dentro de `<dialog>` cerrados; incluir `pilaCapas` en `esModalActivo()`. En `Drawer.tsx`: agregar guard `onMouseDown` anti-cierre al arrastrar selección de texto.
- **Criterios de aceptación:** toasts visibles sobre `Alta rápida` y `ModalCobroDigital`; cerrar sesión/bloquear/cambiar tema funcional en `960×640` y `390×844`; `window.print()` muestra ticket/A4 completo sin fondo de la app; Cajero no ve Reportes/Configuración si carece de permiso.
- **Verificación:** `pnpm typecheck && pnpm lint && pnpm test:coverage && pnpm build && node scripts/verificar-ui.mjs`.

### Fase F2 — Sistema de Layout Unificado, Tokens WCAG 2.2 AA+ y Armonización de Todas las Pestañas/Tablas
- **Objetivo:** transformar todas las pantallas en un sistema armónico, legible y consistente, sin bloques cortados a `28dvh`, huecos muertos, `<h2>` gigantes ni tablas aplastadas.
- **Archivos clave:** `src/estilos/tokens.css`, `src/estilos/base.css`, `src/estilos/ui.css`, `src/componentes/ui/{TablaDatos,MoneyInput,Combobox,DialogoConfirmacion,DateRangePicker,PaletaComandos,AsistenteInicial,FiltrosBar,Tabs}.tsx`, y las 13 vistas listadas en §2 Eje 3.
- **Cambios concretos:**
  1. Actualizar `tokens.css`: `--line` `>= 3:1` en los 6 temas/paletas, `--cat-default-*` en Obsidiana, `--backdrop` y `--shadow-*` oscuros.
  2. Incorporar `<PageHeader>`, `<KpiStrip>`, reset `.card > h2/h3`, `.grid-12`, `.form-grid-{2,3,4}`, `.toolbar-inline`, `.drawer-footer` sticky obligatorio y `densidad="compacta"` para todos los inputs.
  3. Endurecer primitivas:
     - `MoneyInput`: sanitización, formato, `onBlur`, `onKeyDown`, `ref`.
     - `Combobox`: flip hacia arriba en footers, `onClick` en botón `X`, `ArrowUp` abre listbox, no borrar selección en `onFocus`, eliminar `setTimeout(140)`, permitir crear aunque haya coincidencias parciales.
     - `DialogoConfirmacion`: `peligroso = false` por defecto para acciones no destructivas; foco en input cuando `mostrarMotivo={true}`.
     - `DateRangePicker`: no emitir rangos inválidos (`desde > hasta`), añadir `aria-pressed` y botón limpiar.
     - `PaletaComandos`: loading/error reales, corregir jerarquía ARIA `listbox`, `max-height` + scroll, no robar foco al abrir Drawer destino.
     - `AsistenteInicial`: envolver en `<form>`, foco entre pasos y rollback ante error parcial.
     - `Tabs`: agregar `role="tabpanel"` en los 5 paneles faltantes.
  4. Ejecutar el rediseño vista por vista de la tabla de §2 Eje 3 (des-anidar Configuración, mover filtros de Reportes arriba, pasar Ventas a tabs, arreglar `.virtual-fila-grid`, migrar 6 tablas crudas a `<TablaDatos>`, agregar `Skeleton` en paneles core).
- **Criterios de aceptación:** cero encabezados duplicados, cero `<h2>` sin estilo, cero tablas cortadas a `28dvh` en 1 columna, cero `overflow-x` innecesario en `1024/1280/1366/1920`, contraste `--line >= 3:1`.
- **Verificación:** `pnpm typecheck && pnpm lint && pnpm test:coverage && pnpm build && node scripts/verificar-ui.mjs`.

### Fase F3 — POS de Mostrador Real (`PanelPos.tsx` + `escanerHid.ts` + `ModalCobroDigital.tsx`)
- **Objetivo:** que vender, escanear, aplicar descuentos/listas, cobrar mixto o digital y reimprimir sea rápido, seguro y ergonómico en `960×640` a `1920×1080`.
- **Archivos clave:** `src/componentes/PanelPos.tsx` (modularizar en `pos/{PosCatalogo,PosTicket,PosFooterCobro,ModalAltaRapidaPos}.tsx`), `src/lib/escanerHid.ts`, `src/componentes/ui/ModalCobroDigital.tsx`.
- **Cambios concretos:**
  1. Geometría 2 columnas desde `960px` (colapsando sidebar automáticamente en `< 1100px`), carrito con `>= 220px` garantizados en `720px`, `.pos-shortcuts` sin recorte de `F12 Cobrar`, `En espera` con scroll horizontal y borrado.
  2. Consultar `obtenerTurnoActivo()` y mostrar badge de caja abierta/cerrada + CTA `"Abrir caja"` antes de escanear o cobrar digital.
  3. **Correcciones de dinero y cobro:**
     - Calcular `ajuste_bps` por tramo en **pago mixto** (no `return 0`).
     - Calcular `ivaTotalEstimado` **después** de descuento y ajuste.
     - Calcular vuelto solo sobre tramo efectivo; mostrar `Abona con` + billetes dinámicos solo cuando hay efectivo.
     - Validar `requiere_cliente` antes de `F12`.
     - Agregar UI de **cuotas**, **referencia/cupón**, **variantes**, **series** y **nota por renglón**.
  4. **`ModalCobroDigital`:** prohibir enviar `totalNeto` cuando el tramo mixto está vacío; confirmar/cancelar cobro vivo en `Escape`/`X`; mostrar error de red en polling sin congelar en `"Pendiente"`.
  5. **Estado y ergonomía:** limpiar `listaPrecioId` al confirmar venta o cargar presupuesto; serializar `guardarCarritoActivo`; guard de secuencia en `cargarCatalogoPos`; aviso/paginación >500 productos; limpiar `cantidadesDraft` en `+`/`-`; foco post-venta a `searchRef` + botón `"Imprimir (F10)"` en toast; `F8` abriendo supervisor si falta `pos.discount`; `Alta rápida` con `noValidate`, categoría/IVA/controla_stock y footer fuera del scroll.
  6. **`escanerHid.ts`:** no secuestrar escritura rápida (`"coca"` + Enter/Tab), proteger inputs numéricos del POS, soportar `ev.key === "Dead"` en teclados ES/LATAM y corregir fecha GS1 día `"00"` al último día del mes.
- **Criterios de aceptación:** vender en pago mixto preserva `ajuste_bps`; cerrar `ModalCobroDigital` no deja orden huérfana sin avisar; escribir rápido en el buscador no dispara `Alta rápida`.
- **Verificación:** `pnpm typecheck && pnpm lint && pnpm test:coverage && pnpm build && node scripts/verificar-ui.mjs`.

### Fase F4 — Actualizador Directo con Progreso y Changelogs en Configuración
- **Objetivo:** implementar íntegramente los Ejes 1 y 2 de §2.
- **Archivos clave:** `src-tauri/src/actualizador/mod.rs`, `src-tauri/src/lib.rs`, `fixtures/contratos.json`, `src/lib/tauri.ts`, `src/lib/navegacion.ts`, `src/App.tsx`, `src/componentes/ui/PopoverAlertas.tsx`, `src/componentes/ui/MenuUsuario.tsx`, `src/componentes/PanelConfiguracionComercio.tsx`, nuevo `src/componentes/configuracion/TabActualizaciones.tsx`.
- **Criterios de aceptación:** auto-check silencioso a los `5 s` tras login; toast con CTA directo; `PopoverAlertas` respetando RBAC y sin borrar estado al posponer; `actualizacion://progreso` con barra real; `obtener_historial_cambios()` parseando `CHANGELOG.md` con `-` y `—`; pestaña `Actualizaciones y Novedades` mostrando versión instalada, nueva versión y acordeón de historial.
- **Verificación:** `cargo fmt --check`, `cargo clippy --locked -- -D warnings`, `cargo test --locked`, `pnpm typecheck && pnpm lint && pnpm test:coverage && pnpm build && pnpm docs:generar && pnpm docs:verificar && node scripts/verificar-ipc.mjs`.

### Fase F5 — Remediación de Flujos Operativos y Gestión Frontend
- **Objetivo:** corregir todos los bugs críticos y altos de negocio en los paneles de gestión, contextos e IPC.
- **Archivos clave:** `TabComercioTicket.tsx`, `PanelConfiguracionComercio.tsx`, `TabAvanzado.tsx`, `PanelCaja.tsx`, `PanelVentas.tsx`, `PanelPresupuestos.tsx`, `PanelCatalogo.tsx`, `DrawerProducto.tsx`, `TabBalanzasPromos.tsx`, `TabImportacionCsv.tsx`, `PanelCompras.tsx`, `FormNuevaCompra.tsx`, `PanelArcaCobros.tsx`, `TabColaArca.tsx`, `TabCobrosHistorial.tsx`, `TabTransferenciasMp.tsx`, `PanelSeguridad.tsx`, `TabUsuarios.tsx`, `TabRoles.tsx`, `FormularioImpresora.tsx`, `SeccionRespaldos.tsx`, `PanelReportes.tsx`, `PanelImpresionEtiquetas.tsx`, `ModalEscanerMovil.tsx`, `ContextoPerfil.tsx`, `ContextoSesion.tsx`, `ipc.ts`, `impresion_helpers.ts`, `transacciones.ts`.
- **Cambios concretos:**
  - **Configuración:** corregir valores de `condicion_iva` (`monotributo`, `responsable_inscripto`, `exento`) desde SSOT; separar prefs personales de `perfil_comercio.preferencias_json`; `previsualizarProximoSku` en vivo; confirmar migración `mostrador.json` + limpiar token local al terminar.
  - **Caja:** resolver colisión `contadoManual` vs billetes (`PanelCaja.tsx:188-210`), subtotal por billete, diferencia en vivo, `Confirmar cierre` sin rojo destructivo.
  - **Ventas:** devoluciones con **cantidad parcial**, preview del reembolso, `DialogoConfirmacion`, preseleccionar medio de pago original, `Anular venta` destructivo y ocultar `Reintentar` fiscal en anuladas.
  - **Presupuestos:** confirmar antes de pisar carrito activo (con opción `"Aparcar actual"`) y no refrescar precios de presupuestos vigentes sin preguntar.
  - **Catálogo:** evitar que `DrawerProducto` resetee el formulario al ajustar stock/imagen; validar SKU obligatorio en variantes (no descartar en silencio); mover filtros (`inactivos`, `sin_stock`, `tipo`) a SQL server-side; hidratar nombres de componentes de combos; arreglar `TabBalanzasPromos` (sync async + no corromper `"combo"` a `"nxm"`); mostrar `res.errores` en `TabImportacionCsv` sin borrar texto; desactivar HID global fuera de pestaña Productos.
  - **Compras:** arreglar checkbox placebo `"Recalcular precio de venta"` (UI real o remover hasta implementar); nunca pisar costo a `\$0,00` sin `catalog.see_cost` ni hardcodear `actualizar_costo: true`; avisar antes de desmontar `FormNuevaCompra` al cambiar pestaña; refrescar saldo en Drawer proveedor; opción pagar de caja al saldar; detalle de ítems en historial.
  - **ARCA / Seguridad / Impresora / Reportes / Etiquetas / Escáner:** reportar fallos parciales de `Promise.allSettled` en `PanelArcaCobros`; corregir `falloTotal` en `PanelSeguridad`; errores inline dentro de `TabUsuarios` Drawer; locks + confirmaciones en `TabColaArca`, `TabCobrosHistorial` y `TabRoles` (`guardandoRol`); alinear RBAC de `FormularioImpresora` (`config.manage` / `cash.movement`); quitar tope `12` y deformación SVG en Etiquetas; lock de polling + evitar re-render 1 Hz + confirmar descarte de conteos en `ModalEscanerMovil`; `ContextoPerfil` con guard de secuencia y `ContextoSesion` con `useMemo`; timeout y dedup de sesión inválida en `ipc.ts`; `impresion_helpers.ts` formateando `condicion_iva`; alinear tipos TS ↔ Rust nullable.
- **Verificación:** `pnpm typecheck && pnpm lint && pnpm test:coverage && pnpm build && node scripts/verificar-ipc.mjs`.

### Fase F6 — Erradicación de Hardcodeos, Migración de 233 Estilos Inline y Blindaje SSOT
- **Objetivo:** implementar íntegramente §2 Eje 5 (`fixtures/contratos.json`, `constantes.ts`, `contratos.rs`, tokens sincronizados en `webapp_movil.rs`/`CodigoQr.tsx`/`semilla.rs`, reemplazo masivo de `style={{}}` por CSS semántico, valores 100 % dinámicos desde BD y gates `verificar-ui`/`verificar-ipc` endurecidos).
- **Verificación:** `node scripts/verificar-ui.mjs`, `node scripts/verificar-ipc.mjs`, `cargo test --locked` (incluyendo test de paridad contra `fixtures/contratos.json`), `pnpm test:coverage`, `pnpm build`.

### Fase F7 — Blindaje Crítico Backend Rust, SQLite (`017`), ARCA, Mercado Pago, Seguridad y Periféricos
- **Objetivo:** cerrar los **9 críticos** y **altos** verificados en backend.
- **Sub-bloques:**
  1. **ARCA (`wsfe.rs`, `transporte.rs`, `certificados.rs`):** distinguir código `602`/`R` de HTTP 500/Faults en `FECompConsultar`; calcular `ImpNeto`/`ImpIVA` desde `SUM(AlicIva)`; cancelar/programar NC también para estado `'en_proceso'` al anular venta; corregir RG 5616 en Factura B y bloquear ventas `\$0,00`; usar `CbteFch` en QR recuperado; quitar *head-of-line starvation* (`WHERE proximo_reintento_en <= ... LIMIT 100`); parsear `<faultstring>`; allowlist `condicion_iva`; verificar par `.key` ↔ `.pem`; `transporte.rs` con allowlist de host, sin redirects HTTPS→HTTP y cota de tamaño.
  2. **Mercado Pago (`mercadopago.rs`):** `mapear_estado_mp` inspeccionando `payment.status` real (no aprobar `FINISHED` rechazado); validar idempotencia/monto **antes** del `POST` HTTP; no sobrescribir `'aprobado'` al cancelar.
  3. **SQLite, recuperación y migración `017` (`db/mod.rs`, `migraciones.rs`, `respaldos.rs`, `017_*.sql`):** abortar restauración si falla borrar `-wal`/`-shm`; nunca dejar `*guard` en `:memory:`; rechazar respaldos de esquema más nuevo; no silenciar fallo en `empaquetar_imagenes_zip`; reemplazar `ON DELETE CASCADE` peligrosos (`proveedor_movimientos`, `movimientos_stock`, `historial_precios`, `producto_series`) por `RESTRICT`, añadir FKs en `medio_pago_codigo` y `CHECK`s faltantes; unificar `.sql` con `migraciones.rs`.
  4. **Seguridad, transacciones y logging (`seguridad/mod.rs`, `logging.rs`, `comandos/*`, `imagenes.rs`):** expiración de sesión *fail-closed* y `seguridad_activa` *fail-closed*; envolver en `conn.transaction()` `guardar_rol`, `guardar_usuario`, `actualizar_config_seguridad`, `retomar_carrito`, `guardar_cliente` y `guardar_config_impresora`; bloquear escalamiento `users.manage` → `admin`; arreglar `sanitizar_texto` para JSON `"token": "secreto"`; cerrar DoS sin auth (`obtener_estado_sistema(verificar_integridad=true)`, `cerrar_sesion`); sacar Argon2id, decodificación WebP e impresión TCP/Spooler fuera de `Mutex<Connection>` / hilo IPC síncrono.
  5. **Windows deadlock (`arca/secretos.rs`, `impresion/escpos.rs`):** leer `stdout`/`stderr` concurrentemente (hilos lectores) **antes** de `wait()` para evitar deadlock del pipe de 4 KiB con claves RSA o múltiples impresoras.
  6. **Negocio y periféricos (`ventas.rs`, `devoluciones.rs`, `caja.rs`, `clientes.rs`, `compras.rs`, `importacion_csv.rs`, `comprobante.rs`, `pnl.rs`, `escaner/*`, `escpos.rs`):** cerrar bypass de promociones sin `producto_id`; corregir ganancia con devoluciones parciales en `listar_ventas`; no confiar en nombres/SKU del cliente; combos recursivos + FEFO + `.optional()?` en devolución; no marcar series FIFO con módulo apagado; validar medio de reembolso en devoluciones; `es_arqueo_ciego` *fail-closed* y suma correcta de denominaciones duplicadas; `anonimizar_cliente` sin tocar facturas con CAE; `compras.rs` exigiendo `catalog.edit` para cambiar precios; `importacion_csv.rs` exigiendo `catalog.see_cost` + `historial_precios` + límite de líneas; `comprobante.rs` leyendo `venta_item_lotes`; `pnl.rs` compatible con timestamps `'T'` y ABC neto; `escaner` (DPAPI/`NameConstraints` en CA, límites TCP/timeout HTTP/semáforo `spawn_blocking`, arreglar race `drenarCola()` en `webapp_movil.rs`); `enviar_tcp_9100` bloqueando IPs no-LAN/link-local y `escpos.rs` respetando `codepage_escpos`.
- **Verificación:** `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked`, `pnpm docs:generar && pnpm docs:verificar`, `node scripts/verificar-ipc.mjs`.

### Fase F8 — Tests Honestos, E2E Reales y Limpieza del Repositorio
- **Objetivo:** eliminar la ilusión de verde en CI y dejar cobertura real sobre flujos críticos.
- **Cambios concretos:**
  1. Eliminar todos los `waitForTimeout(250)` de `tests/e2e/` y reemplazarlos por esperas deterministas sobre datos reales (nunca sobre `<Skeleton>`).
  2. Agregar viewport **`960×640`** a la matriz Playwright.
  3. Sumar pruebas E2E reales para: toasts visibles sobre `Alta rápida`/`ModalCobroDigital`, `MenuUsuario` agrupado dentro del Drawer móvil, `@media print` ocultando fondo de la app, RBAC real de Cajero (navegación + Reportes + Costo), y pestaña `Actualizaciones y Novedades`.
  4. Subir cobertura Vitest en los módulos actualmente en `0 %–25 %`: `PanelConfiguracionComercio`, `TabUsuarios`, `TabAvanzado`, `TabModulosSku`, `TabCobrosHistorial`, `TabImportacionCsv`, `AsistenteInicial`, `TabAuxiliares`, `PanelCaja`, `PanelImpresionEtiquetas`, `PanelClientes`.
  5. Agregar tests Rust para los 9 críticos de F7, `obtener_historial_cambios()`, y paridad `fixtures/contratos.json`.
  6. Sincronizar documentación (`pnpm docs:generar && pnpm docs:verificar`), actualizar `tasks/plan.md`, `tasks/todo.md`, `CHANGELOG.md` (`v0.8.0`) y limpiar/ignorar residuos locales (`data/` en OneDrive).

---

## 4. Comandos de Verificación Obligatorios (`AGENTS.md §5`)

Al cierre de cada fase correspondiente y al cierre final de `v0.8.0`, deben pasar en verde:

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo audit --file src-tauri/Cargo.lock   # obligatorio en CI (cargo-audit@0.23.0)
pnpm typecheck
pnpm lint
pnpm test:coverage
pnpm build
pnpm docs:verificar
node scripts/verificar-ui.mjs
node scripts/verificar-ipc.mjs
pnpm exec playwright test
pnpm audit --audit-level=high
```

---

## 5. Criterio de Aprobación para Iniciar

Este plan está detenido a la espera de confirmación del usuario:
- Confirmar si arrancamos en orden estricto **F1 → F2 → F3 → F4 → F5 → F6 → F7 → F8**, o si prefiere adelantar alguna fase (por ejemplo **F4** Actualizador/Changelog o **F7** Backend crítico).
- Confirmar si la carpeta local `data/` (`mostrador.json`, `.mostrador.lock`, `data/backups/`) dentro del repositorio en OneDrive puede archivarse/limpiarse en **F8**.
