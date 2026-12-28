/**
 * Entrada monetaria exacta (`es-AR`, sin floats) con prefijo `$` fijo.
 */

import { useId } from "react";

export function MoneyInput({
  id: idProp,
  etiqueta,
  ariaLabel,
  valor,
  prefijo = "$",
  placeholder = "0,00",
  deshabilitado = false,
  error,
  onChange,
}: {
  id?: string | undefined;
  etiqueta?: string | undefined;
  ariaLabel?: string | undefined;
  valor: string;
  prefijo?: string | undefined;
  placeholder?: string | undefined;
  deshabilitado?: boolean | undefined;
  error?: string | null | undefined;
  onChange: (next: string) => void;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;

  const campo = (
    <div className="input-afijo">
      <span className="input-afijo-tag" aria-hidden="true">
        {prefijo}
      </span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className="mono"
        placeholder={placeholder}
        disabled={deshabilitado}
        aria-label={!etiqueta ? ariaLabel : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );

  if (!etiqueta) return campo;

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {campo}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** Entrada numérica de cantidad con sufijo de unidad (`un`, `kg`, `m`). */
export function QuantityInput({
  id: idProp,
  etiqueta,
  ariaLabel,
  valor,
  unidad = "un",
  placeholder = "1",
  deshabilitado = false,
  error,
  onChange,
}: {
  id?: string | undefined;
  etiqueta?: string | undefined;
  ariaLabel?: string | undefined;
  valor: string;
  unidad?: string | undefined;
  placeholder?: string | undefined;
  deshabilitado?: boolean | undefined;
  error?: string | null | undefined;
  onChange: (next: string) => void;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;

  const campo = (
    <div className="input-afijo">
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className="mono"
        placeholder={placeholder}
        disabled={deshabilitado}
        aria-label={!etiqueta ? ariaLabel : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="input-afijo-tag" aria-hidden="true">
        {unidad}
      </span>
    </div>
  );

  if (!etiqueta) return campo;

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {campo}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
