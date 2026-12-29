/**
 * Panel unificado de facturación electrónica ARCA y cobros digitales (QR / Mercado Pago).
 */

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { FileCheck2, History, KeyRound, Landmark, QrCode, Wallet, X } from "lucide-react";
import {
  TabCertificados,
  TabColaPendientes,
  TabConfigFiscal,
  type QrModalData,
} from "./arca/TabColaArca";
import { TabCobrosHistorial } from "./arca/TabCobrosHistorial";
import { TabMercadoPago, TabTransferenciasQr } from "./arca/TabTransferenciasMp";
import type { PestanaArca } from "./arca/utilidadesArca";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { CodigoQr, type GeometriaQr } from "./ui/CodigoQr";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { PageHeader } from "./ui/PageHeader";
import { Skeleton } from "./ui/Skeleton";
import { obtenerIdPanelTab, obtenerIdTab, TabPanel, Tabs } from "./ui/Tabs";
import { useModalAccesible } from "./ui/useModalAccesible";
import {
  cargarCredencialArca,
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
import { notificar } from "../lib/avisos";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import { parsearCentavosEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados } from "../lib/navegacion";
import { validarCbuCvu, validarCuitArgentino } from "../lib/validacion";

export function PanelArcaCobros({
  embebido = false,
  ocultarEncabezado = false,
}: {
  embebido?: boolean | undefined;
  ocultarEncabezado?: boolean | undefined;
}) {
  const sinEncabezado = embebido || ocultarEncabezado;
  const tabsId = useId();
  const { moduloActivo, perfil } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");

  const [pestana, setPestana] = useState<PestanaArca>("cola");
  const [cargando, setCargando] = useState(true);
  const [limiteCola, setLimiteCola] = useState(100);
  const [limiteCobros, setLimiteCobros] = useState(50);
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
  const [qrModal, setQrModal] = useState<QrModalData | null>(null);
  const qrDlgRef = useRef<HTMLDialogElement>(null);
  const [errorTransferencia, setErrorTransferencia] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [confirmacionCola, setConfirmacionCola] = useState<
    { tipo: "procesar_cola" } | { tipo: "reintentar"; item: ItemColaArca } | null
  >(null);

  useEffect(() => {
    const dlg = qrDlgRef.current;
    if (!dlg) return;
    if (qrModal && !dlg.open) dlg.showModal();
    else if (!qrModal && dlg.open) dlg.close();
  }, [qrModal]);

  useModalAccesible({
    abierto: qrModal !== null,
    contenedor: qrDlgRef,
    alEscape: () => setQrModal(null),
  });

  const cargar = useCallback(async () => {
    const [cfgARes, itemsRes, cfgCRes, cobrosRes] = await Promise.allSettled([
      obtenerConfigArca(),
      listarColaArca(limiteCola),
      obtenerConfigCobroDigital(),
      listarCobrosDigitales(limiteCobros),
    ]);
    if (cfgARes.status === "fulfilled") setArca(cfgARes.value);
    if (itemsRes.status === "fulfilled") setCola(itemsRes.value);
    if (cfgCRes.status === "fulfilled") setCobrosCfg(cfgCRes.value);
    if (cobrosRes.status === "fulfilled") setHistorialCobros(cobrosRes.value);

    const secciones: Array<[string, PromiseSettledResult<unknown>]> = [
      ["configuración fiscal", cfgARes],
      ["cola de comprobantes", itemsRes],
      ["configuración de cobros digitales", cfgCRes],
      ["historial de cobros", cobrosRes],
    ];
    const fallos = secciones.filter(
      (entrada): entrada is [string, PromiseRejectedResult] => entrada[1].status === "rejected",
    );
    if (fallos.length === secciones.length) {
      notificar({
        id: "arca-cargar-err",
        tono: "error",
        texto: extraerMensajeError(
          fallos[0]?.[1].reason,
          "No se pudo cargar la configuración fiscal y de cobros.",
        ),
      });
    } else if (fallos.length > 0) {
      const nombres = fallos.map(([nombre]) => nombre).join(", ");
      const detalle = extraerMensajeError(fallos[0]?.[1].reason, "");
      notificar({
        id: "arca-cargar-parcial-err",
        tono: "aviso",
        texto: detalle
          ? `No se pudo cargar: ${nombres}. ${detalle}`
          : `No se pudo cargar: ${nombres}.`,
      });
    }
    setCargando(false);
  }, [limiteCola, limiteCobros]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarGuardarArca(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
    if (arca.cuit_emisor.trim() && !validarCuitArgentino(arca.cuit_emisor)) {
      notificar({
        id: "arca-cuit-err",
        tono: "error",
        texto: "El CUIT emisor no es válido.",
      });
      return;
    }
    setProcesando(true);
    try {
      const saved = await guardarConfigArca(arca);
      setArca(saved);
      emitirDatosActualizados();
      notificar({
        id: "arca-config-ok",
        tono: "exito",
        texto: "Configuración fiscal guardada.",
      });
    } catch (err) {
      notificar({
        id: "arca-config-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración fiscal."),
      });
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
    if (!file || procesando) return;
    setProcesando(true);
    try {
      const contenido = await file.text();
      const saved = await cargarCredencialArca(tipo, contenido);
      setArca(saved);
      emitirDatosActualizados();
      notificar({
        id: `arca-cred-${tipo}-ok`,
        tono: "exito",
        texto:
          tipo === "certificado"
            ? "Certificado digital validado y guardado."
            : "Clave privada guardada de forma segura en este equipo.",
      });
    } catch (err) {
      notificar({
        id: "arca-cred-err",
        tono: "error",
        texto: extraerMensajeError(err, "El archivo seleccionado no es válido."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarProcesarCola() {
    if (procesando) return;
    setProcesando(true);
    try {
      const n = await procesarColaArca();
      setConfirmacionCola(null);
      notificar({
        id: "arca-cola-ok",
        tono: "exito",
        texto: `Comprobantes procesados: ${n} ${n === 1 ? "comprobante" : "comprobantes"}.`,
      });
      emitirDatosActualizados();
      await cargar();
    } catch (err) {
      notificar({
        id: "arca-cola-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudieron procesar los comprobantes pendientes."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarReintentar(id: number) {
    if (procesando) return;
    setProcesando(true);
    try {
      await reintentarItemArca(id);
      setConfirmacionCola(null);
      notificar({
        id: `arca-reintentar-${id}-ok`,
        tono: "exito",
        texto: `Comprobante #${id} reenviado.`,
      });
      emitirDatosActualizados();
      await cargar();
    } catch (err) {
      notificar({
        id: `arca-reintentar-${id}-err`,
        tono: "error",
        texto: extraerMensajeError(err, `No se pudo reintentar el comprobante #${id}.`),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarCobros(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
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
      emitirDatosActualizados();
      notificar({
        id: "cobros-config-ok",
        tono: "exito",
        texto: "Configuración de cobros digitales guardada.",
      });
    } catch (err) {
      notificar({
        id: "cobros-config-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración de cobros."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGenerarQr() {
    if (procesando) return;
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
    setProcesando(true);
    try {
      const res = await generarQrCobro(cents, "PRUEBA-POS");
      setQrPreview({ payload: res.payload, geo: res.qr_geometria });
      notificar({
        id: "cobros-qr-ok",
        tono: "exito",
        texto: "Código QR de cobro generado.",
      });
    } catch (err) {
      setErrorTransferencia(extraerMensajeError(err, "No se pudo generar el QR de cobro."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarTokenMp(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
    if (!mpTokenInput.trim()) {
      notificar({
        id: "mp-token-vacio",
        tono: "error",
        texto: "Ingresá el token de acceso de Mercado Pago.",
      });
      return;
    }
    setProcesando(true);
    try {
      const saved = await guardarTokenMercadopago(mpTokenInput.trim());
      setCobrosCfg(saved);
      setMpTokenInput("");
      emitirDatosActualizados();
      notificar({
        id: "mp-token-ok",
        tono: "exito",
        texto: "Token de acceso guardado de forma segura en este equipo.",
      });
    } catch (err) {
      notificar({
        id: "mp-token-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar el token de acceso."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarEliminarTokenMp() {
    if (procesando) return;
    setProcesando(true);
    try {
      const saved = await eliminarTokenMercadopago();
      setCobrosCfg(saved);
      setConfirmarBorrarToken(false);
      emitirDatosActualizados();
      notificar({
        id: "mp-token-del-ok",
        tono: "exito",
        texto: "Token de Mercado Pago eliminado de este equipo.",
      });
    } catch (err) {
      notificar({
        id: "mp-token-del-err",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo eliminar el token."),
      });
    } finally {
      setProcesando(false);
    }
  }

  const tieneCredenciales =
    arca.certificado_cargado ||
    arca.clave_cargada ||
    Boolean((cobrosCfg.cbu_cvu ?? "").trim()) ||
    cobrosCfg.mp_token_configurado;

  const badges =
    !arcaActiva || !tieneCredenciales ? (
      <>
        {!arcaActiva && <BadgeEstado tono="info">Facturación electrónica desactivada</BadgeEstado>}
        {!tieneCredenciales && (
          <BadgeEstado tono="warn">Faltan credenciales propias del comercio</BadgeEstado>
        )}
      </>
    ) : undefined;

  return (
    <div className="form-stack">
      {!sinEncabezado && (
        <PageHeader
          titulo="Facturación y Cobros Digitales"
          subtitulo="Facturación electrónica ARCA, certificados digitales, QR de Transferencias 3.0 y Mercado Pago integrados localmente."
          badges={badges}
        />
      )}

      {sinEncabezado && badges && (
        <div className="acciones-fila resumen-sep-gap" role="status">
          {badges}
        </div>
      )}

      {cargando && (
        <div className="card">
          <Skeleton filas={4} />
        </div>
      )}

      <Tabs<PestanaArca>
        ariaLabel="Secciones de facturación y cobros"
        baseId={tabsId}
        conPanel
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

      {pestana === "cola" && cola.length >= limiteCola && (
        <AvisoEnLinea tono="info">
          Mostrando los últimos {cola.length} comprobantes de la cola.{" "}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setLimiteCola((l) => l + 100)}
          >
            Cargar más comprobantes
          </button>
        </AvisoEnLinea>
      )}

      {pestana === "cobros" && historialCobros.length >= limiteCobros && (
        <AvisoEnLinea tono="info">
          Mostrando los últimos {historialCobros.length} cobros digitales.{" "}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setLimiteCobros((l) => l + 50)}
          >
            Cargar más cobros
          </button>
        </AvisoEnLinea>
      )}

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "cola")}
        labelledBy={obtenerIdTab(tabsId, "cola")}
        oculto={pestana !== "cola"}
      >
        <TabColaPendientes
          cola={cola}
          puedeConfig={puedeConfig}
          procesando={procesando}
          onProcesarCola={() => setConfirmacionCola({ tipo: "procesar_cola" })}
          onReintentar={(item) => setConfirmacionCola({ tipo: "reintentar", item })}
          onVerQr={setQrModal}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "config")}
        labelledBy={obtenerIdTab(tabsId, "config")}
        oculto={pestana !== "config"}
      >
        <TabConfigFiscal
          arca={arca}
          puedeConfig={puedeConfig}
          procesando={procesando}
          onChangeArca={setArca}
          onGuardar={(e) => void manejarGuardarArca(e)}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "certificados")}
        labelledBy={obtenerIdTab(tabsId, "certificados")}
        oculto={pestana !== "certificados"}
      >
        <TabCertificados
          arca={arca}
          puedeConfig={puedeConfig}
          procesando={procesando}
          onSubirPem={(tipo, e) => void manejarSubirPem(tipo, e)}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "transferencias")}
        labelledBy={obtenerIdTab(tabsId, "transferencias")}
        oculto={pestana !== "transferencias"}
      >
        <TabTransferenciasQr
          cobrosCfg={cobrosCfg}
          puedeConfig={puedeConfig}
          procesando={procesando}
          errorTransferencia={errorTransferencia}
          montoPrueba={montoPrueba}
          qrPreview={qrPreview}
          onChangeCobros={setCobrosCfg}
          onGuardar={(e) => void manejarGuardarCobros(e)}
          onChangeMontoPrueba={setMontoPrueba}
          onGenerarQr={() => void manejarGenerarQr()}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "mercadopago")}
        labelledBy={obtenerIdTab(tabsId, "mercadopago")}
        oculto={pestana !== "mercadopago"}
      >
        <TabMercadoPago
          cobrosCfg={cobrosCfg}
          mpTokenInput={mpTokenInput}
          puedeConfig={puedeConfig}
          procesando={procesando}
          onChangeCobros={setCobrosCfg}
          onChangeToken={setMpTokenInput}
          onGuardarToken={(e) => void manejarGuardarTokenMp(e)}
          onPedirBorrarToken={() => setConfirmarBorrarToken(true)}
          onGuardarAjustes={(e) => void manejarGuardarCobros(e)}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "cobros")}
        labelledBy={obtenerIdTab(tabsId, "cobros")}
        oculto={pestana !== "cobros"}
      >
        <TabCobrosHistorial
          historialCobros={historialCobros}
          onRecargar={cargar}
          onVerQr={setQrModal}
        />
      </TabPanel>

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
            <div className="modal-body qr-preview-centrado">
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
        abierto={confirmacionCola !== null}
        titulo={
          confirmacionCola?.tipo === "procesar_cola"
            ? "Procesar comprobantes pendientes"
            : confirmacionCola
              ? `Reintentar comprobante #${confirmacionCola.item.id}`
              : "Confirmar envío fiscal"
        }
        descripcion={
          confirmacionCola?.tipo === "procesar_cola"
            ? `Se enviarán los comprobantes pendientes en la cola fiscal hacia ARCA (${arca.ambiente === "produccion" ? "producción real" : "homologación"}). ¿Querés continuar?`
            : confirmacionCola
              ? `Se reenviará el comprobante #${confirmacionCola.item.id} hacia ARCA (${arca.ambiente === "produccion" ? "producción real" : "homologación"}). ¿Querés continuar?`
              : ""
        }
        etiquetaConfirmar={
          confirmacionCola?.tipo === "procesar_cola" ? "Procesar pendientes" : "Reintentar envío"
        }
        procesando={procesando}
        onConfirmar={() => {
          if (!confirmacionCola) return;
          if (confirmacionCola.tipo === "procesar_cola") {
            void manejarProcesarCola();
          } else {
            void manejarReintentar(confirmacionCola.item.id);
          }
        }}
        onCancelar={() => {
          if (!procesando) setConfirmacionCola(null);
        }}
      />

      <DialogoConfirmacion
        abierto={confirmarBorrarToken}
        titulo="Eliminar token de Mercado Pago"
        descripcion="Se eliminará el token guardado en este equipo. Hasta cargar uno nuevo no podrás generar órdenes dinámicas ni cobros Point."
        etiquetaConfirmar="Eliminar token"
        peligroso
        procesando={procesando}
        onConfirmar={() => void confirmarEliminarTokenMp()}
        onCancelar={() => setConfirmarBorrarToken(false)}
      />
    </div>
  );
}
