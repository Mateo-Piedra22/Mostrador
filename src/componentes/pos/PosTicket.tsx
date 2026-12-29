/**
 * Cabecera compacta y lista scrollable de renglones del ticket del POS.
 * Incluye badge real de turno de caja, CTA `"Abrir caja"`, variantes, series (en `nota`)
 * y nota editable por renglón.
 */

import { useState } from "react";
import {
  FileText,
  Minus,
  Pause,
  Plus,
  Printer,
  ShoppingCart,
  StickyNote,
  Trash2,
} from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import { EmptyState } from "../ui/EmptyState";
import { formatearCentavosEs, formatearMilesimasEs } from "../../lib/dinero";
import type { SerieProducto, VarianteProducto } from "../../lib/catalogo";
import { calcularTotalLinea } from "../../lib/dinero";
import type { LineaCarrito, ProductoPos } from "../../lib/transacciones";
import { formatearEtiquetaVariante, type EstadoTurnoPos } from "./posCalculos";

export interface PosTicketHeaderProps {
  cantidadLineas: number;
  estadoTurno: EstadoTurnoPos;
  enTauri: boolean;
  turnoId: number | null;
  notaAbierta: boolean;
  tieneNota: boolean;
  puedeReimprimir: boolean;
  onAbrirCaja: () => void;
  onToggleNota: () => void;
  onVaciar: () => void;
  onAparcar: () => void;
  onGuardarPresupuesto: () => void;
  onReimprimir: () => void;
}

export function PosTicketHeader({
  cantidadLineas,
  estadoTurno,
  enTauri,
  turnoId,
  notaAbierta,
  tieneNota,
  puedeReimprimir,
  onAbrirCaja,
  onToggleNota,
  onVaciar,
  onAparcar,
  onGuardarPresupuesto,
  onReimprimir,
}: PosTicketHeaderProps) {
  return (
    <div className="pos-ticket-head">
      <div className="pos-ticket-titulo-wrap">
        <ShoppingCart size={15} aria-hidden="true" />
        <strong className="pos-ticket-titulo">Ticket ({cantidadLineas})</strong>
        {enTauri && estadoTurno === "abierta" && (
          <BadgeEstado
            tono="ok"
            className="pos-turno-badge"
          >
            {turnoId ? `Caja #${turnoId}` : "Caja abierta"}
          </BadgeEstado>
        )}
        {enTauri && estadoTurno === "cerrada" && (
          <button
            type="button"
            className="btn btn-sm pos-btn-abrir-caja"
            onClick={onAbrirCaja}
          >
            Abrir caja
          </button>
        )}
      </div>

      <div className="pos-ticket-acciones">
        <button
          type="button"
          className={`btn btn-ghost btn-sm btn-icon ${notaAbierta ? "btn-filtros-con-activos" : ""}`}
          aria-label="Nota del ticket"
          title={tieneNota ? "Ver o editar nota del ticket" : "Agregar nota al ticket"}
          aria-expanded={notaAbierta}
          onClick={onToggleNota}
        >
          <StickyNote size={15} aria-hidden="true" />
          {tieneNota && <span className="pos-nota-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon"
          aria-label="Dejar en espera"
          title="Dejar en espera (F6)"
          onClick={onAparcar}
        >
          <Pause size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon"
          aria-label="Guardar presupuesto"
          title="Guardar presupuesto (F9)"
          onClick={onGuardarPresupuesto}
        >
          <FileText size={15} aria-hidden="true" />
        </button>
        {puedeReimprimir && (
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            aria-label="Reimprimir último comprobante (F10)"
            title="Reimprimir último (F10)"
            onClick={onReimprimir}
          >
            <Printer size={15} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon pos-btn-vaciar"
          aria-label="Vaciar"
          title="Vaciar ticket"
          disabled={cantidadLineas === 0}
          onClick={onVaciar}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export interface PosTicketLineasProps {
  lineas: LineaCarrito[];
  lineasConLista: LineaCarrito[];
  productosPorId: Map<number, ProductoPos>;
  lineasConExcesoStock: Map<string, number>;
  cantidadesDraft: Record<string, string>;
  lineaFlashId: string | null;
  variantesActivas: boolean;
  seriesActivas: boolean;
  variantesPorProducto: Record<number, VarianteProducto[]>;
  seriesPorProducto: Record<number, SerieProducto[]>;
  onSolicitarVariantes: (productoId: number) => void;
  onSolicitarSeries: (productoId: number) => void;
  stockRestanteDe: (
    p: ProductoPos,
    lineasActuales: LineaCarrito[],
    varianteId?: number | null,
  ) => number | null;
  onCambiarCantidad: (lineaId: string, deltaMilli: number) => void;
  onDraftCantidadChange: (lineaId: string, valor: string) => void;
  onFijarCantidad: (lineaId: string, valor: string) => void;
  onDescartarDraftCantidad: (lineaId: string) => void;
  onAjustarAStock: (lineaId: string, maxMilli: number) => void;
  onEliminarLinea: (lineaId: string) => void;
  onCambiarNotaLinea: (lineaId: string, nota: string) => void;
  onSeleccionarVarianteLinea: (lineaId: string, variante: VarianteProducto | null) => void;
  onSeleccionarSerieLinea: (lineaId: string, serie: SerieProducto | null) => void;
}

export function PosTicketLineas({
  lineas,
  lineasConLista,
  productosPorId,
  lineasConExcesoStock,
  cantidadesDraft,
  lineaFlashId,
  variantesActivas,
  seriesActivas,
  variantesPorProducto,
  seriesPorProducto,
  onSolicitarVariantes,
  onSolicitarSeries,
  stockRestanteDe,
  onCambiarCantidad,
  onDraftCantidadChange,
  onFijarCantidad,
  onDescartarDraftCantidad,
  onAjustarAStock,
  onEliminarLinea,
  onCambiarNotaLinea,
  onSeleccionarVarianteLinea,
  onSeleccionarSerieLinea,
}: PosTicketLineasProps) {
  const [detalleAbiertoIds, setDetalleAbiertoIds] = useState<Record<string, boolean>>({});

  function toggleDetalle(linea: LineaCarrito) {
    const abierto = Boolean(detalleAbiertoIds[linea.linea_id]);
    const siguiente = !abierto;
    setDetalleAbiertoIds((prev) => ({ ...prev, [linea.linea_id]: siguiente }));
    if (siguiente && linea.producto_id !== null) {
      const prod = productosPorId.get(linea.producto_id);
      // M13: si el producto quedó oculto por el filtro/tope, igual pedir variantes y series.
      if (variantesActivas && (prod ? prod.tiene_variantes || linea.variante_id != null : true)) {
        onSolicitarVariantes(linea.producto_id);
      }
      if (seriesActivas) {
        onSolicitarSeries(linea.producto_id);
      }
    }
  }

  return (
    <div className="pos-ticket-scroll">
      {lineas.length === 0 ? (
        <EmptyState
          titulo="Ticket vacío"
          descripcion="Escaneá un código o tocá un producto para empezar."
        />
      ) : (
        lineasConLista.map((l) => {
          const subtotalLinea = calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli);
          const prod = l.producto_id !== null ? productosPorId.get(l.producto_id) : undefined;
          const restante = prod ? stockRestanteDe(prod, lineas, l.variante_id ?? null) : null;
          const maxExcedido = lineasConExcesoStock.get(l.linea_id);
          const sinMasStock = restante !== null && restante <= 0;
          const pasoBase = prod && prod.paso_milli > 0 ? prod.paso_milli : (l.paso_milli ?? 0);
          const paso = pasoBase > 0 ? pasoBase : 1000;
          const permiteDecimales = prod ? prod.permite_decimales : Boolean(l.permite_decimales);
          const labelRestar =
            paso === 1000
              ? `Restar uno de ${l.nombre}`
              : `Restar ${formatearMilesimasEs(paso)} ${l.unidad} de ${l.nombre}`;
          const labelSumar =
            paso === 1000
              ? `Sumar uno de ${l.nombre}`
              : `Sumar ${formatearMilesimasEs(paso)} ${l.unidad} de ${l.nombre}`;
          const tieneVar = Boolean(variantesActivas && prod?.tiene_variantes && l.producto_id !== null);
          const varsProd = l.producto_id !== null ? (variantesPorProducto[l.producto_id] ?? []) : [];
          const seriesProd = l.producto_id !== null ? (seriesPorProducto[l.producto_id] ?? []) : [];
          const detalleAbierto = Boolean(detalleAbiertoIds[l.linea_id]);

          return (
            <div
              key={l.linea_id}
              className={`pos-linea-row ${lineaFlashId === l.linea_id ? "item-recien-agregado" : ""} ${maxExcedido !== undefined ? "con-error-stock" : ""}`}
            >
              <div className="pos-linea-info">
                <div className="pos-linea-nombre" dir="auto">
                  {l.nombre}
                  {l.variante && <span className="pos-linea-variante"> · {l.variante}</span>}
                </div>
                <div className="mono pos-linea-meta">
                  {formatearCentavosEs(l.precio_unit_centavos)} ×{" "}
                  {formatearMilesimasEs(l.cantidad_milli)} {l.unidad}
                  {maxExcedido !== undefined && (
                    <span className="pos-linea-stock-err">
                      {" "}
                      · Disp. {formatearMilesimasEs(maxExcedido)}
                    </span>
                  )}
                </div>
                {l.nota.trim() && !detalleAbierto && (
                  <div className="pos-linea-nota-resumen" title={l.nota}>
                    {`Nota: ${l.nota}`}
                  </div>
                )}
                {l.serie && !detalleAbierto && (
                  <div className="pos-linea-nota-resumen" title={l.serie}>
                    {`Serie: ${l.serie}`}
                  </div>
                )}
                {maxExcedido !== undefined && (
                  <button
                    type="button"
                    className="btn btn-sm pos-linea-ajuste-btn"
                    onClick={() => onAjustarAStock(l.linea_id, maxExcedido)}
                  >
                    {maxExcedido <= 0
                      ? "Quitar (sin stock)"
                      : `Ajustar a ${formatearMilesimasEs(maxExcedido)}`}
                  </button>
                )}
              </div>

              <div className="pos-linea-der">
                <strong className="mono pos-linea-subtotal">
                  {formatearCentavosEs(subtotalLinea)}
                </strong>
                <div className="pos-linea-controles">
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    aria-label={labelRestar}
                    onClick={() => onCambiarCantidad(l.linea_id, -paso)}
                  >
                    <Minus size={13} aria-hidden="true" />
                  </button>
                  <input
                    type="text"
                    inputMode={permiteDecimales ? "decimal" : "numeric"}
                    className="pos-linea-cant mono"
                    aria-label={`Cantidad de ${l.nombre}`}
                    value={cantidadesDraft[l.linea_id] ?? formatearMilesimasEs(l.cantidad_milli)}
                    onChange={(e) => onDraftCantidadChange(l.linea_id, e.target.value)}
                    onBlur={(e) => onFijarCantidad(l.linea_id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        onDescartarDraftCantidad(l.linea_id);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    disabled={sinMasStock}
                    title={sinMasStock ? "No queda más stock disponible para agregar." : labelSumar}
                    aria-label={labelSumar}
                    onClick={() => onCambiarCantidad(l.linea_id, paso)}
                  >
                    <Plus size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm btn-icon ${detalleAbierto || l.nota.trim() || tieneVar ? "pos-linea-detalle-activo" : ""}`}
                    aria-label={`Opciones de ${l.nombre}`}
                    aria-expanded={detalleAbierto}
                    title={
                      tieneVar || seriesActivas
                        ? "Variante, serie o nota del renglón"
                        : "Nota del renglón"
                    }
                    onClick={() => toggleDetalle(l)}
                  >
                    <StickyNote size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-icon"
                    aria-label={`Quitar ${l.nombre}`}
                    onClick={() => onEliminarLinea(l.linea_id)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {detalleAbierto && (
                <div className="pos-linea-extras">
                  {variantesActivas && (prod ? prod.tiene_variantes || l.variante_id != null : true) && (
                    <div className="pos-linea-extra-campo">
                      <label htmlFor={`pos-var-${l.linea_id}`}>Variante</label>
                      <select
                        id={`pos-var-${l.linea_id}`}
                        className="pos-ctrl-compacto"
                        value={l.variante_id ?? ""}
                        onChange={(e) => {
                          const idSel = e.target.value ? Number(e.target.value) : null;
                          const encontrada =
                            idSel !== null
                              ? (varsProd.find((v) => v.id === idSel) ?? null)
                              : null;
                          onSeleccionarVarianteLinea(l.linea_id, encontrada);
                        }}
                      >
                        <option value="">Sin variante específica</option>
                        {varsProd
                          .filter((v) => v.activa)
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {formatearEtiquetaVariante(v.atributos_json, v.sku_variante)}
                              {v.precio_extra_centavos !== 0
                                ? ` (${v.precio_extra_centavos > 0 ? "+" : ""}${formatearCentavosEs(v.precio_extra_centavos)})`
                                : ""}
                              {` · Disp. ${formatearMilesimasEs(v.stock_milli)}`}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  {seriesActivas && (prod ? seriesProd.length > 0 || l.serie_id != null : true) && (
                    <div className="pos-linea-extra-campo">
                      <label htmlFor={`pos-serie-${l.linea_id}`}>Serie disponible</label>
                      <select
                        id={`pos-serie-${l.linea_id}`}
                        className="pos-ctrl-compacto mono"
                        value={l.serie_id ?? ""}
                        onChange={(e) => {
                          const idSel = e.target.value ? Number(e.target.value) : null;
                          const encontrada =
                            idSel !== null
                              ? (seriesProd.find((s) => s.id === idSel) ?? null)
                              : null;
                          onSeleccionarSerieLinea(l.linea_id, encontrada);
                        }}
                      >
                        <option value="">Asignar serie (opcional / FIFO)</option>
                        {seriesProd
                          .filter((s) => s.estado === "disponible")
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.serie}
                              {s.garantia_dias > 0 ? ` (${s.garantia_dias}d gar.)` : ""}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className="pos-linea-extra-campo pos-linea-extra-full">
                    <label htmlFor={`pos-nota-ln-${l.linea_id}`}>Nota del renglón</label>
                    <input
                      id={`pos-nota-ln-${l.linea_id}`}
                      type="text"
                      maxLength={160}
                      className="pos-ctrl-compacto"
                      placeholder="Observación del renglón…"
                      value={l.nota}
                      onChange={(e) => onCambiarNotaLinea(l.linea_id, e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
