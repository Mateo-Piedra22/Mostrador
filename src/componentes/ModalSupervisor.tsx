import { useEffect, useRef, useState, type FormEvent } from "react";
import { ShieldCheck, X } from "lucide-react";
import { autorizarSupervisor, type AutorizacionSupervisor } from "../lib/seguridad";
import { validarPin } from "../lib/validacion";

interface Props {
  abierto: boolean;
  permiso: string;
  titulo?: string;
  descripcion?: string;
  onAutorizado: (auth: AutorizacionSupervisor) => void;
  onCerrar: () => void;
}

/** Diálogo modal nativo para autorizar acciones sensibles con PIN de supervisor sin cerrar sesión. */
export function ModalSupervisor({
  abierto,
  permiso,
  titulo = "Autorización de supervisor",
  descripcion = "Ingresá el PIN de un supervisor o administrador para continuar sin cambiar de sesión.",
  onAutorizado,
  onCerrar,
}: Props) {
  const refDialog = useRef<HTMLDialogElement>(null);
  const [pin, setPin] = useState("");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);

  useEffect(() => {
    const dlg = refDialog.current;
    if (!dlg) return;
    if (abierto && !dlg.open) {
      setPin("");
      setMotivo("");
      setError(null);
      dlg.showModal();
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
  }, [abierto]);

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!validarPin(pin)) {
      setError("El PIN debe tener entre 4 y 12 dígitos.");
      return;
    }
    setVerificando(true);
    try {
      const res = await autorizarSupervisor(null, pin, permiso, motivo);
      setPin("");
      onAutorizado(res);
    } catch (err) {
      const msg =
        err && typeof err === "object" && "mensaje" in err
          ? String((err as { mensaje: unknown }).mensaje)
          : "Autorización denegada.";
      setError(msg);
    } finally {
      setVerificando(false);
    }
  }

  return (
    <dialog
      ref={refDialog}
      className="modal"
      aria-labelledby="titulo-modal-supervisor"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
    >
      <div className="modal-head">
        <h2 id="titulo-modal-supervisor">{titulo}</h2>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Cerrar autorización"
          onClick={onCerrar}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(e) => void manejarSubmit(e)} noValidate>
        <div className="modal-body form-stack">
          <p className="texto-suave">
            {descripcion} Permiso requerido: <span className="mono">{permiso}</span>.
          </p>
          {error && (
            <div className="alerta err" role="alert">
              <span>{error}</span>
            </div>
          )}
          <div className="campo">
            <label htmlFor="sup-pin">PIN de supervisor</label>
            <input
              id="sup-pin"
              type="password"
              inputMode="numeric"
              minLength={4}
              maxLength={12}
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4 a 12 dígitos"
              required
            />
          </div>
          <div className="campo">
            <label htmlFor="sup-motivo">Motivo (opcional, queda auditado)</label>
            <input
              id="sup-motivo"
              type="text"
              maxLength={120}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej.: descuento especial aprobado"
            />
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onCerrar} disabled={verificando}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primario" disabled={verificando}>
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{verificando ? "Verificando…" : "Autorizar"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
