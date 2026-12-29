/**
 * Pestaña de diagnóstico local, exportación de soporte, limpieza y migración heredada.
 */

import { useState, type ChangeEvent } from "react";
import { Download, Trash2, Upload } from "lucide-react";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { KpiStrip, type KpiItem } from "../ui/KpiStrip";
import { SeccionCard } from "../ui/SeccionCard";
import { notificar } from "../../lib/avisos";
import { formatearEnteroEs } from "../../lib/dinero";
import { enEntornoTauri, extraerMensajeError, limpiarTokenSesion } from "../../lib/ipc";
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
  const [migracionPendiente, setMigracionPendiente] = useState<{
    nombre: string;
    contenido: string;
  } | null>(null);
  const [migrando, setMigrando] = useState(false);

  async function confirmarMigracionLegacy() {
    if (!migracionPendiente || migrando) return;
    setMigrando(true);
    try {
      const res = await migrarDesdeLegacyJson(migracionPendiente.contenido);
      // El backend revoca todas las sesiones tras migrar: limpiamos el token local de inmediato.
      limpiarTokenSesion();
      setMigracionPendiente(null);
      notificar({
        id: "migracion-legacy-ok",
        tono: "exito",
        texto: `Migración completada: ${formatearEnteroEs(res.productos)} productos y ${formatearEnteroEs(res.ventas)} ventas. Se cerraron las sesiones activas; volvé a iniciar sesión.`,
      });
      emitirDatosActualizados();
      await onRecargarEstado();
    } catch (err) {
      notificar({
        id: "migracion-legacy-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo importar mostrador.json."),
      });
    } finally {
      setMigrando(false);
    }
  }
  const indicadores: KpiItem[] = [
    {
      clave: "version",
      etiqueta: "Versión",
      valor: estadoSistema?.version_app ?? VERSION_APP,
    },
    {
      clave: "esquema",
      etiqueta: "Esquema / Journal",
      valor: `v${estadoSistema?.version_esquema ?? 0} · ${(estadoSistema?.modo_journal ?? "preview").toUpperCase()}`,
      compacta: true,
    },
    {
      clave: "integridad",
      etiqueta: "Integridad",
      valor:
        estadoSistema?.integridad_ok === null || estadoSistema?.integridad_ok === undefined
          ? "—"
          : estadoSistema.integridad_ok
            ? "OK"
            : "Revisar",
      tono:
        estadoSistema?.integridad_ok === true
          ? "ok"
          : estadoSistema?.integridad_ok === false
            ? "err"
            : undefined,
    },
    {
      clave: "registros",
      etiqueta: "Registros",
      valor:
        estadoSistema?.total_productos !== null && estadoSistema?.total_productos !== undefined
          ? formatearEnteroEs(estadoSistema.total_productos)
          : "—",
      detalle: "productos",
    },
  ];

  return (
    <SeccionCard
      titulo="Avanzado / Diagnóstico"
      subtitulo="Información técnica de soporte local, migración de respaldos anteriores y limpieza de archivos."
    >
      <KpiStrip items={indicadores} etiqueta="Diagnóstico del sistema" />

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

        <label className={`btn btn-sm cursor-pointer${migrando ? " deshabilitado" : ""}`}>
          <Upload size={14} aria-hidden="true" />
          <span>{migrando ? "Importando…" : "Importar respaldo mostrador.json"}</span>
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            disabled={migrando}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => {
              const archivo = ev.target.files?.[0];
              ev.target.value = "";
              if (!archivo || !enEntornoTauri()) return;
              void archivo
                .text()
                .then((contenido) => {
                  setMigracionPendiente({ nombre: archivo.name, contenido });
                })
                .catch((err) =>
                  notificar({
                    id: "migracion-legacy-lectura-err",
                    tono: "error",
                    texto: extraerMensajeError(err, "No se pudo leer el archivo seleccionado."),
                  }),
                );
            }}
          />
        </label>
      </div>

      <DialogoConfirmacion
        abierto={migracionPendiente !== null}
        peligroso
        titulo="Confirmar importación de mostrador.json"
        descripcion={
          migracionPendiente
            ? `Se importará "${migracionPendiente.nombre}" dentro de la base de datos local actual y se revocarán todas las sesiones activas. Vas a tener que volver a iniciar sesión al finalizar.`
            : ""
        }
        etiquetaConfirmar="Importar y cerrar sesiones"
        etiquetaCancelar="Cancelar"
        procesando={migrando}
        onConfirmar={() => void confirmarMigracionLegacy()}
        onCancelar={() => {
          if (!migrando) setMigracionPendiente(null);
        }}
      />
    </SeccionCard>
  );
}
