import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2, Truck } from "lucide-react";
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
import { formatearCentavosEs } from "../lib/dinero";

export function PanelCompras() {
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [compras, setCompras] = useState<CompraResumen[]>([]);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [provDetalle, setProvDetalle] = useState<Proveedor | null>(null);
  const [movimientosProv, setMovimientosProv] = useState<ProveedorMovimiento[]>([]);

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
      const [provs, cmps, prods] = await Promise.all([
        listarProveedores(),
        listarCompras(50),
        listarProductosCatalogo("", null, true, false),
      ]);
      setProveedores(provs);
      setCompras(cmps);
      setProductos(prods);
    } catch {
      setMensaje({ tipo: "err", texto: "No se pudieron cargar compras y proveedores." });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const totalCompraCentavos = useMemo(
    () =>
      itemsCompra.reduce(
        (acc, it) => acc + Math.round((it.cantidad_milli * it.costo_unit_centavos) / 1000),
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
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "No se pudo guardar el proveedor.",
      });
    }
  }

  function agregarRenglonCompra() {
    const prod = productos.find((p) => String(p.id) === compProdId);
    if (!prod) {
      setMensaje({ tipo: "err", texto: "Seleccioná un producto para agregar." });
      return;
    }
    const cantMilli = Math.round((Number(compCant.replace(",", ".")) || 1) * 1000);
    const costoC = Math.round((Number(compCosto.replace(",", ".")) || 0) * 100);
    setItemsCompra((prev) => [
      ...prev,
      {
        producto_id: prod.id,
        sku: prod.sku,
        nombre: prod.nombre,
        cantidad_milli: Math.max(1, cantMilli),
        costo_unit_centavos: Math.max(0, costoC),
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
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "Error al registrar la compra.",
      });
    }
  }

  async function manejarVerCtaCte(prov: Proveedor) {
    try {
      const movs = await listarMovimientosProveedor(prov.id);
      setProvDetalle(prov);
      setMovimientosProv(movs);
    } catch {
      setMensaje({ tipo: "err", texto: "No se pudo leer la cuenta corriente del proveedor." });
    }
  }

  async function manejarPagoRapido(prov: Proveedor) {
    if (prov.saldo_centavos <= 0) return;
    try {
      await registrarPagoProveedor(
        prov.id,
        prov.saldo_centavos,
        "Cancelación de saldo desde panel",
        false,
      );
      setMensaje({ tipo: "ok", texto: `Saldo de ${prov.nombre} cancelado.` });
      await cargar();
      if (provDetalle?.id === prov.id) {
        await manejarVerCtaCte(prov);
      }
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "No se pudo registrar el pago.",
      });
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
              value={provNombre}
              onChange={(e) => setProvNombre(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="CUIT (opcional)"
              value={provCuit}
              onChange={(e) => setProvCuit(e.target.value)}
            />
            <input
              type="text"
              placeholder="Teléfono"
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
              <select value={compProvId} onChange={(e) => setCompProvId(e.target.value)}>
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
              <select value={compProdId} onChange={(e) => setCompProdId(e.target.value)}>
                <option value="">Producto…</option>
                {productos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.nombre}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.001"
                placeholder="Cantidad"
                value={compCant}
                onChange={(e) => setCompCant(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                placeholder="Costo unit. $"
                value={compCosto}
                onChange={(e) => setCompCosto(e.target.value)}
              />
              <button type="button" className="btn btn-sm" onClick={agregarRenglonCompra}>
                <Plus size={14} aria-hidden="true" /> Agregar renglón
              </button>
            </div>

            {itemsCompra.length > 0 && (
              <div className="tabla-wrap" style={{ marginTop: 10 }}>
                <table>
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Producto</th>
                      <th>Cantidad</th>
                      <th>Costo unit.</th>
                      <th>Subtotal</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemsCompra.map((it, idx) => (
                      <tr key={`${it.sku}-${idx}`}>
                        <td className="mono">{it.sku}</td>
                        <td>{it.nombre}</td>
                        <td>{(it.cantidad_milli / 1000).toFixed(3)}</td>
                        <td>{formatearCentavosEs(it.costo_unit_centavos)}</td>
                        <td>
                          {formatearCentavosEs(
                            Math.round((it.cantidad_milli * it.costo_unit_centavos) / 1000),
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
              <strong>Total: {formatearCentavosEs(totalCompraCentavos)}</strong>
              <button type="submit" className="btn btn-primario" disabled={itemsCompra.length === 0}>
                Registrar compra ({itemsCompra.length})
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="card">
        <h2>Proveedores y saldo en cuenta corriente</h2>
        <div className="tabla-wrap">
          <table>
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
                  <td>
                    <strong>{p.nombre}</strong>
                  </td>
                  <td className="mono">{p.cuit || "—"}</td>
                  <td>{p.telefono || "—"}</td>
                  <td>{formatearCentavosEs(p.saldo_centavos)}</td>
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
                      onClick={() => void manejarPagoRapido(p)}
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
          <div className="tabla-wrap">
            <table>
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
                    <td>{m.fecha}</td>
                    <td>{m.tipo}</td>
                    <td>{formatearCentavosEs(m.monto_centavos)}</td>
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
        <div className="tabla-wrap">
          <table>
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
                  <td>{c.fecha}</td>
                  <td>{c.proveedor_nombre}</td>
                  <td>{c.nro_comprobante || "—"}</td>
                  <td>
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
    </>
  );
}
