/**
 * Tira responsiva de indicadores clave (`4` columnas en desktop, `2` en tablet, `1` en móvil).
 * Acepta una lista declarativa `items` y/o contenido personalizado vía `children`.
 */

import type { ReactNode } from "react";

export type TonoKpi = "ok" | "warn" | "err" | "info";

export interface KpiItem {
  clave: string;
  etiqueta: string;
  valor: ReactNode;
  detalle?: ReactNode | undefined;
  tono?: TonoKpi | undefined;
  compacta?: boolean | undefined;
}

export interface KpiStripProps {
  items?: KpiItem[] | undefined;
  children?: ReactNode | undefined;
  etiqueta?: string | undefined;
  className?: string | undefined;
}

export function KpiStrip({
  items,
  children,
  etiqueta = "Indicadores clave",
  className,
}: KpiStripProps) {
  const clases = className ? `kpi-strip ${className}` : "kpi-strip";

  return (
    <section className={clases} aria-label={etiqueta}>
      {items?.map((item) => {
        const clasesValor = [
          "metric-val",
          item.compacta ? "metric-val-compacta" : "",
          item.tono ?? "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <div key={item.clave} className="metric-cell">
            <div className="metric-lbl">{item.etiqueta}</div>
            <div className={clasesValor}>{item.valor}</div>
            {item.detalle !== undefined && (
              <div className="metric-sub">{item.detalle}</div>
            )}
          </div>
        );
      })}
      {children}
    </section>
  );
}
