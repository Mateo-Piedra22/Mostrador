/**
 * Barra compacta y responsiva de filtros sobre listas y reportes.
 */

import type { ReactNode } from "react";

export function FiltrosBar({
  ariaLabel = "Filtros",
  children,
}: {
  ariaLabel?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="filtros-bar" role="search" aria-label={ariaLabel}>
      {children}
    </div>
  );
}
