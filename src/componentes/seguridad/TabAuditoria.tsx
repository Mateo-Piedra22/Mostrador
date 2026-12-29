import { type FormEvent } from "react";
import { Search } from "lucide-react";
import { FiltrosColapsables, type FiltroActivoResumen } from "../ui/FiltrosBar";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import type { EntradaAuditoria } from "../../lib/seguridad";

export function TabAuditoria({
  auditoria,
  filtroAccion,
  filtroUsuario,
  onChangeAccion,
  onChangeUsuario,
  onFiltrar,
  onLimpiar,
}: {
  auditoria: EntradaAuditoria[];
  filtroAccion: string;
  filtroUsuario: string;
  onChangeAccion: (v: string) => void;
  onChangeUsuario: (v: string) => void;
  onFiltrar: (ev: FormEvent) => void;
  onLimpiar: () => void;
}) {
  const filtrosActivos: FiltroActivoResumen[] = [];
  if (filtroAccion.trim()) {
    filtrosActivos.push({
      clave: "accion",
      etiqueta: `Acción: ${filtroAccion.trim()}`,
      onQuitar: () => onChangeAccion(""),
    });
  }
  if (filtroUsuario.trim()) {
    filtrosActivos.push({
      clave: "usuario",
      etiqueta: `Usuario: ${filtroUsuario.trim()}`,
      onQuitar: () => onChangeUsuario(""),
    });
  }

  return (
    <SeccionCard titulo="Registro de auditoría">
      <form onSubmit={onFiltrar} className="form-stack">
        <FiltrosColapsables
          ariaLabel="Filtros de auditoría"
          claveStorage="mostrador_filtros_auditoria"
          filtrosActivos={filtrosActivos}
          onLimpiarTodo={onLimpiar}
          buscador={
            <input
              type="search"
              className="campo-grow"
              placeholder="Filtrar por usuario…"
              aria-label="Filtrar por usuario"
              value={filtroUsuario}
              onChange={(e) => onChangeUsuario(e.target.value)}
            />
          }
          accionesDerecha={
            <button type="submit" className="btn btn-primario btn-sm">
              <Search size={14} aria-hidden="true" />
              <span>Filtrar</span>
            </button>
          }
        >
          <div className="campo">
            <label htmlFor="aud-accion">Acción</label>
            <input
              id="aud-accion"
              type="text"
              placeholder="Ej.: login, rol_editar"
              aria-label="Filtrar por acción"
              value={filtroAccion}
              onChange={(e) => onChangeAccion(e.target.value)}
            />
          </div>
        </FiltrosColapsables>
      </form>

      <TablaDatos
        ariaLabel="Tabla de auditoría"
        filas={auditoria}
        obtenerClave={(a) => a.id}
        vacio="Sin registros de auditoría para este filtro."
        columnas={[
          {
            clave: "fecha",
            titulo: "Fecha",
            tipo: "codigo",
            render: (a) => a.fecha,
          },
          { clave: "usuario", titulo: "Usuario", nowrap: true, render: (a) => a.usuario_nombre },
          {
            clave: "rol",
            titulo: "Rol",
            ocultarEnMovil: true,
            nowrap: true,
            render: (a) => a.rol_codigo,
          },
          {
            clave: "accion",
            titulo: "Acción",
            tipo: "codigo",
            render: (a) => a.accion,
          },
          {
            clave: "detalle",
            titulo: "Detalle",
            render: (a) => <span className="detalle-wrap">{a.detalle}</span>,
          },
        ]}
      />
    </SeccionCard>
  );
}
