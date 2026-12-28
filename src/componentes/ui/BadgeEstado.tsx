/**
 * Etiqueta de estado con semántica estricta de color (sin tonos decorativos arbitrarios).
 */

import type { ReactNode } from "react";

export type TonoEstado = "neutro" | "info" | "ok" | "warn" | "err";

export function BadgeEstado({
  tono = "neutro",
  className = "",
  children,
}: {
  tono?: TonoEstado | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  const claseTono = tono === "neutro" ? "" : tono;
  return <span className={`chip ${claseTono} ${className}`.trim()}>{children}</span>;
}
