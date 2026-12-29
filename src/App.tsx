import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileText,
  Landmark,
  Menu,
  Printer,
  QrCode,
  Receipt,
  Search,
  Settings,
  ShoppingCart,
  Tag,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { LogoMostrador } from "./componentes/LogoMostrador";
import { ModalEscanerMovil } from "./componentes/compartidos/ModalEscanerMovil";
import {
  TabActualizaciones,
  type EstadoUiActualizaciones,
} from "./componentes/configuracion/TabActualizaciones";
import { PanelPos } from "./componentes/PanelPos";
import { PantallaLogin } from "./componentes/PantallaLogin";
import { AvisosToast } from "./componentes/ui/AvisosToast";
import { AsistenteInicial } from "./componentes/ui/AsistenteInicial";
import { Drawer } from "./componentes/ui/Drawer";
import { MenuUsuario } from "./componentes/ui/MenuUsuario";
import { ModalAtajos } from "./componentes/ui/ModalAtajos";
import { ModalReautenticacion } from "./componentes/ui/ModalReautenticacion";
import {
  PaletaComandos,
  type EntidadPaleta,
  type ItemNavPaleta,
} from "./componentes/ui/PaletaComandos";
import { PopoverAlertas, type EntradaAlertaDescartada } from "./componentes/ui/PopoverAlertas";
import { Skeleton } from "./componentes/ui/Skeleton";
import { liberarBloqueoModales } from "./componentes/ui/useModalAccesible";

const PanelArcaCobros = lazy(() =>
  import("./componentes/PanelArcaCobros").then((m) => ({ default: m.PanelArcaCobros })),
);
const PanelCaja = lazy(() =>
  import("./componentes/PanelCaja").then((m) => ({ default: m.PanelCaja })),
);
const PanelCatalogo = lazy(() =>
  import("./componentes/PanelCatalogo").then((m) => ({ default: m.PanelCatalogo })),
);
const PanelClientes = lazy(() =>
  import("./componentes/PanelClientes").then((m) => ({ default: m.PanelClientes })),
);
const PanelCompras = lazy(() =>
  import("./componentes/PanelCompras").then((m) => ({ default: m.PanelCompras })),
);
const PanelConfiguracionComercio = lazy(() =>
  import("./componentes/PanelConfiguracionComercio").then((m) => ({
    default: m.PanelConfiguracionComercio,
  })),
);
const PanelImpresionEtiquetas = lazy(() =>
  import("./componentes/PanelImpresionEtiquetas").then((m) => ({
    default: m.PanelImpresionEtiquetas,
  })),
);
const PanelPresupuestos = lazy(() =>
  import("./componentes/PanelPresupuestos").then((m) => ({ default: m.PanelPresupuestos })),
);
const PanelReportes = lazy(() =>
  import("./componentes/PanelReportes").then((m) => ({ default: m.PanelReportes })),
);
const PanelVentas = lazy(() =>
  import("./componentes/PanelVentas").then((m) => ({ default: m.PanelVentas })),
);
import { ATAJOS, esCampoTexto, esModalActivo } from "./lib/atajos";
import { notificar } from "./lib/avisos";
import { ProveedorPerfil, usePerfil } from "./lib/ContextoPerfil";
import { ProveedorSesion } from "./lib/ContextoSesion";
import {
  detenerServidorEscanerMovil,
  extenderSesionEscanerMovil,
  mensajePorMotivoDetencion,
  obtenerEstadoEscanerMovil,
  resetearAvisoErrorConfigHid,
  suscribirEventosEscanerMovil,
  suscribirLecturasMoviles,
  type DetencionEscanerInfo,
} from "./lib/escaner_movil";
import { formatearCentavosEs } from "./lib/dinero";
import {
  enEntornoTauri,
  extraerMensajeError,
  limpiarTokenSesion,
  registrarManejadorSesionInvalida,
} from "./lib/ipc";
import { EVENTO_RESPALDO_RESTAURADO } from "./lib/reportes_impresion";
import {
  emitirDatosActualizados,
  esVistaPermitida,
  escribirVistaEnHash,
  EVENTO_DATOS_ACTUALIZADOS,
  leerVistaDesdeHash,
  limpiarDeepLinksPendientes,
  primeraVistaPermitida,
  RUTAS_VALIDAS,
  solicitarFiltroVista,
  solicitarSeleccionEntidad,
  solicitarTabConfiguracion,
  TITULOS_VISTA,
  type VistaApp,
} from "./lib/navegacion";
import {
  cerrarSesion,
  obtenerSesionActual,
  tienePermiso,
  type ContextoSesion,
} from "./lib/seguridad";
import {
  descartarAlerta as descartarAlertaServidor,
  esAlertaIdBackend,
  esAlertaIdSoloUi,
  obtenerAlertasOperativas,
  restaurarAlertasDescartadas,
  type AlertasOperativas,
} from "./lib/soporte";
import { limpiarIdempotenciaVenta } from "./lib/transacciones";
import {
  instalarActualizacion,
  suscribirProgresoActualizacion,
  verificarActualizacion,
  type EstadoActualizacion,
  type ProgresoActualizacion,
} from "./lib/tauri";

const INTERVALO_ALERTAS_MS = 5 * 60 * 1000;
const RETRASO_AUTOCHECK_UPD_MS = 5 * 1000;

function esHashVacio(): boolean {
  if (typeof window === "undefined") return true;
  return !window.location.hash || window.location.hash === "#" || window.location.hash === "#/";
}

function etiquetaAtajo(clave: string): string {
  return ATAJOS.find((a) => a.clave === clave)?.etiqueta ?? clave;
}

export function App() {
  return (
    <ProveedorPerfil>
      {/* Único Toaster de la aplicación: sobrevive a los cambios de rama (login, onboarding, main). */}
      <AvisosToast />
      <AppInterna />
    </ProveedorPerfil>
  );
}

interface ItemNav {
  vista: VistaApp;
  etiqueta: string;
  grupo: "Operar" | "Negocio" | "Gestión";
  icono: typeof ShoppingCart;
}

function AppInterna() {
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
    void obtenerSesionActual()
      .then((ctx) => {
        if (!activo) return;
        setSesion(ctx);
        setRequiereLogin(false);
        setCargandoSesion(false);
        void cargarAlertas();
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

  useEffect(() => {
    const alRestaurar = () => {
      limpiarEstadoSesionLocal();
    };
    window.addEventListener(EVENTO_RESPALDO_RESTAURADO, alRestaurar);
    return () => window.removeEventListener(EVENTO_RESPALDO_RESTAURADO, alRestaurar);
  }, [limpiarEstadoSesionLocal]);

  async function manejarSalir() {
    let celularesConectados = 0;
    let escanerEstabaActivo = escanerActivoResumen;
    try {
      const est = await obtenerEstadoEscanerMovil();
      escanerEstabaActivo = est.activo || escanerEstabaActivo;
      celularesConectados = est.dispositivos.filter((d) => d.conectado).length;
    } catch {
      // Si no se puede consultar el estado previo, igual se intenta detener el servidor.
    }
    try {
      await detenerServidorEscanerMovil();
    } catch {
      // Best-effort: si el servidor no estaba activo, igual se cierra la sesión.
    }
    try {
      await cerrarSesion();
    } catch {
      // El token local ya se limpió.
    }
    if (escanerEstabaActivo) {
      notificar({
        id: "escaner-logout",
        tono: celularesConectados > 0 ? "aviso" : "info",
        texto:
          celularesConectados > 0
            ? `Se cerró la sesión del escáner móvil y se desconectaron ${celularesConectados} ${celularesConectados === 1 ? "celular" : "celulares"}.`
            : "Se cerró la sesión del escáner móvil.",
      });
    }
    limpiarEstadoSesionLocal();
  }

  const manejarAbrirActualizaciones = useCallback(() => {
    setDrawerMovil(false);
    if (puedeAbrirConfiguracion) {
      solicitarTabConfiguracion("actualizaciones");
      irAVista("configuracion");
      return;
    }
    setDrawerActualizacionesAbierto(true);
  }, [irAVista, puedeAbrirConfiguracion]);

  const manejarToggleAutoCheckUpd = useCallback(
    (activo: boolean) => {
      void guardarPreferenciasUi({
        filtros: {
          ...preferenciasUi.filtros,
          autoCheckActualizaciones: activo,
        },
      });
    },
    [guardarPreferenciasUi, preferenciasUi.filtros],
  );

  const manejarBuscarActualizacion = useCallback(
    async (silencioso = false) => {
      if (verificandoUpdRef.current || instalandoUpdRef.current) return;
      const sesionIdInicio = sesionActivaRef.current;
      verificandoUpdRef.current = true;
      setVerificandoUpd(true);
      try {
        const res = await verificarActualizacion();
        if (sesionActivaRef.current !== sesionIdInicio) return;
        setActualizacion(res);
        setUltimoChequeoUpd(new Date().toISOString());
        const errorExplicito = res.error?.trim() ?? "";
        const fallo = Boolean(errorExplicito) || /no se pudo|error|fall[oó]/i.test(res.mensaje);
        if (silencioso) {
          if (!fallo && res.disponible && res.version_nueva) {
            if (res.version_nueva !== actualizacionPospuestaVersion) {
              notificar({
                id: "actualizacion-disponible",
                tono: "info",
                descartable: false,
                texto: res.mensaje || `Nueva versión v${res.version_nueva} disponible.`,
                accion: {
                  etiqueta: puedeInstalarActualizacion
                    ? "Ver novedades e instalar"
                    : "Ver novedades",
                  onClick: manejarAbrirActualizaciones,
                },
              });
            }
          }
          return;
        }
        if (fallo) {
          notificar({
            id: "actualizacion-error",
            tono: "error",
            texto: errorExplicito || res.mensaje || "No se pudo verificar actualizaciones.",
          });
        } else if (res.disponible) {
          if (res.version_nueva && res.version_nueva === actualizacionPospuestaVersion) {
            setActualizacionPospuestaVersion(null);
          }
          notificar({
            id: "actualizacion-disponible",
            tono: "info",
            descartable: false,
            texto: res.mensaje || "Hay una actualización disponible.",
            accion: {
              etiqueta: puedeInstalarActualizacion
                ? "Ver novedades e instalar"
                : "Ver novedades",
              onClick: manejarAbrirActualizaciones,
            },
          });
        } else {
          notificar({
            id: "actualizacion-al-dia",
            tono: "exito",
            texto: res.mensaje || "Estás usando la versión más reciente.",
          });
        }
      } catch (err) {
        if (!silencioso && sesionActivaRef.current === sesionIdInicio) {
          notificar({
            id: "actualizacion-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo verificar actualizaciones."),
          });
        }
      } finally {
        verificandoUpdRef.current = false;
        if (sesionActivaRef.current === sesionIdInicio) {
          setVerificandoUpd(false);
        }
      }
    },
    [actualizacionPospuestaVersion, manejarAbrirActualizaciones, puedeInstalarActualizacion],
  );

  const manejarInstalarActualizacion = useCallback(
    async (versionEsperada?: string | null) => {
      if (!puedeInstalarActualizacion || instalandoUpdRef.current) return;
      instalandoUpdRef.current = true;
      setInstalandoUpd(true);
      setProgresoActualizacion({
        fase: "respaldo",
        bytes_descargados: 0,
        bytes_total: null,
        porcentaje: null,
      });
      try {
        const res = await instalarActualizacion(
          versionEsperada ?? actualizacion?.version_nueva ?? null,
        );
        // Si no hubo reinicio (p. ej. ya estaba actualizada), restablecer estado visual.
        instalandoUpdRef.current = false;
        setInstalandoUpd(false);
        setProgresoActualizacion(null);
        if (res?.trim()) {
          notificar({ id: "actualizacion-info", tono: "info", texto: res });
        }
      } catch (err) {
        notificar({
          id: "actualizacion-instalar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo instalar la actualización."),
        });
        instalandoUpdRef.current = false;
        setInstalandoUpd(false);
        setProgresoActualizacion(null);
      }
    },
    [actualizacion?.version_nueva, puedeInstalarActualizacion],
  );

  // Auto-check no bloqueante una sola vez por sesión iniciada (5 s tras login, solo Tauri).
  useEffect(() => {
    if (cargandoSesion || requiereLogin || !sesion || cargandoPerfil) return;
    if (!enEntornoTauri() || !autoCheckUpd) return;
    if (autoCheckEjecutadoRef.current === sesion.usuario_id) return;
    const usuarioId = sesion.usuario_id;
    const idTimer = window.setTimeout(() => {
      autoCheckEjecutadoRef.current = usuarioId;
      void manejarBuscarActualizacion(true);
    }, RETRASO_AUTOCHECK_UPD_MS);
    return () => window.clearTimeout(idTimer);
  }, [
    autoCheckUpd,
    cargandoPerfil,
    cargandoSesion,
    manejarBuscarActualizacion,
    requiereLogin,
    sesion,
  ]);

  // Escucha progreso en vivo solo mientras se descarga/instala una actualización.
  useEffect(() => {
    if (!instalandoUpd) return;
    return suscribirProgresoActualizacion((progreso) => {
      setProgresoActualizacion(progreso);
    });
  }, [instalandoUpd]);

  const estadoUiActualizaciones = useMemo<EstadoUiActualizaciones>(
    () => ({
      actualizacion,
      verificando: verificandoUpd,
      instalando: instalandoUpd,
      progreso: progresoActualizacion,
      ultimoChequeo: ultimoChequeoUpd,
      autoCheck: autoCheckUpd,
      puedeInstalar: puedeInstalarActualizacion,
      onBuscarActualizaciones: () => void manejarBuscarActualizacion(false),
      onInstalarActualizacion: (versionEsperada) =>
        void manejarInstalarActualizacion(versionEsperada),
      onToggleAutoCheck: manejarToggleAutoCheckUpd,
    }),
    [
      actualizacion,
      autoCheckUpd,
      instalandoUpd,
      manejarBuscarActualizacion,
      manejarInstalarActualizacion,
      manejarToggleAutoCheckUpd,
      progresoActualizacion,
      puedeInstalarActualizacion,
      ultimoChequeoUpd,
      verificandoUpd,
    ],
  );

  if (cargandoSesion) {
    return (
      <main className="login-wrap" aria-label="Cargando Mostrador">
        <div className="login-card" role="status" aria-live="polite" aria-busy="true">
          <div className="login-brand">
            <LogoMostrador size={40} />
            <div>
              <h1>Mostrador</h1>
              <p>Verificando sesión…</p>
            </div>
          </div>
          <div aria-hidden="true">
            <Skeleton filas={3} />
          </div>
        </div>
      </main>
    );
  }

  if (requiereLogin || !sesion) {
    return (
      <>
        <div className="foco-atajo sr-only" role="status" aria-live="polite">
          {avisoFoco}
        </div>
        <PantallaLogin
          onExito={(ctx) => {
            setSesion(ctx);
            setRequiereLogin(false);
            setCargandoSesion(false);
            setReauthMotivo(null);
            void recargarPerfil();
            void cargarAlertas();
          }}
        />
      </>
    );
  }

  if (
    enEntornoTauri() &&
    !cargandoPerfil &&
    !onboardingOmitido &&
    !perfil.publico &&
    !perfil.onboarding_completado
  ) {
    return (
      <ProveedorSesion sesion={sesion}>
        <div className="foco-atajo sr-only" role="status" aria-live="polite">
          {avisoFoco}
        </div>
        <AsistenteInicial onTerminar={() => setOnboardingOmitido(true)} />
      </ProveedorSesion>
    );
  }

  const grupos: Array<"Operar" | "Negocio" | "Gestión"> = ["Operar", "Negocio", "Gestión"];

  const renderMenuNav = (enDrawer: boolean) => (
    <nav aria-label={enDrawer ? "Navegación móvil" : "Secciones de Mostrador"}>
      {grupos.map((grupo) => {
        const sub = itemsNav.filter((it) => it.grupo === grupo);
        if (sub.length === 0) return null;
        return (
          <div key={grupo} className="sb-grupo">
            <div className="sb-grupo-titulo">{grupo}</div>
            {sub.map((it) => {
              const Icono = it.icono;
              const activo = vistaEfectiva === it.vista;
              return (
                <button
                  key={it.vista}
                  type="button"
                  className={`sb-item ${activo ? "activo" : ""}`}
                  aria-current={activo ? "page" : undefined}
                  title={sidebarColapsada && !enDrawer ? it.etiqueta : undefined}
                  onClick={() => irAVista(it.vista)}
                >
                  <Icono size={18} aria-hidden="true" />
                  <span>{it.etiqueta}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <ProveedorSesion sesion={sesion}>
      <div className="foco-atajo sr-only" role="status" aria-live="polite">
        {avisoFoco}
      </div>
      {avisoFoco && (
        <div className="foco-atajo-badge" aria-hidden="true">
          {avisoFoco}
        </div>
      )}

      <div className={`app-shell ${sidebarColapsada ? "sidebar-colapsada" : ""}`}>
        <a href="#main-area" className="skip-link">
          Saltar al contenido principal
        </a>

        <aside className="sidebar sidebar-desktop" aria-label="Navegación principal">
          <div className="sb-brand">
            <LogoMostrador size={34} />
            <div className="sb-brand-texto">
              <strong>{perfil.nombre_comercio || "Mostrador"}</strong>
              <span>{perfil.subtitulo || "Punto de venta"}</span>
            </div>
            <button
              type="button"
              className="sb-colapsar-btn"
              aria-label={sidebarColapsada ? "Expandir barra lateral" : "Contraer barra lateral"}
              title={sidebarColapsada ? "Expandir menú" : "Contraer menú"}
              onClick={() => void guardarPreferenciasUi({ sidebar_colapsada: !sidebarColapsada })}
            >
              {sidebarColapsada ? (
                <ChevronRight size={16} aria-hidden="true" />
              ) : (
                <ChevronLeft size={16} aria-hidden="true" />
              )}
            </button>
          </div>

          {renderMenuNav(false)}

          <div className="sb-footer">
            <MenuUsuario
              nombre={sesion?.usuario_nombre ?? "Mostrador"}
              rol={sesion?.rol_nombre ?? "Operador"}
              hayActualizacion={hayActualizacionVisible}
              seguridadActiva={Boolean(sesion?.seguridad_activa)}
              onBuscarActualizaciones={() => void manejarBuscarActualizacion(false)}
              onIrAActualizaciones={manejarAbrirActualizaciones}
              onAbrirAtajos={() => setAtajosAbierto(true)}
              onBloquear={() => setReauthMotivo("Pantalla bloqueada por el usuario.")}
              onSalir={() => void manejarSalir()}
            />
          </div>
        </aside>

        <div className={`workspace ${vistaEfectiva === "pos" ? "workspace-pos" : ""}`}>
          <header className="vista-header no-print">
            <div className="vista-header-izq">
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-hamburguesa"
                aria-label="Abrir menú de navegación"
                onClick={() => setDrawerMovil(true)}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
              <span className="vista-header-titulo">
                {vistaEfectiva ? TITULOS_VISTA[vistaEfectiva] : "Sin acceso"}
              </span>
            </div>
            <div className="vista-header-der">
              <PopoverAlertas
                enVistaPrevia={enVistaPrevia}
                alertas={alertas}
                actualizacion={actualizacion}
                actualizacionPospuestaVersion={actualizacionPospuestaVersion}
                puedeInstalarActualizacion={puedeInstalarActualizacion}
                instalandoUpd={instalandoUpd}
                descartadas={descartadas}
                onIrAVista={irAVista}
                onVerActualizacion={manejarAbrirActualizaciones}
                onInstalarActualizacion={() => void manejarInstalarActualizacion()}
                onDescartarActualizacion={() => {
                  if (actualizacion?.version_nueva) {
                    setActualizacionPospuestaVersion(actualizacion.version_nueva);
                  }
                }}
                onRefrescar={() => void cargarAlertas()}
                onDescartar={descartarAlerta}
                onRestaurar={restaurarAlertas}
              />
              {segundosPorVencerEscaner !== null && segundosPorVencerEscaner <= 60 && (
                <div className="escaner-topbar-indicador" role="status" aria-live="polite">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEscanerAbierto(true)}
                  >
                    <span className="escaner-topbar-indicador-etiqueta">Escáner: </span>
                    <span className="mono">{segundosPorVencerEscaner} s</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primario btn-sm"
                    disabled={extendiendoEscaner}
                    onClick={() => void manejarExtenderEscaner()}
                  >
                    Extender
                  </button>
                </div>
              )}
              <button
                type="button"
                className="btn btn-sm btn-escaner-topbar"
                title={
                  escanerActivoResumen
                    ? "Escáner móvil activo — clic para gestionar o calibrar lector USB"
                    : "Escáner móvil por QR y calibrador de lector USB"
                }
                style={{ whiteSpace: "nowrap" }}
                onClick={() => setEscanerAbierto(true)}
              >
                <QrCode size={14} aria-hidden="true" />
                <span className="topbar-btn-texto">Escáner</span>
                {escanerActivoResumen && (
                  <span className="escaner-topbar-punto" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-buscar-topbar"
                title="Buscar o ir a una sección (Ctrl+K)"
                style={{ whiteSpace: "nowrap" }}
                onClick={() => setPaletaAbierta(true)}
              >
                <Search size={14} aria-hidden="true" />
                <span>Buscar…</span>
                <kbd className="topbar-kbd">Ctrl+K</kbd>
              </button>
            </div>
          </header>

          <main
            id="main-area"
            className={`contenido ${vistaEfectiva === "pos" ? "contenido-pos" : ""}`}
            tabIndex={-1}
          >
            {vistaEfectiva === null ? (
              <div className="card" role="alert">
                <h1>Sin secciones habilitadas</h1>
                <p className="texto-suave">
                  Tu rol actual no tiene permisos para abrir ninguna sección. Consultá con un
                  administrador o cerrá sesión.
                </p>
                <button type="button" className="btn btn-primario" onClick={() => void manejarSalir()}>
                  Cerrar sesión
                </button>
              </div>
            ) : vistaEfectiva === "pos" ? (
              <PanelPos />
            ) : (
              <Suspense
                fallback={
                  <div className="card">
                    <Skeleton filas={6} />
                  </div>
                }
              >
                {vistaEfectiva === "ventas" ? (
                  <PanelVentas />
                ) : vistaEfectiva === "caja" ? (
                  <PanelCaja />
                ) : vistaEfectiva === "clientes" ? (
                  <PanelClientes />
                ) : vistaEfectiva === "presupuestos" ? (
                  <PanelPresupuestos onCargadoEnPos={() => irAVista("pos")} />
                ) : vistaEfectiva === "productos" ? (
                  <PanelCatalogo />
                ) : vistaEfectiva === "compras" ? (
                  <PanelCompras />
                ) : vistaEfectiva === "reportes" ? (
                  <PanelReportes />
                ) : vistaEfectiva === "etiquetas" ? (
                  <PanelImpresionEtiquetas />
                ) : vistaEfectiva === "facturacion" ? (
                  <PanelArcaCobros />
                ) : vistaEfectiva === "configuracion" ? (
                  <PanelConfiguracionComercio actualizaciones={estadoUiActualizaciones} />
                ) : null}
              </Suspense>
            )}
          </main>
        </div>

        <Drawer abierto={drawerMovil} titulo="Menú" onCerrar={() => setDrawerMovil(false)}>
          <div
            style={{
              background: "var(--sidebar-bg)",
              color: "var(--sidebar-ink)",
              borderRadius: "var(--radius-md)",
              padding: 10,
            }}
          >
            {renderMenuNav(true)}
            <div className="sb-footer" style={{ marginTop: 12 }}>
              <MenuUsuario
                nombre={sesion?.usuario_nombre ?? "Mostrador"}
                rol={sesion?.rol_nombre ?? "Operador"}
                hayActualizacion={hayActualizacionVisible}
                seguridadActiva={Boolean(sesion?.seguridad_activa)}
                onBuscarActualizaciones={() => {
                  setDrawerMovil(false);
                  void manejarBuscarActualizacion(false);
                }}
                onIrAActualizaciones={manejarAbrirActualizaciones}
                onAbrirAtajos={() => {
                  setDrawerMovil(false);
                  setAtajosAbierto(true);
                }}
                onBloquear={() => {
                  setDrawerMovil(false);
                  setReauthMotivo("Pantalla bloqueada por el usuario.");
                }}
                onSalir={() => {
                  setDrawerMovil(false);
                  void manejarSalir();
                }}
              />
            </div>
          </div>
        </Drawer>

        <PaletaComandos
          abierta={paletaAbierta}
          rutas={rutasPaleta}
          onIrAVista={irAVista}
          onCerrar={() => setPaletaAbierta(false)}
          onSeleccionarEntidad={seleccionarEntidad}
          onAplicarFiltro={aplicarFiltroPaleta}
        />

        <ModalAtajos abierto={atajosAbierto} onCerrar={() => setAtajosAbierto(false)} />

        {!puedeAbrirConfiguracion && (
          <Drawer
            abierto={drawerActualizacionesAbierto}
            titulo="Actualizaciones y novedades"
            lado="derecha"
            ancho="amplio"
            onCerrar={() => setDrawerActualizacionesAbierto(false)}
          >
            {drawerActualizacionesAbierto && (
              <TabActualizaciones {...estadoUiActualizaciones} soloLectura />
            )}
          </Drawer>
        )}

        <ModalEscanerMovil
          abierto={escanerAbierto}
          motivoDetencion={ultimoMotivoDetencion}
          onDescartarMotivoDetencion={() => setUltimoMotivoDetencion(null)}
          onCambioEstado={manejarCambioEstadoEscaner}
          onCerrar={() => setEscanerAbierto(false)}
        />

        <ModalReautenticacion
          abierto={Boolean(reauthMotivo && sesion)}
          usuarioNombre={sesion?.usuario_nombre ?? ""}
          mensajeMotivo={reauthMotivo ?? ""}
          onReautenticado={(ctx) => {
            setSesion(ctx);
            setReauthMotivo(null);
            void recargarPerfil();
            void cargarAlertas();
          }}
          onIrALogin={() => void manejarSalir()}
        />
      </div>
    </ProveedorSesion>
  );
}
