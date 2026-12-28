import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileText,
  Landmark,
  Menu,
  Printer,
  Receipt,
  Search,
  Settings,
  ShoppingCart,
  Tag,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import { BannerActualizacion } from "./componentes/BannerActualizacion";
import { LogoMostrador } from "./componentes/LogoMostrador";
import { PanelPos } from "./componentes/PanelPos";
import { PantallaLogin } from "./componentes/PantallaLogin";
import { AsistenteInicial } from "./componentes/ui/AsistenteInicial";
import { Drawer } from "./componentes/ui/Drawer";
import { MenuUsuario } from "./componentes/ui/MenuUsuario";
import { ModalAtajos } from "./componentes/ui/ModalAtajos";
import { ModalReautenticacion } from "./componentes/ui/ModalReautenticacion";
import { PaletaComandos, type ItemNavPaleta } from "./componentes/ui/PaletaComandos";
import { Skeleton } from "./componentes/ui/Skeleton";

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
import { ProveedorPerfil, usePerfil } from "./lib/ContextoPerfil";
import { ProveedorSesion } from "./lib/ContextoSesion";
import { enEntornoTauri, extraerMensajeError, registrarManejadorSesionInvalida } from "./lib/ipc";
import {
  escribirVistaEnHash,
  leerVistaDesdeHash,
  TITULOS_VISTA,
  type VistaApp,
} from "./lib/navegacion";
import {
  cerrarSesion,
  obtenerSesionActual,
  type ContextoSesion,
} from "./lib/seguridad";
import { obtenerAlertasOperativas, type AlertasOperativas } from "./lib/soporte";
import {
  instalarActualizacion,
  obtenerEstadoSistema,
  verificarActualizacion,
  type EstadoActualizacion,
} from "./lib/tauri";

const CLAVE_SIDEBAR_COLAPSADA = "mostrador_sidebar_colapsada";

function leerSidebarColapsada(): boolean {
  try {
    return window.localStorage.getItem(CLAVE_SIDEBAR_COLAPSADA) === "1";
  } catch {
    return false;
  }
}

export function App() {
  return (
    <ProveedorPerfil>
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
    temaEfectivo,
    moduloActivo,
    enVistaPrevia,
    cargando: cargandoPerfil,
    actualizarModulosLocal,
    recargarPerfil,
  } = usePerfil();

  const [vista, setVista] = useState<VistaApp>(() => leerVistaDesdeHash());
  const [sidebarColapsada, setSidebarColapsada] = useState<boolean>(() => leerSidebarColapsada());
  const [drawerMovil, setDrawerMovil] = useState(false);
  const [sesion, setSesion] = useState<ContextoSesion | null>(null);
  const [requiereLogin, setRequiereLogin] = useState(false);
  const [reauthMotivo, setReauthMotivo] = useState<string | null>(null);
  const [paletaAbierta, setPaletaAbierta] = useState(false);
  const [atajosAbierto, setAtajosAbierto] = useState(false);
  const [actualizacion, setActualizacion] = useState<EstadoActualizacion | null>(null);
  const [instalandoUpd, setInstalandoUpd] = useState(false);
  const [alertas, setAlertas] = useState<AlertasOperativas | null>(null);
  const [onboardingOmitido, setOnboardingOmitido] = useState(false);

  const irAVista = useCallback((next: VistaApp) => {
    setVista(next);
    escribirVistaEnHash(next);
    setDrawerMovil(false);
  }, []);

  useEffect(() => {
    const onHash = () => setVista(leerVistaDesdeHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(CLAVE_SIDEBAR_COLAPSADA, sidebarColapsada ? "1" : "0");
    } catch {
      // Sin persistencia si el navegador restringe almacenamiento.
    }
  }, [sidebarColapsada]);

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
        void cargarAlertas();
      })
      .catch(() => {
        if (!activo) return;
        setSesion(null);
        setRequiereLogin(true);
      });

    void obtenerEstadoSistema()
      .then((estado) => {
        if (!activo) return;
        actualizarModulosLocal(estado.modulos);
      })
      .catch(() => {
        // El proveedor de perfil ya mantiene valores seguros.
      });

    return () => {
      activo = false;
    };
  }, [actualizarModulosLocal, cargarAlertas]);

  // Atajos globales: Ctrl+K (paleta), Ctrl+L (bloquear), ? (ayuda)
  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        setPaletaAbierta((v) => !v);
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "l" && sesion?.seguridad_activa) {
        ev.preventDefault();
        setReauthMotivo("Pantalla bloqueada por el usuario.");
        return;
      }
      const target = ev.target;
      const esInput =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!esInput && ev.key === "?") {
        ev.preventDefault();
        setAtajosAbierto(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sesion?.seguridad_activa]);

  const itemsNav = useMemo<ItemNav[]>(() => {
    const lista: ItemNav[] = [
      { vista: "pos", etiqueta: "Vender", grupo: "Operar", icono: ShoppingCart },
      { vista: "ventas", etiqueta: "Ventas", grupo: "Operar", icono: Receipt },
      { vista: "caja", etiqueta: "Caja", grupo: "Operar", icono: Wallet },
    ];
    if (moduloActivo("mod_cuentas_corrientes")) {
      lista.push({ vista: "clientes", etiqueta: "Clientes", grupo: "Operar", icono: Users });
    }
    lista.push(
      { vista: "presupuestos", etiqueta: "Presupuestos", grupo: "Operar", icono: FileText },
      { vista: "productos", etiqueta: "Productos", grupo: "Negocio", icono: Tag },
      { vista: "compras", etiqueta: "Compras", grupo: "Negocio", icono: Truck },
      { vista: "reportes", etiqueta: "Reportes", grupo: "Negocio", icono: BarChart3 },
      { vista: "etiquetas", etiqueta: "Etiquetas", grupo: "Gestión", icono: Printer },
    );
    if (moduloActivo("mod_arca_fiscal")) {
      lista.push({
        vista: "facturacion",
        etiqueta: "Facturación",
        grupo: "Gestión",
        icono: Landmark,
      });
    }
    lista.push({
      vista: "configuracion",
      etiqueta: "Configuración",
      grupo: "Gestión",
      icono: Settings,
    });
    return lista;
  }, [moduloActivo]);

  const rutasPaleta = useMemo<ItemNavPaleta[]>(
    () => itemsNav.map((it) => ({ vista: it.vista, titulo: it.etiqueta, grupo: it.grupo })),
    [itemsNav],
  );

  async function manejarSalir() {
    try {
      await cerrarSesion();
    } catch {
      // El token local ya se limpió.
    }
    setSesion(null);
    setReauthMotivo(null);
    setRequiereLogin(true);
  }

  async function manejarBuscarActualizacion() {
    try {
      const res = await verificarActualizacion();
      setActualizacion(res);
      if (res.disponible) {
        toast.info(res.mensaje || "Hay una actualización disponible.");
      } else {
        toast.success(res.mensaje || "Estás usando la versión más reciente.");
      }
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo verificar actualizaciones."));
    }
  }

  async function manejarInstalarActualizacion() {
    setInstalandoUpd(true);
    try {
      await instalarActualizacion();
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo instalar la actualización."));
      setInstalandoUpd(false);
    }
  }

  if (requiereLogin) {
    return (
      <>
        <Toaster position="bottom-right" richColors closeButton theme={temaEfectivo === "obsidiana" ? "dark" : "light"} />
        <PantallaLogin
          onExito={(ctx) => {
            setSesion(ctx);
            setRequiereLogin(false);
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
        <Toaster position="bottom-right" richColors closeButton theme={temaEfectivo === "obsidiana" ? "dark" : "light"} />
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
              const activo = vista === it.vista;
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

  // Alerta contextual real (solo si existe condición operativa real)
  const franjaAlerta = enVistaPrevia
    ? {
        texto: "Vista previa sin base local. Los cambios no se guardan en esta sesión web.",
        accion: null,
      }
    : alertas?.turno_dia_anterior
      ? {
          texto: `Tenés un turno de caja abierto desde ${alertas.turno_abierto_desde ?? "ayer"}.`,
          accion: () => irAVista("caja"),
          etiquetaAccion: "Ir a Caja",
        }
      : alertas && alertas.lotes_vencidos > 0
        ? {
            texto: `Hay ${alertas.lotes_vencidos} ${alertas.lotes_vencidos === 1 ? "lote vencido" : "lotes vencidos"} para revisar.`,
            accion: () => irAVista("reportes"),
            etiquetaAccion: "Revisar",
          }
        : alertas &&
            alertas.cert_arca_vence_dias !== null &&
            alertas.cert_arca_vence_dias !== undefined &&
            alertas.cert_arca_vence_dias <= 30
          ? {
              texto:
                alertas.cert_arca_vence_dias < 0
                  ? "El certificado de facturación electrónica está vencido."
                  : `El certificado de facturación electrónica vence en ${alertas.cert_arca_vence_dias} ${alertas.cert_arca_vence_dias === 1 ? "día" : "días"}.`,
              accion: () => irAVista("facturacion"),
              etiquetaAccion: "Renovar",
            }
        : alertas && alertas.comprobantes_arca_error > 0
          ? {
              texto: `Hay ${alertas.comprobantes_arca_error} ${alertas.comprobantes_arca_error === 1 ? "comprobante pendiente" : "comprobantes pendientes"} con error.`,
              accion: () => irAVista("facturacion"),
              etiquetaAccion: "Ver",
            }
          : null;

  return (
    <ProveedorSesion sesion={sesion}>
      <Toaster
        position="bottom-right"
        richColors
        closeButton
        theme={temaEfectivo === "obsidiana" ? "dark" : "light"}
      />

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
              onClick={() => setSidebarColapsada((v) => !v)}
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
              hayActualizacion={Boolean(actualizacion?.disponible)}
              seguridadActiva={Boolean(sesion?.seguridad_activa)}
              onBuscarActualizaciones={() => void manejarBuscarActualizacion()}
              onAbrirAtajos={() => setAtajosAbierto(true)}
              onBloquear={() => setReauthMotivo("Pantalla bloqueada por el usuario.")}
              onSalir={() => void manejarSalir()}
            />
          </div>
        </aside>

        <div className="workspace">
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
              <span className="vista-header-titulo">{TITULOS_VISTA[vista]}</span>
            </div>
            <div className="vista-header-der">
              <button
                type="button"
                className="btn btn-sm"
                title="Buscar o ir a una sección (Ctrl+K)"
                style={{ whiteSpace: "nowrap" }}
                onClick={() => setPaletaAbierta(true)}
              >
                <Search size={14} aria-hidden="true" />
                <span>Buscar…</span>
                <kbd>Ctrl+K</kbd>
              </button>
            </div>
          </header>

          {franjaAlerta && (
            <div className="franja-alerta no-print" role="status">
              <span className="acciones-fila" style={{ gap: 6 }}>
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{franjaAlerta.texto}</span>
              </span>
              {franjaAlerta.accion && (
                <button type="button" className="btn btn-sm" onClick={franjaAlerta.accion}>
                  {franjaAlerta.etiquetaAccion}
                </button>
              )}
            </div>
          )}

          <BannerActualizacion
            estado={actualizacion}
            instalando={instalandoUpd}
            onInstalar={() => void manejarInstalarActualizacion()}
            onDescartar={() => setActualizacion(null)}
          />

          <main
            id="main-area"
            className={`contenido ${vista === "pos" ? "contenido-pos" : ""}`}
            tabIndex={-1}
          >
            {vista === "pos" ? (
              <PanelPos />
            ) : (
              <Suspense
                fallback={
                  <div className="card">
                    <Skeleton filas={6} />
                  </div>
                }
              >
                {vista === "ventas" ? (
                  <PanelVentas />
                ) : vista === "caja" ? (
                  <PanelCaja />
                ) : vista === "clientes" ? (
                  <PanelClientes />
                ) : vista === "presupuestos" ? (
                  <PanelPresupuestos onCargadoEnPos={() => irAVista("pos")} />
                ) : vista === "productos" ? (
                  <PanelCatalogo />
                ) : vista === "compras" ? (
                  <PanelCompras />
                ) : vista === "reportes" ? (
                  <PanelReportes />
                ) : vista === "etiquetas" ? (
                  <PanelImpresionEtiquetas />
                ) : vista === "facturacion" ? (
                  <PanelArcaCobros />
                ) : (
                  <PanelConfiguracionComercio />
                )}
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
                hayActualizacion={Boolean(actualizacion?.disponible)}
                seguridadActiva={Boolean(sesion?.seguridad_activa)}
                onBuscarActualizaciones={() => {
                  setDrawerMovil(false);
                  void manejarBuscarActualizacion();
                }}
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
        />

        <ModalAtajos abierto={atajosAbierto} onCerrar={() => setAtajosAbierto(false)} />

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
