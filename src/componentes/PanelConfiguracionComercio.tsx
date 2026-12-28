/**
 * Panel unificado de Configuración del Comercio:
 * - Comercio y Ticket (vista previa editorial en vivo `58mm` / `80mm` / `A4`).
 * - Rubro y Módulos (8 flags reales `mod_*`).
 * - Productos y SKU (5 modos configurables y generación de faltantes).
 * - Impresora y Cajón (`FormularioImpresora` SSOT preservando `impresion_automatica`).
 * - Cobros y Facturación (`PanelArcaCobros` integrado sin encabezado duplicado).
 * - Respaldos (`SeccionRespaldos` SSOT unificado).
 * - Usuarios y Permisos (`PanelSeguridad` integrado sin encabezado duplicado).
 * - Avanzado y diagnóstico local.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { QrCode } from "lucide-react";
import { FormularioImpresora } from "./compartidos/FormularioImpresora";
import { ModalEscanerMovil } from "./compartidos/ModalEscanerMovil";
import { SeccionRespaldos } from "./compartidos/SeccionRespaldos";
import type { AnchoComprobante } from "./comprobantes/ComprobanteImprimible";
import { TabAvanzado } from "./configuracion/TabAvanzado";
import { TabComercioTicket } from "./configuracion/TabComercioTicket";
import {
  PERFILES_RUBRO,
  TabFormatoSku,
  TabModulosRubro,
} from "./configuracion/TabModulosSku";
import { PanelArcaCobros } from "./PanelArcaCobros";
import { PanelSeguridad } from "./PanelSeguridad";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { Tabs } from "./ui/Tabs";
import { usePerfil, type ClaveModuloRubro } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  generarSkusFaltantes,
  limpiarImagenesHuerfanas,
  previsualizarProximoSku,
} from "../lib/catalogo";
import { formatearBpsEs, parsearBpsEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados } from "../lib/navegacion";
import { guardarPerfilComercio, type PerfilComercio } from "../lib/perfil";
import {
  actualizarModulosRubro,
  obtenerEstadoSistema,
  obtenerPresetRubro,
  type EstadoSistema,
  type ModulosRubro,
} from "../lib/tauri";
import { validarCuitArgentino, validarEmail } from "../lib/validacion";

type TabConfig =
  | "comercio"
  | "modulos"
  | "sku"
  | "impresora"
  | "cobros"
  | "respaldos"
  | "usuarios"
  | "avanzado";

function formatearBpsParaInput(bps: number): string {
  const sinPorcentaje = formatearBpsEs(bps, 2).replace(/%$/, "");
  return sinPorcentaje.includes(",")
    ? sinPorcentaje.replace(/0+$/, "").replace(/,$/, "")
    : sinPorcentaje;
}

export function PanelConfiguracionComercio() {
  const {
    perfil: perfilCtx,
    modulos: modulosCtx,
    paletaPreferida,
    preferenciasUi,
    actualizarPerfilLocal,
    actualizarModulosLocal,
    cambiarTema,
    cambiarPaleta,
    guardarPreferenciasUi,
  } = usePerfil();
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");
  const puedeImprimir = puede("prints.manage") || puedeConfig;
  const puedeBackup = puede("backup.manage") || puedeConfig;

  const [tab, setTab] = useState<TabConfig>("comercio");
  const [form, setForm] = useState<PerfilComercio>(perfilCtx);
  const [previewAncho, setPreviewAncho] = useState<AnchoComprobante>(perfilCtx.ancho_ticket);
  const [alertaSubaTexto, setAlertaSubaTexto] = useState(() =>
    formatearBpsParaInput(perfilCtx.alerta_suba_costo_bps),
  );
  const [skuPreview, setSkuPreview] = useState("ART-0001");
  const [estadoSistema, setEstadoSistema] = useState<EstadoSistema | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [escanerAbierto, setEscanerAbierto] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);
  const perfilBaseRef = useRef(perfilCtx);

  useEffect(() => {
    const prevBase = perfilBaseRef.current;
    perfilBaseRef.current = perfilCtx;
    const soloPreferencias =
      prevBase.actualizado_en === perfilCtx.actualizado_en &&
      prevBase.nombre_comercio === perfilCtx.nombre_comercio &&
      prevBase.razon_social === perfilCtx.razon_social &&
      prevBase.cuit === perfilCtx.cuit &&
      prevBase.ancho_ticket === perfilCtx.ancho_ticket &&
      prevBase.alerta_suba_costo_bps === perfilCtx.alerta_suba_costo_bps;
    if (soloPreferencias) {
      setForm((prev) => ({
        ...prev,
        tema: perfilCtx.tema,
        preferencias_json: perfilCtx.preferencias_json,
        tema_guardado_en: perfilCtx.tema_guardado_en,
      }));
      return;
    }
    setForm(perfilCtx);
    setPreviewAncho(perfilCtx.ancho_ticket);
    setAlertaSubaTexto(formatearBpsParaInput(perfilCtx.alerta_suba_costo_bps));
  }, [perfilCtx]);

  const cargarEstadoSistema = useCallback(async () => {
    if (!puedeConfig) return;
    try {
      const sis = await obtenerEstadoSistema();
      setEstadoSistema(sis);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer el estado del sistema."),
      });
    }
  }, [puedeConfig]);

  useEffect(() => {
    void cargarEstadoSistema();
  }, [cargarEstadoSistema]);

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
  }, [
    tab,
    form.formato_sku_modo,
    form.formato_sku_prefijo,
    form.formato_sku_separador,
    form.formato_sku_ancho,
    form.formato_sku_plantilla,
  ]);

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
      setAviso({
        tipo: "err",
        texto: "Ingresá un porcentaje válido para alerta de suba de costo.",
      });
      return;
    }
    setProcesando(true);
    try {
      let prefsBase: Record<string, unknown> = {};
      if (perfilCtx.preferencias_json) {
        try {
          const parsed: unknown = JSON.parse(perfilCtx.preferencias_json);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            prefsBase = parsed as Record<string, unknown>;
          }
        } catch {
          prefsBase = {};
        }
      }
      const preferenciasActualizadas = JSON.stringify({
        ...prefsBase,
        tema: form.tema,
        paleta: paletaPreferida,
        densidad: preferenciasUi.densidad,
        toast_posicion: preferenciasUi.toast_posicion,
      });
      const guardado = await guardarPerfilComercio({
        ...form,
        alerta_suba_costo_bps: bpsAlerta,
        preferencias_json: preferenciasActualizadas,
      });
      // `guardarPerfilComercio` y `actualizarPerfilLocal` ya sincronizan tema/paleta/caché sin doble escritura IPC.
      actualizarPerfilLocal(guardado);
      emitirDatosActualizados();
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
      emitirDatosActualizados();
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
      emitirDatosActualizados();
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

  async function persistirImpresionAutomatica() {
    if (!puedeConfig || form.impresion_automatica === perfilCtx.impresion_automatica) return;
    const perfilGuardado = await guardarPerfilComercio({
      ...perfilCtx,
      impresion_automatica: form.impresion_automatica,
    });
    actualizarPerfilLocal(perfilGuardado);
  }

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
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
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
      >
        {tab === "comercio" && (
          <TabComercioTicket
            form={form}
            setForm={setForm}
            alertaSubaTexto={alertaSubaTexto}
            onChangeAlertaSuba={setAlertaSubaTexto}
            previewAncho={previewAncho}
            onChangePreviewAncho={setPreviewAncho}
            skuPreview={skuPreview}
            puedeConfig={puedeConfig}
            procesando={procesando}
            paleta={paletaPreferida}
            densidad={preferenciasUi.densidad}
            toastPosicion={preferenciasUi.toast_posicion}
            onCambiarTema={(t) => void cambiarTema(t)}
            onCambiarPaleta={(p) => void cambiarPaleta(p)}
            onCambiarDensidad={(d) => void guardarPreferenciasUi({ densidad: d })}
            onCambiarToastPosicion={(pos) => void guardarPreferenciasUi({ toast_posicion: pos })}
            onGuardar={(e) => void manejarGuardarPerfil(e)}
          />
        )}

        {tab === "modulos" && (
          <TabModulosRubro
            modulosCtx={modulosCtx}
            puedeConfig={puedeConfig}
            onPresetRubro={(id) => void manejarPresetRubro(id)}
            onToggleModulo={(clave) => void manejarToggleModulo(clave)}
          />
        )}

        {tab === "sku" && (
          <TabFormatoSku
            form={form}
            setForm={setForm}
            skuPreview={skuPreview}
            puedeConfig={puedeConfig}
            puedeEditarCatalogo={puede("catalog.edit")}
            procesando={procesando}
            onGuardar={(e) => void manejarGuardarPerfil(e)}
            onGenerarSkus={() => void manejarGenerarSkus()}
            onLimpiarHuerfanas={() => void manejarLimpiarHuerfanas()}
          />
        )}

        {tab === "impresora" && (
          <div className="form-stack">
            <div className="card acciones-fila" style={{ justifyContent: "space-between" }}>
              <div>
                <strong>Escáner móvil y pistola USB</strong>
                <p className="texto-suave">
                  Emparejá tu teléfono por QR o calibrá la pistola de código de barras.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setEscanerAbierto(true)}
              >
                <QrCode size={14} aria-hidden="true" />
                <span>Abrir escáner y calibrador</span>
              </button>
            </div>
            <FormularioImpresora
              puedeImprimir={puedeImprimir}
              puedeConfig={puedeConfig}
              impresionAutomatica={form.impresion_automatica}
              onChangeImpresionAutomatica={(v) => setForm((p) => ({ ...p, impresion_automatica: v }))}
              onGuardarExtra={persistirImpresionAutomatica}
            />
          </div>
        )}

        {tab === "respaldos" && (
          <SeccionRespaldos
            puedeBackup={puedeBackup}
            subtitulo="Programación automática, copias comprimidas y restauración verificada."
          />
        )}

        {tab === "cobros" && <PanelArcaCobros ocultarEncabezado />}

        {tab === "usuarios" && <PanelSeguridad ocultarEncabezado />}

        {tab === "avanzado" && puedeConfig && (
          <TabAvanzado
            estadoSistema={estadoSistema}
            onLimpiarHuerfanas={() => void manejarLimpiarHuerfanas()}
            onRecargarEstado={cargarEstadoSistema}
          />
        )}
      </Tabs>

      <ModalEscanerMovil
        abierto={escanerAbierto}
        tabInicial="hid"
        onCerrar={() => setEscanerAbierto(false)}
      />
    </div>
  );
}
