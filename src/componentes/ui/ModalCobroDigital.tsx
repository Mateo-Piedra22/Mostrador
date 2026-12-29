/**
 * Modal de cobro digital en vivo (`Transferencia 3.0 QR`, `Mercado Pago QR` o `Mercado Pago Point`).
 * Valida importes positivos, consulta el estado cada 3 segundos mientras permanezca `pendiente`,
 * informa errores reales de red y confirma/cancela órdenes vivas antes de cerrar.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { AvisoEnLinea } from "./AvisoEnLinea";
import { BadgeEstado } from "./BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./CodigoQr";
import { DialogoConfirmacion } from "./DialogoConfirmacion";
import { useModalAccesible } from "./useModalAccesible";
import {
  cancelarCobroDigital,
  consultarEstadoCobroDigital,
  type CobroDigital,
  type EstadoCobroDigital,
} from "../../lib/arca";
import { notificar } from "../../lib/avisos";
import { formatearCentavosEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";

function tonoEstadoCobro(estado: EstadoCobroDigital, conErrorConsulta: boolean) {
  if (estado === "aprobado") return "ok" as const;
  if (estado === "pendiente") return conErrorConsulta ? ("err" as const) : ("warn" as const);
  if (estado === "rechazado" || estado === "vencido") return "err" as const;
  return "neutro" as const;
}

function etiquetaEstadoCobro(estado: EstadoCobroDigital, conErrorConsulta: boolean): string {
  if (estado === "pendiente" && conErrorConsulta) return "Pendiente (sin conexión)";
  return estado.charAt(0).toUpperCase() + estado.slice(1);
}

const POLL_BASE_MS = 3000;
const POLL_MAX_MS = 30000;
const MAX_FALLOS_CONSECUTIVOS = 5;

export function ModalCobroDigital({
  abierto,
  titulo,
  montoCentavos,
  payload,
  geometria,
  cobroInicial,
  tramoMixto = false,
  onAprobado,
  onCerrar,
}: {
  abierto: boolean;
  titulo: string;
  montoCentavos: number;
  payload: string;
  geometria: GeometriaQr | null;
  cobroInicial: CobroDigital | null;
  /** Indica que el cobro pertenece a un tramo de pago mixto (evita usar el total neto). */
  tramoMixto?: boolean | undefined;
  onAprobado?: ((cobro: CobroDigital) => void) | undefined;
  onCerrar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onAprobadoRef = useRef(onAprobado);
  onAprobadoRef.current = onAprobado;
  const enCursoRef = useRef(false);
  const mountedRef = useRef(true);
  const aprobadoRef = useRef(false);
  const [cobro, setCobro] = useState<CobroDigital | null>(cobroInicial);
  const [cancelando, setCancelando] = useState(false);
  const [consultando, setConsultando] = useState(false);
  const [errorConsulta, setErrorConsulta] = useState<string | null>(null);
  const [fallosConsecutivos, setFallosConsecutivos] = useState(0);
  const [autoPausado, setAutoPausado] = useState(false);
  const fallosRef = useRef(0);
  const [errorCancelacion, setErrorCancelacion] = useState<string | null>(null);
  const [confirmarSalida, setConfirmarSalida] = useState(false);

  const montoValido =
    Number.isInteger(montoCentavos) &&
    montoCentavos > 0 &&
    (!cobro || (Number.isInteger(cobro.monto_centavos) && cobro.monto_centavos > 0));

  const cobroPendienteVivo = Boolean(
    abierto && montoValido && cobro && cobro.estado === "pendiente" && !aprobadoRef.current,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    aprobadoRef.current = false;
    enCursoRef.current = false;
    setCobro(cobroInicial);
    setErrorConsulta(null);
    setFallosConsecutivos(0);
    fallosRef.current = 0;
    setAutoPausado(false);
    setErrorCancelacion(null);
    setConfirmarSalida(false);
    setConsultando(false);
  }, [cobroInicial, abierto]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierto && !dlg.open) dlg.showModal();
    if (!abierto && dlg.open) dlg.close();
  }, [abierto]);

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  const solicitarCerrar = useCallback(() => {
    if (cancelando) return;
    if (cobroPendienteVivo) {
      setConfirmarSalida(true);
      return;
    }
    onCerrar();
  }, [cancelando, cobroPendienteVivo, onCerrar]);

  useModalAccesible({
    abierto,
    contenedor: ref,
    alEscape: confirmarSalida ? undefined : solicitarCerrar,
  });

  const consultarEstado = useCallback(async (id: number) => {
    if (enCursoRef.current || !mountedRef.current || aprobadoRef.current) return;
    enCursoRef.current = true;
    setConsultando(true);
    try {
      const actual = await consultarEstadoCobroDigital(id);
      if (!mountedRef.current) return;
      setErrorConsulta(null);
      fallosRef.current = 0;
      setFallosConsecutivos(0);
      setAutoPausado(false);
      setCobro(actual);
      if (actual.estado === "aprobado") {
        if (aprobadoRef.current) return;
        aprobadoRef.current = true;
        notificar({ id: "cobro-aprobado", tono: "exito", texto: "Cobro aprobado." });
        onAprobadoRef.current?.(actual);
      } else if (actual.estado === "rechazado") {
        notificar({ id: "cobro-rechazado", tono: "error", texto: "El cobro fue rechazado." });
      } else if (actual.estado === "vencido") {
        notificar({
          id: "cobro-vencido",
          tono: "aviso",
          texto: "El cobro venció sin acreditarse.",
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorConsulta(
        extraerMensajeError(err, "No se pudo consultar el estado del cobro."),
      );
      fallosRef.current += 1;
      setFallosConsecutivos(fallosRef.current);
      if (fallosRef.current >= MAX_FALLOS_CONSECUTIVOS) {
        setAutoPausado(true);
      }
    } finally {
      enCursoRef.current = false;
      if (mountedRef.current) setConsultando(false);
    }
  }, []);

  const cobroId = cobro?.id ?? null;
  const cobroEstado = cobro?.estado ?? null;

  useEffect(() => {
    if (!abierto || !montoValido || cobroId === null || cobroEstado !== "pendiente") return;
    if (aprobadoRef.current || autoPausado) return;
    let cancelado = false;
    let timer: number | null = null;
    const programar = () => {
      if (cancelado) return;
      // Backoff exponencial acotado según fallos consecutivos (3s → 6s → 12s → 24s → 30s).
      const delay = Math.min(
        POLL_BASE_MS * 2 ** Math.min(fallosRef.current, 4),
        POLL_MAX_MS,
      );
      timer = window.setTimeout(() => {
        timer = null;
        if (cancelado) return;
        // Pestaña oculta: no consultar; reprogramar sin consumir fallos.
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          programar();
          return;
        }
        void consultarEstado(cobroId).finally(() => {
          if (!cancelado) programar();
        });
      }, delay);
    };
    const alCambiarVisibilidad = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        !aprobadoRef.current
      ) {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        void consultarEstado(cobroId).finally(() => {
          if (!cancelado) programar();
        });
      }
    };
    programar();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", alCambiarVisibilidad);
    }
    return () => {
      cancelado = true;
      if (timer !== null) window.clearTimeout(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", alCambiarVisibilidad);
      }
    };
  }, [abierto, montoValido, cobroId, cobroEstado, consultarEstado, autoPausado]);

  async function manejarCancelar() {
    if (!cobro) {
      setConfirmarSalida(false);
      onCerrar();
      return;
    }
    setCancelando(true);
    setErrorCancelacion(null);
    try {
      const res = await cancelarCobroDigital(cobro.id);
      if (mountedRef.current) {
        setCobro(res);
        setConfirmarSalida(false);
        setErrorConsulta(null);
        setFallosConsecutivos(0);
        notificar({ id: "cobro-cancelado", tono: "info", texto: "Cobro cancelado." });
      }
      onCerrar();
    } catch (err) {
      const msg = extraerMensajeError(err, "No se pudo cancelar el cobro.");
      if (mountedRef.current) {
        setConfirmarSalida(false);
        setErrorCancelacion(msg);
        notificar({
          id: "cobro-cancelar-error",
          tono: "error",
          texto: msg,
        });
      }
    } finally {
      if (mountedRef.current) setCancelando(false);
    }
  }

  const qrGeo = cobro?.qr_geometria ?? geometria;
  const qrTxt = cobro?.qr_payload || payload;
  const hayErrorConsulta = errorConsulta !== null && cobro?.estado === "pendiente";

  return (
    <>
      <dialog
        ref={ref}
        className="modal"
        aria-labelledby="titulo-cobro-digital"
        onCancel={(e) => {
          e.preventDefault();
          if (!confirmarSalida) solicitarCerrar();
        }}
      >
        <div className="modal-head">
          <h2 id="titulo-cobro-digital">{titulo}</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Cerrar cobro digital"
            disabled={cancelando}
            onClick={solicitarCerrar}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body form-stack cobro-digital-body">
          <div className="pos-total-monto">
            {formatearCentavosEs(montoValido ? montoCentavos : 0)}
          </div>

          {!montoValido ? (
            <AvisoEnLinea
              tono="err"
              titulo={tramoMixto ? "Importe del tramo inválido" : "Importe inválido"}
            >
              {tramoMixto
                ? "El tramo de pago mixto está vacío o no tiene un importe mayor a $ 0,00. Cargá el monto exacto de este medio antes de generar el cobro digital; no se utiliza el total neto de la venta."
                : "No se puede generar ni consultar un cobro digital con un importe igual o menor a $ 0,00."}
            </AvisoEnLinea>
          ) : (
            <>
              {cobro && (
                <BadgeEstado tono={tonoEstadoCobro(cobro.estado, hayErrorConsulta)}>
                  {etiquetaEstadoCobro(cobro.estado, hayErrorConsulta)}
                </BadgeEstado>
              )}

              {qrGeo ? (
                <CodigoQr
                  geometria={qrGeo}
                  payload={qrTxt}
                  tamanoPx={240}
                  ariaLabel="Código QR para cobrar"
                  mostrarAcciones
                />
              ) : (
                <p className="texto-suave">
                  {cobro?.proveedor === "mercadopago_point"
                    ? "Esperando pago en la terminal Point…"
                    : "Mostrá el código de pago al cliente y esperá la confirmación."}
                </p>
              )}

              {hayErrorConsulta && (
                <AvisoEnLinea tono="err" titulo="No se pudo verificar el estado del cobro">
                  <p>{errorConsulta}</p>
                  <p className="texto-suave">
                    Reintentos fallidos: <strong>{fallosConsecutivos}</strong>. La orden sigue
                    pendiente; reintentá la consulta o cancelala antes de cobrar por otro medio.
                  </p>
                  {autoPausado && (
                    <p className="texto-suave">
                      La consulta automática se pausó tras {MAX_FALLOS_CONSECUTIVOS} fallos
                      consecutivos. Usá "Reintentar consulta" cuando vuelva la conexión.
                    </p>
                  )}
                </AvisoEnLinea>
              )}

              {errorCancelacion && (
                <AvisoEnLinea tono="err" titulo="No se pudo cancelar la orden">
                  <p>{errorCancelacion}</p>
                  <p className="texto-suave">
                    La orden puede seguir activa en el proveedor. Reintentá cancelar o cerrá bajo tu
                    responsabilidad para continuar operando.
                  </p>
                </AvisoEnLinea>
              )}

              {cobro?.ultimo_error && (
                <AvisoEnLinea tono="err" titulo="Detalle del proveedor">
                  {cobro.ultimo_error}
                </AvisoEnLinea>
              )}
            </>
          )}
        </div>

        <div className="modal-foot">
          {cobroPendienteVivo && cobroId !== null && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={consultando || cancelando}
                onClick={() => void consultarEstado(cobroId)}
              >
                {consultando
                  ? "Consultando…"
                  : hayErrorConsulta
                    ? "Reintentar consulta"
                    : "Verificar ahora"}
              </button>
              <button
                type="button"
                className="btn btn-peligro btn-sm"
                disabled={cancelando}
                onClick={() => void manejarCancelar()}
              >
                {cancelando ? "Cancelando…" : "Cancelar cobro"}
              </button>
            </>
          )}
          {cobroPendienteVivo && errorCancelacion && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={cancelando}
              onClick={onCerrar}
            >
              Cerrar igual (queda pendiente)
            </button>
          )}
          <button
            type="button"
            className="btn btn-primario btn-sm"
            disabled={cancelando}
            onClick={solicitarCerrar}
          >
            {cobro?.estado === "aprobado" ? "Continuar" : "Cerrar"}
          </button>
        </div>
      </dialog>

      <DialogoConfirmacion
        abierto={confirmarSalida && cobroPendienteVivo}
        titulo="Hay un cobro pendiente"
        descripcion="Si cerrás esta ventana sin cancelar, la orden digital seguirá activa para el cliente y podría acreditarse más tarde. ¿Querés cancelar el cobro en el proveedor antes de salir?"
        etiquetaConfirmar="Cancelar cobro y cerrar"
        etiquetaCancelar="Seguir esperando"
        peligroso
        procesando={cancelando}
        onConfirmar={() => void manejarCancelar()}
        onCancelar={() => {
          if (!cancelando) setConfirmarSalida(false);
        }}
      />
    </>
  );
}
