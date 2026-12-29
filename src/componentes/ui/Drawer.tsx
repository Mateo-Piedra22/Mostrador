/**
 * Panel lateral deslizable implementado sobre `<dialog>` nativo (trampa de foco y `Escape`).
 */

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useModalAccesible } from "./useModalAccesible";

export function Drawer({
  abierto,
  titulo,
  lado = "izquierda",
  ancho = "normal",
  onCerrar,
  children,
}: {
  abierto: boolean;
  titulo: string;
  lado?: "izquierda" | "derecha" | undefined;
  ancho?: "normal" | "amplio" | undefined;
  onCerrar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const inicioEnBackdropRef = useRef(false);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierto && !dlg.open) dlg.showModal();
    if (!abierto && dlg.open) dlg.close();
  }, [abierto]);

  useModalAccesible({ abierto, contenedor: ref, alEscape: onCerrar });

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`drawer ${lado === "derecha" ? "drawer-derecha" : ""} ${ancho === "amplio" ? "drawer-amplio" : ""}`}
      aria-label={titulo}
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onMouseDown={(e) => {
        inicioEnBackdropRef.current = e.target === ref.current;
      }}
      onClick={(e) => {
        // Evita cerrar el panel al arrastrar una selección de texto desde adentro hacia el backdrop.
        if (e.target === ref.current && inicioEnBackdropRef.current) onCerrar();
        inicioEnBackdropRef.current = false;
      }}
    >
      <div className="modal-head">
        <h2>{titulo}</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label={`Cerrar ${titulo.toLowerCase()}`}
          onClick={onCerrar}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="drawer-body">{children}</div>
    </dialog>
  );
}
