/**
 * Select nativo accesible con etiqueta asociada y mensaje de error en línea.
 */

import { useId, type SelectHTMLAttributes } from "react";

export interface OpcionSelect {
  valor: string;
  etiqueta: string;
  deshabilitada?: boolean | undefined;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  etiqueta?: string | undefined;
  opciones: OpcionSelect[];
  placeholder?: string | undefined;
  error?: string | null | undefined;
}

export function Select({
  id: idProp,
  etiqueta,
  opciones,
  placeholder,
  error,
  ...rest
}: SelectProps) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;

  const control = (
    <select
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errId : undefined}
      {...rest}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {opciones.map((op) => (
        <option key={op.valor} value={op.valor} disabled={op.deshabilitada}>
          {op.etiqueta}
        </option>
      ))}
    </select>
  );

  if (!etiqueta) return control;

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {control}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
