/**
 * Renderizador SVG declarativo local de códigos QR (`{ size, rects }`).
 *
 * No utiliza `dangerouslySetInnerHTML` ni servicios CDN externos.
 * Mantiene contraste blanco/negro sobre papel claro incluso en tema Obsidiana
 * para asegurar lectura fiable por cámaras y billeteras digitales.
 */

import { Copy, Download } from "lucide-react";
import { notificar } from "../../lib/avisos";

export interface RectQr {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GeometriaQr {
  size: number;
  rects: RectQr[];
}

function obtenerColoresPapelQr(): { fondo: string; trazo: string } {
  if (typeof document !== "undefined" && typeof getComputedStyle === "function") {
    const estilos = getComputedStyle(document.documentElement);
    const fondo = estilos.getPropertyValue("--paper-pure-bg").trim();
    const trazo = estilos.getPropertyValue("--paper-pure-ink").trim();
    if (fondo && trazo) {
      return { fondo, trazo };
    }
  }
  return { fondo: "Canvas", trazo: "CanvasText" };
}

function construirSvgDescarga(geometria: GeometriaQr, tamanoPx: number): string {
  const { size, rects } = geometria;
  const total = size + 4;
  const { fondo, trazo } = obtenerColoresPapelQr();
  const cuerpo = rects
    .map((r) => `<rect x="${r.x + 2}" y="${r.y + 2}" width="${r.w}" height="${r.h}" />`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${tamanoPx}" height="${tamanoPx}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${fondo}"/><g fill="${trazo}">${cuerpo}</g></svg>`;
}

export function CodigoQr({
  geometria,
  payload,
  tamanoPx = 192,
  ariaLabel = "Código QR",
  clase,
  mostrarAcciones = false,
  nombreArchivo = "codigo-qr.svg",
}: {
  geometria: GeometriaQr;
  payload?: string | undefined;
  tamanoPx?: number | undefined;
  ariaLabel?: string | undefined;
  clase?: string | undefined;
  mostrarAcciones?: boolean | undefined;
  nombreArchivo?: string | undefined;
}) {
  const total = Math.max(1, geometria.size) + 4;

  async function manejarCopiar() {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      notificar({ id: "qr-copiado", tono: "exito", texto: "Código copiado al portapapeles." });
    } catch {
      notificar({ id: "qr-copiar-error", tono: "error", texto: "No se pudo copiar el código." });
    }
  }

  function manejarDescargar() {
    const svg = construirSvgDescarga(geometria, Math.max(256, tamanoPx));
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nombreArchivo;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="codigo-qr-wrap">
      <div className="codigo-qr-marco">
        <svg
          className={clase}
          viewBox={`0 0 ${total} ${total}`}
          width={clase ? undefined : tamanoPx}
          height={clase ? undefined : tamanoPx}
          role="img"
          aria-label={ariaLabel}
          shapeRendering="crispEdges"
        >
          <rect width={total} height={total} fill="var(--paper-pure-bg)" />
          <g fill="var(--paper-pure-ink)">
            {geometria.rects.map((r, idx) => (
              <rect key={`${r.x}-${r.y}-${idx}`} x={r.x + 2} y={r.y + 2} width={r.w} height={r.h} />
            ))}
          </g>
        </svg>
      </div>

      {mostrarAcciones && (
        <div className="acciones-fila codigo-qr-acciones">
          {payload && (
            <button type="button" className="btn btn-sm" onClick={() => void manejarCopiar()}>
              <Copy size={14} aria-hidden="true" />
              <span>Copiar código</span>
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={manejarDescargar}>
            <Download size={14} aria-hidden="true" />
            <span>Descargar SVG</span>
          </button>
        </div>
      )}
    </div>
  );
}
