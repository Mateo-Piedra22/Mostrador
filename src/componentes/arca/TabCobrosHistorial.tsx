/**
 * Pestaña de historial de cobros digitales (Transferencias 3.0 y Mercado Pago).
 */

import { Ban, QrCode, RefreshCw } from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import type { GeometriaQr } from "../ui/CodigoQr";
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
  return (
    <SeccionCard
      titulo="Historial de cobros digitales"
      acciones={
        <button type="button" className="btn btn-sm" onClick={() => void onRecargar()}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Actualizar</span>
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
                      onClick={() =>
                        void consultarEstadoCobroDigital(c.id)
                          .then(() => {
                            emitirDatosActualizados();
                            return onRecargar();
                          })
                          .catch((err) =>
                            notificar({
                              id: `cobro-consulta-${c.id}-err`,
                              tono: "error",
                              texto: extraerMensajeError(err, "No se pudo consultar el estado."),
                            }),
                          )
                      }
                    >
                      Consultar
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      title={`Cancelar cobro ${c.external_reference}`}
                      aria-label={`Cancelar cobro ${c.external_reference}`}
                      onClick={() =>
                        void cancelarCobroDigital(c.id)
                          .then(() => {
                            emitirDatosActualizados();
                            return onRecargar();
                          })
                          .catch((err) =>
                            notificar({
                              id: `cobro-cancelar-${c.id}-err`,
                              tono: "error",
                              texto: extraerMensajeError(err, "No se pudo cancelar."),
                            }),
                          )
                      }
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
    </SeccionCard>
  );
}
