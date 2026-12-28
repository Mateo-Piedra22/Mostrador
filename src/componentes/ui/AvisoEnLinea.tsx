/**
 * Aviso contextual en línea reutilizable (`N-P1-07`) con soporte opcional de descarte.
 * Unifica los mensajes inline de formularios y paneles con contraste AA+ y roles A11y claros.
 */

import { useState, type ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type TonoAvisoEnLinea = "info" | "ok" | "warn" | "err";

export interface AccionAvisoEnLinea {
  etiqueta: string;
  onClick: () => void;
}

export interface AvisoEnLineaProps {
  tono: TonoAvisoEnLinea;
  titulo?: string | undefined;
  children: ReactNode;
  descartable?: boolean | undefined;
  onDescartar?: (() => void) | undefined;
  accion?: AccionAvisoEnLinea | undefined;
  className?: string | undefined;
}

const CLASE_TONO: Record<TonoAvisoEnLinea, string> = {
  info: "info",
  ok: "ok",
  warn: "warn",
  err: "err",
};

function IconoTono({ tono }: { tono: TonoAvisoEnLinea }) {
  switch (tono) {
    case "ok":
      return <CheckCircle2 size={16} aria-hidden="true" />;
    case "warn":
      return <AlertTriangle size={16} aria-hidden="true" />;
    case "err":
      return <AlertCircle size={16} aria-hidden="true" />;
    default:
      return <Info size={16} aria-hidden="true" />;
  }
}

export function AvisoEnLinea({
  tono,
  titulo,
  children,
  descartable = false,
  onDescartar,
  accion,
  className,
}: AvisoEnLineaProps) {
  const [oculto, setOculto] = useState(false);

  if (oculto) return null;

  const clases = ["alerta", "aviso-en-linea", CLASE_TONO[tono], className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={clases} role={tono === "err" ? "alert" : "status"}>
      <div className="aviso-en-linea-icono">
        <IconoTono tono={tono} />
      </div>
      <div className="aviso-en-linea-contenido">
        {titulo && <strong className="aviso-en-linea-titulo">{titulo}</strong>}
        <div className="aviso-en-linea-texto">{children}</div>
      </div>
      {(accion || descartable) && (
        <div className="aviso-en-linea-acciones">
          {accion && (
            <button type="button" className="btn btn-sm" onClick={accion.onClick}>
              {accion.etiqueta}
            </button>
          )}
          {descartable && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label="Cerrar aviso"
              onClick={() => {
                setOculto(true);
                onDescartar?.();
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
