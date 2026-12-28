import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2, Truck } from "lucide-react";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import {
  guardarProveedor,
  listarCompras,
  listarMovimientosProveedor,
  listarProductosCatalogo,
  listarProveedores,
  registrarCompra,
  registrarPagoProveedor,
  type CompraItemEntrada,
  type CompraResumen,
  type ProductoCatalogo,
  type Proveedor,
  type ProveedorMovimiento,
} from "../lib/catalogo";
import {
  calcularTotalLinea,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";

export function PanelCompras() {
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [compras, setCompras] = useState<CompraResumen[]>([]);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [provDetalle, setProvDetalle] = useState<Proveedor | null>(null);
  const [movimientosProv, setMovimientosProv] = useState<ProveedorMovimiento[]>([]);
  const [provASaldar, setProvASaldar] = useState<Proveedor | null>(null);
  const [procesandoSaldo, setProcesandoSaldo] = useState(false);

  // Alta proveedor
  const [provNombre, setProvNombre] = useState("");
  const [provCuit, setProvCuit] = useState("");
  const [provTel, setProvTel] = useState("");

  // Carrito de compra multi-ítem
  const [compProvId, setCompProvId] = useState("");
  const [compNro, setCompNro] = useState("");
  const [compProdId, setCompProdId] = useState("");
  const [compCant, setCompCant] = useState("1");
  const [compCosto, setCompCosto] = useState("0");
  const [itemsCompra, setItemsCompra] = useState<CompraItemEntrada[]>([]);
  const [pagadoDeCaja, setPagadoDeCaja] = useState(false);

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargar = useCallback(async () => {
    try {
      const [provs, cmps, paginaProds] = await Promise.all([
        listarProveedores(),
        listarCompras(50),
        listarProductosCatalogo("", null, true, false, 200, 0),
      ]);
      setProveedores(provs);
      setCompras(cmps);
      setProductos(paginaProds.items);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron cargar compras y proveedores."),
      });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const totalCompraCentavos = useMemo(
    () =>
      itemsCompra.reduce(
        (acc, it) => acc + calcularTotalLinea(it.costo_unit_centavos, it.cantidad_milli),
        0,
      ),
    [itemsCompra],
  );

  async function manejarAltaProveedor(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      await guardarProveedor({
        id: 0,
        nombre: provNombre,
        cuit: provCuit,
        telefono: provTel,
        email: "",
        direccion: "",
        nota: "",
        saldo_centavos: 0,
        activo: true,
      });
      setProvNombre("");
      setProvCuit("");
      setProvTel("");
      setMensaje({ tipo: "ok", texto: "Proveedor guardado." });
      await cargar();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el proveedor."),
      });
    }
  }

  function agregarRenglonCompra() {
    const prod = productos.find((p) => String(p.id) === compProdId);
    if (!prod) {
      setMensaje({ tipo: "err", texto: "Seleccioná un producto para agregar." });
      return;
    }
    const cantMilli = parsearMilesimas(compCant, false);
    if (cantMilli === null) {
      setMensaje({ tipo: "err", texto: "Ingresá una cantidad válida mayor a cero." });
      return;
    }
    const costoC = parsearCentavosEs(compCosto || "0");
    if (costoC === null) {
      setMensaje({ tipo: "err", texto: "Ingresá un costo unitario válido." });
      return;
    }
    setItemsCompra((prev) => [
      ...prev,
      {
        producto_id: prod.id,
        sku: prod.sku,
        nombre: prod.nombre,
        cantidad_milli: cantMilli,
        costo_unit_centavos: costoC,
      },
    ]);
    setCompProdId("");
    setCompCant("1");
    setCompCosto("0");
  }

  async function manejarRegistrarCompra(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    if (itemsCompra.length === 0) {
      setMensaje({ tipo: "err", texto: "Agregá al menos un renglón a la compra." });
      return;
    }
    const prov = proveedores.find((p) => String(p.id) === compProvId);
    try {
      const res = await registrarCompra({
        proveedor_id: prov?.id ?? null,
        proveedor_nombre: prov?.nombre ?? "Proveedor general",
        nro_comprobante: compNro,
        pagado_de_caja: pagadoDeCaja,
        actualizar_costo: true,
        nota: "",
        items: itemsCompra,
      });
      setCompNro("");
      setItemsCompra([]);
      setMensaje({
        tipo: "ok",
        texto: `Compra #${res.id} registrada por ${formatearCentavosEs(res.total_centavos)}.`,
      });
      await cargar();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al registrar la compra."),
      });
    }
  }

  async function manejarVerCtaCte(prov: Proveedor) {
    try {
      const movs = await listarMovimientosProveedor(prov.id);
      setProvDetalle(prov);
      setMovimientosProv(movs);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer la cuenta corriente del proveedor."),
      });
    }
  }

  async function confirmarSaldar(motivo: string) {
    if (!provASaldar || provASaldar.saldo_centavos <= 0) return;
    setProcesandoSaldo(true);
    try {
      await registrarPagoProveedor(
        provASaldar.id,
        provASaldar.saldo_centavos,
        motivo || "Cancelación de saldo desde panel",
        false,
      );
      const nombrePagado = provASaldar.nombre;
      const idPagado = provASaldar.id;
      const snapshot = provASaldar;
      setProvASaldar(null);
      setMensaje({ tipo: "ok", texto: `Saldo de ${nombrePagado} cancelado.` });
      await cargar();
      if (provDetalle?.id === idPagado) {
        await manejarVerCtaCte(snapshot);
      }
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar el pago."),
      });
    } finally {
      setProcesandoSaldo(false);
    }
  }

  return (
    <>
      <div className="encabezado-pagina">
        <h1>Compras y Proveedores</h1>
        <p>Ingreso multi-ítem de mercadería con actualización de stock/costos y cuenta corriente.</p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <div className="modulos-grid">
        <section className="card">
          <h2>
            <Truck size={18} aria-hidden="true" /> Alta de proveedor
          </h2>
          <form className="acciones-fila" onSubmit={(e) => void manejarAltaProveedor(e)}>
            <input
              type="text"
              placeholder="Razón social / nombre"
              aria-label="Razón social o nombre"
              value={provNombre}
              onChange={(e) => setProvNombre(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="CUIT (opcional)"
              aria-label="CUIT del proveedor"
              spellCheck={false}
              value={provCuit}
              onChange={(e) => setProvCuit(e.target.value)}
            />
            <input
              type="text"
              placeholder="Teléfono"
              aria-label="Teléfono del proveedor"
              value={provTel}
              onChange={(e) => setProvTel(e.target.value)}
            />
            <button type="submit" className="btn btn-primario">
              <Plus size={15} aria-hidden="true" /> Guardar
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Nueva compra multi-ítem</h2>
          <form onSubmit={(e) => void manejarRegistrarCompra(e)}>
            <div className="acciones-fila">
              <select
                aria-label="Proveedor"
                value={compProvId}
                onChange={(e) => setCompProvId(e.target.value)}
              >
                <option value="">Proveedor general</option>
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Nro comprobante"
                aria-label="Número de comprobante"
                value={compNro}
                onChange={(e) => setCompNro(e.target.value)}
              />
              <label className="chip">
                <input
                  type="checkbox"
                  checked={pagadoDeCaja}
                  onChange={(e) => setPagadoDeCaja(e.target.checked)}
                />{" "}
                Pagar de caja
              </label>
            </div>

            <div className="acciones-fila" style={{ marginTop: 10 }}>
              <select
                aria-label="Producto de compra"
                value={compProdId}
                onChange={(e) => setCompProdId(e.target.value)}
              >
                <option value="">Producto…</option>
                {productos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.nombre}
                  </option>
                ))}
              </select>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Cantidad"
                aria-label="Cantidad comprada"
                value={compCant}
                onChange={(e) => setCompCant(e.target.value)}
              />
              <input
                type="text"
                inputMode="decimal"
                placeholder="Costo unit. $"
                aria-label="Costo unitario en pesos"
                value={compCosto}
                onChange={(e) => setCompCosto(e.target.value)}
              />
              <button type="button" className="btn btn-sm" onClick={agregarRenglonCompra}>
                <Plus size={14} aria-hidden="true" /> Agregar renglón
              </button>
            </div>

            {itemsCompra.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 10 }}>
                <table className="data">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Producto</th>
                      <th>Cantidad</th>
                      <th>Costo unit.</th>
                      <th>Subtotal</th>
                      <th aria-label="Quitar" />
                    </tr>
                  </thead>
                  <tbody>
                    {itemsCompra.map((it, idx) => (
                      <tr key={`${it.sku}-${idx}`}>
                        <td className="mono">{it.sku}</td>
                        <td dir="auto">{it.nombre}</td>
                        <td className="mono">{formatearMilesimasEs(it.cantidad_milli)}</td>
                        <td className="mono">{formatearCentavosEs(it.costo_unit_centavos)}</td>
                        <td className="mono">
                          {formatearCentavosEs(
                            calcularTotalLinea(it.costo_unit_centavos, it.cantidad_milli),
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Quitar ${it.nombre}`}
                            onClick={() =>
                              setItemsCompra((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="acciones-fila" style={{ marginTop: 10, justifyContent: "space-between" }}>
              <strong className="mono">Total: {formatearCentavosEs(totalCompraCentavos)}</strong>
              <button type="submit" className="btn btn-primario" disabled={itemsCompra.length === 0}>
                Registrar compra ({itemsCompra.length})
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="card">
        <h2>Proveedores y saldo en cuenta corriente</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Proveedores">
          <table className="data">
            <thead>
              <tr>
                <th>Proveedor</th>
                <th>CUIT</th>
                <th>Teléfono</th>
                <th>Saldo adeudado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {proveedores.map((p) => (
                <tr key={p.id}>
                  <td dir="auto">
                    <strong>{p.nombre}</strong>
                  </td>
                  <td className="mono">{p.cuit || "—"}</td>
                  <td>{p.telefono || "—"}</td>
                  <td className="mono">{formatearCentavosEs(p.saldo_centavos)}</td>
                  <td className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void manejarVerCtaCte(p)}
                    >
                      Ver cta. cte.
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={p.saldo_centavos <= 0}
                      onClick={() => setProvASaldar(p)}
                    >
                      Saldar
                    </button>
                  </td>
                </tr>
              ))}
              {proveedores.length === 0 && (
                <tr>
                  <td colSpan={5} className="texto-suave">
                    Sin proveedores cargados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {provDetalle && (
        <section className="card">
          <div className="card-head">
            <h2>Cuenta corriente — {provDetalle.nombre}</h2>
            <button type="button" className="btn btn-sm" onClick={() => setProvDetalle(null)}>
              Cerrar
            </button>
          </div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Cuenta corriente proveedor">
            <table className="data">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Monto</th>
                  <th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {movimientosProv.map((m) => (
                  <tr key={m.id}>
                    <td className="mono">{m.fecha}</td>
                    <td>{m.tipo}</td>
                    <td className="mono">{formatearCentavosEs(m.monto_centavos)}</td>
                    <td>{m.nota || "—"}</td>
                  </tr>
                ))}
                {movimientosProv.length === 0 && (
                  <tr>
                    <td colSpan={4} className="texto-suave">
                      Sin movimientos registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h2>Compras recientes</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Compras recientes">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Fecha</th>
                <th>Proveedor</th>
                <th>Comprobante</th>
                <th>Total</th>
                <th>Origen</th>
              </tr>
            </thead>
            <tbody>
              {compras.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.id}</td>
                  <td className="mono">{c.fecha}</td>
                  <td dir="auto">{c.proveedor_nombre}</td>
                  <td>{c.nro_comprobante || "—"}</td>
                  <td className="mono">
                    <strong>{formatearCentavosEs(c.total_centavos)}</strong>
                  </td>
                  <td>{c.pagado_de_caja ? "Caja física" : "Cta. cte."}</td>
                </tr>
              ))}
              {compras.length === 0 && (
                <tr>
                  <td colSpan={6} className="texto-suave">
                    Sin compras registradas.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <DialogoConfirmacion
        abierto={provASaldar !== null}
        titulo={provASaldar ? `Saldar deuda de ${provASaldar.nombre}` : "Saldar proveedor"}
        descripcion={
          provASaldar
            ? `Se registrará un pago por ${formatearCentavosEs(provASaldar.saldo_centavos)} para cancelar el saldo total adeudado.`
            : ""
        }
        etiquetaConfirmar="Confirmar pago"
        mostrarMotivo
        motivoPlaceholder="Ej.: transferencia bancaria #1234"
        procesando={procesandoSaldo}
        onConfirmar={(motivo) => void confirmarSaldar(motivo)}
        onCancelar={() => setProvASaldar(null)}
      />
    </>
  );
}
