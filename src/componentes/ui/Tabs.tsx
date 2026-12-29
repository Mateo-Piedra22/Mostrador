/**
 * Pestañas accesibles WAI-ARIA con navegación por flechas, `Home` y `End`.
 */

import { useId, type KeyboardEvent, type ReactNode } from "react";

export interface DefinicionTab<T extends string> {
  id: T;
  etiqueta: string;
  icono?: ReactNode | undefined;
}

/** Construye un `id` estable para un botón de pestaña. */
export function obtenerIdTab(baseId: string, tabId: string): string {
  return `${baseId}-tab-${tabId}`;
}

/** Construye un `id` estable para el panel asociado a una pestaña. */
export function obtenerIdPanelTab(baseId: string, tabId: string): string {
  return `${baseId}-panel-${tabId}`;
}

/** Contenedor accesible `role="tabpanel"` emparejable con `Tabs`. */
export function TabPanel({
  id,
  labelledBy,
  oculto = false,
  className = "tabs-panel",
  children,
}: {
  id: string;
  labelledBy: string;
  oculto?: boolean | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      tabIndex={0}
      hidden={oculto}
      className={className}
    >
      {children}
    </div>
  );
}

export function Tabs<T extends string>({
  ariaLabel,
  tabs,
  activa,
  onChange,
  baseId: baseIdProp,
  panelId,
  conPanel = false,
  children,
}: {
  ariaLabel: string;
  tabs: Array<DefinicionTab<T>>;
  activa: T;
  onChange: (next: T) => void;
  baseId?: string | undefined;
  panelId?: string | undefined;
  conPanel?: boolean | undefined;
  children?: ReactNode | undefined;
}) {
  const genId = useId();
  const baseId = baseIdProp ?? genId;
  const idPanelCompartido = panelId ?? `${baseId}-panel`;

  function manejarTecla(ev: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (tabs.length === 0) return;
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      const target = tabs[nextIdx];
      if (target) {
        onChange(target.id);
        document.getElementById(obtenerIdTab(baseId, target.id))?.focus();
      }
    }
  }

  return (
    <div className="form-stack">
      <div className="tabs" role="tablist" aria-label={ariaLabel}>
        {tabs.map((t, idx) => (
          <button
            key={t.id}
            id={obtenerIdTab(baseId, t.id)}
            type="button"
            role="tab"
            aria-selected={activa === t.id}
            aria-controls={
              children || panelId
                ? idPanelCompartido
                : conPanel
                  ? obtenerIdPanelTab(baseId, t.id)
                  : undefined
            }
            tabIndex={activa === t.id ? 0 : -1}
            className={`tab-btn ${activa === t.id ? "activo" : ""}`}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => manejarTecla(e, idx)}
          >
            {t.icono}
            <span>{t.etiqueta}</span>
          </button>
        ))}
      </div>
      {children && (
        <TabPanel id={idPanelCompartido} labelledBy={obtenerIdTab(baseId, activa)}>
          {children}
        </TabPanel>
      )}
    </div>
  );
}
