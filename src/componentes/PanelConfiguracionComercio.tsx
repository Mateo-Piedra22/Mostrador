/**
 * Panel unificado de Configuración del Comercio (Fase 8):
 * - Comercio y Ticket (con vista previa editorial en vivo `58mm` / `80mm` / `A4`).
 * - Rubro y Módulos (8 flags reales `mod_*`).
 * - Productos y SKU (5 modos configurables, vista previa en vivo y generación de faltantes).
 * - Impresora y Cajón (enumeración real de impresoras de Windows, codepage ESC/POS, cajón).
 * - Respaldos y DR (scheduler automático, incluir imágenes, restauración atómica confirmada).
 */

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Download,
  HardDriveDownload,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  ComprobanteImprimible,
  type AnchoComprobante,
  type DatosComprobante,
} from "./comprobantes/ComprobanteImprimible";
import { PanelArcaCobros } from "./PanelArcaCobros";
import { PanelSeguridad } from "./PanelSeguridad";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Tabs } from "./ui/Tabs";
import { usePerfil, type ClaveModuloRubro } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import { generarSkusFaltantes, limpiarImagenesHuerfanas, previsualizarProximoSku } from "../lib/catalogo";
import {
  formatearBpsEs,
  formatearEnteroEs,
  formatearTamanoBytesEs,
  parsearBpsEs,
  parsearEnteroNoNegativo,
} from "../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import {
  guardarPerfilComercio,
  type AnchoTicketPerfil,
  type FormatoSkuModo,
  type PerfilComercio,
  type TemaPreferencia,
} from "../lib/perfil";
import {
  abrirCajonDinero,
  crearRespaldoComprimido,
  descargarArchivoTexto,
  guardarConfigImpresora,
  guardarConfigRespaldo,
  imprimirTicketPrueba,
  listarImpresorasSistema,
  listarRespaldos,
  obtenerConfigImpresora,
  obtenerConfigRespaldo,
  restaurarRespaldo,
  type ArchivoRespaldo,
  type ConfigImpresora,
  type ConfigRespaldo,
  type InfoImpresora,
} from "../lib/reportes_impresion";
import { exportarDiagnosticoSoporte } from "../lib/soporte";
import {
  actualizarModulosRubro,
  migrarDesdeLegacyJson,
  obtenerEstadoSistema,
  obtenerPresetRubro,
  type EstadoSistema,
  type ModulosRubro,
} from "../lib/tauri";
import { formatearCuitEnVivo, validarCuitArgentino, validarEmail } from "../lib/validacion";

type TabConfig =
  | "comercio"
  | "modulos"
  | "sku"
  | "impresora"
  | "cobros"
  | "respaldos"
  | "usuarios"
  | "avanzado";

const PERFILES_RUBRO = [
  { id: "general", etiqueta: "General" },
  { id: "kiosco", etiqueta: "Kiosco" },
  { id: "almacen_fiambreria", etiqueta: "Almacén / Fiambrería" },
  { id: "indumentaria", etiqueta: "Indumentaria" },
  { id: "ferreteria", etiqueta: "Ferretería" },
  { id: "dietetica_farmacia", etiqueta: "Dietética / Farmacia" },
  { id: "electronica", etiqueta: "Electrónica" },
] as const;

const DEFINICION_MODULOS: Array<{
  clave: ClaveModuloRubro;
  titulo: string;
  detalle: string;
}> = [
  {
    clave: "mod_variantes",
    titulo: "Variantes y atributos",
    detalle: "Talles, colores, medidas y fotos por variante.",
  },
  {
    clave: "mod_balanzas_ean13",
    titulo: "Balanzas EAN-13 (20–29)",
    detalle: "Lectura automática de etiquetas con peso o importe embebido.",
  },
  {
    clave: "mod_lotes_vencimientos",
    titulo: "Lotes y vencimientos",
    detalle: "Trazabilidad FEFO en compras, catálogo, ventas y alertas.",
  },
  {
    clave: "mod_series_garantia",
    titulo: "Series y garantías",
    detalle: "Control por número de serie e IMEI para electrónica.",
  },
  {
    clave: "mod_listas_precios",
    titulo: "Listas de precios",
    detalle: "Minorista, mayorista y listas diferenciadas en el POS.",
  },
  {
    clave: "mod_combos_promos",
    titulo: "Combos y promociones",
    detalle: "Packs que descuentan componentes y ofertas por vigencia.",
  },
  {
    clave: "mod_cuentas_corrientes",
    titulo: "Cuentas corrientes",
    detalle: "Fiado bidireccional, señas y límites de crédito.",
  },
  {
    clave: "mod_arca_fiscal",
    titulo: "Facturación electrónica (ARCA)",
    detalle: "Preparación local en modo prueba. La emisión directa llegará próximamente.",
  },
];

const OPCIONES_REDONDEO = [
  { valor: 0, etiqueta: "Sin redondeo" },
  { valor: 100, etiqueta: "Múltiplo de $1" },
  { valor: 500, etiqueta: "Múltiplo de $5" },
  { valor: 1000, etiqueta: "Múltiplo de $10" },
  { valor: 5000, etiqueta: "Múltiplo de $50" },
  { valor: 10000, etiqueta: "Múltiplo de $100" },
];

export function PanelConfiguracionComercio() {
  const {
    perfil: perfilCtx,
    modulos: modulosCtx,
    actualizarPerfilLocal,
    actualizarModulosLocal,
    cambiarTema,
  } = usePerfil();
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");
  const puedeImprimir = puede("prints.manage") || puedeConfig;
  const puedeBackup = puede("backup.manage") || puedeConfig;

  const [tab, setTab] = useState<TabConfig>("comercio");
  const [form, setForm] = useState<PerfilComercio>(perfilCtx);
  const [previewAncho, setPreviewAncho] = useState<AnchoComprobante>(perfilCtx.ancho_ticket);
  const [alertaSubaTexto, setAlertaSubaTexto] = useState(() =>
    String(perfilCtx.alerta_suba_costo_bps / 100).replace(".", ","),
  );
  const [skuPreview, setSkuPreview] = useState("ART-0001");
  const [impresoras, setImpresoras] = useState<InfoImpresora[]>([]);
  const [cfgImp, setCfgImp] = useState<ConfigImpresora | null>(null);
  const [cfgResp, setCfgResp] = useState<ConfigRespaldo | null>(null);
  const [respaldos, setRespaldos] = useState<ArchivoRespaldo[]>([]);
  const [estadoSistema, setEstadoSistema] = useState<EstadoSistema | null>(null);
  const [respaldoARestaurar, setRespaldoARestaurar] = useState<ArchivoRespaldo | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  useEffect(() => {
    setForm(perfilCtx);
    setPreviewAncho(perfilCtx.ancho_ticket);
    setAlertaSubaTexto(String(perfilCtx.alerta_suba_costo_bps / 100).replace(".", ","));
  }, [perfilCtx]);

  const cargarExtras = useCallback(async () => {
    try {
      const [impRes, listaImpRes, respCfgRes, listaRespRes, sisRes] = await Promise.allSettled([
        obtenerConfigImpresora(),
        puedeImprimir ? listarImpresorasSistema() : Promise.resolve([]),
        puedeBackup ? obtenerConfigRespaldo() : Promise.resolve(null),
        puedeBackup ? listarRespaldos() : Promise.resolve([]),
        puedeConfig ? obtenerEstadoSistema() : Promise.resolve(null),
      ]);
      if (impRes.status === "fulfilled") setCfgImp(impRes.value);
      if (listaImpRes.status === "fulfilled") setImpresoras(listaImpRes.value);
      if (respCfgRes.status === "fulfilled" && respCfgRes.value) setCfgResp(respCfgRes.value);
      if (listaRespRes.status === "fulfilled") setRespaldos(listaRespRes.value);
      if (sisRes.status === "fulfilled" && sisRes.value) setEstadoSistema(sisRes.value);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer la configuración adicional."),
      });
    }
  }, [puedeImprimir, puedeBackup, puedeConfig]);

  useEffect(() => {
    void cargarExtras();
  }, [cargarExtras]);

  useEffect(() => {
    if (tab !== "sku") return;
    let activo = true;
    void previsualizarProximoSku({
      nombre: "Yerba Mate",
      marca: "Playadito",
      talle: "1kg",
      color: "Verde",
    })
      .then((sku) => {
        if (activo) setSkuPreview(sku);
      })
      .catch(() => {
        if (activo) setSkuPreview("—");
      });
    return () => {
      activo = false;
    };
  }, [tab, form.formato_sku_modo, form.formato_sku_prefijo, form.formato_sku_separador, form.formato_sku_ancho, form.formato_sku_plantilla]);

  async function manejarGuardarPerfil(ev: FormEvent) {
    ev.preventDefault();
    setAviso(null);
    if (form.cuit.trim() && !validarCuitArgentino(form.cuit)) {
      setAviso({ tipo: "err", texto: "El CUIT ingresado no pasa la validación Módulo 11." });
      return;
    }
    if (form.email.trim() && !validarEmail(form.email)) {
      setAviso({ tipo: "err", texto: "El correo electrónico no tiene un formato válido." });
      return;
    }
    const bpsAlerta = parsearBpsEs(alertaSubaTexto, false);
    if (bpsAlerta === null) {
      setAviso({ tipo: "err", texto: "Ingresá un porcentaje válido para alerta de suba de costo." });
      return;
    }
    setProcesando(true);
    try {
      const payload: PerfilComercio = {
        ...form,
        alerta_suba_costo_bps: bpsAlerta,
      };
      const guardado = await guardarPerfilComercio(payload);
      actualizarPerfilLocal(guardado);
      cambiarTema(guardado.tema);
      setAviso({ tipo: "ok", texto: "Configuración del comercio guardada." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el perfil del comercio."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarPresetRubro(rubroId: string) {
    setAviso(null);
    try {
      const preset = await obtenerPresetRubro(rubroId);
      const guardado = await actualizarModulosRubro(preset);
      actualizarModulosLocal(guardado);
      setForm((prev) => ({ ...prev, ...guardado }));
      setAviso({
        tipo: "ok",
        texto: `Perfil multirubro aplicado: ${PERFILES_RUBRO.find((r) => r.id === rubroId)?.etiqueta ?? rubroId}.`,
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo aplicar el perfil de rubro."),
      });
    }
  }

  async function manejarToggleModulo(clave: ClaveModuloRubro) {
    const actualizado: ModulosRubro = { ...modulosCtx, [clave]: !modulosCtx[clave] };
    try {
      const guardado = await actualizarModulosRubro(actualizado);
      actualizarModulosLocal(guardado);
      setForm((prev) => ({ ...prev, ...guardado }));
      setAviso({ tipo: "ok", texto: "Módulo actualizado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo actualizar el módulo."),
      });
    }
  }

  async function manejarGenerarSkus() {
    setProcesando(true);
    try {
      const cantidad = await generarSkusFaltantes();
      setAviso({
        tipo: "ok",
        texto: `Se generaron ${cantidad} SKU${cantidad === 1 ? "" : "s"} faltantes.`,
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron generar los SKUs faltantes."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarLimpiarHuerfanas() {
    setProcesando(true);
    try {
      const n = await limpiarImagenesHuerfanas();
      setAviso({ tipo: "ok", texto: `Limpieza completada: ${n} archivos huérfanos eliminados.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron limpiar las imágenes huérfanas."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarImpresora(ev: FormEvent) {
    ev.preventDefault();
    if (!cfgImp) return;
    setProcesando(true);
    try {
      const guardada = await guardarConfigImpresora(cfgImp);
      setCfgImp(guardada);
      if (puedeConfig && form.impresion_automatica !== perfilCtx.impresion_automatica) {
        const perfilGuardado = await guardarPerfilComercio({
          ...perfilCtx,
          impresion_automatica: form.impresion_automatica,
        });
        actualizarPerfilLocal(perfilGuardado);
      }
      setAviso({ tipo: "ok", texto: "Configuración de impresora guardada." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la impresora."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarRespaldo(ev: FormEvent) {
    ev.preventDefault();
    if (!cfgResp) return;
    setProcesando(true);
    try {
      const guardada = await guardarConfigRespaldo(cfgResp);
      setCfgResp(guardada);
      setAviso({ tipo: "ok", texto: "Configuración de respaldos guardada." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración de respaldos."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarRestauracion() {
    if (!respaldoARestaurar) return;
    setProcesando(true);
    try {
      const res = await restaurarRespaldo(respaldoARestaurar.nombre);
      setRespaldoARestaurar(null);
      setAviso({
        tipo: "ok",
        texto: res.mensaje || "Respaldo restaurado. Reiniciá la aplicación para recargar datos.",
      });
      await cargarExtras();
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo restaurar el respaldo."),
      });
    } finally {
      setProcesando(false);
    }
  }

  const comprobanteDemo: DatosComprobante = {
    id: 1042,
    modo: "venta",
    fecha: "2026-12-28 10:30",
    vendedor: "Mostrador Principal",
    emisor: {
      nombre_comercial: form.nombre_comercio || "Mi Comercio",
      razon_social: form.razon_social,
      cuit: form.cuit,
      condicion_iva: form.condicion_iva,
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
    total_centavos: 1254000,
    iva_contenido_centavos: 196115,
    desglose_iva: [],
    pagos: [{ medio_nombre: "Efectivo", monto_centavos: 1500000 }],
    vuelto_centavos: 246000,
  };

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Configuración del comercio</h1>
        <p>
          Datos del emisor para tickets y facturas, módulos multirubro, SKU automático, impresoras
          de Windows y respaldos con restauración segura.
        </p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <Tabs<TabConfig>
        ariaLabel="Secciones de configuración"
        activa={tab}
        onChange={setTab}
        tabs={[
          { id: "comercio", etiqueta: "Comercio y Ticket" },
          { id: "modulos", etiqueta: "Rubro y Módulos" },
          { id: "sku", etiqueta: "Productos y SKU" },
          { id: "impresora", etiqueta: "Impresora y Cajón" },
          { id: "cobros", etiqueta: "Cobros y Facturación" },
          { id: "respaldos", etiqueta: "Respaldos" },
          { id: "usuarios", etiqueta: "Usuarios y Permisos" },
          ...(puedeConfig ? [{ id: "avanzado" as const, etiqueta: "Avanzado" }] : []),
        ]}
      />

      {tab === "comercio" && (
        <div className="pos-grid">
          <form className="card form-stack" onSubmit={(e) => void manejarGuardarPerfil(e)}>
            <h2>Identidad fiscal y preferencias</h2>
            <div className="form-grid">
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
                  <option value="Responsable Monotributo">Responsable Monotributo</option>
                  <option value="IVA Responsable Inscripto">IVA Responsable Inscripto</option>
                  <option value="IVA Sujeto Exento">IVA Sujeto Exento</option>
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
              <div className="campo">
                <label htmlFor="cfg-tema">Tema visual</label>
                <select
                  id="cfg-tema"
                  value={form.tema}
                  disabled={!puedeConfig}
                  onChange={(e) => {
                    const next = e.target.value as TemaPreferencia;
                    setForm((p) => ({ ...p, tema: next }));
                    cambiarTema(next);
                  }}
                >
                  <option value="papel">Papel (claro)</option>
                  <option value="obsidiana">Obsidiana (oscuro)</option>
                  <option value="sistema">Según sistema operativo</option>
                </select>
              </div>
              <div className="campo">
                <label htmlFor="cfg-ancho">Ancho predeterminado de comprobante</label>
                <select
                  id="cfg-ancho"
                  value={form.ancho_ticket}
                  disabled={!puedeConfig}
                  onChange={(e) => {
                    const next = e.target.value as AnchoTicketPerfil;
                    setForm((p) => ({ ...p, ancho_ticket: next }));
                    setPreviewAncho(next);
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
                  onChange={(e) => setAlertaSubaTexto(e.target.value)}
                />
              </div>
            </div>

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

            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario" disabled={!puedeConfig || procesando}>
                <Save size={16} aria-hidden="true" />
                <span>{procesando ? "Guardando…" : "Guardar configuración"}</span>
              </button>
            </div>
          </form>

          <section className="card form-stack" aria-label="Vista previa en vivo del ticket">
            <div className="card-head">
              <h2>Vista previa en vivo</h2>
              <div className="acciones-fila" role="group" aria-label="Ancho de vista previa">
                {(["58mm", "80mm", "a4"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`btn btn-sm ${previewAncho === a ? "btn-primario" : ""}`}
                    onClick={() => setPreviewAncho(a)}
                  >
                    {a === "a4" ? "A4" : a}
                  </button>
                ))}
              </div>
            </div>
            <div className="comp-preview-marco">
              <ComprobanteImprimible datos={comprobanteDemo} ancho={previewAncho} />
            </div>
          </section>
        </div>
      )}

      {tab === "modulos" && (
        <section className="card form-stack" aria-label="Perfil multirubro adaptable">
          <div className="card-head">
            <h2>Perfil multirubro adaptable</h2>
            <span className="chip info">
              Activo:{" "}
              {PERFILES_RUBRO.find((r) => r.id === modulosCtx.rubro_activo)?.etiqueta ?? "General"}
            </span>
          </div>
          <div className="rubros-bar" role="group" aria-label="Perfiles predefinidos de rubro">
            {PERFILES_RUBRO.map((rubro) => (
              <button
                key={rubro.id}
                type="button"
                className={`btn btn-sm ${modulosCtx.rubro_activo === rubro.id ? "btn-primario" : ""}`}
                disabled={!puedeConfig}
                onClick={() => void manejarPresetRubro(rubro.id)}
              >
                {rubro.etiqueta}
              </button>
            ))}
          </div>
          <div className="modulos-grid">
            {DEFINICION_MODULOS.map((m) => (
              <label key={m.clave} className="modulo-check">
                <input
                  type="checkbox"
                  checked={Boolean(modulosCtx[m.clave])}
                  disabled={!puedeConfig}
                  onChange={() => void manejarToggleModulo(m.clave)}
                />
                <div>
                  <strong>{m.titulo}</strong>
                  <span>{m.detalle}</span>
                </div>
              </label>
            ))}
          </div>
        </section>
      )}

      {tab === "sku" && (
        <form className="card form-stack" onSubmit={(e) => void manejarGuardarPerfil(e)}>
          <div className="card-head">
            <h2>Formato y generación de SKU</h2>
            <span className="chip ok mono">Próximo ejemplo: {skuPreview}</span>
          </div>

          <div className="form-grid">
            <div className="campo">
              <label htmlFor="sku-modo">Modo de generación</label>
              <select
                id="sku-modo"
                value={form.formato_sku_modo}
                disabled={!puedeConfig}
                onChange={(e) =>
                  setForm((p) => ({ ...p, formato_sku_modo: e.target.value as FormatoSkuModo }))
                }
              >
                <option value="manual">Manual</option>
                <option value="secuencial">Secuencial (ART-0001)</option>
                <option value="categoria">Por categoría</option>
                <option value="plantilla">Plantilla personalizada</option>
                <option value="codigo_barras">Usar código de barras</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="sku-prefijo">Prefijo</label>
              <input
                id="sku-prefijo"
                type="text"
                value={form.formato_sku_prefijo}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, formato_sku_prefijo: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="sku-sep">Separador</label>
              <input
                id="sku-sep"
                type="text"
                maxLength={2}
                value={form.formato_sku_separador}
                disabled={!puedeConfig}
                onChange={(e) => setForm((p) => ({ ...p, formato_sku_separador: e.target.value }))}
              />
            </div>
            <div className="campo">
              <label htmlFor="sku-ancho">Dígitos secuenciales</label>
              <input
                id="sku-ancho"
                type="number"
                min={2}
                max={8}
                value={form.formato_sku_ancho}
                disabled={!puedeConfig}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    formato_sku_ancho: parsearEnteroNoNegativo(e.target.value, 8) ?? 4,
                  }))
                }
              />
            </div>
          </div>

          <div className="campo">
            <label htmlFor="sku-plantilla">Plantilla</label>
            <input
              id="sku-plantilla"
              type="text"
              className="mono"
              value={form.formato_sku_plantilla}
              disabled={!puedeConfig}
              onChange={(e) => setForm((p) => ({ ...p, formato_sku_plantilla: e.target.value }))}
            />
            <small className="texto-suave">
              Tokens disponibles: {"{CAT}"}, {"{MARCA:3}"}, {"{NOM:3}"}, {"{TALLE}"}, {"{COLOR}"},{" "}
              {"{SEQ}"}.
            </small>
          </div>

          <label className="check-inline">
            <input
              type="checkbox"
              checked={form.sku_inmutable_impreso}
              disabled={!puedeConfig}
              onChange={(e) =>
                setForm((p) => ({ ...p, sku_inmutable_impreso: e.target.checked }))
              }
            />
            <span>
              <strong>Bloquear SKU si el producto ya tuvo ventas</strong>
              <small>Evita inconsistencias con etiquetas impresas y comprobantes previos.</small>
            </span>
          </label>

          <div className="acciones-fila">
            <button type="submit" className="btn btn-primario" disabled={!puedeConfig || procesando}>
              <Save size={15} aria-hidden="true" />
              <span>Guardar formato de SKU</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={!puede("catalog.edit") || procesando}
              onClick={() => void manejarGenerarSkus()}
            >
              <Sparkles size={15} aria-hidden="true" />
              <span>Generar SKUs faltantes</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={!puedeConfig || procesando}
              onClick={() => void manejarLimpiarHuerfanas()}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>Limpiar imágenes huérfanas</span>
            </button>
          </div>
        </form>
      )}

      {tab === "impresora" && (
        <section className="card form-stack" aria-label="Impresoras y cajón de dinero">
          <div className="card-head">
            <h2>Impresora térmica y cajón de dinero</h2>
            <button type="button" className="btn btn-sm" onClick={() => void cargarExtras()}>
              <RefreshCw size={14} aria-hidden="true" />
              <span>Detectar impresoras</span>
            </button>
          </div>

          {cfgImp && (
            <form className="form-stack" onSubmit={(e) => void manejarGuardarImpresora(e)}>
              <div className="form-grid">
                <div className="campo">
                  <label htmlFor="imp-tipo">Modo de impresión</label>
                  <select
                    id="imp-tipo"
                    value={cfgImp.tipo_conexion}
                    disabled={!puedeImprimir}
                    onChange={(e) =>
                      setCfgImp({
                        ...cfgImp,
                        tipo_conexion: e.target.value as ConfigImpresora["tipo_conexion"],
                      })
                    }
                  >
                    <option value="navegador">Diálogo del sistema / PDF (A4 o ticket)</option>
                    <option value="spooler">Impresora Windows RAW (USB / local)</option>
                    <option value="tcp">Impresora térmica de red (TCP/IP 9100)</option>
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="imp-ancho">Ancho de rollo</label>
                  <select
                    id="imp-ancho"
                    value={cfgImp.ancho_mm}
                    disabled={!puedeImprimir}
                    onChange={(e) =>
                      setCfgImp({
                        ...cfgImp,
                        ancho_mm: parsearEnteroNoNegativo(e.target.value, 210) ?? 80,
                      })
                    }
                  >
                    <option value={58}>58 mm (32 columnas)</option>
                    <option value={80}>80 mm (48 columnas)</option>
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="imp-spooler">Impresora instalada en Windows</label>
                  {impresoras.length > 0 ? (
                    <select
                      id="imp-spooler"
                      value={cfgImp.nombre_spooler}
                      disabled={!puedeImprimir}
                      onChange={(e) => setCfgImp({ ...cfgImp, nombre_spooler: e.target.value })}
                    >
                      <option value="">(Seleccionar impresora)</option>
                      {impresoras.map((im) => (
                        <option key={im.nombre} value={im.nombre}>
                          {im.nombre}
                          {im.predeterminada ? " (Predeterminada)" : ""} · {im.puerto}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="imp-spooler"
                      type="text"
                      value={cfgImp.nombre_spooler}
                      disabled={!puedeImprimir}
                      placeholder={enEntornoTauri() ? "Nombre exacto de cola" : "Disponible en app de escritorio"}
                      onChange={(e) => setCfgImp({ ...cfgImp, nombre_spooler: e.target.value })}
                    />
                  )}
                </div>
                <div className="campo">
                  <label htmlFor="imp-codepage">Tabla de caracteres ESC/POS (codepage)</label>
                  <input
                    id="imp-codepage"
                    type="number"
                    min={0}
                    max={255}
                    value={cfgImp.codepage_escpos ?? 19}
                    disabled={!puedeImprimir}
                    onChange={(e) =>
                      setCfgImp({
                        ...cfgImp,
                        codepage_escpos: parsearEnteroNoNegativo(e.target.value, 255) ?? 19,
                      })
                    }
                  />
                  <small className="texto-suave">19 = CP858 (recomendada para español y ñ/€).</small>
                </div>
                {cfgImp.tipo_conexion === "tcp" && (
                  <>
                    <div className="campo">
                      <label htmlFor="imp-host">IP / Host TCP</label>
                      <input
                        id="imp-host"
                        type="text"
                        value={cfgImp.host_tcp}
                        disabled={!puedeImprimir}
                        onChange={(e) => setCfgImp({ ...cfgImp, host_tcp: e.target.value })}
                      />
                    </div>
                    <div className="campo">
                      <label htmlFor="imp-puerto">Puerto TCP</label>
                      <input
                        id="imp-puerto"
                        type="number"
                        value={cfgImp.puerto_tcp}
                        disabled={!puedeImprimir}
                        onChange={(e) =>
                          setCfgImp({
                            ...cfgImp,
                            puerto_tcp: parsearEnteroNoNegativo(e.target.value, 65535) ?? 9100,
                          })
                        }
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="acciones-fila">
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={cfgImp.abrir_cajon_efectivo}
                    disabled={!puedeImprimir}
                    onChange={(e) =>
                      setCfgImp({ ...cfgImp, abrir_cajon_efectivo: e.target.checked })
                    }
                  />
                  <span>Abrir cajón al cobrar en efectivo</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={cfgImp.cortar_papel}
                    disabled={!puedeImprimir}
                    onChange={(e) => setCfgImp({ ...cfgImp, cortar_papel: e.target.checked })}
                  />
                  <span>Cortar papel automáticamente</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={form.impresion_automatica}
                    disabled={!puedeConfig}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, impresion_automatica: e.target.checked }))
                    }
                  />
                  <span>Imprimir ticket automáticamente al confirmar venta</span>
                </label>
              </div>

              <div className="acciones-fila">
                <button type="submit" className="btn btn-primario" disabled={!puedeImprimir || procesando}>
                  <Save size={15} aria-hidden="true" />
                  <span>Guardar impresora</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!puedeImprimir || !enEntornoTauri()}
                  onClick={() =>
                    void imprimirTicketPrueba()
                      .then((msg) => setAviso({ tipo: "ok", texto: msg }))
                      .catch((err) =>
                        setAviso({
                          tipo: "err",
                          texto: extraerMensajeError(err, "No se pudo imprimir el ticket de prueba."),
                        }),
                      )
                  }
                >
                  <Printer size={15} aria-hidden="true" />
                  <span>Ticket de prueba</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!puedeImprimir || !enEntornoTauri()}
                  onClick={() =>
                    void abrirCajonDinero()
                      .then((msg) => setAviso({ tipo: "ok", texto: msg }))
                      .catch((err) =>
                        setAviso({
                          tipo: "err",
                          texto: extraerMensajeError(err, "No se pudo abrir el cajón."),
                        }),
                      )
                  }
                >
                  Abrir cajón
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {tab === "respaldos" && (
        <section className="card form-stack" aria-label="Respaldos automáticos y restauración">
          <div className="card-head">
            <h2>Respaldos automáticos y restauración</h2>
            <button
              type="button"
              className="btn btn-primario btn-sm"
              disabled={!puedeBackup || !enEntornoTauri() || procesando}
              onClick={() => {
                setProcesando(true);
                void crearRespaldoComprimido()
                  .then((arch) => {
                    setAviso({
                      tipo: "ok",
                      texto: `Respaldo creado: ${arch.nombre} (${formatearTamanoBytesEs(arch.tamano_bytes)}).`,
                    });
                    return cargarExtras();
                  })
                  .catch((err) =>
                    setAviso({
                      tipo: "err",
                      texto: extraerMensajeError(err, "No se pudo crear el respaldo."),
                    }),
                  )
                  .finally(() => setProcesando(false));
              }}
            >
              <HardDriveDownload size={14} aria-hidden="true" />
              <span>Crear respaldo ahora</span>
            </button>
          </div>

          {cfgResp && (
            <form className="form-stack" onSubmit={(e) => void manejarGuardarRespaldo(e)}>
              <div className="form-grid">
                <div className="campo">
                  <label htmlFor="resp-freq">Frecuencia automática (horas)</label>
                  <input
                    id="resp-freq"
                    type="number"
                    min={1}
                    max={168}
                    value={cfgResp.frecuencia_horas}
                    disabled={!puedeBackup}
                    onChange={(e) =>
                      setCfgResp({
                        ...cfgResp,
                        frecuencia_horas: parsearEnteroNoNegativo(e.target.value, 168) ?? 24,
                      })
                    }
                  />
                </div>
                <div className="campo">
                  <label htmlFor="resp-ret">Copias máximas retenidas</label>
                  <input
                    id="resp-ret"
                    type="number"
                    min={1}
                    max={365}
                    value={cfgResp.retencion_maxima}
                    disabled={!puedeBackup}
                    onChange={(e) =>
                      setCfgResp({
                        ...cfgResp,
                        retencion_maxima: parsearEnteroNoNegativo(e.target.value, 365) ?? 15,
                      })
                    }
                  />
                </div>
              </div>
              <div className="acciones-fila">
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={cfgResp.automatico_habilitado}
                    disabled={!puedeBackup}
                    onChange={(e) =>
                      setCfgResp({ ...cfgResp, automatico_habilitado: e.target.checked })
                    }
                  />
                  <span>Respaldos automáticos en segundo plano</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={Boolean(cfgResp.respaldar_al_cerrar_turno)}
                    disabled={!puedeBackup}
                    onChange={(e) =>
                      setCfgResp({ ...cfgResp, respaldar_al_cerrar_turno: e.target.checked })
                    }
                  />
                  <span>Respaldar al cerrar turno de caja</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={Boolean(cfgResp.incluir_imagenes)}
                    disabled={!puedeBackup}
                    onChange={(e) =>
                      setCfgResp({ ...cfgResp, incluir_imagenes: e.target.checked })
                    }
                  />
                  <span>Incluir imágenes de productos</span>
                </label>
              </div>
              <div className="acciones-fila">
                <button type="submit" className="btn btn-primario btn-sm" disabled={!puedeBackup || procesando}>
                  Guardar programación
                </button>
                <span className="texto-suave">
                  Último respaldo: {cfgResp.ultimo_respaldo_en || "Sin registros aún"} · Alerta
                  suba costo: {formatearBpsEs(form.alerta_suba_costo_bps)}
                </span>
              </div>
            </form>
          )}

          <div className="table-wrap" tabIndex={0} role="region" aria-label="Respaldos disponibles">
            <table className="data">
              <thead>
                <tr>
                  <th>Archivo</th>
                  <th>Fecha</th>
                  <th>Tamaño</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {respaldos.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="texto-suave">
                      No hay respaldos guardados todavía.
                    </td>
                  </tr>
                ) : (
                  respaldos.map((r) => (
                    <tr key={r.nombre}>
                      <td className="mono">{r.nombre}</td>
                      <td className="mono">{r.creado_en}</td>
                      <td className="mono">{formatearTamanoBytesEs(r.tamano_bytes)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!puedeBackup}
                          onClick={() => setRespaldoARestaurar(r)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                          <span>Restaurar</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "cobros" && <PanelArcaCobros />}

      {tab === "usuarios" && <PanelSeguridad />}

      {tab === "avanzado" && puedeConfig && (
        <section className="card form-stack" aria-label="Avanzado y diagnóstico">
          <h2>Avanzado / Diagnóstico</h2>
          <p className="texto-suave">
            Información técnica de soporte local, migración de respaldos anteriores y limpieza de
            archivos.
          </p>
          <div className="metric-grid">
            <div className="metric-cell">
              <div className="metric-lbl">Versión</div>
              <div className="metric-val">{estadoSistema?.version_app ?? "0.4.0"}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Esquema / Journal</div>
              <div className="metric-val">
                v{estadoSistema?.version_esquema ?? 0} ·{" "}
                {(estadoSistema?.modo_journal ?? "preview").toUpperCase()}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Integridad</div>
              <div className="metric-val">
                {estadoSistema?.integridad_ok === null || estadoSistema?.integridad_ok === undefined
                  ? "—"
                  : estadoSistema.integridad_ok
                    ? "OK"
                    : "Revisar"}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Registros</div>
              <div className="metric-val">
                {estadoSistema?.total_productos !== null && estadoSistema?.total_productos !== undefined
                  ? formatearEnteroEs(estadoSistema.total_productos)
                  : "—"}
              </div>
              <div className="metric-sub">productos</div>
            </div>
          </div>

          <p className="texto-suave mono-wrap">
            Carpeta de datos:{" "}
            <span className="mono">
              {estadoSistema?.en_vista_previa
                ? "Vista previa web (sin carpeta local)"
                : (estadoSistema?.ruta_bd ?? "—")}
            </span>
          </p>

          <div className="acciones-fila">
            <button
              type="button"
              className="btn btn-primario btn-sm"
              disabled={!enEntornoTauri()}
              onClick={() =>
                void exportarDiagnosticoSoporte()
                  .then((arch) => {
                    descargarArchivoTexto(arch.nombre_archivo, arch.contenido_json, "application/json");
                    toast.success(`Diagnóstico exportado: ${arch.nombre_archivo}`);
                  })
                  .catch((err) =>
                    toast.error(extraerMensajeError(err, "No se pudo exportar el diagnóstico.")),
                  )
              }
            >
              <Download size={14} aria-hidden="true" />
              <span>Exportar diagnóstico JSON</span>
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={!enEntornoTauri()}
              onClick={() => void manejarLimpiarHuerfanas()}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Limpiar imágenes huérfanas</span>
            </button>

            <label className="btn btn-sm" style={{ cursor: "pointer" }}>
              <Upload size={14} aria-hidden="true" />
              <span>Importar respaldo mostrador.json</span>
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(ev: ChangeEvent<HTMLInputElement>) => {
                  const archivo = ev.target.files?.[0];
                  ev.target.value = "";
                  if (!archivo || !enEntornoTauri()) return;
                  void archivo
                    .text()
                    .then((txt) => migrarDesdeLegacyJson(txt))
                    .then((res) => {
                      toast.success(
                        `Migración completada: ${formatearEnteroEs(res.productos)} productos y ${formatearEnteroEs(res.ventas)} ventas.`,
                      );
                      return cargarExtras();
                    })
                    .catch((err) =>
                      toast.error(
                        extraerMensajeError(err, "No se pudo importar mostrador.json."),
                      ),
                    );
                }}
              />
            </label>
          </div>
        </section>
      )}

      <DialogoConfirmacion
        abierto={respaldoARestaurar !== null}
        titulo="Restaurar respaldo de base de datos"
        descripcion={
          respaldoARestaurar
            ? `Se verificará la integridad de "${respaldoARestaurar.nombre}", se creará una copia previa automática de seguridad y se cerrarán las sesiones activas.`
            : ""
        }
        etiquetaConfirmar="Restaurar respaldo"
        procesando={procesando}
        onConfirmar={() => void confirmarRestauracion()}
        onCancelar={() => setRespaldoARestaurar(null)}
      />
    </div>
  );
}
