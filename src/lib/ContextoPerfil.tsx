/**
 * Contexto global del perfil de comercio, tema persistido y 8 flags multirubro (`mod_*`).
 *
 * Aplica la preferencia local de tema de forma síncrona al evaluar el módulo para minimizar
 * el parpadeo inicial (FOUC) y escucha `prefers-color-scheme` cuando el modo es `"sistema"`.
 */

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { enEntornoTauri } from "./ipc";
import {
  aplicarTemaAlDom,
  guardarTemaLocal,
  leerTemaLocal,
  obtenerPerfilComercio,
  PERFIL_PREVIEW_DEFAULT,
  resolverTemaEfectivo,
  type PerfilComercio,
  type TemaPreferencia,
} from "./perfil";
import { obtenerEstadoSistema, type ModulosRubro } from "./tauri";

export type ClaveModuloRubro = keyof Omit<ModulosRubro, "rubro_activo">;

export const MODULOS_DEFAULT: ModulosRubro = {
  rubro_activo: "general",
  mod_variantes: false,
  mod_balanzas_ean13: false,
  mod_lotes_vencimientos: false,
  mod_series_garantia: false,
  mod_listas_precios: false,
  mod_combos_promos: false,
  mod_cuentas_corrientes: true,
  mod_arca_fiscal: false,
};

// Aplicación síncrona temprana para evitar parpadeo antes del primer render.
if (typeof window !== "undefined") {
  const temaGuardado = leerTemaLocal();
  if (temaGuardado) {
    aplicarTemaAlDom(temaGuardado);
  }
}

export interface ValorContextoPerfil {
  perfil: PerfilComercio;
  modulos: ModulosRubro;
  temaPreferido: TemaPreferencia;
  temaEfectivo: "papel" | "obsidiana";
  enVistaPrevia: boolean;
  cargando: boolean;
  /** Devuelve `true` si el módulo multirubro indicado está activo. */
  moduloActivo: (clave: ClaveModuloRubro) => boolean;
  /** Actualiza y persiste localmente el tema visual (`papel` | `obsidiana` | `sistema`). */
  cambiarTema: (tema: TemaPreferencia) => void;
  /** Actualiza el perfil en memoria luego de guardarlo desde configuración. */
  actualizarPerfilLocal: (perfil: PerfilComercio) => void;
  /** Actualiza los flags de rubro en memoria luego de guardar cambios. */
  actualizarModulosLocal: (modulos: ModulosRubro) => void;
  /** Recarga perfil y módulos desde SQLite. */
  recargarPerfil: () => Promise<void>;
}

const ContextoPerfilReact = createContext<ValorContextoPerfil>({
  perfil: PERFIL_PREVIEW_DEFAULT,
  modulos: MODULOS_DEFAULT,
  temaPreferido: "papel",
  temaEfectivo: "papel",
  enVistaPrevia: !enEntornoTauri(),
  cargando: false,
  moduloActivo: (clave) => Boolean(MODULOS_DEFAULT[clave]),
  cambiarTema: () => {},
  actualizarPerfilLocal: () => {},
  actualizarModulosLocal: () => {},
  recargarPerfil: async () => {},
});

export function ProveedorPerfil({
  children,
  perfilInicial,
  modulosIniciales,
}: {
  children: ReactNode;
  perfilInicial?: PerfilComercio | undefined;
  modulosIniciales?: ModulosRubro | undefined;
}) {
  const [perfil, setPerfil] = useState<PerfilComercio>(perfilInicial ?? PERFIL_PREVIEW_DEFAULT);
  const [modulos, setModulos] = useState<ModulosRubro>(modulosIniciales ?? MODULOS_DEFAULT);
  const [temaPreferido, setTemaPreferido] = useState<TemaPreferencia>(
    () => perfilInicial?.tema ?? leerTemaLocal() ?? "papel",
  );
  const [temaEfectivo, setTemaEfectivo] = useState<"papel" | "obsidiana">(() =>
    resolverTemaEfectivo(perfilInicial?.tema ?? leerTemaLocal() ?? "papel"),
  );
  const [enVistaPrevia, setEnVistaPrevia] = useState(!enEntornoTauri());
  const [cargando, setCargando] = useState(true);

  const aplicarTema = useCallback((next: TemaPreferencia, persistirLocal: boolean) => {
    setTemaPreferido(next);
    if (persistirLocal) {
      guardarTemaLocal(next);
    }
    setTemaEfectivo(aplicarTemaAlDom(next));
  }, []);

  useEffect(() => {
    const efectivo = aplicarTemaAlDom(temaPreferido);
    setTemaEfectivo(efectivo);
    if (temaPreferido !== "sistema" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      setTemaEfectivo(aplicarTemaAlDom("sistema"));
    };
    media.addEventListener("change", listener);
    return () => {
      media.removeEventListener("change", listener);
    };
  }, [temaPreferido]);

  const recargarPerfil = useCallback(async () => {
    setCargando(true);
    try {
      const [perfilRes, estadoRes] = await Promise.allSettled([
        obtenerPerfilComercio(),
        obtenerEstadoSistema(),
      ]);
      if (perfilRes.status === "fulfilled") {
        setPerfil(perfilRes.value);
        const temaLocal = leerTemaLocal();
        const temaElegido = enEntornoTauri() ? perfilRes.value.tema : (temaLocal ?? perfilRes.value.tema);
        aplicarTema(temaElegido, true);
      }
      if (estadoRes.status === "fulfilled") {
        setModulos(estadoRes.value.modulos);
        setEnVistaPrevia(Boolean(estadoRes.value.en_vista_previa));
      } else {
        setEnVistaPrevia(!enEntornoTauri());
      }
    } finally {
      setCargando(false);
    }
  }, [aplicarTema]);

  useEffect(() => {
    if (perfilInicial && modulosIniciales) {
      setCargando(false);
      return;
    }
    void recargarPerfil();
  }, [perfilInicial, modulosIniciales, recargarPerfil]);

  const cambiarTema = useCallback(
    (next: TemaPreferencia) => {
      aplicarTema(next, true);
      setPerfil((prev) => ({ ...prev, tema: next }));
    },
    [aplicarTema],
  );

  const actualizarPerfilLocal = useCallback(
    (next: PerfilComercio) => {
      setPerfil(next);
      aplicarTema(next.tema, true);
    },
    [aplicarTema],
  );

  const actualizarModulosLocal = useCallback((next: ModulosRubro) => {
    setModulos(next);
  }, []);

  const moduloActivo = useCallback(
    (clave: ClaveModuloRubro) => Boolean(modulos[clave]),
    [modulos],
  );

  const valor = useMemo<ValorContextoPerfil>(
    () => ({
      perfil,
      modulos,
      temaPreferido,
      temaEfectivo,
      enVistaPrevia,
      cargando,
      moduloActivo,
      cambiarTema,
      actualizarPerfilLocal,
      actualizarModulosLocal,
      recargarPerfil,
    }),
    [
      perfil,
      modulos,
      temaPreferido,
      temaEfectivo,
      enVistaPrevia,
      cargando,
      moduloActivo,
      cambiarTema,
      actualizarPerfilLocal,
      actualizarModulosLocal,
      recargarPerfil,
    ],
  );

  return <ContextoPerfilReact value={valor}>{children}</ContextoPerfilReact>;
}

/** Hook React 19 (`use`) para acceder a perfil comercial, tema y módulos multirubro. */
export function usePerfil(): ValorContextoPerfil {
  return use(ContextoPerfilReact);
}
