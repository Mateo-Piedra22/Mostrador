import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  FileCheck2,
  History,
  KeyRound,
  Landmark,
  QrCode,
  RefreshCw,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BadgeEstado, type TonoEstado } from "./ui/BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./ui/CodigoQr";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { MoneyInput } from "./ui/MoneyInput";
import { Switch } from "./ui/Switch";
import { TablaDatos } from "./ui/TablaDatos";
import { Tabs } from "./ui/Tabs";
import {
  cancelarCobroDigital,
  cargarCredencialArca,
  consultarEstadoCobroDigital,
  eliminarTokenMercadopago,
  generarQrCobro,
  guardarConfigArca,
  guardarConfigCobroDigital,
  guardarTokenMercadopago,
  listarCobrosDigitales,
  listarColaArca,
  obtenerConfigArca,
  obtenerConfigCobroDigital,
  procesarColaArca,
  reintentarItemArca,
  type CobroDigital,
  type ConfigArca,
  type ConfigCobroDigital,
  type ItemColaArca,
} from "../lib/arca";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearCentavosEs,
  hoyArgentinaYmd,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
} from "../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import { formatearCuitEnVivo, validarCbuCvu, validarCuitArgentino } from "../lib/validacion";

type PestanaArca = "cola" | "config" | "certificados" | "transferencias" | "mercadopago" | "cobros";

function nombreComprobante(tipo: number): string {
  switch (tipo) {
    case 1:
      return "Factura A";
    case 3:
      return "NC A";
    case 6:
      return "Factura B";
    case 8:
      return "NC B";
    case 11:
      return "Factura C";
    case 13:
      return "NC C";
    default:
      return `Cmp ${tipo}`;
  }
}

function tonoCola(estado: string): TonoEstado {
  if (estado === "emitido" || estado === "aprobado") return "ok";
  if (estado === "error" || estado === "rechazado") return "err";
  return "warn";
}

function diasHastaFechaYmd(fechaYmd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fechaYmd.trim());
  if (!m) return null;
  const hoy = /^(\d{4})-(\d{2})-(\d{2})/.exec(hoyArgentinaYmd());
  if (!hoy) return null;
  const msVenc = Date.UTC(
    parsearEnteroNoNegativo(m[1] ?? "") ?? 0,
    (parsearEnteroNoNegativo(m[2] ?? "") ?? 1) - 1,
    parsearEnteroNoNegativo(m[3] ?? "") ?? 1,
  );
  const msHoy = Date.UTC(
    parsearEnteroNoNegativo(hoy[1] ?? "") ?? 0,
    (parsearEnteroNoNegativo(hoy[2] ?? "") ?? 1) - 1,
    parsearEnteroNoNegativo(hoy[3] ?? "") ?? 1,
  );
  return Math.trunc((msVenc - msHoy) / 86_400_000);
}

function estadoVencimientoCert(fechaYmd: string): { tono: TonoEstado; texto: string } {
  const dias = diasHastaFechaYmd(fechaYmd);
  if (dias === null) return { tono: "info", texto: `Vence el ${fechaYmd}` };
  if (dias < 0) return { tono: "err", texto: `Vencido el ${fechaYmd}` };
  if (dias <= 15) return { tono: "err", texto: `Vence en ${dias} ${dias === 1 ? "día" : "días"} (${fechaYmd})` };
  if (dias <= 45) return { tono: "warn", texto: `Vence en ${dias} días (${fechaYmd})` };
  return { tono: "ok", texto: `Vigente hasta ${fechaYmd}` };
}

function etiquetaProveedor(p: string): string {
  if (p === "transferencia_3_0") return "Transferencias 3.0";
  if (p === "mercadopago_qr") return "Mercado Pago QR";
  if (p === "mercadopago_point") return "Mercado Pago Point";
  return p;
}

export function PanelArcaCobros() {
  const { moduloActivo, perfil } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");

  const [pestana, setPestana] = useState<PestanaArca>("cola");
  const [arca, setArca] = useState<ConfigArca>({
    habilitado: false,
    ambiente: "homologacion",
    cuit_emisor: "",
    razon_social: "",
    punto_venta: 1,
    condicion_iva: "monotributo",
    inicio_actividades: "",
    certificado_cargado: false,
    clave_cargada: false,
    emitir_nc_automatica: true,
    emision_automatica: false,
    cert_vencimiento: "",
    cert_subject: "",
  });
  const [cola, setCola] = useState<ItemColaArca[]>([]);
  const [cobrosCfg, setCobrosCfg] = useState<ConfigCobroDigital>({
    qr_habilitado: false,
    proveedor: "transferencia_3_0",
    alias_cbu: "",
    nombre_comercio_qr: perfil.nombre_comercio || "Mi Comercio",
    ciudad_qr: "Buenos Aires",
    mp_habilitado: false,
    mp_pos_external_id: "",
    mp_user_id: "",
    cuit_comercio: "",
    cbu_cvu: "",
    mcc: "5411",
    mp_point_device_id: "",
    mp_sandbox: true,
    mp_token_configurado: false,
  });
  const [historialCobros, setHistorialCobros] = useState<CobroDigital[]>([]);
  const [mpTokenInput, setMpTokenInput] = useState("");
  const [confirmarBorrarToken, setConfirmarBorrarToken] = useState(false);
  const [montoPrueba, setMontoPrueba] = useState("1500,00");
  const [qrPreview, setQrPreview] = useState<{ payload: string; geo: GeometriaQr } | null>(null);
  const [qrModal, setQrModal] = useState<{
    titulo: string;
    payload: string;
    geo: GeometriaQr;
  } | null>(null);
  const qrDlgRef = useRef<HTMLDialogElement>(null);
  const [errorTransferencia, setErrorTransferencia] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);

  useEffect(() => {
    const dlg = qrDlgRef.current;
    if (!dlg) return;
    if (qrModal && !dlg.open) {
      dlg.showModal();
    } else if (!qrModal && dlg.open) {
      dlg.close();
    }
  }, [qrModal]);

  const cargar = useCallback(async () => {
    try {
      const [cfgA, items, cfgC, cobros] = await Promise.all([
        obtenerConfigArca(),
        listarColaArca(100),
        obtenerConfigCobroDigital(),
        listarCobrosDigitales(50),
      ]);
      setArca(cfgA);
      setCola(items);
      setCobrosCfg(cfgC);
      setHistorialCobros(cobros);
    } catch (err) {
      toast.error(
        extraerMensajeError(err, "No se pudo cargar la configuración fiscal y de cobros."),
      );
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarGuardarArca(ev: FormEvent) {
    ev.preventDefault();
    if (arca.cuit_emisor.trim() && !validarCuitArgentino(arca.cuit_emisor)) {
      toast.error("El CUIT emisor no es válido.");
      return;
    }
    setProcesando(true);
    try {
      const saved = await guardarConfigArca(arca);
      setArca(saved);
      toast.success("Configuración fiscal guardada.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo guardar la configuración fiscal."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarSubirPem(
    tipo: "certificado" | "clave",
    ev: ChangeEvent<HTMLInputElement>,
  ) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const contenido = await file.text();
      const saved = await cargarCredencialArca(tipo, contenido);
      setArca(saved);
      toast.success(
        tipo === "certificado"
          ? "Certificado digital validado y guardado."
          : "Clave privada guardada de forma segura en este equipo.",
      );
    } catch (err) {
      toast.error(extraerMensajeError(err, "El archivo seleccionado no es válido."));
    }
  }

  async function manejarProcesarCola() {
    setProcesando(true);
    try {
      const n = await procesarColaArca();
      toast.success(
        `Comprobantes procesados: ${n} ${n === 1 ? "comprobante" : "comprobantes"}.`,
      );
      await cargar();
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudieron procesar los comprobantes pendientes."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarReintentar(id: number) {
    try {
      await reintentarItemArca(id);
      toast.success(`Comprobante #${id} reenviado.`);
      await cargar();
    } catch (err) {
      toast.error(extraerMensajeError(err, `No se pudo reintentar el comprobante #${id}.`));
    }
  }

  async function manejarGuardarCobros(ev: FormEvent) {
    ev.preventDefault();
    setErrorTransferencia(null);
    if (pestana === "transferencias") {
      if (cobrosCfg.cuit_comercio?.trim() && !validarCuitArgentino(cobrosCfg.cuit_comercio)) {
        setErrorTransferencia("El CUIT del comercio no es válido (verificá los 11 dígitos).");
        return;
      }
      if (cobrosCfg.cbu_cvu?.trim() && !validarCbuCvu(cobrosCfg.cbu_cvu)) {
        setErrorTransferencia("El CBU o CVU debe tener 22 dígitos con dígito verificador válido.");
        return;
      }
    }
    setProcesando(true);
    try {
      const saved = await guardarConfigCobroDigital(cobrosCfg);
      setCobrosCfg(saved);
      toast.success("Configuración de cobros digitales guardada.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo guardar la configuración de cobros."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGenerarQr() {
    setErrorTransferencia(null);
    if (cobrosCfg.cuit_comercio?.trim() && !validarCuitArgentino(cobrosCfg.cuit_comercio)) {
      setErrorTransferencia("El CUIT del comercio no es válido.");
      return;
    }
    if (cobrosCfg.cbu_cvu?.trim() && !validarCbuCvu(cobrosCfg.cbu_cvu)) {
      setErrorTransferencia("El CBU o CVU ingresado no es válido.");
      return;
    }
    const cents = parsearCentavosEs(montoPrueba);
    if (cents === null || cents <= 0) {
      setErrorTransferencia("Ingresá un monto positivo válido.");
      return;
    }
    try {
      const res = await generarQrCobro(cents, "PRUEBA-POS");
      setQrPreview({ payload: res.payload, geo: res.qr_geometria });
      toast.success("Código QR de cobro generado.");
    } catch (err) {
      setErrorTransferencia(extraerMensajeError(err, "No se pudo generar el QR de cobro."));
    }
  }

  async function manejarGuardarTokenMp(ev: FormEvent) {
    ev.preventDefault();
    if (!mpTokenInput.trim()) {
      toast.error("Ingresá el token de acceso de Mercado Pago.");
      return;
    }
    setProcesando(true);
    try {
      const saved = await guardarTokenMercadopago(mpTokenInput.trim());
      setCobrosCfg(saved);
      setMpTokenInput("");
      toast.success("Token de acceso guardado de forma segura en este equipo.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo guardar el token de acceso."));
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarEliminarTokenMp() {
    setProcesando(true);
    try {
      const saved = await eliminarTokenMercadopago();
      setCobrosCfg(saved);
      setConfirmarBorrarToken(false);
      toast.success("Token de Mercado Pago eliminado de este equipo.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo eliminar el token."));
    } finally {
      setProcesando(false);
    }
  }

  const cbuValido = cobrosCfg.cbu_cvu ? validarCbuCvu(cobrosCfg.cbu_cvu) : null;
  const tieneCredenciales =
    arca.certificado_cargado ||
    arca.clave_cargada ||
    Boolean((cobrosCfg.cbu_cvu ?? "").trim()) ||
    cobrosCfg.mp_token_configurado;
  const certEstado = arca.cert_vencimiento ? estadoVencimientoCert(arca.cert_vencimiento) : null;

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Facturación y Cobros Digitales</h1>
        <p>
          Facturación electrónica ARCA, certificados digitales, QR de Transferencias 3.0 y Mercado
          Pago integrados localmente.
        </p>
      </div>

      {(!arcaActiva || !tieneCredenciales) && (
        <div className="acciones-fila" role="status" style={{ gap: 6 }}>
          {!arcaActiva && (
            <BadgeEstado tono="info">Facturación electrónica desactivada</BadgeEstado>
          )}
          {!tieneCredenciales && (
            <BadgeEstado tono="warn">Faltan credenciales propias del comercio</BadgeEstado>
          )}
        </div>
      )}

      <Tabs<PestanaArca>
        ariaLabel="Secciones de facturación y cobros"
        activa={pestana}
        onChange={setPestana}
        tabs={[
          {
            id: "cola",
            etiqueta: `Comprobantes pendientes (${cola.length})`,
            icono: <FileCheck2 size={14} aria-hidden="true" />,
          },
          {
            id: "config",
            etiqueta: "Facturación electrónica",
            icono: <Landmark size={14} aria-hidden="true" />,
          },
          {
            id: "certificados",
            etiqueta: "Certificados",
            icono: <KeyRound size={14} aria-hidden="true" />,
          },
          {
            id: "transferencias",
            etiqueta: "Transferencias 3.0 (QR)",
            icono: <QrCode size={14} aria-hidden="true" />,
          },
          {
            id: "mercadopago",
            etiqueta: "Mercado Pago",
            icono: <Wallet size={14} aria-hidden="true" />,
          },
          {
            id: "cobros",
            etiqueta: `Historial de cobros (${historialCobros.length})`,
            icono: <History size={14} aria-hidden="true" />,
          },
        ]}
      />

      {pestana === "cola" && (
        <section className="card form-stack">
          <div className="card-head">
            <h2>Comprobantes pendientes de envío</h2>
            {puedeConfig && (
              <button
                type="button"
                className="btn btn-primario btn-sm"
                disabled={procesando || !enEntornoTauri()}
                onClick={() => void manejarProcesarCola()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Procesar pendientes</span>
              </button>
            )}
          </div>
          <TablaDatos
            ariaLabel="Comprobantes pendientes"
            filas={cola}
            obtenerClave={(it) => it.id}
            vacio="No hay comprobantes pendientes en la cola fiscal."
            columnas={[
              {
                clave: "origen",
                titulo: "Origen",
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
                render: (it) => nombreComprobante(it.tipo_comprobante),
              },
              {
                clave: "numero",
                titulo: "N.º",
                render: (it) => (
                  <span className="mono">
                    {String(it.punto_venta).padStart(5, "0")}-
                    {it.numero_comprobante ? String(it.numero_comprobante).padStart(8, "0") : "—"}
                  </span>
                ),
              },
              {
                clave: "estado",
                titulo: "Estado",
                render: (it) => (
                  <BadgeEstado tono={tonoCola(it.estado)}>{it.estado}</BadgeEstado>
                ),
              },
              {
                clave: "intentos",
                titulo: "Intentos",
                render: (it) => <span className="mono">{it.intentos}</span>,
              },
              {
                clave: "error",
                titulo: "Último error",
                render: (it) => (
                  <span className="sku-wrap">{it.error_ultimo || "—"}</span>
                ),
              },
              {
                clave: "reintento",
                titulo: "Próximo reintento",
                render: (it) => (
                  <span className="mono">{it.proximo_reintento_en || "—"}</span>
                ),
              },
              {
                clave: "acciones",
                titulo: "Acciones",
                render: (it) => (
                  <div className="acciones-fila" style={{ gap: 4 }}>
                    {it.estado !== "emitido" && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void manejarReintentar(it.id)}
                      >
                        Reintentar
                      </button>
                    )}
                    {it.qr_geometria && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setQrModal({
                            titulo: `QR fiscal ${nombreComprobante(it.tipo_comprobante)}`,
                            payload: it.qr_payload,
                            geo: it.qr_geometria as GeometriaQr,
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
      )}

      {pestana === "config" && (
        <section className="card form-stack">
          <h2>Datos fiscales de emisión</h2>
          <form className="form-stack" onSubmit={(e) => void manejarGuardarArca(e)}>
            <div className="acciones-fila">
              <Switch
                activo={arca.habilitado}
                etiqueta="Facturación electrónica habilitada"
                deshabilitado={!puedeConfig}
                onChange={(v) => setArca({ ...arca, habilitado: v })}
              />
              <Switch
                activo={Boolean(arca.emision_automatica)}
                etiqueta="Emitir automáticamente al confirmar ventas"
                deshabilitado={!puedeConfig}
                onChange={(v) => setArca({ ...arca, emision_automatica: v })}
              />
              <Switch
                activo={arca.emitir_nc_automatica}
                etiqueta="Generar nota de crédito al devolver"
                deshabilitado={!puedeConfig}
                onChange={(v) => setArca({ ...arca, emitir_nc_automatica: v })}
              />
            </div>

            <div className="form-grid">
              <div className="campo">
                <label htmlFor="arca-amb">Ambiente</label>
                <select
                  id="arca-amb"
                  value={arca.ambiente}
                  disabled={!puedeConfig}
                  onChange={(e) =>
                    setArca({ ...arca, ambiente: e.target.value as ConfigArca["ambiente"] })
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
                    setArca({ ...arca, cuit_emisor: formatearCuitEnVivo(e.target.value) })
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
                  onChange={(e) => setArca({ ...arca, razon_social: e.target.value })}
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
                    setArca({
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
                  onChange={(e) => setArca({ ...arca, condicion_iva: e.target.value })}
                >
                  <option value="monotributo">Responsable Monotributo (C)</option>
                  <option value="responsable_inscripto">IVA Responsable Inscripto (A/B)</option>
                  <option value="exento">IVA Sujeto Exento (C)</option>
                </select>
              </div>
            </div>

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
        </section>
      )}

      {pestana === "certificados" && (
        <section className="card form-stack">
          <h2>Certificado digital y clave privada</h2>
          <p className="texto-suave">
            La clave privada se guarda cifrada fuera de la base principal y nunca vuelve a mostrarse
            en pantalla.
          </p>
          <div className="acciones-fila">
            <BadgeEstado tono={arca.certificado_cargado ? "ok" : "warn"}>
              Certificado: {arca.certificado_cargado ? "Configurado" : "Faltante"}
            </BadgeEstado>
            <BadgeEstado tono={arca.clave_cargada ? "ok" : "warn"}>
              Clave privada: {arca.clave_cargada ? "Configurada" : "Faltante"}
            </BadgeEstado>
            {certEstado && (
              <BadgeEstado tono={certEstado.tono}>{certEstado.texto}</BadgeEstado>
            )}
          </div>
          {arca.cert_subject && (
            <p className="texto-suave mono-wrap">Titular: {arca.cert_subject}</p>
          )}
          {puedeConfig && (
            <div className="acciones-fila">
              <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                Cargar certificado (.crt / .pem)
                <input
                  type="file"
                  accept=".crt,.pem"
                  className="sr-only"
                  onChange={(e) => void manejarSubirPem("certificado", e)}
                />
              </label>
              <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                Cargar clave privada (.key)
                <input
                  type="file"
                  accept=".key,.pem"
                  className="sr-only"
                  onChange={(e) => void manejarSubirPem("clave", e)}
                />
              </label>
            </div>
          )}
        </section>
      )}

      {pestana === "transferencias" && (
        <div className="modulos-grid">
          <section className="card form-stack">
            <h2>QR de Transferencias 3.0</h2>
            {errorTransferencia && (
              <div className="alerta err" role="alert">
                <span>{errorTransferencia}</span>
              </div>
            )}
            <form className="form-stack" onSubmit={(e) => void manejarGuardarCobros(e)}>
              <Switch
                activo={cobrosCfg.qr_habilitado}
                etiqueta="Habilitar cobro con QR de Transferencias 3.0"
                deshabilitado={!puedeConfig}
                onChange={(v) => setCobrosCfg({ ...cobrosCfg, qr_habilitado: v })}
              />
              <div className="form-grid">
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
                      setCobrosCfg({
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
                      setCobrosCfg({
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
                      setCobrosCfg({ ...cobrosCfg, nombre_comercio_qr: e.target.value })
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
                    onChange={(e) => setCobrosCfg({ ...cobrosCfg, ciudad_qr: e.target.value })}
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
          </section>

          <section className="card form-stack">
            <h2>Probar código QR de cobro</h2>
            <div className="acciones-fila" style={{ alignItems: "flex-end" }}>
              <MoneyInput
                id="qr-monto-prueba"
                etiqueta="Monto de prueba"
                valor={montoPrueba}
                onChange={setMontoPrueba}
              />
              <button
                type="button"
                className="btn btn-primario"
                onClick={() => void manejarGenerarQr()}
              >
                Generar QR
              </button>
            </div>
            {qrPreview && (
              <div style={{ display: "flex", justifyContent: "center", paddingTop: 8 }}>
                <CodigoQr
                  geometria={qrPreview.geo}
                  payload={qrPreview.payload}
                  tamanoPx={210}
                  ariaLabel="Vista previa de QR Transferencias 3.0"
                  mostrarAcciones
                  nombreArchivo="qr-transferencia.svg"
                />
              </div>
            )}
          </section>
        </div>
      )}

      {pestana === "mercadopago" && (
        <section className="card form-stack">
          <div className="card-head">
            <h2>Mercado Pago (QR dinámico y Point)</h2>
            <BadgeEstado tono={cobrosCfg.mp_token_configurado ? "ok" : "warn"}>
              {cobrosCfg.mp_token_configurado ? "Token guardado" : "Sin token"}
            </BadgeEstado>
          </div>

          <form className="form-stack" onSubmit={(e) => void manejarGuardarTokenMp(e)}>
            <div className="acciones-fila" style={{ alignItems: "flex-end" }}>
              <div className="campo" style={{ flex: 1, minWidth: 240 }}>
                <label htmlFor="mp-token">Token de acceso</label>
                <input
                  id="mp-token"
                  type="password"
                  autoComplete="off"
                  placeholder="Pegá tu token de acceso…"
                  value={mpTokenInput}
                  disabled={!puedeConfig}
                  onChange={(e) => setMpTokenInput(e.target.value)}
                />
                <small className="texto-suave">
                  Guardado de forma segura en este equipo. Nunca se vuelve a mostrar.
                </small>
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
                  className="btn btn-peligro btn-sm"
                  onClick={() => setConfirmarBorrarToken(true)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Eliminar token</span>
                </button>
              )}
            </div>
          </form>

          <form className="form-stack" onSubmit={(e) => void manejarGuardarCobros(e)}>
            <div className="acciones-fila">
              <Switch
                activo={cobrosCfg.mp_habilitado}
                etiqueta="Habilitar Mercado Pago"
                deshabilitado={!puedeConfig}
                onChange={(v) => setCobrosCfg({ ...cobrosCfg, mp_habilitado: v })}
              />
              <Switch
                activo={Boolean(cobrosCfg.mp_sandbox)}
                etiqueta="Modo prueba (sandbox)"
                deshabilitado={!puedeConfig}
                onChange={(v) => setCobrosCfg({ ...cobrosCfg, mp_sandbox: v })}
              />
            </div>

            <div className="form-grid">
              <div className="campo">
                <label htmlFor="mp-user">ID de usuario</label>
                <input
                  id="mp-user"
                  type="text"
                  className="mono"
                  value={cobrosCfg.mp_user_id}
                  disabled={!puedeConfig}
                  onChange={(e) => setCobrosCfg({ ...cobrosCfg, mp_user_id: e.target.value })}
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
                    setCobrosCfg({ ...cobrosCfg, mp_pos_external_id: e.target.value })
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
                    setCobrosCfg({ ...cobrosCfg, mp_point_device_id: e.target.value })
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
        </section>
      )}

      {pestana === "cobros" && (
        <section className="card form-stack">
          <div className="card-head">
            <h2>Historial de cobros digitales</h2>
            <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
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
              { clave: "fecha", titulo: "Fecha", render: (c) => <span className="mono">{c.creado_en}</span> },
              { clave: "prov", titulo: "Medio", render: (c) => etiquetaProveedor(c.proveedor) },
              { clave: "ref", titulo: "Referencia", render: (c) => <span className="mono">{c.external_reference}</span> },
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
                              .then(() => cargar())
                              .catch((err) =>
                                toast.error(
                                  extraerMensajeError(err, "No se pudo consultar el estado."),
                                ),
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
                              .then(() => cargar())
                              .catch((err) =>
                                toast.error(extraerMensajeError(err, "No se pudo cancelar.")),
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
                          setQrModal({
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
      )}

      <dialog
        ref={qrDlgRef}
        className="modal"
        aria-labelledby="titulo-qr-cobro-digital"
        onCancel={(e) => {
          e.preventDefault();
          setQrModal(null);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setQrModal(null);
        }}
      >
        {qrModal && (
          <>
            <div className="modal-head">
              <h2 id="titulo-qr-cobro-digital">{qrModal.titulo}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Cerrar código QR"
                onClick={() => setQrModal(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="modal-body" style={{ display: "flex", justifyContent: "center" }}>
              <CodigoQr
                geometria={qrModal.geo}
                payload={qrModal.payload}
                tamanoPx={240}
                ariaLabel={qrModal.titulo}
                mostrarAcciones
              />
            </div>
          </>
        )}
      </dialog>

      <DialogoConfirmacion
        abierto={confirmarBorrarToken}
        titulo="Eliminar token de Mercado Pago"
        descripcion="Se eliminará el token guardado en este equipo. Hasta cargar uno nuevo no podrás generar órdenes dinámicas ni cobros Point."
        etiquetaConfirmar="Eliminar token"
        procesando={procesando}
        onConfirmar={() => void confirmarEliminarTokenMp()}
        onCancelar={() => setConfirmarBorrarToken(false)}
      />
    </div>
  );
}
