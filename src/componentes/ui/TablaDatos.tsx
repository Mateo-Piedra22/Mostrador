/**
 * Tabla operativa estandarizada con cabecera fija y modo tarjeta en contenedores `< 600px`.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

export interface ColumnaTabla<T> {
  clave: string;
  titulo: string;
  alineacion?: "left" | "right" | undefined;
  render: (fila: T) => ReactNode;
}

export function TablaDatos<T>({
  ariaLabel,
  filas,
  columnas,
  obtenerClave,
  vacio = "Sin registros para mostrar.",
  alturaMaxima,
}: {
  ariaLabel: string;
  filas: T[];
  columnas: Array<ColumnaTabla<T>>;
  obtenerClave: (fila: T, idx: number) => string | number;
  vacio?: ReactNode | undefined;
  alturaMaxima?: string | number | undefined;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [esScrollable, setEsScrollable] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const evaluar = () => {
      setEsScrollable(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    };
    evaluar();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(evaluar);
    ro.observe(el);
    return () => ro.disconnect();
  }, [filas.length, columnas.length, alturaMaxima]);

  return (
    <div
      ref={wrapRef}
      className="table-wrap"
      tabIndex={esScrollable ? 0 : undefined}
      role="region"
      aria-label={ariaLabel}
      style={alturaMaxima !== undefined ? { maxHeight: alturaMaxima } : undefined}
    >
      <table className="data tabla-responsiva">
        <thead>
          <tr>
            {columnas.map((col) => (
              <th
                key={col.clave}
                style={col.alineacion === "right" ? { textAlign: "right" } : undefined}
              >
                {col.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.length === 0 ? (
            <tr>
              <td colSpan={columnas.length} className="texto-suave">
                {vacio}
              </td>
            </tr>
          ) : (
            filas.map((fila, idx) => (
              <tr key={obtenerClave(fila, idx)}>
                {columnas.map((col) => (
                  <td
                    key={col.clave}
                    data-label={col.titulo}
                    style={col.alineacion === "right" ? { textAlign: "right" } : undefined}
                  >
                    {col.render(fila)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
