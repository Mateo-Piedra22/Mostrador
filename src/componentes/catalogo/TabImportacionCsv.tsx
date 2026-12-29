/**
 * Pestaña de importación masiva CSV con límite de 15 MB, invalidación de vista previa
 * al editar texto, lock anti-doble clic y confirmación al sobrescribir existentes.
 */

import { useState, type ChangeEvent } from "react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import {
  importarProductosCsv,
  previsualizarImportacionCsv,
  type ErrorLineaCsv,
  type PreviewImportacionCsv,
} from "../../lib/catalogo";
import { formatearCentavosEs, formatearEnteroEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";

const MAX_BYTES_CSV = 15 * 1024 * 1024;

export function TabImportacionCsv({
  puedeEditar,
  onRecargarTodo,
  onMensaje,
}: {
  puedeEditar: boolean;
  onRecargarTodo: () => Promise<void>;
  onMensaje: (m: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [csvTexto, setCsvTexto] = useState("");
  const [csvPreview, setCsvPreview] = useState<PreviewImportacionCsv | null>(null);
  const [erroresResultado, setErroresResultado] = useState<ErrorLineaCsv[]>([]);
  const [csvActualizar, setCsvActualizar] = useState(false);
  const [importandoCsv, setImportandoCsv] = useState(false);
  const [confirmarCsvAbierto, setConfirmarCsvAbierto] = useState(false);

  async function manejarCsvArchivo(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
      onMensaje({ tipo: "err", texto: "Seleccioná un archivo CSV válido (.csv)." });
      return;
    }
    if (file.size > MAX_BYTES_CSV) {
      onMensaje({ tipo: "err", texto: "El archivo CSV supera el límite permitido de 15 MB." });
      return;
    }
    try {
      const text = await file.text();
      setCsvTexto(text);
      setCsvPreview(null);
      setErroresResultado([]);
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer el archivo CSV."),
      });
    }
  }

  async function ejecutarImportacionCsv() {
    if (importandoCsv) return;
    setImportandoCsv(true);
    try {
      const res = await importarProductosCsv(csvTexto, csvActualizar);
      setCsvPreview(null);
      setConfirmarCsvAbierto(false);
      setErroresResultado(res.errores);
      const tuvoErrores = res.errores.length > 0;
      if (!tuvoErrores) {
        setCsvTexto("");
      }
      emitirDatosActualizados();
      onMensaje({
        tipo: tuvoErrores ? "info" : "ok",
        texto: `Importación completada: ${res.creados} creados, ${res.actualizados} actualizados, ${res.omitidos} omitidos${
          tuvoErrores
            ? `, ${res.errores.length} error(es). Se conservó el texto CSV para que puedas corregirlo.`
            : "."
        }`,
      });
      await onRecargarTodo();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al importar el CSV."),
      });
    } finally {
      setImportandoCsv(false);
    }
  }

  return (
    <SeccionCard
      titulo="Importación masiva de productos (CSV / Excel)"
      subtitulo="Acepta UTF-8 (con o sin BOM) y delimitador ; o ,. Columnas: sku;nombre;precio;costo;stock;categoria;codigo_barras."
      acciones={
        <label className="btn btn-sm input-archivo-label">
          Cargar archivo .csv
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => void manejarCsvArchivo(e)}
          />
        </label>
      }
    >
      <textarea
        rows={5}
        aria-label="Contenido CSV de productos"
        className="mono"
        placeholder={"sku;nombre;precio;costo;stock;categoria\nART-100;Gaseosa 2L;2800;1900;24;Bebidas"}
        value={csvTexto}
        onChange={(e) => {
          setCsvTexto(e.target.value);
          setCsvPreview(null);
          if (erroresResultado.length > 0) setErroresResultado([]);
        }}
      />
      <div className="toolbar-inline">
        <label className="check-inline">
          <input
            type="checkbox"
            checked={csvActualizar}
            disabled={importandoCsv}
            onChange={(e) => setCsvActualizar(e.target.checked)}
          />
          <span>Actualizar productos existentes si coincide el SKU</span>
        </label>
        <button
          type="button"
          className="btn"
          disabled={!csvTexto.trim() || importandoCsv}
          onClick={() =>
            void previsualizarImportacionCsv(csvTexto)
              .then((prev) => {
                setCsvPreview(prev);
                onMensaje({
                  tipo: "info",
                  texto: `Vista previa: ${prev.validas} válidas, ${prev.duplicadas} existentes, ${prev.errores.length} errores.`,
                });
              })
              .catch((err) =>
                onMensaje({
                  tipo: "err",
                  texto: extraerMensajeError(err, "No se pudo analizar el CSV."),
                }),
              )
          }
        >
          Previsualizar CSV
        </button>
        <button
          type="button"
          className="btn btn-primario"
          disabled={!puedeEditar || !csvPreview || importandoCsv}
          onClick={() => {
            if (csvActualizar && csvPreview && csvPreview.duplicadas > 0) {
              setConfirmarCsvAbierto(true);
              return;
            }
            void ejecutarImportacionCsv();
          }}
        >
          {importandoCsv ? "Importando…" : "Confirmar importación"}
        </button>
      </div>

      {csvPreview && (
        <div className="form-stack">
          <div className="acciones-fila">
            <BadgeEstado tono="ok">Válidas: {csvPreview.validas}</BadgeEstado>
            <BadgeEstado tono="info">Duplicadas: {csvPreview.duplicadas}</BadgeEstado>
            <BadgeEstado tono={csvPreview.errores.length > 0 ? "err" : "ok"}>
              Errores: {csvPreview.errores.length}
            </BadgeEstado>
          </div>
          {csvPreview.errores.length > 0 && (
            <AvisoEnLinea tono="err">
              <div className="form-stack">
                <strong>Errores detectados en la vista previa ({csvPreview.errores.length}):</strong>
                <ul className="lista-editable">
                  {csvPreview.errores.slice(0, 20).map((er, idx) => (
                    <li key={`${er.linea}-${idx}`}>
                      Línea {er.linea}: {er.mensaje}
                    </li>
                  ))}
                </ul>
                {csvPreview.errores.length > 20 && (
                  <small className="texto-suave">
                    Y {csvPreview.errores.length - 20} error(es) más.
                  </small>
                )}
              </div>
            </AvisoEnLinea>
          )}
          {csvPreview.muestra.length > 0 && (
            <TablaDatos
              ariaLabel="Muestra de importación CSV"
              filas={csvPreview.muestra}
              obtenerClave={(f) => `${f.linea}-${f.sku}`}
              vacio="Sin filas de muestra."
              columnas={[
                { clave: "linea", titulo: "Línea", tipo: "codigo", nowrap: true, render: (f) => f.linea },
                { clave: "sku", titulo: "SKU", tipo: "codigo", nowrap: true, render: (f) => f.sku || "(auto)" },
                { clave: "nombre", titulo: "Nombre", render: (f) => f.nombre },
                {
                  clave: "precio",
                  titulo: "Precio",
                  tipo: "numero",
                  render: (f) =>
                    f.precio_centavos === null ? "—" : formatearCentavosEs(f.precio_centavos),
                },
                { clave: "estado", titulo: "Estado", tipo: "estado", render: (f) => f.estado },
              ]}
            />
          )}
        </div>
      )}

      {erroresResultado.length > 0 && (
        <AvisoEnLinea
          tono="err"
          descartable
          onDescartar={() => setErroresResultado([])}
        >
          <div className="form-stack">
            <strong>
              Errores al importar ({erroresResultado.length}). El CSV pegado se conservó para que
              puedas corregirlo:
            </strong>
            <ul className="lista-editable">
              {erroresResultado.slice(0, 30).map((er, idx) => (
                <li key={`${er.linea}-${idx}`}>
                  Línea {er.linea}: {er.mensaje}
                </li>
              ))}
            </ul>
            {erroresResultado.length > 30 && (
              <small className="texto-suave">
                Y {erroresResultado.length - 30} error(es) más.
              </small>
            )}
          </div>
        </AvisoEnLinea>
      )}

      <DialogoConfirmacion
        abierto={confirmarCsvAbierto}
        peligroso
        titulo="Sobrescribir productos existentes"
        descripcion={`Esta importación actualizará ${formatearEnteroEs(csvPreview?.duplicadas ?? 0)} producto(s) existente(s) cuyo SKU coincide con el CSV. ¿Querés continuar?`}
        etiquetaConfirmar="Sobrescribir e importar"
        procesando={importandoCsv}
        onConfirmar={() => void ejecutarImportacionCsv()}
        onCancelar={() => setConfirmarCsvAbierto(false)}
      />
    </SeccionCard>
  );
}
