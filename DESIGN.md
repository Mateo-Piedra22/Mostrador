# Sistema de Diseño — Mostrador (Modo *Operate*)

Documentación del sistema visual vigente en `v0.5.0` ([src/estilos/tokens.css](src/estilos/tokens.css), [src/estilos/base.css](src/estilos/base.css), [src/estilos/impresion.css](src/estilos/impresion.css)), la biblioteca `src/componentes/ui/` y los gates automáticos de calidad visual y accesibilidad WCAG 2.2 AA+.

---

## 1. Paleta y contraste WCAG 2.2 AA+ (`src/estilos/tokens.css`)

Los temas **Papel** (claro) y **Obsidiana** (oscuro) definen todos los colores exclusivamente en `src/estilos/tokens.css` (verificado por `scripts/verificar-ui.mjs`: **0 hex literales fuera de `tokens.css`**).

| Token CSS | Papel (claro) | Obsidiana (oscuro) | Uso |
| --- | --- | --- | --- |
| `--bg` | `#f4f5f7` | `#0b0f17` | Fondo general de la ventana |
| `--surface` | `#ffffff` | `#111827` | Tarjetas, tablas y paneles |
| `--surface-sub` | `#f8fafc` | `#172033` | Subsecciones y encabezados |
| `--surface-hover` | `#eef2f6` | `#1f293d` | Hover de superficies y botones |
| `--line` / `--line-strong` | `#cbd5e1` / `#64748b` | `#2b374d` / `#64748b` | Separadores y bordes de controles |
| `--ink` / `--ink-muted` | `#0f172a` / `#475569` | `#f8fafc` / `#cbd5e1` | Texto principal y secundario |
| `--sidebar-bg` | `#0f172a` | `#080b12` | Navegación lateral |
| `--sidebar-ink` / `--sidebar-muted` | `#e2e8f0` / `#94a3b8` | `#e2e8f0` / `#94a3b8` | Texto y etiquetas de menú |
| `--sidebar-active` | `#1d4ed8` | `#2563eb` | Ítem activo del menú |
| `--accent` / `--accent-ink` | `#1d4ed8` / `#ffffff` | `#2563eb` / `#ffffff` | Acción primaria (Cobalto) |
| `--accent-soft` / `--accent-text` | `#dbeafe` / `#1e3a8a` | `#172554` / `#93c5fd` | Superficie y texto informativo |
| `--ok` / `--warn` / `--err` | `#0f6e49` / `#92400e` / `#b91c1c` | `#10b981` / `#f59e0b` / `#ef4444` | Estados semánticos |
| `--paper-pure-bg` / `--paper-pure-ink` | blanco / negro puro | blanco / negro puro | Render de `<CodigoQr />` apto para cámara/escáner incluso en Obsidiana |

---

## 2. Tipografía y números tabulares
- **Interfaz**: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`.
- **Importes, códigos, CUIT y SKU**: `"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace` con `font-variant-numeric: tabular-nums`.
- **Responsive**: sin overflow horizontal en `390×844`, `1024×768`, `1366×768` y `1920×1080` (incluyendo SKU irrompibles, texto RTL y números millonarios en `break-ui`).

---

## 3. Shell operativo limpio
- **Topbar liviana**: título del panel actual, botón hamburguesa en `< 1024px` y disparador **`Ctrl+K`** de paleta de comandos; sin pills técnicas (`SQLite WAL`, `Esquema vX`, `Integridad: OK`) ni referencias a fases de desarrollo.
- **Sidebar comercial**: agrupada por flujo (*Operar*, *Negocio*, *Gestión*), adaptada dinámicamente a los **8 flags multirubro** y permisos **RBAC**, con drawer colapsable en móvil/tablet.
- **POS sobre el fold**: total y botón **`Confirmar venta (F12)`** visibles sin scroll tanto en `1366×768` como en `1024×768`.

---

## 4. Biblioteca `src/componentes/ui/` y `Sonner`

Componentes reutilizables y accesibles implementados en `src/componentes/ui/`:
- **Navegación y shell**: `Drawer`, `MenuUsuario`, `PaletaComandos` (`Ctrl+K`), `Tabs`, `SegmentedControl`, `AsistenteInicial`, `ModalAtajos`, `Skeleton`, `ErrorBoundary`.
- **Entradas y formularios**: `Button`, `Campo`, `Combobox`, `Select`, `MultiSelect`, `DateRangePicker`, `MoneyInput`, `Switch`, `FiltrosBar`.
- **Datos y feedback**: `TablaDatos` (`.table-wrap` + `table.data`, cero `.tabla-wrap`), `BadgeEstado`, `EmptyState`, `DialogoConfirmacion` (`<dialog>` nativo), `ModalReautenticacion`, `ModalCobroDigital` (polling cada `3s`) y **`Sonner`** (`<Toaster />`) para notificaciones transitorias.
- **Visualización local segura**: **`CodigoQr`** (`<svg>` declarativo desde `{ size, rects }`, `shapeRendering="crispEdges"`, contraste alto sobre papel claro, acciones *Copiar código* y *Descargar SVG*, cero `dangerouslySetInnerHTML`, cero CDN).

---

## 5. Impresión (`src/estilos/impresion.css`)
- Reglas `@page` diferenciadas para **`58 mm`**, **`80 mm`** y **`A4`**.
- `ComprobanteImprimible.tsx`: comprobante no fiscal **`X`** con leyenda RG 1415, ticket de cambio sin precios, Reporte `Z` y comprobantes fiscales con `<CodigoQr />` real cuando existe CAE/QR.

---

## 6. Gates automáticos de diseño y accesibilidad
1. **`scripts/verificar-ui.mjs`** (incluido en `ci.yml`): verifica en `src/` (`67` archivos) `0` hex literales fuera de `src/estilos/tokens.css`, `0` clases `.tabla-wrap`, `0` `dangerouslySetInnerHTML` y `0` jerga técnica prohibida fuera de `SeccionDiagnostico.tsx` / excepciones.
2. **Playwright + `axe-core`** (`tests/e2e/visual-a11y.spec.ts`): recorre las 11 vistas en Papel y Obsidiana (`1366×768`), valida **`0` violaciones `axe-core` `critical`/`serious`**, overflow `<= 1px`, fold POS en `1366×768` y `1024×768`, matriz `390×844` / `1024×768` / `1366×768` / `1920×1080`, estrés `break-ui` (1.005 filas, RTL, XSS, pérdida `-$65.882.100,50`, RBAC `cajero` sin `Costo`) y `@media print`.
3. **Identidad visual**: isotipo vectorial en [assets/logo-mostrador.svg](assets/logo-mostrador.svg) y generador de iconos en [scripts/generar-iconos.py](scripts/generar-iconos.py).
