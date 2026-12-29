import { useMemo, type FormEvent } from "react";
import { Plus, Shield, Trash2 } from "lucide-react";
import { SeccionCard } from "../ui/SeccionCard";
import type { PermisoInfo, RolDetalle } from "../../lib/seguridad";

export function TabRoles({
  roles,
  catalogo,
  rolSelId,
  rCodigo,
  rNombre,
  rDesc,
  rPermisos,
  guardando = false,
  hayCambiosSinGuardar = false,
  onSeleccionarRol,
  onNuevoRol,
  onChangeCodigo,
  onChangeNombre,
  onChangeDesc,
  onAlternarPermiso,
  onGuardar,
  onPedirEliminar,
}: {
  roles: RolDetalle[];
  catalogo: PermisoInfo[];
  rolSelId: number | null;
  rCodigo: string;
  rNombre: string;
  rDesc: string;
  rPermisos: string[];
  guardando?: boolean | undefined;
  hayCambiosSinGuardar?: boolean | undefined;
  onSeleccionarRol: (rol: RolDetalle) => void;
  onNuevoRol: () => void;
  onChangeCodigo: (v: string) => void;
  onChangeNombre: (v: string) => void;
  onChangeDesc: (v: string) => void;
  onAlternarPermiso: (codigo: string) => void;
  onGuardar: (ev: FormEvent) => void;
  onPedirEliminar: (rol: RolDetalle) => void;
}) {
  const gruposPermisos = useMemo(() => {
    const mapa = new Map<string, PermisoInfo[]>();
    for (const p of catalogo) {
      const actual = mapa.get(p.grupo) ?? [];
      actual.push(p);
      mapa.set(p.grupo, actual);
    }
    return Array.from(mapa.entries());
  }, [catalogo]);

  const rolActual = roles.find((r) => r.id === rolSelId) ?? null;

  return (
    <div className="config-rail-layout">
      <aside className="config-rail-nav" aria-label="Roles disponibles">
        {roles.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`config-rail-item ${rolSelId === r.id ? "activo" : ""}`}
            aria-pressed={rolSelId === r.id}
            disabled={guardando}
            onClick={() => onSeleccionarRol(r)}
          >
            <Shield size={14} aria-hidden="true" />
            <span>
              {r.nombre} ({r.permisos.length})
            </span>
          </button>
        ))}
        <button type="button" className="btn btn-sm" disabled={guardando} onClick={onNuevoRol}>
          <Plus size={14} aria-hidden="true" />
          <span>Nuevo rol</span>
        </button>
      </aside>

      <div className="config-rail-contenido">
        <SeccionCard
          titulo={rolActual ? `Rol: ${rolActual.nombre}` : "Nuevo rol personalizado"}
          subtitulo={
            rolActual?.sistema
              ? "Rol del sistema: el código interno está protegido, pero podés ajustar sus permisos."
              : "Definí identidad y permisos operativos del rol."
          }
          acciones={
            rolActual && !rolActual.sistema ? (
              <button
                type="button"
                className="btn btn-peligro btn-sm"
                disabled={guardando}
                onClick={() => onPedirEliminar(rolActual)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Eliminar rol</span>
              </button>
            ) : undefined
          }
        >
          <form onSubmit={onGuardar} className="form-stack">
            <div className="form-grid-2">
              <div className="campo">
                <label htmlFor="r-codigo">Código interno</label>
                <input
                  id="r-codigo"
                  type="text"
                  className="mono"
                  spellCheck={false}
                  value={rCodigo}
                  disabled={guardando || Boolean(rolActual?.sistema)}
                  onChange={(e) => onChangeCodigo(e.target.value)}
                  placeholder="encargado_turno"
                  required
                />
              </div>
              <div className="campo">
                <label htmlFor="r-nombre">Nombre visible</label>
                <input
                  id="r-nombre"
                  type="text"
                  disabled={guardando}
                  value={rNombre}
                  onChange={(e) => onChangeNombre(e.target.value)}
                  placeholder="Encargado de turno"
                  required
                />
              </div>
            </div>

            <div className="campo">
              <label htmlFor="r-desc">Descripción</label>
              <input
                id="r-desc"
                type="text"
                disabled={guardando}
                value={rDesc}
                onChange={(e) => onChangeDesc(e.target.value)}
                placeholder="Alcance operativo del rol"
              />
            </div>

            <div className="form-grid-2 grid-stretch">
              {gruposPermisos.map(([grupo, lista]) => (
                <fieldset key={grupo} className="grupo-permisos">
                  <legend>{grupo}</legend>
                  {lista.map((p) => (
                    <label key={p.codigo} className="check-inline">
                      <input
                        type="checkbox"
                        disabled={guardando}
                        checked={rPermisos.includes(p.codigo)}
                        onChange={() => onAlternarPermiso(p.codigo)}
                      />
                      <span>
                        <strong>{p.nombre}</strong>
                        <small>{p.descripcion}</small>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>

            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario" disabled={guardando}>
                {guardando
                  ? "Guardando…"
                  : rolSelId
                    ? "Guardar permisos del rol"
                    : "Crear rol"}
              </button>
              {hayCambiosSinGuardar && !guardando && (
                <span className="texto-suave">Tenés cambios sin guardar en este rol.</span>
              )}
            </div>
          </form>
        </SeccionCard>
      </div>
    </div>
  );
}
