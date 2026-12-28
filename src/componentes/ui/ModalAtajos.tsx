/**
 * Guía rápida de atajos de teclado (`?`) del mostrador, alimentada por `src/lib/atajos.ts`.
 */

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { ATAJOS, type GrupoAtajo } from "../../lib/atajos";
import { useModalAccesible } from "./useModalAccesible";

const GRUPOS: readonly GrupoAtajo[] = ["Globales", "Vender"];

const FILA = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  padding: "5px 0",
  borderBottom: "1px solid var(--line)",
} as const;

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

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto,
    contenedor: ref,
    focoInicial: ".modal-foot button",
    alEscape: onCerrar,
  });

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
        <div className="form-stack" style={{ gap: 10 }}>
          {GRUPOS.map((grupo) => (
            <div key={grupo} className="form-stack" style={{ gap: 6 }}>
              <div className="sb-grupo-titulo">{grupo}</div>
              {ATAJOS.filter((a) => a.grupo === grupo).map((atajo) => (
                <div key={atajo.clave} style={FILA}>
                  <span>{atajo.descripcion}</span>
                  <kbd>{atajo.clave}</kbd>
                </div>
              ))}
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
