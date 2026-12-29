/**
 * Pestaña de identidad fiscal, preferencias visuales y vista previa en vivo del ticket.
 */

import type { Dispatch, FormEvent, SetStateAction } from "react";
import { Save } from "lucide-react";
import {
  ComprobanteImprimible,
  type AnchoComprobante,
  type DatosComprobante,
} from "../comprobantes/ComprobanteImprimible";
import { SeccionCard } from "../ui/SeccionCard";
import {
  CONDICIONES_IVA_EMISOR,
  etiquetaCondicionIvaLarga,
  TOPES_NORMATIVOS,
} from "../../lib/constantes";
import { useSesion } from "../../lib/ContextoSesion";
import {
  calcularIvaIncluido,
  formatearEnteroEs,
  hoyArgentinaYmd,
  parsearEnteroNoNegativo,
} from "../../lib/dinero";
import type {
  AnchoTicketPerfil,
  DensidadUi,
  PaletaPreferida,
  PerfilComercio,
  TemaPreferencia,
  ToastPosicionUi,
} from "../../lib/perfil";
import { formatearCuitEnVivo } from "../../lib/validacion";

const OPCIONES_REDONDEO = TOPES_NORMATIVOS.redondeo_opciones_centavos.map((valor) => ({
  valor,
  etiqueta:
    valor === 0
      ? "Sin redondeo"
      : `Múltiplo de $${formatearEnteroEs(Math.trunc(valor / 100))}`,
}));

function fechaHoraArgentinaActual(): string {
  const ahora = new Date();
  const fecha = hoyArgentinaYmd(ahora);
  const hora = new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ahora);
  return `${fecha} ${hora}`;
}

export function TabComercioTicket({
  form,
  setForm,
  alertaSubaTexto,
  onChangeAlertaSuba,
  previewAncho,
  onChangePreviewAncho,
  skuPreview,
  puedeConfig,
  procesando,
  tema,
  paleta,
  densidad,
  toastPosicion,
  onCambiarTema,
  onCambiarPaleta,
  onCambiarDensidad,
  onCambiarToastPosicion,
  onGuardar,
}: {
  form: PerfilComercio;
  setForm: Dispatch<SetStateAction<PerfilComercio>>;
  alertaSubaTexto: string;
  onChangeAlertaSuba: (valor: string) => void;
  previewAncho: AnchoComprobante;
  onChangePreviewAncho: (ancho: AnchoComprobante) => void;
  skuPreview: string;
  puedeConfig: boolean;
  procesando: boolean;
  tema?: TemaPreferencia | undefined;
  paleta: PaletaPreferida;
  densidad: DensidadUi;
  toastPosicion: ToastPosicionUi;
  onCambiarTema: (tema: TemaPreferencia) => void;
  onCambiarPaleta: (paleta: PaletaPreferida) => void;
  onCambiarDensidad: (densidad: DensidadUi) => void;
  onCambiarToastPosicion: (pos: ToastPosicionUi) => void;
  onGuardar: (ev: FormEvent) => void;
}) {
  const { sesion } = useSesion();
  const temaActual = tema ?? form.tema;
  const condicionIvaPreview = etiquetaCondicionIvaLarga(form.condicion_iva) ?? form.condicion_iva;
  const subtotalDemo = 1_320_000;
  const totalDemo = 1_254_000;
  const ivaLineaDemo = (totalLinea: number, bps: number): number => {
    const base = Number(
      (2n * BigInt(totalDemo) * BigInt(totalLinea) + BigInt(subtotalDemo)) /
        (2n * BigInt(subtotalDemo)),
    );
    return calcularIvaIncluido(base, bps);
  };
  const ivaContenidoDemo =
    ivaLineaDemo(900_000, 2100) + ivaLineaDemo(420_000, 1050);
  const comprobanteDemo: DatosComprobante = {
    id: 1042,
    modo: "venta",
    fecha: fechaHoraArgentinaActual(),
    vendedor: sesion?.usuario_nombre || "Operador",
    emisor: {
      nombre_comercial: form.nombre_comercio || "Mi Comercio",
      encabezado_ticket: form.encabezado_ticket,
      razon_social: form.razon_social,
      cuit: form.cuit,
      condicion_iva: condicionIvaPreview,
      ingresos_brutos: form.ingresos_brutos,
      inicio_actividades: form.inicio_actividades,
      direccion: form.direccion,
      telefono: form.telefono,
      email: form.email,
      moneda_simbolo: form.moneda_simbolo || "$",
      pie_ticket: form.pie_ticket,
      politica_cambio: form.politica_cambio,
    },
    receptor: { nombre: "Consumidor Final" },
    items: [
      {
        sku: skuPreview || "ART-0001",
        nombre: "Yerba Mate Suave 1 kg",
        unidad: "un",
        cantidad_milli: 2000,
        precio_unit_centavos: 450000,
        alicuota_iva_bps: 2100,
        total_linea_centavos: 900000,
      },
      {
        sku: "ALM-0012",
        nombre: "Queso Tybo feteado",
        unidad: "kg",
        cantidad_milli: 350,
        precio_unit_centavos: 1200000,
        alicuota_iva_bps: 1050,
        total_linea_centavos: 420000,
      },
    ],
    subtotal_centavos: 1320000,
    descuento_bps: 0,
    descuento_centavos: 0,
    ajuste_pago_centavos: -66000,
    total_centavos: totalDemo,
    iva_contenido_centavos: ivaContenidoDemo,
    mostrar_transparencia_fiscal: true,
    desglose_iva: [],
    pagos: [{ medio_nombre: "Efectivo", monto_centavos: 1500000 }],
    vuelto_centavos: 246000,
  };

  return (
    <div className="grid-12">
      <form className="col-span-7 form-stack" onSubmit={onGuardar}>
        <SeccionCard titulo="Identidad fiscal y contacto">
          <div className="form-grid-3">
            <div className="campo">
              <label htmlFor="cfg-nombre">Nombre comercial</label>
              <input
                id="cfg-nombre"
                type="text"
                value={form.nombre_comercio}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, nombre_comercio: e.target.value }))}
                required
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-razon">Razón social</label>
              <input
                id="cfg-razon"
                type="text"
                value={form.razon_social}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, razon_social: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-cuit">CUIT (Módulo 11)</label>
              <input
                id="cfg-cuit"
                type="text"
                className="mono"
                placeholder="20-12345678-9"
                value={form.cuit}
                disabled={!puedeConfig}
                onChange={(e) =>
                  setForm((p) => ({ ...p, cuit: formatearCuitEnVivo(e.target.value) }))
                }
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-iva">Condición frente al IVA</label>
              <select
                id="cfg-iva"
                value={form.condicion_iva}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, condicion_iva: e.target.value }))}
              >
                {CONDICIONES_IVA_EMISOR.map((c) => (
                  <option key={c.codigo} value={c.codigo}>
                    {c.etiqueta}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-iibb">Ingresos Brutos</label>
              <input
                id="cfg-iibb"
                type="text"
                value={form.ingresos_brutos}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, ingresos_brutos: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-inicio">Inicio de actividades</label>
              <input
                id="cfg-inicio"
                type="text"
                placeholder="01/03/2021"
                value={form.inicio_actividades}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, inicio_actividades: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-dir">Domicilio comercial</label>
              <input
                id="cfg-dir"
                type="text"
                value={form.direccion}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, direccion: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-tel">Teléfono</label>
              <input
                id="cfg-tel"
                type="text"
                value={form.telefono}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, telefono: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-email">Correo electrónico</label>
              <input
                id="cfg-email"
                type="text"
                value={form.email}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
              />
            </div>
          </div>
        </SeccionCard>

        <SeccionCard
          titulo="Preferencias visuales (tu usuario)"
          subtitulo="Se aplican y guardan de forma inmediata para tu usuario sin modificar los datos del comercio."
        >
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="cfg-tema">Tema visual</label>
              <select
                id="cfg-tema"
                value={temaActual}
                onChange={(e) => {
                  const next = e.target.value as TemaPreferencia;
                  onCambiarTema(next);
                }}
              >
                <option value="papel">Papel (claro)</option>
                <option value="obsidiana">Obsidiana (oscuro)</option>
                <option value="sistema">Según sistema operativo</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-paleta">Paleta visual</label>
              <select
                id="cfg-paleta"
                value={paleta}
                onChange={(e) => onCambiarPaleta(e.target.value as PaletaPreferida)}
              >
                <option value="ninguna">Cobalto predeterminada</option>
                <option value="lino">Lino</option>
                <option value="argenpos">ArgenPOS Esmeralda</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-densidad">Densidad de interfaz</label>
              <select
                id="cfg-densidad"
                value={densidad}
                onChange={(e) => onCambiarDensidad(e.target.value as DensidadUi)}
              >
                <option value="comoda">Cómoda</option>
                <option value="compacta">Compacta</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-toast-pos">Posición de avisos</label>
              <select
                id="cfg-toast-pos"
                value={toastPosicion}
                onChange={(e) => onCambiarToastPosicion(e.target.value as ToastPosicionUi)}
              >
                <option value="top-left">Arriba a la izquierda</option>
                <option value="top-center">Arriba al centro</option>
                <option value="top-right">Arriba a la derecha</option>
                <option value="bottom-left">Abajo a la izquierda</option>
                <option value="bottom-center">Abajo al centro</option>
                <option value="bottom-right">Abajo a la derecha</option>
              </select>
            </div>
          </div>
        </SeccionCard>

        <SeccionCard titulo="Comprobante y política comercial">
          <div className="form-grid-3">
            <div className="campo">
              <label htmlFor="cfg-ancho">Ancho predeterminado</label>
              <select
                id="cfg-ancho"
                value={form.ancho_ticket}
                disabled={!puedeConfig}
                onChange={(e) => {
                  const next = e.target.value as AnchoTicketPerfil;
                  setForm((p) => ({ ...p, ancho_ticket: next }));
                  onChangePreviewAncho(next);
                }}
              >
                <option value="58mm">Ticket térmico 58 mm</option>
                <option value="80mm">Ticket térmico 80 mm</option>
                <option value="a4">Hoja A4 (210×297 mm)</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-redondeo">Redondeo comercial</label>
              <select
                id="cfg-redondeo"
                value={form.redondeo_comercial_centavos}
                disabled={!puedeConfig}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    redondeo_comercial_centavos: parsearEnteroNoNegativo(e.target.value) ?? 0,
                  }))
                }
              >
                {OPCIONES_REDONDEO.map((op) => (
                  <option key={op.valor} value={op.valor}>
                    {op.etiqueta}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cfg-suba">Alerta de suba de costo (%)</label>
              <input
                id="cfg-suba"
                type="text"
                inputMode="decimal"
                value={alertaSubaTexto}
                disabled={!puedeConfig}
                onChange={(e) => onChangeAlertaSuba(e.target.value)}
              />
            </div>
          </div>

          <div className="campo">
            <label htmlFor="cfg-encabezado">Encabezado del ticket</label>
            <input
              id="cfg-encabezado"
              type="text"
              value={form.encabezado_ticket}
              disabled={!puedeConfig}
              onChange={(e) => setForm((p) => ({ ...p, encabezado_ticket: e.target.value }))}
            />
          </div>
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="cfg-pie">Pie de ticket</label>
              <textarea
                id="cfg-pie"
                rows={2}
                value={form.pie_ticket}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, pie_ticket: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="cfg-cambio">Política de cambio (Ticket de cambio)</label>
              <textarea
                id="cfg-cambio"
                rows={2}
                value={form.politica_cambio}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, politica_cambio: e.target.value }))}
              />
            </div>
          </div>
        </SeccionCard>

        <div className="acciones-fila">
          <button type="submit" className="btn btn-primario" disabled={!puedeConfig || procesando}>
            <Save size={16} aria-hidden="true" />
            <span>{procesando ? "Guardando…" : "Guardar configuración"}</span>
          </button>
        </div>
      </form>

      <SeccionCard
        titulo="Vista previa en vivo"
        className="col-span-5 sticky-aside"
        acciones={
          <div className="acciones-fila" role="group" aria-label="Ancho de vista previa">
            {(["58mm", "80mm", "a4"] as const).map((a) => (
              <button
                key={a}
                type="button"
                className={`btn btn-sm ${previewAncho === a ? "btn-primario" : ""}`}
                onClick={() => onChangePreviewAncho(a)}
              >
                {a === "a4" ? "A4" : a}
              </button>
            ))}
          </div>
        }
      >
        <div className="comp-preview-marco comp-preview-sticky">
          <ComprobanteImprimible datos={comprobanteDemo} ancho={previewAncho} />
        </div>
      </SeccionCard>
    </div>
  );
}
