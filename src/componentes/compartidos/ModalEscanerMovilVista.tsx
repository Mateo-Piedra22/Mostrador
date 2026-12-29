import type { ModalEscanerMovilModelo } from "./useModalEscanerMovil";
import { Check, Copy, Power, QrCode, RefreshCw, ScanBarcode, ShieldAlert, Smartphone, Trash2, Volume2, X } from "lucide-react";

import { BadgeEstado } from "../ui/BadgeEstado";

import { CodigoQr } from "../ui/CodigoQr";

import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";

import { KpiStrip } from "../ui/KpiStrip";

import { SeccionCard } from "../ui/SeccionCard";

import { SegmentedControl } from "../ui/SegmentedControl";

import { Switch } from "../ui/Switch";

import { TablaDatos } from "../ui/TablaDatos";

import { obtenerIdPanelTab, obtenerIdTab, TabPanel, Tabs } from "../ui/Tabs";

import { formatearMilesimasEs, parsearEnteroNoNegativo } from "../../lib/dinero";

import { reproducirBeepEscaner, type TipoTerminadorHid } from "../../lib/escanerHid";

import { type ModoConteoMovil, type ModoEscanerMovil } from "../../lib/escaner_movil";

type TabModalEscaner = "movil" | "hid";

type VistaConteos = "resumen" | "detalle";

const MODOS_ESCANER: Array<{ id: ModoEscanerMovil; etiqueta: string; detalle: string }> = [
  { id: "pos_venta", etiqueta: "Venta POS", detalle: "Suma productos al ticket actual" },
  {
    id: "consulta_precio",
    etiqueta: "Consulta",
    detalle: "Muestra precio y stock (sin costos)",
  },
  {
    id: "conteo_rapido",
    etiqueta: "Conteo rápido",
    detalle: "Guarda borradores antes de ajustar stock",
  },
  {
    id: "alta_catalogo",
    etiqueta: "Alta catálogo",
    detalle: "Envía código y foto opcional al catálogo",
  },
];

const DESCRIPCION_MODO_CONTEO: Record<ModoConteoMovil, { etiqueta: string; detalle: string }> = {
  sumar: {
    etiqueta: "Sumar al stock actual",
    detalle:
      "Suma todas las lecturas al stock existente de cada producto. Recomendado para ingresos o rondas parciales.",
  },
  fijar: {
    etiqueta: "Fijar stock contado",
    detalle:
      "Reemplaza el stock actual por la suma total contada por producto. Permite fijar en 0 cuando no queda stock.",
  },
};

function formatearDeltaMilli(deltaMilli: number): string {
  if (deltaMilli === 0) return "0";
  const prefijo = deltaMilli > 0 ? "+" : "-";
  return `${prefijo}${formatearMilesimasEs(Math.abs(deltaMilli))}`;
}

export function ModalEscanerMovilVista({ modelo }: { modelo: ModalEscanerMovilModelo }) {
  const { tabsId,  puedeEditarCatalogo, dlgRef, tab, setTab, vistaConteos, setVistaConteos, estado, conteos, modoConteo, setModoConteo, confirmarConteoAbierto, setConfirmarConteoAbierto, confirmarDescarteAbierto, setConfirmarDescarteAbierto, ipSel, setIpSel, ttlMin, setTtlMin, procesando, renovando, setMotivoLocal, cfgHid, setCfgHid, ultimaStats, pruebaInput, setPruebaInput, cargarTodo, segundosRestantes, manejarIniciarDetener, manejarExtenderSesion, manejarCambioModo, manejarAprobar, manejarRevocar, vistaPreviaConteo, resumenRiesgoConteo, ejecutarAplicarConteos, manejarAplicarConteos, ejecutarDescartarConteos, manejarGuardarHid, copiarTexto, comandoMostrar, motivoMostrar, mostrarResumenConteo, kpisHid,  onDescartarMotivoDetencion, onCerrar } = modelo;
  return (
    <dialog
      ref={dlgRef}
      className="drawer drawer-derecha drawer-amplio"
      aria-label="Escáner móvil y lector USB"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCerrar();
      }}
    >
      <div className="modal-head">
        <h2>Escáner móvil y lector USB</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Cerrar escáner móvil y lector USB"
          onClick={onCerrar}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="drawer-body form-stack">
        <Tabs<TabModalEscaner>
          ariaLabel="Opciones de escáner"
          baseId={tabsId}
          conPanel
          activa={tab}
          onChange={setTab}
          tabs={[
            {
              id: "movil",
              etiqueta: "Celular por QR",
              icono: <Smartphone size={14} aria-hidden="true" />,
            },
            {
              id: "hid",
              etiqueta: "Pistola USB / Calibrar",
              icono: <ScanBarcode size={14} aria-hidden="true" />,
            },
          ]}
        />

        <TabPanel
          id={obtenerIdPanelTab(tabsId, "movil")}
          labelledBy={obtenerIdTab(tabsId, "movil")}
          oculto={tab !== "movil"}
        >
          <div className="form-stack">
            <SeccionCard
              titulo="Servidor en red local"
              nivelTitulo="h3"
              acciones={
                <div className="toolbar-inline">
                  <BadgeEstado tono={estado.activo ? "ok" : "info"}>
                    {estado.activo ? "Activo" : "Apagado"}
                  </BadgeEstado>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void cargarTodo()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>Actualizar</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${estado.activo ? "btn-peligro" : "btn-primario"}`}
                    disabled={procesando}
                    onClick={() => void manejarIniciarDetener()}
                  >
                    <Power size={14} aria-hidden="true" />
                    <span>{estado.activo ? "Detener servidor" : "Iniciar servidor"}</span>
                  </button>
                </div>
              }
            >
              <div className="form-grid-2">
                <div className="campo campo-ancho">
                  <label htmlFor="esc-modo">Modo de lectura</label>
                  <select
                    id="esc-modo"
                    value={estado.modo}
                    onChange={(e) => void manejarCambioModo(e.target.value as ModoEscanerMovil)}
                  >
                    {MODOS_ESCANER.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.etiqueta} — {m.detalle}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="esc-ip">Red local (IP del equipo)</label>
                  <select
                    id="esc-ip"
                    value={ipSel}
                    disabled={estado.activo}
                    onChange={(e) => setIpSel(e.target.value)}
                  >
                    {estado.interfaces_disponibles.length === 0 ? (
                      <option value="">Detección automática</option>
                    ) : (
                      estado.interfaces_disponibles.map((iface) => (
                        <option key={iface.ip} value={iface.ip}>
                          {iface.ip} ({iface.nombre})
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="esc-ttl">Duración de sesión (min)</label>
                  <input
                    id="esc-ttl"
                    type="number"
                    min={5}
                    max={720}
                    disabled={estado.activo}
                    value={ttlMin}
                    onChange={(e) => setTtlMin(e.target.value)}
                  />
                  <small className="texto-suave">Entre 5 y 720 minutos (hasta 12 horas).</small>
                </div>
              </div>

              {estado.activo && estado.expira_en && (
                <p className="texto-suave">
                  Vigente hasta: <span className="mono">{estado.expira_en}</span>
                </p>
              )}

              {estado.activo &&
                segundosRestantes !== null &&
                segundosRestantes <= 60 && (
                  <div className="alerta warn" role="alert">
                    <div className="acciones-fila justify-between flex-1-min-0">
                      <span>El escáner se corta en {segundosRestantes} s</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primario"
                        disabled={renovando}
                        onClick={() => void manejarExtenderSesion()}
                      >
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>Extender sesión</span>
                      </button>
                    </div>
                  </div>
                )}

              {motivoMostrar && (
                <div className="alerta warn" role="alert">
                  <div className="acciones-fila justify-between flex-1-min-0">
                    <span>{motivoMostrar.mensaje}</span>
                    <div className="acciones-fila resumen-sep-gap">
                      <button
                        type="button"
                        className="btn btn-sm btn-primario"
                        disabled={procesando}
                        onClick={() => void manejarIniciarDetener()}
                      >
                        <QrCode size={13} aria-hidden="true" />
                        <span>Generar QR nuevo</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        aria-label="Ocultar aviso de escáner detenido"
                        onClick={() => {
                          setMotivoLocal(null);
                          onDescartarMotivoDetencion?.();
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </SeccionCard>

            {estado.activo && (
              <div className="grid-12 grid-stretch">
                <section className="card form-stack col-span-6 card-simetrica">
                  <div className="acciones-fila justify-between">
                    <strong>
                      <QrCode size={15} aria-hidden="true" /> Vía A: Cámara en vivo (HTTPS)
                    </strong>
                    <BadgeEstado tono="ok">:{estado.puerto_https}</BadgeEstado>
                  </div>
                  <p className="texto-suave">
                    Recomendada para escaneo continuo. Instalá el certificado local una sola vez en
                    el teléfono y verificá la huella SHA-256 antes de aceptarlo.
                  </p>
                  {estado.ca_huella_sha256 && (
                    <p className="texto-suave mono" aria-label="Huella SHA-256 del certificado local">
                      SHA-256: {estado.ca_huella_sha256}
                    </p>
                  )}
                  {estado.qr_https && (
                    <div className="qr-preview-centrado">
                      <CodigoQr
                        geometria={estado.qr_https}
                        payload={estado.url_https ?? undefined}
                        tamanoPx={180}
                        ariaLabel="Código QR Vía A HTTPS LAN"
                        mostrarAcciones
                        nombreArchivo="qr-escaner-https.svg"
                      />
                    </div>
                  )}
                  <div className="acciones-fila card-simetrica-foot">
                    {estado.url_cert_crt && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void copiarTexto(estado.url_cert_crt ?? "", "Enlace certificado Android")
                        }
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>Certificado Android (.crt)</span>
                      </button>
                    )}
                    {estado.url_cert_ios && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void copiarTexto(estado.url_cert_ios ?? "", "Enlace perfil iOS")
                        }
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>Perfil iOS (.mobileconfig)</span>
                      </button>
                    )}
                  </div>
                </section>

                <section className="card form-stack col-span-6 card-simetrica">
                  <div className="acciones-fila justify-between">
                    <strong>
                      <QrCode size={15} aria-hidden="true" /> Vía B: Enlace seguro (bootstrap HTTPS)
                    </strong>
                    <BadgeEstado tono="info">:{estado.puerto_http_fallback}</BadgeEstado>
                  </div>
                  <p className="texto-suave">
                    El puerto HTTP solo muestra la huella del certificado y redirige a HTTPS. No
                    expone lecturas ni emparejamiento en texto plano.
                  </p>
                  {estado.qr_http_fallback && (
                    <div className="qr-preview-centrado">
                      <CodigoQr
                        geometria={estado.qr_http_fallback}
                        payload={estado.url_http_fallback ?? undefined}
                        tamanoPx={180}
                        ariaLabel="Código QR Vía B HTTP sin certificado"
                        mostrarAcciones
                        nombreArchivo="qr-escaner-http.svg"
                      />
                    </div>
                  )}
                  <p className="texto-suave card-simetrica-foot">
                    Para escanear necesitás instalar el certificado local (Vía A) y continuar por
                    HTTPS.
                  </p>
                </section>
              </div>
            )}

            <SeccionCard titulo={`Dispositivos vinculados (${estado.dispositivos.length})`} nivelTitulo="h3">
              <TablaDatos
                ariaLabel="Dispositivos móviles vinculados"
                filas={estado.dispositivos}
                obtenerClave={(d) => d.id}
                vacio="Ningún teléfono conectado todavía."
                columnas={[
                  {
                    clave: "nombre",
                    titulo: "Dispositivo",
                    render: (d) => <strong dir="auto">{d.nombre}</strong>,
                  },
                  {
                    clave: "sas",
                    titulo: "Código SAS",
                    tipo: "estado",
                    render: (d) => (
                      <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                        {d.codigo_sas}
                      </BadgeEstado>
                    ),
                  },
                  {
                    clave: "estado",
                    titulo: "Estado",
                    tipo: "estado",
                    render: (d) => (
                      <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                        {d.estado === "aprobado" ? "Aprobado" : "Pendiente"}
                      </BadgeEstado>
                    ),
                  },
                  {
                    clave: "lecturas",
                    titulo: "Lecturas",
                    tipo: "numero",
                    render: (d) => d.lecturas,
                  },
                  {
                    clave: "acciones",
                    titulo: "Acciones",
                    tipo: "acciones",
                    render: (d) => (
                      <div className="acciones-fila">
                        {d.estado === "pendiente" && (
                          <button
                            type="button"
                            className="btn btn-primario btn-sm"
                            onClick={() => void manejarAprobar(d.id)}
                          >
                            <Check size={13} aria-hidden="true" />
                            <span>Aprobar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          title={`Revocar ${d.nombre}`}
                          aria-label={`Revocar ${d.nombre}`}
                          onClick={() => void manejarRevocar(d.id)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            </SeccionCard>

            <SeccionCard
              titulo={`Borradores de conteo rápido (${conteos.length})`}
              nivelTitulo="h3"
              acciones={
                puedeEditarCatalogo && conteos.length > 0 ? (
                  <div className="toolbar-inline">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={procesando}
                      onClick={() => setConfirmarDescarteAbierto(true)}
                    >
                      Descartar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primario btn-sm"
                      disabled={procesando}
                      onClick={manejarAplicarConteos}
                    >
                      Aplicar conteos
                    </button>
                  </div>
                ) : undefined
              }
            >
              {conteos.length > 0 && (
                <div className="toolbar-inline justify-between">
                  {puedeEditarCatalogo && (
                    <div className="campo campo-grow">
                      <label htmlFor="esc-modo-conteo">Modo de aplicación del conteo</label>
                      <select
                        id="esc-modo-conteo"
                        value={modoConteo}
                        onChange={(e) => setModoConteo(e.target.value as ModoConteoMovil)}
                      >
                        <option value="sumar">{DESCRIPCION_MODO_CONTEO.sumar.etiqueta}</option>
                        <option value="fijar">{DESCRIPCION_MODO_CONTEO.fijar.etiqueta}</option>
                      </select>
                    </div>
                  )}
                  {puedeEditarCatalogo && vistaPreviaConteo.length > 0 && (
                    <SegmentedControl<VistaConteos>
                      ariaLabel="Vista de borradores de conteo"
                      valor={vistaConteos}
                      onChange={setVistaConteos}
                      opciones={[
                        { valor: "resumen", etiqueta: "Resumen" },
                        { valor: "detalle", etiqueta: "Detalle" },
                      ]}
                    />
                  )}
                </div>
              )}

              {puedeEditarCatalogo && conteos.length > 0 && (
                <p className="texto-suave">{DESCRIPCION_MODO_CONTEO[modoConteo].detalle}</p>
              )}

              {mostrarResumenConteo ? (
                <TablaDatos
                  ariaLabel="Vista previa de ajuste de stock"
                  filas={vistaPreviaConteo}
                  obtenerClave={(p) => p.productoId}
                  vacio="Sin productos vinculados para previsualizar."
                  columnas={[
                    {
                      clave: "prod",
                      titulo: "Producto",
                      render: (p) => (
                        <div className="acciones-fila resumen-sep-gap">
                          <span>{p.nombre}</span>
                          {p.cantidadFilas > 1 && (
                            <BadgeEstado tono="info">{p.cantidadFilas} lecturas</BadgeEstado>
                          )}
                          {!p.controlaStock && (
                            <BadgeEstado tono="warn">Sin control de stock</BadgeEstado>
                          )}
                          {p.tieneLotesOSeries && (
                            <BadgeEstado tono="warn">Lotes/series</BadgeEstado>
                          )}
                        </div>
                      ),
                    },
                    {
                      clave: "preview",
                      titulo: "Actual → Nuevo",
                      tipo: "numero",
                      render: (p) => {
                        if (!p.controlaStock) {
                          return <span className="texto-suave">Se omite</span>;
                        }
                        const actual =
                          p.stockActualMilli !== null
                            ? formatearMilesimasEs(p.stockActualMilli)
                            : "?";
                        const nuevo =
                          p.stockNuevoMilli !== null
                            ? formatearMilesimasEs(p.stockNuevoMilli)
                            : "?";
                        return `${actual} → ${nuevo}`;
                      },
                    },
                    {
                      clave: "delta",
                      titulo: "Delta",
                      tipo: "numero",
                      render: (p) => {
                        if (!p.controlaStock || p.deltaMilli === null) {
                          return <span className="texto-suave">—</span>;
                        }
                        const tono =
                          p.deltaMilli < 0 || (modoConteo === "fijar" && p.stockNuevoMilli === 0)
                            ? "warn"
                            : "ok";
                        return (
                          <BadgeEstado tono={tono}>
                            <span className="mono">{formatearDeltaMilli(p.deltaMilli)}</span>
                          </BadgeEstado>
                        );
                      },
                    },
                  ]}
                />
              ) : (
                <TablaDatos
                  ariaLabel="Borradores de conteo rápido"
                  filas={conteos}
                  obtenerClave={(c) => c.id}
                  vacio="No hay borradores de conteo pendientes."
                  columnas={[
                    { clave: "cod", titulo: "Código", tipo: "codigo", render: (c) => c.codigo },
                    {
                      clave: "prod",
                      titulo: "Producto",
                      render: (c) => c.nombre_producto || "Sin vincular",
                    },
                    {
                      clave: "cant",
                      titulo: "Cantidad",
                      tipo: "numero",
                      render: (c) => formatearMilesimasEs(c.cantidad_milli),
                    },
                    { clave: "disp", titulo: "Teléfono", render: (c) => c.dispositivo_nombre },
                  ]}
                />
              )}
            </SeccionCard>

            <SeccionCard
              titulo="Ayuda de red local y Firewall de Windows"
              nivelTitulo="h3"
              acciones={<ShieldAlert size={16} aria-hidden="true" />}
            >
              <p className="texto-suave">
                El teléfono y esta computadora deben estar conectados a la misma red Wi-Fi (perfil
                privado). Si el celular no carga el enlace, habilitá los puertos en el Firewall de
                Windows solo para red privada:
              </p>
              {comandoMostrar ? (
                <div className="acciones-fila">
                  <code className="mono-wrap flex-1-min-0">{comandoMostrar}</code>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void copiarTexto(comandoMostrar, "Comando de firewall")}
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>Copiar</span>
                  </button>
                </div>
              ) : (
                <p className="texto-suave">
                  Iniciá el servidor desde la aplicación de escritorio para ver el comando exacto de
                  tu red.
                </p>
              )}
            </SeccionCard>
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(tabsId, "hid")}
          labelledBy={obtenerIdTab(tabsId, "hid")}
          oculto={tab !== "hid"}
        >
          <div className="form-stack">
            <SeccionCard
              titulo="Configuración de pistola USB"
              nivelTitulo="h3"
              acciones={
                <BadgeEstado tono={cfgHid.calibrado ? "ok" : "info"}>
                  {cfgHid.calibrado ? "Calibrada" : "Valores estándar"}
                </BadgeEstado>
              }
            >
              <form className="form-stack" onSubmit={(e) => void manejarGuardarHid(e)}>
                <div className="form-grid-4">
                  <div className="campo">
                    <label htmlFor="hid-prefijo">Prefijo (opcional)</label>
                    <input
                      id="hid-prefijo"
                      type="text"
                      className="mono"
                      placeholder="Ej. #"
                      value={cfgHid.prefijo}
                      onChange={(e) => setCfgHid((p) => ({ ...p, prefijo: e.target.value }))}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-sufijo">Sufijo (opcional)</label>
                    <input
                      id="hid-sufijo"
                      type="text"
                      className="mono"
                      placeholder="Ej. $"
                      value={cfgHid.sufijo}
                      onChange={(e) => setCfgHid((p) => ({ ...p, sufijo: e.target.value }))}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-term">Tecla final</label>
                    <select
                      id="hid-term"
                      value={cfgHid.terminador}
                      onChange={(e) =>
                        setCfgHid((p) => ({
                          ...p,
                          terminador: e.target.value as TipoTerminadorHid,
                        }))
                      }
                    >
                      <option value="ambos">Enter o Tab</option>
                      <option value="enter">Solo Enter</option>
                      <option value="tab">Solo Tab</option>
                    </select>
                  </div>
                  <div className="campo">
                    <label htmlFor="hid-tol">Tolerancia (ms)</label>
                    <input
                      id="hid-tol"
                      type="number"
                      min={20}
                      max={200}
                      value={cfgHid.tolerancia_ms}
                      onChange={(e) =>
                        setCfgHid((p) => ({
                          ...p,
                          tolerancia_ms: parsearEnteroNoNegativo(e.target.value, 200) ?? 65,
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="form-grid-2">
                  <Switch
                    activo={cfgHid.usar_mapa_us}
                    etiqueta="Corregir guiones y barras en teclado español"
                    onChange={(v) => setCfgHid((p) => ({ ...p, usar_mapa_us: v }))}
                  />
                  <Switch
                    activo={cfgHid.sonido_habilitado}
                    etiqueta="Sonido al escanear"
                    onChange={(v) => setCfgHid((p) => ({ ...p, sonido_habilitado: v }))}
                  />
                </div>

                <div className="acciones-fila justify-between">
                  <button type="submit" className="btn btn-primario btn-sm" disabled={procesando}>
                    Guardar configuración
                  </button>
                  <div className="toolbar-inline" role="group" aria-label="Pruebas de sonido">
                    <span className="texto-suave">Sonidos:</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("ok", true)}
                    >
                      <Volume2 size={14} aria-hidden="true" />
                      <span>Tono OK</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("warn", true)}
                    >
                      <span>Tono alerta</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => reproducirBeepEscaner("error", true)}
                    >
                      <span>Tono error</span>
                    </button>
                  </div>
                </div>
              </form>
            </SeccionCard>

            <SeccionCard
              titulo="Prueba y calibración en vivo"
              nivelTitulo="h3"
              subtitulo="Hacé clic en el recuadro y dispará la pistola sobre cualquier código de barras o QR para medir velocidad y prefijos."
            >
              <div className="campo">
                <label htmlFor="hid-prueba-input">Área de prueba</label>
                <input
                  id="hid-prueba-input"
                  type="text"
                  data-scanner-ok="true"
                  placeholder="Escaneá un código acá…"
                  value={pruebaInput}
                  onChange={(e) => setPruebaInput(e.target.value)}
                />
              </div>

              {ultimaStats ? (
                <KpiStrip items={kpisHid} etiqueta="Resultados de la última ráfaga USB" />
              ) : (
                <p className="texto-suave">Todavía no se detectó una ráfaga en esta prueba.</p>
              )}
            </SeccionCard>
          </div>
        </TabPanel>
      </div>

      <DialogoConfirmacion
        abierto={confirmarDescarteAbierto}
        titulo="Descartar borradores de conteo"
        descripcion={`Se descartarán ${conteos.length} ${conteos.length === 1 ? "borrador" : "borradores"} de conteo sin ajustar el stock. Esta acción no se puede deshacer.`}
        etiquetaConfirmar="Descartar borradores"
        etiquetaCancelar="Cancelar"
        peligroso
        procesando={procesando}
        onConfirmar={() => void ejecutarDescartarConteos()}
        onCancelar={() => {
          if (!procesando) setConfirmarDescarteAbierto(false);
        }}
      />

      <DialogoConfirmacion
        abierto={confirmarConteoAbierto}
        titulo="Confirmar ajuste de stock"
        descripcion={resumenRiesgoConteo.descripcion}
        etiquetaConfirmar="Aplicar conteos"
        etiquetaCancelar="Cancelar"
        peligroso={modoConteo === "fijar"}
        procesando={procesando}
        onConfirmar={() => {
          setConfirmarConteoAbierto(false);
          void ejecutarAplicarConteos();
        }}
        onCancelar={() => setConfirmarConteoAbierto(false)}
      />
    </dialog>
  );
}
