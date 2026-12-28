/**
 * Selector múltiple con chips removibles para filtros y asignaciones.
 */

import { X } from "lucide-react";

export interface OpcionMulti {
  valor: string;
  etiqueta: string;
}

export function MultiSelect({
  ariaLabel,
  opciones,
  seleccionados,
  onChange,
}: {
  ariaLabel: string;
  opciones: OpcionMulti[];
  seleccionados: string[];
  onChange: (next: string[]) => void;
}) {
  function alternar(val: string) {
    if (seleccionados.includes(val)) {
      onChange(seleccionados.filter((x) => x !== val));
    } else {
      onChange([...seleccionados, val]);
    }
  }

  return (
    <div className="acciones-fila" role="group" aria-label={ariaLabel}>
      {opciones.map((op) => {
        const activo = seleccionados.includes(op.valor);
        return (
          <button
            key={op.valor}
            type="button"
            className={`chip ${activo ? "info" : ""}`}
            aria-pressed={activo}
            style={{ cursor: "pointer" }}
            onClick={() => alternar(op.valor)}
          >
            <span>{op.etiqueta}</span>
            {activo && <X size={12} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
