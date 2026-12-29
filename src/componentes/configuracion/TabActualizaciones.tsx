/**
 * Vista de Actualizaciones y Novedades (`Ejes 1 y 2` de F4).
 *
 * Se renderiza tanto dentro de Configuración (`PanelConfiguracionComercio`) como en un
 * `<Drawer>` de solo lectura para usuarios sin acceso a Configuración (p. ej. `cajero`).
 * Todo el contenido de notas y changelog se renderiza en JSX declarativo seguro.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, History, RefreshCw, Sparkles } from "lucide-react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { EmptyState } from "../ui/EmptyState";
import { SeccionCard } from "../ui/SeccionCard";
import { Skeleton } from "../ui/Skeleton";
import { Switch } from "../ui/Switch";
import { formatearEnteroEs, formatearTamanoBytesEs } from "../../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";
import {
  obtenerHistorialCambios,
  type EntradaChangelog,
  type EstadoActualizacion,
  type FaseActualizacion,
  type ProgresoActualizacion,
} from "../../lib/tauri";
import { VERSION_APP } from "../../lib/version";

export interface EstadoUiActualizaciones {
  actualizacion: EstadoActualizacion | null;
  verificando: boolean;
  instalando: boolean;
  progreso: ProgresoActualizacion | null;
  ultimoChequeo: string | null;
  autoCheck: boolean;
  puedeInstalar: boolean;
  onBuscarActualizaciones: () => void | Promise<void>;
  onInstalarActualizacion: (versionEsperada?: string | null) => void | Promise<void>;
  onToggleAutoCheck: (activo: boolean) => void;
}

export interface TabActualizacionesProps extends EstadoUiActualizaciones {
  soloLectura?: boolean | undefined;
}

const ORDEN_FASES: Array<{ id: FaseActualizacion; etiqueta: string; detalle: string }> = [
  { id: "respaldo", etiqueta: "Respaldo", detalle: "Creando respaldo previo de seguridad…" },
  { id: "descargando", etiqueta: "Descarga", detalle: "Descargando paquete de actualización…" },
  { id: "instalando", etiqueta: "Instalación", detalle: "Instalando nueva versión…" },
  { id: "reiniciando", etiqueta: "Reinicio", detalle: "Reiniciando Mostrador…" },
];

type BloqueNota =
  | { tipo: "titulo"; texto: string }
  | { tipo: "lista"; items: string[] }
  | { tipo: "parrafo"; texto: string };

/** Renderiza Markdown inline seguro (`**negrita**` y `` `código` ``) sin HTML crudo. */
function renderizarInlineMarkdown(texto: string, clave = "md"): ReactNode[] {
  const nodos: ReactNode[] = [];
  let indice = 0;
  let secuencia = 0;
  while (indice < texto.length) {
    const negrita = texto.indexOf("**", indice);
    const codigo = texto.indexOf("`", indice);
    const candidatos = [negrita, codigo].filter((pos) => pos >= 0);
    if (candidatos.length === 0) {
      nodos.push(texto.slice(indice));
      break;
    }
    const siguiente = Math.min(...candidatos);
    if (siguiente > indice) {
      nodos.push(texto.slice(indice, siguiente));
    }
    if (siguiente === negrita) {
      const cierre = texto.indexOf("**", siguiente + 2);
      if (cierre > siguiente + 2) {
        nodos.push(
          <strong key={`${clave}-n${secuencia++}`}>
            {renderizarInlineMarkdown(texto.slice(siguiente + 2, cierre), `${clave}-n${secuencia}`)}
          </strong>,
        );
        indice = cierre + 2;
      } else {
        nodos.push("**");
        indice = siguiente + 2;
      }
    } else {
      const cierre = texto.indexOf("`", siguiente + 1);
      if (cierre > siguiente + 1) {
        nodos.push(
          <code key={`${clave}-c${secuencia++}`}>
            {texto.slice(siguiente + 1, cierre)}
          </code>,
        );
        indice = cierre + 1;
      } else {
        nodos.push("`");
        indice = siguiente + 1;
      }
    }
  }
  return nodos;
}

function normalizarVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

function formatearFechaHoraEs(iso: string | null): string {
  if (!iso) return "Todavía no se verificó en esta sesión.";
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return new Intl.DateTimeFormat("es-AR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(fecha);
}

function formatearFechaCortaEs(valor: string | null): string | null {
  if (!valor) return null;
  const limpio = valor.trim();
  if (!limpio) return null;
  const matchIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(limpio);
  if (matchIso) {
    return `${matchIso[3]}/${matchIso[2]}/${matchIso[1]}`;
  }
  const fecha = new Date(limpio);
  if (Number.isNaN(fecha.getTime())) return limpio;
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(fecha);
}

/** Convierte notas en texto plano/Markdown básico a bloques JSX seguros (sin HTML crudo). */
function parsearNotasTextoPlano(notas: string): BloqueNota[] {
  const bloques: BloqueNota[] = [];
  let listaActual: string[] = [];

  const volcarLista = () => {
    if (listaActual.length > 0) {
      bloques.push({ tipo: "lista", items: listaActual });
      listaActual = [];
    }
  };

  for (const lineaCruda of notas.replaceAll("\r\n", "\n").split("\n")) {
    const linea = lineaCruda.trim();
    if (!linea) {
      volcarLista();
      continue;
    }
    if (linea.startsWith("### ") || linea.startsWith("## ") || linea.startsWith("# ")) {
      volcarLista();
      bloques.push({ tipo: "titulo", texto: linea.replace(/^#{1,3}\s+/, "") });
      continue;
    }
    if (linea.startsWith("- ") || linea.startsWith("* ")) {
      listaActual.push(linea.slice(2).trim());
      continue;
    }
    volcarLista();
    bloques.push({ tipo: "parrafo", texto: linea.replace(/^>\s*/, "") });
  }
  volcarLista();
  return bloques;
}

function esErrorConsulta(actualizacion: EstadoActualizacion | null): boolean {
  if (!actualizacion) return false;
  return Boolean(
    actualizacion.error?.trim() ||
      /no se pudo|error|fall[oó]/i.test(actualizacion.mensaje),
  );
}

export function TabActualizaciones({
  actualizacion,
  verificando,
  instalando,
  progreso,
  ultimoChequeo,
  autoCheck,
  puedeInstalar,
  soloLectura = false,
  onBuscarActualizaciones,
  onInstalarActualizacion,
  onToggleAutoCheck,
}: TabActualizacionesProps) {
  const [confirmandoInstalar, setConfirmandoInstalar] = useState(false);
  const [historial, setHistorial] = useState<EntradaChangelog[]>([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(true);
  const [errorHistorial, setErrorHistorial] = useState<string | null>(null);

  const versionInstalada = normalizarVersion(actualizacion?.version_actual || VERSION_APP);
  const hayNuevaVersion = Boolean(actualizacion?.disponible && actualizacion.version_nueva);
  const versionNueva = actualizacion?.version_nueva
    ? normalizarVersion(actualizacion.version_nueva)
    : null;
  const hayErrorConsulta = esErrorConsulta(actualizacion);
  const puedeDescargarEInstalar = hayNuevaVersion && puedeInstalar && !soloLectura;
  const enEscritorio = enEntornoTauri();

  useEffect(() => {
    let activo = true;
    setCargandoHistorial(true);
    setErrorHistorial(null);
    void obtenerHistorialCambios()
      .then((entradas) => {
        if (!activo) return;
        setHistorial(entradas);
      })
      .catch((err) => {
        if (!activo) return;
        setErrorHistorial(
          extraerMensajeError(err, "No se pudo cargar el historial de versiones."),
        );
      })
      .finally(() => {
        if (activo) setCargandoHistorial(false);
      });
    return () => {
      activo = false;
    };
  }, []);

  const bloquesNotas = useMemo(
    () => (actualizacion?.notas ? parsearNotasTextoPlano(actualizacion.notas) : []),
    [actualizacion?.notas],
  );

  const indiceFaseActual = useMemo(() => {
    if (!progreso) return 0;
    const idx = ORDEN_FASES.findIndex((f) => f.id === progreso.fase);
    return idx >= 0 ? idx : 0;
  }, [progreso]);

  const faseActual = ORDEN_FASES[indiceFaseActual] ?? ORDEN_FASES[0];
  const porcentajeNormalizado =
    progreso && progreso.porcentaje !== null && Number.isFinite(progreso.porcentaje)
      ? Math.min(100, Math.max(0, Math.round(progreso.porcentaje)))
      : null;

  const textoBytes = useMemo(() => {
    if (!progreso) return "";
    if (progreso.bytes_total !== null && progreso.bytes_total > 0) {
      return `${formatearTamanoBytesEs(progreso.bytes_descargados)} / ${formatearTamanoBytesEs(progreso.bytes_total)}`;
    }
    if (progreso.bytes_descargados > 0) {
      return `${formatearTamanoBytesEs(progreso.bytes_descargados)} descargados`;
    }
    return "";
  }, [progreso]);

  const fechaNuevaVersion = formatearFechaCortaEs(actualizacion?.fecha ?? null);

  return (
    <div className="form-stack">
      {/* Bloque 1: Estado actual */}
      <SeccionCard
        titulo="Estado actual"
        subtitulo="Versión instalada, verificación automática e instalación segura."
        acciones={
          hayNuevaVersion && versionNueva ? (
            <BadgeEstado tono="warn">Disponible v{versionNueva}</BadgeEstado>
          ) : hayErrorConsulta ? (
            <BadgeEstado tono="err">Error al consultar</BadgeEstado>
          ) : actualizacion ? (
            <BadgeEstado tono="ok">Actualizada</BadgeEstado>
          ) : (
            <BadgeEstado tono="neutro">Sin consultar</BadgeEstado>
          )
        }
      >
        <div className="upd-resumen-fila">
          <div className="upd-version-info">
            <span className="texto-suave">Versión instalada</span>
            <strong className="upd-version-valor mono">v{versionInstalada}</strong>
          </div>
          <div className="upd-version-info">
            <span className="texto-suave">Último chequeo</span>
            <span className="upd-chequeo-valor">{formatearFechaHoraEs(ultimoChequeo)}</span>
          </div>
        </div>

        {!soloLectura && (
          <Switch
            activo={autoCheck}
            etiqueta="Buscar actualizaciones automáticamente"
            detalle="Consulta una sola vez al iniciar sesión, sin interrumpir tus ventas."
            deshabilitado={instalando}
            onChange={onToggleAutoCheck}
          />
        )}

        {!enEscritorio && (
          <AvisoEnLinea tono="info">
            La búsqueda e instalación de actualizaciones está disponible en la aplicación de
            escritorio.
          </AvisoEnLinea>
        )}

        {hayErrorConsulta && (
          <AvisoEnLinea tono="warn" titulo="No se pudo consultar ahora">
            {actualizacion?.error?.trim() ||
              actualizacion?.mensaje ||
              "Verificá tu conexión a Internet o si la nueva versión ya fue publicada."}
          </AvisoEnLinea>
        )}

        {hayNuevaVersion && (!puedeInstalar || soloLectura) && (
          <AvisoEnLinea tono="info">
            Hay una nueva versión disponible. Avisá a un administrador para instalarla.
          </AvisoEnLinea>
        )}

        <div className="acciones-fila">
          <button
            type="button"
            className="btn btn-sm"
            disabled={verificando || instalando}
            onClick={() => void onBuscarActualizaciones()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{verificando ? "Buscando…" : "Buscar actualizaciones"}</span>
          </button>

          {puedeDescargarEInstalar && versionNueva && (
            <button
              type="button"
              className="btn btn-primario btn-sm"
              disabled={instalando || verificando}
              onClick={() => setConfirmandoInstalar(true)}
            >
              <Download size={14} aria-hidden="true" />
              <span>
                {instalando
                  ? "Instalando…"
                  : `Descargar e instalar v${versionNueva}`}
              </span>
            </button>
          )}
        </div>
      </SeccionCard>

      {/* Bloque 2: Progreso en vivo */}
      {instalando && (
        <SeccionCard
          titulo="Progreso de la actualización"
          subtitulo="No cierres Mostrador mientras se prepara el respaldo y se instala la nueva versión."
        >
          <ol className="upd-fases" aria-label="Etapas de actualización">
            {ORDEN_FASES.map((fase, idx) => {
              const estadoClase =
                idx < indiceFaseActual
                  ? "hecha"
                  : idx === indiceFaseActual
                    ? "activa"
                    : "";
              return (
                <li key={fase.id} className={`upd-fase ${estadoClase}`.trim()}>
                  <span className="upd-fase-num">{idx + 1}</span>
                  <span>{fase.etiqueta}</span>
                </li>
              );
            })}
          </ol>

          <progress
            className="upd-progress"
            role="progressbar"
            aria-label={faseActual?.detalle ?? "Instalando actualización"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={porcentajeNormalizado ?? undefined}
            aria-valuetext={
              porcentajeNormalizado !== null
                ? `${porcentajeNormalizado}%`
                : (faseActual?.detalle ?? "En progreso")
            }
            max={100}
            {...(porcentajeNormalizado !== null ? { value: porcentajeNormalizado } : {})}
          />

          <div className="upd-progreso-meta" role="status" aria-live="polite">
            <span>{faseActual?.detalle ?? "Preparando actualización…"}</span>
            <span className="mono">
              {[
                textoBytes,
                porcentajeNormalizado !== null
                  ? `${formatearEnteroEs(porcentajeNormalizado)} %`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ") || "En progreso"}
            </span>
          </div>
        </SeccionCard>
      )}

      {/* Bloque 3: Nueva versión disponible */}
      {hayNuevaVersion && versionNueva && (
        <SeccionCard
          titulo={`Nueva versión disponible: v${versionNueva}`}
          subtitulo={
            fechaNuevaVersion
              ? `Publicada el ${fechaNuevaVersion}.`
              : "Revisá las novedades antes de instalar."
          }
          acciones={
            <BadgeEstado tono="info">
              <Sparkles size={12} aria-hidden="true" />
              <span>Novedades</span>
            </BadgeEstado>
          }
        >
          {bloquesNotas.length === 0 ? (
            <p className="texto-suave">Esta versión no incluye notas detalladas.</p>
          ) : (
            <div className="upd-notas">
              {bloquesNotas.map((bloque, idx) => {
                if (bloque.tipo === "titulo") {
                  return (
                    <h4 key={idx} className="upd-notas-titulo">
                      {renderizarInlineMarkdown(bloque.texto, `titulo-${idx}`)}
                    </h4>
                  );
                }
                if (bloque.tipo === "lista") {
                  return (
                    <ul key={idx} className="upd-notas-lista">
                      {bloque.items.map((item, j) => (
                        <li key={j}>{renderizarInlineMarkdown(item, `nota-${idx}-${j}`)}</li>
                      ))}
                    </ul>
                  );
                }
                return (
                  <p key={idx} className="upd-notas-parrafo">
                    {renderizarInlineMarkdown(bloque.texto, `parrafo-${idx}`)}
                  </p>
                );
              })}
            </div>
          )}
        </SeccionCard>
      )}

      {/* Bloque 4: Historial de versiones (Changelog local) */}
      <SeccionCard
        titulo="Historial de versiones"
        subtitulo="Registro local de cambios incluidos en Mostrador."
      >
        {cargandoHistorial ? (
          <Skeleton filas={4} />
        ) : errorHistorial ? (
          <AvisoEnLinea tono="err">{errorHistorial}</AvisoEnLinea>
        ) : historial.length === 0 ? (
          <EmptyState
            icono={<History size={22} />}
            titulo="Sin historial local disponible"
            descripcion={
              enEscritorio
                ? "No se encontraron entradas en el registro local de cambios."
                : "El registro local de versiones está disponible en la aplicación de escritorio."
            }
          />
        ) : (
          <div className="changelog-lista">
            {historial.map((entrada) => {
              const verNorm = normalizarVersion(entrada.version);
              const esInstalada = verNorm === versionInstalada;
              const fechaEntrada = formatearFechaCortaEs(entrada.fecha) ?? entrada.fecha;
              return (
                <details
                  key={`${entrada.version}-${entrada.fecha}`}
                  className="changelog-item"
                  open={esInstalada}
                >
                  <summary className="changelog-summary">
                    <span className="changelog-summary-izq">
                      <strong className="mono">v{verNorm}</strong>
                      {esInstalada && <BadgeEstado tono="ok">Instalada</BadgeEstado>}
                    </span>
                    <span className="texto-suave changelog-fecha">{fechaEntrada}</span>
                  </summary>
                  <div className="changelog-body">
                    {entrada.resumen && (
                      <p className="changelog-resumen">
                        {renderizarInlineMarkdown(entrada.resumen, `resumen-${verNorm}`)}
                      </p>
                    )}
                    {entrada.secciones.map((sec) => (
                      <section key={sec.titulo} className="changelog-seccion">
                        <h4>{renderizarInlineMarkdown(sec.titulo, `seccion-${verNorm}-${sec.titulo}`)}</h4>
                        <ul className="changelog-items">
                          {sec.items.map((item, idx) => (
                            <li key={idx}>
                              {renderizarInlineMarkdown(item, `item-${verNorm}-${idx}`)}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </SeccionCard>

      {puedeDescargarEInstalar && (
        <DialogoConfirmacion
          abierto={confirmandoInstalar}
          titulo={`Instalar Mostrador v${versionNueva ?? ""}`}
          descripcion={`Antes de descargar e instalar se va a crear un respaldo automático previo (pre_update) de tus datos. Al finalizar, Mostrador se reiniciará para aplicar la versión v${versionNueva ?? ""}. Verificá que no tengas una venta en curso.`}
          etiquetaConfirmar="Respaldar e instalar"
          etiquetaCancelar="Cancelar"
          peligroso={false}
          procesando={instalando}
          onCancelar={() => setConfirmandoInstalar(false)}
          onConfirmar={() => {
            setConfirmandoInstalar(false);
            void onInstalarActualizacion(actualizacion?.version_nueva ?? null);
          }}
        />
      )}
    </div>
  );
}
