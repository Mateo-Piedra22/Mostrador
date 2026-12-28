import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { extraerMensajeError } from "../../lib/ipc";
import { iniciarSesion, type ContextoSesion } from "../../lib/seguridad";
import { validarPin } from "../../lib/validacion";
import { useModalAccesible } from "./useModalAccesible";

interface Props {
  abierto: boolean;
  usuarioNombre: string;
  mensajeMotivo: string;
  onReautenticado: (sesion: ContextoSesion) => void;
  onIrALogin: () => void;
}

/**
 * Modal de re-autenticación rápida por PIN cuando la sesión expira en medio de una venta,
 * conservando el estado montado de la vista (p. ej. carrito abierto en el POS).
 */
export function ModalReautenticacion({
  abierto,
  usuarioNombre,
  mensajeMotivo,
  onReautenticado,
  onIrALogin,
}: Props) {
  const refDialog = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  const idPin = useId();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);

  useEffect(() => {
    const dlg = refDialog.current;
    if (!dlg) return;
    if (abierto && !dlg.open) {
      setPin("");
      setError(null);
      dlg.showModal();
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
  }, [abierto]);

  useEffect(() => {
    const dlg = refDialog.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto,
    contenedor: refDialog,
    focoInicial: 'input[type="password"]',
  });

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!validarPin(pin)) {
      setError("Ingresá un PIN numérico de 4 a 12 dígitos.");
      return;
    }
    setVerificando(true);
    try {
      const res = await iniciarSesion(usuarioNombre, pin);
      setPin("");
      onReautenticado(res.sesion);
    } catch (err) {
      setError(extraerMensajeError(err, "PIN incorrecto. Volvé a intentarlo."));
    } finally {
      setVerificando(false);
    }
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
      }}
    >
      <div className="modal-head">
        <h2 id={idTitulo}>Tu sesión venció</h2>
      </div>
      <form onSubmit={(e) => void manejarSubmit(e)} noValidate>
        <div className="modal-body form-stack">
          <p className="texto-suave">
            {mensajeMotivo || "Volvé a ingresar tu PIN para continuar sin perder el trabajo actual."}{" "}
            Usuario: <strong>{usuarioNombre}</strong>.
          </p>
          {error && (
            <div className="alerta err" role="alert">
              <span>{error}</span>
            </div>
          )}
          <div className="campo">
            <label htmlFor={idPin}>PIN de acceso</label>
            <input
              id={idPin}
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              minLength={4}
              maxLength={12}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4 a 12 dígitos"
              required
            />
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onIrALogin} disabled={verificando}>
            Cambiar de usuario
          </button>
          <button type="submit" className="btn btn-primario" disabled={verificando}>
            <Lock size={16} aria-hidden="true" />
            <span>{verificando ? "Verificando…" : "Continuar"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
