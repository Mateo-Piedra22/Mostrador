import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { notificar } from "./lib/avisos";
import {
  detenerServidorEscanerMovil,
  ESTADO_ESCANER_VACIO,
  extenderSesionEscanerMovil,
  obtenerEstadoEscanerMovil,
  resetearAvisoErrorConfigHid,
  suscribirEventosEscanerMovil,
  type EventoExpiradoEscaner,
  type EventoPorVencerEscaner,
} from "./lib/escaner_movil";
import { EVENTO_RESPALDO_RESTAURADO } from "./lib/reportes_impresion";
import {
  instalarActualizacion,
  obtenerHistorialCambios,
  suscribirProgresoActualizacion,
  verificarActualizacion,
  type ProgresoActualizacion,
} from "./lib/tauri";
import {
  obtenerSesionActual,
  type ContextoSesion,
} from "./lib/seguridad";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "./test-utils/mockTauri";

const SESION_CAJERO_SEMILLA: ContextoSesion = {
  usuario_id: 3,
  usuario_nombre: "Cajero Semilla",
  rol_codigo: "cajero",
  rol_nombre: "Cajero",
  seguridad_activa: true,
  permisos: [
    "pos.sell",
    "sales.view",
    "quotes.manage",
    "prints.manage",
    "cash.open",
    "catalog.view",
    "customers.manage",
  ],
};

function crearMockTauriBase(modulosExtra: Record<string, boolean> = {}) {
  const perfilBase = {
    nombre_comercio: "Almacén Prueba",
    onboarding_completado: true,
    publico: false,
    tema: "papel",
    preferencias_json: "{}",
  };
  return {
    obtener_perfil_comercio: () => perfilBase,
    guardar_preferencias_ui: (args?: Record<string, unknown>) => ({
      ...perfilBase,
      preferencias_json: JSON.stringify(args?.["preferencias"] ?? {}),
    }),
    obtener_estado_sistema: () => ({
      version_app: "0.7.0",
      version_esquema: 16,
      ruta_bd: null,
      modo_journal: "wal",
      integridad_ok: true,
      en_vista_previa: false,
      modulos: {
        rubro_activo: "general",
        mod_variantes: false,
        mod_balanzas_ean13: false,
        mod_lotes_vencimientos: false,
        mod_series_garantia: false,
        mod_listas_precios: false,
        mod_combos_promos: false,
        mod_cuentas_corrientes: true,
        mod_arca_fiscal: true,
        ...modulosExtra,
      },
    }),
    listar_productos_pos: () => [],
    listar_medios_pago: () => [],
    listar_clientes: () => [],
    obtener_carrito_y_esperas: () => ({
      activo: {
        lineas: [],
        descuento_bps: 0,
        cliente_id: null,
        nota: "",
        presupuesto_origen_id: null,
      },
      esperas: [],
    }),
    listar_listas_precios: () => [],
    listar_categorias: () => [],
    listar_conteos_moviles: () => [],
    listar_turnos: () => [],
    listar_denominaciones_efectivo: () => [],
    obtener_turno_activo: () => null,
    listar_ventas: () => [],
    listar_devoluciones: () => [],
    listar_cola_arca: () => [],
    generar_reporte_pnl: () => ({
      desde: "2026-12-01",
      hasta: "2026-12-28",
      cantidad_ventas: 0,
      ventas_brutas_centavos: 0,
      devoluciones_centavos: 0,
      ventas_netas_centavos: 0,
      cmv_neto_centavos: 0,
      utilidad_bruta_centavos: 0,
      margen_bruto_bps: 0,
      gastos_operativos_centavos: 0,
      resultado_neto_centavos: 0,
      medios_pago: [],
      ranking_productos: [],
      stock_bajo: [],
      lotes_por_vencer: [],
      valorizacion_costo_centavos: 0,
      valorizacion_venta_centavos: 0,
    }),
    obtener_config_escaner_hid: () => ({
      prefijo: "",
      sufijo: "",
      terminador: "ambos",
      tolerancia_ms: 65,
      usar_mapa_us: true,
      sonido_habilitado: true,
      calibrado: false,
    }),
    obtener_comando_firewall_escaner: () => "",
  };
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

vi.mock("./lib/seguridad", async (importOriginal) => {
  const real = await importOriginal<typeof import("./lib/seguridad")>();
  return {
    ...real,
    obtenerSesionActual: vi.fn(),
  };
});

vi.mock("./lib/escaner_movil", async (importOriginal) => {
  const real = await importOriginal<typeof import("./lib/escaner_movil")>();
  return {
    ...real,
    detenerServidorEscanerMovil: vi.fn(async () => real.ESTADO_ESCANER_VACIO),
    extenderSesionEscanerMovil: vi.fn(async () => ({ ...real.ESTADO_ESCANER_VACIO, activo: true })),
    obtenerEstadoEscanerMovil: vi.fn(async () => real.ESTADO_ESCANER_VACIO),
    resetearAvisoErrorConfigHid: vi.fn(),
    suscribirEventosEscanerMovil: vi.fn(async () => () => {}),
  };
});

vi.mock("./lib/tauri", async (importOriginal) => {
  const real = await importOriginal<typeof import("./lib/tauri")>();
  return {
    ...real,
    verificarActualizacion: vi.fn(async () => ({
      version_actual: "0.7.0",
      disponible: false,
      version_nueva: null,
      fecha: null,
      notas: null,
      mensaje: "Estás usando la última versión.",
      error: null,
    })),
    instalarActualizacion: vi.fn(async () => ""),
    obtenerHistorialCambios: vi.fn(async () => []),
    suscribirProgresoActualizacion: vi.fn(() => () => {}),
  };
});

beforeEach(() => {
  window.localStorage.clear();
  window.location.hash = "";
  delete document.documentElement.dataset.modalAbierto;
  vi.mocked(detenerServidorEscanerMovil).mockClear();
  vi.mocked(extenderSesionEscanerMovil).mockClear();
  vi.mocked(obtenerEstadoEscanerMovil).mockResolvedValue(ESTADO_ESCANER_VACIO);
  vi.mocked(resetearAvisoErrorConfigHid).mockClear();
  vi.mocked(suscribirEventosEscanerMovil).mockReset();
  vi.mocked(suscribirEventosEscanerMovil).mockResolvedValue(() => {});
  vi.mocked(verificarActualizacion).mockReset();
  vi.mocked(verificarActualizacion).mockResolvedValue({
    version_actual: "0.7.0",
    disponible: false,
    version_nueva: null,
    fecha: null,
    notas: null,
    mensaje: "Estás usando la última versión.",
    error: null,
  });
  vi.mocked(instalarActualizacion).mockReset();
  vi.mocked(instalarActualizacion).mockResolvedValue("");
  vi.mocked(obtenerHistorialCambios).mockReset();
  vi.mocked(obtenerHistorialCambios).mockResolvedValue([]);
  vi.mocked(suscribirProgresoActualizacion).mockReset();
  vi.mocked(suscribirProgresoActualizacion).mockReturnValue(() => {});
  vi.mocked(obtenerSesionActual).mockReset();
  vi.mocked(obtenerSesionActual).mockResolvedValue({
    ...SESION_ADMIN_MOCK,
    usuario_nombre: "Vista previa",
  });
});

afterEach(() => {
  limpiarMockTauri();
  delete document.documentElement.dataset.modalAbierto;
});

describe("App", () => {
  it("arranca directo en Vender con botón compacto de alertas sin franja horizontal invasiva", async () => {
    render(<App />);
    expect(
      await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i }),
    ).toBeInTheDocument();
    expect(document.querySelector(".franja-alerta")).toBeNull();
    const btnAlertas = screen.getByRole("button", { name: /Alertas del sistema\s*1/i });
    fireEvent.click(btnAlertas);
    expect(await screen.findByText(/Vista previa sin base local/i)).toBeInTheDocument();
    expect(screen.queryByText(/Integridad: OK/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Fundación/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Buscar…/i })).toBeInTheDocument();
  });

  it("descarta y restaura un aviso en vista previa con confirmación visible", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Descartar aviso: Vista previa sin base local/i }),
    );
    expect(await screen.findByText("Aviso descartado.")).toBeInTheDocument();
    expect(screen.getByText(/Avisos descartados \(1\)/i)).toBeInTheDocument();
    expect(document.querySelector(".popover-alertas-body")).not.toHaveTextContent(
      /Vista previa sin base local/i,
    );

    fireEvent.click(screen.getByRole("button", { name: /Restaurar avisos/i }));
    expect(await screen.findByText("Avisos restaurados.")).toBeInTheDocument();
    expect(await screen.findByText(/Vista previa sin base local/i)).toBeInTheDocument();
  });

  it("monta un único Toaster en posición superior", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });
    expect(document.querySelectorAll('section[data-react-aria-top-layer][aria-live="polite"]')).toHaveLength(1);
    act(() => {
      notificar({ id: "prueba-unico", tono: "info", texto: "Aviso de prueba." });
    });
    await screen.findByText("Aviso de prueba.");
    const toasters = document.querySelectorAll("[data-sonner-toaster]");
    expect(toasters).toHaveLength(1);
    expect(toasters[0]).toHaveAttribute("data-y-position", "top");
  });

  it("bloquea atajos globales mientras hay un diálogo abierto", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.querySelector("dialog.modal-paleta[open]")).not.toBeNull();

    fireEvent.keyDown(window, { key: "?" });
    expect(document.querySelector('[aria-labelledby="titulo-modal-atajos"][open]')).toBeNull();
    expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);

    fireEvent.keyDown(window, { key: "l", ctrlKey: true });
    expect(document.querySelector("dialog[open]")?.textContent).not.toContain("Tu sesión venció");

    // Cierra la paleta con Ctrl+K y abre bloqueo; sobre el bloqueo Ctrl+K no abre paleta.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.querySelector("dialog.modal-paleta[open]")).toBeNull();
    fireEvent.keyDown(window, { key: "l", ctrlKey: true });
    expect(await screen.findByText(/Tu sesión venció/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.querySelector("dialog.modal-paleta[open]")).toBeNull();
  });

  it("cierra modales y detiene el escáner al cerrar sesión", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.querySelector("dialog.modal-paleta[open]")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Vista previa/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Cerrar sesión/i }));

    await screen.findByRole("main", { name: /Ingreso a Mostrador/i });
    expect(detenerServidorEscanerMovil).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll("dialog[open]")).toHaveLength(0);
    expect(document.querySelectorAll('section[data-react-aria-top-layer][aria-live="polite"]')).toHaveLength(1);
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
  });

  it("cae a Vender cuando el hash apunta a un módulo inactivo", async () => {
    window.location.hash = "#/facturacion";
    render(<App />);
    expect(await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
    expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Vender");
    expect(window.location.hash).toBe("#/pos");
  });

  it("muestra error y no éxito cuando verificarActualizacion devuelve campo error", async () => {
    vi.mocked(verificarActualizacion).mockResolvedValueOnce({
      version_actual: "0.7.0",
      disponible: false,
      version_nueva: null,
      fecha: null,
      notas: null,
      mensaje: "Sin novedades",
      error: "Actualizador no disponible en este entorno.",
    });

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Vista previa/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Actualizaciones y novedades/i }));
    // Carga diferida (`React.lazy`) de `PanelConfiguracionComercio`: margen amplio para runners de CI.
    const btnBuscar = await screen.findByRole(
      "button",
      { name: /Buscar actualizaciones/i },
      { timeout: 5000 },
    );
    fireEvent.click(btnBuscar);

    expect(
      await screen.findAllByText("Actualizador no disponible en este entorno."),
    ).not.toHaveLength(0);
    expect(screen.queryByText("Sin novedades")).not.toBeInTheDocument();
  });

  it("vuelve al inicio de sesión cuando se restaura un respaldo", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    act(() => {
      window.dispatchEvent(new CustomEvent(EVENTO_RESPALDO_RESTAURADO));
    });

    expect(
      await screen.findByRole("main", { name: /Ingreso a Mostrador/i }),
    ).toBeInTheDocument();
  });

  it("muestra indicador de 60 s en topbar, permite extender y muestra motivo al reabrir el modal", async () => {
    instalarPolyfillDialog();
    instalarMockTauri(
      {
        obtener_perfil_comercio: () => ({
          nombre_comercio: "Almacén Prueba",
          onboarding_completado: true,
          publico: false,
          tema: "papel",
          preferencias_json: "{}",
        }),
        obtener_estado_sistema: () => ({
          version_app: "0.7.0",
          version_esquema: 15,
          ruta_bd: null,
          modo_journal: "wal",
          integridad_ok: true,
          en_vista_previa: false,
          modulos: {
            rubro_activo: "general",
            mod_variantes: false,
            mod_balanzas_ean13: false,
            mod_lotes_vencimientos: false,
            mod_series_garantia: false,
            mod_listas_precios: false,
            mod_combos_promos: false,
            mod_cuentas_corrientes: true,
            mod_arca_fiscal: false,
          },
        }),
        listar_productos_pos: () => [],
        listar_medios_pago: () => [],
        listar_clientes: () => [],
        obtener_carrito_y_esperas: () => ({
          activo: { lineas: [], descuento_bps: 0, cliente_id: null, nota: "", presupuesto_origen_id: null },
          esperas: [],
        }),
        listar_listas_precios: () => [],
        listar_categorias: () => [],
        listar_conteos_moviles: () => [],
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    let handlers: {
      onPorVencer?: (p: EventoPorVencerEscaner) => void;
      onExpirado?: (p: EventoExpiradoEscaner) => void;
    } = {};
    vi.mocked(suscribirEventosEscanerMovil).mockImplementation(async (h) => {
      handlers = h;
      return () => {};
    });

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });
    await waitFor(() => expect(handlers.onPorVencer).toBeDefined());

    act(() => {
      handlers.onPorVencer?.({
        expira_en_utc: new Date(Date.now() + 45_000).toISOString(),
        segundos_restantes: 45,
        modo: "pos_venta",
        nombre_comercio: "Almacén Prueba",
      });
    });

    expect(await screen.findByText("45 s")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Extender$/i }));
    await waitFor(() => expect(extenderSesionEscanerMovil).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText("45 s")).not.toBeInTheDocument());

    act(() => {
      handlers.onExpirado?.({ motivo: "respaldo_restaurado" });
    });

    fireEvent.click(screen.getByRole("button", { name: /^Escáner$/i }));
    const dlg = await screen.findByRole("dialog", { name: /Escáner móvil y lector USB/i });
    expect(dlg).toHaveTextContent(/El escáner móvil se detuvo al restaurar un respaldo\./i);
  });

  it("avisa al cerrar sesión si había celulares conectados y resetea el flag de error HID", async () => {
    vi.mocked(obtenerEstadoEscanerMovil).mockResolvedValue({
      ...ESTADO_ESCANER_VACIO,
      activo: true,
      dispositivos: [
        {
          id: "d1",
          nombre: "Celular 1",
          ip: "192.168.1.20",
          estado: "aprobado",
          codigo_sas: "1111",
          conectado: true,
          lecturas: 1,
          ultima_actividad: "2026-12-28 19:00",
        },
        {
          id: "d2",
          nombre: "Celular 2",
          ip: "192.168.1.21",
          estado: "aprobado",
          codigo_sas: "2222",
          conectado: true,
          lecturas: 3,
          ultima_actividad: "2026-12-28 19:00",
        },
      ],
    });

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Vista previa/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Cerrar sesión/i }));

    expect(
      await screen.findByText(/Se cerró la sesión del escáner móvil y se desconectaron 2 celulares\./i),
    ).toBeInTheDocument();
    expect(resetearAvisoErrorConfigHid).toHaveBeenCalledTimes(1);
    expect(detenerServidorEscanerMovil).toHaveBeenCalledTimes(1);
  });

  it("muestra pantalla de carga accesible mientras resuelve sesión sin montar PanelPos", async () => {
    let resolverSesion!: (ctx: ContextoSesion) => void;
    vi.mocked(obtenerSesionActual).mockImplementationOnce(
      () =>
        new Promise<ContextoSesion>((resolve) => {
          resolverSesion = resolve;
        }),
    );

    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent(/Verificando sesión/i);
    expect(screen.queryByRole("button", { name: /Confirmar venta \(F12\)/i })).not.toBeInTheDocument();
    expect(document.querySelector(".sidebar-desktop")).toBeNull();
    expect(document.querySelector("#main-area")).toBeNull();

    await act(async () => {
      resolverSesion({ ...SESION_ADMIN_MOCK, usuario_nombre: "Vista previa" });
    });

    expect(await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
  });

  it("pasa directo a login si falla obtenerSesionActual sin montar el shell autenticado", async () => {
    let rechazarSesion!: (err: unknown) => void;
    vi.mocked(obtenerSesionActual).mockImplementationOnce(
      () =>
        new Promise<ContextoSesion>((_, reject) => {
          rechazarSesion = reject;
        }),
    );

    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent(/Verificando sesión/i);
    expect(screen.queryByRole("button", { name: /Confirmar venta \(F12\)/i })).not.toBeInTheDocument();

    await act(async () => {
      rechazarSesion(new Error("Sin sesión"));
    });

    expect(await screen.findByRole("main", { name: /Ingreso a Mostrador/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirmar venta \(F12\)/i })).not.toBeInTheDocument();
  });

  it("oculta vistas restringidas al cajero en menú y paleta y bloquea hash directo a reportes", async () => {
    const mock = instalarMockTauri(crearMockTauriBase(), { sesion: SESION_CAJERO_SEMILLA });
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_CAJERO_SEMILLA);
    window.location.hash = "#/reportes";

    render(<App />);
    expect(await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Vender");

    // Nunca montó PanelReportes ni llamó a generar_reporte_pnl.
    expect(mock.llamadasDe("generar_reporte_pnl")).toHaveLength(0);
    expect(screen.queryByText(/Reportes y copias de seguridad/i)).not.toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: /Secciones de Mostrador/i });
    expect(nav).not.toHaveTextContent(/Compras/i);
    expect(nav).not.toHaveTextContent(/Reportes/i);
    expect(nav).not.toHaveTextContent(/Facturación/i);
    expect(nav).not.toHaveTextContent(/Configuración/i);
    expect(nav).toHaveTextContent(/Vender/i);
    expect(nav).toHaveTextContent(/Ventas/i);
    expect(nav).toHaveTextContent(/Caja/i);
    expect(nav).toHaveTextContent(/Clientes/i);
    expect(nav).toHaveTextContent(/Presupuestos/i);
    expect(nav).toHaveTextContent(/Productos/i);
    expect(nav).toHaveTextContent(/Etiquetas/i);

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paleta = document.querySelector("dialog.modal-paleta[open]");
    expect(paleta).not.toBeNull();
    expect(paleta?.textContent).not.toMatch(/Compras|Reportes|Facturación|Configuración/i);
  });

  it("no restaura preferenciasUi.tabs.vista prohibida para un cajero al iniciar con hash vacío", async () => {
    window.location.hash = "";
    const mock = instalarMockTauri(
      {
        ...crearMockTauriBase(),
        obtener_perfil_comercio: () => ({
          nombre_comercio: "Almacén Prueba",
          onboarding_completado: true,
          publico: false,
          tema: "papel",
          preferencias_json: JSON.stringify({ tabs: { vista: "reportes" } }),
        }),
      },
      { sesion: SESION_CAJERO_SEMILLA },
    );
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_CAJERO_SEMILLA);

    render(<App />);
    expect(await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(mock.llamadasDe("generar_reporte_pnl")).toHaveLength(0);
  });

  it("redirige hashes directos de compras, facturación y configuración a pos para cajero", async () => {
    instalarMockTauri(crearMockTauriBase(), { sesion: SESION_CAJERO_SEMILLA });
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_CAJERO_SEMILLA);

    for (const hash of ["#/compras", "#/facturacion", "#/configuracion"]) {
      window.location.hash = hash;
      const { unmount } = render(<App />);
      expect(await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
      await waitFor(() => expect(window.location.hash).toBe("#/pos"));
      expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Vender");
      unmount();
    }
  });

  it("restaura preferenciasUi.tabs.vista una sola vez con hash vacío y no pisa navegación posterior", async () => {
    window.location.hash = "";
    instalarMockTauri(
      {
        ...crearMockTauriBase(),
        obtener_perfil_comercio: () => ({
          nombre_comercio: "Almacén Prueba",
          onboarding_completado: true,
          publico: false,
          tema: "papel",
          preferencias_json: JSON.stringify({ tabs: { vista: "caja" } }),
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);

    render(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/caja"));
    expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Caja");

    const nav = screen.getByRole("navigation", { name: /Secciones de Mostrador/i });
    fireEvent.click(nav.querySelector("button:nth-of-type(2)") ?? screen.getByRole("button", { name: /^Ventas$/i }));
    await waitFor(() => expect(window.location.hash).toBe("#/ventas"));
    expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Ventas");
  });

  it("respeta hash explícito y no lo sobrescribe con preferenciasUi.tabs.vista", async () => {
    window.location.hash = "#/ventas";
    instalarMockTauri(
      {
        ...crearMockTauriBase(),
        obtener_perfil_comercio: () => ({
          nombre_comercio: "Almacén Prueba",
          onboarding_completado: true,
          publico: false,
          tema: "papel",
          preferencias_json: JSON.stringify({ tabs: { vista: "caja" } }),
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);

    render(<App />);
    await waitFor(() => expect(document.querySelector(".vista-header-titulo")).toHaveTextContent("Ventas"));
    expect(window.location.hash).toBe("#/ventas");
  });

  it("envía horasSnooze null al backend cuando el usuario elige Indefinido en alertas", async () => {
    const mock = instalarMockTauri(
      {
        ...crearMockTauriBase(),
        obtener_alertas_operativas: () => ({
          turno_dia_anterior: false,
          turno_abierto_desde: null,
          productos_stock_bajo: 3,
          productos_sin_stock: 0,
          lotes_por_vencer_30d: 0,
          lotes_vencidos: 0,
          respaldo_atrasado_horas: null,
          comprobantes_arca_error: 0,
          cert_arca_vence_dias: null,
          turnos_abiertos_duplicados: 0,
          descartadas: [],
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });
    const btnAlertas = await screen.findByRole("button", { name: /Alertas del sistema\s*1/i });
    fireEvent.click(btnAlertas);

    const selectSnooze = await screen.findByLabelText(/Aplazar al descartar/i);
    fireEvent.change(selectSnooze, { target: { value: "indefinido" } });
    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Productos con stock bajo/i }));

    await waitFor(() => expect(mock.llamadasDe("descartar_alerta")).toHaveLength(1));
    expect(mock.llamadasDe("descartar_alerta")[0]?.args).toMatchObject({
      id: "productos_stock_bajo",
      horasSnooze: null,
    });
  });

  it("muestra estado sin acceso si la sesión activa no tiene ningún permiso", async () => {
    const sinPermisos: ContextoSesion = {
      usuario_id: 9,
      usuario_nombre: "Invitado",
      rol_codigo: "vacio",
      rol_nombre: "Sin rol",
      seguridad_activa: true,
      permisos: [],
    };
    vi.mocked(obtenerSesionActual).mockResolvedValue(sinPermisos);

    render(<App />);
    expect(await screen.findByText(/Sin secciones habilitadas/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirmar venta \(F12\)/i })).not.toBeInTheDocument();
  });

  it("ejecuta auto-check silencioso a los 5 s una sola vez en Tauri y muestra acción en toast", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      instalarPolyfillDialog();
      instalarMockTauri(crearMockTauriBase(), { sesion: SESION_ADMIN_MOCK });
      vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);
      vi.mocked(verificarActualizacion).mockResolvedValue({
        version_actual: "0.7.0",
        disponible: true,
        version_nueva: "0.8.0",
        fecha: "2026-12-28",
        notas: "- Progreso en vivo",
        mensaje: "Nueva versión 0.8.0 disponible.",
        error: null,
      });

      render(<App />);
      await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });
      expect(verificarActualizacion).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      await waitFor(() => expect(verificarActualizacion).toHaveBeenCalledTimes(1));

      const btnToast = await screen.findByText("Ver novedades e instalar");
      fireEvent.click(btnToast);
      await waitFor(() => expect(window.location.hash).toBe("#/configuracion"));
      expect(
        await screen.findByText(/Nueva versión disponible: v0\.8\.0/i, {}, { timeout: 5000 }),
      ).toBeInTheDocument();

      // No repite el auto-check más tarde en la misma sesión.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(verificarActualizacion).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("abre drawer de solo lectura para cajero desde Actualizaciones y novedades sin acceso a Configuración", async () => {
    instalarPolyfillDialog();
    instalarMockTauri(crearMockTauriBase(), { sesion: SESION_CAJERO_SEMILLA });
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_CAJERO_SEMILLA);
    vi.mocked(obtenerHistorialCambios).mockResolvedValue([
      {
        version: "0.7.0",
        fecha: "2026-12-20",
        resumen: "Resumen local",
        secciones: [{ titulo: "Agregado", items: ["Mejora de lectura para cajero"] }],
      },
    ]);

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Cajero Semilla/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Actualizaciones y novedades/i }));

    const drawer = await screen.findByRole(
      "dialog",
      { name: /Actualizaciones y novedades/i },
      { timeout: 5000 },
    );
    await waitFor(() => expect(drawer).toHaveTextContent("Mejora de lectura para cajero"));
    expect(
      screen.queryByRole("button", { name: /Descargar e instalar/i }),
    ).not.toBeInTheDocument();
    expect(window.location.hash).not.toBe("#/configuracion");
  });

  it("pospone por versión exacta sin borrar el estado y suscribe progreso en vivo al instalar", async () => {
    instalarPolyfillDialog();
    instalarMockTauri(crearMockTauriBase(), { sesion: SESION_ADMIN_MOCK });
    vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);
    vi.mocked(verificarActualizacion).mockResolvedValueOnce({
      version_actual: "0.7.0",
      disponible: true,
      version_nueva: "0.8.0",
      fecha: "2026-12-28",
      notas: "- Nota de 0.8.0",
      mensaje: "Nueva versión 0.8.0 disponible.",
      error: null,
    });

    let emitirProgreso: ((p: ProgresoActualizacion) => void) | undefined;
    const limpiarProgreso = vi.fn();
    vi.mocked(suscribirProgresoActualizacion).mockImplementation((cb) => {
      emitirProgreso = cb;
      return limpiarProgreso;
    });
    let resolverInstalar!: (msg: string) => void;
    vi.mocked(instalarActualizacion).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolverInstalar = resolve;
        }),
    );

    render(<App />);
    await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Admin Test/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Actualizaciones y novedades/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Buscar actualizaciones/i }, { timeout: 5000 }),
    );
    expect(await screen.findByText(/Nueva versión disponible: v0\.8\.0/i)).toBeInTheDocument();

    // Posponer desde la campana no borra el estado en TabActualizaciones.
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    fireEvent.click(screen.getByRole("button", { name: /Más tarde/i }));
    expect(screen.getByText(/Nueva versión disponible: v0\.8\.0/i)).toBeInTheDocument();

    // Iniciar instalación y recibir progreso en vivo.
    fireEvent.click(screen.getByRole("button", { name: /Descargar e instalar v0\.8\.0/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Respaldar e instalar/i }));
    await waitFor(() => expect(instalarActualizacion).toHaveBeenCalledWith("0.8.0"));
    await waitFor(() => expect(emitirProgreso).toBeDefined());

    act(() => {
      emitirProgreso?.({
        fase: "descargando",
        bytes_descargados: 1024 * 1024,
        bytes_total: 2 * 1024 * 1024,
        porcentaje: 50,
      });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");

    await act(async () => {
      resolverInstalar("");
    });
    await waitFor(() => expect(limpiarProgreso).toHaveBeenCalledTimes(1));
  });

  it("omite auto-check cuando el usuario desactivó autoCheckActualizaciones", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      instalarMockTauri(
        {
          ...crearMockTauriBase(),
          obtener_perfil_comercio: () => ({
            nombre_comercio: "Almacén Prueba",
            onboarding_completado: true,
            publico: false,
            tema: "papel",
            preferencias_json: JSON.stringify({
              filtros: { autoCheckActualizaciones: false },
            }),
          }),
        },
        { sesion: SESION_ADMIN_MOCK },
      );
      vi.mocked(obtenerSesionActual).mockResolvedValue(SESION_ADMIN_MOCK);

      render(<App />);
      await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(7000);
      });
      expect(verificarActualizacion).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
