/**
 * Único contenedor de toasts de la aplicación (`P1-17` / `P2-04`).
 * Se monta una sola vez en `App()` para que los avisos sobrevivan a cualquier cambio de rama.
 * Los colores se resuelven exclusivamente con variables de Sonner mapeadas a `tokens.css`.
 */

import type { CSSProperties } from "react";
import { Toaster } from "sonner";
import { usePerfil } from "../../lib/ContextoPerfil";
import type { ToastPosicionUi } from "../../lib/perfil";

export type PosicionToast = ToastPosicionUi;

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

  return (
    <Toaster
      position={posicion}
      offset={esAbajo ? "78px" : "60px"}
      visibleToasts={3}
      duration={4500}
      closeButton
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
  );
}
