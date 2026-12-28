import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Edit3, Plus, Trash2, Truck } from "lucide-react";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { TablaDatos } from "./ui/TablaDatos";
import { usePerfil } from "../lib/ContextoPerfil";
import {
  guardarProveedor,
  listarCompras,
  listarMovimientosProveedor,
  listarProductosCatalogo,
  listarProveedores,
  obtenerUltimoCostoProducto,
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
  formatearCentavosParaInput,
  formatearMilesimasEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import { formatearCuitEnVivo, validarCuitArgentino, validarEmail } from "../lib/validacion";

export function PanelCompras() {
  const { moduloActivo } = usePerfil();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");

  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [compras, setCompras] = useState<CompraResumen[]>([]);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [provDetalle, setProvDetalle] = useState<Proveedor | null>(null);
  const [movimientosProv, setMovimientosProv] = useState<ProveedorMovimiento[]>([]);
  const [provASaldar, setProvASaldar] = useState<Proveedor | null>(null);
  const [procesandoSaldo, setProcesandoSaldo] = useState(false);

  // Pago parcial proveedor
  const [pagoParcialMonto, setPagoParcialMonto] = useState("");
  const [pagoParcialNota, setPagoParcialNota] = useState("");
  const [pagoParcialDeCaja, setPagoParcialDeCaja] = useState(false);

  // Alta / edición proveedor
  const [editProvId, setEditProvId] = useState(0);
  const [provOriginal, setProvOriginal] = useState<Proveedor | null>(null);
  const [provNombre, setProvNombre] = useState("");
  const [provCuit, setProvCuit] = useState("");
  const [provTel, setProvTel] = useState("");
  const [provEmail, setProvEmail] = useState("");
  const [provDir, setProvDir] = useState("");

  // Carrito de compra multi-ítem
  const [compProvId, setCompProvId] = useState("");
  const [compNro, setCompNro] = useState("");
  const [compProdId, setCompProdId] = useState("");
  const [compCant, setCompCant] = useState("1");
  const [compCosto, setCompCosto] = useState("0");
  const [compLote, setCompLote] = useState("");
  const [compVence, setCompVence] = useState("");
  const [actualizarPrecioVenta, setActualizarPrecioVenta] = useState(false);
  const [itemsCompra, setItemsCompra] = useState<CompraItemEntrada[]>([]);
  const [pagadoDeCaja, setPagadoDeCaja] = useState(false);

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );
  const [busqProv, setBusqProv] = useState("");
  const [soloProvSaldo, setSoloProvSaldo] = useState(false);
  const [busqCompra, setBusqCompra] = useState("");
  const [filtroOrigenCompra, setFiltroOrigenCompra] = useState<"" | "caja" | "cta_cte">("");

  const proveedoresFiltrados = useMemo(() => {
    const q = busqProv.trim().toLowerCase();
    return proveedores.filter((p) => {
      if (soloProvSaldo && p.saldo_centavos <= 0) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        p.cuit.toLowerCase().includes(q) ||
        p.telefono.toLowerCase().includes(q)
      );
    });
  }, [proveedores, busqProv, soloProvSaldo]);

  const comprasFiltradas = useMemo(() => {
    const q = busqCompra.trim().toLowerCase();
    return compras.filter((c) => {
      if (filtroOrigenCompra === "caja" && !c.pagado_de_caja) return false;
      if (filtroOrigenCompra === "cta_cte" && c.pagado_de_caja) return false;
      if (!q) return true;
      return (
        c.proveedor_nombre.toLowerCase().includes(q) ||
        c.nro_comprobante.toLowerCase().includes(q) ||
        String(c.id).includes(q)
      );
    });
  }, [compras, busqCompra, filtroOrigenCompra]);

  const filtrosActivosProv: FiltroActivoResumen[] = soloProvSaldo
    ? [{ clave: "saldo", etiqueta: "Con saldo pendiente", onQuitar: () => setSoloProvSaldo(false) }]
    : [];

  const filtrosActivosCompra: FiltroActivoResumen[] = filtroOrigenCompra
    ? [
        {
          clave: "orig",
          etiqueta: filtroOrigenCompra === "caja" ? "Caja física" : "Cuenta corriente",
          onQuitar: () => setFiltroOrigenCompra(""),
        },
      ]
    : [];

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

  async function seleccionarProductoCompra(idStr: string) {
    setCompProdId(idStr);
    const prod = productos.find((p) => String(p.id) === idStr);
    if (!prod) return;
    if (prod.costo_centavos !== null) {
      setCompCosto(formatearCentavosParaInput(prod.costo_centavos));
    }
    if (!compProvId && prod.proveedor_id) {
      setCompProvId(String(prod.proveedor_id));
    }
    try {
      const ultimo = await obtenerUltimoCostoProducto(prod.id);
      if (ultimo) {
        const ref = ultimo.ultimo_costo_compra_centavos ?? ultimo.costo_actual_centavos;
        if (ref > 0) setCompCosto(formatearCentavosParaInput(ref));
      }
    } catch {
      // Silencio intencional solo para fallback local al costo ya listado.
    }
  }

  function limpiarFormProv() {
    setEditProvId(0);
    setProvOriginal(null);
    setProvNombre("");
    setProvCuit("");
    setProvTel("");
    setProvEmail("");
    setProvDir("");
  }

  async function manejarGuardarProveedor(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    if (!provNombre.trim()) {
      setMensaje({ tipo: "err", texto: "Ingresá la razón social o nombre del proveedor." });
      return;
    }
    const cuitTrim = provCuit.trim();
    if (cuitTrim && !validarCuitArgentino(cuitTrim)) {
      setMensaje({ tipo: "err", texto: "El CUIT ingresado no es válido (Módulo 11)." });
      return;
    }
    const emailTrim = provEmail.trim();
    if (emailTrim && !validarEmail(emailTrim)) {
      setMensaje({ tipo: "err", texto: "El correo electrónico del proveedor no es válido." });
      return;
    }
    try {
      const orig = editProvId > 0 ? (provOriginal ?? proveedores.find((p) => p.id === editProvId) ?? null) : null;
      await guardarProveedor({
        id: editProvId,
        nombre: provNombre.trim(),
        cuit: cuitTrim ? (validarCuitArgentino(cuitTrim) ?? cuitTrim) : "",
        telefono: provTel,
        email: emailTrim,
        direccion: provDir,
        nota: orig?.nota ?? "",
        saldo_centavos: orig?.saldo_centavos ?? 0,
        activo: orig?.activo ?? true,
      });
      const editando = editProvId > 0;
      limpiarFormProv();
      setMensaje({
        tipo: "ok",
        texto: editando ? "Proveedor actualizado." : "Proveedor guardado.",
      });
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
        lote: lotesActivos && compLote.trim() ? compLote.trim() : undefined,
        vence_el: lotesActivos && compVence.trim() ? compVence.trim() : undefined,
      },
    ]);
    setCompProdId("");
    setCompCant("1");
    setCompCosto("0");
    setCompLote("");
    setCompVence("");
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
        actualizar_precio_venta: actualizarPrecioVenta,
        nota: "",
        items: itemsCompra,
      });
      setCompNro("");
      setItemsCompra([]);
      const alertas = res.alertas_suba_costo ?? [];
      if (alertas.length > 0) {
        const resumenAlertas = alertas
          .map((a) => `${a.nombre} (+${a.suba_pct_texto})`)
          .join(", ");
        setMensaje({
          tipo: "info",
          texto: `Compra #${res.id} registrada (${formatearCentavosEs(res.total_centavos)}). Alerta de suba de costo: ${resumenAlertas}.`,
        });
      } else {
        setMensaje({
          tipo: "ok",
          texto: `Compra #${res.id} registrada por ${formatearCentavosEs(res.total_centavos)}.`,
        });
      }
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
      setPagoParcialMonto("");
      setPagoParcialNota("");
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer la cuenta corriente del proveedor."),
      });
    }
  }

  async function manejarPagoParcial(ev: FormEvent) {
    ev.preventDefault();
    if (!provDetalle) return;
    const montoC = parsearCentavosEs(pagoParcialMonto);
    if (!montoC || montoC <= 0) {
      setMensaje({ tipo: "err", texto: "Ingresá un importe positivo para el pago." });
      return;
    }
    try {
      await registrarPagoProveedor(
        provDetalle.id,
        montoC,
        pagoParcialNota || "Pago parcial a proveedor",
        pagoParcialDeCaja,
      );
      setMensaje({
        tipo: "ok",
        texto: `Pago de ${formatearCentavosEs(montoC)} registrado para ${provDetalle.nombre}.`,
      });
      await cargar();
      await manejarVerCtaCte(provDetalle);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar el pago parcial."),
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
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Compras y Proveedores</h1>
        <p>Ingreso multi-ítem con último costo, lotes/vencimientos, alertas de suba y pagos parciales.</p>
      </div>

      {!provDetalle && mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <div className="modulos-grid">
        <section className="card form-stack">
          <h2>
            <Truck size={18} aria-hidden="true" />{" "}
            {editProvId > 0 ? `Editar proveedor #${editProvId}` : "Alta de proveedor"}
          </h2>
          <form className="form-stack" onSubmit={(e) => void manejarGuardarProveedor(e)}>
            <div className="form-grid">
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
                onChange={(e) => setProvCuit(formatearCuitEnVivo(e.target.value))}
              />
              <input
                type="text"
                placeholder="Teléfono"
                aria-label="Teléfono del proveedor"
                value={provTel}
                onChange={(e) => setProvTel(e.target.value)}
              />
              <input
                type="text"
                placeholder="Email"
                aria-label="Email del proveedor"
                value={provEmail}
                onChange={(e) => setProvEmail(e.target.value)}
              />
              <input
                type="text"
                placeholder="Dirección"
                aria-label="Dirección del proveedor"
                value={provDir}
                onChange={(e) => setProvDir(e.target.value)}
              />
            </div>
            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario">
                <Plus size={15} aria-hidden="true" />{" "}
                {editProvId > 0 ? "Actualizar proveedor" : "Guardar proveedor"}
              </button>
              {editProvId > 0 && (
                <button type="button" className="btn" onClick={limpiarFormProv}>
                  Cancelar
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card form-stack">
          <h2>Nueva compra multi-ítem</h2>
          <form className="form-stack" onSubmit={(e) => void manejarRegistrarCompra(e)}>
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
              <label className="chip">
                <input
                  type="checkbox"
                  checked={actualizarPrecioVenta}
                  onChange={(e) => setActualizarPrecioVenta(e.target.checked)}
                />{" "}
                Actualizar precio de venta manteniendo margen
              </label>
            </div>

            <div className="acciones-fila">
              <select
                aria-label="Producto de compra"
                value={compProdId}
                onChange={(e) => void seleccionarProductoCompra(e.target.value)}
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
                style={{ width: 100 }}
              />
              <input
                type="text"
                inputMode="decimal"
                placeholder="Costo unit. $"
                aria-label="Costo unitario en pesos"
                value={compCosto}
                onChange={(e) => setCompCosto(e.target.value)}
                style={{ width: 130 }}
              />
              {lotesActivos && (
                <>
                  <input
                    type="text"
                    placeholder="Lote"
                    aria-label="Número de lote"
                    value={compLote}
                    onChange={(e) => setCompLote(e.target.value)}
                    style={{ width: 110 }}
                  />
                  <input
                    type="date"
                    aria-label="Fecha de vencimiento del lote"
                    value={compVence}
                    onChange={(e) => setCompVence(e.target.value)}
                  />
                </>
              )}
              <button type="button" className="btn btn-sm" onClick={agregarRenglonCompra}>
                <Plus size={14} aria-hidden="true" /> Agregar renglón
              </button>
            </div>

            {itemsCompra.length > 0 && (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Producto</th>
                      {lotesActivos && <th>Lote / Vto.</th>}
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
                        {lotesActivos && (
                          <td className="mono">
                            {it.lote || "—"} {it.vence_el ? `(${it.vence_el})` : ""}
                          </td>
                        )}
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

            <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
              <strong className="mono">Total: {formatearCentavosEs(totalCompraCentavos)}</strong>
              <button type="submit" className="btn btn-primario" disabled={itemsCompra.length === 0}>
                Registrar compra ({itemsCompra.length})
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="card form-stack">
        <h2>Proveedores y saldo en cuenta corriente</h2>
        <FiltrosColapsables
          ariaLabel="Filtros de proveedores"
          claveStorage="mostrador_prov_filtros"
          filtrosActivos={filtrosActivosProv}
          onLimpiarTodo={() => setSoloProvSaldo(false)}
          buscador={
            <input
              type="search"
              aria-label="Buscar proveedores"
              placeholder="Buscar por nombre, CUIT o teléfono…"
              value={busqProv}
              onChange={(e) => setBusqProv(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
          }
        >
          <Switch
            etiqueta="Solo con saldo pendiente"
            activo={soloProvSaldo}
            onChange={setSoloProvSaldo}
          />
        </FiltrosColapsables>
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
              {proveedoresFiltrados.map((p) => (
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
                      aria-label={`Editar ${p.nombre}`}
                      onClick={() => {
                        setEditProvId(p.id);
                        setProvOriginal(p);
                        setProvNombre(p.nombre);
                        setProvCuit(p.cuit);
                        setProvTel(p.telefono);
                        setProvEmail(p.email);
                        setProvDir(p.direccion);
                      }}
                    >
                      <Edit3 size={14} aria-hidden="true" /> Editar
                    </button>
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

      <Drawer
        abierto={provDetalle !== null}
        lado="derecha"
        ancho="amplio"
        titulo={provDetalle ? `Cuenta corriente — ${provDetalle.nombre}` : "Cuenta corriente"}
        onCerrar={() => setProvDetalle(null)}
      >
        {provDetalle && (
          <div className="form-stack">
            {mensaje && (
              <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
                <span>{mensaje.texto}</span>
              </div>
            )}
            <div className="acciones-fila" style={{ justifyContent: "space-between" }}>
              <span className={`chip mono ${provDetalle.saldo_centavos > 0 ? "err" : "ok"}`}>
                Saldo adeudado: {formatearCentavosEs(provDetalle.saldo_centavos)}
              </span>
            </div>
            <form className="acciones-fila" onSubmit={(e) => void manejarPagoParcial(e)}>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Monto pago parcial $"
                aria-label="Monto del pago parcial"
                value={pagoParcialMonto}
                onChange={(e) => setPagoParcialMonto(e.target.value)}
                required
              />
              <input
                type="text"
                placeholder="Referencia / nota"
                aria-label="Nota del pago parcial"
                value={pagoParcialNota}
                onChange={(e) => setPagoParcialNota(e.target.value)}
              />
              <label className="chip">
                <input
                  type="checkbox"
                  checked={pagoParcialDeCaja}
                  onChange={(e) => setPagoParcialDeCaja(e.target.checked)}
                />{" "}
                Pagado de caja
              </label>
              <button type="submit" className="btn btn-primario btn-sm">
                Registrar pago parcial
              </button>
            </form>
            <TablaDatos
              ariaLabel="Cuenta corriente proveedor"
              filas={movimientosProv}
              obtenerClave={(m) => m.id}
              vacio="Sin movimientos registrados."
              columnas={[
                { clave: "fecha", titulo: "Fecha", render: (m) => <span className="mono nowrap">{m.fecha}</span> },
                { clave: "tipo", titulo: "Tipo", render: (m) => m.tipo },
                {
                  clave: "monto",
                  titulo: "Monto",
                  alineacion: "right",
                  render: (m) => <span className="mono nowrap">{formatearCentavosEs(m.monto_centavos)}</span>,
                },
                { clave: "nota", titulo: "Nota", render: (m) => m.nota || "—" },
              ]}
            />
          </div>
        )}
      </Drawer>

      <section className="card form-stack">
        <h2>Compras recientes</h2>
        <FiltrosColapsables
          ariaLabel="Filtros de compras"
          claveStorage="mostrador_compras_filtros"
          filtrosActivos={filtrosActivosCompra}
          onLimpiarTodo={() => setFiltroOrigenCompra("")}
          buscador={
            <input
              type="search"
              aria-label="Buscar compras"
              placeholder="Buscar por proveedor, comprobante o #…"
              value={busqCompra}
              onChange={(e) => setBusqCompra(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
          }
        >
          <Select
            id="comp-filtro-origen"
            etiqueta="Origen de pago"
            value={filtroOrigenCompra}
            onChange={(e) => setFiltroOrigenCompra(e.target.value as "" | "caja" | "cta_cte")}
            opciones={[
              { valor: "", etiqueta: "Todos" },
              { valor: "caja", etiqueta: "Caja física" },
              { valor: "cta_cte", etiqueta: "Cuenta corriente" },
            ]}
          />
        </FiltrosColapsables>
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
              {comprasFiltradas.map((c) => (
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
        motivoPlaceholder="Ej.: transferencia bancaria 1234"
        procesando={procesandoSaldo}
        onConfirmar={(motivo) => void confirmarSaldar(motivo)}
        onCancelar={() => setProvASaldar(null)}
      />
    </div>
  );
}
