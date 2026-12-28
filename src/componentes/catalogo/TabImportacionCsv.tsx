/**
 * Pestaña de importación masiva CSV con límite de 15 MB, invalidación de vista previa
 * al editar texto, lock anti-doble clic y confirmación al sobrescribir existentes.
 */

import { useState, type ChangeEvent } from "react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { TablaDatos } from "../ui/TablaDatos";
import {
  importarProductosCsv,
  previsualizarImportacionCsv,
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
      setCsvTexto("");
      setConfirmarCsvAbierto(false);
      emitirDatosActualizados();
      onMensaje({
        tipo: "ok",
        texto: `Importación completada: ${res.creados} creados, ${res.actualizados} actualizados, ${res.omitidos} omitidos.`,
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
    <section className="card form-stack">
      <div className="card-head">
        <h2>Importación masiva de productos (CSV / Excel)</h2>
        <label className="btn btn-sm" style={{ cursor: "pointer" }}>
          Cargar archivo .csv
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => void manejarCsvArchivo(e)}
          />
        </label>
      </div>
      <p className="texto-suave">
        Acepta UTF-8 (con o sin BOM) y delimitador <code>;</code> o <code>,</code>. Columnas
        admitidas: <code>sku;nombre;precio;costo;stock;categoria;codigo_barras</code>.
      </p>
      <textarea
        rows={5}
        aria-label="Contenido CSV de productos"
        className="mono"
        placeholder={"sku;nombre;precio;costo;stock;categoria\nART-100;Gaseosa 2L;2800;1900;24;Bebidas"}
        value={csvTexto}
        onChange={(e) => {
          setCsvTexto(e.target.value);
          setCsvPreview(null);
        }}
      />
      <div className="acciones-fila">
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
            <span className="chip ok">Válidas: {csvPreview.validas}</span>
            <span className="chip info">Duplicadas: {csvPreview.duplicadas}</span>
            <span className={`chip ${csvPreview.errores.length > 0 ? "err" : "ok"}`}>
              Errores: {csvPreview.errores.length}
            </span>
          </div>
          {csvPreview.errores.length > 0 && (
            <AvisoEnLinea tono="err">
              {csvPreview.errores
                .slice(0, 5)
                .map((er) => `Línea ${er.linea}: ${er.mensaje}`)
                .join(" · ")}
            </AvisoEnLinea>
          )}
          {csvPreview.muestra.length > 0 && (
            <TablaDatos
              ariaLabel="Muestra de importación CSV"
              filas={csvPreview.muestra}
              obtenerClave={(f) => `${f.linea}-${f.sku}`}
              vacio="Sin filas de muestra."
              columnas={[
                { clave: "linea", titulo: "Línea", render: (f) => <span className="mono">{f.linea}</span> },
                { clave: "sku", titulo: "SKU", render: (f) => <span className="mono">{f.sku || "(auto)"}</span> },
                { clave: "nombre", titulo: "Nombre", render: (f) => f.nombre },
                {
                  clave: "precio",
                  titulo: "Precio",
                  alineacion: "right",
                  render: (f) => (
                    <span className="mono">
                      {f.precio_centavos === null ? "—" : formatearCentavosEs(f.precio_centavos)}
                    </span>
                  ),
                },
                { clave: "estado", titulo: "Estado", render: (f) => f.estado },
              ]}
            />
          )}
        </div>
      )}

      <DialogoConfirmacion
        abierto={confirmarCsvAbierto}
        titulo="Sobrescribir productos existentes"
        descripcion={`Esta importación actualizará ${formatearEnteroEs(csvPreview?.duplicadas ?? 0)} producto(s) existente(s) cuyo SKU coincide con el CSV. ¿Querés continuar?`}
        etiquetaConfirmar="Sobrescribir e importar"
        procesando={importandoCsv}
        onConfirmar={() => void ejecutarImportacionCsv()}
        onCancelar={() => setConfirmarCsvAbierto(false)}
      />
    </section>
  );
}
