import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Pause, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { resolverCodigoBarrasPos, useEscanerHidGlobal } from "../lib/catalogo";
import { formatearCentavosEs, formatearMilesimasEs, parsearCentavosEs } from "../lib/dinero";
import { enEntornoTauri } from "../lib/tauri";
import {
  aparcarCarrito,
  confirmarVenta,
  guardarCarritoActivo,
  guardarPresupuesto,
  listarClientes,
  listarMediosPago,
  listarProductosPos,
  obtenerCarritoYEsperas,
  retomarCarrito,
  type CarritoEspera,
  type ClienteResumen,
  type LineaCarrito,
  type MedioPago,
  type ProductoPos,
} from "../lib/transacciones";

interface TramoPagoUi {
  id: string;
  codigo: string;
  montoTexto: string;
}

/** Punto de Venta operativo con carrito persistido en SQLite y pagos N-mixtos dinámicos. */
export function PanelPos() {
  const [busqueda, setBusqueda] = useState("");
  const [productos, setProductos] = useState<ProductoPos[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [lineas, setLineas] = useState<LineaCarrito[]>([]);
  const [esperas, setEsperas] = useState<CarritoEspera[]>([]);
  const [descuentoPct, setDescuentoPct] = useState(0);
  const [clienteId, setClienteId] = useState<number | null>(null);
  const [nota, setNota] = useState("");
  const [presupuestoId, setPresupuestoId] = useState<number | null>(null);
  const [tramos, setTramos] = useState<TramoPagoUi[]>([{ id: "p-1", codigo: "efectivo", montoTexto: "" }]);
  const [abonadoTexto, setAbonadoTexto] = useState("");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const cargarInicial = useCallback(async () => {
    const [prods, mps, clis, ce] = await Promise.all([
      listarProductosPos(),
      listarMediosPago(true),
      listarClientes(),
      obtenerCarritoYEsperas("caja-1"),
    ]);
    setProductos(prods);
    setMedios(mps);
    setClientes(clis);
    setLineas(ce.activo.lineas);
    setEsperas(ce.esperas);
    setDescuentoPct(Math.round(ce.activo.descuento_bps / 100));
    setClienteId(ce.activo.cliente_id);
    setNota(ce.activo.nota);
    setPresupuestoId(ce.activo.presupuesto_origen_id);
  }, []);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  const subtotal = useMemo(
    () =>
      lineas.reduce(
        (acc, l) => acc + Math.round((l.precio_unit_centavos * l.cantidad_milli) / 1000),
        0,
      ),
    [lineas],
  );
  const descuentoCentavos = useMemo(
    () => Math.round((subtotal * descuentoPct) / 100),
    [subtotal, descuentoPct],
  );
  const totalNeto = Math.max(0, subtotal - descuentoCentavos);

  async function persistir(nuevasLineas: LineaCarrito[], desc = descuentoPct, cli = clienteId, n = nota) {
    setLineas(nuevasLineas);
    await guardarCarritoActivo({
      lineas: nuevasLineas,
      descuento_bps: desc * 100,
      cliente_id: cli,
      nota: n,
      presupuesto_origen_id: presupuestoId,
    });
  }

  async function agregarProducto(p: ProductoPos) {
    const existente = lineas.find((l) => l.producto_id === p.id);
    let nuevas: LineaCarrito[];
    if (existente) {
      nuevas = lineas.map((l) =>
        l.linea_id === existente.linea_id
          ? { ...l, cantidad_milli: l.cantidad_milli + p.paso_milli }
          : l,
      );
    } else {
      nuevas = [
        ...lineas,
        {
          linea_id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          producto_id: p.id,
          sku: p.sku,
          nombre: p.nombre,
          variante: p.variante,
          unidad: p.unidad,
          cantidad_milli: p.paso_milli,
          precio_unit_centavos: p.precio_centavos,
          precio_orig_centavos: p.precio_centavos,
          costo_unit_centavos: p.costo_centavos ?? 0,
          alicuota_iva_bps: p.alicuota_iva_bps,
          nota: "",
        },
      ];
    }
    await persistir(nuevas);
  }

  const manejarCodigoEscaneado = useCallback(
    async (codigo: string) => {
      if (!enEntornoTauri()) return;
      try {
        const res = await resolverCodigoBarrasPos(codigo);
        if (!res) {
          setAviso({ tipo: "err", texto: `No se encontró un producto para el código "${codigo}".` });
          return;
        }
        const existente = lineas.find((l) => l.producto_id === res.producto_id);
        const nuevas: LineaCarrito[] = existente
          ? lineas.map((l) =>
              l.linea_id === existente.linea_id
                ? { ...l, cantidad_milli: l.cantidad_milli + res.cantidad_milli }
                : l,
            )
          : [
              ...lineas,
              {
                linea_id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                producto_id: res.producto_id,
                sku: res.sku,
                nombre: res.nombre,
                variante: res.variante,
                unidad: res.unidad,
                cantidad_milli: res.cantidad_milli,
                precio_unit_centavos: res.precio_centavos,
                precio_orig_centavos: res.precio_centavos,
                costo_unit_centavos: res.costo_centavos,
                alicuota_iva_bps: res.alicuota_iva_bps,
                nota: "",
              },
            ];
        setLineas(nuevas);
        await guardarCarritoActivo({
          lineas: nuevas,
          descuento_bps: descuentoPct * 100,
          cliente_id: clienteId,
          nota,
          presupuesto_origen_id: presupuestoId,
        });
        setAviso({
          tipo: "ok",
          texto: `Escaneado (${res.origen}): ${res.nombre} (+${formatearMilesimasEs(res.cantidad_milli)} ${res.unidad}).`,
        });
      } catch {
        setAviso({ tipo: "err", texto: `Error al resolver el código "${codigo}".` });
      }
    },
    [lineas, descuentoPct, clienteId, nota, presupuestoId],
  );

  useEscanerHidGlobal((codigo) => {
    void manejarCodigoEscaneado(codigo);
  }, true);

  async function manejarBuscar(ev: FormEvent) {
    ev.preventDefault();
    const res = await listarProductosPos(busqueda);
    setProductos(res);
  }

  async function manejarCobrar() {
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "El cobro atómico ACID se ejecuta en la app de escritorio." });
      return;
    }
    if (lineas.length === 0) {
      setAviso({ tipo: "err", texto: "Agregá al menos un producto al ticket." });
      return;
    }
    const pagos =
      tramos.length === 1
        ? [{ medio_pago_codigo: tramos[0]?.codigo ?? "efectivo", monto_centavos: totalNeto, cuotas: 1, referencia: "" }]
        : tramos.map((t) => ({
            medio_pago_codigo: t.codigo,
            monto_centavos: parsearCentavosEs(t.montoTexto) ?? 0,
            cuotas: 1,
            referencia: "",
          }));
    const abonado = abonadoTexto.trim() ? (parsearCentavosEs(abonadoTexto) ?? 0) : 0;

    try {
      const venta = await confirmarVenta({
        items: lineas.map((l) => ({
          producto_id: l.producto_id,
          sku: l.sku,
          nombre: l.nombre,
          variante: l.variante,
          unidad: l.unidad,
          cantidad_milli: l.cantidad_milli,
          precio_unit_centavos: l.precio_unit_centavos,
          costo_unit_centavos: l.costo_unit_centavos,
          alicuota_iva_bps: l.alicuota_iva_bps,
          nota: l.nota,
        })),
        pagos,
        descuento_bps: descuentoPct * 100,
        cliente_id: clienteId,
        abonado_centavos: abonado,
        nota,
        presupuesto_origen_id: presupuestoId,
        clave_sesion_carrito: "caja-1",
        autorizado_por_supervisor: false,
      });
      await cargarInicial();
      setAbonadoTexto("");
      setTramos([{ id: "p-1", codigo: medios[0]?.codigo ?? "efectivo", montoTexto: "" }]);
      setAviso({
        tipo: "ok",
        texto: `Venta #${venta.id} confirmada por ${formatearCentavosEs(venta.total_centavos)}. Vuelto: ${formatearCentavosEs(venta.vuelto_centavos)}.`,
      });
    } catch (err) {
      const msg =
        err && typeof err === "object" && "mensaje" in err
          ? String((err as { mensaje: unknown }).mensaje)
          : "No se pudo confirmar la venta.";
      setAviso({ tipo: "err", texto: msg });
    }
  }

  async function manejarAparcar() {
    if (!enEntornoTauri() || lineas.length === 0) return;
    const res = await aparcarCarrito("", {
      lineas,
      descuento_bps: descuentoPct * 100,
      cliente_id: clienteId,
      nota,
      presupuesto_origen_id: presupuestoId,
    });
    setLineas(res.activo.lineas);
    setEsperas(res.esperas);
    setAviso({ tipo: "ok", texto: "Ticket puesto en espera." });
  }

  async function manejarGuardarPresupuesto() {
    if (!enEntornoTauri() || lineas.length === 0) return;
    await guardarPresupuesto({
      id: null,
      valido_dias: 7,
      cliente_id: clienteId,
      descuento_bps: descuentoPct * 100,
      nota,
      items: lineas.map((l) => ({
        producto_id: l.producto_id,
        sku: l.sku,
        nombre: l.nombre,
        variante: l.variante,
        unidad: l.unidad,
        cantidad_milli: l.cantidad_milli,
        precio_unit_centavos: l.precio_unit_centavos,
        costo_unit_centavos: l.costo_unit_centavos,
        total_linea_centavos: Math.round((l.precio_unit_centavos * l.cantidad_milli) / 1000),
      })),
    });
    setAviso({ tipo: "ok", texto: "Presupuesto guardado con vencimiento real." });
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Punto de Venta (POS)</h1>
        <p>Carrito persistido en SQLite, pagos N-mixtos dinámicos y vuelto exacto.</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <div className="pos-grid">
        <section className="card form-stack" aria-label="Catálogo de productos">
          <form onSubmit={(e) => void manejarBuscar(e)} className="acciones-fila">
            <input
              type="search"
              placeholder="Buscar por nombre, SKU o código de barras…"
              aria-label="Buscar producto"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <button type="submit" className="btn btn-sm">
              Buscar
            </button>
          </form>

          {productos.length === 0 ? (
            <p className="texto-suave">
              No hay productos cargados todavía. Podés migrar tu respaldo desde Fundación o
              cargarlos en la Fase 3.
            </p>
          ) : (
            <div className="modulos-grid">
              {productos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="modulo-check"
                  onClick={() => void agregarProducto(p)}
                >
                  <Plus size={16} aria-hidden="true" />
                  <div style={{ textAlign: "left", minWidth: 0 }}>
                    <strong>{p.nombre}</strong>
                    <span className="mono">
                      {p.sku} · {formatearCentavosEs(p.precio_centavos)} · Stock{" "}
                      {formatearMilesimasEs(p.stock_milli)} {p.unidad}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {esperas.length > 0 && (
            <div className="acciones-fila">
              <strong>En espera:</strong>
              {esperas.map((es) => (
                <button
                  key={es.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const res = await retomarCarrito(es.id);
                    setLineas(res.activo.lineas);
                    setEsperas(res.esperas);
                  }}
                >
                  Retomar {es.etiqueta} ({es.estado.lineas.length})
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="card form-stack" aria-label="Ticket actual">
          <div className="card-head">
            <h2>
              <ShoppingCart size={18} aria-hidden="true" /> Ticket ({lineas.length})
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => void manejarAparcar()}>
              <Pause size={14} aria-hidden="true" />
              <span>En espera</span>
            </button>
          </div>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Ítem</th>
                  <th>Cant.</th>
                  <th>Subtotal</th>
                  <th aria-label="Quitar" />
                </tr>
              </thead>
              <tbody>
                {lineas.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="texto-suave">
                      Ticket vacío.
                    </td>
                  </tr>
                ) : (
                  lineas.map((l) => (
                    <tr key={l.linea_id}>
                      <td>{l.nombre}</td>
                      <td className="mono">
                        {formatearMilesimasEs(l.cantidad_milli)} {l.unidad}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {formatearCentavosEs(
                          Math.round((l.precio_unit_centavos * l.cantidad_milli) / 1000),
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Quitar ${l.nombre}`}
                          onClick={() =>
                            void persistir(lineas.filter((x) => x.linea_id !== l.linea_id))
                          }
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="form-grid">
            <div className="campo">
              <label htmlFor="pos-cliente">Cliente</label>
              <select
                id="pos-cliente"
                value={clienteId ?? ""}
                onChange={(e) => setClienteId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Consumidor final</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="pos-desc">Descuento (%)</label>
              <input
                id="pos-desc"
                type="number"
                min={0}
                max={100}
                value={descuentoPct}
                onChange={(e) => setDescuentoPct(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="form-stack">
            {tramos.map((t, idx) => (
              <div key={t.id} className="acciones-fila">
                <select
                  aria-label={`Medio de pago ${idx + 1}`}
                  value={t.codigo}
                  onChange={(e) =>
                    setTramos((prev) =>
                      prev.map((x) => (x.id === t.id ? { ...x, codigo: e.target.value } : x)),
                    )
                  }
                >
                  {medios.map((m) => (
                    <option key={m.codigo} value={m.codigo}>
                      {m.nombre}
                    </option>
                  ))}
                </select>
                {tramos.length > 1 && (
                  <input
                    type="text"
                    placeholder="Monto $"
                    value={t.montoTexto}
                    onChange={(e) =>
                      setTramos((prev) =>
                        prev.map((x) => (x.id === t.id ? { ...x, montoTexto: e.target.value } : x)),
                      )
                    }
                  />
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setTramos((prev) => [
                  ...prev,
                  {
                    id: `p-${Date.now()}`,
                    codigo: medios[1]?.codigo ?? "qr",
                    montoTexto: "",
                  },
                ])
              }
            >
              + Agregar medio de pago (N-mixto)
            </button>
          </div>

          <div className="campo">
            <label htmlFor="pos-abonado">Efectivo abonado (calcula vuelto)</label>
            <input
              id="pos-abonado"
              type="text"
              placeholder="Ej.: 20000"
              value={abonadoTexto}
              onChange={(e) => setAbonadoTexto(e.target.value)}
            />
          </div>

          <div className="metric-cell">
            <div className="metric-lbl">Total a cobrar</div>
            <div className="metric-val">{formatearCentavosEs(totalNeto)}</div>
          </div>

          <div className="acciones-fila">
            <button type="button" className="btn btn-primario" onClick={() => void manejarCobrar()}>
              Confirmar venta
            </button>
            <button type="button" className="btn" onClick={() => void manejarGuardarPresupuesto()}>
              Guardar presupuesto
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
