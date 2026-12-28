import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ShieldCheck, X } from "lucide-react";
import { extraerMensajeError } from "../lib/ipc";
import {
  autorizarSupervisor,
  listarSupervisoresAutorizacion,
  type AutorizacionSupervisor,
  type SupervisorDisponible,
} from "../lib/seguridad";
import { validarPin } from "../lib/validacion";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { useModalAccesible } from "./ui/useModalAccesible";

interface Props {
  abierto: boolean;
  permiso: string;
  titulo?: string;
  descripcion?: string;
  onAutorizado: (auth: AutorizacionSupervisor) => void;
  onCerrar: () => void;
}

/**
 * Diálogo modal nativo para autorizar acciones sensibles con PIN de supervisor
 * sin cerrar sesión, emitiendo un `token_autorizacion` de un solo uso.
 */
export function ModalSupervisor({
  abierto,
  permiso,
  titulo = "Autorización de supervisor",
  descripcion = "Seleccioná un supervisor o administrador e ingresá su PIN para continuar sin cambiar de sesión.",
  onAutorizado,
  onCerrar,
}: Props) {
  const refDialog = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  const idSupervisor = useId();
  const idPin = useId();
  const idMotivo = useId();
  const [supervisores, setSupervisores] = useState<SupervisorDisponible[]>([]);
  const [usuarioSupervisor, setUsuarioSupervisor] = useState("");
  const [cargandoSup, setCargandoSup] = useState(false);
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
      setCargandoSup(true);
      dlg.showModal();
      let activo = true;
      void listarSupervisoresAutorizacion(permiso)
        .then((lista) => {
          if (!activo) return;
          setSupervisores(lista);
          setUsuarioSupervisor(lista[0]?.nombre ?? "");
          if (lista.length === 0) {
            setError("No hay supervisores con PIN configurado para otorgar este permiso.");
          }
        })
        .catch((err) => {
          if (!activo) return;
          setSupervisores([]);
          setUsuarioSupervisor("");
          setError(extraerMensajeError(err, "No se pudo consultar la lista de supervisores."));
        })
        .finally(() => {
          if (activo) setCargandoSup(false);
        });
      return () => {
        activo = false;
      };
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
    return undefined;
  }, [abierto, permiso]);

  useEffect(() => {
    const dlg = refDialog.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto,
    contenedor: refDialog,
    focoInicial: `#${CSS.escape(idPin)}`,
    alEscape: verificando ? undefined : onCerrar,
  });

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!usuarioSupervisor.trim()) {
      setError("Seleccioná el usuario supervisor que autoriza la operación.");
      return;
    }
    if (!validarPin(pin)) {
      setError("El PIN debe tener entre 4 y 12 dígitos.");
      return;
    }
    setVerificando(true);
    try {
      const res = await autorizarSupervisor(usuarioSupervisor.trim(), pin, permiso, motivo.trim());
      setPin("");
      onAutorizado(res);
    } catch (err) {
      setError(extraerMensajeError(err, "Autorización denegada."));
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
        if (!verificando) onCerrar();
      }}
    >
      <div className="modal-head">
        <h2 id={idTitulo}>{titulo}</h2>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Cerrar autorización"
          onClick={onCerrar}
          disabled={verificando}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(e) => void manejarSubmit(e)} noValidate>
        <div className="modal-body form-stack">
          <p className="texto-suave">
            {descripcion} Permiso requerido: <span className="mono">{permiso}</span>.
          </p>
          {error && <AvisoEnLinea tono="err">{error}</AvisoEnLinea>}
          <div className="campo">
            <label htmlFor={idSupervisor}>Supervisor</label>
            {supervisores.length > 0 ? (
              <select
                id={idSupervisor}
                value={usuarioSupervisor}
                onChange={(e) => setUsuarioSupervisor(e.target.value)}
                disabled={cargandoSup || verificando}
                required
              >
                {supervisores.map((s) => (
                  <option key={s.id} value={s.nombre}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={idSupervisor}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={usuarioSupervisor}
                onChange={(e) => setUsuarioSupervisor(e.target.value)}
                placeholder={cargandoSup ? "Cargando…" : "Usuario supervisor"}
                disabled={cargandoSup || verificando}
                required
              />
            )}
          </div>
          <div className="campo">
            <label htmlFor={idPin}>PIN de supervisor</label>
            <input
              id={idPin}
              type="password"
              inputMode="numeric"
              minLength={4}
              maxLength={12}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4 a 12 dígitos"
              required
            />
          </div>
          <div className="campo">
            <label htmlFor={idMotivo}>Motivo (opcional, queda auditado)</label>
            <input
              id={idMotivo}
              type="text"
              maxLength={120}
              autoComplete="off"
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
          <button
            type="submit"
            className="btn btn-primario"
            disabled={verificando || cargandoSup}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{verificando ? "Verificando…" : "Autorizar"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
