/**
 * Botón compacto de alertas operativas y actualizaciones en la cabecera superior.
 * Reemplaza franjas horizontales invasivas para preservar el 100% de altura útil en POS.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertTriangle, Bell, Download, Info, X } from "lucide-react";
import type { VistaApp } from "../../lib/navegacion";
import type { AlertasOperativas } from "../../lib/soporte";
import type { EstadoActualizacion } from "../../lib/tauri";

interface ItemAlerta {
  id: string;
  tono: "err" | "warn" | "info";
  texto: string;
  accionLabel?: string;
  onAccion?: () => void;
  accionSecundariaLabel?: string;
  onAccionSecundaria?: () => void;
}

export function PopoverAlertas({
  enVistaPrevia,
  alertas,
  actualizacion,
  instalandoUpd,
  onIrAVista,
  onInstalarActualizacion,
  onDescartarActualizacion,
}: {
  enVistaPrevia: boolean;
  alertas: AlertasOperativas | null;
  actualizacion: EstadoActualizacion | null;
  instalandoUpd: boolean;
  onIrAVista: (vista: VistaApp) => void;
  onInstalarActualizacion: () => void;
  onDescartarActualizacion: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  const items = useMemo<ItemAlerta[]>(() => {
    const lista: ItemAlerta[] = [];
    if (enVistaPrevia) {
      lista.push({
        id: "preview",
        tono: "info",
        texto: "Vista previa sin base local. Los cambios no se guardan en esta sesión web.",
      });
    }
    if (alertas?.turno_dia_anterior) {
      lista.push({
        id: "turno-anterior",
        tono: "warn",
        texto: `Tenés un turno de caja abierto desde ${alertas.turno_abierto_desde ?? "ayer"}.`,
        accionLabel: "Ir a Caja",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("caja");
        },
      });
    }
    if (alertas && alertas.lotes_vencidos > 0) {
      lista.push({
        id: "lotes-vencidos",
        tono: "err",
        texto: `Hay ${alertas.lotes_vencidos} ${alertas.lotes_vencidos === 1 ? "lote vencido" : "lotes vencidos"} para revisar.`,
        accionLabel: "Revisar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("reportes");
        },
      });
    }
    if (alertas && alertas.lotes_por_vencer_30d > 0) {
      lista.push({
        id: "lotes-30d",
        tono: "warn",
        texto: `Hay ${alertas.lotes_por_vencer_30d} ${alertas.lotes_por_vencer_30d === 1 ? "lote" : "lotes"} por vencer en 30 días.`,
        accionLabel: "Revisar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("reportes");
        },
      });
    }
    if (
      alertas &&
      alertas.cert_arca_vence_dias !== null &&
      alertas.cert_arca_vence_dias !== undefined &&
      alertas.cert_arca_vence_dias <= 30
    ) {
      lista.push({
        id: "cert-arca",
        tono: alertas.cert_arca_vence_dias <= 15 ? "err" : "warn",
        texto:
          alertas.cert_arca_vence_dias < 0
            ? "El certificado de facturación electrónica está vencido."
            : `El certificado de facturación electrónica vence en ${alertas.cert_arca_vence_dias} ${alertas.cert_arca_vence_dias === 1 ? "día" : "días"}.`,
        accionLabel: "Renovar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("facturacion");
        },
      });
    }
    if (alertas && alertas.comprobantes_arca_error > 0) {
      lista.push({
        id: "arca-error",
        tono: "err",
        texto: `Hay ${alertas.comprobantes_arca_error} ${alertas.comprobantes_arca_error === 1 ? "comprobante pendiente" : "comprobantes pendientes"} con error.`,
        accionLabel: "Ver",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("facturacion");
        },
      });
    }
    if (alertas && alertas.productos_sin_stock > 0) {
      lista.push({
        id: "sin-stock",
        tono: "warn",
        texto: `${alertas.productos_sin_stock} ${alertas.productos_sin_stock === 1 ? "producto sin stock" : "productos sin stock"}.`,
        accionLabel: "Catálogo",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("productos");
        },
      });
    }
    if (alertas && alertas.productos_stock_bajo > 0) {
      lista.push({
        id: "bajo-stock",
        tono: "warn",
        texto: `${alertas.productos_stock_bajo} ${alertas.productos_stock_bajo === 1 ? "producto con stock bajo" : "productos con stock bajo"}.`,
        accionLabel: "Catálogo",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("productos");
        },
      });
    }
    if (alertas && alertas.respaldo_atrasado_horas !== null && alertas.respaldo_atrasado_horas >= 24) {
      lista.push({
        id: "respaldo",
        tono: "warn",
        texto: `Último respaldo hace ${alertas.respaldo_atrasado_horas} h.`,
        accionLabel: "Respaldos",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("configuracion");
        },
      });
    }
    if (actualizacion && actualizacion.disponible && actualizacion.version_nueva) {
      lista.push({
        id: "actualizacion",
        tono: "info",
        texto: `Nueva versión disponible: Mostrador v${actualizacion.version_nueva}.`,
        accionLabel: instalandoUpd ? "Instalando…" : "Actualizar",
        onAccion: () => {
          if (!instalandoUpd) onInstalarActualizacion();
        },
        accionSecundariaLabel: "Más tarde",
        onAccionSecundaria: onDescartarActualizacion,
      });
    }
    return lista;
  }, [
    actualizacion,
    alertas,
    enVistaPrevia,
    instalandoUpd,
    onDescartarActualizacion,
    onInstalarActualizacion,
    onIrAVista,
  ]);

  const tonoMayor: "err" | "warn" | "info" = items.some((i) => i.tono === "err")
    ? "err"
    : items.some((i) => i.tono === "warn")
      ? "warn"
      : "info";

  useEffect(() => {
    if (!abierto) return;
    function onDocClick(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setAbierto(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") setAbierto(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [abierto]);

  return (
    <div ref={wrapRef} className="popover-alertas-wrap">
      <button
        type="button"
        className={`btn btn-sm btn-alertas-trigger ${items.length > 0 ? `tono-${tonoMayor}` : "btn-ghost"}`}
        aria-expanded={abierto}
        aria-controls={popoverId}
        title={
          items.length === 0
            ? "Sin alertas operativas"
            : `${items.length} ${items.length === 1 ? "alerta activa" : "alertas activas"}`
        }
        onClick={() => setAbierto((v) => !v)}
      >
        <Bell size={15} aria-hidden="true" />
        <span className="sr-only">
          {items.length === 0 ? "Alertas del sistema (sin avisos)" : "Alertas del sistema "}
        </span>
        {items.length > 0 && (
          <span className={`alerta-badge-count tono-${tonoMayor}`}>{items.length}</span>
        )}
      </button>

      {abierto && (
        <div
          id={popoverId}
          className="popover-alertas"
          role="dialog"
          aria-label="Alertas operativas"
        >
          <div className="popover-alertas-head">
            <strong>Avisos y alertas ({items.length})</strong>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label="Cerrar alertas"
              onClick={() => setAbierto(false)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="popover-alertas-body">
            {items.length === 0 ? (
              <p className="texto-suave" style={{ padding: "8px 4px" }}>
                No hay alertas operativas activas.
              </p>
            ) : (
              items.map((it) => (
                <div key={it.id} className={`alerta-popover-item tono-${it.tono}`} role="status">
                  <div className="alerta-popover-texto">
                    {it.tono === "info" ? (
                      it.id === "actualizacion" ? (
                        <Download size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
                      ) : (
                        <Info size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
                      )
                    ) : (
                      <AlertTriangle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
                    )}
                    <span>{it.texto}</span>
                  </div>
                  {(it.accionLabel || it.accionSecundariaLabel) && (
                    <div className="acciones-fila" style={{ gap: 6 }}>
                      {it.accionLabel && it.onAccion && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={it.id === "actualizacion" && instalandoUpd}
                          onClick={it.onAccion}
                        >
                          {it.accionLabel}
                        </button>
                      )}
                      {it.accionSecundariaLabel && it.onAccionSecundaria && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={it.id === "actualizacion" && instalandoUpd}
                          onClick={it.onAccionSecundaria}
                        >
                          {it.accionSecundariaLabel}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
