/**
 * Interruptor accesible (`role="switch"`, `aria-checked`) para preferencias y módulos.
 */

import { useId } from "react";

export function Switch({
  activo,
  etiqueta,
  detalle,
  deshabilitado = false,
  onChange,
}: {
  activo: boolean;
  etiqueta: string;
  detalle?: string | undefined;
  deshabilitado?: boolean | undefined;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="ui-switch">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={activo}
        disabled={deshabilitado}
        className="ui-switch-btn"
        onClick={() => onChange(!activo)}
      >
        <span className="ui-switch-thumb" aria-hidden="true" />
      </button>
      <label htmlFor={id} style={{ cursor: deshabilitado ? "default" : "pointer" }}>
        <strong style={{ display: "block", fontSize: "0.88rem" }}>{etiqueta}</strong>
        {detalle && (
          <small style={{ display: "block", color: "var(--ink-muted)", fontSize: "0.78rem" }}>
            {detalle}
          </small>
        )}
      </label>
    </div>
  );
}
