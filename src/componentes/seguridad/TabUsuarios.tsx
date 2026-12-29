import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { Drawer } from "../ui/Drawer";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import { parsearEnteroNoNegativo } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { guardarUsuario, type RolDetalle, type UsuarioResumen } from "../../lib/seguridad";
import { enEntornoTauri } from "../../lib/tauri";

export function TabUsuarios({
  usuarios,
  roles,
  onRecargar,
  onAviso,
}: {
  usuarios: UsuarioResumen[];
  roles: RolDetalle[];
  onRecargar: () => Promise<void>;
  onAviso: (aviso: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [uId, setUId] = useState<number | null>(null);
  const [uNombre, setUNombre] = useState("");
  const [uRolId, setURolId] = useState<number>(roles[0]?.id ?? 1);
  const [uPin, setUPin] = useState("");
  const [uActivo, setUActivo] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [errorDrawer, setErrorDrawer] = useState<string | null>(null);

  function abrirNuevo() {
    setUId(null);
    setUNombre("");
    setURolId(roles[0]?.id ?? 1);
    setUPin("");
    setUActivo(true);
    setErrorDrawer(null);
    setAbierto(true);
  }

  function abrirEditar(u: UsuarioResumen) {
    setUId(u.id);
    setUNombre(u.nombre);
    setURolId(u.rol_id);
    setUPin("");
    setUActivo(u.activo);
    setErrorDrawer(null);
    setAbierto(true);
  }

  function cerrarDrawer() {
    if (guardando) return;
    setErrorDrawer(null);
    setAbierto(false);
  }

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    if (guardando) return;
    const nombreLimpio = uNombre.trim();
    const pinLimpio = uPin.trim();
    if (!nombreLimpio) {
      setErrorDrawer("Ingresá el nombre del usuario.");
      return;
    }
    if (pinLimpio && !/^\d{4,12}$/.test(pinLimpio)) {
      setErrorDrawer("El PIN debe contener entre 4 y 12 dígitos numéricos.");
      return;
    }
    if (!enEntornoTauri()) {
      setErrorDrawer("El alta y edición de usuarios requiere aplicación de escritorio.");
      return;
    }
    setErrorDrawer(null);
    setGuardando(true);
    try {
      await guardarUsuario({
        id: uId,
        nombre: nombreLimpio,
        rol_id: uRolId,
        pin: pinLimpio ? pinLimpio : null,
        activo: uActivo,
      });
      setAbierto(false);
      await onRecargar();
      onAviso({ tipo: "ok", texto: "Usuario guardado correctamente." });
    } catch (err) {
      setErrorDrawer(extraerMensajeError(err, "Error al guardar usuario."));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <SeccionCard
      titulo={`Usuarios (${usuarios.length})`}
      acciones={
        <button type="button" className="btn btn-primario btn-sm" onClick={abrirNuevo}>
          <Plus size={14} aria-hidden="true" />
          <span>Nuevo usuario</span>
        </button>
      }
    >
      <TablaDatos
        ariaLabel="Lista de usuarios"
        filas={usuarios}
        obtenerClave={(u) => u.id}
        vacio="Sin usuarios cargados."
        columnas={[
          { clave: "nombre", titulo: "Usuario", render: (u) => <strong>{u.nombre}</strong> },
          { clave: "rol", titulo: "Rol", render: (u) => u.rol_nombre },
          {
            clave: "pin",
            titulo: "PIN",
            tipo: "estado",
            render: (u) => (
              <BadgeEstado tono={u.tiene_pin ? "ok" : "warn"}>
                {u.tiene_pin ? "PIN activo" : "Sin PIN"}
              </BadgeEstado>
            ),
          },
          {
            clave: "estado",
            titulo: "Estado",
            tipo: "estado",
            render: (u) => (
              <BadgeEstado tono={u.activo ? "ok" : "neutro"}>
                {u.activo ? "Activo" : "Inactivo"}
              </BadgeEstado>
            ),
          },
          {
            clave: "accion",
            titulo: "Acción",
            tipo: "acciones",
            render: (u) => (
              <button type="button" className="btn btn-sm" onClick={() => abrirEditar(u)}>
                Editar
              </button>
            ),
          },
        ]}
      />

      <Drawer
        abierto={abierto}
        lado="derecha"
        titulo={uId ? "Editar usuario" : "Nuevo usuario"}
        onCerrar={cerrarDrawer}
      >
        <form onSubmit={(e) => void manejarGuardar(e)} className="form-stack" noValidate>
          {errorDrawer && (
            <AvisoEnLinea
              tono="err"
              descartable
              onDescartar={() => setErrorDrawer(null)}
            >
              {errorDrawer}
            </AvisoEnLinea>
          )}
          <div className="campo">
            <label htmlFor="u-nombre">Nombre</label>
            <input
              id="u-nombre"
              type="text"
              maxLength={60}
              disabled={guardando}
              value={uNombre}
              onChange={(e) => {
                setUNombre(e.target.value);
                if (errorDrawer) setErrorDrawer(null);
              }}
              required
              placeholder="Ej.: Lucía"
            />
          </div>
          <div className="campo">
            <label htmlFor="u-rol">Rol</label>
            <select
              id="u-rol"
              disabled={guardando}
              value={uRolId}
              onChange={(e) => setURolId(parsearEnteroNoNegativo(e.target.value) ?? 1)}
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="u-pin">
              {uId ? "Nuevo PIN (vacío = conservar)" : "PIN (4–12 dígitos)"}
            </label>
            <input
              id="u-pin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              minLength={4}
              maxLength={12}
              disabled={guardando}
              value={uPin}
              onChange={(e) => {
                setUPin(e.target.value);
                if (errorDrawer) setErrorDrawer(null);
              }}
              placeholder="••••"
            />
          </div>
          <label className="check-inline">
            <input
              type="checkbox"
              disabled={guardando}
              checked={uActivo}
              onChange={(e) => setUActivo(e.target.checked)}
            />
            <span>Usuario activo</span>
          </label>
          <div className="drawer-footer">
            <button
              type="button"
              className="btn"
              disabled={guardando}
              onClick={cerrarDrawer}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primario" disabled={guardando}>
              {guardando ? "Guardando…" : uId ? "Actualizar usuario" : "Agregar usuario"}
            </button>
          </div>
        </form>
      </Drawer>
    </SeccionCard>
  );
}
