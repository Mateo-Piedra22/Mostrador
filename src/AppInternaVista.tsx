import type { AppAccionesModelo } from "./app/useAppAcciones";
import { lazy, Suspense } from "react";

import { ChevronLeft, ChevronRight, Menu, QrCode, Search } from "lucide-react";

import { LogoMostrador } from "./componentes/LogoMostrador";

import { PanelPos } from "./componentes/PanelPos";

import { PantallaLogin } from "./componentes/PantallaLogin";

import { AsistenteInicial } from "./componentes/ui/AsistenteInicial";

import { AvisoEnLinea } from "./componentes/ui/AvisoEnLinea";

import { Drawer } from "./componentes/ui/Drawer";

import { MenuUsuario } from "./componentes/ui/MenuUsuario";

import { ModalAtajos } from "./componentes/ui/ModalAtajos";

import { ModalReautenticacion } from "./componentes/ui/ModalReautenticacion";

import { PaletaComandos } from "./componentes/ui/PaletaComandos";

import { PopoverAlertas } from "./componentes/ui/PopoverAlertas";

import { Skeleton } from "./componentes/ui/Skeleton";

import { ProveedorSesion } from "./lib/ContextoSesion";

import { enEntornoTauri } from "./lib/ipc";

import { solicitarTabConfiguracion, TITULOS_VISTA } from "./lib/navegacion";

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

const ModalEscanerMovil = lazy(() =>
  import("./componentes/compartidos/ModalEscanerMovil").then((m) => ({
    default: m.ModalEscanerMovil,
  })),
);

const TabActualizaciones = lazy(() =>
  import("./componentes/configuracion/TabActualizaciones").then((m) => ({
    default: m.TabActualizaciones,
  })),
);

export function AppInternaVista({ modelo }: { modelo: AppAccionesModelo }) {
  const { perfil, enVistaPrevia, cargandoPerfil, guardarPreferenciasUi, recargarPerfil, sidebarColapsada,  drawerMovil, setDrawerMovil, sesion, setSesion, cargandoSesion, setCargandoSesion, requiereLogin, setRequiereLogin, reauthMotivo, setReauthMotivo, paletaAbierta, setPaletaAbierta, atajosAbierto, setAtajosAbierto, escanerAbierto, setEscanerAbierto, escanerActivoResumen, segundosPorVencerEscaner, extendiendoEscaner, ultimoMotivoDetencion, setUltimoMotivoDetencion, actualizacion, actualizacionPospuestaVersion, setActualizacionPospuestaVersion, instalandoUpd, drawerActualizacionesAbierto, setDrawerActualizacionesAbierto, alertas, onboardingOmitido, setOnboardingOmitido, avisoFoco, puedeInstalarActualizacion, puedeAbrirConfiguracion, hayActualizacionVisible, vistaEfectiva, irAVista, cargarAlertas, manejarExtenderEscaner, manejarCambioEstadoEscaner, itemsNav, rutasPaleta, descartadas, descartarAlerta, restaurarAlertas, seleccionarEntidad, aplicarFiltroPaleta, manejarSalir, manejarAbrirActualizaciones, manejarBuscarActualizacion, manejarInstalarActualizacion, estadoUiActualizaciones } = modelo;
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
          {!sesion.seguridad_activa && (
            <div className="aviso-seguridad-global no-print">
              <AvisoEnLinea
                tono="warn"
                titulo="Seguridad desactivada"
                accion={
                  puedeAbrirConfiguracion
                    ? {
                        etiqueta: "Configurar seguridad",
                        onClick: () => {
                          solicitarTabConfiguracion("usuarios");
                          irAVista("configuracion");
                        },
                      }
                    : undefined
                }
              >
                Configurá un PIN de Administrador y activá el acceso por usuario y PIN para
                proteger anulaciones, costos, caja y respaldos.
              </AvisoEnLinea>
            </div>
          )}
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
                className="btn btn-sm btn-escaner-topbar topbar-btn-nowrap"
                title={
                  escanerActivoResumen
                    ? "Escáner móvil activo — clic para gestionar o calibrar lector USB"
                    : "Escáner móvil por QR y calibrador de lector USB"
                }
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
                className="btn btn-sm btn-buscar-topbar topbar-btn-nowrap"
                title="Buscar o ir a una sección (Ctrl+K)"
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
          <div className="drawer-sidebar-wrap">
            {renderMenuNav(true)}
            <div className="sb-footer drawer-sb-footer">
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
              <Suspense fallback={<Skeleton filas={4} />}>
                <TabActualizaciones {...estadoUiActualizaciones} soloLectura />
              </Suspense>
            )}
          </Drawer>
        )}

        <Suspense fallback={null}>
          <ModalEscanerMovil
            abierto={escanerAbierto}
            motivoDetencion={ultimoMotivoDetencion}
            onDescartarMotivoDetencion={() => setUltimoMotivoDetencion(null)}
            onCambioEstado={manejarCambioEstadoEscaner}
            onCerrar={() => setEscanerAbierto(false)}
          />
        </Suspense>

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
