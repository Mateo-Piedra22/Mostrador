/**
 * Contexto global del perfil de comercio, tema, paleta y 8 flags multirubro (`mod_*`).
 *
 * Aplica la preferencia local de tema y paleta de forma síncrona al evaluar el módulo
 * para minimizar el parpadeo inicial (FOUC). La caché local es solo anti-parpadeo:
 * al hidratar dentro de la aplicación de escritorio, el valor guardado en la base
 * de datos gana siempre y la caché se reescribe después de leer o guardar.
 */

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { notificar } from "./avisos";
import { enEntornoTauri, extraerMensajeError } from "./ipc";
import {
  aplicarDensidadAlDom,
  aplicarPaletaAlDom,
  aplicarTamanoTextoAlDom,
  aplicarTemaAlDom,
  guardarPreferenciasUiCache,
  invocarGuardarPreferenciasUi,
  leerPreferenciasUi,
  normalizarPreferenciasUi,
  obtenerPerfilComercio,
  PERFIL_PREVIEW_DEFAULT,
  preferenciasDesdePerfil,
  resolverTemaEfectivo,
  type PaletaPreferida,
  type PerfilComercio,
  type PreferenciasUi,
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
  const cache = leerPreferenciasUi();
  aplicarTemaAlDom(cache.tema);
  aplicarPaletaAlDom(cache.paleta);
  aplicarDensidadAlDom(cache.densidad);
  aplicarTamanoTextoAlDom(cache.tamano_texto);
}

export interface ValorContextoPerfil {
  perfil: PerfilComercio;
  modulos: ModulosRubro;
  temaPreferido: TemaPreferencia;
  temaEfectivo: "papel" | "obsidiana";
  paletaPreferida: PaletaPreferida;
  preferenciasUi: PreferenciasUi;
  enVistaPrevia: boolean;
  cargando: boolean;
  /** Devuelve `true` si el módulo multirubro indicado está activo. */
  moduloActivo: (clave: ClaveModuloRubro) => boolean;
  /** Actualiza y persiste el tema visual (`papel` | `obsidiana` | `sistema`). */
  cambiarTema: (tema: TemaPreferencia) => Promise<void>;
  /** Actualiza y persiste la paleta (`ninguna` | `lino` | `argenpos`). */
  cambiarPaleta: (paleta: PaletaPreferida) => Promise<void>;
  /** Fusiona y persiste un parche de preferencias de interfaz. */
  guardarPreferenciasUi: (parche: Partial<PreferenciasUi>) => Promise<void>;
  /** Actualiza el perfil en memoria luego de guardarlo desde configuración. */
  actualizarPerfilLocal: (perfil: PerfilComercio) => void;
  /** Actualiza los flags de rubro en memoria luego de guardar cambios. */
  actualizarModulosLocal: (modulos: ModulosRubro) => void;
  /** Recarga perfil y módulos desde la base de datos. */
  recargarPerfil: () => Promise<void>;
}

const ContextoPerfilReact = createContext<ValorContextoPerfil>({
  perfil: PERFIL_PREVIEW_DEFAULT,
  modulos: MODULOS_DEFAULT,
  temaPreferido: "papel",
  temaEfectivo: "papel",
  paletaPreferida: "ninguna",
  preferenciasUi: {
    tema: "papel",
    paleta: "ninguna",
    sidebar_colapsada: false,
    densidad: "comoda",
    tamano_texto: "normal",
    toast_posicion: "top-right",
    tabs: {},
    filtros: {},
    pos: {},
  },
  enVistaPrevia: !enEntornoTauri(),
  cargando: false,
  moduloActivo: (clave) => Boolean(MODULOS_DEFAULT[clave]),
  cambiarTema: async () => {},
  cambiarPaleta: async () => {},
  guardarPreferenciasUi: async () => {},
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
  const preferenciasIniciales = useMemo(
    () =>
      perfilInicial
        ? preferenciasDesdePerfil(perfilInicial)
        : leerPreferenciasUi(),
    [perfilInicial],
  );
  const [perfil, setPerfil] = useState<PerfilComercio>(perfilInicial ?? PERFIL_PREVIEW_DEFAULT);
  const [modulos, setModulos] = useState<ModulosRubro>(modulosIniciales ?? MODULOS_DEFAULT);
  const [temaPreferido, setTemaPreferido] = useState<TemaPreferencia>(
    () => preferenciasIniciales.tema,
  );
  const [temaEfectivo, setTemaEfectivo] = useState<"papel" | "obsidiana">(() =>
    resolverTemaEfectivo(preferenciasIniciales.tema),
  );
  const [paletaPreferida, setPaletaPreferida] = useState<PaletaPreferida>(
    () => preferenciasIniciales.paleta,
  );
  const [preferenciasUi, setPreferenciasUi] = useState<PreferenciasUi>(preferenciasIniciales);
  const [enVistaPrevia, setEnVistaPrevia] = useState(!enEntornoTauri());
  const [cargando, setCargando] = useState(true);
  const montadoRef = useRef(true);
  const colaWritesRef = useRef<Promise<void>>(Promise.resolve());
  const seqRef = useRef({ tema: 0, paleta: 0, prefs: 0 });
  const seqRecargaRef = useRef(0);
  const ultimoServidorRef = useRef<PreferenciasUi>(preferenciasIniciales);
  const enVueloRef = useRef({ tema: 0, paleta: 0, prefs: 0 });
  const actualRef = useRef<{ tema: TemaPreferencia; paleta: PaletaPreferida }>({
    tema: preferenciasIniciales.tema,
    paleta: preferenciasIniciales.paleta,
  });

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  const aplicarEstadoUi = useCallback(
    (tema: TemaPreferencia, paleta: PaletaPreferida, persistirLocal: boolean) => {
      actualRef.current = { tema, paleta };
      setTemaPreferido(tema);
      setPaletaPreferida(paleta);
      setPreferenciasUi((prev) => ({ ...prev, tema, paleta }));
      setTemaEfectivo(aplicarTemaAlDom(tema));
      aplicarPaletaAlDom(paleta);
      if (persistirLocal) {
        guardarPreferenciasUiCache({ ...leerPreferenciasUi(), tema, paleta });
      }
    },
    [],
  );

  const encolarWrite = useCallback((tarea: () => Promise<void>): Promise<void> => {
    const siguiente = colaWritesRef.current.then(tarea, tarea);
    colaWritesRef.current = siguiente.catch(() => {
      // Cada tarea maneja y revierte su propio error sin trabar la cola.
    });
    return siguiente;
  }, []);

  const aplicarRespuestaServidor = useCallback((guardado: PerfilComercio) => {
    const prefsGuardadas = preferenciasDesdePerfil(guardado);
    ultimoServidorRef.current = prefsGuardadas;
    const mantenerTema = enVueloRef.current.tema > 0;
    const mantenerPaleta = enVueloRef.current.paleta > 0;
    const mantenerPrefs = enVueloRef.current.prefs > 0;
    const temaEfectivoNuevo = mantenerTema ? actualRef.current.tema : prefsGuardadas.tema;
    const paletaEfectivaNueva = mantenerPaleta ? actualRef.current.paleta : prefsGuardadas.paleta;
    actualRef.current = { tema: temaEfectivoNuevo, paleta: paletaEfectivaNueva };

    setPerfil((prev) => ({
      ...guardado,
      tema: mantenerTema ? prev.tema : guardado.tema,
    }));
    setPreferenciasUi((prev) => {
      const base = mantenerPrefs ? prev : prefsGuardadas;
      return { ...base, tema: temaEfectivoNuevo, paleta: paletaEfectivaNueva };
    });
    if (!guardado.publico && !mantenerTema && !mantenerPaleta && !mantenerPrefs) {
      guardarPreferenciasUiCache(prefsGuardadas, guardado.tema_guardado_en);
    }
    if (!mantenerTema) {
      setTemaPreferido(temaEfectivoNuevo);
      setTemaEfectivo(aplicarTemaAlDom(temaEfectivoNuevo));
    }
    if (!mantenerPaleta) {
      setPaletaPreferida(paletaEfectivaNueva);
      aplicarPaletaAlDom(paletaEfectivaNueva);
    }
    if (!mantenerPrefs) {
      aplicarDensidadAlDom(prefsGuardadas.densidad);
      aplicarTamanoTextoAlDom(prefsGuardadas.tamano_texto);
    }
  }, []);

  useEffect(() => {
    aplicarDensidadAlDom(preferenciasUi.densidad);
  }, [preferenciasUi.densidad]);

  useEffect(() => {
    aplicarTamanoTextoAlDom(preferenciasUi.tamano_texto);
  }, [preferenciasUi.tamano_texto]);

  useEffect(() => {
    const efectivo = aplicarTemaAlDom(temaPreferido);
    setTemaEfectivo(efectivo);
    aplicarPaletaAlDom(paletaPreferida);
    if (temaPreferido !== "sistema" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      setTemaEfectivo(aplicarTemaAlDom("sistema"));
      aplicarPaletaAlDom(paletaPreferida);
    };
    media.addEventListener("change", listener);
    return () => {
      media.removeEventListener("change", listener);
    };
  }, [temaPreferido, paletaPreferida]);

  const recargarPerfil = useCallback(async () => {
    const seqCarga = ++seqRecargaRef.current;
    setCargando(true);
    try {
      const [perfilRes, estadoRes] = await Promise.allSettled([
        obtenerPerfilComercio(),
        obtenerEstadoSistema(),
      ]);
      if (!montadoRef.current || seqRecargaRef.current !== seqCarga) return;
      if (perfilRes.status === "fulfilled") {
        // Antes del login, `obtener_perfil_publico` devuelve `publico: true` con defaults (`{}`);
        // no sobrescribir `localStorage` ni el tema/paleta anti-parpadeo hasta iniciar sesión.
        if (enEntornoTauri() && perfilRes.value.publico) {
          setPerfil(perfilRes.value);
          if (
            enVueloRef.current.tema === 0 &&
            enVueloRef.current.paleta === 0 &&
            enVueloRef.current.prefs === 0
          ) {
            const cache = leerPreferenciasUi();
            ultimoServidorRef.current = cache;
            setPreferenciasUi(cache);
            aplicarEstadoUi(cache.tema, cache.paleta, false);
          }
        } else {
          const mantenerTema = enVueloRef.current.tema > 0;
          const mantenerPaleta = enVueloRef.current.paleta > 0;
          const mantenerPrefs = enVueloRef.current.prefs > 0;
          const prefsDeBase = preferenciasDesdePerfil(perfilRes.value);
          // La caché solo se usa en vista previa; con la app nativa gana siempre la base.
          const prefsFinales = enEntornoTauri()
            ? prefsDeBase
            : normalizarPreferenciasUi({
                ...prefsDeBase,
                tema: leerPreferenciasUi().tema,
              });
          ultimoServidorRef.current = prefsFinales;
          setPerfil((prev) => ({
            ...perfilRes.value,
            tema: mantenerTema ? prev.tema : perfilRes.value.tema,
          }));
          const temaFinal = mantenerTema ? actualRef.current.tema : prefsFinales.tema;
          const paletaFinal = mantenerPaleta ? actualRef.current.paleta : prefsFinales.paleta;
          setPreferenciasUi((prev) => ({
            ...(mantenerPrefs ? prev : prefsFinales),
            tema: temaFinal,
            paleta: paletaFinal,
          }));
          if (!mantenerTema && !mantenerPaleta) {
            aplicarEstadoUi(temaFinal, paletaFinal, false);
          }
          if (!mantenerTema && !mantenerPaleta && !mantenerPrefs) {
            guardarPreferenciasUiCache(prefsFinales, perfilRes.value.tema_guardado_en);
          }
        }
      }
      if (estadoRes.status === "fulfilled") {
        setModulos(estadoRes.value.modulos);
        setEnVistaPrevia(Boolean(estadoRes.value.en_vista_previa));
      } else {
        setEnVistaPrevia(!enEntornoTauri());
      }
    } finally {
      if (montadoRef.current && seqRecargaRef.current === seqCarga) {
        setCargando(false);
      }
    }
  }, [aplicarEstadoUi]);

  useEffect(() => {
    if (perfilInicial && modulosIniciales) {
      setCargando(false);
      return;
    }
    void recargarPerfil();
  }, [perfilInicial, modulosIniciales, recargarPerfil]);

  const cambiarTema = useCallback(
    async (next: TemaPreferencia) => {
      const miSeq = ++seqRef.current.tema;
      actualRef.current = { ...actualRef.current, tema: next };
      setTemaPreferido(next);
      setPreferenciasUi((prev) => ({ ...prev, tema: next }));
      if (!enEntornoTauri()) {
        guardarPreferenciasUiCache({ ...leerPreferenciasUi(), tema: next });
      }
      setTemaEfectivo(aplicarTemaAlDom(next));
      aplicarPaletaAlDom(actualRef.current.paleta);
      setPerfil((prev) => ({ ...prev, tema: next }));
      if (!enEntornoTauri()) return;

      enVueloRef.current.tema += 1;
      await encolarWrite(async () => {
        try {
          const guardado = await invocarGuardarPreferenciasUi({ tema: next });
          enVueloRef.current.tema = Math.max(0, enVueloRef.current.tema - 1);
          if (!montadoRef.current) return;
          aplicarRespuestaServidor(guardado);
        } catch (err) {
          enVueloRef.current.tema = Math.max(0, enVueloRef.current.tema - 1);
          if (!montadoRef.current) return;
          if (seqRef.current.tema === miSeq) {
            const temaRevert = ultimoServidorRef.current.tema;
            actualRef.current = { ...actualRef.current, tema: temaRevert };
            setTemaPreferido(temaRevert);
            setPreferenciasUi((prev) => ({ ...prev, tema: temaRevert }));
            setTemaEfectivo(aplicarTemaAlDom(temaRevert));
            aplicarPaletaAlDom(actualRef.current.paleta);
            setPerfil((prev) => ({ ...prev, tema: temaRevert }));
          }
          notificar({
            id: "perfil-tema-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo guardar el tema."),
          });
        }
      });
    },
    [aplicarRespuestaServidor, encolarWrite],
  );

  const cambiarPaleta = useCallback(
    async (next: PaletaPreferida) => {
      const miSeq = ++seqRef.current.paleta;
      actualRef.current = { ...actualRef.current, paleta: next };
      setPaletaPreferida(next);
      setPreferenciasUi((prev) => ({ ...prev, paleta: next }));
      if (!enEntornoTauri()) {
        guardarPreferenciasUiCache({ ...leerPreferenciasUi(), paleta: next });
      }
      aplicarPaletaAlDom(next);
      if (!enEntornoTauri()) return;

      enVueloRef.current.paleta += 1;
      await encolarWrite(async () => {
        try {
          const guardado = await invocarGuardarPreferenciasUi({ paleta: next });
          enVueloRef.current.paleta = Math.max(0, enVueloRef.current.paleta - 1);
          if (!montadoRef.current) return;
          aplicarRespuestaServidor(guardado);
        } catch (err) {
          enVueloRef.current.paleta = Math.max(0, enVueloRef.current.paleta - 1);
          if (!montadoRef.current) return;
          if (seqRef.current.paleta === miSeq) {
            const paletaRevert = ultimoServidorRef.current.paleta;
            actualRef.current = { ...actualRef.current, paleta: paletaRevert };
            setPaletaPreferida(paletaRevert);
            setPreferenciasUi((prev) => ({ ...prev, paleta: paletaRevert }));
            aplicarPaletaAlDom(paletaRevert);
          }
          notificar({
            id: "perfil-paleta-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo guardar la paleta."),
          });
        }
      });
    },
    [aplicarRespuestaServidor, encolarWrite],
  );

  const guardarPreferenciasUi = useCallback(
    async (parche: Partial<PreferenciasUi>) => {
      const tocaTema = parche.tema !== undefined;
      const tocaPaleta = parche.paleta !== undefined;
      const miSeqPrefs = ++seqRef.current.prefs;
      const miSeqTema = tocaTema ? ++seqRef.current.tema : 0;
      const miSeqPaleta = tocaPaleta ? ++seqRef.current.paleta : 0;

      setPreferenciasUi((prev) => normalizarPreferenciasUi({ ...prev, ...parche }));
      if (!enEntornoTauri()) {
        guardarPreferenciasUiCache(normalizarPreferenciasUi({ ...leerPreferenciasUi(), ...parche }));
      }
      if (tocaTema && parche.tema) {
        actualRef.current = { ...actualRef.current, tema: parche.tema };
        setTemaPreferido(parche.tema);
        setTemaEfectivo(aplicarTemaAlDom(parche.tema));
        aplicarPaletaAlDom(actualRef.current.paleta);
        setPerfil((prev) => ({ ...prev, tema: parche.tema ?? prev.tema }));
      }
      if (tocaPaleta && parche.paleta) {
        actualRef.current = { ...actualRef.current, paleta: parche.paleta };
        setPaletaPreferida(parche.paleta);
        aplicarPaletaAlDom(parche.paleta);
      }
      if (!enEntornoTauri()) return;

      enVueloRef.current.prefs += 1;
      if (tocaTema) enVueloRef.current.tema += 1;
      if (tocaPaleta) enVueloRef.current.paleta += 1;
      await encolarWrite(async () => {
        try {
          const guardado = await invocarGuardarPreferenciasUi({
            tema: parche.tema,
            paleta: parche.paleta,
            preferencias: parche,
          });
          enVueloRef.current.prefs = Math.max(0, enVueloRef.current.prefs - 1);
          if (tocaTema) enVueloRef.current.tema = Math.max(0, enVueloRef.current.tema - 1);
          if (tocaPaleta) enVueloRef.current.paleta = Math.max(0, enVueloRef.current.paleta - 1);
          if (!montadoRef.current) return;
          aplicarRespuestaServidor(guardado);
        } catch (err) {
          enVueloRef.current.prefs = Math.max(0, enVueloRef.current.prefs - 1);
          if (tocaTema) enVueloRef.current.tema = Math.max(0, enVueloRef.current.tema - 1);
          if (tocaPaleta) enVueloRef.current.paleta = Math.max(0, enVueloRef.current.paleta - 1);
          if (!montadoRef.current) return;
          const base = ultimoServidorRef.current;
          const revTema = tocaTema && seqRef.current.tema === miSeqTema;
          const revPaleta = tocaPaleta && seqRef.current.paleta === miSeqPaleta;
          setPreferenciasUi((prev) => ({
            ...(seqRef.current.prefs === miSeqPrefs ? base : prev),
            tema: revTema ? base.tema : prev.tema,
            paleta: revPaleta ? base.paleta : prev.paleta,
          }));
          if (revTema) {
            actualRef.current = { ...actualRef.current, tema: base.tema };
            setTemaPreferido(base.tema);
            setTemaEfectivo(aplicarTemaAlDom(base.tema));
            aplicarPaletaAlDom(revPaleta ? base.paleta : actualRef.current.paleta);
            setPerfil((prev) => ({ ...prev, tema: base.tema }));
          }
          if (revPaleta) {
            actualRef.current = { ...actualRef.current, paleta: base.paleta };
            setPaletaPreferida(base.paleta);
            aplicarPaletaAlDom(base.paleta);
          }
          notificar({
            id: "perfil-preferencias-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudieron guardar las preferencias."),
          });
        }
      });
    },
    [aplicarRespuestaServidor, encolarWrite],
  );

  const actualizarPerfilLocal = useCallback(
    (next: PerfilComercio) => {
      setPerfil(next);
      const prefs = preferenciasDesdePerfil(next);
      ultimoServidorRef.current = prefs;
      setPreferenciasUi(prefs);
      aplicarEstadoUi(prefs.tema, prefs.paleta, false);
      if (!next.publico) {
        guardarPreferenciasUiCache(prefs, next.tema_guardado_en);
      }
    },
    [aplicarEstadoUi],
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
      paletaPreferida,
      preferenciasUi,
      enVistaPrevia,
      cargando,
      moduloActivo,
      cambiarTema,
      cambiarPaleta,
      guardarPreferenciasUi,
      actualizarPerfilLocal,
      actualizarModulosLocal,
      recargarPerfil,
    }),
    [
      perfil,
      modulos,
      temaPreferido,
      temaEfectivo,
      paletaPreferida,
      preferenciasUi,
      enVistaPrevia,
      cargando,
      moduloActivo,
      cambiarTema,
      cambiarPaleta,
      guardarPreferenciasUi,
      actualizarPerfilLocal,
      actualizarModulosLocal,
      recargarPerfil,
    ],
  );

  return <ContextoPerfilReact value={valor}>{children}</ContextoPerfilReact>;
}

/** Hook React 19 (`use`) para acceder a perfil comercial, tema, paleta y módulos multirubro. */
export function usePerfil(): ValorContextoPerfil {
  return use(ContextoPerfilReact);
}
