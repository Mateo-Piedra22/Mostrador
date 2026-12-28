# Sistema de Diseño — Mostrador (Modo *Operate*)

Diseño orientado a operación diaria de alta velocidad en mostrador, jerarquía numérica inmediata, legibilidad sostenida y accesibilidad **WCAG 2.2 AA+**.

---

## Paleta oficial (Papel y Obsidiana)

| Token CSS | Papel (claro) | Obsidiana (oscuro) | Uso |
| --- | --- | --- | --- |
| `--bg` | `#f4f5f7` | `#0b0f17` | Fondo general de la ventana |
| `--surface` | `#ffffff` | `#111827` | Tarjetas, tablas y paneles |
| `--surface-sub` | `#f8fafc` | `#0f172a` | Subsecciones y switches |
| `--sidebar` | `#0f172a` | `#080b12` | Navegación estructural |
| `--accent` | `#1d4ed8` | `#2563eb` | Acciones primarias (Cobalto) |
| `--accent-ink` | `#ffffff` | `#ffffff` | Texto sobre acento primario |
| `--focus` | `#1e3a8a` | `#60a5fa` | Foco visible por teclado |
| `--line-strong` | `#64748b` | `#64748b` | Bordes de inputs y controles |
| `--ok` / `--warn` / `--err` | `#0f6e49` / `#92400e` / `#b91c1c` | `#10b981` / `#f59e0b` / `#ef4444` | Estados semánticos |

---

## Tipografía y números tabulares
- **Interfaz**: `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`.
- **Importes, códigos y SKU**: `"Cascadia Code", Consolas, monospace` con `font-variant-numeric: tabular-nums` para alineación vertical perfecta en tablas, arqueos y tickets.

---

## Responsive y `@media print`
- **Desktop amplio (`1366×768`, `1920×1080`)**: barra lateral fija + área de trabajo a doble columna en POS.
- **Tablet / notebook compacta (`<= 1024px`)**: grilla POS apilada a una columna y padding reducido.
- **Móvil (`<= 640px`, `390×844`)**: barra lateral en flujo vertical superior y cabecera adaptable sin desbordamiento horizontal.
- **Impresión (`@media print`)**: oculta sidebar, topbar, banners y controles `.no-print`; formatea reportes A4, tickets térmicos (`58mm` / `80mm`) y planchas de etiquetas SVG (`break-inside: avoid`) en blanco y negro nítido.

---

## Accesibilidad y detalles de calidad
- Enlace *Saltar al contenido principal* y foco visible en todo elemento interactivo.
- Controles táctiles con `min-height: 40px` en botones primarios (`34px` en compactos).
- Diálogos nativos `<dialog>` con `overscroll-behavior: contain` (modal de autorización de supervisor).
- Respeto a `prefers-reduced-motion: reduce` y `@media (forced-colors: active)`.
- **Identidad visual**: isotipo vectorial en [assets/logo-mostrador.svg](assets/logo-mostrador.svg) y script generador de iconos PNG/ICO en [scripts/generar-iconos.py](scripts/generar-iconos.py).
