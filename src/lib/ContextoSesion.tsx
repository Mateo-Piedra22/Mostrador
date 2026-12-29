/**
 * Contexto React de sesión y verificación RBAC (`tienePermiso`) en toda la interfaz.
 *
 * La autorización real siempre se ejecuta en Rust; este contexto evita mostrar acciones
 * o datos restringidos (p. ej. costos, descuentos libres o arqueo esperado) a roles sin permiso.
 * En runtime Tauri falla cerrado (`false`) si no hay sesión cargada; en vista previa web permite
 * recorrer la interfaz demostrativa.
 */

import { createContext, use, useCallback, useMemo, type ReactNode } from "react";
import { enEntornoTauri } from "./ipc";
import { tienePermiso, type ContextoSesion } from "./seguridad";

interface ValorContextoSesion {
  sesion: ContextoSesion | null;
  /** Devuelve `true` si la sesión activa posee el permiso o si está en vista previa web. */
  puede: (permiso: string) => boolean;
}

const ContextoSesionReact = createContext<ValorContextoSesion>({
  sesion: null,
  puede: () => !enEntornoTauri(),
});

export function ProveedorSesion({
  sesion,
  children,
}: {
  sesion: ContextoSesion | null;
  children: ReactNode;
}) {
  const puede = useCallback(
    (permiso: string) => {
      if (!sesion) return !enEntornoTauri();
      return tienePermiso(sesion, permiso);
    },
    [sesion],
  );
  const valor = useMemo<ValorContextoSesion>(() => ({ sesion, puede }), [sesion, puede]);
  return <ContextoSesionReact value={valor}>{children}</ContextoSesionReact>;
}

/** Hook React 19 (`use`) para leer la sesión activa y comprobar permisos RBAC en UI. */
export function useSesion(): ValorContextoSesion {
  return use(ContextoSesionReact);
}
