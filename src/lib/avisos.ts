/**
 * Puerta única de avisos breves (`P1-17` / `P2-04`).
 * Todo aviso pasa por `notificar()` y se muestra en el único `<AvisosToast>` de la aplicación.
 */

import { toast } from "sonner";

export type TonoAviso = "exito" | "info" | "aviso" | "error";

export interface AccionAviso {
  etiqueta: string;
  onClick: () => void;
}

export interface Aviso {
  id: string;
  tono: TonoAviso;
  texto: string;
  accion?: AccionAviso | undefined;
  descartable?: boolean | undefined;
}

const DURACION_MS: Record<TonoAviso, number> = {
  exito: 3500,
  info: 4500,
  aviso: 6000,
  error: 7000,
};

/** Los avisos críticos (prefijo `critico-`) requieren una acción del usuario para cerrarse. */
export function esAvisoDescartable(id: string): boolean {
  return !id.startsWith("critico-");
}

/** Duración en milisegundos según la urgencia del tono. */
export function duracionAviso(tono: TonoAviso): number {
  return DURACION_MS[tono];
}

/** Muestra un aviso a través de Sonner respetando la política de cierre y duración. */
export function notificar(aviso: Aviso): string | number {
  const esDescartable = aviso.descartable ?? esAvisoDescartable(aviso.id);
  const opciones = {
    id: aviso.id,
    duration: esDescartable ? duracionAviso(aviso.tono) : Number.POSITIVE_INFINITY,
    closeButton: esDescartable,
    action: aviso.accion
      ? { label: aviso.accion.etiqueta, onClick: aviso.accion.onClick }
      : undefined,
  };

  switch (aviso.tono) {
    case "exito":
      return toast.success(aviso.texto, opciones);
    case "info":
      return toast.info(aviso.texto, opciones);
    case "aviso":
      return toast.warning(aviso.texto, opciones);
    case "error":
      return toast.error(aviso.texto, opciones);
  }
}
