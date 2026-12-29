/**
 * Lista editable compacta con tope de altura y scroll interno (`P1-08` / `N-P2-02`).
 * Reutiliza `.lista-editable` y `.lista-editable-item` sin `display: contents`.
 */

import type { ReactNode } from "react";

export interface ListaEditableProps<T> {
  elementos: readonly T[];
  obtenerClave: (elemento: T, indice: number) => string;
  /** Texto plano del renglón, usado como tooltip cuando se recorta por ancho. */
  obtenerTexto: (elemento: T) => string;
  renderEtiqueta: (elemento: T) => ReactNode;
  renderAcciones: (elemento: T, indice: number) => ReactNode;
  ariaLabel?: string | undefined;
  vacio?: string | undefined;
}

export function ListaEditable<T>({
  elementos,
  obtenerClave,
  obtenerTexto,
  renderEtiqueta,
  renderAcciones,
  ariaLabel,
  vacio = "Sin elementos para mostrar.",
}: ListaEditableProps<T>) {
  if (elementos.length === 0) {
    return <p className="texto-suave">{vacio}</p>;
  }

  return (
    <ul className="lista-editable" aria-label={ariaLabel} role="list">
      {elementos.map((elemento, indice) => (
        <li key={obtenerClave(elemento, indice)} className="lista-editable-item">
          <span className="lista-editable-etiqueta" title={obtenerTexto(elemento)}>
            {renderEtiqueta(elemento)}
          </span>
          <div className="acciones-fila lista-editable-acciones">
            {renderAcciones(elemento, indice)}
          </div>
        </li>
      ))}
    </ul>
  );
}
