# Mostrador — Sistema de Diseño (Modo *Operate*)

Diseño orientado a operación diaria de alta velocidad, precisión numérica, legibilidad sostenida y accesibilidad **WCAG 2.2 AA+**.

## Paleta Oficial
| Rol | Papel (claro) | Obsidiana (oscuro) |
| --- | --- | --- |
| Fondo principal (`--bg`) | `#f4f5f7` | `#0b0f17` |
| Superficie (`--surface`) | `#ffffff` | `#111827` |
| Sidebar estructural | `#0f172a` | `#080b12` |
| Acento primario (Cobalto) | `#1d4ed8` | `#2563eb` |
| Acento texto / foco (Celeste) | `#1e3a8a` | `#93c5fd` / `#60a5fa` |
| Borde de inputs (`--line-strong`) | `#64748b` | `#64748b` |
| Éxito / Advertencia / Error | `#0f6e49` / `#92400e` / `#b91c1c` | `#10b981` / `#f59e0b` / `#ef4444` |

## Principios de Accesibilidad y Layout
- **Tipografía**: `"Segoe UI Variable Text", "Segoe UI", system-ui` para UI; `"Cascadia Code", Consolas, monospace` con `font-variant-numeric: tabular-nums` para importes y cantidades.
- **Sticky sin recortes**: Nunca aplicar `height: 100dvh` rígido sobre `body` o `.workspace`; solo sobre `.sidebar`.
- **Controles táctiles**: `min-height: 40px` en botones primarios, `touch-action: manipulation`, `scroll-margin-top` bajo barra superior sticky.
- **Modales nativos**: `<dialog>` con `overscroll-behavior: contain` tanto en `:modal` como en `::backdrop`.
- **Preferencias del sistema**: Soporte completo de `prefers-reduced-motion: reduce` y `@media (forced-colors: active)`.
- **Identidad**: Isotipo geométrico en `assets/logo-mostrador.svg` (Cobalto `#1D4ED8`, Celeste `#60A5FA`, Grafito `#0F172A`).
