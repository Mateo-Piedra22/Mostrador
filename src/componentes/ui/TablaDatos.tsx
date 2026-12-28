/**
 * Tabla operativa estandarizada con cabecera fija y modo tarjeta en contenedores `< 600px`.
 */

import type { ReactNode } from "react";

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
}: {
  ariaLabel: string;
  filas: T[];
  columnas: Array<ColumnaTabla<T>>;
  obtenerClave: (fila: T, idx: number) => string | number;
  vacio?: ReactNode | undefined;
}) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={ariaLabel}>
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
