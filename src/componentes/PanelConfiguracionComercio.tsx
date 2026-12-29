/**
 * Panel unificado de Configuración del Comercio con navegación en rail vertical:
 * - Comercio y Ticket (3 secciones + vista previa editorial sticky `58mm` / `80mm` / `A4`).
 * - Rubro y Módulos (8 flags reales `mod_*`).
 * - Productos y SKU (5 modos configurables y generación de faltantes).
 * - Impresora y Cajón (`FormularioImpresora` SSOT preservando `impresion_automatica`).
 * - Cobros y Facturación (acceso directo a vista de 1.º nivel `Facturación`, sin tabs anidados).
 * - Respaldos (`SeccionRespaldos` SSOT unificado).
 * - Usuarios y Permisos (`PanelSeguridad` embebido aquí porque aún no tiene ruta propia en `App.tsx`).
 * - Actualizaciones y novedades (`TabActualizaciones` con progreso en vivo e historial local).
 * - Avanzado y diagnóstico local.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  Barcode,
  ExternalLink,
  HardDriveDownload,
  Landmark,
  Layers,
  Printer,
  QrCode,
  RefreshCw,
  Shield,
  Store,
  Wrench,
} from "lucide-react";
import { FormularioImpresora } from "./compartidos/FormularioImpresora";
import { ModalEscanerMovil } from "./compartidos/ModalEscanerMovil";
import { SeccionRespaldos } from "./compartidos/SeccionRespaldos";
import type { AnchoComprobante } from "./comprobantes/ComprobanteImprimible";
import {
  TabActualizaciones,
  type EstadoUiActualizaciones,
} from "./configuracion/TabActualizaciones";
import { TabAvanzado } from "./configuracion/TabAvanzado";
import { TabComercioTicket } from "./configuracion/TabComercioTicket";
import {
  PERFILES_RUBRO,
  TabFormatoSku,
  TabModulosRubro,
} from "./configuracion/TabModulosSku";
import { PanelSeguridad } from "./PanelSeguridad";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { Skeleton } from "./ui/Skeleton";
import { obtenerIdPanelTab, obtenerIdTab, TabPanel } from "./ui/Tabs";
import { usePerfil, type ClaveModuloRubro } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  generarSkusFaltantes,
  limpiarImagenesHuerfanas,
  previsualizarProximoSku,
} from "../lib/catalogo";
import { formatearBpsEs, parsearBpsEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import {
  consumirTabConfiguracion,
  emitirDatosActualizados,
  escribirVistaEnHash,
  EVENTO_ABRIR_TAB_CONFIG,
  type TabConfigDestino,
} from "../lib/navegacion";
import { guardarPerfilComercio, type PerfilComercio } from "../lib/perfil";
import {
  actualizarModulosRubro,
  obtenerEstadoSistema,
  obtenerPresetRubro,
  type EstadoSistema,
  type ModulosRubro,
} from "../lib/tauri";
import { validarCuitArgentino, validarEmail } from "../lib/validacion";

export type TabConfig = TabConfigDestino;

interface SeccionConfigItem {
  id: TabConfig;
  etiqueta: string;
  icono: typeof Store;
}

function formatearBpsParaInput(bps: number): string {
  const sinPorcentaje = formatearBpsEs(bps, 2).replace(/%$/, "");
  return sinPorcentaje.includes(",")
    ? sinPorcentaje.replace(/0+$/, "").replace(/,$/, "")
    : sinPorcentaje;
}

export function PanelConfiguracionComercio({
  actualizaciones,
}: {
  actualizaciones?: EstadoUiActualizaciones | undefined;
} = {}) {
  const railId = useId();
  const {
    perfil: perfilCtx,
    modulos: modulosCtx,
    moduloActivo,
    cargando: cargandoPerfil,
    temaPreferido,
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
  const arcaActiva = moduloActivo("mod_arca_fiscal");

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

  const secciones = useMemo<SeccionConfigItem[]>(
    () => [
      { id: "comercio", etiqueta: "Comercio y Ticket", icono: Store },
      { id: "modulos", etiqueta: "Rubro y Módulos", icono: Layers },
      { id: "sku", etiqueta: "Productos y SKU", icono: Barcode },
      { id: "impresora", etiqueta: "Impresora y Cajón", icono: Printer },
      { id: "cobros", etiqueta: "Cobros y Facturación", icono: Landmark },
      { id: "respaldos", etiqueta: "Respaldos", icono: HardDriveDownload },
      { id: "usuarios", etiqueta: "Usuarios y Permisos", icono: Shield },
      { id: "actualizaciones", etiqueta: "Actualizaciones y novedades", icono: RefreshCw },
      ...(puedeConfig ? [{ id: "avanzado" as const, etiqueta: "Avanzado", icono: Wrench }] : []),
    ],
    [puedeConfig],
  );

  useEffect(() => {
    const aplicarPendiente = () => {
      const pendiente = consumirTabConfiguracion();
      if (!pendiente) return;
      if (pendiente === "avanzado" && !puedeConfig) return;
      setTab(pendiente);
    };
    aplicarPendiente();
    window.addEventListener(EVENTO_ABRIR_TAB_CONFIG, aplicarPendiente);
    return () => window.removeEventListener(EVENTO_ABRIR_TAB_CONFIG, aplicarPendiente);
  }, [puedeConfig]);

  function manejarTeclaRail(ev: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (secciones.length === 0) return;
    let nextIdx = -1;
    if (ev.key === "ArrowDown" || ev.key === "ArrowRight") nextIdx = (idx + 1) % secciones.length;
    else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft")
      nextIdx = (idx - 1 + secciones.length) % secciones.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = secciones.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      const target = secciones[nextIdx];
      if (target) {
        setTab(target.id);
        document.getElementById(obtenerIdTab(railId, target.id))?.focus();
      }
    }
  }

  useEffect(() => {
    const prevBase = perfilBaseRef.current;
    perfilBaseRef.current = perfilCtx;
    // Solo se conserva el formulario si TODOS los campos de comercio son idénticos;
    // así cualquier cambio remoto (aunque no toque `actualizado_en`) fuerza el resync.
    const sinPreferencias = (p: PerfilComercio) => {
      const { tema: _tema, preferencias_json: _pref, tema_guardado_en: _guardado, ...resto } = p;
      return resto;
    };
    const soloPreferencias =
      JSON.stringify(sinPreferencias(prevBase)) === JSON.stringify(sinPreferencias(perfilCtx));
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

  const skuTieneCambios =
    form.formato_sku_modo !== perfilCtx.formato_sku_modo ||
    form.formato_sku_prefijo !== perfilCtx.formato_sku_prefijo ||
    form.formato_sku_separador !== perfilCtx.formato_sku_separador ||
    form.formato_sku_ancho !== perfilCtx.formato_sku_ancho ||
    form.formato_sku_plantilla !== perfilCtx.formato_sku_plantilla;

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
    perfilCtx.formato_sku_modo,
    perfilCtx.formato_sku_prefijo,
    perfilCtx.formato_sku_separador,
    perfilCtx.formato_sku_ancho,
    perfilCtx.formato_sku_plantilla,
    perfilCtx.sku_secuencia,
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
      // No pisar `perfil_comercio.preferencias_json` ni `tema` con preferencias personales del usuario.
      const guardado = await guardarPerfilComercio({
        ...form,
        tema: perfilCtx.tema,
        alerta_suba_costo_bps: bpsAlerta,
        preferencias_json: perfilCtx.preferencias_json,
      });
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
      <PageHeader
        titulo="Configuración del comercio"
        subtitulo="Datos del emisor para tickets y facturas, módulos multirubro, SKU automático, impresoras y respaldos."
      />

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      {cargandoPerfil && (
        <div className="card">
          <Skeleton filas={4} />
        </div>
      )}

      <div className="config-rail-layout">
        <div
          className="config-rail-nav"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Secciones de configuración"
        >
          {secciones.map((sec, idx) => {
            const Icono = sec.icono;
            const activa = tab === sec.id;
            return (
              <button
                key={sec.id}
                id={obtenerIdTab(railId, sec.id)}
                type="button"
                role="tab"
                aria-selected={activa}
                aria-controls={obtenerIdPanelTab(railId, sec.id)}
                tabIndex={activa ? 0 : -1}
                className={`config-rail-item ${activa ? "activo" : ""}`}
                onClick={() => setTab(sec.id)}
                onKeyDown={(e) => manejarTeclaRail(e, idx)}
              >
                <Icono size={15} aria-hidden="true" />
                <span>{sec.etiqueta}</span>
              </button>
            );
          })}
        </div>

        <div className="config-rail-contenido">
          <TabPanel
            id={obtenerIdPanelTab(railId, "comercio")}
            labelledBy={obtenerIdTab(railId, "comercio")}
            oculto={tab !== "comercio"}
          >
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
              tema={temaPreferido}
              paleta={paletaPreferida}
              densidad={preferenciasUi.densidad}
              toastPosicion={preferenciasUi.toast_posicion}
              onCambiarTema={(t) => void cambiarTema(t)}
              onCambiarPaleta={(p) => void cambiarPaleta(p)}
              onCambiarDensidad={(d) => void guardarPreferenciasUi({ densidad: d })}
              onCambiarToastPosicion={(pos) => void guardarPreferenciasUi({ toast_posicion: pos })}
              onGuardar={(e) => void manejarGuardarPerfil(e)}
            />
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "modulos")}
            labelledBy={obtenerIdTab(railId, "modulos")}
            oculto={tab !== "modulos"}
          >
            <TabModulosRubro
              modulosCtx={modulosCtx}
              puedeConfig={puedeConfig}
              onPresetRubro={(id) => void manejarPresetRubro(id)}
              onToggleModulo={(clave) => void manejarToggleModulo(clave)}
            />
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "sku")}
            labelledBy={obtenerIdTab(railId, "sku")}
            oculto={tab !== "sku"}
          >
            <TabFormatoSku
              form={form}
              setForm={setForm}
              skuPreview={skuPreview}
              tieneCambiosSinGuardar={skuTieneCambios}
              puedeConfig={puedeConfig}
              puedeEditarCatalogo={puede("catalog.edit")}
              procesando={procesando}
              onGuardar={(e) => void manejarGuardarPerfil(e)}
              onGenerarSkus={() => void manejarGenerarSkus()}
            />
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "impresora")}
            labelledBy={obtenerIdTab(railId, "impresora")}
            oculto={tab !== "impresora"}
          >
            <div className="form-stack">
              <SeccionCard
                titulo="Escáner móvil y pistola USB"
                subtitulo="Emparejá tu teléfono por QR o calibrá la pistola de código de barras."
                acciones={
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEscanerAbierto(true)}
                  >
                    <QrCode size={14} aria-hidden="true" />
                    <span>Abrir escáner y calibrador</span>
                  </button>
                }
              >
                <p className="texto-suave">
                  La configuración del lector USB se aplica globalmente en el POS y en Etiquetas.
                </p>
              </SeccionCard>
              <FormularioImpresora
                puedeImprimir={puedeImprimir}
                puedeConfig={puedeConfig}
                impresionAutomatica={form.impresion_automatica}
                onChangeImpresionAutomatica={(v) =>
                  setForm((p) => ({ ...p, impresion_automatica: v }))
                }
                onGuardarExtra={persistirImpresionAutomatica}
              />
            </div>
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "cobros")}
            labelledBy={obtenerIdTab(railId, "cobros")}
            oculto={tab !== "cobros"}
          >
            <SeccionCard
              titulo="Cobros digitales y facturación electrónica (ARCA)"
              subtitulo="Esta sección tiene su propia vista de primer nivel en el menú lateral para evitar pestañas anidadas."
              acciones={
                <BadgeEstado tono={arcaActiva ? "ok" : "info"}>
                  {arcaActiva ? "Módulo ARCA activo" : "Módulo ARCA desactivado"}
                </BadgeEstado>
              }
            >
              {arcaActiva && puedeConfig ? (
                <>
                  <p className="texto-suave">
                    Desde <strong>Facturación</strong> gestionás la cola de comprobantes, los datos
                    fiscales, los certificados digitales, el QR de Transferencias 3.0 y Mercado Pago.
                  </p>
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-primario"
                      onClick={() => escribirVistaEnHash("facturacion")}
                    >
                      <ExternalLink size={15} aria-hidden="true" />
                      <span>Ir a Facturación y Cobros</span>
                    </button>
                  </div>
                </>
              ) : !puedeConfig ? (
                <p className="texto-suave">
                  Necesitás permiso de administrador para configurar facturación y cobros digitales.
                </p>
              ) : (
                <>
                  <p className="texto-suave">
                    Activá el módulo <strong>Facturación electrónica (ARCA)</strong> en{" "}
                    <strong>Rubro y Módulos</strong> para habilitar el acceso directo a Facturación,
                    certificados, Transferencias 3.0 (QR) y Mercado Pago desde la barra lateral.
                  </p>
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-primario"
                      onClick={() => setTab("modulos")}
                    >
                      <span>Ir a Rubro y Módulos</span>
                    </button>
                  </div>
                </>
              )}
            </SeccionCard>
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "respaldos")}
            labelledBy={obtenerIdTab(railId, "respaldos")}
            oculto={tab !== "respaldos"}
          >
            <SeccionRespaldos
              puedeBackup={puedeBackup}
              subtitulo="Programación automática, copias comprimidas y restauración verificada."
            />
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "usuarios")}
            labelledBy={obtenerIdTab(railId, "usuarios")}
            oculto={tab !== "usuarios"}
          >
            {/* PanelSeguridad no tiene ruta de 1.º nivel en App.tsx; se conserva accesible aquí. */}
            <PanelSeguridad embebido />
          </TabPanel>

          <TabPanel
            id={obtenerIdPanelTab(railId, "actualizaciones")}
            labelledBy={obtenerIdTab(railId, "actualizaciones")}
            oculto={tab !== "actualizaciones"}
          >
            <TabActualizaciones
              actualizacion={actualizaciones?.actualizacion ?? null}
              verificando={actualizaciones?.verificando ?? false}
              instalando={actualizaciones?.instalando ?? false}
              progreso={actualizaciones?.progreso ?? null}
              ultimoChequeo={actualizaciones?.ultimoChequeo ?? null}
              autoCheck={actualizaciones?.autoCheck ?? true}
              puedeInstalar={actualizaciones?.puedeInstalar ?? puedeConfig}
              onBuscarActualizaciones={actualizaciones?.onBuscarActualizaciones ?? (() => {})}
              onInstalarActualizacion={actualizaciones?.onInstalarActualizacion ?? (() => {})}
              onToggleAutoCheck={actualizaciones?.onToggleAutoCheck ?? (() => {})}
            />
          </TabPanel>

          {puedeConfig && (
            <TabPanel
              id={obtenerIdPanelTab(railId, "avanzado")}
              labelledBy={obtenerIdTab(railId, "avanzado")}
              oculto={tab !== "avanzado"}
            >
              <TabAvanzado
                estadoSistema={estadoSistema}
                onLimpiarHuerfanas={() => void manejarLimpiarHuerfanas()}
                onRecargarEstado={cargarEstadoSistema}
              />
            </TabPanel>
          )}
        </div>
      </div>

      <ModalEscanerMovil
        abierto={escanerAbierto}
        tabInicial="hid"
        onCerrar={() => setEscanerAbierto(false)}
      />
    </div>
  );
}
