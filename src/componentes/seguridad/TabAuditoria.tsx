import { type FormEvent } from "react";
import { TablaDatos } from "../ui/TablaDatos";
import type { EntradaAuditoria } from "../../lib/seguridad";

export function TabAuditoria({
  auditoria,
  filtroAccion,
  filtroUsuario,
  onChangeAccion,
  onChangeUsuario,
  onFiltrar,
}: {
  auditoria: EntradaAuditoria[];
  filtroAccion: string;
  filtroUsuario: string;
  onChangeAccion: (v: string) => void;
  onChangeUsuario: (v: string) => void;
  onFiltrar: (ev: FormEvent) => void;
}) {
  return (
    <section className="card form-stack" aria-label="Registro de auditoría">
      <form onSubmit={onFiltrar} className="acciones-fila">
        <input
          type="text"
          placeholder="Acción (ej. login, rol_editar)"
          aria-label="Filtrar por acción"
          value={filtroAccion}
          onChange={(e) => onChangeAccion(e.target.value)}
        />
        <input
          type="text"
          placeholder="Usuario"
          aria-label="Filtrar por usuario"
          value={filtroUsuario}
          onChange={(e) => onChangeUsuario(e.target.value)}
        />
        <button type="submit" className="btn btn-sm">
          Filtrar
        </button>
      </form>

      <TablaDatos
        ariaLabel="Tabla de auditoría"
        filas={auditoria}
        obtenerClave={(a) => a.id}
        vacio="Sin registros de auditoría para este filtro."
        columnas={[
          { clave: "fecha", titulo: "Fecha", render: (a) => <span className="mono nowrap">{a.fecha}</span> },
          { clave: "usuario", titulo: "Usuario", render: (a) => a.usuario_nombre },
          { clave: "rol", titulo: "Rol", render: (a) => a.rol_codigo },
          { clave: "accion", titulo: "Acción", render: (a) => <span className="mono">{a.accion}</span> },
          { clave: "detalle", titulo: "Detalle", render: (a) => a.detalle },
        ]}
      />
    </section>
  );
}
