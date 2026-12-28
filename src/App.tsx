import { useEffect, useState, type ChangeEvent } from "react";
import {
  BarChart3,
  Database,
  FileText,
  HardDriveDownload,
  Landmark,
  LogOut,
  Moon,
  Printer,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Tag,
  Truck,
  Upload,
  Users,
  Wallet,
} from "lucide-react";
import { BannerActualizacion } from "./componentes/BannerActualizacion";
import { LogoMostrador } from "./componentes/LogoMostrador";
import { PanelArcaCobros } from "./componentes/PanelArcaCobros";
import { PanelCaja } from "./componentes/PanelCaja";
import { PanelCatalogo } from "./componentes/PanelCatalogo";
import { PanelClientes } from "./componentes/PanelClientes";
import { PanelCompras } from "./componentes/PanelCompras";
import { PanelConfiguracionComercio } from "./componentes/PanelConfiguracionComercio";
import { PanelImpresionEtiquetas } from "./componentes/PanelImpresionEtiquetas";
import { PanelPos } from "./componentes/PanelPos";
import { PanelPresupuestos } from "./componentes/PanelPresupuestos";
import { PanelReportes } from "./componentes/PanelReportes";
import { PanelSeguridad } from "./componentes/PanelSeguridad";
import { PanelVentas } from "./componentes/PanelVentas";
import { PantallaLogin } from "./componentes/PantallaLogin";
import { ModalReautenticacion } from "./componentes/ui/ModalReautenticacion";
import "./estilos/impresion.css";
import { ProveedorPerfil, usePerfil } from "./lib/ContextoPerfil";
import { ProveedorSesion } from "./lib/ContextoSesion";
import { formatearCentavosEs, formatearEnteroEs } from "./lib/dinero";
import { extraerMensajeError, registrarManejadorSesionInvalida } from "./lib/ipc";
import {
  cerrarSesion,
  obtenerSesionActual,
  tienePermiso,
  type ContextoSesion,
} from "./lib/seguridad";
import {
  actualizarModulosRubro,
  crearRespaldoManual,
  enEntornoTauri,
  instalarActualizacion,
  migrarDesdeLegacyJson,
  obtenerEstadoSistema,
  obtenerPresetRubro,
  verificarActualizacion,
  type EstadoActualizacion,
  type EstadoSistema,
  type ModulosRubro,
} from "./lib/tauri";

type VistaPrincipal =
  | "pos"
  | "ventas"
  | "caja"
  | "clientes"
  | "presupuestos"
  | "catalogo"
  | "compras"
  | "reportes"
  | "impresion"
  | "arca"
  | "config"
  | "seguridad"
  | "fundacion";

const PERFILES_RUBRO = [
  { id: "general", etiqueta: "General" },
  { id: "kiosco", etiqueta: "Kiosco" },
  { id: "almacen_fiambreria", etiqueta: "Almacén / Fiambrería" },
  { id: "indumentaria", etiqueta: "Indumentaria" },
  { id: "ferreteria", etiqueta: "Ferretería" },
  { id: "dietetica_farmacia", etiqueta: "Dietética / Farmacia" },
  { id: "electronica", etiqueta: "Electrónica" },
] as const;

const DEFINICION_MODULOS: Array<{
  clave: keyof Omit<ModulosRubro, "rubro_activo">;
  titulo: string;
  detalle: string;
}> = [
  {
    clave: "mod_variantes",
    titulo: "Variantes y atributos",
    detalle: "Talles, colores, medidas o atributos personalizados por artículo.",
  },
  {
    clave: "mod_balanzas_ean13",
    titulo: "Balanzas EAN-13 (20–29)",
    detalle: "Lectura automática de etiquetas con peso o precio embebido.",
  },
  {
    clave: "mod_lotes_vencimientos",
    titulo: "Lotes y vencimientos",
    detalle: "Control de fechas de vencimiento para alimentos y farmacia.",
  },
  {
    clave: "mod_series_garantia",
    titulo: "Series y garantías",
    detalle: "Trazabilidad por número de serie e IMEI para electrónica.",
  },
  {
    clave: "mod_listas_precios",
    titulo: "Listas de precios",
    detalle: "Minorista, mayorista y listas diferenciadas por cliente.",
  },
  {
    clave: "mod_combos_promos",
    titulo: "Combos y promociones",
    detalle: "Packs que descuentan componentes y ofertas 2×1 / por volumen.",
  },
  {
    clave: "mod_cuentas_corrientes",
    titulo: "Cuentas corrientes",
    detalle: "Fiado bidireccional, límites y señas para clientes y proveedores.",
  },
  {
    clave: "mod_arca_fiscal",
    titulo: "Facturación ARCA (Fase 10)",
    detalle: "Hoy solo simulación local de homologación; emisión real en Fase 10.",
  },
];

export function App() {
  return (
    <ProveedorPerfil>
      <AppInterna />
    </ProveedorPerfil>
  );
}

function AppInterna() {
  const {
    perfil,
    temaEfectivo,
    cambiarTema,
    modulos: modulosCtx,
    actualizarModulosLocal,
    recargarPerfil,
  } = usePerfil();
  const [vista, setVista] = useState<VistaPrincipal>("fundacion");
  const [sesion, setSesion] = useState<ContextoSesion | null>(null);
  const [requiereLogin, setRequiereLogin] = useState(false);
  const [reauthMotivo, setReauthMotivo] = useState<string | null>(null);
  const [sistema, setSistema] = useState<EstadoSistema | null>(null);
  const [modulos, setModulos] = useState<ModulosRubro | null>(null);
  const [actualizacion, setActualizacion] = useState<EstadoActualizacion | null>(null);
  const [verificandoUpd, setVerificandoUpd] = useState(false);
  const [instalandoUpd, setInstalandoUpd] = useState(false);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  useEffect(() => {
    setModulos(modulosCtx);
  }, [modulosCtx]);

  useEffect(() => {
    registrarManejadorSesionInvalida((_codigo, msg) => {
      setReauthMotivo(msg);
    });
    return () => {
      registrarManejadorSesionInvalida(null);
    };
  }, []);

  useEffect(() => {
    let activo = true;
    void obtenerSesionActual()
      .then((ctx) => {
        if (!activo) return;
        setSesion(ctx);
        setRequiereLogin(false);
      })
      .catch(() => {
        if (!activo) return;
        setSesion(null);
        setRequiereLogin(true);
      });

    void obtenerEstadoSistema()
      .then((estado) => {
        if (!activo) return;
        setSistema(estado);
        setModulos(estado.modulos);
      })
      .catch((err) => {
        if (!activo) return;
        setMensaje({
          tipo: "err",
          texto: extraerMensajeError(err, "No se pudo leer el estado de la base de datos SQLite."),
        });
      });

    return () => {
      activo = false;
    };
  }, []);

  async function refrescarEstado() {
    try {
      const estado = await obtenerEstadoSistema();
      setSistema(estado);
      setModulos(estado.modulos);
      actualizarModulosLocal(estado.modulos);
      await recargarPerfil();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo actualizar el estado del sistema."),
      });
    }
  }

  async function manejarSalir() {
    try {
      await cerrarSesion();
    } catch {
      // El token local ya fue eliminado en cerrarSesion().
    }
    setSesion(null);
    setReauthMotivo(null);
    setRequiereLogin(true);
  }

  async function manejarBuscarActualizacion() {
    setVerificandoUpd(true);
    setMensaje(null);
    try {
      const res = await verificarActualizacion();
      setActualizacion(res);
      setMensaje({
        tipo: res.disponible ? "info" : "ok",
        texto: res.mensaje,
      });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al verificar actualizaciones."),
      });
    } finally {
      setVerificandoUpd(false);
    }
  }

  async function manejarInstalarActualizacion() {
    setInstalandoUpd(true);
    try {
      await instalarActualizacion();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo completar la instalación de la actualización."),
      });
      setInstalandoUpd(false);
    }
  }

  async function manejarPresetRubro(rubroId: string) {
    try {
      const preset = await obtenerPresetRubro(rubroId);
      const guardado = await actualizarModulosRubro(preset);
      setModulos(guardado);
      actualizarModulosLocal(guardado);
      setMensaje({
        tipo: "ok",
        texto: `Perfil multirubro aplicado: ${PERFILES_RUBRO.find((r) => r.id === rubroId)?.etiqueta ?? rubroId}.`,
      });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo aplicar el perfil de rubro."),
      });
    }
  }

  async function manejarToggleModulo(clave: keyof Omit<ModulosRubro, "rubro_activo">) {
    if (!modulos) return;
    const actualizado: ModulosRubro = { ...modulos, [clave]: !modulos[clave] };
    try {
      const guardado = await actualizarModulosRubro(actualizado);
      setModulos(guardado);
      actualizarModulosLocal(guardado);
      setMensaje({ tipo: "ok", texto: "Configuración de módulos actualizada." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el cambio de módulo."),
      });
    }
  }

  async function manejarRespaldo() {
    if (!enEntornoTauri()) {
      setMensaje({
        tipo: "info",
        texto: "El respaldo SQLite en caliente se ejecuta desde la aplicación de escritorio.",
      });
      return;
    }
    try {
      const ruta = await crearRespaldoManual();
      setMensaje({ tipo: "ok", texto: `Respaldo SQLite creado en: ${ruta}` });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo crear el respaldo manual."),
      });
    }
  }

  async function manejarImportarLegacy(ev: ChangeEvent<HTMLInputElement>) {
    const archivo = ev.target.files?.[0];
    ev.target.value = "";
    if (!archivo) return;
    if (!enEntornoTauri()) {
      setMensaje({
        tipo: "info",
        texto: "La migración desde mostrador.json se ejecuta en la app de escritorio.",
      });
      return;
    }
    try {
      const texto = await archivo.text();
      const resumen = await migrarDesdeLegacyJson(texto);
      await refrescarEstado();
      setMensaje({
        tipo: "ok",
        texto: `Migración completada (v${resumen.schema_origen}): ${formatearEnteroEs(resumen.productos)} productos, ${formatearEnteroEs(resumen.clientes)} clientes, ${formatearEnteroEs(resumen.ventas)} ventas. Saldo total clientes: ${formatearCentavosEs(resumen.saldo_total_clientes_centavos)}.`,
      });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(
          err,
          "Error al importar mostrador.json. Verificá que sea un respaldo válido (v1–v7).",
        ),
      });
    }
  }

  if (requiereLogin) {
    return (
      <PantallaLogin
        onExito={(ctx) => {
          setSesion(ctx);
          setRequiereLogin(false);
          setReauthMotivo(null);
          void refrescarEstado();
        }}
      />
    );
  }

  const enVistaPrevia = Boolean(sistema?.en_vista_previa);
  const puedeConfig = !sesion || tienePermiso(sesion, "config.manage");
  const puedeBackup = !sesion || tienePermiso(sesion, "backup.manage");

  return (
    <ProveedorSesion sesion={sesion}>
      <div className="app-shell">
        <a href="#main-area" className="skip-link">
          Saltar al contenido principal
        </a>

        <aside className="sidebar" aria-label="Navegación principal">
          <div className="sb-brand">
            <LogoMostrador size={36} />
            <div className="sb-brand-texto">
              <strong>{perfil.nombre_comercio || "Mostrador"}</strong>
              <span>{perfil.subtitulo || "ArgenPOS Lite Local"}</span>
            </div>
          </div>

          <nav aria-label="Secciones del sistema">
            <div className="sb-grupo">
              <div className="sb-grupo-titulo">Operar</div>
              <button
                type="button"
                className={`sb-item ${vista === "pos" ? "activo" : ""}`}
                aria-current={vista === "pos" ? "page" : undefined}
                onClick={() => setVista("pos")}
              >
                <ShoppingCart size={18} aria-hidden="true" />
                <span>Vender (POS)</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "ventas" ? "activo" : ""}`}
                aria-current={vista === "ventas" ? "page" : undefined}
                onClick={() => setVista("ventas")}
              >
                <Receipt size={18} aria-hidden="true" />
                <span>Ventas y Devol.</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "caja" ? "activo" : ""}`}
                aria-current={vista === "caja" ? "page" : undefined}
                onClick={() => setVista("caja")}
              >
                <Wallet size={18} aria-hidden="true" />
                <span>Caja y Arqueo</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "clientes" ? "activo" : ""}`}
                aria-current={vista === "clientes" ? "page" : undefined}
                onClick={() => setVista("clientes")}
              >
                <Users size={18} aria-hidden="true" />
                <span>Clientes</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "presupuestos" ? "activo" : ""}`}
                aria-current={vista === "presupuestos" ? "page" : undefined}
                onClick={() => setVista("presupuestos")}
              >
                <FileText size={18} aria-hidden="true" />
                <span>Presupuestos</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "catalogo" ? "activo" : ""}`}
                aria-current={vista === "catalogo" ? "page" : undefined}
                onClick={() => setVista("catalogo")}
              >
                <Tag size={18} aria-hidden="true" />
                <span>Catálogo y Precios</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "compras" ? "activo" : ""}`}
                aria-current={vista === "compras" ? "page" : undefined}
                onClick={() => setVista("compras")}
              >
                <Truck size={18} aria-hidden="true" />
                <span>Compras y Prov.</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "reportes" ? "activo" : ""}`}
                aria-current={vista === "reportes" ? "page" : undefined}
                onClick={() => setVista("reportes")}
              >
                <BarChart3 size={18} aria-hidden="true" />
                <span>Reportes P&amp;L</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "impresion" ? "activo" : ""}`}
                aria-current={vista === "impresion" ? "page" : undefined}
                onClick={() => setVista("impresion")}
              >
                <Printer size={18} aria-hidden="true" />
                <span>Impresión y Etiq.</span>
              </button>
            </div>

            <div className="sb-grupo">
              <div className="sb-grupo-titulo">Sistema</div>
              <button
                type="button"
                className={`sb-item ${vista === "config" ? "activo" : ""}`}
                aria-current={vista === "config" ? "page" : undefined}
                onClick={() => setVista("config")}
              >
                <Settings size={18} aria-hidden="true" />
                <span>Configuración</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "seguridad" ? "activo" : ""}`}
                aria-current={vista === "seguridad" ? "page" : undefined}
                onClick={() => setVista("seguridad")}
              >
                <ShieldCheck size={18} aria-hidden="true" />
                <span>Seguridad y Roles</span>
              </button>
              <button
                type="button"
                className={`sb-item ${vista === "fundacion" ? "activo" : ""}`}
                aria-current={vista === "fundacion" ? "page" : undefined}
                onClick={() => setVista("fundacion")}
              >
                <Database size={18} aria-hidden="true" />
                <span>Fundación</span>
              </button>
              {Boolean(modulos?.mod_arca_fiscal) && (
                <button
                  type="button"
                  className={`sb-item ${vista === "arca" ? "activo" : ""}`}
                  aria-current={vista === "arca" ? "page" : undefined}
                  onClick={() => setVista("arca")}
                >
                  <Landmark size={18} aria-hidden="true" />
                  <span>ARCA y Cobros</span>
                </button>
              )}
            </div>
          </nav>

          <div className="sb-footer">
            <div>Versión v{sistema?.version_app ?? "0.4.0"}</div>
            <div>{enVistaPrevia ? "Vista previa web" : "Local-first · SQLite WAL"}</div>
          </div>
        </aside>

        <div className="workspace">
          <header className="topbar">
            <div className="topbar-chips">
              {enVistaPrevia ? (
                <span className="chip warn">Modo vista previa (sin base local)</span>
              ) : (
                <>
                  <span className="chip ok">
                    SQLite {sistema ? sistema.modo_journal.toUpperCase() : "…"}
                  </span>
                  {sistema?.integridad_ok !== null && sistema?.integridad_ok !== undefined && (
                    <span className={`chip ${sistema.integridad_ok ? "ok" : "err"}`}>
                      Integridad: {sistema.integridad_ok ? "OK" : "Revisar"}
                    </span>
                  )}
                  {sistema && sistema.version_esquema > 0 && (
                    <span className="chip info">Esquema v{sistema.version_esquema}</span>
                  )}
                </>
              )}
              {sesion && (
                <span className="chip">
                  {sesion.usuario_nombre} · {sesion.rol_nombre}
                </span>
              )}
            </div>
            <div className="topbar-acciones">
              {sesion?.seguridad_activa && (
                <button type="button" className="btn btn-sm" onClick={() => void manejarSalir()}>
                  <LogOut size={15} aria-hidden="true" />
                  <span>Salir</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void manejarBuscarActualizacion()}
                disabled={verificandoUpd}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>{verificandoUpd ? "Buscando…" : "Buscar actualizaciones"}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => cambiarTema(temaEfectivo === "papel" ? "obsidiana" : "papel")}
                aria-label={`Cambiar a tema ${temaEfectivo === "papel" ? "Obsidiana" : "Papel"}`}
              >
                {temaEfectivo === "papel" ? (
                  <Moon size={15} aria-hidden="true" />
                ) : (
                  <Sun size={15} aria-hidden="true" />
                )}
                <span>{temaEfectivo === "papel" ? "Obsidiana" : "Papel"}</span>
              </button>
            </div>
          </header>

          <main id="main-area" className="contenido" tabIndex={-1}>
            <BannerActualizacion
              estado={actualizacion}
              instalando={instalandoUpd}
              onInstalar={() => void manejarInstalarActualizacion()}
              onDescartar={() => setActualizacion(null)}
            />

            {vista === "pos" ? (
              <PanelPos />
            ) : vista === "ventas" ? (
              <PanelVentas />
            ) : vista === "caja" ? (
              <PanelCaja />
            ) : vista === "clientes" ? (
              <PanelClientes />
            ) : vista === "presupuestos" ? (
              <PanelPresupuestos onCargadoEnPos={() => setVista("pos")} />
            ) : vista === "catalogo" ? (
              <PanelCatalogo />
            ) : vista === "compras" ? (
              <PanelCompras />
            ) : vista === "reportes" ? (
              <PanelReportes />
            ) : vista === "impresion" ? (
              <PanelImpresionEtiquetas />
            ) : vista === "arca" ? (
              <PanelArcaCobros />
            ) : vista === "config" ? (
              <PanelConfiguracionComercio />
            ) : vista === "seguridad" ? (
              <PanelSeguridad />
            ) : (
              <>
                <div className="encabezado-pagina">
                  <h1>Fundación de Mostrador · Fase 0</h1>
                  <p>
                    Núcleo local-first en Tauri v2 (Rust) + SQLite WAL, motor monetario y fiscal
                    exacto (incluyendo IVA 10,5%), migrador legacy y actualizaciones firmadas.
                  </p>
                </div>

                {mensaje && (
                  <div
                    className={`alerta ${mensaje.tipo}`}
                    role={mensaje.tipo === "err" ? "alert" : "status"}
                  >
                    <span>{mensaje.texto}</span>
                  </div>
                )}

                <section className="metric-grid" aria-label="Indicadores de la base de datos">
                  <div className="metric-cell">
                    <div className="metric-lbl">Productos activos</div>
                    <div className="metric-val">
                      {sistema?.total_productos !== null && sistema?.total_productos !== undefined
                        ? formatearEnteroEs(sistema.total_productos)
                        : "—"}
                    </div>
                    <div className="metric-sub">Búsqueda indexada FTS5</div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-lbl">Categorías / Clientes</div>
                    <div className="metric-val">
                      {sistema?.total_categorias !== null && sistema?.total_categorias !== undefined
                        ? formatearEnteroEs(sistema.total_categorias)
                        : "—"}{" "}
                      /{" "}
                      {sistema?.total_clientes !== null && sistema?.total_clientes !== undefined
                        ? formatearEnteroEs(sistema.total_clientes)
                        : "—"}
                    </div>
                    <div className="metric-sub">Integridad referencial activa</div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-lbl">Medios de pago</div>
                    <div className="metric-val">
                      {sistema?.total_medios_pago !== null &&
                      sistema?.total_medios_pago !== undefined
                        ? formatearEnteroEs(sistema.total_medios_pago)
                        : "—"}
                    </div>
                    <div className="metric-sub">Configuración dinámica</div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-lbl">Alícuotas IVA (ARCA)</div>
                    <div className="metric-val">
                      {sistema?.total_alicuotas_iva !== null &&
                      sistema?.total_alicuotas_iva !== undefined
                        ? formatearEnteroEs(sistema.total_alicuotas_iva)
                        : "—"}
                    </div>
                    <div className="metric-sub">Incluye 0%, 10,5%, 21%, 27%</div>
                  </div>
                </section>

                <section className="card" aria-labelledby="titulo-rubros">
                  <div className="card-head">
                    <h2 id="titulo-rubros">Perfil multirubro adaptable</h2>
                    <span className="chip info">
                      Activo:{" "}
                      {PERFILES_RUBRO.find((r) => r.id === modulos?.rubro_activo)?.etiqueta ??
                        "General"}
                    </span>
                  </div>

                  <div className="rubros-bar" role="group" aria-label="Seleccionar perfil de rubro">
                    {PERFILES_RUBRO.map((rubro) => (
                      <button
                        key={rubro.id}
                        type="button"
                        className={`btn btn-sm ${modulos?.rubro_activo === rubro.id ? "btn-primario" : ""}`}
                        disabled={!puedeConfig}
                        onClick={() => void manejarPresetRubro(rubro.id)}
                      >
                        {rubro.etiqueta}
                      </button>
                    ))}
                  </div>

                  <div className="modulos-grid">
                    {DEFINICION_MODULOS.map((m) => (
                      <label key={m.clave} className="modulo-check">
                        <input
                          type="checkbox"
                          checked={Boolean(modulos?.[m.clave])}
                          disabled={!puedeConfig}
                          onChange={() => void manejarToggleModulo(m.clave)}
                        />
                        <div>
                          <strong>{m.titulo}</strong>
                          <span>{m.detalle}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </section>

                <section className="card" aria-labelledby="titulo-mantenimiento">
                  <div className="card-head">
                    <h2 id="titulo-mantenimiento">Datos locales, migración y respaldos</h2>
                  </div>
                  <p className="texto-suave">
                    Ubicación de base de datos:{" "}
                    <span className="mono">
                      {enVistaPrevia
                        ? "Vista previa web (sin base local)"
                        : (sistema?.ruta_bd ?? "Disponible solo para administradores")}
                    </span>
                  </p>
                  {puedeBackup && (
                    <div className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-primario"
                        onClick={() => void manejarRespaldo()}
                      >
                        <HardDriveDownload size={16} aria-hidden="true" />
                        <span>Crear respaldo SQLite en caliente</span>
                      </button>
                      <label className="btn" style={{ cursor: "pointer" }}>
                        <Upload size={16} aria-hidden="true" />
                        <span>Migrar desde mostrador.json (Blood v1–v7)</span>
                        <input
                          type="file"
                          accept="application/json,.json"
                          className="sr-only"
                          onChange={(ev) => void manejarImportarLegacy(ev)}
                        />
                      </label>
                    </div>
                  )}
                </section>
              </>
            )}
          </main>
        </div>

        <ModalReautenticacion
          abierto={Boolean(reauthMotivo && sesion)}
          usuarioNombre={sesion?.usuario_nombre ?? ""}
          mensajeMotivo={reauthMotivo ?? ""}
          onReautenticado={(ctx) => {
            setSesion(ctx);
            setReauthMotivo(null);
            void refrescarEstado();
          }}
          onIrALogin={() => void manejarSalir()}
        />
      </div>
    </ProveedorSesion>
  );
}
