/**
 * Botón reutilizable con variantes semánticas (`primario`, `secundario`, `ghost`, `peligro`).
 */

import type { ButtonHTMLAttributes, ReactNode } from "react";

export type VarianteBoton = "primario" | "secundario" | "ghost" | "peligro";
export type TamanoBoton = "sm" | "md" | "tactil";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: VarianteBoton | undefined;
  tamano?: TamanoBoton | undefined;
  soloIcono?: boolean | undefined;
  children: ReactNode;
}

export function Button({
  variante = "secundario",
  tamano = "md",
  soloIcono = false,
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const clases = [
    "btn",
    variante === "primario"
      ? "btn-primario"
      : variante === "peligro"
        ? "btn-peligro"
        : variante === "ghost"
          ? "btn-ghost"
          : "",
    tamano === "sm" ? "btn-sm" : tamano === "tactil" ? "btn-tactil" : "",
    soloIcono ? "btn-icon" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button type={type} className={clases} {...rest}>
      {children}
    </button>
  );
}
