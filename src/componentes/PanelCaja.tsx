import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Printer } from "lucide-react";
import type { DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado } from "./ui/BadgeEstado";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { TablaDatos } from "./ui/TablaDatos";
import { usePerfil } from "../lib/ContextoPerfil";
import { formatearCentavosEs, parsearCentavosEs, parsearEnteroNoNegativo } from "../lib/dinero";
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

/** Panel de Caja y Arqueo por denominaciones de billetes ARS con soporte real de arqueo ciego y Reporte Z. */
export function PanelCaja() {
  const { perfil } = usePerfil();
  const [turno, setTurno] = useState<TurnoCaja | null>(null);
  const [historial, setHistorial] = useState<TurnoCaja[]>([]);
  const [denominaciones, setDenominaciones] = useState<DenominacionEfectivo[]>([]);
  const [conteos, setConteos] = useState<Record<number, number>>({});
  const [conteosBorrador, setConteosBorrador] = useState<Record<number, string>>({});
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  const [fondoTexto, setFondoTexto] = useState("50000");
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
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la información de caja."),
      });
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

  function resolverConteosActuales(): Record<number, number> {
    const next = { ...conteos };
    for (const [clave, crudo] of Object.entries(conteosBorrador)) {
      const valNum = Number(clave);
      const parsed = parsearEnteroNoNegativo(crudo.trim() || "0", 100_000);
      next[valNum] = parsed ?? 0;
    }
    return next;
  }

  function confirmarConteoBillete(valorCentavos: number) {
    const crudo = conteosBorrador[valorCentavos];
    if (crudo === undefined) return;
    const parsed = parsearEnteroNoNegativo(crudo.trim() || "0", 100_000) ?? 0;
    setConteos((prev) => ({ ...prev, [valorCentavos]: parsed }));
    setConteosBorrador((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([clave]) => Number(clave) !== valorCentavos),
      ),
    );
  }

  function solicitarCierreTurno() {
    const consolidados = resolverConteosActuales();
    setConteos(consolidados);
    setConteosBorrador({});
    const det = denominaciones
      .map((d) => ({ valor_centavos: d.valor_centavos, cantidad: consolidados[d.valor_centavos] ?? 0 }))
      .filter((x) => x.cantidad > 0);
    const manualC = contadoManual.trim() ? parsearCentavosEs(contadoManual) : null;
    if (det.length === 0 && contadoManual.trim() && manualC === null) {
      setAviso({ tipo: "err", texto: "El importe contado manual no es válido." });
      return;
    }
    setConfirmarCierre(true);
  }

  async function manejarCerrar() {
    if (procesando) return;
    const consolidados = resolverConteosActuales();
    const det = denominaciones
      .map((d) => ({ valor_centavos: d.valor_centavos, cantidad: consolidados[d.valor_centavos] ?? 0 }))
      .filter((x) => x.cantidad > 0);
    const manualC = contadoManual.trim() ? parsearCentavosEs(contadoManual) : null;
    if (det.length === 0 && contadoManual.trim() && manualC === null) {
      setAviso({ tipo: "err", texto: "El importe contado manual no es válido." });
      setConfirmarCierre(false);
      return;
    }
    setProcesando(true);
    try {
      const res = await cerrarTurno({
        contado_centavos: det.length === 0 ? (manualC ?? totalBilletes) : null,
        denominaciones: det,
        nota_cierre: notaCierre,
      });
      setConfirmarCierre(false);
      setConteos({});
      setConteosBorrador({});
      setContadoManual("");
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

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Caja y Arqueo</h1>
        <p>Control de turno, movimientos auditados y arqueo por billetes ARS (sin doble descuento).</p>
      </div>

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      {!turno ? (
        <section className="card">
          <form onSubmit={(e) => void manejarAbrir(e)} className="acciones-fila">
            <div className="campo">
              <label htmlFor="caja-fondo">Fondo inicial ($)</label>
              <input
                id="caja-fondo"
                type="text"
                inputMode="decimal"
                value={fondoTexto}
                onChange={(e) => setFondoTexto(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primario" disabled={procesando}>
              {procesando ? "Abriendo…" : "Abrir turno de caja"}
            </button>
          </form>
        </section>
      ) : (
        <div className="panel-dos-columnas solo-wide">
          <div className="form-stack">
          {turno.es_turno_dia_anterior && (
            <AvisoEnLinea tono="info">
              Este turno quedó abierto desde una jornada anterior ({turno.abierto_en}). Podés
              cerrarlo para iniciar el arqueo del día de hoy.
            </AvisoEnLinea>
          )}

          <section className="metric-grid" aria-label="Resumen del turno activo">
            <div className="metric-cell">
              <div className="metric-lbl">Fondo inicial</div>
              <div className="metric-val">{formatearCentavosEs(turno.fondo_inicial_centavos)}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Ventas efectivo</div>
              <div className="metric-val">
                {mostrarImporteOculto(turno.totales.ventas_efectivo_centavos)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Egresos / Devoluciones</div>
              <div className="metric-val">
                {mostrarImporteOculto(turno.totales.egresos_centavos)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Esperado en cajón</div>
              <div className="metric-val">{mostrarImporteOculto(turno.esperado_centavos)}</div>
            </div>
          </section>

          <section className="card form-stack" aria-label="Movimientos manuales de caja">
            <h2>Registrar movimiento manual</h2>
            <form onSubmit={(e) => void manejarMovimiento(e)} className="acciones-fila">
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
                placeholder="Concepto"
                aria-label="Concepto del movimiento"
                value={movConcepto}
                onChange={(e) => setMovConcepto(e.target.value)}
                required
              />
              <input
                type="text"
                inputMode="decimal"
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
                { clave: "fecha", titulo: "Fecha", render: (m) => <span className="mono nowrap">{m.fecha}</span> },
                {
                  clave: "tipo",
                  titulo: "Tipo",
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
                  alineacion: "right",
                  render: (m) => (
                    <span className="mono nowrap">
                      {m.monto_centavos === null ? "—" : formatearCentavosEs(m.monto_centavos)}
                    </span>
                  ),
                },
                {
                  clave: "accion",
                  titulo: "Acción",
                  render: (m) =>
                    !m.anulado && ["ingreso", "egreso", "retiro"].includes(m.tipo) ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setMovAAnularId(m.id)}
                      >
                        Anular
                      </button>
                    ) : (
                      <span className="texto-suave">{m.anulado ? "Anulado" : "—"}</span>
                    ),
                },
              ]}
            />
          </section>
          </div>

          <section className="card form-stack" aria-label="Arqueo por billetes ARS">
            <div className="card-head">
              <h2>Arqueo por billetes ARS</h2>
              <span className="chip info mono">
                Total contado: {formatearCentavosEs(totalBilletes)}
              </span>
            </div>
            <div className="modulos-grid arqueo-scroll">
              {denominaciones.map((d) => (
                <label key={d.valor_centavos} className="campo">
                  <span>{d.etiqueta}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={conteosBorrador[d.valor_centavos] ?? String(conteos[d.valor_centavos] ?? 0)}
                    onChange={(e) => {
                      const valor = e.target.value;
                      setConteosBorrador((prev) => ({ ...prev, [d.valor_centavos]: valor }));
                      const parsed = parsearEnteroNoNegativo(valor.trim() || "0", 100_000);
                      if (parsed !== null) {
                        setConteos((prev) => ({ ...prev, [d.valor_centavos]: parsed }));
                      }
                    }}
                    onBlur={() => confirmarConteoBillete(d.valor_centavos)}
                  />
                </label>
              ))}
            </div>
            <div className="form-grid">
              <div className="campo">
                <label htmlFor="caja-manual">Contado manual (opcional)</label>
                <input
                  id="caja-manual"
                  type="text"
                  inputMode="decimal"
                  placeholder="Si no contás billetes"
                  value={contadoManual}
                  onChange={(e) => setContadoManual(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="caja-nota">Nota de cierre</label>
                <input
                  id="caja-nota"
                  type="text"
                  placeholder="Observaciones del arqueo"
                  value={notaCierre}
                  onChange={(e) => setNotaCierre(e.target.value)}
                  style={{ minWidth: 0 }}
                />
              </div>
            </div>
            <div className="acciones-fila">
              <button
                type="button"
                className="btn"
                onClick={() => setReporteZ(turnoAReporteZ(turno, perfil))}
              >
                <Printer size={15} aria-hidden="true" />
                <span>Ver Reporte Z</span>
              </button>
              <button
                type="button"
                className="btn btn-primario"
                disabled={procesando}
                onClick={solicitarCierreTurno}
              >
                Cerrar turno y generar Reporte Z
              </button>
            </div>
          </section>
        </div>
      )}

      <section className="card" aria-label="Historial de turnos">
        <h2>Últimos turnos ({historial.length})</h2>
        <TablaDatos
          ariaLabel="Historial de turnos"
          filas={historial}
          obtenerClave={(h) => h.id}
          vacio="Sin turnos anteriores."
          columnas={[
            { clave: "id", titulo: "#", render: (h) => <span className="mono nowrap">#{h.id}</span> },
            {
              clave: "apertura",
              titulo: "Apertura",
              render: (h) => <span className="mono nowrap">{h.abierto_en}</span>,
            },
            {
              clave: "cierre",
              titulo: "Cierre",
              render: (h) => <span className="mono nowrap">{h.cerrado_en ?? "Abierto"}</span>,
            },
            {
              clave: "esperado",
              titulo: "Esperado",
              alineacion: "right",
              render: (h) => (
                <span className="mono nowrap">
                  {h.esperado_centavos === null ? "—" : formatearCentavosEs(h.esperado_centavos)}
                </span>
              ),
            },
            {
              clave: "contado",
              titulo: "Contado",
              alineacion: "right",
              render: (h) => <span className="mono nowrap">{formatearCentavosEs(h.contado_centavos)}</span>,
            },
            {
              clave: "dif",
              titulo: "Diferencia",
              alineacion: "right",
              render: (h) => (
                <span
                  className="mono nowrap"
                  style={
                    h.diferencia_centavos === null
                      ? undefined
                      : h.diferencia_centavos < 0
                        ? { color: "var(--err-text)", fontWeight: 600 }
                        : h.diferencia_centavos > 0
                          ? { color: "var(--warn-text)", fontWeight: 600 }
                          : { color: "var(--ok-text)", fontWeight: 600 }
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
              titulo: "Reporte Z",
              render: (h) => (
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Ver Reporte Z del turno #${h.id}`}
                  onClick={() => setReporteZ(turnoAReporteZ(h, perfil))}
                >
                  <Printer size={14} aria-hidden="true" />
                  <span>Reporte Z</span>
                </button>
              ),
            },
          ]}
        />
      </section>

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
        titulo={turno ? `Cerrar turno #${turno.id} y emitir Reporte Z` : "Cerrar turno"}
        descripcion={`Se cerrará la caja declarando ${formatearCentavosEs(
          denominaciones.some((d) => (conteos[d.valor_centavos] ?? 0) > 0)
            ? totalBilletes
            : (contadoManual.trim() ? (parsearCentavosEs(contadoManual) ?? totalBilletes) : totalBilletes),
        )} y se generará el Reporte Z definitivo.`}
        etiquetaConfirmar="Confirmar cierre"
        procesando={procesando}
        onConfirmar={() => void manejarCerrar()}
        onCancelar={() => setConfirmarCierre(false)}
      />

      <DialogoConfirmacion
        abierto={movAAnularId !== null}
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
