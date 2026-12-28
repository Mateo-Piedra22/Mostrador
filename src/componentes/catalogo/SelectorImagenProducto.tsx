/**
 * Selector y miniatura de imágenes WebP optimizadas para productos y variantes (Fase 8).
 *
 * Acepta carga por botón o arrastrar y soltar (`JPEG`/`PNG`/`WebP`), reserva espacio con
 * `aspect-ratio: 1` para evitar saltos de diseño (CLS) y muestra placeholder limpio con iniciales.
 */

import { useId, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";

const TIPOS_PERMITIDOS = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 10 * 1024 * 1024;

function obtenerIniciales(nombre: string): string {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return "PR";
  if (palabras.length === 1) return (palabras[0] ?? "PR").slice(0, 2).toUpperCase();
  return `${(palabras[0] ?? "P")[0] ?? ""}${(palabras[1] ?? "R")[0] ?? ""}`.toUpperCase();
}

/** Miniatura reutilizable con `width`/`height` fijos, `loading="lazy"` y `decoding="async"`. */
export function MiniaturaProducto({
  src,
  alt,
  nombre,
  colorFondo = "var(--cat-default-bg)",
  colorTexto = "var(--cat-default-ink)",
  tamano = 48,
}: {
  src?: string | null | undefined;
  alt?: string | undefined;
  nombre: string;
  colorFondo?: string | undefined;
  colorTexto?: string | undefined;
  tamano?: number | undefined;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt || nombre}
        width={tamano}
        height={tamano}
        loading="lazy"
        decoding="async"
        style={{
          width: tamano,
          height: tamano,
          aspectRatio: "1 / 1",
          objectFit: "cover",
          borderRadius: 6,
          border: "1px solid var(--line)",
          background: "var(--surface-sub)",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: tamano,
        height: tamano,
        aspectRatio: "1 / 1",
        borderRadius: 6,
        background: colorFondo,
        color: colorTexto,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 700,
        fontSize: Math.max(11, Math.round(tamano * 0.32)),
        border: "1px solid var(--line)",
        flexShrink: 0,
      }}
    >
      {obtenerIniciales(nombre)}
    </span>
  );
}

/** Control completo de carga (botón + arrastrar y soltar), texto alternativo y borrado. */
export function SelectorImagenProducto({
  nombreReferencia,
  dataUrl,
  alt,
  cargando = false,
  deshabilitado = false,
  onAltChange,
  onSeleccionarArchivo,
  onQuitar,
}: {
  nombreReferencia: string;
  dataUrl: string | null;
  alt: string;
  cargando?: boolean | undefined;
  deshabilitado?: boolean | undefined;
  onAltChange: (alt: string) => void;
  onSeleccionarArchivo: (bytesBase64: string, mime: string, altSugerido: string) => Promise<void>;
  onQuitar: () => Promise<void>;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function procesarArchivo(archivo: File) {
    setError(null);
    if (!TIPOS_PERMITIDOS.has(archivo.type)) {
      setError("Formato no admitido. Usá una imagen JPEG, PNG o WebP.");
      return;
    }
    if (archivo.size > MAX_BYTES) {
      setError("La imagen supera el máximo de 10 MB.");
      return;
    }
    const reader = new FileReader();
    const resultado = await new Promise<string>((resolve, reject) => {
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("No se pudo leer el archivo de imagen."));
      };
      reader.onerror = () => reject(new Error("Error leyendo la imagen seleccionada."));
      reader.readAsDataURL(archivo);
    });
    const base64 = resultado.includes(",") ? (resultado.split(",")[1] ?? "") : resultado;
    const altSugerido = alt.trim() || nombreReferencia.trim() || "Foto de producto";
    if (!alt.trim()) onAltChange(altSugerido);
    await onSeleccionarArchivo(base64, archivo.type, altSugerido);
  }

  function manejarDrop(ev: DragEvent<HTMLDivElement>) {
    ev.preventDefault();
    setArrastrando(false);
    if (deshabilitado || cargando) return;
    const archivo = ev.dataTransfer.files?.[0];
    if (archivo) void procesarArchivo(archivo);
  }

  return (
    <div
      className="form-stack"
      onDragOver={(e) => {
        e.preventDefault();
        if (!deshabilitado && !cargando) setArrastrando(true);
      }}
      onDragLeave={() => setArrastrando(false)}
      onDrop={manejarDrop}
      style={{
        border: arrastrando ? "2px dashed var(--accent)" : "1px dashed var(--line-strong)",
        borderRadius: "var(--radius-sm)",
        padding: 12,
        background: arrastrando ? "var(--accent-soft)" : "var(--surface-sub)",
      }}
    >
      <div className="acciones-fila" style={{ alignItems: "center" }}>
        <MiniaturaProducto
          src={dataUrl}
          alt={alt || nombreReferencia}
          nombre={nombreReferencia || "Producto"}
          tamano={80}
        />
        <div className="form-stack" style={{ flex: "1 1 100%", minWidth: 0, gap: 8 }}>
          <div className="campo">
            <label htmlFor={inputId}>
              Texto alternativo (accesibilidad)
            </label>
            <input
              id={inputId}
              type="text"
              value={alt}
              disabled={deshabilitado || cargando}
              placeholder={nombreReferencia || "Descripción breve de la foto"}
              onChange={(e) => onAltChange(e.target.value)}
            />
          </div>
          <div className="acciones-fila">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                const arch = e.target.files?.[0];
                e.target.value = "";
                if (arch) void procesarArchivo(arch);
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={deshabilitado || cargando}
              onClick={() => inputRef.current?.click()}
            >
              <ImagePlus size={14} aria-hidden="true" />
              <span>{cargando ? "Optimizando…" : dataUrl ? "Cambiar foto" : "Subir foto (WebP)"}</span>
            </button>
            {dataUrl && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={deshabilitado || cargando}
                onClick={() => void onQuitar()}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Quitar foto</span>
              </button>
            )}
          </div>
          <small className="texto-suave">
            Arrastrá o elegí JPEG, PNG o WebP (máx. 10 MB). Se optimiza automáticamente sin EXIF.
          </small>
        </div>
      </div>
      {error && (
        <AvisoEnLinea tono="err" descartable onDescartar={() => setError(null)}>
          {error}
        </AvisoEnLinea>
      )}
    </div>
  );
}
