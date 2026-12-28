/**
 * Modal de cobro digital en vivo (`Transferencia 3.0 QR`, `Mercado Pago QR` o `Mercado Pago Point`).
 * Consulta el estado cada 3 segundos mientras permanezca `pendiente`.
 */

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { BadgeEstado } from "./BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./CodigoQr";
import {
  cancelarCobroDigital,
  consultarEstadoCobroDigital,
  type CobroDigital,
  type EstadoCobroDigital,
} from "../../lib/arca";
import { formatearCentavosEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";

function tonoEstadoCobro(estado: EstadoCobroDigital) {
  if (estado === "aprobado") return "ok" as const;
  if (estado === "pendiente") return "warn" as const;
  if (estado === "rechazado" || estado === "vencido") return "err" as const;
  return "neutro" as const;
}

export function ModalCobroDigital({
  abierto,
  titulo,
  montoCentavos,
  payload,
  geometria,
  cobroInicial,
  onAprobado,
  onCerrar,
}: {
  abierto: boolean;
  titulo: string;
  montoCentavos: number;
  payload: string;
  geometria: GeometriaQr | null;
  cobroInicial: CobroDigital | null;
  onAprobado?: ((cobro: CobroDigital) => void) | undefined;
  onCerrar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onAprobadoRef = useRef(onAprobado);
  onAprobadoRef.current = onAprobado;
  const [cobro, setCobro] = useState<CobroDigital | null>(cobroInicial);
  const [cancelando, setCancelando] = useState(false);

  useEffect(() => {
    setCobro(cobroInicial);
  }, [cobroInicial]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierto && !dlg.open) dlg.showModal();
    if (!abierto && dlg.open) dlg.close();
  }, [abierto]);

  useEffect(() => {
    if (!abierto || !cobro || cobro.estado !== "pendiente") return;
    const id = cobro.id;
    const timer = window.setInterval(() => {
      void consultarEstadoCobroDigital(id)
        .then((actual) => {
          setCobro(actual);
          if (actual.estado === "aprobado") {
            toast.success("Cobro aprobado.");
            onAprobadoRef.current?.(actual);
          } else if (actual.estado === "rechazado") {
            toast.error("El cobro fue rechazado.");
          } else if (actual.estado === "vencido") {
            toast.warning("El cobro venció sin acreditarse.");
          }
        })
        .catch(() => {
          // Reintenta en el próximo ciclo sin interrumpir al cliente frente al QR.
        });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [abierto, cobro]);

  async function manejarCancelar() {
    if (!cobro) {
      onCerrar();
      return;
    }
    setCancelando(true);
    try {
      const res = await cancelarCobroDigital(cobro.id);
      setCobro(res);
      toast.info("Cobro cancelado.");
      onCerrar();
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo cancelar el cobro."));
    } finally {
      setCancelando(false);
    }
  }

  const qrGeo = cobro?.qr_geometria ?? geometria;
  const qrTxt = cobro?.qr_payload || payload;

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="titulo-cobro-digital"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
    >
      <div className="modal-head">
        <h2 id="titulo-cobro-digital">{titulo}</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Cerrar cobro digital"
          onClick={onCerrar}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body form-stack" style={{ alignItems: "center", textAlign: "center" }}>
        <div className="pos-total-monto">{formatearCentavosEs(montoCentavos)}</div>
        {cobro && (
          <BadgeEstado tono={tonoEstadoCobro(cobro.estado)}>
            {cobro.estado.charAt(0).toUpperCase() + cobro.estado.slice(1)}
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

        {cobro?.ultimo_error && (
          <div className="alerta err" role="alert">
            <span>{cobro.ultimo_error}</span>
          </div>
        )}
      </div>

      <div className="modal-foot">
        {cobro && cobro.estado === "pendiente" && (
          <button
            type="button"
            className="btn btn-peligro btn-sm"
            disabled={cancelando}
            onClick={() => void manejarCancelar()}
          >
            {cancelando ? "Cancelando…" : "Cancelar cobro"}
          </button>
        )}
        <button type="button" className="btn btn-primario btn-sm" onClick={onCerrar}>
          {cobro?.estado === "aprobado" ? "Continuar" : "Cerrar"}
        </button>
      </div>
    </dialog>
  );
}
