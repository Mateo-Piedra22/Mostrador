/**
 * Pestaña de diagnóstico local, exportación de soporte, limpieza y migración heredada.
 */

import type { ChangeEvent } from "react";
import { Download, Trash2, Upload } from "lucide-react";
import { notificar } from "../../lib/avisos";
import { formatearEnteroEs } from "../../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";
import { descargarArchivoTexto } from "../../lib/reportes_impresion";
import { exportarDiagnosticoSoporte } from "../../lib/soporte";
import { migrarDesdeLegacyJson, type EstadoSistema } from "../../lib/tauri";
import { VERSION_APP } from "../../lib/version";

export function TabAvanzado({
  estadoSistema,
  onLimpiarHuerfanas,
  onRecargarEstado,
}: {
  estadoSistema: EstadoSistema | null;
  onLimpiarHuerfanas: () => void;
  onRecargarEstado: () => Promise<void>;
}) {
  return (
    <section className="card form-stack" aria-label="Avanzado y diagnóstico">
      <h2>Avanzado / Diagnóstico</h2>
      <p className="texto-suave">
        Información técnica de soporte local, migración de respaldos anteriores y limpieza de
        archivos.
      </p>
      <div className="metric-grid">
        <div className="metric-cell">
          <div className="metric-lbl">Versión</div>
          <div className="metric-val">{estadoSistema?.version_app ?? VERSION_APP}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-lbl">Esquema / Journal</div>
          <div className="metric-val">
            v{estadoSistema?.version_esquema ?? 0} ·{" "}
            {(estadoSistema?.modo_journal ?? "preview").toUpperCase()}
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-lbl">Integridad</div>
          <div className="metric-val">
            {estadoSistema?.integridad_ok === null || estadoSistema?.integridad_ok === undefined
              ? "—"
              : estadoSistema.integridad_ok
                ? "OK"
                : "Revisar"}
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-lbl">Registros</div>
          <div className="metric-val">
            {estadoSistema?.total_productos !== null && estadoSistema?.total_productos !== undefined
              ? formatearEnteroEs(estadoSistema.total_productos)
              : "—"}
          </div>
          <div className="metric-sub">productos</div>
        </div>
      </div>

      <p className="texto-suave mono-wrap">
        Carpeta de datos:{" "}
        <span className="mono">
          {estadoSistema?.en_vista_previa
            ? "Vista previa web (sin carpeta local)"
            : (estadoSistema?.ruta_bd ?? "—")}
        </span>
      </p>

      <div className="acciones-fila">
        <button
          type="button"
          className="btn btn-primario btn-sm"
          disabled={!enEntornoTauri()}
          onClick={() =>
            void exportarDiagnosticoSoporte()
              .then((arch) => {
                descargarArchivoTexto(arch.nombre_archivo, arch.contenido_json, "application/json");
                notificar({
                  id: "diag-exportado",
                  tono: "exito",
                  texto: `Diagnóstico exportado: ${arch.nombre_archivo}`,
                });
              })
              .catch((err) =>
                notificar({
                  id: "diag-error",
                  tono: "error",
                  texto: extraerMensajeError(err, "No se pudo exportar el diagnóstico."),
                }),
              )
          }
        >
          <Download size={14} aria-hidden="true" />
          <span>Exportar diagnóstico JSON</span>
        </button>

        <button
          type="button"
          className="btn btn-sm"
          disabled={!enEntornoTauri()}
          onClick={onLimpiarHuerfanas}
        >
          <Trash2 size={14} aria-hidden="true" />
          <span>Limpiar imágenes huérfanas</span>
        </button>

        <label className="btn btn-sm" style={{ cursor: "pointer" }}>
          <Upload size={14} aria-hidden="true" />
          <span>Importar respaldo mostrador.json</span>
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(ev: ChangeEvent<HTMLInputElement>) => {
              const archivo = ev.target.files?.[0];
              ev.target.value = "";
              if (!archivo || !enEntornoTauri()) return;
              void archivo
                .text()
                .then((txt) => migrarDesdeLegacyJson(txt))
                .then((res) => {
                  notificar({
                    id: "migracion-legacy-ok",
                    tono: "exito",
                    texto: `Migración completada: ${formatearEnteroEs(res.productos)} productos y ${formatearEnteroEs(res.ventas)} ventas.`,
                  });
                  emitirDatosActualizados();
                  return onRecargarEstado();
                })
                .catch((err) =>
                  notificar({
                    id: "migracion-legacy-err",
                    tono: "error",
                    texto: extraerMensajeError(err, "No se pudo importar mostrador.json."),
                  }),
                );
            }}
          />
        </label>
      </div>
    </section>
  );
}
