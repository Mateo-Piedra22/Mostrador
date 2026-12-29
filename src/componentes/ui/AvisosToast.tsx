/**
 * Único contenedor de toasts de la aplicación (`P1-17` / `P2-04`).
 * Se monta una sola vez en `App()` para que los avisos sobrevivan a cualquier cambio de rama.
 * Los colores se resuelven exclusivamente con variables de Sonner mapeadas a `tokens.css`.
 */

import { useEffect, useRef, type CSSProperties } from "react";
import { Toaster } from "sonner";
import { usePerfil } from "../../lib/ContextoPerfil";
import type { ToastPosicionUi } from "../../lib/perfil";

export type PosicionToast = ToastPosicionUi;

function estaPopoverAbierto(nodo: HTMLElement): boolean {
  try {
    return nodo.matches(":popover-open");
  } catch {
    return false;
  }
}

function promoverPopover(nodo: HTMLElement, repromover: boolean): void {
  if (typeof nodo.showPopover !== "function") return;
  try {
    const abierto = estaPopoverAbierto(nodo);
    if (abierto && repromover && typeof nodo.hidePopover === "function") {
      nodo.hidePopover();
    }
    if (!estaPopoverAbierto(nodo)) {
      nodo.showPopover();
    }
  } catch {
    // Fallback silencioso para entornos sin Top Layer real (p. ej. jsdom).
  }
}

function mutacionAbrioDialogo(mutaciones: MutationRecord[], propio: HTMLElement): boolean {
  for (const m of mutaciones) {
    if (propio.contains(m.target)) continue;
    if (
      m.type === "attributes" &&
      m.attributeName === "open" &&
      m.target instanceof HTMLDialogElement &&
      m.target.open
    ) {
      return true;
    }
    if (m.type === "childList") {
      for (const agregado of Array.from(m.addedNodes)) {
        if (!(agregado instanceof Element)) continue;
        if (agregado instanceof HTMLDialogElement && agregado.open) return true;
        if (agregado.querySelector("dialog[open]") !== null) return true;
      }
    }
  }
  return false;
}

const VARIABLES_SONNER = {
  "--normal-bg": "var(--surface)",
  "--normal-text": "var(--ink)",
  "--normal-border": "var(--line-strong)",
  "--normal-bg-hover": "var(--surface-hover)",
  "--normal-border-hover": "var(--accent)",
  "--success-bg": "var(--ok-soft)",
  "--success-text": "var(--ok-text)",
  "--success-border": "var(--ok)",
  "--info-bg": "var(--accent-soft)",
  "--info-text": "var(--accent-text)",
  "--info-border": "var(--accent)",
  "--warning-bg": "var(--warn-soft)",
  "--warning-text": "var(--warn-text)",
  "--warning-border": "var(--warn)",
  "--error-bg": "var(--err-soft)",
  "--error-text": "var(--err-text)",
  "--error-border": "var(--err)",
  "--border-radius": "var(--radius-md)",
  "--width": "min(380px, calc(100vw - 32px))",
} as CSSProperties;

export function AvisosToast() {
  const { temaEfectivo, preferenciasUi } = usePerfil();
  const posicion: PosicionToast = preferenciasUi.toast_posicion;
  const esAbajo = posicion.startsWith("bottom-");
  const capaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const nodo = capaRef.current;
    if (!nodo || typeof nodo.showPopover !== "function") return;

    promoverPopover(nodo, false);

    // Re-promueve la capa manual al abrir cualquier `<dialog>` para quedar por encima del Top Layer.
    const observer =
      typeof MutationObserver === "function" && document.body
        ? new MutationObserver((mutaciones) => {
            if (mutacionAbrioDialogo(mutaciones, nodo)) {
              promoverPopover(nodo, true);
            }
          })
        : null;

    observer?.observe(document.body, {
      attributes: true,
      attributeFilter: ["open"],
      childList: true,
      subtree: true,
    });

    return () => {
      observer?.disconnect();
      if (typeof nodo.hidePopover === "function") {
        try {
          if (estaPopoverAbierto(nodo)) nodo.hidePopover();
        } catch {
          // Ignorar si el nodo ya fue desconectado.
        }
      }
    };
  }, []);

  return (
    <div ref={capaRef} className="capa-toasts no-print" popover="manual">
      <Toaster
        position={posicion}
        offset={esAbajo ? "78px" : "60px"}
        visibleToasts={3}
        duration={4500}
        closeButton
        containerAriaLabel="Notificaciones"
        theme={temaEfectivo === "obsidiana" ? "dark" : "light"}
        style={VARIABLES_SONNER}
        toastOptions={{
          classNames: {
            toast: "aviso-toast",
            title: "aviso-toast-titulo",
            description: "aviso-toast-detalle",
            actionButton: "aviso-toast-accion",
            cancelButton: "aviso-toast-cancelar",
            closeButton: "aviso-toast-cerrar",
            icon: "aviso-toast-icono",
            success: "aviso-toast-exito",
            info: "aviso-toast-info",
            warning: "aviso-toast-aviso",
            error: "aviso-toast-error",
          },
        }}
      />
    </div>
  );
}
