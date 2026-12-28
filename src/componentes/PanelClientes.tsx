import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Download, UserX } from "lucide-react";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { useSesion } from "../lib/ContextoSesion";
import { formatearCentavosEs, parsearCentavosEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import {
  anonimizarCliente,
  anularPagoCliente,
  exportarDatosCliente,
  guardarCliente,
  listarClientes,
  listarMediosPago,
  obtenerLibroCliente,
  registrarPagoCliente,
  type ClienteResumen,
  type LibroCliente,
  type MedioPago,
} from "../lib/transacciones";

/** Panel de clientes con cuenta corriente bidireccional y derechos Ley 25.326. */
export function PanelClientes() {
  const { puede } = useSesion();
  const puedeGestionar = puede("customers.manage");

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
  const [pagoAAnularId, setPagoAAnularId] = useState<number | null>(null);
  const [clienteAAnonimizar, setClienteAAnonimizar] = useState<ClienteResumen | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [cs, mps] = await Promise.all([listarClientes(), listarMediosPago(true)]);
      setClientes(cs);
      setMedios(mps.filter((m) => !m.requiere_cliente));
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la lista de clientes."),
      });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarCrear(ev: FormEvent) {
    ev.preventDefault();
    const limite = parsearCentavosEs(limiteTexto || "0");
    if (limite === null) {
      setAviso({ tipo: "err", texto: "Límite de crédito inválido." });
      return;
    }
    try {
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
      setLimiteTexto("0");
      await cargar();
      setAviso({ tipo: "ok", texto: "Cliente registrado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el cliente."),
      });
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
    try {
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
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar el movimiento."),
      });
    }
  }

  async function confirmarAnularPago() {
    if (pagoAAnularId === null) return;
    setProcesando(true);
    try {
      const res = await anularPagoCliente(pagoAAnularId);
      setLibro(res);
      setPagoAAnularId(null);
      await cargar();
      setAviso({ tipo: "ok", texto: "Movimiento revertido en la cuenta corriente." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo anular el movimiento."),
      });
    } finally {
      setProcesando(false);
    }
  }

  async function manejarExportarDatos(cli: ClienteResumen) {
    try {
      const datos = await exportarDatosCliente(cli.id);
      const blob = new Blob([JSON.stringify(datos, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `cliente_${cli.id}_ley25326.json`;
      link.click();
      URL.revokeObjectURL(url);
      setAviso({ tipo: "ok", texto: `Datos de ${cli.nombre} exportados (Ley 25.326).` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron exportar los datos del cliente."),
      });
    }
  }

  async function confirmarAnonimizar(motivo: string) {
    if (!clienteAAnonimizar) return;
    setProcesando(true);
    try {
      const actualizado = await anonimizarCliente(
        clienteAAnonimizar.id,
        motivo || "Solicitud de supresión Ley 25.326",
      );
      setClienteAAnonimizar(null);
      if (libro?.cliente.id === actualizado.id) {
        setLibro({ ...libro, cliente: actualizado });
      }
      await cargar();
      setAviso({
        tipo: "ok",
        texto: "Datos personales anonimizados preservando integridad contable histórica.",
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo anonimizar el cliente."),
      });
    } finally {
      setProcesando(false);
    }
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

      {puedeGestionar && (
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
                spellCheck={false}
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
                inputMode="decimal"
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
      )}

      <section className="card">
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Listado de clientes">
          <table className="data">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Documento</th>
                <th>Saldo</th>
                <th>Límite</th>
                <th>Acciones</th>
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
                    <td dir="auto">
                      <strong>{c.nombre}</strong>
                      {c.anonimizado && (
                        <>
                          {" "}
                          <span className="chip warn">Anonimizado</span>
                        </>
                      )}
                    </td>
                    <td className="mono">{c.documento || "—"}</td>
                    <td className="mono">{formatearCentavosEs(c.saldo_centavos)}</td>
                    <td className="mono">
                      {c.limite_centavos > 0 ? formatearCentavosEs(c.limite_centavos) : "Sin tope"}
                    </td>
                    <td className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void obtenerLibroCliente(c.id)
                            .then(setLibro)
                            .catch((err) =>
                              setAviso({
                                tipo: "err",
                                texto: extraerMensajeError(err, "No se pudo abrir el libro."),
                              }),
                            )
                        }
                      >
                        Ver libro
                      </button>
                      {puedeGestionar && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Exportar datos de ${c.nombre}`}
                            onClick={() => void manejarExportarDatos(c)}
                          >
                            <Download size={14} aria-hidden="true" />
                            <span>Exportar</span>
                          </button>
                          {!c.anonimizado && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Anonimizar ${c.nombre}`}
                              onClick={() => setClienteAAnonimizar(c)}
                            >
                              <UserX size={14} aria-hidden="true" />
                              <span>Anonimizar</span>
                            </button>
                          )}
                        </>
                      )}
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

          {puedeGestionar && (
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
                inputMode="decimal"
                placeholder="Monto $"
                aria-label="Monto del movimiento"
                value={pagoMonto}
                onChange={(e) => setPagoMonto(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primario btn-sm">
                Registrar
              </button>
            </form>
          )}

          <div className="table-wrap" tabIndex={0} role="region" aria-label="Movimientos del cliente">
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
                      {puedeGestionar && (m.tipo === "cobro" || m.tipo === "sena") && !m.anulado ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setPagoAAnularId(m.id)}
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

      <DialogoConfirmacion
        abierto={pagoAAnularId !== null}
        titulo="Anular movimiento de cuenta corriente"
        descripcion="Se revertirá este cobro o seña con un contra-asiento auditado y se recalculará el saldo del cliente."
        etiquetaConfirmar="Anular movimiento"
        procesando={procesando}
        onConfirmar={() => void confirmarAnularPago()}
        onCancelar={() => setPagoAAnularId(null)}
      />

      <DialogoConfirmacion
        abierto={clienteAAnonimizar !== null}
        titulo={
          clienteAAnonimizar
            ? `Anonimizar datos de ${clienteAAnonimizar.nombre}`
            : "Anonimizar cliente"
        }
        descripcion="Se eliminarán los datos personales (nombre, documento, contacto y dirección) conforme a la Ley 25.326, preservando únicamente los importes históricos contables. Esta acción no se puede deshacer."
        etiquetaConfirmar="Anonimizar definitivamente"
        mostrarMotivo
        motivoObligatorio
        motivoPlaceholder="Ej.: solicitud expresa del titular"
        procesando={procesando}
        onConfirmar={(motivo) => void confirmarAnonimizar(motivo)}
        onCancelar={() => setClienteAAnonimizar(null)}
      />
    </div>
  );
}
