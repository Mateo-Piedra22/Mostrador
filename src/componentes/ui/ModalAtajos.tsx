/**
 * Guía rápida de atajos de teclado (`?`) del mostrador.
 */

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

const ATAJOS: Array<[string, string]> = [
  ["Ctrl + K", "Abrir búsqueda rápida y navegación"],
  ["Ctrl + L", "Bloquear pantalla"],
  ["?", "Abrir esta guía de atajos"],
  ["F2", "Enfocar buscador de productos en Vender"],
  ["F4", "Seleccionar cliente en Vender"],
  ["F6", "Dejar ticket en espera"],
  ["F8", "Aplicar descuento en Vender"],
  ["F9", "Guardar como presupuesto"],
  ["F10", "Reimprimir último comprobante"],
  ["F12", "Cobrar venta actual"],
];

export function ModalAtajos({
  abierto,
  onCerrar,
}: {
  abierto: boolean;
  onCerrar: () => void;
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
      className="modal"
      aria-labelledby="titulo-modal-atajos"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onCerrar();
      }}
    >
      <div className="modal-head">
        <h2 id="titulo-modal-atajos">Atajos de teclado</h2>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Cerrar atajos" onClick={onCerrar}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="modal-body">
        <div className="form-stack" style={{ gap: 6 }}>
          {ATAJOS.map(([tecla, desc]) => (
            <div
              key={tecla}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                padding: "5px 0",
                borderBottom: "1px solid var(--line)",
              }}
            >
              <span>{desc}</span>
              <kbd>{tecla}</kbd>
            </div>
          ))}
        </div>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn btn-primario btn-sm" onClick={onCerrar}>
          Entendido
        </button>
      </div>
    </dialog>
  );
}
