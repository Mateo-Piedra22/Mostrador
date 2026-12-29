/**
 * Modal `<dialog>` nativo de vista previa e impresión para comprobantes `58mm`, `80mm`, `A4`,
 * tickets de cambio y reportes `Z`. Permite imprimir vía navegador (`window.print()`) o
 * enviar bytes RAW ESC/POS a la impresora térmica configurada en Windows.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import {
  ComprobanteImprimible,
  imprimirConModo,
  type AnchoComprobante,
  type DatosComprobante,
  type ModoImpresionPagina,
} from "./ComprobanteImprimible";
import { extraerMensajeError } from "../../lib/ipc";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { useModalAccesible } from "../ui/useModalAccesible";

function anchoAModoPagina(ancho: AnchoComprobante): ModoImpresionPagina {
  if (ancho === "58mm") return "ticket-58";
  if (ancho === "80mm") return "ticket-80";
  return "comprobante-a4";
}

export function ModalComprobante({
  abierto,
  datos,
  anchoInicial = "80mm",
  titulo = "Vista previa e impresión",
  onCerrar,
  onImprimirDirecto,
}: {
  abierto: boolean;
  datos: DatosComprobante | null;
  anchoInicial?: AnchoComprobante | undefined;
  titulo?: string | undefined;
  onCerrar: () => void;
  onImprimirDirecto?: ((ancho: AnchoComprobante, esCambio: boolean) => Promise<string>) | undefined;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const modoPrevioRef = useRef<string | undefined>(undefined);
  const aplicoModoBeforePrintRef = useRef(false);
  const [ancho, setAncho] = useState<AnchoComprobante>(anchoInicial);
  const [verCambio, setVerCambio] = useState(false);
  const [imprimiendo, setImprimiendo] = useState(false);
  const [estado, setEstado] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const visible = Boolean(abierto && datos);

  useEffect(() => {
    setAncho(anchoInicial);
    setVerCambio(datos?.modo === "cambio");
    setEstado(null);
  }, [abierto, anchoInicial, datos?.id, datos?.modo]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (visible) {
      if (!dlg.open) {
        dlg.returnValue = "";
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    root.dataset.comprobanteAbierto = "1";

    // Sincroniza el formato al imprimir desde teclado (Ctrl+P) sin pisar imprimirConModo().
    const alAntesDeImprimir = () => {
      if (root.dataset.printModeManual) return;
      modoPrevioRef.current = root.dataset.printMode;
      root.dataset.printMode = anchoAModoPagina(ancho);
      aplicoModoBeforePrintRef.current = true;
    };
    const alDespuesDeImprimir = () => {
      if (!aplicoModoBeforePrintRef.current) return;
      if (modoPrevioRef.current) {
        root.dataset.printMode = modoPrevioRef.current;
      } else {
        delete root.dataset.printMode;
      }
      modoPrevioRef.current = undefined;
      aplicoModoBeforePrintRef.current = false;
    };

    window.addEventListener("beforeprint", alAntesDeImprimir);
    window.addEventListener("afterprint", alDespuesDeImprimir);
    return () => {
      window.removeEventListener("beforeprint", alAntesDeImprimir);
      window.removeEventListener("afterprint", alDespuesDeImprimir);
      alDespuesDeImprimir();
      delete root.dataset.comprobanteAbierto;
    };
  }, [visible, ancho]);

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto: visible,
    contenedor: ref,
    alEscape: onCerrar,
  });

  if (!datos) return null;

  const datosEfectivos: DatosComprobante =
    verCambio && datos.modo === "venta" ? { ...datos, modo: "cambio" } : datos;

  async function manejarDirecto() {
    if (!onImprimirDirecto) return;
    setImprimiendo(true);
    setEstado(null);
    try {
      const msg = await onImprimirDirecto(ancho, datosEfectivos.modo === "cambio");
      setEstado({ tipo: "ok", texto: msg || "Enviado a la impresora térmica." });
    } catch (err) {
      setEstado({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo imprimir en la impresora configurada."),
      });
    } finally {
      setImprimiendo(false);
    }
  }

  const contenido = (
    <dialog
      ref={ref}
      className="modal modal-comprobante"
      aria-labelledby="titulo-modal-comp"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
    >
      <div className="modal-head no-print">
        <h2 id="titulo-modal-comp">{titulo}</h2>
        <button type="button" className="btn btn-sm" onClick={onCerrar} aria-label="Cerrar vista previa">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body form-stack">
        <div className="acciones-fila no-print" style={{ justifyContent: "space-between" }}>
          <div className="acciones-fila" role="group" aria-label="Formato de papel">
            {(["58mm", "80mm", "a4"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                className={`btn btn-sm ${ancho === fmt ? "btn-primario" : ""}`}
                aria-pressed={ancho === fmt}
                onClick={() => setAncho(fmt)}
              >
                {fmt === "a4" ? "A4" : fmt}
              </button>
            ))}
          </div>

          {datos.modo === "venta" && (
            <label className="check-inline">
              <input
                type="checkbox"
                checked={verCambio}
                onChange={(e) => setVerCambio(e.target.checked)}
              />
              <span>Ticket de cambio (sin precios)</span>
            </label>
          )}
        </div>

        {estado && (
          <AvisoEnLinea tono={estado.tipo} className="no-print">
            {estado.texto}
          </AvisoEnLinea>
        )}

        <div className="comp-preview-marco">
          <ComprobanteImprimible datos={datosEfectivos} ancho={ancho} />
        </div>
      </div>

      <div className="modal-foot no-print">
        <button type="button" className="btn" onClick={onCerrar}>
          Cerrar
        </button>
        {onImprimirDirecto && ancho !== "a4" && (
          <button
            type="button"
            className="btn"
            disabled={imprimiendo}
            onClick={() => void manejarDirecto()}
          >
            <Printer size={15} aria-hidden="true" />
            <span>{imprimiendo ? "Imprimiendo…" : `Imprimir directo (${ancho})`}</span>
          </button>
        )}
        <button
          type="button"
          className="btn btn-primario"
          onClick={() => imprimirConModo(anchoAModoPagina(ancho))}
        >
          <Printer size={15} aria-hidden="true" />
          <span>Imprimir / Guardar PDF ({ancho === "a4" ? "A4" : ancho})</span>
        </button>
      </div>
    </dialog>
  );

  // Renderiza en `document.body` para que `@media print` oculte el fondo sin ocultar el comprobante.
  return createPortal(contenido, document.body);
}
