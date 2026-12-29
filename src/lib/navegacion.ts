/**
 * Definición central de rutas por hash (`#/pos`, `#/productos`, etc.) y navegación lateral.
 */

export type VistaApp =
  | "pos"
  | "ventas"
  | "caja"
  | "clientes"
  | "presupuestos"
  | "productos"
  | "compras"
  | "reportes"
  | "etiquetas"
  | "facturacion"
  | "configuracion";

export const RUTAS_VALIDAS: ReadonlySet<VistaApp> = new Set<VistaApp>([
  "pos",
  "ventas",
  "caja",
  "clientes",
  "presupuestos",
  "productos",
  "compras",
  "reportes",
  "etiquetas",
  "facturacion",
  "configuracion",
]);

/** Módulos multirubro que habilitan vistas específicas de la navegación. */
export type ModuloNavegacion = "mod_arca_fiscal" | "mod_cuentas_corrientes";

/** Devuelve el módulo requerido por una vista, o `null` si siempre está disponible. */
export function moduloRequeridoPorVista(vista: VistaApp): ModuloNavegacion | null {
  if (vista === "facturacion") return "mod_arca_fiscal";
  if (vista === "clientes") return "mod_cuentas_corrientes";
  return null;
}

/**
 * Permisos RBAC alternativos que habilitan cada vista (basta poseer al menos uno).
 * Contrastados con `src-tauri/src/db/semilla.rs` y `src-tauri/src/comandos/*.rs`:
 * - `pos`: `pos.sell` (`transacciones.rs`).
 * - `ventas`: `sales.view` (`transacciones.rs`).
 * - `caja`: `cash.open` / `cash.close` / `cash.movement` (`transacciones.rs`).
 * - `clientes`: `customers.manage` (`transacciones.rs`).
 * - `presupuestos`: `quotes.manage` (`transacciones.rs`).
 * - `productos`: `catalog.view` (`catalogo.rs`).
 * - `compras`: `purchases.manage` o `suppliers.manage` (`catalogo.rs`).
 * - `reportes`: `reports.view` (`reportes_impresion.rs` → `generar_reporte_pnl`).
 * - `etiquetas`: `prints.manage` (`reportes_impresion.rs`).
 * - `facturacion`: `config.manage` (`arca.rs`: config, credenciales, cola y cobros digitales).
 * - `configuracion`: `config.manage`, `users.manage`, `roles.manage` o `backup.manage`.
 */
export const PERMISOS_POR_VISTA: Record<VistaApp, readonly string[]> = {
  pos: ["pos.sell"],
  ventas: ["sales.view"],
  caja: ["cash.open", "cash.close", "cash.movement"],
  clientes: ["customers.manage"],
  presupuestos: ["quotes.manage"],
  productos: ["catalog.view"],
  compras: ["purchases.manage", "suppliers.manage"],
  reportes: ["reports.view"],
  etiquetas: ["prints.manage"],
  facturacion: ["config.manage"],
  configuracion: ["config.manage", "users.manage", "roles.manage", "backup.manage"],
};

/** Orden de preferencia al redirigir desde una vista restringida o inactiva. */
export const ORDEN_VISTAS_FALLBACK: readonly VistaApp[] = [
  "pos",
  "ventas",
  "caja",
  "clientes",
  "presupuestos",
  "productos",
  "compras",
  "reportes",
  "etiquetas",
  "facturacion",
  "configuracion",
];

/** Devuelve los permisos RBAC alternativos que habilitan una vista (basta uno). */
export function permisosRequeridosPorVista(vista: VistaApp): readonly string[] {
  return PERMISOS_POR_VISTA[vista];
}

/** Valida la vista contra los módulos activos y, si se provee, contra permisos RBAC. */
export function esVistaPermitida(
  vista: VistaApp,
  moduloActivo?: ((clave: ModuloNavegacion) => boolean) | undefined,
  puede?: ((permiso: string) => boolean) | undefined,
): boolean {
  const requerido = moduloRequeridoPorVista(vista);
  if (requerido !== null && moduloActivo !== undefined && !moduloActivo(requerido)) {
    return false;
  }
  if (puede !== undefined) {
    const permisos = PERMISOS_POR_VISTA[vista];
    if (permisos.length > 0 && !permisos.some((permiso) => puede(permiso))) {
      return false;
    }
  }
  return true;
}

/** Devuelve la primera vista habilitada según módulos activos y permisos RBAC, o `null`. */
export function primeraVistaPermitida(
  moduloActivo?: ((clave: ModuloNavegacion) => boolean) | undefined,
  puede?: ((permiso: string) => boolean) | undefined,
): VistaApp | null {
  for (const candidata of ORDEN_VISTAS_FALLBACK) {
    if (esVistaPermitida(candidata, moduloActivo, puede)) {
      return candidata;
    }
  }
  return null;
}

/** Lee la vista del hash y cae a la primera vista permitida (preferentemente `pos`). */
export function leerVistaDesdeHash(
  moduloActivo?: ((clave: ModuloNavegacion) => boolean) | undefined,
  puede?: ((permiso: string) => boolean) | undefined,
): VistaApp {
  if (typeof window === "undefined") return "pos";
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0] ?? "";
  if (RUTAS_VALIDAS.has(raw as VistaApp)) {
    const candidata = raw as VistaApp;
    if (esVistaPermitida(candidata, moduloActivo, puede)) {
      return candidata;
    }
  }
  return primeraVistaPermitida(moduloActivo, puede) ?? "pos";
}

export function escribirVistaEnHash(vista: VistaApp): void {
  if (typeof window === "undefined") return;
  const destino = `#/${vista}`;
  if (window.location.hash !== destino) {
    window.location.hash = destino;
  }
}

export const TITULOS_VISTA: Record<VistaApp, string> = {
  pos: "Vender",
  ventas: "Ventas",
  caja: "Caja",
  clientes: "Clientes",
  presupuestos: "Presupuestos",
  productos: "Productos",
  compras: "Compras",
  reportes: "Reportes",
  etiquetas: "Etiquetas",
  facturacion: "Facturación",
  configuracion: "Configuración",
};

/** Evento global emitido tras mutar datos operativos para refrescar paneles y alertas. */
export const EVENTO_DATOS_ACTUALIZADOS = "mostrador:datos-actualizados";

/** Detalle opcional del evento de datos actualizados para filtrar el emisor. */
export interface DetalleDatosActualizados {
  origen?: string;
}

/** Notifica al resto de la interfaz que hubo un cambio de datos persistidos. */
export function emitirDatosActualizados(origen?: string): void {
  if (typeof window === "undefined") return;
  const detail: DetalleDatosActualizados = origen ? { origen } : {};
  window.dispatchEvent(new CustomEvent<DetalleDatosActualizados>(EVENTO_DATOS_ACTUALIZADOS, { detail }));
}

export const EVENTO_SELECCIONAR_ENTIDAD = "mostrador:seleccionar-entidad";
export const EVENTO_APLICAR_FILTRO = "mostrador:aplicar-filtro";
export const EVENTO_ABRIR_TAB_CONFIG = "mostrador:abrir-tab-config";

export type TabConfigDestino =
  | "comercio"
  | "modulos"
  | "sku"
  | "impresora"
  | "cobros"
  | "respaldos"
  | "usuarios"
  | "actualizaciones"
  | "avanzado";

export type TipoEntidadDeepLink = "producto" | "cliente" | "venta" | "presupuesto";

export interface SeleccionEntidadPendiente {
  tipo: TipoEntidadDeepLink;
  id: number;
  texto: string;
}

export interface FiltroPendiente {
  vista: VistaApp;
  termino: string;
}

let seleccionPendiente: SeleccionEntidadPendiente | null = null;
let filtroPendiente: FiltroPendiente | null = null;
let tabConfigPendiente: TabConfigDestino | null = null;

/** Guarda y difunde una solicitud de apertura de entidad (soporta vistas `React.lazy`). */
export function solicitarSeleccionEntidad(entidad: SeleccionEntidadPendiente): void {
  seleccionPendiente = entidad;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<SeleccionEntidadPendiente>(EVENTO_SELECCIONAR_ENTIDAD, { detail: entidad }),
    );
  }
}

/** Consume la entidad pendiente si coincide con el tipo de la vista que acaba de montar. */
export function consumirSeleccionEntidad(
  tipo: TipoEntidadDeepLink,
): SeleccionEntidadPendiente | null {
  if (!seleccionPendiente || seleccionPendiente.tipo !== tipo) return null;
  const encontrada = seleccionPendiente;
  seleccionPendiente = null;
  return encontrada;
}

/** Guarda y difunde un filtro inicial pendiente para una vista (soporta vistas `React.lazy`). */
export function solicitarFiltroVista(vista: VistaApp, termino: string): void {
  const limpio = termino.trim();
  if (!limpio) return;
  const detalle: FiltroPendiente = { vista, termino: limpio };
  filtroPendiente = detalle;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<FiltroPendiente>(EVENTO_APLICAR_FILTRO, { detail: detalle }));
  }
}

/** Consume el filtro pendiente si coincide con la vista indicada. */
export function consumirFiltroPendiente(vista: VistaApp): FiltroPendiente | null {
  if (!filtroPendiente || filtroPendiente.vista !== vista) return null;
  const encontrado = filtroPendiente;
  filtroPendiente = null;
  return encontrado;
}

/** Guarda y difunde una solicitud para abrir una pestaña concreta de Configuración. */
export function solicitarTabConfiguracion(tab: TabConfigDestino): void {
  tabConfigPendiente = tab;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<TabConfigDestino>(EVENTO_ABRIR_TAB_CONFIG, { detail: tab }),
    );
  }
}

/** Consume la pestaña de Configuración pendiente si existe. */
export function consumirTabConfiguracion(): TabConfigDestino | null {
  const encontrada = tabConfigPendiente;
  tabConfigPendiente = null;
  return encontrada;
}

/** Limpia los deep-links pendientes (p. ej. al cerrar sesión o restaurar un respaldo). */
export function limpiarDeepLinksPendientes(): void {
  seleccionPendiente = null;
  filtroPendiente = null;
  tabConfigPendiente = null;
}
