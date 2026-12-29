/**
 * Tabla operativa estandarizada con cabecera fija y modo tarjeta en contenedores `< 600px`.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { EmptyState } from "./EmptyState";

export type TipoColumnaTabla = "texto" | "numero" | "codigo" | "estado" | "acciones";

export interface ColumnaTabla<T> {
  clave: string;
  titulo: string;
  alineacion?: "left" | "right" | "center" | undefined;
  ancho?: string | undefined;
  minAncho?: string | undefined;
  nowrap?: boolean | undefined;
  tipo?: TipoColumnaTabla | undefined;
  ocultarEnMovil?: boolean | undefined;
  render: (fila: T) => ReactNode;
}

function resolverAlineacion<T>(col: ColumnaTabla<T>): "left" | "right" | "center" | undefined {
  if (col.alineacion) return col.alineacion;
  if (col.tipo === "numero") return "right";
  return undefined;
}

function clasesColumna<T>(col: ColumnaTabla<T>): string | undefined {
  const clases: string[] = [];
  const alineacion = resolverAlineacion(col);
  if (alineacion === "right") clases.push("col-num");
  if (col.tipo === "codigo") clases.push("col-codigo");
  if (col.tipo === "estado") clases.push("col-estado");
  if (col.tipo === "acciones") clases.push("col-acciones");
  if (col.nowrap) clases.push("col-nowrap");
  if (col.ocultarEnMovil) clases.push("col-ocultar-movil");
  return clases.length > 0 ? clases.join(" ") : undefined;
}

function estiloColumna<T>(col: ColumnaTabla<T>): CSSProperties | undefined {
  const alineacion = resolverAlineacion(col);
  const estilo: CSSProperties = {};
  if (col.ancho) estilo.width = col.ancho;
  if (col.minAncho) estilo.minWidth = col.minAncho;
  if (alineacion) estilo.textAlign = alineacion;
  return Object.keys(estilo).length > 0 ? estilo : undefined;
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
                scope="col"
                className={clasesColumna(col)}
                style={estiloColumna(col)}
              >
                {col.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.length === 0 ? (
            <tr>
              <td colSpan={columnas.length} className="tabla-empty-cell">
                <div className="tabla-empty-compact">
                  {typeof vacio === "string" ? <EmptyState titulo={vacio} /> : vacio}
                </div>
              </td>
            </tr>
          ) : (
            filas.map((fila, idx) => (
              <tr key={obtenerClave(fila, idx)}>
                {columnas.map((col) => (
                  <td
                    key={col.clave}
                    data-label={col.titulo}
                    className={clasesColumna(col)}
                    style={estiloColumna(col)}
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
