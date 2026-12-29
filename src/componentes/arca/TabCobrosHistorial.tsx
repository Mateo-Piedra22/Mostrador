/**
 * Pestaña de historial de cobros digitales (Transferencias 3.0 y Mercado Pago).
 */

import { useState } from "react";
import { Ban, QrCode, RefreshCw } from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import type { GeometriaQr } from "../ui/CodigoQr";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import {
  cancelarCobroDigital,
  consultarEstadoCobroDigital,
  type CobroDigital,
} from "../../lib/arca";
import { notificar } from "../../lib/avisos";
import { formatearCentavosEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";
import type { QrModalData } from "./TabColaArca";
import { etiquetaProveedor, tonoCola } from "./utilidadesArca";

export function TabCobrosHistorial({
  historialCobros,
  onRecargar,
  onVerQr,
}: {
  historialCobros: CobroDigital[];
  onRecargar: () => Promise<void>;
  onVerQr: (qr: QrModalData) => void;
}) {
  const [accionEnCursoId, setAccionEnCursoId] = useState<number | null>(null);
  const [recargando, setRecargando] = useState(false);
  const [cobroACancelar, setCobroACancelar] = useState<CobroDigital | null>(null);

  async function manejarRecargar() {
    if (recargando) return;
    setRecargando(true);
    try {
      await onRecargar();
    } finally {
      setRecargando(false);
    }
  }

  async function manejarConsultar(cobro: CobroDigital) {
    if (accionEnCursoId !== null) return;
    setAccionEnCursoId(cobro.id);
    try {
      await consultarEstadoCobroDigital(cobro.id);
      emitirDatosActualizados();
      await onRecargar();
    } catch (err) {
      notificar({
        id: `cobro-consulta-${cobro.id}-err`,
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo consultar el estado."),
      });
    } finally {
      setAccionEnCursoId(null);
    }
  }

  async function confirmarCancelarCobro() {
    if (!cobroACancelar || accionEnCursoId !== null) return;
    const cobro = cobroACancelar;
    setAccionEnCursoId(cobro.id);
    try {
      await cancelarCobroDigital(cobro.id);
      setCobroACancelar(null);
      notificar({
        id: `cobro-cancelar-${cobro.id}-ok`,
        tono: "exito",
        texto: `Cobro ${cobro.external_reference} cancelado.`,
      });
      emitirDatosActualizados();
      await onRecargar();
    } catch (err) {
      notificar({
        id: `cobro-cancelar-${cobro.id}-err`,
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo cancelar."),
      });
    } finally {
      setAccionEnCursoId(null);
    }
  }

  const ocupado = accionEnCursoId !== null || recargando;

  return (
    <SeccionCard
      titulo="Historial de cobros digitales"
      acciones={
        <button
          type="button"
          className="btn btn-sm"
          disabled={ocupado}
          onClick={() => void manejarRecargar()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{recargando ? "Actualizando…" : "Actualizar"}</span>
        </button>
      }
    >
      <TablaDatos
        ariaLabel="Historial de cobros digitales"
        filas={historialCobros}
        obtenerClave={(c) => c.id}
        vacio="Todavía no hay cobros digitales registrados."
        columnas={[
          {
            clave: "fecha",
            titulo: "Fecha",
            tipo: "codigo",
            render: (c) => c.creado_en,
          },
          {
            clave: "prov",
            titulo: "Medio",
            nowrap: true,
            render: (c) => etiquetaProveedor(c.proveedor),
          },
          {
            clave: "ref",
            titulo: "Referencia",
            tipo: "codigo",
            ocultarEnMovil: true,
            render: (c) => c.external_reference,
          },
          {
            clave: "monto",
            titulo: "Monto",
            tipo: "numero",
            render: (c) => formatearCentavosEs(c.monto_centavos),
          },
          {
            clave: "estado",
            titulo: "Estado",
            tipo: "estado",
            render: (c) => <BadgeEstado tono={tonoCola(c.estado)}>{c.estado}</BadgeEstado>,
          },
          {
            clave: "acciones",
            titulo: "Acciones",
            tipo: "acciones",
            render: (c) => (
              <div className="acciones-fila">
                {c.estado === "pendiente" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={accionEnCursoId !== null}
                      onClick={() => void manejarConsultar(c)}
                    >
                      {accionEnCursoId === c.id ? "Consultando…" : "Consultar"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      disabled={accionEnCursoId !== null}
                      title={`Cancelar cobro ${c.external_reference}`}
                      aria-label={`Cancelar cobro ${c.external_reference}`}
                      onClick={() => setCobroACancelar(c)}
                    >
                      <Ban size={15} aria-hidden="true" />
                    </button>
                  </>
                )}
                {c.qr_geometria && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    title={`Ver QR ${c.external_reference}`}
                    aria-label={`Ver QR ${c.external_reference}`}
                    onClick={() =>
                      onVerQr({
                        titulo: `QR ${c.external_reference}`,
                        payload: c.qr_payload,
                        geo: c.qr_geometria as GeometriaQr,
                      })
                    }
                  >
                    <QrCode size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />

      <DialogoConfirmacion
        abierto={cobroACancelar !== null}
        titulo={
          cobroACancelar
            ? `Cancelar cobro ${cobroACancelar.external_reference}`
            : "Cancelar cobro digital"
        }
        descripcion={
          cobroACancelar
            ? `Se cancelará la orden pendiente por ${formatearCentavosEs(cobroACancelar.monto_centavos)} en ${etiquetaProveedor(cobroACancelar.proveedor)}. Esta acción no se puede deshacer.`
            : ""
        }
        etiquetaConfirmar="Cancelar cobro"
        etiquetaCancelar="Volver"
        peligroso
        procesando={accionEnCursoId !== null}
        onConfirmar={() => void confirmarCancelarCobro()}
        onCancelar={() => {
          if (accionEnCursoId === null) setCobroACancelar(null);
        }}
      />
    </SeccionCard>
  );
}
