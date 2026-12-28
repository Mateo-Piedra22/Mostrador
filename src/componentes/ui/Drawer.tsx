/**
 * Panel lateral deslizable implementado sobre `<dialog>` nativo (trampa de foco y `Escape`).
 */

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Drawer({
  abierto,
  titulo,
  lado = "izquierda",
  onCerrar,
  children,
}: {
  abierto: boolean;
  titulo: string;
  lado?: "izquierda" | "derecha" | undefined;
  onCerrar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierto && !dlg.open) dlg.showModal();
    if (!abierto && dlg.open) dlg.close();
  }, [abierto]);

  return (
    <dialog
      ref={ref}
      className={`drawer ${lado === "derecha" ? "drawer-derecha" : ""}`}
      aria-label={titulo}
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onCerrar();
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
      <div style={{ padding: 12, overflowY: "auto", maxHeight: "calc(100dvh - 60px)" }}>
        {children}
      </div>
    </dialog>
  );
}
