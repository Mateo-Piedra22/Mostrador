import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { formatearCentavosEs, parsearCentavosEs } from "../lib/dinero";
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

/** Panel de Caja y Arqueo por denominaciones de billetes ARS con soporte de arqueo ciego. */
export function PanelCaja() {
  const [turno, setTurno] = useState<TurnoCaja | null>(null);
  const [historial, setHistorial] = useState<TurnoCaja[]>([]);
  const [denominaciones, setDenominaciones] = useState<DenominacionEfectivo[]>([]);
  const [conteos, setConteos] = useState<Record<number, number>>({});
  const [fondoTexto, setFondoTexto] = useState("50000");
  const [movTipo, setMovTipo] = useState<"ingreso" | "egreso" | "retiro">("egreso");
  const [movConcepto, setMovConcepto] = useState("");
  const [movMonto, setMovMonto] = useState("");
  const [notaCierre, setNotaCierre] = useState("");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    const [t, hs, ds] = await Promise.all([
      obtenerTurnoActivo(),
      listarTurnos(),
      listarDenominacionesEfectivo(),
    ]);
    setTurno(t);
    setHistorial(hs);
    setDenominaciones(ds);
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
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "La apertura de turno requiere la aplicación de escritorio." });
      return;
    }
    const fondo = parsearCentavosEs(fondoTexto);
    if (fondo === null) {
      setAviso({ tipo: "err", texto: "Fondo inicial inválido." });
      return;
    }
    const res = await abrirTurno(fondo, "Apertura de turno");
    setTurno(res);
    await cargar();
    setAviso({ tipo: "ok", texto: `Turno #${res.id} abierto.` });
  }

  async function manejarMovimiento(ev: FormEvent) {
    ev.preventDefault();
    const monto = parsearCentavosEs(movMonto);
    if (!monto || monto <= 0) {
      setAviso({ tipo: "err", texto: "Ingresá un monto positivo válido." });
      return;
    }
    const res = await registrarMovimientoCaja(movTipo, movConcepto, monto);
    setTurno(res);
    setMovConcepto("");
    setMovMonto("");
    setAviso({ tipo: "ok", texto: "Movimiento registrado." });
  }

  async function manejarCerrar() {
    const det = denominaciones
      .map((d) => ({ valor_centavos: d.valor_centavos, cantidad: conteos[d.valor_centavos] ?? 0 }))
      .filter((x) => x.cantidad > 0);
    const res = await cerrarTurno({
      contado_centavos: det.length === 0 ? totalBilletes : null,
      denominaciones: det,
      nota_cierre: notaCierre,
    });
    setConteos({});
    setNotaCierre("");
    await cargar();
    setAviso({
      tipo: "ok",
      texto: `Turno #${res.id} cerrado. Contado: ${formatearCentavosEs(res.contado_centavos)}.`,
    });
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Caja y Arqueo</h1>
        <p>Control de turno, movimientos auditados y arqueo por billetes ARS (sin doble descuento).</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      {!turno ? (
        <section className="card">
          <form onSubmit={(e) => void manejarAbrir(e)} className="acciones-fila">
            <div className="campo">
              <label htmlFor="caja-fondo">Fondo inicial ($)</label>
              <input
                id="caja-fondo"
                type="text"
                value={fondoTexto}
                onChange={(e) => setFondoTexto(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primario">
              Abrir turno de caja
            </button>
          </form>
        </section>
      ) : (
        <>
          <section className="metric-grid" aria-label="Resumen del turno activo">
            <div className="metric-cell">
              <div className="metric-lbl">Fondo inicial</div>
              <div className="metric-val">{formatearCentavosEs(turno.fondo_inicial_centavos)}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Ventas efectivo</div>
              <div className="metric-val">
                {formatearCentavosEs(turno.totales.ventas_efectivo_centavos)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Egresos / Devoluciones</div>
              <div className="metric-val">{formatearCentavosEs(turno.totales.egresos_centavos)}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-lbl">Esperado en cajón</div>
              <div className="metric-val">
                {turno.esperado_centavos === null
                  ? "Oculto (arqueo ciego)"
                  : formatearCentavosEs(turno.esperado_centavos)}
              </div>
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
                value={movConcepto}
                onChange={(e) => setMovConcepto(e.target.value)}
                required
              />
              <input
                type="text"
                placeholder="Monto $"
                value={movMonto}
                onChange={(e) => setMovMonto(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-sm btn-primario">
                Registrar
              </button>
            </form>

            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th>Concepto</th>
                    <th>Monto</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {turno.movimientos.map((m) => (
                    <tr key={m.id}>
                      <td className="mono">{m.fecha}</td>
                      <td>{m.tipo}</td>
                      <td>{m.concepto}</td>
                      <td className="mono">{formatearCentavosEs(m.monto_centavos)}</td>
                      <td>
                        {!m.anulado && ["ingreso", "egreso", "retiro"].includes(m.tipo) ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void anularMovimientoCaja(m.id).then(setTurno)}
                          >
                            Anular
                          </button>
                        ) : (
                          <span className="texto-suave">{m.anulado ? "Anulado" : "—"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card form-stack" aria-label="Arqueo por billetes ARS">
            <div className="card-head">
              <h2>Arqueo por billetes ARS</h2>
              <span className="chip info mono">
                Total contado: {formatearCentavosEs(totalBilletes)}
              </span>
            </div>
            <div className="modulos-grid">
              {denominaciones.map((d) => (
                <label key={d.valor_centavos} className="campo">
                  <span>{d.etiqueta}</span>
                  <input
                    type="number"
                    min={0}
                    value={conteos[d.valor_centavos] ?? 0}
                    onChange={(e) =>
                      setConteos((prev) => ({
                        ...prev,
                        [d.valor_centavos]: Math.max(0, Number(e.target.value)),
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            <div className="acciones-fila">
              <input
                type="text"
                placeholder="Nota de cierre"
                value={notaCierre}
                onChange={(e) => setNotaCierre(e.target.value)}
                style={{ flex: 1, minWidth: 200 }}
              />
              <button type="button" className="btn btn-primario" onClick={() => void manejarCerrar()}>
                Cerrar turno y generar Reporte Z
              </button>
            </div>
          </section>
        </>
      )}

      <section className="card" aria-label="Historial de turnos">
        <h2>Últimos turnos ({historial.length})</h2>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Apertura</th>
                <th>Cierre</th>
                <th>Esperado</th>
                <th>Contado</th>
                <th>Diferencia</th>
              </tr>
            </thead>
            <tbody>
              {historial.map((h) => (
                <tr key={h.id}>
                  <td className="mono">#{h.id}</td>
                  <td className="mono">{h.abierto_en}</td>
                  <td className="mono">{h.cerrado_en ?? "Abierto"}</td>
                  <td className="mono">
                    {h.esperado_centavos === null ? "—" : formatearCentavosEs(h.esperado_centavos)}
                  </td>
                  <td className="mono">{formatearCentavosEs(h.contado_centavos)}</td>
                  <td className="mono">
                    {h.diferencia_centavos === null
                      ? "—"
                      : formatearCentavosEs(h.diferencia_centavos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
