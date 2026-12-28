import { useMemo, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { PermisoInfo, RolDetalle } from "../../lib/seguridad";

export function TabRoles({
  roles,
  catalogo,
  rolSelId,
  rCodigo,
  rNombre,
  rDesc,
  rPermisos,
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
    <section className="card form-stack" aria-label="Roles y matriz de permisos">
      <div className="acciones-fila">
        {roles.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`btn btn-sm ${rolSelId === r.id ? "btn-primario" : ""}`}
            onClick={() => onSeleccionarRol(r)}
          >
            {r.nombre} ({r.permisos.length})
          </button>
        ))}
        <button type="button" className="btn btn-sm" onClick={onNuevoRol}>
          <Plus size={14} aria-hidden="true" />
          <span>Nuevo rol</span>
        </button>
      </div>

      <form onSubmit={onGuardar} className="form-stack">
        <div className="form-grid">
          <div className="campo">
            <label htmlFor="r-codigo">Código interno</label>
            <input
              id="r-codigo"
              type="text"
              spellCheck={false}
              value={rCodigo}
              disabled={Boolean(rolActual?.sistema)}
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
            value={rDesc}
            onChange={(e) => onChangeDesc(e.target.value)}
            placeholder="Alcance operativo del rol"
          />
        </div>

        <div className="modulos-grid">
          {gruposPermisos.map(([grupo, lista]) => (
            <fieldset key={grupo} className="grupo-permisos">
              <legend>{grupo}</legend>
              {lista.map((p) => (
                <label key={p.codigo} className="check-inline">
                  <input
                    type="checkbox"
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
          <button type="submit" className="btn btn-primario">
            {rolSelId ? "Guardar permisos del rol" : "Crear rol"}
          </button>
          {rolActual && !rolActual.sistema && (
            <button type="button" className="btn" onClick={() => onPedirEliminar(rolActual)}>
              <Trash2 size={15} aria-hidden="true" />
              <span>Eliminar rol</span>
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
