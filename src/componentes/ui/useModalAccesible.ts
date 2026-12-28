/**
 * Política única de foco, trampa de tabulación y bloqueo de scroll para modales y popovers (`P1-18`).
 */

import { useEffect, useRef, type RefObject } from "react";

const SELECTOR_INTERACTIVO = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

let modalesActivos = 0;
const pilaCapas: symbol[] = [];

/** Libera de forma explícita el bloqueo de scroll y la pila de capas al cerrar sesión. */
export function liberarBloqueoModales(): void {
  modalesActivos = 0;
  pilaCapas.length = 0;
  delete document.documentElement.dataset.modalAbierto;
}

function elementosEnfocables(contenedor: HTMLElement): HTMLElement[] {
  return Array.from(contenedor.querySelectorAll<HTMLElement>(SELECTOR_INTERACTIVO)).filter(
    (el) => el.getAttribute("aria-hidden") !== "true" && el.tabIndex >= 0,
  );
}

export interface OpcionesModalAccesible<T extends HTMLElement> {
  abierto: boolean;
  contenedor: RefObject<T | null>;
  /** Selector CSS del elemento que debe recibir el foco al abrir. */
  focoInicial?: string | undefined;
  /** Manejador de `Escape` para paneles que no son `<dialog>` nativo. */
  alEscape?: (() => void) | undefined;
  /** Popover no modal: participa en la pila de `Escape` sin atrapar Tab ni bloquear scroll global. */
  noModal?: boolean | undefined;
}

/** Aplica scroll lock (solo modales), foco inicial, pila de Escape, trampa de Tab y restauración. */
export function useModalAccesible<T extends HTMLElement = HTMLElement>({
  abierto,
  contenedor,
  focoInicial,
  alEscape,
  noModal = false,
}: OpcionesModalAccesible<T>): void {
  const alEscapeRef = useRef(alEscape);
  alEscapeRef.current = alEscape;

  useEffect(() => {
    if (!abierto) return;
    const nodo = contenedor.current;
    if (!nodo) return;

    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const capaId = Symbol("capa-modal");
    pilaCapas.push(capaId);

    if (noModal) {
      nodo.dataset.modalAbierto = "true";
    } else {
      modalesActivos += 1;
      document.documentElement.dataset.modalAbierto = "1";
    }

    const destino = (focoInicial ? nodo.querySelector<HTMLElement>(focoInicial) : null) ??
      elementosEnfocables(nodo)[0] ??
      nodo;
    destino.focus();

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && alEscapeRef.current) {
        if (pilaCapas[pilaCapas.length - 1] !== capaId) return;
        ev.preventDefault();
        ev.stopPropagation();
        alEscapeRef.current();
        return;
      }
      if (noModal || ev.key !== "Tab") return;
      if (pilaCapas[pilaCapas.length - 1] !== capaId) return;
      const lista = elementosEnfocables(nodo);
      if (lista.length === 0) {
        ev.preventDefault();
        return;
      }
      const primero = lista[0];
      const ultimo = lista[lista.length - 1];
      if (!primero || !ultimo) return;
      const activo = document.activeElement;
      if (ev.shiftKey && (activo === primero || !nodo.contains(activo))) {
        ev.preventDefault();
        ultimo.focus();
      } else if (!ev.shiftKey && (activo === ultimo || !nodo.contains(activo))) {
        ev.preventDefault();
        primero.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const idx = pilaCapas.lastIndexOf(capaId);
      if (idx >= 0) pilaCapas.splice(idx, 1);
      if (noModal) {
        delete nodo.dataset.modalAbierto;
      } else {
        modalesActivos = Math.max(0, modalesActivos - 1);
        if (modalesActivos === 0) {
          delete document.documentElement.dataset.modalAbierto;
        }
      }
      if (anterior?.isConnected) {
        anterior.focus();
      }
    };
  }, [abierto, contenedor, focoInicial, noModal]);
}
