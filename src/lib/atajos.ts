/**
 * Tabla única de atajos de teclado del mostrador (`P1-13`).
 * La usan la guía visual, la documentación y los manejadores globales.
 */

import { hayCapaModalAbierta } from "../componentes/ui/useModalAccesible";

export type GrupoAtajo = "Globales" | "Vender";

export interface Atajo {
  clave: string;
  etiqueta: string;
  grupo: GrupoAtajo;
  descripcion: string;
}

export const ATAJOS: readonly Atajo[] = [
  {
    clave: "Ctrl+K",
    etiqueta: "Búsqueda rápida",
    grupo: "Globales",
    descripcion: "Abrir paleta de búsqueda y navegación",
  },
  {
    clave: "Ctrl+L",
    etiqueta: "Bloquear pantalla",
    grupo: "Globales",
    descripcion: "Bloquear pantalla y pedir PIN",
  },
  {
    clave: "?",
    etiqueta: "Atajos de teclado",
    grupo: "Globales",
    descripcion: "Abrir esta guía de atajos",
  },
  {
    clave: "Escape",
    etiqueta: "Cerrar",
    grupo: "Globales",
    descripcion: "Cerrar paleta, diálogo o menú activo",
  },
  {
    clave: "F2",
    etiqueta: "Buscar productos",
    grupo: "Vender",
    descripcion: "Enfocar buscador de productos en Vender",
  },
  {
    clave: "F4",
    etiqueta: "Elegir cliente",
    grupo: "Vender",
    descripcion: "Seleccionar cliente en Vender",
  },
  {
    clave: "F6",
    etiqueta: "Ticket en espera",
    grupo: "Vender",
    descripcion: "Dejar ticket en espera",
  },
  {
    clave: "F8",
    etiqueta: "Descuento",
    grupo: "Vender",
    descripcion: "Enfocar descuento global en Vender",
  },
  {
    clave: "F9",
    etiqueta: "Guardar presupuesto",
    grupo: "Vender",
    descripcion: "Guardar como presupuesto",
  },
  {
    clave: "F10",
    etiqueta: "Reimprimir",
    grupo: "Vender",
    descripcion: "Reimprimir último comprobante",
  },
  {
    clave: "F12",
    etiqueta: "Cobrar venta",
    grupo: "Vender",
    descripcion: "Cobrar venta actual",
  },
];

/** Devuelve `true` si hay algún diálogo modal nativo o una capa modal/popover registrada abierta. */
export function esModalActivo(): boolean {
  if (typeof document !== "undefined" && document.querySelector("dialog[open]") !== null) {
    return true;
  }
  return hayCapaModalAbierta();
}

/** Devuelve `true` si el evento se originó en un campo de texto editable. */
export function esCampoTexto(objetivo: EventTarget | null): boolean {
  return (
    objetivo instanceof HTMLElement &&
    (objetivo.tagName === "INPUT" ||
      objetivo.tagName === "TEXTAREA" ||
      objetivo.tagName === "SELECT" ||
      Boolean(objetivo.isContentEditable))
  );
}
