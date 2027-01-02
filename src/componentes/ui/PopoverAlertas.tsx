/**
 * Botón compacto de alertas operativas y actualizaciones en la cabecera superior.
 * Reemplaza franjas horizontales invasivas para preservar el 100% de altura útil en POS.
 * Soporta descarte temporal local (`P1-05`) hasta que el backend exponga el comando definitivo.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Bell, Download, Info, RefreshCw, RotateCcw, X } from "lucide-react";
import { TOPES_NORMATIVOS } from "../../lib/constantes";
import { solicitarTabConfiguracion, type VistaApp } from "../../lib/navegacion";
import type { AlertaId, AlertasOperativas } from "../../lib/soporte";
import type { EstadoActualizacion } from "../../lib/tauri";
import { DialogoConfirmacion } from "./DialogoConfirmacion";
import { useModalAccesible } from "./useModalAccesible";

interface ItemAlerta {
  id: AlertaId;
  tono: "err" | "warn" | "info";
  texto: string;
  detalle?: string | undefined;
  claveEntidad?: string | undefined;
  accionLabel?: string | undefined;
  onAccion?: (() => void) | undefined;
  accionSecundariaLabel?: string | undefined;
  onAccionSecundaria?: (() => void) | undefined;
}

function formatearFechaAlerta(fecha: string | null): string | null {
  if (!fecha) return null;
  const limpio = fecha.trim();
  if (!limpio) return null;
  const matchIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(limpio);
  if (matchIso) return `${matchIso[3]}/${matchIso[2]}/${matchIso[1]}`;
  const d = new Date(limpio);
  if (Number.isNaN(d.getTime())) return limpio;
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(d);
}

function extraerResumenNotas(notas: string | null): string | null {
  if (!notas) return null;
  for (const lineaCruda of notas.replaceAll("\r\n", "\n").split("\n")) {
    const linea = lineaCruda
      .trim()
      .replace(/^#{1,3}\s+/, "")
      .replace(/^[-*>]\s+/, "")
      .trim();
    if (!linea) continue;
    return linea.length > 140 ? `${linea.slice(0, 137)}…` : linea;
  }
  return null;
}

const ETIQUETAS_DESCARTADAS: Record<AlertaId, string> = {
  preview: "Vista previa sin base local",
  turno_dia_anterior: "Turno de caja abierto desde ayer",
  lotes_vencidos: "Lotes vencidos",
  lotes_por_vencer_30d: "Lotes por vencer en 30 días",
  cert_arca_vence_dias: "Certificado de facturación electrónica",
  comprobantes_arca_error: "Comprobantes con error",
  productos_sin_stock: "Productos sin stock",
  productos_stock_bajo: "Productos con stock bajo",
  respaldo_atrasado_horas: "Último respaldo atrasado",
  actualizacion: "Nueva versión disponible",
};

function obtenerEtiquetaAlerta(id: string): string | undefined {
  return Object.hasOwn(ETIQUETAS_DESCARTADAS, id)
    ? ETIQUETAS_DESCARTADAS[id as AlertaId]
    : undefined;
}

export type EntradaAlertaDescartada =
  | string
  | { id: string; clave_entidad?: string | undefined };

interface DescartadaNormalizada {
  id: string;
  clave_entidad: string;
}

function normalizarDescartadas(
  lista: readonly EntradaAlertaDescartada[],
): DescartadaNormalizada[] {
  return lista.map((entrada) =>
    typeof entrada === "string"
      ? { id: entrada, clave_entidad: "" }
      : { id: entrada.id, clave_entidad: entrada.clave_entidad ?? "" },
  );
}

function horasHastaFinDeDia(): number {
  const ahora = new Date();
  const fin = new Date(ahora);
  fin.setHours(23, 59, 59, 999);
  const diffMs = Math.max(3_600_000, fin.getTime() - ahora.getTime());
  return Math.max(1, Math.ceil(diffMs / 3_600_000));
}

type OpcionSnooze = "1h" | "hoy" | "24h" | "7d" | "indefinido";

function resolverHorasSnooze(opcion: OpcionSnooze): number | undefined {
  switch (opcion) {
    case "1h":
      return 1;
    case "hoy":
      return horasHastaFinDeDia();
    case "24h":
      return 24;
    case "7d":
      return 168;
    case "indefinido":
      return undefined;
  }
}

export function PopoverAlertas({
  enVistaPrevia,
  alertas,
  actualizacion,
  actualizacionPospuestaVersion = null,
  puedeInstalarActualizacion = false,
  instalandoUpd,
  descartadas = [],
  onIrAVista,
  onVerActualizacion,
  onInstalarActualizacion,
  onDescartarActualizacion,
  onRefrescar,
  onDescartar,
  onRestaurar,
}: {
  enVistaPrevia: boolean;
  alertas: AlertasOperativas | null;
  actualizacion: EstadoActualizacion | null;
  actualizacionPospuestaVersion?: string | null | undefined;
  puedeInstalarActualizacion?: boolean | undefined;
  instalandoUpd: boolean;
  descartadas?: readonly EntradaAlertaDescartada[] | undefined;
  onIrAVista: (vista: VistaApp) => void;
  onVerActualizacion?: (() => void) | undefined;
  onInstalarActualizacion: () => void;
  onDescartarActualizacion: () => void;
  onRefrescar?: (() => void) | undefined;
  onDescartar?: ((id: AlertaId, claveEntidad?: string, horas?: number) => void) | undefined;
  onRestaurar?: ((id?: string, claveEntidad?: string) => void) | undefined;
}) {
  const [abierto, setAbierto] = useState(false);
  const [snooze, setSnooze] = useState<OpcionSnooze>("24h");
  const [itemAConfirmar, setItemAConfirmar] = useState<ItemAlerta | null>(null);
  const [posEstilo, setPosEstilo] = useState<CSSProperties>({});
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  const cerrar = () => setAbierto(false);

  // Escapa el stacking context de `.vista-header`; si vive en un `<dialog>`, queda dentro de él.
  const destinoPortal =
    abierto && typeof document !== "undefined"
      ? (wrapRef.current?.closest("dialog[open]") ?? document.body)
      : null;

  const items = useMemo<ItemAlerta[]>(() => {
    const lista: ItemAlerta[] = [];
    if (enVistaPrevia) {
      lista.push({
        id: "preview",
        tono: "info",
        texto: "Vista previa sin base local. Los cambios no se guardan en esta sesión web.",
        claveEntidad: "",
      });
    }
    if (alertas?.turno_dia_anterior) {
      lista.push({
        id: "turno_dia_anterior",
        tono: "warn",
        texto: `Tenés un turno de caja abierto desde ${alertas.turno_abierto_desde ?? "ayer"}.`,
        claveEntidad: "",
        accionLabel: "Ir a Caja",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("caja");
        },
      });
    }
    if (alertas && alertas.lotes_vencidos > 0) {
      lista.push({
        id: "lotes_vencidos",
        tono: "err",
        texto: `Hay ${alertas.lotes_vencidos} ${alertas.lotes_vencidos === 1 ? "lote vencido" : "lotes vencidos"} para revisar.`,
        claveEntidad: "",
        accionLabel: "Revisar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("reportes");
        },
      });
    }
    if (alertas && alertas.lotes_por_vencer_30d > 0) {
      lista.push({
        id: "lotes_por_vencer_30d",
        tono: "warn",
        texto: `Hay ${alertas.lotes_por_vencer_30d} ${alertas.lotes_por_vencer_30d === 1 ? "lote" : "lotes"} por vencer en 30 días.`,
        claveEntidad: "",
        accionLabel: "Revisar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("reportes");
        },
      });
    }
    const { critico: umbralCertCritico, aviso: umbralCertAviso } =
      TOPES_NORMATIVOS.umbrales_cert_arca_dias;
    if (
      alertas &&
      alertas.cert_arca_vence_dias !== null &&
      alertas.cert_arca_vence_dias !== undefined &&
      alertas.cert_arca_vence_dias <= umbralCertAviso
    ) {
      lista.push({
        id: "cert_arca_vence_dias",
        tono: alertas.cert_arca_vence_dias <= umbralCertCritico ? "err" : "warn",
        texto:
          alertas.cert_arca_vence_dias < 0
            ? "El certificado de facturación electrónica está vencido."
            : `El certificado de facturación electrónica vence en ${alertas.cert_arca_vence_dias} ${alertas.cert_arca_vence_dias === 1 ? "día" : "días"}.`,
        claveEntidad: "",
        accionLabel: "Renovar",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("facturacion");
        },
      });
    }
    if (alertas && alertas.comprobantes_arca_error > 0) {
      lista.push({
        id: "comprobantes_arca_error",
        tono: "err",
        texto: `Hay ${alertas.comprobantes_arca_error} ${alertas.comprobantes_arca_error === 1 ? "comprobante pendiente" : "comprobantes pendientes"} con error.`,
        claveEntidad: "",
        accionLabel: "Ver",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("facturacion");
        },
      });
    }
    if (alertas && alertas.productos_sin_stock > 0) {
      lista.push({
        id: "productos_sin_stock",
        tono: "warn",
        texto: `${alertas.productos_sin_stock} ${alertas.productos_sin_stock === 1 ? "producto sin stock" : "productos sin stock"}.`,
        claveEntidad: "",
        accionLabel: "Catálogo",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("productos");
        },
      });
    }
    if (alertas && alertas.productos_stock_bajo > 0) {
      lista.push({
        id: "productos_stock_bajo",
        tono: "warn",
        texto: `${alertas.productos_stock_bajo} ${alertas.productos_stock_bajo === 1 ? "producto con stock bajo" : "productos con stock bajo"}.`,
        claveEntidad: "",
        accionLabel: "Catálogo",
        onAccion: () => {
          setAbierto(false);
          onIrAVista("productos");
        },
      });
    }
    if (alertas && alertas.respaldo_atrasado_horas !== null) {
      const haceHoras = alertas.ultimo_respaldo_hace_horas ?? null;
      const atrasoHoras = alertas.horas_atraso ?? alertas.respaldo_atrasado_horas;
      if (atrasoHoras >= 24 || (haceHoras !== null && atrasoHoras > 0)) {
        const textoRespaldo =
          haceHoras !== null
            ? `Último respaldo hace ${haceHoras} h (atraso: ${atrasoHoras} h).`
            : `Último respaldo atrasado por ${atrasoHoras} h.`;
        lista.push({
          id: "respaldo_atrasado_horas",
          tono: "warn",
          texto: textoRespaldo,
          claveEntidad: "",
          accionLabel: "Respaldos",
          onAccion: () => {
            setAbierto(false);
            solicitarTabConfiguracion("respaldos");
            onIrAVista("configuracion");
          },
        });
      }
    }
    if (
      actualizacion &&
      actualizacion.disponible &&
      actualizacion.version_nueva &&
      actualizacion.version_nueva !== actualizacionPospuestaVersion
    ) {
      const fechaFmt = formatearFechaAlerta(actualizacion.fecha);
      const resumen = extraerResumenNotas(actualizacion.notas);
      if (puedeInstalarActualizacion) {
        const detalle = [fechaFmt, resumen].filter(Boolean).join(" · ") || undefined;
        lista.push({
          id: "actualizacion",
          tono: "info",
          texto: `Nueva versión disponible: Mostrador v${actualizacion.version_nueva}.`,
          detalle,
          claveEntidad: "",
          accionLabel: instalandoUpd ? "Instalando…" : "Ver novedades e instalar",
          onAccion: () => {
            if (instalandoUpd) return;
            setAbierto(false);
            if (onVerActualizacion) onVerActualizacion();
            else onInstalarActualizacion();
          },
          accionSecundariaLabel: "Más tarde",
          onAccionSecundaria: onDescartarActualizacion,
        });
      } else {
        const detalle =
          [`Mostrador v${actualizacion.version_nueva}`, fechaFmt, resumen]
            .filter(Boolean)
            .join(" · ") || undefined;
        lista.push({
          id: "actualizacion",
          tono: "info",
          texto: "Hay una nueva versión disponible. Avisá a un administrador para instalarla.",
          detalle,
          claveEntidad: "",
          accionSecundariaLabel: "Más tarde",
          onAccionSecundaria: onDescartarActualizacion,
        });
      }
    }
    return lista;
  }, [
    actualizacion,
    actualizacionPospuestaVersion,
    alertas,
    enVistaPrevia,
    instalandoUpd,
    onDescartarActualizacion,
    onInstalarActualizacion,
    onIrAVista,
    onVerActualizacion,
    puedeInstalarActualizacion,
  ]);

  const descartadasNorm = useMemo(
    () => normalizarDescartadas(descartadas),
    [descartadas],
  );

  const visibles = useMemo(
    () =>
      items.filter(
        (it) =>
          !descartadasNorm.some(
            (d) => d.id === it.id && d.clave_entidad === (it.claveEntidad ?? ""),
          ),
      ),
    [items, descartadasNorm],
  );

  const tonoMayor: "err" | "warn" | "info" = visibles.some((i) => i.tono === "err")
    ? "err"
    : visibles.some((i) => i.tono === "warn")
      ? "warn"
      : "info";

  useLayoutEffect(() => {
    if (!abierto) return;
    const calcular = () => {
      const trig = triggerRef.current;
      if (!trig) return;
      const dialogo = wrapRef.current?.closest("dialog[open]") ?? null;
      const r = trig.getBoundingClientRect();
      const pr = dialogo ? dialogo.getBoundingClientRect() : null;
      const contW = pr ? pr.width : window.innerWidth;
      const contH = pr ? pr.height : window.innerHeight;
      const trigLeft = pr ? r.left - pr.left : r.left;
      const trigTop = pr ? r.top - pr.top : r.top;
      const trigBottom = pr ? r.bottom - pr.top : r.bottom;
      const ancho = Math.min(360, Math.max(240, contW - 16));
      const leftDeseado = trigLeft + r.width - ancho;
      const left = Math.max(8, Math.min(leftDeseado, contW - ancho - 8));
      const espacioAbajo = contH - trigBottom - 12;
      const espacioArriba = trigTop - 12;
      if (espacioAbajo >= 200 || espacioAbajo >= espacioArriba) {
        setPosEstilo({
          width: ancho,
          left,
          top: Math.max(8, trigBottom + 6),
          bottom: "auto",
          maxHeight: Math.max(160, Math.min(420, espacioAbajo)),
        });
      } else {
        setPosEstilo({
          width: ancho,
          left,
          bottom: Math.max(8, contH - trigTop + 6),
          top: "auto",
          maxHeight: Math.max(160, Math.min(420, espacioArriba)),
        });
      }
    };
    calcular();
    window.addEventListener("resize", calcular);
    window.addEventListener("scroll", calcular, true);
    return () => {
      window.removeEventListener("resize", calcular);
      window.removeEventListener("scroll", calcular, true);
    };
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    function onDocClick(ev: MouseEvent) {
      if (itemAConfirmar !== null) return;
      const target = ev.target as Node;
      if (wrapRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setAbierto(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
    };
  }, [abierto, itemAConfirmar]);

  useModalAccesible({
    abierto,
    contenedor: popoverRef,
    focoInicial: ".popover-alertas-head button",
    alEscape: cerrar,
    noModal: true,
  });

  return (
    <div ref={wrapRef} className="popover-alertas-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`btn btn-sm btn-alertas-trigger ${visibles.length > 0 ? `tono-${tonoMayor}` : "btn-ghost"}`}
        aria-expanded={abierto}
        aria-controls={popoverId}
        title={
          visibles.length === 0
            ? "Sin alertas operativas"
            : `${visibles.length} ${visibles.length === 1 ? "alerta activa" : "alertas activas"}`
        }
        onClick={() => setAbierto((v) => !v)}
      >
        <Bell size={15} aria-hidden="true" />
        <span className="sr-only">
          {visibles.length === 0 ? "Alertas del sistema (sin avisos)" : "Alertas del sistema "}
        </span>
        {visibles.length > 0 && (
          <span className={`alerta-badge-count tono-${tonoMayor}`}>{visibles.length}</span>
        )}
      </button>

      {abierto &&
        destinoPortal &&
        createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            className="popover-alertas"
            style={posEstilo}
            role="dialog"
            aria-label="Alertas operativas"
          >
            <div className="popover-alertas-head">
              <strong>Avisos y alertas ({visibles.length})</strong>
              <div className="acciones-fila popover-alertas-head-acciones">
                {onRefrescar && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label="Refrescar alertas"
                    title="Refrescar alertas"
                    onClick={onRefrescar}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label="Cerrar alertas"
                  onClick={cerrar}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
            {onDescartar && visibles.length > 0 && (
              <div className="popover-alertas-snooze popover-alertas-snooze-bar">
                <label
                  htmlFor={`${popoverId}-snooze`}
                  className="texto-suave popover-alertas-snooze-label"
                >
                  Aplazar al descartar
                </label>
                <select
                  id={`${popoverId}-snooze`}
                  value={snooze}
                  onChange={(e) => setSnooze(e.target.value as OpcionSnooze)}
                >
                  <option value="1h">1 h</option>
                  <option value="hoy">Hoy</option>
                  <option value="24h">24 h</option>
                  <option value="7d">7 d</option>
                  <option value="indefinido">Indefinido</option>
                </select>
              </div>
            )}
            <div className="popover-alertas-body">
              {visibles.length === 0 ? (
                <p className="texto-suave popover-alertas-vacio">
                  No hay alertas operativas activas.
                </p>
              ) : (
                (() => {
                  let alertaPrincipalEmitida = false;
                  return visibles.map((it) => {
                    const usarRoleAlert = it.tono === "err" && !alertaPrincipalEmitida;
                    if (usarRoleAlert) alertaPrincipalEmitida = true;
                    return (
                      <div
                        key={it.id}
                        className={`alerta-popover-item tono-${it.tono}`}
                        role={usarRoleAlert ? "alert" : "status"}
                      >
                        <div className="alerta-popover-texto">
                          {it.tono === "info" ? (
                            it.id === "actualizacion" ? (
                              <Download
                                size={15}
                                aria-hidden="true"
                                className="popover-alertas-icono"
                              />
                            ) : (
                              <Info
                                size={15}
                                aria-hidden="true"
                                className="popover-alertas-icono"
                              />
                            )
                          ) : (
                            <AlertTriangle
                              size={15}
                              aria-hidden="true"
                              className="popover-alertas-icono"
                            />
                          )}
                          <div className="alerta-popover-copy">
                            <span>{it.texto}</span>
                            {it.detalle && (
                              <span className="alerta-popover-detalle">{it.detalle}</span>
                            )}
                          </div>
                        </div>
                        <div className="acciones-fila popover-alertas-item-acciones">
                          {it.accionLabel && it.onAccion && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={it.id === "actualizacion" && instalandoUpd}
                              onClick={it.onAccion}
                            >
                              {it.accionLabel}
                            </button>
                          )}
                          {it.accionSecundariaLabel && it.onAccionSecundaria && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={it.id === "actualizacion" && instalandoUpd}
                              onClick={it.onAccionSecundaria}
                            >
                              {it.accionSecundariaLabel}
                            </button>
                          )}
                          {onDescartar && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`Descartar aviso: ${ETIQUETAS_DESCARTADAS[it.id] ?? it.texto}`}
                              title={
                                it.id === "actualizacion"
                                  ? "Posponer esta versión"
                                  : it.tono === "err"
                                    ? "Descartar aviso crítico (requiere confirmación)"
                                    : "Descartar aviso"
                              }
                              onClick={() => {
                                if (it.id === "actualizacion") {
                                  onDescartarActualizacion();
                                } else if (it.tono === "err") {
                                  setItemAConfirmar(it);
                                } else {
                                  onDescartar(it.id, it.claveEntidad, resolverHorasSnooze(snooze));
                                }
                              }}
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()
              )}
            </div>
            {descartadasNorm.length > 0 && onRestaurar && (
              <details className="popover-alertas-descartadas">
                <summary>Avisos descartados ({descartadasNorm.length})</summary>
                <ul className="lista-editable" aria-label="Avisos descartados">
                  {descartadasNorm.map((d) => {
                    const baseLabel = obtenerEtiquetaAlerta(d.id) ?? d.id;
                    const etiqueta = d.clave_entidad ? `${baseLabel} (${d.clave_entidad})` : baseLabel;
                    return (
                      <li key={`${d.id}:${d.clave_entidad}`} className="lista-editable-item">
                        <span className="lista-editable-etiqueta" title={etiqueta}>
                          {etiqueta}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onRestaurar(d.id, d.clave_entidad)}
                        >
                          Restaurar
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onRestaurar()}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{descartadasNorm.length > 1 ? "Restaurar todas" : "Restaurar avisos"}</span>
                </button>
              </details>
            )}
          </div>,
          destinoPortal,
        )}

      <DialogoConfirmacion
        abierto={itemAConfirmar !== null}
        titulo="Descartar aviso crítico"
        descripcion={
          itemAConfirmar
            ? `El aviso «${itemAConfirmar.texto}» es crítico. ¿Querés ocultarlo temporalmente?`
            : ""
        }
        etiquetaConfirmar="Descartar aviso"
        etiquetaCancelar="Cancelar"
        onConfirmar={() => {
          if (itemAConfirmar && onDescartar) {
            onDescartar(itemAConfirmar.id, itemAConfirmar.claveEntidad, resolverHorasSnooze(snooze));
          }
          setItemAConfirmar(null);
        }}
        onCancelar={() => setItemAConfirmar(null)}
      />
    </div>
  );
}
