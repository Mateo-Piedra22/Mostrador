# Sistema de Diseño — Mostrador (Modo *Operate*)

Documentación fiel del estado real de [src/estilos/tokens.css](src/estilos/tokens.css) y [src/estilos/base.css](src/estilos/base.css) en `v0.4.0`, más los objetivos de accesibilidad y rediseño de **Fases 7–9**.

---

## Paleta actual sincronizada con `src/estilos/tokens.css`

| Token CSS | Papel (claro) | Obsidiana (oscuro) | Uso |
| --- | --- | --- | --- |
| `--bg` | `#f4f5f7` | `#0b0f17` | Fondo general de la ventana |
| `--surface` | `#ffffff` | `#111827` | Tarjetas, tablas y paneles |
| `--surface-sub` | `#f8fafc` | `#172033` | Subsecciones y encabezados de tabla |
| `--surface-hover` | `#eef2f6` | `#1f293d` | Estado hover de superficies y botones |
| `--line` | `#cbd5e1` | `#2b374d` | Separadores estructurales |
| `--line-strong` | `#64748b` | `#64748b` | Bordes de inputs y controles |
| `--ink` | `#0f172a` | `#f8fafc` | Texto principal |
| `--ink-muted` | `#475569` | `#cbd5e1` | Texto secundario |
| `--sidebar-bg` | `#0f172a` | `#080b12` | Navegación lateral |
| `--sidebar-ink` | `#e2e8f0` | `#e2e8f0` | Texto de menú lateral |
| `--sidebar-muted` | `#94a3b8` | `#94a3b8` | Etiquetas de grupo y pie de sidebar |
| `--sidebar-hover` | `#1e293b` | `#161e2e` | Hover en ítems del menú |
| `--sidebar-active` | `#1d4ed8` | `#2563eb` | Ítem activo del menú |
| `--accent` | `#1d4ed8` | `#2563eb` | Acciones primarias (Cobalto) |
| `--accent-hover` | `#1e40af` | `#3b82f6` | Hover primario *(ver hallazgo de contraste abajo)* |
| `--accent-ink` | `#ffffff` | `#ffffff` | Texto sobre acento primario |
| `--accent-soft` | `#dbeafe` | `#172554` | Fondo suave informativo/primario |
| `--accent-text` | `#1e3a8a` | `#93c5fd` | Texto sobre `--accent-soft` |
| `--ok` / `--ok-soft` / `--ok-text` | `#0f6e49` / `#dcfce7` / `#065f46` | `#10b981` / `#064e3b` / `#6ee7b7` | Estado positivo / válido |
| `--warn` / `--warn-soft` / `--warn-text` | `#92400e` / `#fef3c7` / `#78350f` | `#f59e0b` / `#451a03` / `#fcd34d` | Advertencia |
| `--err` / `--err-soft` / `--err-text` | `#b91c1c` / `#fee2e2` / `#991b1b` | `#ef4444` / `#450a0a` / `#fca5a5` | Error / crítico |
| `--focus-ring` | `#1d4ed8` | `#60a5fa` | Foco visible por teclado *(ver hallazgo en sidebar)* |

---

## Tipografía y números tabulares
- **Interfaz**: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif` (tamaño base `15.5px`, `line-height: 1.45`).
- **Importes, códigos y SKU**: `"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace` con `font-variant-numeric: tabular-nums`.
- **Pendiente (Fase 7)**: reemplazar `...` ASCII en placeholders por `…`, aplicar `text-wrap: balance` en `<h1>`, `dir="auto"` en datos de usuario y actualizar `<meta name="theme-color">` dinámicamente según el tema activo.

---

## Hallazgos de contraste, CSS y accesibilidad vigentes (`v0.4.0`)

La auditoría real en Chromium (`frontend_audit.md`) detectó problemas concretos que **se corrigen en Fases 7 y 9** (sin gate automático `axe-core` todavía):

1. **Contraste de foco en sidebar (Papel)**: `--focus-ring: #1d4ed8` sobre `--sidebar-bg: #0f172a` arroja **`2,66:1`** (falla WCAG 2.2 SC 1.4.11 ≥ 3:1). Fix en Fase 7: `.sidebar { --focus-ring: #60a5fa; }`.
2. **Contraste en hover primario (Obsidiana)**: `#ffffff` sobre `--accent-hover: #3b82f6` arroja **`3,68:1`** (falla WCAG 2.2 SC 1.4.3 ≥ 4.5:1 para texto normal). Fix en Fase 7: `--accent-hover: #1d4ed8` (`6,70:1`).
3. **12 tablas sin estilos**: `PanelCatalogo`, `PanelCompras`, `PanelReportes` y `PanelArcaCobros` usan la clase inexistente `.tabla-wrap` y `<table>` sin `.data` (se ven crudas y cortan botones). Fix en Fase 7: unificar en `<TablaDatos>` (`.table-wrap` + `table.data`).
4. **Responsive móvil (`390×844`) y `1024×768`**: el sidebar vertical ocupa el 100% inicial en móvil y existe `overflowX: 92px` en worst-case; en `1366×768` el botón `Confirmar venta` del POS cae bajo el fold. Fix en Fase 7: drawer hamburguesa móvil, POS con footer sticky y breakpoints unificados (`640px`, `1024px`, `1280px`).
5. **Impresión `@media print`**: falta regla `@page` y modos diferenciados `58 mm`, `80 mm` y `A4`. Fix en Fases 7–8.
6. **Target size y labels**: hay botones de `20px` (quitar código de barras en Catálogo, falla WCAG 2.5.8 ≥ 24×24px) e inputs sin `<label>` visible. Fix en Fase 7.
7. **Gate automatizado WCAG 2.2 AA+**: `axe-core` + pruebas visuales Playwright en `390×844`, `1024×768`, `1366×768` y `1920×1080` se incorporan en **Fase 9**.

---

## Sistema de componentes objetivo (Fases 7–9 — 19 mandatos)

- **Shell limpio y comercial**: sin `"Fundación · Fase 0"`, sin pills técnicas (`SQLite WAL`, `Esquema vX`, `Integridad: OK`) ni topbar obesa; paleta de comandos **`Ctrl+K`**; menú lateral adaptado a los 8 flags multirubro y permisos RBAC.
- **Inputs accesibles**: `Combobox`, `Select`, `MultiSelect`, `DateRangePicker` (con presets `Hoy`, `7d`, `Mes`), `Campo` con `<label htmlFor>` obligatorio e inline errors (`aria-invalid`/`aria-describedby`).
- **Feedback y seguridad UX**: `Sonner` (toasts) para confirmaciones no intrusivas + `<DialogoConfirmacion>` nativo `<dialog>` para toda acción destructiva o irreversible (con `overscroll-behavior: contain` y `@starting-style`).
- **Micro-interacciones**: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, press feedback `:active { transform: scale(0.97) }`, hover protegido con `@media (hover: hover) and (pointer: fine)` y `prefers-reduced-motion` respetando fades suaves de `opacity`.
- **Identidad visual**: isotipo vectorial en [assets/logo-mostrador.svg](assets/logo-mostrador.svg) y script generador de iconos PNG/ICO en [scripts/generar-iconos.py](scripts/generar-iconos.py).
