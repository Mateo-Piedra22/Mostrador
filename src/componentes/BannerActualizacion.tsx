import { Download, X } from "lucide-react";
import type { EstadoActualizacion } from "../lib/tauri";

interface Props {
  estado: EstadoActualizacion | null;
  instalando: boolean;
  onInstalar: () => void;
  onDescartar: () => void;
}

/** Aviso no intrusivo cuando hay una nueva versión firmada de Mostrador disponible. */
export function BannerActualizacion({ estado, instalando, onInstalar, onDescartar }: Props) {
  if (!estado || !estado.disponible || !estado.version_nueva) {
    return null;
  }

  return (
    <section
      className="banner-update"
      role="status"
      aria-live="polite"
      aria-label="Actualización disponible"
    >
      <div className="banner-update-info">
        <strong>Nueva versión disponible: Mostrador v{estado.version_nueva}</strong>
        <span>
          Versión actual v{estado.version_actual}.{" "}
          {estado.notas ? estado.notas : "Mejoras de estabilidad y rendimiento listas para instalar."}
        </span>
      </div>
      <div className="acciones-fila">
        <button
          type="button"
          className="btn btn-primario btn-sm"
          onClick={onInstalar}
          disabled={instalando}
        >
          <Download size={16} aria-hidden="true" />
          <span>{instalando ? "Descargando e instalando…" : "Actualizar y reiniciar"}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onDescartar}
          disabled={instalando}
          aria-label="Posponer aviso de actualización"
        >
          <X size={16} aria-hidden="true" />
          <span>Más tarde</span>
        </button>
      </div>
    </section>
  );
}
