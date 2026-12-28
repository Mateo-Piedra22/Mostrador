/**
 * Contexto React de sesión y verificación RBAC (`tienePermiso`) en toda la interfaz.
 *
 * La autorización real siempre se ejecuta en Rust; este contexto evita mostrar acciones
 * o datos restringidos (p. ej. costos, descuentos libres o arqueo esperado) a roles sin permiso.
 */

import { createContext, use, type ReactNode } from "react";
import { tienePermiso, type ContextoSesion } from "./seguridad";

interface ValorContextoSesion {
  sesion: ContextoSesion | null;
  /** Devuelve `true` si la sesión activa posee el permiso o si la seguridad está desactivada. */
  puede: (permiso: string) => boolean;
}

const ContextoSesionReact = createContext<ValorContextoSesion>({
  sesion: null,
  puede: () => true,
});

export function ProveedorSesion({
  sesion,
  children,
}: {
  sesion: ContextoSesion | null;
  children: ReactNode;
}) {
  const valor: ValorContextoSesion = {
    sesion,
    puede: (permiso: string) => {
      if (!sesion) return true;
      return tienePermiso(sesion, permiso);
    },
  };
  return <ContextoSesionReact value={valor}>{children}</ContextoSesionReact>;
}

/** Hook React 19 (`use`) para leer la sesión activa y comprobar permisos RBAC en UI. */
export function useSesion(): ValorContextoSesion {
  return use(ContextoSesionReact);
}
