/**
 * Pestañas de cobros digitales: Transferencias 3.0 (QR EMVCo) y Mercado Pago (QR / Point).
 */

import type { FormEvent } from "react";
import { QrCode, Trash2 } from "lucide-react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { CodigoQr, type GeometriaQr } from "../ui/CodigoQr";
import { EmptyState } from "../ui/EmptyState";
import { MoneyInput } from "../ui/MoneyInput";
import { SeccionCard } from "../ui/SeccionCard";
import { Switch } from "../ui/Switch";
import type { ConfigCobroDigital } from "../../lib/arca";
import { formatearCuitEnVivo, validarCbuCvu } from "../../lib/validacion";

export function TabTransferenciasQr({
  cobrosCfg,
  puedeConfig,
  procesando,
  errorTransferencia,
  montoPrueba,
  qrPreview,
  onChangeCobros,
  onGuardar,
  onChangeMontoPrueba,
  onGenerarQr,
}: {
  cobrosCfg: ConfigCobroDigital;
  puedeConfig: boolean;
  procesando: boolean;
  errorTransferencia: string | null;
  montoPrueba: string;
  qrPreview: { payload: string; geo: GeometriaQr } | null;
  onChangeCobros: (next: ConfigCobroDigital) => void;
  onGuardar: (ev: FormEvent) => void;
  onChangeMontoPrueba: (valor: string) => void;
  onGenerarQr: () => void;
}) {
  const cbuValido = cobrosCfg.cbu_cvu ? validarCbuCvu(cobrosCfg.cbu_cvu) : null;

  return (
    <div className="grid-12">
      <SeccionCard titulo="QR de Transferencias 3.0" className="col-span-7">
        {errorTransferencia && <AvisoEnLinea tono="err">{errorTransferencia}</AvisoEnLinea>}
        <form className="form-stack" onSubmit={onGuardar}>
          <Switch
            activo={cobrosCfg.qr_habilitado}
            etiqueta="Habilitar cobro con QR de Transferencias 3.0"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeCobros({ ...cobrosCfg, qr_habilitado: v })}
          />
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="t3-cuit">CUIT del comercio</label>
              <input
                id="t3-cuit"
                type="text"
                className="mono"
                spellCheck={false}
                placeholder="20-12345678-9"
                value={cobrosCfg.cuit_comercio ?? ""}
                disabled={!puedeConfig}
                onChange={(e) =>
                  onChangeCobros({
                    ...cobrosCfg,
                    cuit_comercio: formatearCuitEnVivo(e.target.value),
                  })
                }
              />
            </div>
            <div className="campo">
              <label htmlFor="t3-cbu">CBU o CVU (22 dígitos)</label>
              <input
                id="t3-cbu"
                type="text"
                className="mono"
                inputMode="numeric"
                maxLength={22}
                spellCheck={false}
                placeholder="2850590940090418135201"
                value={cobrosCfg.cbu_cvu ?? ""}
                disabled={!puedeConfig}
                aria-invalid={
                  Boolean(cobrosCfg.cbu_cvu?.trim()) && !cbuValido ? true : undefined
                }
                onChange={(e) =>
                  onChangeCobros({
                    ...cobrosCfg,
                    cbu_cvu: e.target.value.replace(/\D/g, "").slice(0, 22),
                  })
                }
              />
              {cobrosCfg.cbu_cvu?.trim() && (
                <small className={cbuValido ? "texto-suave" : "texto-err"}>
                  {cbuValido
                    ? `${cbuValido.tipo.toUpperCase()} válido.`
                    : "Dígito verificador inválido."}
                </small>
              )}
            </div>
            <div className="campo">
              <label htmlFor="t3-nom">Nombre en QR</label>
              <input
                id="t3-nom"
                type="text"
                value={cobrosCfg.nombre_comercio_qr}
                disabled={!puedeConfig}
                onChange={(e) =>
                  onChangeCobros({ ...cobrosCfg, nombre_comercio_qr: e.target.value })
                }
              />
            </div>
            <div className="campo">
              <label htmlFor="t3-ciudad">Ciudad</label>
              <input
                id="t3-ciudad"
                type="text"
                value={cobrosCfg.ciudad_qr}
                disabled={!puedeConfig}
                onChange={(e) => onChangeCobros({ ...cobrosCfg, ciudad_qr: e.target.value })}
              />
            </div>
          </div>
          <div className="acciones-fila">
            <button
              type="submit"
              className="btn btn-primario"
              disabled={!puedeConfig || procesando}
            >
              Guardar datos QR
            </button>
          </div>
        </form>
      </SeccionCard>

      <SeccionCard titulo="Probar código QR de cobro" className="col-span-5 sticky-aside">
        <div className="toolbar-inline items-end">
          <div className="campo-grow">
            <MoneyInput
              id="qr-monto-prueba"
              etiqueta="Monto de prueba"
              valor={montoPrueba}
              onChange={onChangeMontoPrueba}
            />
          </div>
          <button
            type="button"
            className="btn btn-primario"
            disabled={procesando}
            onClick={onGenerarQr}
          >
            Generar QR
          </button>
        </div>
        {qrPreview ? (
          <div className="qr-preview-centrado">
            <CodigoQr
              geometria={qrPreview.geo}
              payload={qrPreview.payload}
              tamanoPx={210}
              ariaLabel="Vista previa de QR Transferencias 3.0"
              mostrarAcciones
              nombreArchivo="qr-transferencia.svg"
            />
          </div>
        ) : (
          <EmptyState
            icono={<QrCode size={28} aria-hidden="true" />}
            titulo="Sin vista previa de QR"
            descripcion="Ingresá un monto de prueba y tocá «Generar QR» para probar el cobro por transferencia."
          />
        )}
      </SeccionCard>
    </div>
  );
}

export function TabMercadoPago({
  cobrosCfg,
  mpTokenInput,
  puedeConfig,
  procesando,
  onChangeCobros,
  onChangeToken,
  onGuardarToken,
  onPedirBorrarToken,
  onGuardarAjustes,
}: {
  cobrosCfg: ConfigCobroDigital;
  mpTokenInput: string;
  puedeConfig: boolean;
  procesando: boolean;
  onChangeCobros: (next: ConfigCobroDigital) => void;
  onChangeToken: (valor: string) => void;
  onGuardarToken: (ev: FormEvent) => void;
  onPedirBorrarToken: () => void;
  onGuardarAjustes: (ev: FormEvent) => void;
}) {
  return (
    <SeccionCard
      titulo="Mercado Pago (QR dinámico y Point)"
      acciones={
        <BadgeEstado tono={cobrosCfg.mp_token_configurado ? "ok" : "warn"}>
          {cobrosCfg.mp_token_configurado ? "Token guardado" : "Sin token"}
        </BadgeEstado>
      }
    >
      <form className="form-stack" onSubmit={onGuardarToken}>
        <div className="toolbar-inline items-end">
          <div className="campo campo-grow">
            <label htmlFor="mp-token">Token de acceso</label>
            <input
              id="mp-token"
              type="password"
              autoComplete="off"
              placeholder="Pegá tu token de acceso…"
              value={mpTokenInput}
              disabled={!puedeConfig}
              onChange={(e) => onChangeToken(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primario"
            disabled={!puedeConfig || procesando || !mpTokenInput.trim()}
          >
            Guardar token
          </button>
          {cobrosCfg.mp_token_configurado && puedeConfig && (
            <button
              type="button"
              className="btn btn-peligro"
              disabled={procesando}
              onClick={onPedirBorrarToken}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Eliminar token</span>
            </button>
          )}
        </div>
        <small className="texto-suave">
          Guardado de forma segura en este equipo. Nunca se vuelve a mostrar.
        </small>
      </form>

      <form className="form-stack" onSubmit={onGuardarAjustes}>
        <div className="acciones-fila">
          <Switch
            activo={cobrosCfg.mp_habilitado}
            etiqueta="Habilitar Mercado Pago"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeCobros({ ...cobrosCfg, mp_habilitado: v })}
          />
          <Switch
            activo={Boolean(cobrosCfg.mp_sandbox)}
            etiqueta="Modo prueba (sandbox)"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeCobros({ ...cobrosCfg, mp_sandbox: v })}
          />
        </div>

        <div className="form-grid-3">
          <div className="campo">
            <label htmlFor="mp-user">ID de usuario</label>
            <input
              id="mp-user"
              type="text"
              className="mono"
              value={cobrosCfg.mp_user_id}
              disabled={!puedeConfig}
              onChange={(e) => onChangeCobros({ ...cobrosCfg, mp_user_id: e.target.value })}
            />
          </div>
          <div className="campo">
            <label htmlFor="mp-pos">Punto de venta (POS externo)</label>
            <input
              id="mp-pos"
              type="text"
              className="mono"
              value={cobrosCfg.mp_pos_external_id}
              disabled={!puedeConfig}
              onChange={(e) =>
                onChangeCobros({ ...cobrosCfg, mp_pos_external_id: e.target.value })
              }
            />
          </div>
          <div className="campo">
            <label htmlFor="mp-point">Terminal Point (opcional)</label>
            <input
              id="mp-point"
              type="text"
              className="mono"
              value={cobrosCfg.mp_point_device_id ?? ""}
              disabled={!puedeConfig}
              onChange={(e) =>
                onChangeCobros({ ...cobrosCfg, mp_point_device_id: e.target.value })
              }
            />
          </div>
        </div>

        <div className="acciones-fila">
          <button
            type="submit"
            className="btn btn-primario"
            disabled={!puedeConfig || procesando}
          >
            Guardar ajustes Mercado Pago
          </button>
        </div>
      </form>
    </SeccionCard>
  );
}
