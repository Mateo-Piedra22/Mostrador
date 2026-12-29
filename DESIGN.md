# Sistema de Diseño — Mostrador (Modo *Operate*)

Documentación del sistema visual vigente en **`v0.9.1`** ([src/estilos/tokens.css](src/estilos/tokens.css), [src/estilos/base.css](src/estilos/base.css) índice de `base-shell.css` / `base-componentes.css` / `base-formularios.css`, [src/estilos/ui.css](src/estilos/ui.css) índice de `ui-controles.css` / `ui-pos.css` / `ui-overlays.css` / `ui-vistas.css`, [src/estilos/impresion.css](src/estilos/impresion.css)), la biblioteca `src/componentes/ui/` y los gates automáticos de calidad visual y accesibilidad WCAG 2.2 AA+.

---

## 1. Paleta y contraste WCAG 2.2 AA+ (`src/estilos/tokens.css`)

Todos los colores viven exclusivamente en `src/estilos/tokens.css` (verificado por `scripts/verificar-ui.mjs`: **0 hex literales ni `rgb()`/`hsl()`/`oklch()` fuera de `tokens.css`**).

| Token CSS | Papel (claro) | Obsidiana (oscuro) | Uso |
| --- | --- | --- | --- |
| `--bg` | `#f4f5f7` | `#0b0f17` | Fondo general de la ventana |
| `--surface` | `#ffffff` | `#111827` | Tarjetas, tablas y paneles |
| `--surface-sub` | `#f8fafc` | `#172033` | Subsecciones y encabezados |
| `--surface-hover` | `#eef2f6` | `#1f293d` | Hover de superficies y botones |
| `--line` / `--line-strong` | `#7e8ca0` / `#64748b` | `#5c6f8b` / `#7c8fa8` | Separadores reforzados WCAG 1.4.11 (`>= 3,12:1` en los 6 temas/paletas) y bordes de controles AA+ |
| `--ink` / `--ink-muted` | `#0f172a` / `#475569` | `#f8fafc` / `#cbd5e1` | Texto principal y secundario |
| `--sidebar-bg` | `#0f172a` | `#080b12` | Navegación lateral |
| `--sidebar-ink` / `--sidebar-muted` | `#e2e8f0` / `#94a3b8` | `#e2e8f0` / `#94a3b8` | Texto y etiquetas de menú |
| `--sidebar-active` | `#1d4ed8` | `#2563eb` | Ítem activo del menú |
| `--accent` / `--accent-ink` | `#1d4ed8` / `#ffffff` | `#2563eb` / `#ffffff` | Acción primaria (Cobalto predeterminado y Lino) |
| `--accent-soft` / `--accent-text` | `#dbeafe` / `#1e3a8a` | `#172554` / `#93c5fd` | Superficie y texto informativo (incluye `.btn-filtros-con-activos` con contraste AA+ en Obsidiana) |
| Paleta ArgenPOS (Emerald Ledger v2) | `#006948` / `#ffffff` sobre `#f8f9fa` | `#68dba9` / `#003824` sobre `#111415` | Identidad esmeralda oficial de ArgenPOS en claro (`#006948`) y oscuro (`#68dba9`, nunca texto blanco sobre esmeralda) |
| `--danger-focus-ring` | `#020617` | `#f8fafc` | Anillo de foco de alto contraste sobre acciones destructivas |
| `--ok` / `--warn` / `--err` | `#0f6e49` / `#92400e` / `#b91c1c` | `#10b981` / `#f59e0b` / `#ef4444` | Estados semánticos, stock, urgencia de certificados y diferencias de caja |
| `--cat-1..--cat-8` | Definidos en las 6 combinaciones `tema × paleta` | Definidos en las 6 combinaciones `tema × paleta` | Colores categóricos consistentes y accesibles en gráficos/etiquetas |
| `--paper-pure-bg` / `--paper-pure-ink` | blanco / negro puro | blanco / negro puro | Render de `<CodigoQr />` apto para cámara/escáner incluso en Obsidiana |

- **Paletas y densidad**: **Predeterminada**, **Lino** (claro) / **Lino Noche** (oscuro) y **ArgenPOS Esmeralda** (claro) / **ArgenPOS Esmeralda Noche** (oscuro, Emerald Ledger v2), más selector de **densidad** (`comoda` / `compacta` vía `data-densidad`) y **6 posiciones de avisos** (`top/bottom × left/center/right`). Todas las 6 combinaciones `tema × paleta` se verifican con `axe-core` en Playwright.

---

## 2. Tipografía, truncamiento y números tabulares
- **Interfaz**: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`.
- **Importes, códigos, CUIT y SKU**: `"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace` con `font-variant-numeric: tabular-nums`.
- **Política de truncamiento**:
  - Fechas, montos, CUIT y códigos usan `white-space: nowrap` (`.nowrap`) para evitar cortes feos como `30-70123456- / 7`.
  - Títulos largos en tarjetas POS se acotan a **máx. 2 líneas** con altura reservada (`min-height: 2.36em`) y tooltip completo (`title`).
  - SKU + stock en tarjetas POS se muestran en una sola línea compacta (`text-overflow: ellipsis`).
- **Responsive**: `0px` de overflow horizontal verificado por Playwright en `390×844`, `1024×768`, `1366×768` y `1920×1080` (incluyendo SKU irrompibles, texto RTL y pérdidas millonarias en `break-ui`).

---

## 3. Shell operativo limpio (`100dvh`)
- **Topbar compacta (`52px`)**:
  - Título del panel, botón hamburguesa visible **solo en `< 1024px`** (oculto en desktop `>= 1024px`).
  - **`PopoverAlertas`**: botón `Bell` con contador numérico semántico (WCAG 2.5.3 `sr-only` + badge visible, **cero franja horizontal `.franja-alerta` ni banner de actualización invasivo** sobre el POS).
  - Botón **`Escáner`** (solo icono con nombre accesible `"Escáner"` en `<= 640px`).
  - Disparador **`Buscar…`** (`Ctrl+K`, `<kbd>` oculto en `<= 640px`).
- **Sidebar comercial**: agrupada por flujo (*Operar*, *Negocio*, *Gestión*), adaptada dinámicamente a los **8 flags multirubro** y permisos **RBAC**, con drawer colapsable en móvil/tablet.
- **Un único `<h1>` por vista**: los paneles embebidos (`PanelArcaCobros`, `PanelSeguridad` dentro de `PanelConfiguracionComercio`) aceptan `ocultarEncabezado`.

---

## 4. POS de mostrador (Fases 12–13)
- **Layout `100dvh`**: `.workspace-pos` + `.pos-shell` con `flex: 1; min-height: 0; overflow: hidden;` — `Confirmar venta (F12)` permanece sobre el fold en `1366×768` y `1024×768` incluso con alertas y filtros abiertos.
- **`.pos-prod-card` compactas y uniformes**: grid `36px minmax(0, 1fr)` con borde uniforme `1px solid var(--line)` (sin franja lateral de color), altura uniforme (`diff <= 4px` en la misma fila), SKU + stock en 1 línea y el estado de stock comunicado únicamente por `.pos-stk-pill` (`Bajo` / `Sin stock` / `Tope N`) en **la misma fila del precio**.
- **`FiltrosColapsables` flotantes**: en `>= 1024px`, `.pos-izq .filtros-panel-desplegable` flota sobre la grilla (`position: absolute`) para no comprimir el catálogo ni desplazar `Confirmar venta (F12)`.
- **Móvil `390×844`**: selector de pestañas **`Catálogo` / `Ticket (N)`** y barra inferior fija con `Total` + **`Ver ticket / Cobrar`**.
- **Ticket rápido**: `Ticket (N)` · `Nota` (con punto indicador) · `Vaciar` (con `DialogoConfirmacion`) · `Espera` · `Presup.`; controles `−` / input inline editable / `+` usando `paso_milli` real del producto; recálculo en vivo de lista de precios y validación de pagos mixtos (`Falta asignar` / `Excede el total`).

---

## 5. Modales, Drawers y biblioteca compartida
- **`Drawer` (`normal` y `amplio` `min(760px, 95dvw)`)**: todos los botones `Ver`, `Ver libro`, `Ver cta. cte.`, `+ Nuevo producto`, `Editar` (Catálogo/Clientes/Proveedores/Usuarios) abren un `Drawer` estilizado arriba/lateral con cuerpo scrollable (cero formularios gigantes fijos encima de las tablas ni detalles escondidos abajo).
- **`ModalComprobante` (`<dialog showModal()>`)**: layout flex `max-height: calc(100dvh - 32px)` con cuerpo scrollable y footer fijo (`Imprimir / Guardar PDF (A4)` siempre visible en `58 mm`, `80 mm` y `A4`).
- **`ModalEscanerMovil` (`<dialog showModal()>`)**: pestañas `Celular por QR` (Vía A HTTPS + Vía B HTTP + dispositivos SAS 4 dígitos + borradores de `Conteo rápido` + firewall Windows) y `Pistola USB / Calibrar` (configuración HID + prueba en vivo).
- **Componentes SSOT (`src/componentes/compartidos/` y `ui/`)**: `SeccionRespaldos` (`1..720 h`, `1..200 copias`), `FormularioImpresora`, `AvisoEnLinea` (avisos en línea descartables con roles `status`/`alert` y acción opcional), `MenuUsuario` renderizado en portal (`createPortal(..., document.body)`) para no recortarse en el drawer móvil, y `ListaEditable` sin `display: contents`.
- **Tablas y paneles responsivos**: `.panel-dos-columnas.solo-wide` se apila en 1 columna bajo `1440px` para que las tablas anchas (`Ventas`, `Devoluciones`) conserven su cabecera `thead th` fija en `1366×768` sin colapsar a tarjetas móviles (`@container (max-width: 600px)`).
- **Gráficos sin recorte**: en `PanelReportes.tsx`, barras HTML/CSS responsivas con etiquetas humanas de `src/lib/etiquetas.ts` (reemplazando el SVG manual que cortaba montos).
- **Controles WCAG `2.5.8`**: checkboxes nativos ampliados en wrappers táctiles cómodos, `ariaLabel` conectado en `Combobox` / `MoneyInput` / `QuantityInput`, foco `:focus-within` claro en `PaletaComandos` y `<dialog showModal()>` real en todos los modales QR (`PanelVentas`, `PanelArcaCobros`).
- **Impresión (`src/estilos/impresion.css`)**: `@page` para `58 mm`, `80 mm` y `A4`, comprobante `X` RG 1415, ticket de cambio, Reporte `Z`, `<CodigoQr />` SVG declarativo (cero QR falso FNV-1a; si falta `qr_geometria` oficial muestra aviso honesto `"QR fiscal no disponible"`).

---

## 6. Gates automáticos de diseño y accesibilidad
1. **`scripts/verificar-ui.mjs`** (incluido en `ci.yml`): revisa **`127` archivos en `src/`** (con limpieza segura de comentarios y chequeo multilínea): `0` colores literales o nombrados fuera de `tokens.css`, `0` `style={{}}` fuera de allowlist dinámica, `0` `.tabla-wrap`, `0` `dangerouslySetInnerHTML`/`eval`/`new Function`/`.innerHTML`/`document.write`, `0` `window.open` sin `noopener`, `0` `sonner` fuera de `AvisosToast.tsx`/`avisos.ts`, `0` `parseFloat`/`.toFixed()` en `src/componentes/` y `src/lib/`, `0` `alert/confirm/prompt`, `0` `console.log/debug/info`, `0` `target="_blank"` sin `rel="noopener noreferrer"` y `0` jerga técnica prohibida en UI estándar.
2. **Playwright + `axe-core`** (`tests/e2e/visual-a11y.spec.ts`, `tests/e2e/r5-blindaje.spec.ts` y `tests/e2e/f8-flujos-reales.spec.ts`, con `reuseExistingServer: false` y cero `waitForTimeout`): **34 pruebas** (`visual-a11y`, `r5-blindaje`, `f8-flujos-reales` y `ux-ajustes`) cubriendo 11 vistas Papel y Obsidiana, las **6 combinaciones `tema × paleta`** (`0` violaciones `axe-core` `critical`/`serious`), viewport mínimo oficial **`960×640`**, `MenuUsuario` agrupado en portal dentro del drawer móvil `960×640` y `390×844` con `tema="sistema"`, toasts Top Layer sobre `<dialog showModal()>`, `@media print` ocultando `#root`/`.capa-toasts`, RBAC real de `cajero` sobre filas renderizadas, `Actualizaciones y novedades` (admin instala / cajero solo lectura), `PaletaComandos`, `thead th` sticky tras scroll interno, aviso de `60 s` del escáner móvil en topbar + `respaldo_restaurado`, `pos worst`, `break-ui` y `ModalEscanerMovil`.
3. **Identidad visual**: isotipo vectorial en [assets/logo-mostrador.svg](assets/logo-mostrador.svg) y generador de iconos en [scripts/generar-iconos.py](scripts/generar-iconos.py). El logo usa tokens `--brand-*` por tema y paleta: **ArgenPOS Emerald Ledger v2** en claro/noche y variantes nocturnas para Obsidiana y Lino.
4. **Tipografía accesible y foco**: textos secundarios con piso `0.8rem`; preferencia **Tamaño de texto** (`normal` 15px, `grande` 16px, `extra` 18px) vía `data-texto`; foco global `2px` con `outline-offset: 1px` y anillo interno (`-2px`) en inputs/selects/textareas para no recortarse en grillas compactas.
