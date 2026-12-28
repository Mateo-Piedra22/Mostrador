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

export function leerVistaDesdeHash(): VistaApp {
  if (typeof window === "undefined") return "pos";
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0] ?? "";
  if (RUTAS_VALIDAS.has(raw as VistaApp)) {
    return raw as VistaApp;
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
