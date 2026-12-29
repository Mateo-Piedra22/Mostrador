/**
 * Formulario único SSOT de impresora térmica y cajón de dinero.
 * Reutilizado por `PanelConfiguracionComercio` y `PanelImpresionEtiquetas`.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Printer, RefreshCw, Save } from "lucide-react";
import { SeccionCard } from "../ui/SeccionCard";
import { notificar } from "../../lib/avisos";
import { useSesion } from "../../lib/ContextoSesion";
import { parsearEnteroNoNegativo } from "../../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";
import {
  abrirCajonDinero,
  guardarConfigImpresora,
  imprimirTicketPrueba,
  listarImpresorasSistema,
  obtenerConfigImpresora,
  type ConfigImpresora,
  type InfoImpresora,
} from "../../lib/reportes_impresion";

export function FormularioImpresora({
  puedeImprimir = true,
  puedeConfig = false,
  puedeAbrirCajon,
  impresionAutomatica,
  onChangeImpresionAutomatica,
  onGuardarExtra,
  ocultarEnImpresion = false,
}: {
  puedeImprimir?: boolean;
  puedeConfig?: boolean;
  puedeAbrirCajon?: boolean | undefined;
  impresionAutomatica?: boolean | undefined;
  onChangeImpresionAutomatica?: ((valor: boolean) => void) | undefined;
  onGuardarExtra?: (() => Promise<void>) | undefined;
  ocultarEnImpresion?: boolean | undefined;
}) {
  const { puede } = useSesion();
  const puedeGuardarConfig = Boolean(puedeConfig);
  const puedePulsarCajon = puedeAbrirCajon ?? puede("cash.movement");

  const [cfgImp, setCfgImp] = useState<ConfigImpresora | null>(null);
  const [impresoras, setImpresoras] = useState<InfoImpresora[]>([]);
  const [procesando, setProcesando] = useState(false);

  const cargar = useCallback(async () => {
    const [impRes, listaRes] = await Promise.allSettled([
      puedeImprimir ? obtenerConfigImpresora() : Promise.resolve(null),
      puedeImprimir || puedeGuardarConfig ? listarImpresorasSistema() : Promise.resolve([]),
    ]);
    if (impRes.status === "fulfilled") {
      if (impRes.value) setCfgImp(impRes.value);
    } else {
      notificar({
        id: "impresora-cargar-err",
        tono: "error",
        texto: extraerMensajeError(impRes.reason, "No se pudo leer la configuración de impresora."),
      });
    }
    if (listaRes.status === "fulfilled") {
      setImpresoras(listaRes.value);
    } else {
      notificar({
        id: "impresora-lista-err",
        tono: "aviso",
        texto: extraerMensajeError(
          listaRes.reason,
          "No se pudieron detectar las impresoras instaladas.",
        ),
      });
    }
  }, [puedeImprimir, puedeGuardarConfig]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    if (!cfgImp || !puedeGuardarConfig || procesando) return;
    setProcesando(true);
    try {
      const guardada = await guardarConfigImpresora(cfgImp);
      setCfgImp(guardada);
      if (onGuardarExtra) {
        await onGuardarExtra();
      }
      notificar({
        id: "impresora-guardar-ok",
        tono: "exito",
        texto: "Configuración de impresora guardada.",
      });
    } catch (err) {
      notificar({
        id: "impresora-guardar-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar la impresora."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarTicketPrueba() {
    if (!puedeImprimir || !enEntornoTauri() || procesando) return;
    setProcesando(true);
    try {
      const msg = await imprimirTicketPrueba();
      notificar({
        id: "impresora-prueba-ok",
        tono: "exito",
        texto: msg,
      });
    } catch (err) {
      notificar({
        id: "impresora-prueba-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo imprimir el ticket de prueba."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarAbrirCajon() {
    if (!puedePulsarCajon || !enEntornoTauri() || procesando) return;
    setProcesando(true);
    try {
      const msg = await abrirCajonDinero();
      notificar({
        id: "impresora-cajon-ok",
        tono: "exito",
        texto: msg,
      });
    } catch (err) {
      notificar({
        id: "impresora-cajon-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo abrir el cajón."),
      });
    } finally {
      setProcesando(false);
    }
  }

  return (
    <form
      className={`form-stack ${ocultarEnImpresion ? "no-print" : ""}`}
      aria-label="Impresoras y cajón de dinero"
      onSubmit={(e) => void manejarGuardar(e)}
    >
      <SeccionCard
        titulo="Conexión"
        subtitulo="Elegí cómo se envía cada comprobante al hardware térmico o al diálogo del sistema."
        acciones={
          <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>Detectar impresoras</span>
          </button>
        }
      >
        {cfgImp && (
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="ssot-imp-tipo">Modo de impresión</label>
              <select
                id="ssot-imp-tipo"
                value={cfgImp.tipo_conexion}
                disabled={!puedeGuardarConfig}
                onChange={(e) =>
                  setCfgImp({
                    ...cfgImp,
                    tipo_conexion: e.target.value as ConfigImpresora["tipo_conexion"],
                  })
                }
              >
                <option value="navegador">Diálogo del sistema / PDF (A4 o ticket)</option>
                <option value="spooler">Impresora Windows RAW (USB / local)</option>
                <option value="tcp">Impresora térmica de red (TCP/IP 9100)</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="ssot-imp-spooler">Impresora instalada en Windows</label>
              {impresoras.length > 0 ? (
                <select
                  id="ssot-imp-spooler"
                  value={cfgImp.nombre_spooler}
                  disabled={!puedeGuardarConfig}
                  onChange={(e) => setCfgImp({ ...cfgImp, nombre_spooler: e.target.value })}
                >
                  <option value="">(Seleccionar impresora)</option>
                  {impresoras.map((im) => (
                    <option key={im.nombre} value={im.nombre}>
                      {im.nombre}
                      {im.predeterminada ? " (Predeterminada)" : ""} · {im.puerto}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="ssot-imp-spooler"
                  type="text"
                  value={cfgImp.nombre_spooler}
                  disabled={!puedeGuardarConfig}
                  placeholder={
                    enEntornoTauri() ? "Nombre exacto de cola" : "Disponible en app de escritorio"
                  }
                  onChange={(e) => setCfgImp({ ...cfgImp, nombre_spooler: e.target.value })}
                />
              )}
            </div>
            {cfgImp.tipo_conexion === "tcp" && (
              <>
                <div className="campo">
                  <label htmlFor="ssot-imp-host">IP / Host TCP</label>
                  <input
                    id="ssot-imp-host"
                    type="text"
                    spellCheck={false}
                    value={cfgImp.host_tcp}
                    disabled={!puedeGuardarConfig}
                    onChange={(e) => setCfgImp({ ...cfgImp, host_tcp: e.target.value })}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="ssot-imp-puerto">Puerto TCP</label>
                  <input
                    id="ssot-imp-puerto"
                    type="number"
                    min={1}
                    max={65535}
                    value={cfgImp.puerto_tcp}
                    disabled={!puedeGuardarConfig}
                    onChange={(e) =>
                      setCfgImp({
                        ...cfgImp,
                        puerto_tcp: parsearEnteroNoNegativo(e.target.value, 65535) ?? 9100,
                      })
                    }
                  />
                </div>
              </>
            )}
          </div>
        )}
        {!puedeImprimir && (
          <p className="texto-suave">
            Tu rol no tiene permiso para consultar la configuración actual de la impresora.
          </p>
        )}
      </SeccionCard>

      {cfgImp && (
        <>
          <SeccionCard
            titulo="Hardware"
            subtitulo="Formato de rollo, codificación ESC/POS y automatismos de caja."
          >
            <div className="form-grid-2">
              <div className="campo">
                <label htmlFor="ssot-imp-ancho">Ancho de rollo</label>
                <select
                  id="ssot-imp-ancho"
                  value={cfgImp.ancho_mm}
                  disabled={!puedeGuardarConfig}
                  onChange={(e) =>
                    setCfgImp({
                      ...cfgImp,
                      ancho_mm: parsearEnteroNoNegativo(e.target.value, 210) ?? 80,
                    })
                  }
                >
                  <option value={58}>58 mm (32 columnas)</option>
                  <option value={80}>80 mm (48 columnas)</option>
                </select>
              </div>
              <div className="campo">
                <label htmlFor="ssot-imp-codepage">Tabla de caracteres ESC/POS</label>
                <input
                  id="ssot-imp-codepage"
                  type="number"
                  min={0}
                  max={255}
                  value={cfgImp.codepage_escpos ?? 19}
                  disabled={!puedeGuardarConfig}
                  onChange={(e) =>
                    setCfgImp({
                      ...cfgImp,
                      codepage_escpos: parsearEnteroNoNegativo(e.target.value, 255) ?? 19,
                    })
                  }
                />
                <small className="texto-suave">19 = CP858 (recomendada para español y ñ/€).</small>
              </div>
            </div>

            <div className="form-grid-2">
              <label className="check-inline">
                <input
                  type="checkbox"
                  checked={cfgImp.abrir_cajon_efectivo}
                  disabled={!puedeGuardarConfig}
                  onChange={(e) =>
                    setCfgImp({ ...cfgImp, abrir_cajon_efectivo: e.target.checked })
                  }
                />
                <span>Abrir cajón al cobrar en efectivo</span>
              </label>
              <label className="check-inline">
                <input
                  type="checkbox"
                  checked={cfgImp.cortar_papel}
                  disabled={!puedeGuardarConfig}
                  onChange={(e) => setCfgImp({ ...cfgImp, cortar_papel: e.target.checked })}
                />
                <span>Cortar papel automáticamente</span>
              </label>
              {impresionAutomatica !== undefined && onChangeImpresionAutomatica && (
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={impresionAutomatica}
                    disabled={!puedeGuardarConfig}
                    onChange={(e) => onChangeImpresionAutomatica(e.target.checked)}
                  />
                  <span>Imprimir ticket automáticamente al confirmar venta</span>
                </label>
              )}
            </div>
          </SeccionCard>

          <SeccionCard
            titulo="Pruebas"
            subtitulo="Guardá los cambios y verificá la salida térmica o el pulso del cajón."
          >
            <div className="acciones-fila justify-between">
              <button
                type="submit"
                className="btn btn-primario"
                disabled={!puedeGuardarConfig || procesando}
                title={!puedeGuardarConfig ? "Requiere permiso de configuración" : undefined}
              >
                <Save size={15} aria-hidden="true" />
                <span>Guardar impresora</span>
              </button>
              <div className="toolbar-inline">
                <button
                  type="button"
                  className="btn"
                  disabled={!puedeImprimir || !enEntornoTauri() || procesando}
                  title={!puedeImprimir ? "Requiere permiso de impresión" : undefined}
                  onClick={() => void manejarTicketPrueba()}
                >
                  <Printer size={15} aria-hidden="true" />
                  <span>Ticket de prueba</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!puedePulsarCajon || !enEntornoTauri() || procesando}
                  title={!puedePulsarCajon ? "Requiere permiso de movimientos de caja" : undefined}
                  onClick={() => void manejarAbrirCajon()}
                >
                  Abrir cajón
                </button>
              </div>
            </div>
          </SeccionCard>
        </>
      )}
    </form>
  );
}
