/**
 * Footer de cobro fijo del POS y barra de atajos `.pos-shortcuts` completa (sin recorte de `F12`).
 * Los controles secundarios viven en `.pos-footer-opciones` scrollable para garantizar >= 220px
 * de carrito en `720px` de alto, manteniendo siempre visibles `Total` y `Confirmar venta (F12)`.
 */

import { useState, type RefObject } from "react";
import { QrCode, ReceiptText, ShieldCheck, Trash2 } from "lucide-react";
import { Combobox } from "../ui/Combobox";
import { MoneyInput } from "../ui/MoneyInput";
import { formatearBpsEs, formatearCentavosEs } from "../../lib/dinero";
import type { ListaPrecio } from "../../lib/catalogo";
import type { MedioPago } from "../../lib/transacciones";
import {
  centavosAInputEs,
  esCodigoCobroDigital,
  parsearCuotasCsv,
  type CalculoCobroPos,
  type EstadoTurnoPos,
  type TramoPagoUi,
} from "./posCalculos";

export interface PosFooterCobroProps {
  clienteRef: RefObject<HTMLDivElement | null>;
  descRef: RefObject<HTMLInputElement | null>;
  cobrarBtnRef: RefObject<HTMLButtonElement | null>;
  notaAbierta: boolean;
  nota: string;
  onNotaChange: (txt: string) => void;
  onNotaBlur: () => void;
  opcionesClientes: Array<{
    valor: string;
    etiqueta: string;
    subtexto?: string | undefined;
    etiquetaExtra?: string | undefined;
  }>;
  clienteId: number | null;
  onCrearClienteRapido: (nombre: string) => void;
  onClienteChange: (id: number | null) => void;
  descuentoTexto: string;
  puedeDescuento: boolean;
  tokenAutorizacion: string | null;
  autorizadoPor: string | null;
  errorDescuento: string | null;
  onDescuentoChange: (txt: string) => void;
  onDescuentoBlur: () => void;
  onAbrirSupervisor: () => void;
  listasActivas: boolean;
  listasPrecios: ListaPrecio[];
  listaPrecioId: number | null;
  onListaPrecioChange: (id: number | null) => void;
  tramos: TramoPagoUi[];
  medios: MedioPago[];
  calculo: CalculoCobroPos;
  onCambiarCodigoTramo: (tramoId: string, codigo: string) => void;
  onCambiarMontoTramo: (tramoId: string, montoTexto: string) => void;
  onCambiarCuotasTramo: (tramoId: string, cuotas: number) => void;
  onCambiarReferenciaTramo: (tramoId: string, referencia: string) => void;
  onEliminarTramo: (tramoId: string) => void;
  onAgregarTramo: () => void;
  onCompletarResto: () => void;
  generandoCobro: boolean;
  onGenerarCobroDigital: (tramoId: string) => void;
  abonadoTexto: string;
  abonadoCentavos: number | null;
  vueltoOFaltante: number | null;
  billetesRapidos: number[];
  onAbonadoChange: (valor: string) => void;
  alertaRg5700: boolean;
  faltaClienteRequerido: boolean;
  cuentasCorrientesActivas: boolean;
  enTauri: boolean;
  estadoTurno: EstadoTurnoPos;
  onAbrirCaja: () => void;
  cobrando: boolean;
  hayExcesoStock: boolean;
  onCobrar: () => void;
}

export function PosFooterCobro({
  clienteRef,
  descRef,
  cobrarBtnRef,
  notaAbierta,
  nota,
  onNotaChange,
  onNotaBlur,
  opcionesClientes,
  clienteId,
  onCrearClienteRapido,
  onClienteChange,
  descuentoTexto,
  puedeDescuento,
  tokenAutorizacion,
  autorizadoPor,
  errorDescuento,
  onDescuentoChange,
  onDescuentoBlur,
  onAbrirSupervisor,
  listasActivas,
  listasPrecios,
  listaPrecioId,
  onListaPrecioChange,
  tramos,
  medios,
  calculo,
  onCambiarCodigoTramo,
  onCambiarMontoTramo,
  onCambiarCuotasTramo,
  onCambiarReferenciaTramo,
  onEliminarTramo,
  onAgregarTramo,
  onCompletarResto,
  generandoCobro,
  onGenerarCobroDigital,
  abonadoTexto,
  abonadoCentavos,
  vueltoOFaltante,
  billetesRapidos,
  onAbonadoChange,
  alertaRg5700,
  faltaClienteRequerido,
  cuentasCorrientesActivas,
  enTauri,
  estadoTurno,
  onAbrirCaja,
  cobrando,
  hayExcesoStock,
  onCobrar,
}: PosFooterCobroProps) {
  const [refsAbiertas, setRefsAbiertas] = useState<Record<string, boolean>>({});
  const efectivoInvalido =
    calculo.hayEfectivo &&
    calculo.montoEfectivo > 0 &&
    abonadoTexto.trim() !== "" &&
    abonadoCentavos === null;
  const efectivoInsuficiente =
    calculo.hayEfectivo &&
    calculo.montoEfectivo > 0 &&
    abonadoCentavos !== null &&
    abonadoCentavos > 0 &&
    abonadoCentavos < calculo.montoEfectivo;

  const primerTramoDigital = tramos.find((t) => esCodigoCobroDigital(t.codigo));
  const bloqueoCobro =
    cobrando ||
    hayExcesoStock ||
    Boolean(errorDescuento) ||
    calculo.pagoMixtoDescuadrado ||
    faltaClienteRequerido ||
    efectivoInvalido ||
    efectivoInsuficiente;

  const textoBotonCobrar = cobrando
    ? "Cobrando…"
    : errorDescuento
      ? "Revisar descuento"
      : calculo.pagoMixtoDescuadrado
        ? "Ajustar medios de pago"
        : faltaClienteRequerido
          ? "Seleccioná un cliente"
          : efectivoInvalido
            ? "Revisar efectivo"
            : efectivoInsuficiente
              ? "Efectivo insuficiente"
              : hayExcesoStock
                ? "Revisar stock antes de cobrar"
                : "Confirmar venta (F12)";

  const tituloBotonCobrar = cobrando
    ? "Confirmando la venta…"
    : errorDescuento
      ? errorDescuento
      : calculo.pagoMixtoDescuadrado
        ? "Los medios de pago deben cubrir exactamente el total."
        : faltaClienteRequerido
          ? "Este medio de pago requiere seleccionar un cliente."
          : efectivoInvalido
            ? "El importe abonado en efectivo no es válido."
            : efectivoInsuficiente
              ? "El efectivo abonado no cubre la porción en efectivo."
              : hayExcesoStock
                ? "Ajustá las cantidades que superan el stock disponible."
                : "Confirmar venta (F12)";

  return (
    <>
      <div className="pos-ticket-footer">
        <div className="pos-footer-opciones">
          {notaAbierta && (
            <div className="pos-nota-popover">
              <label htmlFor="pos-nota-ticket" className="pos-etiqueta-xs">
                Nota del ticket
              </label>
              <input
                id="pos-nota-ticket"
                type="text"
                maxLength={240}
                placeholder="Ej.: envío a domicilio, seña, referencia…"
                value={nota}
                onChange={(e) => onNotaChange(e.target.value)}
                onBlur={onNotaBlur}
                className="pos-ctrl-compacto"
              />
            </div>
          )}

          {enTauri && estadoTurno === "cerrada" && (
            <div className="alerta warn pos-turno-alerta" role="status">
              <span>Caja cerrada. Abrí un turno para cobrar.</span>
              <button type="button" className="btn btn-sm" onClick={onAbrirCaja}>
                Abrir caja
              </button>
            </div>
          )}

          <div className="pos-fila-nowrap">
            <div ref={clienteRef} className="pos-flex-1-min0">
              <Combobox
                ariaLabel="Cliente"
                opciones={opcionesClientes}
                valor={clienteId ? String(clienteId) : ""}
                placeholder="Consumidor final (F4)"
                onCrear={onCrearClienteRapido}
                onChange={(val) => onClienteChange(val ? Number(val) : null)}
              />
            </div>
            <div className="input-con-boton pos-desc-wrap">
              <div className="input-afijo pos-flex-1-min0">
                <input
                  ref={descRef}
                  type="text"
                  inputMode="decimal"
                  aria-label="Descuento porcentaje"
                  title="Descuento % (F8)"
                  placeholder="0"
                  disabled={!puedeDescuento && !tokenAutorizacion}
                  aria-invalid={errorDescuento ? true : undefined}
                  aria-describedby={errorDescuento ? "pos-desc-err" : undefined}
                  value={descuentoTexto}
                  onChange={(e) => onDescuentoChange(e.target.value)}
                  onBlur={onDescuentoBlur}
                  className="pos-ctrl-compacto pos-desc-input"
                />
                <span className="input-afijo-tag" aria-hidden="true">
                  %
                </span>
              </div>
              {!puedeDescuento && (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  aria-label="Autorizar descuento"
                  title="Autorizar descuento (F8)"
                  onClick={onAbrirSupervisor}
                >
                  <ShieldCheck size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {errorDescuento && (
            <span id="pos-desc-err" className="texto-err" role="alert">
              {errorDescuento}
            </span>
          )}

          {listasActivas && listasPrecios.length > 0 && (
            <select
              aria-label="Lista de precios"
              value={listaPrecioId ?? ""}
              onChange={(e) => onListaPrecioChange(e.target.value ? Number(e.target.value) : null)}
              className="pos-ctrl-compacto"
            >
              <option value="">Lista base</option>
              {listasPrecios.map((lp) => (
                <option key={lp.id} value={lp.id}>
                  {lp.nombre} ({formatearBpsEs(lp.ajuste_bps, 1)})
                </option>
              ))}
            </select>
          )}

          {autorizadoPor && (
            <small className="texto-suave">Autorizado por {autorizadoPor}.</small>
          )}

          <div className="pos-tramos-stack">
            {tramos.map((t, idx) => {
              const medio = medios.find((m) => m.codigo === t.codigo);
              const cuotasPermitidas = medio?.permite_cuotas
                ? parsearCuotasCsv(medio.cuotas_csv)
                : [1];
              const mostrarCuotas = Boolean(medio?.permite_cuotas && cuotasPermitidas.length > 1);
              const esDigital = esCodigoCobroDigital(t.codigo);
              const mostrarRef = Boolean(refsAbiertas[t.id] || t.referencia.trim());
              const ajusteTramo = calculo.ajustesPorTramo.find((a) => a.id === t.id);

              return (
                <div key={t.id} className="pos-tramo-bloque">
                  <div className="pos-tramo-fila">
                    <select
                      aria-label={`Medio de pago ${idx + 1}`}
                      value={t.codigo}
                      className="pos-ctrl-compacto pos-tramo-select"
                      onChange={(e) => onCambiarCodigoTramo(t.id, e.target.value)}
                    >
                      {medios.map((m) => (
                        <option key={m.codigo} value={m.codigo}>
                          {m.nombre}
                          {m.ajuste_bps !== 0
                            ? ` (${m.ajuste_bps > 0 ? "+" : ""}${formatearBpsEs(m.ajuste_bps, 1)})`
                            : ""}
                        </option>
                      ))}
                    </select>

                    {mostrarCuotas && (
                      <select
                        aria-label={`Cuotas para medio de pago ${idx + 1}`}
                        className="pos-ctrl-compacto pos-tramo-cuotas mono"
                        value={t.cuotas}
                        onChange={(e) => onCambiarCuotasTramo(t.id, Number(e.target.value))}
                      >
                        {cuotasPermitidas.map((c) => (
                          <option key={c} value={c}>
                            {c} {c === 1 ? "cuota" : "cuotas"}
                          </option>
                        ))}
                      </select>
                    )}

                    {tramos.length > 1 && (
                      <div className="pos-tramo-monto">
                        <MoneyInput
                          ariaLabel={`Monto para medio de pago ${idx + 1}`}
                          placeholder="0,00"
                          valor={t.montoTexto}
                          onChange={(v) => onCambiarMontoTramo(t.id, v)}
                        />
                      </div>
                    )}

                    {!medio?.impacta_caja_fisica && (
                      <button
                        type="button"
                        className={`btn btn-ghost btn-sm btn-icon ${mostrarRef ? "btn-filtros-con-activos" : ""}`}
                        aria-label={`Referencia o cupón para medio de pago ${idx + 1}`}
                        aria-expanded={mostrarRef}
                        title="Referencia / cupón / comprobante"
                        onClick={() =>
                          setRefsAbiertas((prev) => ({ ...prev, [t.id]: !prev[t.id] }))
                        }
                      >
                        <ReceiptText size={13} aria-hidden="true" />
                      </button>
                    )}

                    {tramos.length > 1 && esDigital && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-icon"
                        disabled={generandoCobro}
                        aria-label={`Generar cobro digital para medio de pago ${idx + 1}`}
                        title="Generar cobro digital por este tramo"
                        onClick={() => onGenerarCobroDigital(t.id)}
                      >
                        <QrCode size={13} aria-hidden="true" />
                      </button>
                    )}

                    {tramos.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        aria-label={`Quitar medio de pago ${idx + 1}`}
                        onClick={() => onEliminarTramo(t.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {(mostrarRef || (tramos.length > 1 && ajusteTramo && ajusteTramo.ajusteCentavos !== 0)) && (
                    <div className="pos-tramo-subfila">
                      {mostrarRef && (
                        <input
                          type="text"
                          maxLength={80}
                          aria-label={`Referencia del pago ${idx + 1}`}
                          placeholder="Cupón, lote, comprobante o alias…"
                          className="pos-ctrl-compacto pos-tramo-ref"
                          value={t.referencia}
                          onChange={(e) => onCambiarReferenciaTramo(t.id, e.target.value)}
                        />
                      )}
                      {tramos.length > 1 && ajusteTramo && ajusteTramo.ajusteCentavos !== 0 && (
                        <small className="mono pos-tramo-ajuste">
                          Ajuste {ajusteTramo.ajusteCentavos > 0 ? "+" : ""}
                          {formatearCentavosEs(ajusteTramo.ajusteCentavos)}
                        </small>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="pos-tramos-acciones">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onAgregarTramo}>
                + Agregar medio de pago
              </button>
              {tramos.length > 1 && calculo.faltanteParaUltimoTramo > 0 && (
                <button type="button" className="btn btn-sm" onClick={onCompletarResto}>
                  Completar resto
                </button>
              )}
              {tramos.length === 1 && primerTramoDigital && calculo.totalNeto > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={generandoCobro}
                  onClick={() => onGenerarCobroDigital(primerTramoDigital.id)}
                >
                  {generandoCobro ? "Generando…" : "Generar cobro"}
                </button>
              )}
            </div>

            {tramos.length > 1 && calculo.totalNeto > 0 && (
              <div
                className={`pos-resumen-estado ${calculo.pagoMixtoDescuadrado ? "err" : "ok"}`}
                role="status"
              >
                <span>
                  {calculo.hayTramoInvalido
                    ? "Importe inválido en medio de pago"
                    : calculo.excedenteMulti > 0
                      ? "Excede el total"
                      : calculo.faltanteParaUltimoTramo > 0
                        ? "Falta asignar"
                        : "Pagos cubiertos"}
                </span>
                {!calculo.hayTramoInvalido && (
                  <strong className="mono">
                    {formatearCentavosEs(
                      calculo.excedenteMulti > 0
                        ? calculo.excedenteMulti
                        : calculo.faltanteParaUltimoTramo > 0
                          ? calculo.faltanteParaUltimoTramo
                          : calculo.sumaPagos,
                    )}
                  </strong>
                )}
              </div>
            )}
          </div>

          {calculo.hayEfectivo && (
            <>
              <div className="pos-fila-nowrap pos-efectivo-fila">
                <div className="pos-flex-1-min0">
                  <MoneyInput
                    id="pos-abonado"
                    ariaLabel="Abona con"
                    placeholder={
                      tramos.length > 1 && calculo.montoEfectivo > 0
                        ? `Efectivo (${formatearCentavosEs(calculo.montoEfectivo)})`
                        : "Abona con…"
                    }
                    valor={abonadoTexto}
                    onChange={onAbonadoChange}
                  />
                </div>
                {billetesRapidos.slice(0, 2).map((monto) => (
                  <button
                    key={monto}
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => onAbonadoChange(centavosAInputEs(monto))}
                  >
                    {monto === calculo.montoEfectivo
                      ? "Exacto"
                      : formatearCentavosEs(monto).replace(",00", "")}
                  </button>
                ))}
              </div>

              {vueltoOFaltante !== null && (
                <div
                  className={`pos-vuelto-fila ${vueltoOFaltante < 0 ? "err" : "ok"}`}
                  role="status"
                >
                  <span>
                    {vueltoOFaltante < 0
                      ? tramos.length > 1
                        ? "Falta efectivo"
                        : "Falta"
                      : "Vuelto"}
                  </span>
                  <strong className="mono">{formatearCentavosEs(Math.abs(vueltoOFaltante))}</strong>
                </div>
              )}
            </>
          )}

          {faltaClienteRequerido && (
            <div className="alerta warn pos-alerta-compacta" role="alert">
              <span>
                {!cuentasCorrientesActivas
                  ? "Cuentas corrientes desactivadas en Configuración."
                  : "Seleccioná un cliente antes de cobrar en cuenta corriente."}
              </span>
            </div>
          )}

          {alertaRg5700 && (
            <div className="alerta warn pos-alerta-compacta" role="alert">
              <span>
                Supera $10.000.000 (RG 5700/2025): identificá al cliente con DNI o CUIT antes de
                emitir factura.
              </span>
            </div>
          )}
        </div>

        <div className="pos-total-bar">
          <div>
            <div className="pos-total-etiqueta">Total</div>
            <div className="pos-total-detalle mono">
              IVA incl. {formatearCentavosEs(calculo.ivaTotalEstimado)}
              {calculo.descuentoCentavos > 0
                ? ` · Desc. -${formatearCentavosEs(calculo.descuentoCentavos)}`
                : ""}
              {calculo.ajustePagoCentavos !== 0
                ? ` · Ajuste ${calculo.ajustePagoCentavos > 0 ? "+" : ""}${formatearCentavosEs(calculo.ajustePagoCentavos)}`
                : ""}
            </div>
          </div>
          <div className="pos-total-monto">{formatearCentavosEs(calculo.totalNeto)}</div>
        </div>

        <button
          ref={cobrarBtnRef}
          type="button"
          className="btn btn-primario pos-cobrar-btn"
          disabled={bloqueoCobro}
          title={tituloBotonCobrar}
          onClick={onCobrar}
        >
          {textoBotonCobrar}
        </button>
      </div>

      <div className="pos-shortcuts" aria-hidden="true">
        <span>
          <kbd>F2</kbd> Buscar
        </span>
        <span>
          <kbd>F4</kbd> Cliente
        </span>
        <span>
          <kbd>F6</kbd> Espera
        </span>
        <span>
          <kbd>F8</kbd> Desc.
        </span>
        <span>
          <kbd>F9</kbd> Presup.
        </span>
        <span>
          <kbd>F10</kbd> Ticket
        </span>
        <span>
          <kbd>F12</kbd> Cobrar
        </span>
      </div>
    </>
  );
}
