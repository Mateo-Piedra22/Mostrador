/**
 * Sección única SSOT para copias de seguridad comprimidas, programación y restauración segura.
 * Reutilizada por `PanelReportes` y `PanelConfiguracionComercio` (límites unificados 1..720 / 1..200).
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { HardDriveDownload, RotateCcw } from "lucide-react";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import { notificar } from "../../lib/avisos";
import { formatearTamanoBytesEs, parsearEnteroNoNegativo } from "../../lib/dinero";
import { detenerServidorEscanerMovil } from "../../lib/escaner_movil";
import { enEntornoTauri, extraerMensajeError, limpiarTokenSesion } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";
import {
  crearRespaldoComprimido,
  EVENTO_RESPALDO_RESTAURADO,
  guardarConfigRespaldo,
  listarRespaldos,
  obtenerConfigRespaldo,
  restaurarRespaldo,
  type ArchivoRespaldo,
  type ConfigRespaldo,
} from "../../lib/reportes_impresion";
import { limpiarIdempotenciaVenta } from "../../lib/transacciones";

export const MAX_FRECUENCIA_RESPALDO_HORAS = 720;
export const MAX_RETENCION_RESPALDOS = 200;

export function SeccionRespaldos({
  puedeBackup,
  subtitulo,
  ocultarEnImpresion = false,
}: {
  puedeBackup: boolean;
  subtitulo?: string | undefined;
  ocultarEnImpresion?: boolean | undefined;
}) {
  const [cfgResp, setCfgResp] = useState<ConfigRespaldo | null>(null);
  const [respaldos, setRespaldos] = useState<ArchivoRespaldo[]>([]);
  const [respaldoARestaurar, setRespaldoARestaurar] = useState<ArchivoRespaldo | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [passphrasePortable, setPassphrasePortable] = useState("");
  const [passphraseRestaurar, setPassphraseRestaurar] = useState("");

  const cargar = useCallback(async () => {
    if (!puedeBackup) return;
    try {
      const [cfg, lista] = await Promise.allSettled([
        obtenerConfigRespaldo(),
        listarRespaldos(),
      ]);
      if (cfg.status === "fulfilled") setCfgResp(cfg.value);
      if (lista.status === "fulfilled") setRespaldos(lista.value);
    } catch (err) {
      notificar({
        id: "respaldos-cargar-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo cargar la configuración de respaldos."),
      });
    }
  }, [puedeBackup]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarCrearRespaldo() {
    if (!enEntornoTauri()) {
      notificar({
        id: "respaldos-preview-info",
        tono: "info",
        texto: "Los respaldos locales se crean desde la aplicación de escritorio.",
      });
      return;
    }
    setProcesando(true);
    try {
      const arch = await crearRespaldoComprimido(passphrasePortable);
      setPassphrasePortable("");
      notificar({
        id: "respaldos-crear-ok",
        tono: "exito",
        texto: `Respaldo creado: ${arch.nombre} (${formatearTamanoBytesEs(arch.tamano_bytes)}).`,
      });
      emitirDatosActualizados();
      await cargar();
    } catch (err) {
      notificar({
        id: "respaldos-crear-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo crear el respaldo."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarPolitica(ev: FormEvent) {
    ev.preventDefault();
    if (!cfgResp) return;
    setProcesando(true);
    try {
      const guardada = await guardarConfigRespaldo(cfgResp);
      setCfgResp(guardada);
      emitirDatosActualizados();
      notificar({
        id: "respaldos-politica-ok",
        tono: "exito",
        texto: "Política de respaldos guardada.",
      });
    } catch (err) {
      notificar({
        id: "respaldos-politica-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar la política de respaldos."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarRestauracion() {
    if (!respaldoARestaurar) return;
    setProcesando(true);
    try {
      const res = await restaurarRespaldo(
        respaldoARestaurar.nombre,
        passphraseRestaurar,
      );
      setRespaldoARestaurar(null);
      setPassphraseRestaurar("");
      limpiarIdempotenciaVenta();
      try {
        await detenerServidorEscanerMovil({ silenciarSesionInvalida: true });
      } catch {
        // Best-effort: `restaurar_respaldo` ya detuvo el escáner y revocó sesiones en backend.
      }
      limpiarTokenSesion();
      notificar({
        id: "respaldos-restaurar-ok",
        tono: "exito",
        texto: res.mensaje || "Respaldo restaurado. Iniciá sesión nuevamente para continuar.",
      });
      emitirDatosActualizados();
      window.dispatchEvent(
        new CustomEvent(EVENTO_RESPALDO_RESTAURADO, { detail: { mensaje: res.mensaje } }),
      );
    } catch (err) {
      notificar({
        id: "respaldos-restaurar-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo restaurar el respaldo."),
      });
    } finally {
      setProcesando(false);
    }
  }

  return (
    <SeccionCard
      titulo="Copias de seguridad comprimidas"
      subtitulo={subtitulo}
      className={ocultarEnImpresion ? "no-print" : undefined}
      acciones={
        <button
          type="button"
          className="btn btn-primario btn-sm"
          disabled={!puedeBackup || procesando}
          onClick={() => void manejarCrearRespaldo()}
        >
          <HardDriveDownload size={15} aria-hidden="true" />
          <span>Crear respaldo ahora</span>
        </button>
      }
    >
      {cfgResp && (
        <form className="form-stack" onSubmit={(e) => void manejarGuardarPolitica(e)}>
          <div className="form-grid-compacta">
            <div className="campo">
              <label htmlFor="ssot-resp-freq">Frecuencia automática (horas)</label>
              <input
                id="ssot-resp-freq"
                type="number"
                min={1}
                max={MAX_FRECUENCIA_RESPALDO_HORAS}
                value={cfgResp.frecuencia_horas}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({
                    ...cfgResp,
                    frecuencia_horas:
                      parsearEnteroNoNegativo(e.target.value, MAX_FRECUENCIA_RESPALDO_HORAS) ?? 24,
                  })
                }
              />
            </div>
            <div className="campo">
              <label htmlFor="ssot-resp-ret">Copias máximas retenidas</label>
              <input
                id="ssot-resp-ret"
                type="number"
                min={1}
                max={MAX_RETENCION_RESPALDOS}
                value={cfgResp.retencion_maxima}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({
                    ...cfgResp,
                    retencion_maxima:
                      parsearEnteroNoNegativo(e.target.value, MAX_RETENCION_RESPALDOS) ?? 15,
                  })
                }
              />
            </div>
          </div>

          <div className="form-grid-2">
            <label className="check-inline">
              <input
                type="checkbox"
                checked={cfgResp.automatico_habilitado}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({ ...cfgResp, automatico_habilitado: e.target.checked })
                }
              />
              <span>Automático en segundo plano</span>
            </label>
            <label className="check-inline">
              <input
                type="checkbox"
                checked={Boolean(cfgResp.respaldar_al_cerrar_turno)}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({ ...cfgResp, respaldar_al_cerrar_turno: e.target.checked })
                }
              />
              <span>Respaldar al cerrar turno de caja</span>
            </label>
            <label className="check-inline">
              <input
                type="checkbox"
                checked={Boolean(cfgResp.incluir_imagenes)}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({ ...cfgResp, incluir_imagenes: e.target.checked })
                }
              />
              <span>Incluir imágenes</span>
            </label>
            <label className="check-inline">
              <input
                type="checkbox"
                checked={cfgResp.comprimir_gzip}
                disabled={!puedeBackup}
                onChange={(e) =>
                  setCfgResp({ ...cfgResp, comprimir_gzip: e.target.checked })
                }
              />
              <span>Comprimir gzip</span>
            </label>
          </div>

          <div className="campo">
            <label htmlFor="ssot-resp-passphrase">Contraseña portable (opcional)</label>
            <input
              id="ssot-resp-passphrase"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              placeholder="Vacío = cifrado local con DPAPI de Windows"
              value={passphrasePortable}
              disabled={!puedeBackup}
              onChange={(e) => setPassphrasePortable(e.target.value)}
            />
            <span className="texto-suave">
              Los respaldos siempre se cifran. Si definís una contraseña portable podrás
              restaurarlos en otra PC; si la olvidás, no hay forma de recuperar el respaldo.
            </span>
          </div>

          <div className="acciones-fila">
            <button type="submit" className="btn btn-sm" disabled={!puedeBackup || procesando}>
              Guardar política
            </button>
            <span className="texto-suave">
              Último respaldo: {cfgResp.ultimo_respaldo_en || "Sin registros aún"}
            </span>
          </div>
        </form>
      )}

      <TablaDatos
        ariaLabel="Respaldos locales disponibles"
        filas={respaldos}
        obtenerClave={(b) => b.nombre}
        vacio="Aún no hay respaldos guardados en la carpeta local."
        columnas={[
          { clave: "nombre", titulo: "Archivo", tipo: "codigo", render: (b) => b.nombre },
          {
            clave: "tamano",
            titulo: "Tamaño",
            tipo: "numero",
            render: (b) => formatearTamanoBytesEs(b.tamano_bytes),
          },
          {
            clave: "fecha",
            titulo: "Última copia",
            tipo: "codigo",
            render: (b) => b.creado_en,
          },
          {
            clave: "accion",
            titulo: "Acción",
            tipo: "acciones",
            render: (b) => (
              <button
                type="button"
                className="btn btn-sm"
                disabled={!puedeBackup}
                onClick={() => setRespaldoARestaurar(b)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Restaurar</span>
              </button>
            ),
          },
        ]}
      />

      <DialogoConfirmacion
        abierto={respaldoARestaurar !== null}
        titulo="Restaurar respaldo"
        descripcion={
          respaldoARestaurar
            ? `Se verificará la integridad de "${respaldoARestaurar.nombre}", se guardará una copia previa automática y se cerrarán las sesiones.`
            : ""
        }
        etiquetaConfirmar="Restaurar respaldo"
        peligroso
        procesando={procesando}
        onConfirmar={() => void confirmarRestauracion()}
        onCancelar={() => {
          setRespaldoARestaurar(null);
          setPassphraseRestaurar("");
        }}
      >
        <div className="campo">
          <label htmlFor="ssot-resp-restaurar-pass">Contraseña portable (si corresponde)</label>
          <input
            id="ssot-resp-restaurar-pass"
            data-campo-dialogo="true"
            type="password"
            autoComplete="off"
            maxLength={128}
            placeholder="Dejalo vacío si el respaldo es local de esta PC"
            value={passphraseRestaurar}
            disabled={procesando}
            onChange={(e) => setPassphraseRestaurar(e.target.value)}
          />
          <span className="texto-suave">
            Si el respaldo se creó con contraseña portable en otra PC, ingresala acá.
          </span>
        </div>
      </DialogoConfirmacion>
    </SeccionCard>
  );
}
