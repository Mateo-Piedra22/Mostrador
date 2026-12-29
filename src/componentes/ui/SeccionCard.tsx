/**
 * Tarjeta de sección estandarizada con cabecera opcional (título, subtítulo y acciones).
 */

import { useId, type ReactNode } from "react";

export interface SeccionCardProps {
  titulo?: string | undefined;
  subtitulo?: string | undefined;
  acciones?: ReactNode | undefined;
  children: ReactNode;
  className?: string | undefined;
  id?: string | undefined;
  nivelTitulo?: "h2" | "h3" | undefined;
}

export function SeccionCard({
  titulo,
  subtitulo,
  acciones,
  children,
  className,
  id,
  nivelTitulo = "h2",
}: SeccionCardProps) {
  const tituloId = useId();
  const clases = className ? `seccion-card ${className}` : "seccion-card";
  const mostrarCabecera = Boolean(titulo || subtitulo || acciones);

  return (
    <section
      id={id}
      className={clases}
      aria-labelledby={titulo ? tituloId : undefined}
    >
      {mostrarCabecera && (
        <header className="seccion-card-head">
          {(titulo || subtitulo) && (
            <div className="seccion-card-titulos">
              {titulo &&
                (nivelTitulo === "h3" ? (
                  <h3 id={tituloId} className="seccion-card-titulo">
                    {titulo}
                  </h3>
                ) : (
                  <h2 id={tituloId} className="seccion-card-titulo">
                    {titulo}
                  </h2>
                ))}
              {subtitulo && (
                <p className="seccion-card-subtitulo">{subtitulo}</p>
              )}
            </div>
          )}
          {acciones && <div className="seccion-card-acciones">{acciones}</div>}
        </header>
      )}
      <div className="seccion-card-body">{children}</div>
    </section>
  );
}
