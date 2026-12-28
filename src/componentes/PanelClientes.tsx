import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatearCentavosEs, parsearCentavosEs } from "../lib/dinero";
import {
  anularPagoCliente,
  guardarCliente,
  listarClientes,
  listarMediosPago,
  obtenerLibroCliente,
  registrarPagoCliente,
  type ClienteResumen,
  type LibroCliente,
  type MedioPago,
} from "../lib/transacciones";

/** Panel de clientes con cuenta corriente bidireccional (deuda y señas/saldo a favor). */
export function PanelClientes() {
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [libro, setLibro] = useState<LibroCliente | null>(null);
  const [nombre, setNombre] = useState("");
  const [documento, setDocumento] = useState("");
  const [telefono, setTelefono] = useState("");
  const [limiteTexto, setLimiteTexto] = useState("0");
  const [pagoMonto, setPagoMonto] = useState("");
  const [pagoTipo, setPagoTipo] = useState<"cobro" | "sena">("cobro");
  const [pagoMedio, setPagoMedio] = useState("efectivo");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    const [cs, mps] = await Promise.all([listarClientes(), listarMediosPago(true)]);
    setClientes(cs);
    setMedios(mps.filter((m) => !m.requiere_cliente));
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarCrear(ev: FormEvent) {
    ev.preventDefault();
    try {
      const limite = parsearCentavosEs(limiteTexto || "0") ?? 0;
      await guardarCliente({
        id: null,
        nombre,
        documento,
        condicion_iva: "consumidor_final",
        telefono,
        email: "",
        direccion: "",
        nota: "",
        limite_centavos: limite,
      });
      setNombre("");
      setDocumento("");
      setTelefono("");
      await cargar();
      setAviso({ tipo: "ok", texto: "Cliente registrado." });
    } catch (err) {
      const msg =
        err && typeof err === "object" && "mensaje" in err
          ? String((err as { mensaje: unknown }).mensaje)
          : "No se pudo guardar el cliente.";
      setAviso({ tipo: "err", texto: msg });
    }
  }

  async function manejarPago(ev: FormEvent) {
    ev.preventDefault();
    if (!libro) return;
    const monto = parsearCentavosEs(pagoMonto);
    if (!monto || monto <= 0) {
      setAviso({ tipo: "err", texto: "Ingresá un monto válido mayor a cero." });
      return;
    }
    const actualizado = await registrarPagoCliente({
      cliente_id: libro.cliente.id,
      monto_centavos: monto,
      medio_pago_codigo: pagoMedio,
      tipo: pagoTipo,
      nota: "",
    });
    setLibro(actualizado);
    setPagoMonto("");
    await cargar();
    setAviso({ tipo: "ok", texto: "Movimiento registrado en la cuenta corriente." });
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Clientes y Cuenta Corriente</h1>
        <p>Saldo bidireccional conciliado: deuda pendiente o saldo a favor por señas.</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <section className="card">
        <form onSubmit={(e) => void manejarCrear(e)} className="form-grid">
          <div className="campo">
            <label htmlFor="cli-nombre">Nombre / Razón social</label>
            <input
              id="cli-nombre"
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
            />
          </div>
          <div className="campo">
            <label htmlFor="cli-doc">CUIT o DNI</label>
            <input
              id="cli-doc"
              type="text"
              value={documento}
              onChange={(e) => setDocumento(e.target.value)}
              placeholder="20-11111111-2"
            />
          </div>
          <div className="campo">
            <label htmlFor="cli-tel">Teléfono</label>
            <input
              id="cli-tel"
              type="text"
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
            />
          </div>
          <div className="campo">
            <label htmlFor="cli-lim">Límite crédito ($)</label>
            <input
              id="cli-lim"
              type="text"
              value={limiteTexto}
              onChange={(e) => setLimiteTexto(e.target.value)}
            />
          </div>
          <div className="acciones-fila" style={{ alignSelf: "end" }}>
            <button type="submit" className="btn btn-primario">
              Registrar cliente
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Documento</th>
                <th>Saldo</th>
                <th>Límite</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {clientes.length === 0 ? (
                <tr>
                  <td colSpan={5} className="texto-suave">
                    Sin clientes registrados.
                  </td>
                </tr>
              ) : (
                clientes.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.nombre}</strong>
                    </td>
                    <td className="mono">{c.documento || "—"}</td>
                    <td className="mono">{formatearCentavosEs(c.saldo_centavos)}</td>
                    <td className="mono">
                      {c.limite_centavos > 0 ? formatearCentavosEs(c.limite_centavos) : "Sin tope"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void obtenerLibroCliente(c.id).then(setLibro)}
                      >
                        Ver libro
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {libro && (
        <section className="card form-stack" aria-label="Libro de cuenta corriente">
          <div className="card-head">
            <h2>Libro de {libro.cliente.nombre}</h2>
            <span className="chip info mono">
              Saldo actual: {formatearCentavosEs(libro.cliente.saldo_centavos)}
            </span>
          </div>

          <form onSubmit={(e) => void manejarPago(e)} className="acciones-fila">
            <select
              aria-label="Tipo de registro"
              value={pagoTipo}
              onChange={(e) => setPagoTipo(e.target.value as "cobro" | "sena")}
            >
              <option value="cobro">Cobro</option>
              <option value="sena">Seña / Saldo a favor</option>
            </select>
            <select
              aria-label="Medio de cobro"
              value={pagoMedio}
              onChange={(e) => setPagoMedio(e.target.value)}
            >
              {medios.map((m) => (
                <option key={m.codigo} value={m.codigo}>
                  {m.nombre}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Monto $"
              value={pagoMonto}
              onChange={(e) => setPagoMonto(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primario btn-sm">
              Registrar
            </button>
          </form>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Detalle</th>
                  <th>Importe</th>
                  <th>Saldo corrido</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {libro.movimientos.map((m) => (
                  <tr key={m.id}>
                    <td className="mono">{m.fecha}</td>
                    <td>{m.tipo}</td>
                    <td>{m.nota}</td>
                    <td className="mono">{formatearCentavosEs(m.monto_centavos)}</td>
                    <td className="mono">{formatearCentavosEs(m.saldo_corrido_centavos)}</td>
                    <td>
                      {(m.tipo === "cobro" || m.tipo === "sena") && !m.anulado ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            const res = await anularPagoCliente(m.id);
                            setLibro(res);
                            await cargar();
                          }}
                        >
                          Anular
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
