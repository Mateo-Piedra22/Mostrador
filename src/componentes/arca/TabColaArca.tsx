/**
 * Pestañas fiscales ARCA: cola de comprobantes pendientes, configuración de emisión y certificados.
 */

import type { ChangeEvent, FormEvent } from "react";
import { QrCode, RefreshCw } from "lucide-react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import type { GeometriaQr } from "../ui/CodigoQr";
import { SeccionCard } from "../ui/SeccionCard";
import { Switch } from "../ui/Switch";
import { TablaDatos } from "../ui/TablaDatos";
import type { ConfigArca, ItemColaArca } from "../../lib/arca";
import { CONDICIONES_IVA_EMISOR } from "../../lib/constantes";
import { parsearEnteroNoNegativo } from "../../lib/dinero";
import { enEntornoTauri } from "../../lib/ipc";
import { formatearCuitEnVivo } from "../../lib/validacion";
import { estadoVencimientoCert, nombreComprobante, tonoCola } from "./utilidadesArca";

export interface QrModalData {
  titulo: string;
  payload: string;
  geo: GeometriaQr;
}

export function TabColaPendientes({
  cola,
  puedeConfig,
  procesando,
  onProcesarCola,
  onReintentar,
  onVerQr,
}: {
  cola: ItemColaArca[];
  puedeConfig: boolean;
  procesando: boolean;
  onProcesarCola: () => void;
  onReintentar: (item: ItemColaArca) => void;
  onVerQr: (qr: QrModalData) => void;
}) {
  return (
    <SeccionCard
      titulo="Comprobantes pendientes de envío"
      acciones={
        puedeConfig ? (
          <button
            type="button"
            className="btn btn-primario btn-sm"
            disabled={procesando || !enEntornoTauri()}
            onClick={onProcesarCola}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Procesar pendientes</span>
          </button>
        ) : undefined
      }
    >
      <TablaDatos
        ariaLabel="Comprobantes pendientes"
        filas={cola}
        obtenerClave={(it) => it.id}
        vacio="No hay comprobantes pendientes en la cola fiscal."
        columnas={[
          {
            clave: "origen",
            titulo: "Origen",
            nowrap: true,
            render: (it) =>
              it.venta_id
                ? `Venta #${it.venta_id}`
                : it.devolucion_id
                  ? `Devolución #${it.devolucion_id}`
                  : `#${it.id}`,
          },
          {
            clave: "tipo",
            titulo: "Tipo",
            nowrap: true,
            render: (it) => nombreComprobante(it.tipo_comprobante),
          },
          {
            clave: "numero",
            titulo: "N.º",
            tipo: "codigo",
            render: (it) =>
              `${String(it.punto_venta).padStart(5, "0")}-${
                it.numero_comprobante ? String(it.numero_comprobante).padStart(8, "0") : "—"
              }`,
          },
          {
            clave: "estado",
            titulo: "Estado",
            tipo: "estado",
            render: (it) => <BadgeEstado tono={tonoCola(it.estado)}>{it.estado}</BadgeEstado>,
          },
          {
            clave: "intentos",
            titulo: "Intentos",
            tipo: "numero",
            render: (it) => it.intentos,
          },
          {
            clave: "error",
            titulo: "Último error",
            render: (it) => <span className="sku-wrap">{it.error_ultimo || "—"}</span>,
          },
          {
            clave: "reintento",
            titulo: "Próximo reintento",
            tipo: "codigo",
            ocultarEnMovil: true,
            render: (it) => it.proximo_reintento_en || "—",
          },
          {
            clave: "acciones",
            titulo: "Acciones",
            tipo: "acciones",
            render: (it) => (
              <div className="acciones-fila">
                {it.estado !== "emitido" && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={procesando || !enEntornoTauri()}
                    onClick={() => onReintentar(it)}
                  >
                    Reintentar
                  </button>
                )}
                {it.qr_geometria && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    title={`Ver QR fiscal ${nombreComprobante(it.tipo_comprobante)}`}
                    aria-label={`Ver QR fiscal ${nombreComprobante(it.tipo_comprobante)}`}
                    onClick={() =>
                      onVerQr({
                        titulo: `QR fiscal ${nombreComprobante(it.tipo_comprobante)}`,
                        payload: it.qr_payload,
                        geo: it.qr_geometria as GeometriaQr,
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

export function TabConfigFiscal({
  arca,
  puedeConfig,
  procesando,
  onChangeArca,
  onGuardar,
}: {
  arca: ConfigArca;
  puedeConfig: boolean;
  procesando: boolean;
  onChangeArca: (next: ConfigArca) => void;
  onGuardar: (ev: FormEvent) => void;
}) {
  return (
    <SeccionCard titulo="Datos fiscales de emisión">
      <form className="form-stack" onSubmit={onGuardar}>
        <div className="acciones-fila">
          <Switch
            activo={arca.habilitado}
            etiqueta="Facturación electrónica habilitada"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeArca({ ...arca, habilitado: v })}
          />
          <Switch
            activo={Boolean(arca.emision_automatica)}
            etiqueta="Emitir automáticamente al confirmar ventas"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeArca({ ...arca, emision_automatica: v })}
          />
          <Switch
            activo={arca.emitir_nc_automatica}
            etiqueta="Generar nota de crédito al devolver"
            deshabilitado={!puedeConfig}
            onChange={(v) => onChangeArca({ ...arca, emitir_nc_automatica: v })}
          />
        </div>

        <div className="form-grid-3">
          <div className="campo">
            <label htmlFor="arca-amb">Ambiente</label>
            <select
              id="arca-amb"
              value={arca.ambiente}
              disabled={!puedeConfig}
              onChange={(e) =>
                onChangeArca({ ...arca, ambiente: e.target.value as ConfigArca["ambiente"] })
              }
            >
              <option value="homologacion">Homologación (pruebas ARCA)</option>
              <option value="produccion">Producción (comprobantes reales)</option>
            </select>
          </div>
          <div className="campo">
            <label htmlFor="arca-cuit">CUIT emisor</label>
            <input
              id="arca-cuit"
              type="text"
              className="mono"
              spellCheck={false}
              placeholder="20-12345678-9"
              value={arca.cuit_emisor}
              disabled={!puedeConfig}
              onChange={(e) =>
                onChangeArca({ ...arca, cuit_emisor: formatearCuitEnVivo(e.target.value) })
              }
            />
          </div>
          <div className="campo">
            <label htmlFor="arca-razon">Razón social</label>
            <input
              id="arca-razon"
              type="text"
              value={arca.razon_social}
              disabled={!puedeConfig}
              onChange={(e) => onChangeArca({ ...arca, razon_social: e.target.value })}
            />
          </div>
          <div className="campo">
            <label htmlFor="arca-pv">Punto de venta</label>
            <input
              id="arca-pv"
              type="number"
              min={1}
              max={99999}
              value={arca.punto_venta}
              disabled={!puedeConfig}
              onChange={(e) =>
                onChangeArca({
                  ...arca,
                  punto_venta: parsearEnteroNoNegativo(e.target.value, 99999) ?? 1,
                })
              }
            />
          </div>
          <div className="campo">
            <label htmlFor="arca-iva">Condición frente al IVA</label>
            <select
              id="arca-iva"
              value={arca.condicion_iva}
              disabled={!puedeConfig}
              onChange={(e) => onChangeArca({ ...arca, condicion_iva: e.target.value })}
            >
              {CONDICIONES_IVA_EMISOR.map((c) => (
                <option key={c.codigo} value={c.codigo}>
                  {c.etiqueta} ({c.codigo === "responsable_inscripto" ? "A/B" : "C"})
                </option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="arca-inicio">Inicio de actividades</label>
            <input
              id="arca-inicio"
              type="text"
              className="mono"
              placeholder="01/03/2020"
              value={arca.inicio_actividades}
              disabled={!puedeConfig}
              onChange={(e) => onChangeArca({ ...arca, inicio_actividades: e.target.value })}
            />
          </div>
        </div>

        <AvisoEnLinea tono="info">
          Normativa vigente: las facturas a Consumidor Final por $10.000.000 o más requieren
          identificar DNI o CUIT del comprador (RG 5700/2025), y las Facturas B incluyen el
          bloque de transparencia fiscal de IVA y otros impuestos indirectos (RG 5614 / Ley
          27.743).
        </AvisoEnLinea>

        <div className="acciones-fila">
          <button
            type="submit"
            className="btn btn-primario"
            disabled={!puedeConfig || procesando}
          >
            Guardar configuración
          </button>
        </div>
      </form>
    </SeccionCard>
  );
}

export function TabCertificados({
  arca,
  puedeConfig,
  procesando = false,
  onSubirPem,
}: {
  arca: ConfigArca;
  puedeConfig: boolean;
  procesando?: boolean | undefined;
  onSubirPem: (tipo: "certificado" | "clave", ev: ChangeEvent<HTMLInputElement>) => void;
}) {
  const certEstado = arca.cert_vencimiento ? estadoVencimientoCert(arca.cert_vencimiento) : null;

  return (
    <SeccionCard
      titulo="Certificado digital y clave privada"
      subtitulo="La clave privada se guarda cifrada fuera de la base principal y nunca vuelve a mostrarse en pantalla."
    >
      <div className="acciones-fila">
        <BadgeEstado tono={arca.certificado_cargado ? "ok" : "warn"}>
          Certificado: {arca.certificado_cargado ? "Configurado" : "Faltante"}
        </BadgeEstado>
        <BadgeEstado tono={arca.clave_cargada ? "ok" : "warn"}>
          Clave privada: {arca.clave_cargada ? "Configurada" : "Faltante"}
        </BadgeEstado>
        {certEstado && <BadgeEstado tono={certEstado.tono}>{certEstado.texto}</BadgeEstado>}
      </div>
      {arca.cert_subject && (
        <p className="texto-suave mono-wrap">Titular: {arca.cert_subject}</p>
      )}
      {puedeConfig && (
        <div className="acciones-fila">
          <label className="btn btn-sm cursor-pointer">
            Cargar certificado (.crt / .pem)
            <input
              type="file"
              accept=".crt,.pem"
              className="sr-only"
              disabled={procesando}
              onChange={(e) => onSubirPem("certificado", e)}
            />
          </label>
          <label className="btn btn-sm cursor-pointer">
            Cargar clave privada (.key)
            <input
              type="file"
              accept=".key,.pem"
              className="sr-only"
              disabled={procesando}
              onChange={(e) => onSubirPem("clave", e)}
            />
          </label>
        </div>
      )}
    </SeccionCard>
  );
}
