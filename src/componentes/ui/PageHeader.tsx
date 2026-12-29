/**
 * Encabezado unificado de vista: título `<h1>` único, subtítulo, badges y acciones a la derecha.
 * En desktop (`>= 1024px`) oculta visualmente el título redundante de la barra superior.
 */

import type { ReactNode } from "react";

export interface PageHeaderProps {
  titulo: string;
  subtitulo?: string | undefined;
  badges?: ReactNode | undefined;
  acciones?: ReactNode | undefined;
  className?: string | undefined;
}

export function PageHeader({
  titulo,
  subtitulo,
  badges,
  acciones,
  className,
}: PageHeaderProps) {
  const clases = className ? `page-header ${className}` : "page-header";

  return (
    <header className={clases}>
      <div className="page-header-izq">
        <div className="page-header-titulo-fila">
          <h1>{titulo}</h1>
          {badges && <div className="page-header-badges">{badges}</div>}
        </div>
        {subtitulo && <p className="page-header-subtitulo">{subtitulo}</p>}
      </div>
      {acciones && <div className="page-header-acciones">{acciones}</div>}
    </header>
  );
}
