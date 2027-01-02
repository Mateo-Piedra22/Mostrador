import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { History, Printer, Wallet } from "lucide-react";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { KpiStrip, type KpiItem } from "./ui/KpiStrip";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "./ui/Tabs";
import { usePerfil } from "../lib/ContextoPerfil";
import {
  formatearCentavosEs,
  formatearCentavosParaInput,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
} from "../lib/dinero";
import { etiquetaMovimientoCaja } from "../lib/etiquetas";
import { turnoAReporteZ } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados } from "../lib/navegacion";
import { imprimirReporteZ } from "../lib/reportes_impresion";
import { enEntornoTauri } from "../lib/tauri";
import {
  abrirTurno,
  anularMovimientoCaja,
  cerrarTurno,
  listarDenominacionesEfectivo,
  listarTurnos,
  obtenerTurnoActivo,
  registrarMovimientoCaja,
  type DenominacionEfectivo,
  type TurnoCaja,
} from "../lib/transacciones";

function mostrarImporteOculto(monto: number | null): string {
  return monto === null ? "Oculto (arqueo ciego)" : formatearCentavosEs(monto);
}

type TabCaja = "actual" | "historial";

/** Panel de Caja y Arqueo por denominaciones de billetes ARS con soporte real de arqueo ciego y Reporte Z. */
export function PanelCaja() {
  const { perfil } = usePerfil();
  const [tab, setTab] = useState<TabCaja>("actual");
  const [cargando, setCargando] = useState(true);
  const [turno, setTurno] = useState<TurnoCaja | null>(null);
  const [historial, setHistorial] = useState<TurnoCaja[]>([]);
  const [denominaciones, setDenominaciones] = useState<DenominacionEfectivo[]>([]);
  const [conteos, setConteos] = useState<Record<number, number>>({});
  const [conteosBorrador, setConteosBorrador] = useState<Record<number, string>>({});
  const [modoArqueo, setModoArqueo] = useState<"billetes" | "manual">("billetes");
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  const [fondoTexto, setFondoTexto] = useState("");
  const fondoEditadoRef = useRef(false);
  const [movTipo, setMovTipo] = useState<"ingreso" | "egreso" | "retiro">("egreso");
  const [movConcepto, setMovConcepto] = useState("");
  const [movMonto, setMovMonto] = useState("");
  const [notaCierre, setNotaCierre] = useState("");
  const [contadoManual, setContadoManual] = useState("");
  const [movAAnularId, setMovAAnularId] = useState<number | null>(null);
  const [reporteZ, setReporteZ] = useState<DatosComprobante | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [t, hs, ds] = await Promise.all([
        obtenerTurnoActivo(),
        listarTurnos(),
        listarDenominacionesEfectivo(),
      ]);
      setTurno(t);
      setHistorial(hs);
      setDenominaciones(ds);
      if (!t && !fondoEditadoRef.current) {
        const ultimoCerrado = hs.find((h) => !h.abierto && h.cerrado_en);
        if (ultimoCerrado && ultimoCerrado.contado_centavos > 0) {
          setFondoTexto(formatearCentavosParaInput(ultimoCerrado.contado_centavos));
        }
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la información de caja."),
      });
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const totalBilletes = useMemo(
    () =>
      denominaciones.reduce(
        (acc, d) => acc + d.valor_centavos * (conteos[d.valor_centavos] ?? 0),
        0,
      ),
    [denominaciones, conteos],
  );

  const contadoManualCentavos = useMemo(() => {
    const limpio = contadoManual.trim();
    if (!limpio) return null;
    return parsearCentavosEs(limpio);
  }, [contadoManual]);

  const totalContadoArqueo =
    modoArqueo === "billetes"
      ? totalBilletes
      : contadoManual.trim() === ""
        ? 0
        : contadoManualCentavos;

  const diferenciaVivo =
    turno !== null && turno.esperado_centavos !== null && totalContadoArqueo !== null
      ? totalContadoArqueo - turno.esperado_centavos
      : null;

  async function manejarAbrir(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "La apertura de turno requiere la aplicación de escritorio." });
      return;
    }
    const fondo = parsearCentavosEs(fondoTexto);
    if (fondo === null) {
      setAviso({ tipo: "err", texto: "Fondo inicial inválido." });
      return;
    }
    setProcesando(true);
    try {
      const res = await abrirTurno(fondo, "Apertura de turno");
      setTurno(res);
      fondoEditadoRef.current = false;
      emitirDatosActualizados();
      await cargar();
      setAviso({ tipo: "ok", texto: `Turno #${res.id} abierto.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo abrir el turno de caja."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarMovimiento(ev: FormEvent) {
    ev.preventDefault();
    if (procesando) return;
    const monto = parsearCentavosEs(movMonto);
    if (!monto || monto <= 0) {
      setAviso({ tipo: "err", texto: "Ingresá un monto positivo válido." });
      return;
    }
    setProcesando(true);
    try {
      const res = await registrarMovimientoCaja(movTipo, movConcepto, monto);
      setTurno(res);
      setMovConcepto("");
      setMovMonto("");
      emitirDatosActualizados();
      setAviso({ tipo: "ok", texto: "Movimiento registrado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar el movimiento."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function confirmarAnularMovimiento() {
    if (movAAnularId === null || procesando) return;
    setProcesando(true);
    try {
      const res = await anularMovimientoCaja(movAAnularId);
      setTurno(res);
      setMovAAnularId(null);
      emitirDatosActualizados();
      setAviso({ tipo: "ok", texto: "Movimiento anulado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo anular el movimiento."),
      });
    } finally {
      setProcesando(false);
    }
  }

  function resolverConteosActuales(): {
    conteos: Record<number, number>;
    errores: string[];
  } {
    const next = { ...conteos };
    const errores: string[] = [];
    for (const [clave, crudo] of Object.entries(conteosBorrador)) {
      const valNum = Number(clave);
      const limpio = crudo.trim();
      const parsed = parsearEnteroNoNegativo(limpio || "0", 100_000);
      if (parsed === null) {
        const denom = denominaciones.find((d) => d.valor_centavos === valNum);
        errores.push(denom ? denom.etiqueta : clave);
        continue;
      }
      next[valNum] = parsed;
    }
    return { conteos: next, errores };
  }

  function confirmarConteoBillete(valorCentavos: number) {
    const crudo = conteosBorrador[valorCentavos];
    if (crudo === undefined) return;
    const parsed = parsearEnteroNoNegativo(crudo.trim() || "0", 100_000);
    if (parsed === null) {
      const denom = denominaciones.find((d) => d.valor_centavos === valorCentavos);
      setAviso({
        tipo: "err",
        texto: `Cantidad inválida en ${denom ? denom.etiqueta : "billetes"} (ingresá un entero entre 0 y 100.000).`,
      });
      return;
    }
    setConteos((prev) => ({ ...prev, [valorCentavos]: parsed }));
    setConteosBorrador((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([clave]) => Number(clave) !== valorCentavos),
      ),
    );
  }

  function cambiarModoArqueo(siguiente: "billetes" | "manual") {
    if (siguiente === modoArqueo) return;
    setModoArqueo(siguiente);
    if (siguiente === "manual") {
      setConteos({});
      setConteosBorrador({});
    } else {
      setContadoManual("");
    }
  }

  function solicitarCierreTurno() {
    if (modoArqueo === "manual") {
      if (!contadoManual.trim()) {
        setAviso({ tipo: "err", texto: "Ingresá el importe contado manual para cerrar el turno." });
        return;
      }
      if (contadoManualCentavos === null) {
        setAviso({ tipo: "err", texto: "El importe contado manual no es válido." });
        return;
      }
      setConfirmarCierre(true);
      return;
    }
    const { conteos: consolidados, errores } = resolverConteosActuales();
    if (errores.length > 0) {
      setAviso({
        tipo: "err",
        texto: `Revisá las cantidades inválidas de billetes (${errores.join(", ")}) antes de cerrar el turno.`,
      });
      return;
    }
    setConteos(consolidados);
    setConteosBorrador({});
    setConfirmarCierre(true);
  }

  async function manejarCerrar() {
    if (procesando) return;
    let contadoDirecto: number | null = null;
    let det: Array<{ valor_centavos: number; cantidad: number }> = [];
    if (modoArqueo === "manual") {
      if (!contadoManual.trim() || contadoManualCentavos === null) {
        setAviso({ tipo: "err", texto: "El importe contado manual no es válido." });
        setConfirmarCierre(false);
        return;
      }
      contadoDirecto = contadoManualCentavos;
    } else {
      const { conteos: consolidados, errores } = resolverConteosActuales();
      if (errores.length > 0) {
        setAviso({
          tipo: "err",
          texto: `Revisá las cantidades inválidas de billetes (${errores.join(", ")}) antes de cerrar el turno.`,
        });
        setConfirmarCierre(false);
        return;
      }
      det = denominaciones
        .map((d) => ({ valor_centavos: d.valor_centavos, cantidad: consolidados[d.valor_centavos] ?? 0 }))
        .filter((x) => x.cantidad > 0);
      if (det.length === 0) {
        contadoDirecto = 0;
      }
    }
    setProcesando(true);
    try {
      const res = await cerrarTurno({
        contado_centavos: contadoDirecto,
        denominaciones: det,
        nota_cierre: notaCierre,
      });
      setConfirmarCierre(false);
      setConteos({});
      setConteosBorrador({});
      setContadoManual("");
      setModoArqueo("billetes");
      setNotaCierre("");
      setReporteZ(turnoAReporteZ(res, perfil));
      emitirDatosActualizados();
      await cargar();
      setAviso({
        tipo: "ok",
        texto: `Turno #${res.id} cerrado. Contado: ${formatearCentavosEs(res.contado_centavos)}.`,
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cerrar el turno de caja."),
      });
    } finally {
      setProcesando(false);
    }
  }

  const kpisCaja = useMemo<KpiItem[]>(() => {
    if (!turno) return [];
    return [
      {
        clave: "fondo",
        etiqueta: "Fondo inicial",
        valor: formatearCentavosEs(turno.fondo_inicial_centavos),
      },
      {
        clave: "efectivo",
        etiqueta: "Ventas efectivo",
        valor: mostrarImporteOculto(turno.totales.ventas_efectivo_centavos),
        tono: "ok",
      },
      {
        clave: "egresos",
        etiqueta: "Egresos / Devoluciones",
        valor: mostrarImporteOculto(turno.totales.egresos_centavos),
        tono: "warn",
      },
      {
        clave: "esperado",
        etiqueta: "Esperado en cajón",
        valor: mostrarImporteOculto(turno.esperado_centavos),
        tono: "info",
      },
    ];
  }, [turno]);

  const baseIdTabs = "caja-seccion";

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Caja y Arqueo"
        subtitulo="Control de turno, movimientos auditados y arqueo por billetes ARS (sin doble descuento)."
        badges={
          cargando ? undefined : (
            <BadgeEstado tono={turno ? "ok" : "neutro"}>
              {turno ? `Turno #${turno.id} abierto` : "Caja cerrada"}
            </BadgeEstado>
          )
        }
      />

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      {!cargando && turno && (
        <KpiStrip items={kpisCaja} etiqueta="Resumen del turno activo" />
      )}

      <Tabs<TabCaja>
        baseId={baseIdTabs}
        conPanel
        ariaLabel="Secciones de caja y arqueo"
        activa={tab}
        onChange={setTab}
        tabs={[
          {
            id: "actual",
            etiqueta: "Turno actual",
            icono: <Wallet size={14} aria-hidden="true" />,
          },
          {
            id: "historial",
            etiqueta: `Historial de turnos (${historial.length})`,
            icono: <History size={14} aria-hidden="true" />,
          },
        ]}
      />

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "actual")}
        labelledBy={obtenerIdTab(baseIdTabs, "actual")}
        oculto={tab !== "actual"}
      >
        {cargando ? (
          <SeccionCard titulo="Cargando turno de caja">
            <Skeleton filas={6} />
          </SeccionCard>
        ) : !turno ? (
          <SeccionCard
            titulo="Abrir turno de caja"
            subtitulo="Ingresá el fondo inicial en efectivo disponible en el cajón."
          >
            <form onSubmit={(e) => void manejarAbrir(e)} className="toolbar-inline">
              <div className="campo">
                <label htmlFor="caja-fondo">Fondo inicial ($)</label>
                <input
                  id="caja-fondo"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  placeholder="0,00"
                  value={fondoTexto}
                  onChange={(e) => {
                    fondoEditadoRef.current = true;
                    setFondoTexto(e.target.value);
                  }}
                />
              </div>
              <button type="submit" className="btn btn-primario" disabled={procesando}>
                {procesando ? "Abriendo…" : "Abrir turno de caja"}
              </button>
            </form>
          </SeccionCard>
        ) : (
          <div className="form-stack">
            {turno.es_turno_dia_anterior && (
              <AvisoEnLinea tono="info">
                Este turno quedó abierto desde una jornada anterior ({turno.abierto_en}). Podés
                cerrarlo para iniciar el arqueo del día de hoy.
              </AvisoEnLinea>
            )}

            <div className="grid-12">
              <div className="col-span-7">
                <SeccionCard
                  titulo="Movimientos del turno"
                  subtitulo="Registrá ingresos, egresos o retiros manuales con trazabilidad."
                >
                  <form onSubmit={(e) => void manejarMovimiento(e)} className="toolbar-inline">
                    <select
                      aria-label="Tipo de movimiento"
                      value={movTipo}
                      onChange={(e) => setMovTipo(e.target.value as "ingreso" | "egreso" | "retiro")}
                    >
                      <option value="ingreso">Ingreso</option>
                      <option value="egreso">Egreso / Gasto</option>
                      <option value="retiro">Retiro</option>
                    </select>
                    <input
                      type="text"
                      className="campo-grow"
                      placeholder="Concepto"
                      aria-label="Concepto del movimiento"
                      value={movConcepto}
                      onChange={(e) => setMovConcepto(e.target.value)}
                      required
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className="mono"
                      placeholder="Monto $"
                      aria-label="Monto del movimiento"
                      value={movMonto}
                      onChange={(e) => setMovMonto(e.target.value)}
                      required
                    />
                    <button type="submit" className="btn btn-sm btn-primario" disabled={procesando}>
                      Registrar
                    </button>
                  </form>

                  <TablaDatos
                    ariaLabel="Movimientos del turno"
                    filas={turno.movimientos}
                    obtenerClave={(m) => m.id}
                    vacio="Sin movimientos en este turno."
                    columnas={[
                      {
                        clave: "fecha",
                        titulo: "Fecha",
                        tipo: "codigo",
                        nowrap: true,
                        render: (m) => m.fecha,
                      },
                      {
                        clave: "tipo",
                        titulo: "Tipo",
                        tipo: "estado",
                        render: (m) => (
                          <BadgeEstado
                            tono={
                              m.tipo === "ingreso" || m.tipo === "cobro_fiado"
                                ? "ok"
                                : m.tipo === "egreso" || m.tipo === "retiro" || m.tipo === "devolucion"
                                  ? "err"
                                  : "info"
                            }
                          >
                            {etiquetaMovimientoCaja(m.tipo)}
                          </BadgeEstado>
                        ),
                      },
                      { clave: "concepto", titulo: "Concepto", render: (m) => m.concepto },
                      {
                        clave: "monto",
                        titulo: "Monto",
                        tipo: "numero",
                        render: (m) =>
                          m.monto_centavos === null ? "—" : formatearCentavosEs(m.monto_centavos),
                      },
                      {
                        clave: "accion",
                        titulo: "Acción",
                        tipo: "acciones",
                        render: (m) =>
                          !m.anulado && ["ingreso", "egreso", "retiro"].includes(m.tipo) ? (
                            <div className="acciones-fila">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setMovAAnularId(m.id)}
                              >
                                Anular
                              </button>
                            </div>
                          ) : (
                            <span className="texto-suave">{m.anulado ? "Anulado" : "—"}</span>
                          ),
                      },
                    ]}
                  />
                </SeccionCard>
              </div>

              <div className="col-span-5 sticky-aside">
                <SeccionCard
                  titulo="Arqueo de caja"
                  acciones={
                    <BadgeEstado tono="info">
                      <span className="mono">
                        {totalContadoArqueo === null
                          ? "Inválido"
                          : formatearCentavosEs(totalContadoArqueo)}
                      </span>
                    </BadgeEstado>
                  }
                >
                  <SegmentedControl
                    ariaLabel="Modo de arqueo de caja"
                    valor={modoArqueo}
                    onChange={cambiarModoArqueo}
                    opciones={[
                      { valor: "billetes", etiqueta: "Por billetes" },
                      { valor: "manual", etiqueta: "Importe manual" },
                    ]}
                  />
                  {modoArqueo === "billetes" ? (
                    <div className="arqueo-grid-2 arqueo-scroll">
                      {denominaciones.map((d) => {
                        const cantActual = conteos[d.valor_centavos] ?? 0;
                        const subtotalBillete = d.valor_centavos * cantActual;
                        return (
                          <label key={d.valor_centavos} className="campo">
                            <span className="drawer-acciones-split">
                              <span>{d.etiqueta}</span>
                              <small className="texto-suave mono">
                                {formatearCentavosEs(subtotalBillete)}
                              </small>
                            </span>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="mono"
                              aria-label={`Cantidad de billetes ${d.etiqueta}`}
                              value={
                                conteosBorrador[d.valor_centavos] ?? String(cantActual)
                              }
                              onChange={(e) => {
                                const valor = e.target.value;
                                setConteosBorrador((prev) => ({
                                  ...prev,
                                  [d.valor_centavos]: valor,
                                }));
                                const parsed = parsearEnteroNoNegativo(valor.trim() || "0", 100_000);
                                if (parsed !== null) {
                                  setConteos((prev) => ({ ...prev, [d.valor_centavos]: parsed }));
                                }
                              }}
                              onBlur={() => confirmarConteoBillete(d.valor_centavos)}
                            />
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="campo">
                      <label htmlFor="caja-manual">Contado manual ($)</label>
                      <input
                        id="caja-manual"
                        type="text"
                        inputMode="decimal"
                        className="mono"
                        placeholder="0,00"
                        value={contadoManual}
                        onChange={(e) => setContadoManual(e.target.value)}
                      />
                      <small className="texto-suave">
                        Al usar importe manual no se mezclan cantidades por billete.
                      </small>
                    </div>
                  )}
                  <div className="campo">
                    <label htmlFor="caja-nota">Nota de cierre</label>
                    <input
                      id="caja-nota"
                      type="text"
                      placeholder="Observaciones del arqueo"
                      value={notaCierre}
                      onChange={(e) => setNotaCierre(e.target.value)}
                    />
                  </div>
                  <div className="arqueo-total-sticky">
                    <div className="resumen-totales-fila">
                      <span className="texto-suave">
                        Total contado ({modoArqueo === "billetes" ? "billetes" : "manual"})
                      </span>
                      <strong className="mono">
                        {totalContadoArqueo === null
                          ? "—"
                          : formatearCentavosEs(totalContadoArqueo)}
                      </strong>
                    </div>
                    <div className="resumen-totales-fila">
                      <span className="texto-suave">Diferencia en vivo</span>
                      {turno.esperado_centavos === null ? (
                        <span className="texto-suave">Oculto (arqueo ciego)</span>
                      ) : diferenciaVivo === null ? (
                        <span className="texto-suave">—</span>
                      ) : (
                        <strong
                          className={`mono ${
                            diferenciaVivo < 0
                              ? "texto-peligro"
                              : diferenciaVivo > 0
                                ? "texto-aviso"
                                : "texto-ok"
                          }`}
                        >
                          {diferenciaVivo === 0
                            ? "Exacto ($0,00)"
                            : `${diferenciaVivo < 0 ? "Faltante" : "Sobrante"} ${formatearCentavosEs(diferenciaVivo)}`}
                        </strong>
                      )}
                    </div>
                    <div className="drawer-acciones-split">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setReporteZ(turnoAReporteZ(turno, perfil))}
                      >
                        <Printer size={15} aria-hidden="true" />
                        <span>Ver Reporte Z</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-primario btn-sm"
                        disabled={procesando}
                        onClick={solicitarCierreTurno}
                      >
                        Cerrar turno y generar Reporte Z
                      </button>
                    </div>
                  </div>
                </SeccionCard>
              </div>
            </div>
          </div>
        )}
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "historial")}
        labelledBy={obtenerIdTab(baseIdTabs, "historial")}
        oculto={tab !== "historial"}
      >
        <SeccionCard
          titulo={`Últimos turnos (${historial.length})`}
          subtitulo="Consultá cierres anteriores, diferencias de arqueo y Reportes Z."
        >
          {cargando ? (
            <Skeleton filas={5} />
          ) : (
            <TablaDatos
              ariaLabel="Historial de turnos"
              filas={historial}
              obtenerClave={(h) => h.id}
              vacio="Sin turnos anteriores."
              columnas={[
                { clave: "id", titulo: "#", tipo: "codigo", nowrap: true, render: (h) => `#${h.id}` },
                {
                  clave: "estado",
                  titulo: "Estado",
                  tipo: "estado",
                  render: (h) => (
                    <BadgeEstado tono={h.abierto ? "info" : "ok"}>
                      {h.abierto ? "Abierto" : "Cerrado"}
                    </BadgeEstado>
                  ),
                },
                {
                  clave: "apertura",
                  titulo: "Apertura",
                  tipo: "codigo",
                  nowrap: true,
                  render: (h) => h.abierto_en,
                },
                {
                  clave: "cierre",
                  titulo: "Cierre",
                  tipo: "codigo",
                  nowrap: true,
                  ocultarEnMovil: true,
                  render: (h) => h.cerrado_en ?? "—",
                },
                {
                  clave: "esperado",
                  titulo: "Esperado",
                  tipo: "numero",
                  ocultarEnMovil: true,
                  render: (h) =>
                    h.esperado_centavos === null ? "—" : formatearCentavosEs(h.esperado_centavos),
                },
                {
                  clave: "contado",
                  titulo: "Contado",
                  tipo: "numero",
                  render: (h) => formatearCentavosEs(h.contado_centavos),
                },
                {
                  clave: "dif",
                  titulo: "Diferencia",
                  tipo: "numero",
                  render: (h) => (
                    <span
                      className={
                        h.diferencia_centavos === null
                          ? undefined
                          : h.diferencia_centavos < 0
                            ? "texto-peligro"
                            : h.diferencia_centavos > 0
                              ? "texto-aviso"
                              : "texto-ok"
                      }
                    >
                      {h.diferencia_centavos === null
                        ? "—"
                        : formatearCentavosEs(h.diferencia_centavos)}
                    </span>
                  ),
                },
                {
                  clave: "reporte",
                  titulo: "Acción",
                  tipo: "acciones",
                  render: (h) => (
                    <div className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Ver Reporte Z del turno #${h.id}`}
                        onClick={() => setReporteZ(turnoAReporteZ(h, perfil))}
                      >
                        <Printer size={14} aria-hidden="true" />
                        <span>Reporte Z</span>
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </SeccionCard>
      </TabPanel>

      <ModalComprobante
        abierto={reporteZ !== null}
        datos={reporteZ}
        anchoInicial={perfil.ancho_ticket === "a4" ? "a4" : perfil.ancho_ticket}
        titulo={reporteZ ? `Reporte Z · Turno #${reporteZ.id}` : "Reporte Z"}
        onCerrar={() => setReporteZ(null)}
        onImprimirDirecto={
          enEntornoTauri() && reporteZ
            ? () => imprimirReporteZ(reporteZ.id)
            : undefined
        }
      />

      <DialogoConfirmacion
        abierto={confirmarCierre}
        peligroso={false}
        titulo={turno ? `Cerrar turno #${turno.id} y emitir Reporte Z` : "Cerrar turno"}
        descripcion={`Se cerrará la caja declarando ${formatearCentavosEs(totalContadoArqueo ?? 0)}${
          diferenciaVivo !== null
            ? ` (diferencia: ${diferenciaVivo === 0 ? "exacto" : formatearCentavosEs(diferenciaVivo)})`
            : ""
        } usando ${modoArqueo === "billetes" ? "conteo por billetes" : "importe manual"} y se generará el Reporte Z definitivo.`}
        etiquetaConfirmar="Confirmar cierre"
        procesando={procesando}
        onConfirmar={() => void manejarCerrar()}
        onCancelar={() => setConfirmarCierre(false)}
      />

      <DialogoConfirmacion
        abierto={movAAnularId !== null}
        peligroso
        titulo="Anular movimiento de caja"
        descripcion="Se registrará un contra-asiento que revertirá el impacto en el efectivo esperado del turno."
        etiquetaConfirmar="Anular movimiento"
        procesando={procesando}
        onConfirmar={() => void confirmarAnularMovimiento()}
        onCancelar={() => setMovAAnularId(null)}
      />
    </div>
  );
}
