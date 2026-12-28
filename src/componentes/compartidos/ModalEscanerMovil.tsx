/**
 * Modal de gestión de escáneres:
 * - Celular por QR (Vía A HTTPS LAN con certificado local + Vía B HTTP captura nativa sin certificado),
 *   aprobación SAS de 4 dígitos, borradores de conteo rápido y guía de firewall Windows.
 * - Pistola USB / Calibrar (configuración persistida + diagnóstico de ráfaga en vivo).
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  Power,
  QrCode,
  RefreshCw,
  ScanBarcode,
  ShieldAlert,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BadgeEstado } from "../ui/BadgeEstado";
import { CodigoQr } from "../ui/CodigoQr";
import { Switch } from "../ui/Switch";
import { TablaDatos } from "../ui/TablaDatos";
import { Tabs } from "../ui/Tabs";
import { useSesion } from "../../lib/ContextoSesion";
import { formatearMilesimasEs, parsearEnteroNoNegativo } from "../../lib/dinero";
import {
  CONFIG_ESCANER_HID_DEFAULT,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
  type ConfigEscanerHid,
  type StatsRafagaHid,
  type TipoTerminadorHid,
} from "../../lib/escanerHid";
import {
  aplicarConteoMovil,
  aprobarDispositivoEscaner,
  cambiarModoEscanerMovil,
  descartarConteoMovil,
  detenerServidorEscanerMovil,
  ESTADO_ESCANER_VACIO,
  guardarConfigEscanerHid,
  iniciarServidorEscanerMovil,
  listarConteosMoviles,
  obtenerComandoFirewallEscaner,
  obtenerConfigEscanerHid,
  obtenerEstadoEscanerMovil,
  revocarDispositivoEscaner,
  type ConteoMovilItem,
  type EstadoServidorEscaner,
  type ModoEscanerMovil,
} from "../../lib/escaner_movil";
import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";

type TabModalEscaner = "movil" | "hid";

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

export function ModalEscanerMovil({
  abierto,
  tabInicial = "movil",
  onCerrar,
}: {
  abierto: boolean;
  tabInicial?: TabModalEscaner | undefined;
  onCerrar: () => void;
}) {
  const { puede } = useSesion();
  const puedeEditarCatalogo = puede("catalog.edit");

  const dlgRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<TabModalEscaner>(tabInicial);
  const [estado, setEstado] = useState<EstadoServidorEscaner>(ESTADO_ESCANER_VACIO);
  const [conteos, setConteos] = useState<ConteoMovilItem[]>([]);
  const [ipSel, setIpSel] = useState("");
  const [ttlMin, setTtlMin] = useState("240");
  const [firewallCmd, setFirewallCmd] = useState("");
  const [procesando, setProcesando] = useState(false);

  // Configuración HID y lectura de prueba en vivo
  const [cfgHid, setCfgHid] = useState<ConfigEscanerHid>(CONFIG_ESCANER_HID_DEFAULT);
  const [ultimaStats, setUltimaStats] = useState<StatsRafagaHid | null>(null);
  const [pruebaInput, setPruebaInput] = useState("");

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (abierto && !dlg.open) {
      setTab(tabInicial);
      dlg.showModal();
    } else if (!abierto && dlg.open) {
      dlg.close();
    }
  }, [abierto, tabInicial]);

  const cargarTodo = useCallback(async () => {
    const [estRes, cntRes, hidRes, fwRes] = await Promise.allSettled([
      obtenerEstadoEscanerMovil(),
      listarConteosMoviles(true),
      obtenerConfigEscanerHid(),
      obtenerComandoFirewallEscaner(),
    ]);
    if (estRes.status === "fulfilled") {
      setEstado(estRes.value);
      setIpSel((prev) => prev || estRes.value.ip_lan || estRes.value.interfaces_disponibles[0]?.ip || "");
      if (estRes.value.comando_firewall) setFirewallCmd(estRes.value.comando_firewall);
    }
    if (cntRes.status === "fulfilled") setConteos(cntRes.value);
    if (hidRes.status === "fulfilled") setCfgHid(hidRes.value);
    if (fwRes.status === "fulfilled" && fwRes.value) setFirewallCmd(fwRes.value);
  }, []);

  useEffect(() => {
    if (!abierto) return;
    void cargarTodo();
  }, [abierto, cargarTodo]);

  // Refresco liviano mientras el servidor móvil está encendido y el modal abierto.
  useEffect(() => {
    if (!abierto || !estado.activo || !enEntornoTauri()) return;
    const id = window.setInterval(() => {
      void obtenerEstadoEscanerMovil()
        .then(setEstado)
        .catch(() => {});
      void listarConteosMoviles(true)
        .then(setConteos)
        .catch(() => {});
    }, 3500);
    return () => window.clearInterval(id);
  }, [abierto, estado.activo]);

  // Escucha activa dentro del calibrador (ignora la pausa por `<dialog open>`).
  useEscanerHidGlobal(
    () => {
      reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
    },
    {
      activo: abierto && tab === "hid",
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
      pausarConDialogo: false,
      minLongitud: 1,
      onStats: (st) => {
        setUltimaStats(st);
        setPruebaInput("");
      },
    },
  );

  async function manejarIniciarDetener() {
    setProcesando(true);
    try {
      if (estado.activo) {
        const res = await detenerServidorEscanerMovil();
        setEstado(res);
        toast.info("Escáner móvil detenido.");
      } else {
        const ttl = parsearEnteroNoNegativo(ttlMin, 1440) ?? 240;
        const res = await iniciarServidorEscanerMovil({
          ipLan: ipSel || null,
          modo: estado.modo,
          ttlMin: ttl > 0 ? ttl : 240,
        });
        setEstado(res);
        if (res.comando_firewall) setFirewallCmd(res.comando_firewall);
        toast.success("Servidor de escáner móvil iniciado en la red local.");
      }
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo cambiar el estado del servidor móvil."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarCambioModo(modo: ModoEscanerMovil) {
    if (!estado.activo) {
      setEstado((prev) => ({ ...prev, modo }));
      return;
    }
    try {
      const res = await cambiarModoEscanerMovil(modo);
      setEstado(res);
      toast.success(`Modo actualizado a ${MODOS_ESCANER.find((m) => m.id === modo)?.etiqueta ?? modo}.`);
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo cambiar el modo del escáner."));
    }
  }

  async function manejarAprobar(id: string) {
    try {
      const res = await aprobarDispositivoEscaner(id);
      setEstado(res);
      toast.success("Dispositivo aprobado.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo aprobar el dispositivo."));
    }
  }

  async function manejarRevocar(id: string) {
    try {
      const res = await revocarDispositivoEscaner(id);
      setEstado(res);
      toast.info("Acceso del dispositivo revocado.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo revocar el dispositivo."));
    }
  }

  async function manejarAplicarConteos() {
    const ids = conteos.map((c) => c.id);
    if (ids.length === 0) return;
    setProcesando(true);
    try {
      const res = await aplicarConteoMovil(ids);
      toast.success(
        `Conteos aplicados: ${res.aplicados}. Omitidos sin producto: ${res.omitidos_sin_producto}.`,
      );
      await cargarTodo();
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudieron aplicar los conteos móviles."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarDescartarConteos() {
    const ids = conteos.map((c) => c.id);
    if (ids.length === 0) return;
    setProcesando(true);
    try {
      const n = await descartarConteoMovil(ids);
      toast.info(`Se descartaron ${n} borrador(es) de conteo.`);
      await cargarTodo();
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudieron descartar los conteos."));
    } finally {
      setProcesando(false);
    }
  }

  async function manejarGuardarHid(ev: FormEvent) {
    ev.preventDefault();
    setProcesando(true);
    try {
      const guardado = await guardarConfigEscanerHid({
        ...cfgHid,
        calibrado: cfgHid.calibrado || ultimaStats !== null,
      });
      setCfgHid(guardado);
      toast.success("Configuración de pistola USB guardada.");
    } catch (err) {
      toast.error(extraerMensajeError(err, "No se pudo guardar la configuración del lector."));
    } finally {
      setProcesando(false);
    }
  }

  async function copiarTexto(texto: string, etiqueta: string) {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success(`${etiqueta} copiado al portapapeles.`);
    } catch {
      toast.error(`No se pudo copiar ${etiqueta.toLowerCase()}.`);
    }
  }

  const comandoMostrar = firewallCmd || estado.comando_firewall;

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
        >
          {tab === "movil" && (
            <div className="form-stack">
              <section className="card form-stack">
                <div className="card-head">
                  <div className="acciones-fila" style={{ gap: 8 }}>
                    <strong>Servidor en red local</strong>
                    <BadgeEstado tono={estado.activo ? "ok" : "info"}>
                      {estado.activo ? "Activo" : "Apagado"}
                    </BadgeEstado>
                  </div>
                  <div className="acciones-fila" style={{ gap: 6 }}>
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
                </div>

                <div className="form-grid">
                  <div className="campo">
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
                      min={15}
                      max={1440}
                      disabled={estado.activo}
                      value={ttlMin}
                      onChange={(e) => setTtlMin(e.target.value)}
                    />
                  </div>
                </div>

                {estado.activo && estado.expira_en && (
                  <p className="texto-suave">
                    Vigente hasta: <span className="mono">{estado.expira_en}</span>
                  </p>
                )}
              </section>

              {estado.activo && (
                <div className="modulos-grid">
                  <section className="card form-stack">
                    <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
                      <strong>
                        <QrCode size={15} aria-hidden="true" /> Vía A: Cámara en vivo (HTTPS)
                      </strong>
                      <BadgeEstado tono="ok">:{estado.puerto_https}</BadgeEstado>
                    </div>
                    <p className="texto-suave">
                      Recomendada para escaneo continuo. Instalá el certificado local una sola vez
                      en el teléfono.
                    </p>
                    {estado.qr_https && (
                      <div style={{ display: "flex", justifyContent: "center" }}>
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
                    <div className="acciones-fila">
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

                  <section className="card form-stack">
                    <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
                      <strong>
                        <QrCode size={15} aria-hidden="true" /> Vía B: Foto rápida (sin certificado)
                      </strong>
                      <BadgeEstado tono="info">:{estado.puerto_http_fallback}</BadgeEstado>
                    </div>
                    <p className="texto-suave">
                      Funciona de inmediato desde cualquier navegador usando la cámara del teléfono
                      para sacar fotos de códigos.
                    </p>
                    {estado.qr_http_fallback && (
                      <div style={{ display: "flex", justifyContent: "center" }}>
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
                  </section>
                </div>
              )}

              <section className="card form-stack">
                <h3>Dispositivos vinculados ({estado.dispositivos.length})</h3>
                <TablaDatos
                  ariaLabel="Dispositivos móviles vinculados"
                  filas={estado.dispositivos}
                  obtenerClave={(d) => d.id}
                  vacio="Ningún teléfono conectado todavía."
                  columnas={[
                    { clave: "nombre", titulo: "Dispositivo", render: (d) => <strong dir="auto">{d.nombre}</strong> },
                    {
                      clave: "sas",
                      titulo: "Código SAS",
                      render: (d) => (
                        <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                          {d.codigo_sas}
                        </BadgeEstado>
                      ),
                    },
                    {
                      clave: "estado",
                      titulo: "Estado",
                      render: (d) => (
                        <BadgeEstado tono={d.estado === "aprobado" ? "ok" : "warn"}>
                          {d.estado === "aprobado" ? "Aprobado" : "Pendiente"}
                        </BadgeEstado>
                      ),
                    },
                    {
                      clave: "lecturas",
                      titulo: "Lecturas",
                      alineacion: "right",
                      render: (d) => <span className="mono">{d.lecturas}</span>,
                    },
                    {
                      clave: "acciones",
                      titulo: "Acciones",
                      render: (d) => (
                        <div className="acciones-fila" style={{ gap: 4 }}>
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
                            className="btn btn-sm"
                            onClick={() => void manejarRevocar(d.id)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>Revocar</span>
                          </button>
                        </div>
                      ),
                    },
                  ]}
                />
              </section>

              <section className="card form-stack">
                <div className="card-head">
                  <h3>Borradores de conteo rápido ({conteos.length})</h3>
                  {puedeEditarCatalogo && conteos.length > 0 && (
                    <div className="acciones-fila" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={procesando}
                        onClick={() => void manejarDescartarConteos()}
                      >
                        Descartar
                      </button>
                      <button
                        type="button"
                        className="btn btn-primario btn-sm"
                        disabled={procesando}
                        onClick={() => void manejarAplicarConteos()}
                      >
                        Aplicar conteos
                      </button>
                    </div>
                  )}
                </div>
                <TablaDatos
                  ariaLabel="Borradores de conteo rápido"
                  filas={conteos}
                  obtenerClave={(c) => c.id}
                  vacio="No hay borradores de conteo pendientes."
                  columnas={[
                    { clave: "cod", titulo: "Código", render: (c) => <span className="mono">{c.codigo}</span> },
                    {
                      clave: "prod",
                      titulo: "Producto",
                      render: (c) => c.nombre_producto || "Sin vincular",
                    },
                    {
                      clave: "cant",
                      titulo: "Cantidad",
                      alineacion: "right",
                      render: (c) => (
                        <span className="mono">{formatearMilesimasEs(c.cantidad_milli)}</span>
                      ),
                    },
                    { clave: "disp", titulo: "Teléfono", render: (c) => c.dispositivo_nombre },
                  ]}
                />
              </section>

              <section className="card form-stack">
                <div className="acciones-fila" style={{ gap: 6 }}>
                  <ShieldAlert size={16} aria-hidden="true" />
                  <strong>Ayuda de red local y Firewall de Windows</strong>
                </div>
                <p className="texto-suave">
                  El teléfono y esta computadora deben estar conectados a la misma red Wi-Fi (perfil
                  privado). Si el celular no carga el enlace, habilitá los puertos en el Firewall de
                  Windows solo para red privada:
                </p>
                {comandoMostrar ? (
                  <div className="acciones-fila" style={{ alignItems: "center", gap: 8 }}>
                    <code className="mono-wrap" style={{ flex: 1, minWidth: 0 }}>
                      {comandoMostrar}
                    </code>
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
                    Iniciá el servidor desde la aplicación de escritorio para ver el comando exacto
                    de tu red.
                  </p>
                )}
              </section>
            </div>
          )}

          {tab === "hid" && (
            <div className="form-stack">
              <form className="card form-stack" onSubmit={(e) => void manejarGuardarHid(e)}>
                <div className="card-head">
                  <h3>Configuración de pistola USB</h3>
                  <BadgeEstado tono={cfgHid.calibrado ? "ok" : "info"}>
                    {cfgHid.calibrado ? "Calibrada" : "Valores estándar"}
                  </BadgeEstado>
                </div>

                <div className="form-grid">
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
                    <label htmlFor="hid-tol">Tolerancia entre teclas (ms)</label>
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

                <div className="acciones-fila">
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

                <div className="acciones-fila">
                  <button type="submit" className="btn btn-primario btn-sm" disabled={procesando}>
                    Guardar configuración
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => reproducirBeepEscaner("ok", true)}
                  >
                    <Volume2 size={14} aria-hidden="true" />
                    <span>Probar tono OK</span>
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
              </form>

              <section className="card form-stack">
                <h3>Prueba y calibración en vivo</h3>
                <p className="texto-suave">
                  Hacé clic en el recuadro y dispará la pistola sobre cualquier código de barras o
                  QR para medir velocidad y prefijos.
                </p>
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
                  <div className="metric-grid">
                    <div className="metric-cell">
                      <div className="metric-lbl">Código crudo</div>
                      <div className="metric-val mono">{ultimaStats.codigoCrudo}</div>
                    </div>
                    <div className="metric-cell">
                      <div className="metric-lbl">Código interpretado</div>
                      <div className="metric-val mono">{ultimaStats.codigoMapeado}</div>
                    </div>
                    <div className="metric-cell">
                      <div className="metric-lbl">Velocidad</div>
                      <div className="metric-val mono">
                        {ultimaStats.velocidadMsPorChar} ms/car.
                      </div>
                    </div>
                    <div className="metric-cell">
                      <div className="metric-lbl">Terminador / Prefijo</div>
                      <div className="metric-val mono">
                        {ultimaStats.terminador} · {ultimaStats.prefijoDetectado || "ninguno"}
                        {ultimaStats.sufijoDetectado ? ` / ${ultimaStats.sufijoDetectado}` : ""}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="texto-suave">Todavía no se detectó una ráfaga en esta prueba.</p>
                )}
              </section>
            </div>
          )}
        </Tabs>
      </div>
    </dialog>
  );
}
