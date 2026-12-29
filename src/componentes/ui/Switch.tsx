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
      <label
        htmlFor={id}
        className={`ui-switch-label ${deshabilitado ? "deshabilitado" : ""}`}
      >
        <strong className="ui-switch-titulo">{etiqueta}</strong>
        {detalle && <small className="ui-switch-detalle">{detalle}</small>}
      </label>
    </div>
  );
}
