/**
 * Envoltorio accesible de campo de formulario con `<label>`, ayuda y error `aria-describedby`.
 */

import { useId, type ReactNode } from "react";

export function Campo({
  id: idProp,
  etiqueta,
  ayuda,
  error,
  children,
}: {
  id?: string | undefined;
  etiqueta: string;
  ayuda?: string | undefined;
  error?: string | null | undefined;
  children: (props: {
    id: string;
    "aria-invalid": boolean | undefined;
    "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;
  const ayudaId = `${id}-ayuda`;
  const describedBy = [error ? errId : null, ayuda ? ayudaId : null].filter(Boolean).join(" ");

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {ayuda && !error && (
        <small id={ayudaId} className="texto-suave">
          {ayuda}
        </small>
      )}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
