/**
 * Barra compacta, agrupada y colapsable de filtros sobre listas, POS y reportes.
 * Evita paredes de pills que desbordan: agrupa controles en un panel desplegable
 * opcional (recordable en `localStorage` o preferencias del perfil) y resume solo
 * los filtros activos en una línea.
 */

import { useId, useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import { enEntornoTauri } from "../../lib/ipc";

export interface FiltroActivoResumen {
  clave: string;
  etiqueta: string;
  onQuitar: () => void;
}

export function FiltrosBar({
  ariaLabel = "Filtros",
  children,
}: {
  ariaLabel?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="filtros-bar" role="search" aria-label={ariaLabel}>
      {children}
    </div>
  );
}

/** Envuelve un filtro ancho (p. ej. `DateRangePicker` o `SegmentedControl` de 4 opciones) a fila completa. */
export function FiltrosGrupoAncho({ children }: { children: ReactNode }) {
  return <div className="filtros-campo-ancho">{children}</div>;
}

export interface FiltrosColapsablesProps {
  /** Etiqueta accesible de la región de filtros. */
  ariaLabel?: string | undefined;
  /** Buscador u otros controles siempre visibles en la fila principal. */
  buscador: ReactNode;
  /** Acciones rápidas a la derecha (p. ej. Refrescar, Exportar CSV). */
  accionesDerecha?: ReactNode | undefined;
  /** Controles anchos (p. ej. `SegmentedControl` de 4 opciones o `DateRangePicker`). */
  controlesAnchos?: ReactNode | undefined;
  /** Controles agrupados dentro del panel colapsable. */
  children: ReactNode;
  /** Resumen compacto de filtros activos actualmente aplicados. */
  filtrosActivos?: FiltroActivoResumen[] | undefined;
  /** Acción para limpiar todos los filtros activos de una vez. */
  onLimpiarTodo?: (() => void) | undefined;
  /** Estado inicial si no existe preferencia guardada. Default: `false` (oculto). */
  abiertoPorDefecto?: boolean | undefined;
  /** Clave opcional en `localStorage` para recordar si el panel quedó abierto/cerrado. */
  claveStorage?: string | undefined;
  /** Cantidad máxima de etiquetas activas antes de agrupar en `+N más`. */
  maxEtiquetasVisibles?: number | undefined;
}

function leerAbiertoInicial(claveStorage: string | undefined, defecto: boolean): boolean {
  if (!claveStorage) return defecto;
  try {
    const raw = window.localStorage.getItem(claveStorage);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Sin acceso a storage, usar valor por defecto.
  }
  return defecto;
}

export function FiltrosColapsables({
  ariaLabel = "Filtros",
  buscador,
  accionesDerecha,
  controlesAnchos,
  children,
  filtrosActivos = [],
  onLimpiarTodo,
  abiertoPorDefecto = false,
  claveStorage,
  maxEtiquetasVisibles = 3,
}: FiltrosColapsablesProps) {
  const panelId = useId();
  const { preferenciasUi, guardarPreferenciasUi } = usePerfil();
  const valorEnPerfil =
    claveStorage && typeof preferenciasUi.filtros[claveStorage] === "boolean"
      ? (preferenciasUi.filtros[claveStorage] as boolean)
      : undefined;
  const [abiertoLocal, setAbiertoLocal] = useState<boolean>(() =>
    leerAbiertoInicial(claveStorage, abiertoPorDefecto),
  );
  const abierto = enEntornoTauri() && valorEnPerfil !== undefined ? valorEnPerfil : abiertoLocal;

  function cambiarAbierto(siguiente: boolean) {
    setAbiertoLocal(siguiente);
    if (!claveStorage) return;
    if (enEntornoTauri()) {
      void guardarPreferenciasUi({
        filtros: { ...preferenciasUi.filtros, [claveStorage]: siguiente },
      });
      return;
    }
    try {
      window.localStorage.setItem(claveStorage, siguiente ? "1" : "0");
    } catch {
      // Ignorar errores de cuota/sandbox.
    }
  }

  const visibles = filtrosActivos.slice(0, maxEtiquetasVisibles);
  const extras = Math.max(0, filtrosActivos.length - visibles.length);

  return (
    <div className="filtros-agrupados" role="search" aria-label={ariaLabel}>
      <div className="filtros-fila-principal">
        <div className="filtros-buscador-slot">{buscador}</div>
        <div className="filtros-acciones-slot">
          <button
            type="button"
            className={`btn btn-sm ${filtrosActivos.length > 0 && !abierto ? "btn-filtros-con-activos" : ""}`}
            aria-expanded={abierto}
            aria-controls={panelId}
            onClick={() => cambiarAbierto(!abierto)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>
              Filtros{filtrosActivos.length > 0 ? ` (${filtrosActivos.length})` : ""}
            </span>
          </button>
          {accionesDerecha}
        </div>
      </div>

      {abierto && (
        <div id={panelId} className="filtros-panel-desplegable">
          {controlesAnchos && <div className="filtros-panel-fila-ancha">{controlesAnchos}</div>}
          <div className="filtros-panel-grid">{children}</div>
          {onLimpiarTodo && filtrosActivos.length > 0 && (
            <div className="filtros-panel-pie">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onLimpiarTodo}
              >
                <X size={13} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            </div>
          )}
        </div>
      )}

      {filtrosActivos.length > 0 && (
        <div className="filtros-activos-linea" aria-label="Filtros aplicados">
          {visibles.map((f) => (
            <button
              key={f.clave}
              type="button"
              className="filtro-activo-tag"
              title={`Quitar filtro: ${f.etiqueta}`}
              onClick={f.onQuitar}
            >
              <span>{f.etiqueta}</span>
              <X size={12} aria-hidden="true" />
            </button>
          ))}
          {extras > 0 && (
            <button
              type="button"
              className="filtro-activo-mas"
              onClick={() => cambiarAbierto(true)}
            >
              +{extras} más
            </button>
          )}
          {onLimpiarTodo && (
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-limpiar-filtros"
              onClick={onLimpiarTodo}
            >
              Limpiar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
