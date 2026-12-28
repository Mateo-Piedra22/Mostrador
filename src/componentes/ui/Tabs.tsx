/**
 * Pestañas accesibles WAI-ARIA con navegación por flechas, `Home` y `End`.
 */

import { useId, type KeyboardEvent, type ReactNode } from "react";

export interface DefinicionTab<T extends string> {
  id: T;
  etiqueta: string;
  icono?: ReactNode | undefined;
}

export function Tabs<T extends string>({
  ariaLabel,
  tabs,
  activa,
  onChange,
  children,
}: {
  ariaLabel: string;
  tabs: Array<DefinicionTab<T>>;
  activa: T;
  onChange: (next: T) => void;
  children?: ReactNode | undefined;
}) {
  const baseId = useId();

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
        document.getElementById(`${baseId}-tab-${target.id}`)?.focus();
      }
    }
  }

  return (
    <div className="form-stack">
      <div className="tabs" role="tablist" aria-label={ariaLabel}>
        {tabs.map((t, idx) => (
          <button
            key={t.id}
            id={`${baseId}-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={activa === t.id}
            aria-controls={children ? `${baseId}-panel` : undefined}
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
        <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${activa}`}>
          {children}
        </div>
      )}
    </div>
  );
}
