/**
 * Estado vacío coherente: ícono + mensaje breve en español + acción principal opcional.
 */

import type { ReactNode } from "react";

export function EmptyState({
  icono,
  titulo,
  descripcion,
  accion,
}: {
  icono?: ReactNode | undefined;
  titulo: string;
  descripcion?: string | undefined;
  accion?: ReactNode | undefined;
}) {
  return (
    <div className="empty-state">
      {icono && <div aria-hidden="true">{icono}</div>}
      <strong>{titulo}</strong>
      {descripcion && <p className="texto-suave">{descripcion}</p>}
      {accion}
    </div>
  );
}
