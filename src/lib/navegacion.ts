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

/** Valida la vista contra los módulos activos y permisos del perfil actual. */
export function esVistaPermitida(
  vista: VistaApp,
  moduloActivo?: ((clave: ModuloNavegacion) => boolean) | undefined,
): boolean {
  const requerido = moduloRequeridoPorVista(vista);
  return requerido === null || moduloActivo === undefined || moduloActivo(requerido);
}

/** Lee la vista del hash y cae a `pos` si la ruta es inválida o su módulo está inactivo. */
export function leerVistaDesdeHash(
  moduloActivo?: ((clave: ModuloNavegacion) => boolean) | undefined,
): VistaApp {
  if (typeof window === "undefined") return "pos";
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0] ?? "";
  if (RUTAS_VALIDAS.has(raw as VistaApp)) {
    const candidata = raw as VistaApp;
    return esVistaPermitida(candidata, moduloActivo) ? candidata : "pos";
  }
  return "pos";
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

/** Notifica al resto de la interfaz que hubo un cambio de datos persistidos. */
export function emitirDatosActualizados(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENTO_DATOS_ACTUALIZADOS));
}

export const EVENTO_SELECCIONAR_ENTIDAD = "mostrador:seleccionar-entidad";
export const EVENTO_APLICAR_FILTRO = "mostrador:aplicar-filtro";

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

/** Limpia los deep-links pendientes (p. ej. al cerrar sesión o restaurar un respaldo). */
export function limpiarDeepLinksPendientes(): void {
  seleccionPendiente = null;
  filtroPendiente = null;
}
