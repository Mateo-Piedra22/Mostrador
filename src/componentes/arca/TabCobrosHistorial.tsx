/**
 * Pestaña de historial de cobros digitales (Transferencias 3.0 y Mercado Pago).
 */

import { RefreshCw } from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import type { GeometriaQr } from "../ui/CodigoQr";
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
    <section className="card form-stack">
      <div className="card-head">
        <h2>Historial de cobros digitales</h2>
        <button type="button" className="btn btn-sm" onClick={() => void onRecargar()}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Actualizar</span>
        </button>
      </div>
      <TablaDatos
        ariaLabel="Historial de cobros digitales"
        filas={historialCobros}
        obtenerClave={(c) => c.id}
        vacio="Todavía no hay cobros digitales registrados."
        columnas={[
          {
            clave: "fecha",
            titulo: "Fecha",
            render: (c) => <span className="mono">{c.creado_en}</span>,
          },
          { clave: "prov", titulo: "Medio", render: (c) => etiquetaProveedor(c.proveedor) },
          {
            clave: "ref",
            titulo: "Referencia",
            render: (c) => <span className="mono">{c.external_reference}</span>,
          },
          {
            clave: "monto",
            titulo: "Monto",
            alineacion: "right",
            render: (c) => <span className="mono">{formatearCentavosEs(c.monto_centavos)}</span>,
          },
          {
            clave: "estado",
            titulo: "Estado",
            render: (c) => <BadgeEstado tono={tonoCola(c.estado)}>{c.estado}</BadgeEstado>,
          },
          {
            clave: "acciones",
            titulo: "Acciones",
            render: (c) => (
              <div className="acciones-fila" style={{ gap: 4 }}>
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
                      className="btn btn-sm"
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
                      Cancelar
                    </button>
                  </>
                )}
                {c.qr_geometria && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onVerQr({
                        titulo: `QR ${c.external_reference}`,
                        payload: c.qr_payload,
                        geo: c.qr_geometria as GeometriaQr,
                      })
                    }
                  >
                    Ver QR
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />
    </section>
  );
}
