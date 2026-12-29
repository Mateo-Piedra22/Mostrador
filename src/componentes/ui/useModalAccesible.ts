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

/** Indica si hay alguna capa modal o popover registrada actualmente en la pila. */
export function hayCapaModalAbierta(): boolean {
  return pilaCapas.length > 0;
}

function esDeshabilitado(el: HTMLElement): boolean {
  if ("disabled" in el && Boolean((el as HTMLButtonElement).disabled)) return true;
  const fieldset = el.closest("fieldset[disabled]");
  if (fieldset) {
    const legend = Array.from(fieldset.children).find((h) => h.tagName === "LEGEND");
    if (!legend || !legend.contains(el)) return true;
  }
  return false;
}

function esOcultoEnDetails(el: HTMLElement): boolean {
  let detalle = el.parentElement?.closest("details") ?? null;
  while (detalle) {
    if (!detalle.open) {
      const summary = Array.from(detalle.children).find((h) => h.tagName === "SUMMARY");
      if (!summary || !summary.contains(el)) return true;
    }
    detalle = detalle.parentElement?.closest("details") ?? null;
  }
  return false;
}

function esElementoOculto(el: HTMLElement, limite?: HTMLElement | null): boolean {
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
  if (el.closest("[hidden]")) return true;
  if (esOcultoEnDetails(el)) return true;

  const dialogo = el.closest("dialog");
  if (dialogo && !dialogo.open) return true;

  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const estilo = window.getComputedStyle(el);
    if (
      estilo.display === "none" ||
      estilo.visibility === "hidden" ||
      estilo.visibility === "collapse"
    ) {
      return true;
    }
    // `display: none` no se hereda; recorremos ancestros sin depender de `offsetParent` (rompe `fixed`/jsdom).
    let ancestro: HTMLElement | null = el.parentElement;
    while (ancestro && ancestro !== limite && ancestro !== document.documentElement) {
      if (ancestro.hidden || ancestro.getAttribute("aria-hidden") === "true") return true;
      if (window.getComputedStyle(ancestro).display === "none") return true;
      ancestro = ancestro.parentElement;
    }
  }
  return false;
}

function elementosEnfocables(contenedor: HTMLElement): HTMLElement[] {
  return Array.from(contenedor.querySelectorAll<HTMLElement>(SELECTOR_INTERACTIVO)).filter(
    (el) => el.tabIndex >= 0 && !esDeshabilitado(el) && !esElementoOculto(el, contenedor),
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

    const candidato = focoInicial ? nodo.querySelector<HTMLElement>(focoInicial) : null;
    const destino =
      (candidato && !esDeshabilitado(candidato) && !esElementoOculto(candidato, nodo)
        ? candidato
        : null) ??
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
      if (
        anterior &&
        anterior.isConnected &&
        !anterior.closest("dialog:not([open])") &&
        !esDeshabilitado(anterior) &&
        !esElementoOculto(anterior, document.body)
      ) {
        anterior.focus();
      }
    };
  }, [abierto, contenedor, focoInicial, noModal]);
}
