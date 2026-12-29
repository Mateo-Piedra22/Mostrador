import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { useModalAccesible } from "./useModalAccesible";

interface Props {
  abierto: boolean;
  titulo: string;
  descripcion: string;
  etiquetaConfirmar?: string;
  etiquetaCancelar?: string;
  peligroso?: boolean;
  /** Si se define, muestra un campo de motivo antes de confirmar. */
  mostrarMotivo?: boolean;
  motivoObligatorio?: boolean;
  motivoPlaceholder?: string;
  motivoInicial?: string;
  procesando?: boolean;
  /** Contenido adicional opcional dentro del cuerpo del diálogo. */
  children?: ReactNode;
  onConfirmar: (motivo: string) => void | Promise<void>;
  onCancelar: () => void;
}

/** Diálogo nativo `<dialog>` para confirmar acciones destructivas o irreversibles. */
export function DialogoConfirmacion({
  abierto,
  titulo,
  descripcion,
  etiquetaConfirmar = "Confirmar",
  etiquetaCancelar = "Cancelar",
  peligroso = false,
  mostrarMotivo = false,
  motivoObligatorio = false,
  motivoPlaceholder = "Ej.: error de carga",
  motivoInicial = "",
  procesando = false,
  children,
  onConfirmar,
  onCancelar,
}: Props) {
  const refDialog = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  const idMotivo = useId();
  const [motivo, setMotivo] = useState(motivoInicial);
  const [errorMotivo, setErrorMotivo] = useState<string | null>(null);

  useEffect(() => {
    const dlg = refDialog.current;
    if (!dlg) return;
    if (abierto && !dlg.open) {
      setMotivo(motivoInicial);
      setErrorMotivo(null);
      dlg.showModal();
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
  }, [abierto, motivoInicial]);

  useEffect(() => {
    const dlg = refDialog.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  const cerrarConEscape = useCallback(() => {
    if (!procesando) onCancelar();
  }, [procesando, onCancelar]);

  useModalAccesible({
    abierto,
    contenedor: refDialog,
    focoInicial: mostrarMotivo
      ? "[data-motivo-input]"
      : children
        ? "[data-campo-dialogo]"
        : ".modal-foot button:first-child",
    alEscape: cerrarConEscape,
  });

  function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    const limpio = motivo.trim();
    if (mostrarMotivo && motivoObligatorio && !limpio) {
      setErrorMotivo("Ingresá un motivo para continuar.");
      return;
    }
    setErrorMotivo(null);
    void onConfirmar(limpio);
  }

  return (
    <dialog
      ref={refDialog}
      className="modal"
      aria-labelledby={idTitulo}
      onClose={() => {
        if (refDialog.current) {
          refDialog.current.returnValue = "";
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!procesando) onCancelar();
      }}
    >
      <div className="modal-head">
        <h2 id={idTitulo}>{titulo}</h2>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Cerrar diálogo"
          onClick={onCancelar}
          disabled={procesando}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={manejarSubmit} noValidate>
        <div className="modal-body form-stack">
          <p className="texto-suave">{descripcion}</p>
          {children}
          {mostrarMotivo && (
            <div className="campo">
              <label htmlFor={idMotivo}>
                {motivoObligatorio ? "Motivo (obligatorio)" : "Motivo (opcional)"}
              </label>
              <input
                id={idMotivo}
                data-motivo-input="true"
                type="text"
                maxLength={160}
                autoComplete="off"
                value={motivo}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  if (errorMotivo) setErrorMotivo(null);
                }}
                placeholder={motivoPlaceholder}
              />
              {errorMotivo && (
                <div className="alerta err" role="alert">
                  <span>{errorMotivo}</span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button
            type="button"
            className="btn"
            onClick={onCancelar}
            disabled={procesando}
          >
            {etiquetaCancelar}
          </button>
          <button
            type="submit"
            className={`btn ${peligroso ? "btn-peligro" : "btn-primario"}`}
            disabled={procesando}
          >
            {procesando ? "Procesando…" : etiquetaConfirmar}
          </button>
        </div>
      </form>
    </dialog>
  );
}
