import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BarChart3, FileText, Landmark, Printer, Receipt, Settings, ShoppingCart, Tag, Truck, Users, Wallet } from "lucide-react";

import { type EntidadPaleta, type ItemNavPaleta } from "../componentes/ui/PaletaComandos";

import { type EntradaAlertaDescartada } from "../componentes/ui/PopoverAlertas";

import { liberarBloqueoModales } from "../componentes/ui/useModalAccesible";

import { ATAJOS, esCampoTexto, esModalActivo } from "../lib/atajos";

import { notificar } from "../lib/avisos";

import { usePerfil } from "../lib/ContextoPerfil";

import { extenderSesionEscanerMovil, mensajePorMotivoDetencion, resetearAvisoErrorConfigHid, suscribirEventosEscanerMovil, suscribirLecturasMoviles, type DetencionEscanerInfo } from "../lib/escaner_movil";

import { formatearCentavosEs } from "../lib/dinero";

import { enEntornoTauri, extraerMensajeError, limpiarTokenSesion, obtenerTokenSesion, registrarManejadorSesionInvalida } from "../lib/ipc";

import { emitirDatosActualizados, esVistaPermitida, escribirVistaEnHash, EVENTO_DATOS_ACTUALIZADOS, leerVistaDesdeHash, limpiarDeepLinksPendientes, primeraVistaPermitida, RUTAS_VALIDAS, solicitarFiltroVista, solicitarSeleccionEntidad, type VistaApp } from "../lib/navegacion";

import { obtenerSesionActual, tienePermiso, type ContextoSesion } from "../lib/seguridad";

import { descartarAlerta as descartarAlertaServidor, esAlertaIdBackend, esAlertaIdSoloUi, obtenerAlertasOperativas, restaurarAlertasDescartadas, type AlertasOperativas } from "../lib/soporte";

import { limpiarIdempotenciaVenta } from "../lib/transacciones";

import { type EstadoActualizacion, type ProgresoActualizacion } from "../lib/tauri";

const INTERVALO_ALERTAS_MS = 5 * 60 * 1000;

function esHashVacio(): boolean {
  if (typeof window === "undefined") return true;
  return !window.location.hash || window.location.hash === "#" || window.location.hash === "#/";
}

function etiquetaAtajo(clave: string): string {
  return ATAJOS.find((a) => a.clave === clave)?.etiqueta ?? clave;
}

interface ItemNav {
  vista: VistaApp;
  etiqueta: string;
  grupo: "Operar" | "Negocio" | "Gestión";
  icono: typeof ShoppingCart;
}

export function useAppEstado() {
  const {
    perfil,
    moduloActivo,
    enVistaPrevia,
    cargando: cargandoPerfil,
    preferenciasUi,
    guardarPreferenciasUi,
    recargarPerfil,
  } = usePerfil();

  const sidebarColapsada = preferenciasUi.sidebar_colapsada;
  const hashInicialVacioRef = useRef<boolean>(esHashVacio());
  const preferenciaVistaRestauradaRef = useRef(false);
  const [vista, setVista] = useState<VistaApp>(() => leerVistaDesdeHash(moduloActivo));
  const [drawerMovil, setDrawerMovil] = useState(false);
  const [sesion, setSesion] = useState<ContextoSesion | null>(null);
  const [cargandoSesion, setCargandoSesion] = useState(true);
  const [requiereLogin, setRequiereLogin] = useState(false);
  const [reauthMotivo, setReauthMotivo] = useState<string | null>(null);
  const [paletaAbierta, setPaletaAbierta] = useState(false);
  const [atajosAbierto, setAtajosAbierto] = useState(false);
  const [escanerAbierto, setEscanerAbierto] = useState(false);
  const [escanerActivoResumen, setEscanerActivoResumen] = useState(false);
  const [segundosPorVencerEscaner, setSegundosPorVencerEscaner] = useState<number | null>(null);
  const [extendiendoEscaner, setExtendiendoEscaner] = useState(false);
  const [ultimoMotivoDetencion, setUltimoMotivoDetencion] = useState<DetencionEscanerInfo | null>(
    null,
  );
  const [actualizacion, setActualizacion] = useState<EstadoActualizacion | null>(null);
  const [actualizacionPospuestaVersion, setActualizacionPospuestaVersion] = useState<string | null>(
    null,
  );
  const [verificandoUpd, setVerificandoUpd] = useState(false);
  const [instalandoUpd, setInstalandoUpd] = useState(false);
  const [progresoActualizacion, setProgresoActualizacion] = useState<ProgresoActualizacion | null>(
    null,
  );
  const [ultimoChequeoUpd, setUltimoChequeoUpd] = useState<string | null>(null);
  const [drawerActualizacionesAbierto, setDrawerActualizacionesAbierto] = useState(false);
  const [alertas, setAlertas] = useState<AlertasOperativas | null>(null);
  const [onboardingOmitido, setOnboardingOmitido] = useState(false);
  const [avisoFoco, setAvisoFoco] = useState("");
  const temporizadorFocoRef = useRef<number | null>(null);
  const autoCheckEjecutadoRef = useRef<number | null>(null);
  const verificandoUpdRef = useRef(false);
  const instalandoUpdRef = useRef(false);
  const sesionActivaRef = useRef<number | null>(null);
  sesionActivaRef.current = sesion ? sesion.usuario_id : null;

  const anunciarFoco = useCallback((mensaje: string) => {
    setAvisoFoco(mensaje);
    if (temporizadorFocoRef.current !== null) {
      window.clearTimeout(temporizadorFocoRef.current);
    }
    temporizadorFocoRef.current = window.setTimeout(() => setAvisoFoco(""), 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (temporizadorFocoRef.current !== null) {
        window.clearTimeout(temporizadorFocoRef.current);
      }
    };
  }, []);

  const puedeEnSesion = useCallback(
    (permiso: string) => tienePermiso(sesion, permiso),
    [sesion],
  );
  const puedeInstalarActualizacion = puedeEnSesion("config.manage");
  const puedeAbrirConfiguracion = Boolean(
    sesion && esVistaPermitida("configuracion", moduloActivo, puedeEnSesion),
  );
  const autoCheckUpd = preferenciasUi.filtros.autoCheckActualizaciones !== false;
  const hayActualizacionVisible = Boolean(
    actualizacion?.disponible &&
      actualizacion.version_nueva &&
      actualizacion.version_nueva !== actualizacionPospuestaVersion,
  );

  const vistaFallback = useMemo(
    () => (sesion ? primeraVistaPermitida(moduloActivo, puedeEnSesion) : null),
    [sesion, moduloActivo, puedeEnSesion],
  );

  // Evita montar un panel restringido ni siquiera durante un frame antes de redirigir.
  const vistaEfectiva: VistaApp | null = useMemo(() => {
    if (!sesion) return null;
    if (esVistaPermitida(vista, moduloActivo, puedeEnSesion)) return vista;
    return vistaFallback;
  }, [sesion, vista, moduloActivo, puedeEnSesion, vistaFallback]);

  const irAVista = useCallback(
    (next: VistaApp) => {
      if (!sesion || !esVistaPermitida(next, moduloActivo, puedeEnSesion)) {
        setDrawerMovil(false);
        notificar({
          id: "navegacion-sin-permiso",
          tono: "aviso",
          texto: "No tenés permiso para acceder a esa sección.",
        });
        return;
      }
      preferenciaVistaRestauradaRef.current = true;
      setVista(next);
      escribirVistaEnHash(next);
      setDrawerMovil(false);
      void guardarPreferenciasUi({ tabs: { ...preferenciasUi.tabs, vista: next } });
    },
    [sesion, moduloActivo, puedeEnSesion, guardarPreferenciasUi, preferenciasUi.tabs],
  );

  useEffect(() => {
    if (cargandoSesion || requiereLogin || !sesion || cargandoPerfil) return;

    // Restaura `preferenciasUi.tabs.vista` una sola vez cuando el hash inicial estaba vacío.
    if (!preferenciaVistaRestauradaRef.current) {
      preferenciaVistaRestauradaRef.current = true;
      if (hashInicialVacioRef.current) {
        const tabGuardada = preferenciasUi.tabs.vista;
        if (
          typeof tabGuardada === "string" &&
          RUTAS_VALIDAS.has(tabGuardada as VistaApp) &&
          esVistaPermitida(tabGuardada as VistaApp, moduloActivo, puedeEnSesion)
        ) {
          const destinoGuardado = tabGuardada as VistaApp;
          setVista(destinoGuardado);
          escribirVistaEnHash(destinoGuardado);
        }
      }
    }

    const sincronizarDesdeHash = () => {
      if (!vistaFallback) return;
      const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0] ?? "";
      if (
        RUTAS_VALIDAS.has(raw as VistaApp) &&
        esVistaPermitida(raw as VistaApp, moduloActivo, puedeEnSesion)
      ) {
        const candidata = raw as VistaApp;
        setVista(candidata);
        if (window.location.hash !== `#/${candidata}`) {
          escribirVistaEnHash(candidata);
        }
        return;
      }
      setVista(vistaFallback);
      if (window.location.hash !== `#/${vistaFallback}`) {
        escribirVistaEnHash(vistaFallback);
      }
    };

    sincronizarDesdeHash();
    window.addEventListener("hashchange", sincronizarDesdeHash);
    return () => window.removeEventListener("hashchange", sincronizarDesdeHash);
  }, [
    cargandoSesion,
    requiereLogin,
    sesion,
    cargandoPerfil,
    preferenciasUi.tabs.vista,
    moduloActivo,
    puedeEnSesion,
    vistaFallback,
  ]);

  useEffect(() => {
    registrarManejadorSesionInvalida((_codigo, msg) => {
      setReauthMotivo(msg);
    });
    return () => {
      registrarManejadorSesionInvalida(null);
    };
  }, []);

  const cargarAlertas = useCallback(async () => {
    try {
      const res = await obtenerAlertasOperativas();
      setAlertas(res);
    } catch {
      setAlertas(null);
    }
  }, []);

  useEffect(() => {
    let activo = true;
    const tokenPrevio = obtenerTokenSesion();
    if (tokenPrevio) void cargarAlertas();
    void obtenerSesionActual()
      .then((ctx) => {
        if (!activo) return;
        setSesion(ctx);
        setRequiereLogin(false);
        setCargandoSesion(false);
        if (!tokenPrevio) void cargarAlertas();
      })
      .catch(() => {
        if (!activo) return;
        setSesion(null);
        setRequiereLogin(true);
        setCargandoSesion(false);
      });

    return () => {
      activo = false;
    };
  }, [cargarAlertas]);

  // Refresco de alertas mientras haya sesión: foco, cambio de visibilidad, cada 5 min y tras mutar datos.
  useEffect(() => {
    if (!sesion) return;
    const alHacerVisible = () => {
      if (document.visibilityState === "visible") void cargarAlertas();
    };
    const alActualizarDatos = () => void cargarAlertas();
    window.addEventListener("focus", cargarAlertas);
    document.addEventListener("visibilitychange", alHacerVisible);
    window.addEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizarDatos);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void cargarAlertas();
    }, INTERVALO_ALERTAS_MS);
    return () => {
      window.removeEventListener("focus", cargarAlertas);
      document.removeEventListener("visibilitychange", alHacerVisible);
      window.removeEventListener(EVENTO_DATOS_ACTUALIZADOS, alActualizarDatos);
      window.clearInterval(id);
    };
  }, [sesion, cargarAlertas]);

  const manejarExtenderEscaner = useCallback(async () => {
    setExtendiendoEscaner(true);
    try {
      await extenderSesionEscanerMovil();
      setSegundosPorVencerEscaner(null);
      setUltimoMotivoDetencion(null);
      setEscanerActivoResumen(true);
      notificar({
        id: "escaner-extendido",
        tono: "exito",
        texto: "Sesión del escáner extendida.",
      });
    } catch (err) {
      notificar({
        id: "escaner-extender-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo extender la sesión del escáner."),
      });
    } finally {
      setExtendiendoEscaner(false);
    }
  }, []);

  const manejarCambioEstadoEscaner = useCallback((activo: boolean, segundosRestantes: number | null) => {
    setEscanerActivoResumen(activo);
    if (!activo) {
      setSegundosPorVencerEscaner(null);
    } else if (segundosRestantes !== null && segundosRestantes <= 60) {
      setSegundosPorVencerEscaner(segundosRestantes);
    } else {
      setSegundosPorVencerEscaner(null);
    }
  }, []);

  // Cuenta regresiva local en topbar cuando el escáner móvil está por vencer (<= 60 s).
  useEffect(() => {
    if (segundosPorVencerEscaner === null || segundosPorVencerEscaner <= 0) return;
    const id = window.setInterval(() => {
      setSegundosPorVencerEscaner((prev) => {
        if (prev === null || prev <= 1) return prev === null ? null : 0;
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [segundosPorVencerEscaner]);

  // Avisos globales del escáner móvil: vencimiento próximo y sesión expirada.
  useEffect(() => {
    if (!sesion || !enEntornoTauri()) return;
    let activo = true;
    let limpiar: (() => void) | null = null;
    void suscribirEventosEscanerMovil({
      onPorVencer: (payload) => {
        if (!activo) return;
        setEscanerActivoResumen(true);
        setUltimoMotivoDetencion(null);
        setSegundosPorVencerEscaner(payload.segundos_restantes);
        notificar({
          id: "escaner-por-vencer",
          tono: "aviso",
          texto: `El escáner móvil se corta en ${payload.segundos_restantes} s.`,
          accion: {
            etiqueta: "Extender sesión",
            onClick: () => {
              void manejarExtenderEscaner();
            },
          },
        });
      },
      onExpirado: (payload) => {
        if (!activo) return;
        const mensaje = mensajePorMotivoDetencion(payload.motivo, payload.mensaje);
        setEscanerActivoResumen(false);
        setSegundosPorVencerEscaner(null);
        setUltimoMotivoDetencion({
          motivo: payload.motivo,
          mensaje,
          en: new Date().toISOString(),
        });
        notificar({
          id: "escaner-expirado",
          tono: "info",
          texto: mensaje,
        });
      },
      onError: (err) => {
        if (!activo) return;
        notificar({
          id: "escaner-eventos-error",
          tono: "aviso",
          texto: extraerMensajeError(err, "No se pudieron escuchar los avisos del escáner móvil."),
        });
      },
    })
      .then((fn) => {
        if (activo) limpiar = fn;
        else fn();
      })
      .catch((err) => {
        if (!activo) return;
        notificar({
          id: "escaner-eventos-error",
          tono: "aviso",
          texto: extraerMensajeError(err, "No se pudieron escuchar los avisos del escáner móvil."),
        });
      });
    return () => {
      activo = false;
      limpiar?.();
    };
  }, [sesion, manejarExtenderEscaner]);

  // Lecturas del escáner móvil en modos sin consumidor propio (conteo rápido y consulta de precio).
  useEffect(() => {
    if (!sesion) return;
    return suscribirLecturasMoviles((lectura) => {
      if (lectura.modo === "conteo_rapido") {
        notificar({
          id: "escaner-conteo-recibido",
          tono: "info",
          texto: `Conteo móvil recibido: ${lectura.codigo}.`,
        });
        emitirDatosActualizados();
        return;
      }
      if (lectura.modo === "consulta_precio") {
        const precio =
          typeof lectura.precio_centavos === "number" && lectura.precio_centavos > 0
            ? lectura.precio_centavos
            : null;
        if (precio !== null) {
          const nombre = lectura.nombre_producto?.trim();
          const stock = lectura.stock_estado?.trim();
          notificar({
            id: "escaner-consulta-precio",
            tono: "info",
            texto: `${nombre ? `${nombre}: ` : ""}${formatearCentavosEs(precio)}${stock ? ` · ${stock}` : ""}`,
          });
        } else {
          notificar({
            id: "escaner-consulta-precio",
            tono: "info",
            texto: `Consulta de precio recibida: ${lectura.codigo}.`,
          });
        }
      }
    });
  }, [sesion]);

  // Atajos globales: tabla única en `src/lib/atajos.ts` con guard de modales y feedback de foco.
  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      if (cargandoSesion || requiereLogin || !sesion) return;
      const ctrlK = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k";
      const ctrlL = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "l";
      const ayuda = ev.key === "?";
      if (!ctrlK && !ctrlL && !ayuda) return;

      if (ayuda && esCampoTexto(ev.target)) return;

      // `preventDefault` incondicional en los atajos registrados.
      ev.preventDefault();
      const hayModal = esModalActivo();

      if (ctrlK) {
        if (hayModal) {
          // Solo permite cerrar la paleta si es el diálogo superior; nunca abrir sobre otro modal.
          const dialogs = document.querySelectorAll("dialog[open]");
          const superior = dialogs.item(dialogs.length - 1);
          if (superior?.classList.contains("modal-paleta")) {
            setPaletaAbierta(false);
          }
          return;
        }
        setPaletaAbierta((v) => !v);
        anunciarFoco(etiquetaAtajo("Ctrl+K"));
        return;
      }

      if (ctrlL) {
        if (hayModal || !sesion.seguridad_activa) return;
        setReauthMotivo("Pantalla bloqueada por el usuario.");
        anunciarFoco(etiquetaAtajo("Ctrl+L"));
        return;
      }

      if (ayuda && !hayModal) {
        setAtajosAbierto(true);
        anunciarFoco(etiquetaAtajo("?"));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cargandoSesion, requiereLogin, sesion, anunciarFoco]);

  const itemsNav = useMemo<ItemNav[]>(() => {
    const candidatos: ItemNav[] = [
      { vista: "pos", etiqueta: "Vender", grupo: "Operar", icono: ShoppingCart },
      { vista: "ventas", etiqueta: "Ventas", grupo: "Operar", icono: Receipt },
      { vista: "caja", etiqueta: "Caja", grupo: "Operar", icono: Wallet },
      { vista: "clientes", etiqueta: "Clientes", grupo: "Operar", icono: Users },
      { vista: "presupuestos", etiqueta: "Presupuestos", grupo: "Operar", icono: FileText },
      { vista: "productos", etiqueta: "Productos", grupo: "Negocio", icono: Tag },
      { vista: "compras", etiqueta: "Compras", grupo: "Negocio", icono: Truck },
      { vista: "reportes", etiqueta: "Reportes", grupo: "Negocio", icono: BarChart3 },
      { vista: "etiquetas", etiqueta: "Etiquetas", grupo: "Gestión", icono: Printer },
      { vista: "facturacion", etiqueta: "Facturación", grupo: "Gestión", icono: Landmark },
      { vista: "configuracion", etiqueta: "Configuración", grupo: "Gestión", icono: Settings },
    ];
    return candidatos.filter((it) => esVistaPermitida(it.vista, moduloActivo, puedeEnSesion));
  }, [moduloActivo, puedeEnSesion]);

  const rutasPaleta = useMemo<ItemNavPaleta[]>(
    () => itemsNav.map((it) => ({ vista: it.vista, titulo: it.etiqueta, grupo: it.grupo })),
    [itemsNav],
  );

  const descartadasLocales = useMemo<string[]>(() => {
    const crudo = preferenciasUi.filtros.alertasDescartadas;
    return Array.isArray(crudo) ? crudo.filter((x): x is string => typeof x === "string") : [];
  }, [preferenciasUi.filtros.alertasDescartadas]);

  const descartadas = useMemo<EntradaAlertaDescartada[]>(() => {
    const enTauri = enEntornoTauri();
    const mapa = new Map<string, { id: string; clave_entidad: string }>();
    for (const x of enTauri
      ? descartadasLocales.filter((id) => esAlertaIdSoloUi(id))
      : descartadasLocales) {
      mapa.set(`${x}:`, { id: x, clave_entidad: "" });
    }
    for (const d of alertas?.descartadas ?? []) {
      if (d && typeof d.id === "string" && d.id) {
        const clave = typeof d.clave_entidad === "string" ? d.clave_entidad : "";
        mapa.set(`${d.id}:${clave}`, { id: d.id, clave_entidad: clave });
      }
    }
    return Array.from(mapa.values());
  }, [alertas?.descartadas, descartadasLocales]);

  const descartarAlerta = useCallback(
    async (id: string, claveEntidad?: string, horas?: number) => {
      if (id === "actualizacion") {
        if (actualizacion?.version_nueva) {
          setActualizacionPospuestaVersion(actualizacion.version_nueva);
        }
        return;
      }
      if (esAlertaIdSoloUi(id)) {
        if (descartadasLocales.includes(id)) return;
        await guardarPreferenciasUi({
          filtros: {
            ...preferenciasUi.filtros,
            alertasDescartadas: [...descartadasLocales, id],
          },
        });
        notificar({ id: "alerta-descartada", tono: "exito", texto: "Aviso descartado." });
        return;
      }
      if (!esAlertaIdBackend(id)) {
        notificar({
          id: "alerta-id-invalido",
          tono: "error",
          texto: `Identificador de aviso inválido: ${id}.`,
        });
        return;
      }
      if (enEntornoTauri()) {
        try {
          await descartarAlertaServidor(id, {
            claveEntidad: claveEntidad ?? "",
            horasSnooze: horas,
            motivo: "Descartado desde el panel de avisos.",
          });
          await cargarAlertas();
          notificar({ id: "alerta-descartada", tono: "exito", texto: "Aviso descartado." });
        } catch (err) {
          notificar({
            id: "alerta-descartar-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo descartar el aviso."),
          });
        }
        return;
      }
      if (descartadasLocales.includes(id)) return;
      await guardarPreferenciasUi({
        filtros: {
          ...preferenciasUi.filtros,
          alertasDescartadas: [...descartadasLocales, id],
        },
      });
      notificar({ id: "alerta-descartada", tono: "exito", texto: "Aviso descartado." });
    },
    [
      actualizacion?.version_nueva,
      cargarAlertas,
      descartadasLocales,
      guardarPreferenciasUi,
      preferenciasUi.filtros,
    ],
  );

  const restaurarAlertas = useCallback(
    async (id?: string, claveEntidad?: string) => {
      const clave = claveEntidad ?? "";
      const esSoloUi = id !== undefined && esAlertaIdSoloUi(id);
      if (esSoloUi) {
        const siguiente = descartadasLocales.filter((x) => x !== id);
        await guardarPreferenciasUi({
          filtros: { ...preferenciasUi.filtros, alertasDescartadas: siguiente },
        });
        notificar({ id: "alerta-restaurada", tono: "exito", texto: "Aviso restaurado." });
        return;
      }

      const descartadasBackend = alertas?.descartadas ?? [];
      const requiereBackend =
        enEntornoTauri() &&
        (!id || descartadasBackend.some((d) => d.id === id && (d.clave_entidad ?? "") === clave));
      if (requiereBackend) {
        try {
          await restaurarAlertasDescartadas(id, id ? clave : undefined);
          await cargarAlertas();
          notificar({
            id: "alerta-restaurada",
            tono: "exito",
            texto: id ? "Aviso restaurado." : "Avisos restaurados.",
          });
        } catch (err) {
          notificar({
            id: "alerta-restaurar-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudieron restaurar los avisos."),
          });
          return;
        }
      }
      const siguiente = id ? descartadasLocales.filter((x) => x !== id) : [];
      const cambioLocal = siguiente.length !== descartadasLocales.length || !id;
      if (cambioLocal) {
        await guardarPreferenciasUi({
          filtros: { ...preferenciasUi.filtros, alertasDescartadas: siguiente },
        });
      }
      if (!requiereBackend) {
        notificar({
          id: "alerta-restaurada",
          tono: "exito",
          texto: id ? "Aviso restaurado." : "Avisos restaurados.",
        });
      }
    },
    [
      alertas?.descartadas,
      cargarAlertas,
      descartadasLocales,
      guardarPreferenciasUi,
      preferenciasUi.filtros,
    ],
  );

  const seleccionarEntidad = useCallback((entidad: EntidadPaleta) => {
    solicitarSeleccionEntidad(entidad);
  }, []);

  const aplicarFiltroPaleta = useCallback((vistaDestino: VistaApp, termino: string) => {
    solicitarFiltroVista(vistaDestino, termino);
  }, []);

  const limpiarEstadoSesionLocal = useCallback(() => {
    limpiarTokenSesion();
    limpiarIdempotenciaVenta();
    limpiarDeepLinksPendientes();
    resetearAvisoErrorConfigHid();
    setSesion(null);
    setReauthMotivo(null);
    setEscanerAbierto(false);
    setEscanerActivoResumen(false);
    setSegundosPorVencerEscaner(null);
    setExtendiendoEscaner(false);
    setUltimoMotivoDetencion(null);
    setPaletaAbierta(false);
    setAtajosAbierto(false);
    setDrawerMovil(false);
    setAlertas(null);
    setActualizacion(null);
    setActualizacionPospuestaVersion(null);
    setVerificandoUpd(false);
    setProgresoActualizacion(null);
    setUltimoChequeoUpd(null);
    setDrawerActualizacionesAbierto(false);
    autoCheckEjecutadoRef.current = null;
    verificandoUpdRef.current = false;
    instalandoUpdRef.current = false;
    liberarBloqueoModales();
    setInstalandoUpd(false);
    setRequiereLogin(true);
  }, []);

  return { perfil, moduloActivo, enVistaPrevia, cargandoPerfil, preferenciasUi, guardarPreferenciasUi, recargarPerfil, sidebarColapsada, hashInicialVacioRef, preferenciaVistaRestauradaRef, vista, setVista, drawerMovil, setDrawerMovil, sesion, setSesion, cargandoSesion, setCargandoSesion, requiereLogin, setRequiereLogin, reauthMotivo, setReauthMotivo, paletaAbierta, setPaletaAbierta, atajosAbierto, setAtajosAbierto, escanerAbierto, setEscanerAbierto, escanerActivoResumen, setEscanerActivoResumen, segundosPorVencerEscaner, setSegundosPorVencerEscaner, extendiendoEscaner, setExtendiendoEscaner, ultimoMotivoDetencion, setUltimoMotivoDetencion, actualizacion, setActualizacion, actualizacionPospuestaVersion, setActualizacionPospuestaVersion, verificandoUpd, setVerificandoUpd, instalandoUpd, setInstalandoUpd, progresoActualizacion, setProgresoActualizacion, ultimoChequeoUpd, setUltimoChequeoUpd, drawerActualizacionesAbierto, setDrawerActualizacionesAbierto, alertas, setAlertas, onboardingOmitido, setOnboardingOmitido, avisoFoco, setAvisoFoco, temporizadorFocoRef, autoCheckEjecutadoRef, verificandoUpdRef, instalandoUpdRef, sesionActivaRef, anunciarFoco, puedeEnSesion, puedeInstalarActualizacion, puedeAbrirConfiguracion, autoCheckUpd, hayActualizacionVisible, vistaFallback, vistaEfectiva, irAVista, cargarAlertas, manejarExtenderEscaner, manejarCambioEstadoEscaner, itemsNav, rutasPaleta, descartadasLocales, descartadas, descartarAlerta, restaurarAlertas, seleccionarEntidad, aplicarFiltroPaleta, limpiarEstadoSesionLocal };
}

export type AppEstadoModelo = ReturnType<typeof useAppEstado>;
