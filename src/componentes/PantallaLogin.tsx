import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { LogoMostrador } from "./LogoMostrador";
import {
  iniciarSesion,
  listarUsuariosLogin,
  type ContextoSesion,
  type UsuarioLogin,
} from "../lib/seguridad";
import { validarPin } from "../lib/validacion";

interface Props {
  onExito: (sesion: ContextoSesion) => void;
}

/** Pantalla de acceso local por usuario y PIN (Argon2id + bloqueo por intentos). */
export function PantallaLogin({ onExito }: Props) {
  const [usuarios, setUsuarios] = useState<UsuarioLogin[]>([]);
  const [usuario, setUsuario] = useState("");
  const [pin, setPin] = useState("");
  const [mostrarPin, setMostrarPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let activo = true;
    void listarUsuariosLogin()
      .then((lista) => {
        if (!activo) return;
        setUsuarios(lista);
        if (lista[0]) {
          setUsuario(lista[0].nombre);
        }
      })
      .catch(() => {
        if (activo) setError("No se pudo cargar la lista de usuarios.");
      });
    return () => {
      activo = false;
    };
  }, []);

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!usuario.trim()) {
      setError("Seleccioná o ingresá tu usuario.");
      return;
    }
    if (!validarPin(pin)) {
      setError("El PIN debe contener entre 4 y 12 dígitos numéricos.");
      return;
    }
    setEnviando(true);
    try {
      const res = await iniciarSesion(usuario, pin);
      setPin("");
      onExito(res.sesion);
    } catch (err) {
      const msg =
        err && typeof err === "object" && "mensaje" in err
          ? String((err as { mensaje: unknown }).mensaje)
          : "Usuario o PIN incorrectos.";
      setError(msg);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="login-wrap" aria-label="Ingreso a Mostrador">
      <section className="card login-card">
        <div className="login-brand">
          <LogoMostrador size={44} />
          <div>
            <h1>Mostrador</h1>
            <p>ArgenPOS Lite · Acceso local protegido</p>
          </div>
        </div>

        {error && (
          <div className="alerta err" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void manejarSubmit(e)} className="form-stack" noValidate>
          <div className="campo">
            <label htmlFor="login-usuario">Usuario</label>
            {usuarios.length > 0 ? (
              <select
                id="login-usuario"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                required
              >
                {usuarios.map((u) => (
                  <option key={u.id} value={u.nombre}>
                    {u.nombre}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="login-usuario"
                type="text"
                autoComplete="username"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                required
              />
            )}
          </div>

          <div className="campo">
            <label htmlFor="login-pin">PIN de acceso</label>
            <div className="input-con-boton">
              <input
                id="login-pin"
                type={mostrarPin ? "text" : "password"}
                inputMode="numeric"
                autoComplete="current-password"
                minLength={4}
                maxLength={12}
                placeholder="4 a 12 dígitos"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={mostrarPin}
                aria-label={mostrarPin ? "Ocultar PIN" : "Mostrar PIN"}
                onClick={() => setMostrarPin(!mostrarPin)}
              >
                {mostrarPin ? (
                  <EyeOff size={16} aria-hidden="true" />
                ) : (
                  <Eye size={16} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <button type="submit" className="btn btn-primario" disabled={enviando}>
            <Lock size={16} aria-hidden="true" />
            <span>{enviando ? "Verificando…" : "Ingresar"}</span>
          </button>
        </form>
      </section>
    </main>
  );
}
