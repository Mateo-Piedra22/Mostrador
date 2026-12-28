import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Pause, Plus, ShieldCheck, ShoppingCart, Trash2 } from "lucide-react";
import { ModalSupervisor } from "./ModalSupervisor";
import { resolverCodigoBarrasPos, useEscanerHidGlobal } from "../lib/catalogo";
import { useSesion } from "../lib/ContextoSesion";
import {
  aplicarBpsHalfUp,
  calcularTotalLinea,
  formatearBpsEs,
  formatearCentavosEs,
  formatearMilesimasEs,
  parsearBpsEs,
  parsearCentavosEs,
} from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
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
  cuotas: number;
  referencia: string;
}

/** Punto de Venta operativo con carrito persistido en SQLite, aritmética exacta y RBAC real. */
export function PanelPos() {
  const { puede } = useSesion();
  const puedeDescuento = puede("pos.discount");

  const [busqueda, setBusqueda] = useState("");
  const [productos, setProductos] = useState<ProductoPos[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [lineas, setLineas] = useState<LineaCarrito[]>([]);
  const [esperas, setEsperas] = useState<CarritoEspera[]>([]);
  const [descuentoTexto, setDescuentoTexto] = useState("0");
  const [clienteId, setClienteId] = useState<number | null>(null);
  const [nota, setNota] = useState("");
  const [presupuestoId, setPresupuestoId] = useState<number | null>(null);
  const [tramos, setTramos] = useState<TramoPagoUi[]>([
    { id: "p-1", codigo: "efectivo", montoTexto: "", cuotas: 1, referencia: "" },
  ]);
  const [abonadoTexto, setAbonadoTexto] = useState("");
  const [tokenAutorizacion, setTokenAutorizacion] = useState<string | null>(null);
  const [autorizadoPor, setAutorizadoPor] = useState<string | null>(null);
  const [modalSupAbierto, setModalSupAbierto] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  // Ref para serializar escaneos HID rápidos sin perder ítems por closures stale.
  const lineasRef = useRef<LineaCarrito[]>(lineas);
  lineasRef.current = lineas;

  const descuentoBps = useMemo(() => {
    const parsed = parsearBpsEs(descuentoTexto, false);
    if (parsed === null) return 0;
    return Math.min(10_000, Math.max(0, parsed));
  }, [descuentoTexto]);

  const cargarInicial = useCallback(async () => {
    try {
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
      lineasRef.current = ce.activo.lineas;
      setEsperas(ce.esperas);
      setDescuentoTexto(
        ce.activo.descuento_bps === 0
          ? "0"
          : formatearBpsEs(ce.activo.descuento_bps, 2).replace("%", ""),
      );
      setClienteId(ce.activo.cliente_id);
      setNota(ce.activo.nota);
      setPresupuestoId(ce.activo.presupuesto_origen_id);
      if (mps[0]) {
        const primerCodigo = mps[0].codigo;
        setTramos((prev) =>
          prev.length === 1 && !mps.some((m) => m.codigo === prev[0]?.codigo)
            ? [{ id: "p-1", codigo: primerCodigo, montoTexto: "", cuotas: 1, referencia: "" }]
            : prev,
        );
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar el punto de venta."),
      });
    }
  }, []);

  useEffect(() => {
    void cargarInicial();
  }, [cargarInicial]);

  const subtotal = useMemo(
    () =>
      lineas.reduce(
        (acc, l) => acc + calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
        0,
      ),
    [lineas],
  );
  const descuentoCentavos = useMemo(
    () => aplicarBpsHalfUp(subtotal, descuentoBps),
    [subtotal, descuentoBps],
  );
  const baseNeta = Math.max(0, subtotal - descuentoCentavos);

  // Ajuste por medio de pago en vivo cuando hay un único tramo.
  const ajustePagoCentavos = useMemo(() => {
    if (tramos.length !== 1) return 0;
    const medio = medios.find((m) => m.codigo === tramos[0]?.codigo);
    if (!medio || medio.ajuste_bps === 0) return 0;
    return aplicarBpsHalfUp(baseNeta, medio.ajuste_bps);
  }, [tramos, medios, baseNeta]);

  const totalNeto = Math.max(0, baseNeta + ajustePagoCentavos);

  const abonadoCentavos = useMemo(
    () => (abonadoTexto.trim() ? parsearCentavosEs(abonadoTexto) : null),
    [abonadoTexto],
  );
  const vueltoPrevio = useMemo(() => {
    if (abonadoCentavos === null || abonadoCentavos < totalNeto) return null;
    return abonadoCentavos - totalNeto;
  }, [abonadoCentavos, totalNeto]);

  const persistir = useCallback(
    async (
      nuevasLineas: LineaCarrito[],
      descBps = descuentoBps,
      cli = clienteId,
      n = nota,
      presId = presupuestoId,
    ) => {
      lineasRef.current = nuevasLineas;
      setLineas(nuevasLineas);
      try {
        await guardarCarritoActivo({
          lineas: nuevasLineas,
          descuento_bps: descBps,
          cliente_id: cli,
          nota: n,
          presupuesto_origen_id: presId,
        });
      } catch (err) {
        setAviso({
          tipo: "err",
          texto: extraerMensajeError(err, "No se pudo guardar el carrito en SQLite."),
        });
      }
    },
    [descuentoBps, clienteId, nota, presupuestoId],
  );

  async function agregarProducto(p: ProductoPos) {
    const actuales = lineasRef.current;
    const existente = actuales.find((l) => l.producto_id === p.id);
    const nuevas = existente
      ? actuales.map((l) =>
          l.linea_id === existente.linea_id
            ? { ...l, cantidad_milli: l.cantidad_milli + p.paso_milli }
            : l,
        )
      : [
          ...actuales,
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
            costo_unit_centavos: p.costo_centavos,
            alicuota_iva_bps: p.alicuota_iva_bps,
            nota: "",
          },
        ];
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
        const actuales = lineasRef.current;
        const existente = actuales.find((l) => l.producto_id === res.producto_id);
        const nuevas: LineaCarrito[] = existente
          ? actuales.map((l) =>
              l.linea_id === existente.linea_id
                ? { ...l, cantidad_milli: l.cantidad_milli + res.cantidad_milli }
                : l,
            )
          : [
              ...actuales,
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
        await persistir(nuevas);
        setAviso({
          tipo: "ok",
          texto: `Escaneado (${res.origen}): ${res.nombre} (+${formatearMilesimasEs(res.cantidad_milli)} ${res.unidad}).`,
        });
      } catch (err) {
        setAviso({
          tipo: "err",
          texto: extraerMensajeError(err, `Error al resolver el código "${codigo}".`),
        });
      }
    },
    [persistir],
  );

  useEscanerHidGlobal((codigo) => {
    void manejarCodigoEscaneado(codigo);
  }, true);

  async function manejarBuscar(ev: FormEvent) {
    ev.preventDefault();
    try {
      const res = await listarProductosPos(busqueda);
      setProductos(res);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo buscar productos."),
      });
    }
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
    if (descuentoBps > 0 && !puedeDescuento && !tokenAutorizacion) {
      setModalSupAbierto(true);
      setAviso({
        tipo: "info",
        texto: "Se requiere autorización de supervisor para aplicar el descuento.",
      });
      return;
    }
    const pagos =
      tramos.length === 1
        ? [
            {
              medio_pago_codigo: tramos[0]?.codigo ?? "efectivo",
              monto_centavos: totalNeto,
              cuotas: tramos[0]?.cuotas ?? 1,
              referencia: tramos[0]?.referencia ?? "",
            },
          ]
        : tramos.map((t) => ({
            medio_pago_codigo: t.codigo,
            monto_centavos: parsearCentavosEs(t.montoTexto) ?? 0,
            cuotas: t.cuotas,
            referencia: t.referencia,
          }));
    const abonado = abonadoCentavos ?? 0;

    try {
      const venta = await confirmarVenta({
        items: lineas.map((l) => ({
          producto_id: l.producto_id,
          variante_id: l.variante_id ?? null,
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
        descuento_bps: descuentoBps,
        cliente_id: clienteId,
        abonado_centavos: abonado,
        nota,
        presupuesto_origen_id: presupuestoId,
        clave_sesion_carrito: "caja-1",
        token_autorizacion: tokenAutorizacion,
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      await cargarInicial();
      setAbonadoTexto("");
      setTramos([
        { id: "p-1", codigo: medios[0]?.codigo ?? "efectivo", montoTexto: "", cuotas: 1, referencia: "" },
      ]);
      setAviso({
        tipo: "ok",
        texto: `Venta #${venta.id} confirmada por ${formatearCentavosEs(venta.total_centavos)}. Vuelto: ${formatearCentavosEs(venta.vuelto_centavos)}.`,
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo confirmar la venta."),
      });
    }
  }

  async function manejarAparcar() {
    if (!enEntornoTauri() || lineas.length === 0) return;
    try {
      const res = await aparcarCarrito("", {
        lineas,
        descuento_bps: descuentoBps,
        cliente_id: clienteId,
        nota,
        presupuesto_origen_id: presupuestoId,
      });
      lineasRef.current = res.activo.lineas;
      setLineas(res.activo.lineas);
      setEsperas(res.esperas);
      setAviso({ tipo: "ok", texto: "Ticket puesto en espera." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo poner el ticket en espera."),
      });
    }
  }

  async function manejarGuardarPresupuesto() {
    if (!enEntornoTauri() || lineas.length === 0) return;
    try {
      await guardarPresupuesto({
        id: null,
        valido_dias: 7,
        cliente_id: clienteId,
        descuento_bps: descuentoBps,
        nota,
        token_autorizacion: tokenAutorizacion,
        items: lineas.map((l) => ({
          producto_id: l.producto_id,
          sku: l.sku,
          nombre: l.nombre,
          variante: l.variante,
          unidad: l.unidad,
          cantidad_milli: l.cantidad_milli,
          precio_unit_centavos: l.precio_unit_centavos,
          costo_unit_centavos: l.costo_unit_centavos,
          total_linea_centavos: calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
        })),
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      setAviso({ tipo: "ok", texto: "Presupuesto guardado con vencimiento real." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el presupuesto."),
      });
    }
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
              cargarlos en Catálogo y Precios.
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
                  <Plus size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <div style={{ textAlign: "left", minWidth: 0 }}>
                    <strong dir="auto">{p.nombre}</strong>
                    <span className="mono" style={{ overflowWrap: "anywhere" }}>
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
                    try {
                      const res = await retomarCarrito(es.id);
                      lineasRef.current = res.activo.lineas;
                      setLineas(res.activo.lineas);
                      setEsperas(res.esperas);
                    } catch (err) {
                      setAviso({
                        tipo: "err",
                        texto: extraerMensajeError(err, "No se pudo retomar el ticket en espera."),
                      });
                    }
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
                      <td dir="auto">{l.nombre}</td>
                      <td className="mono">
                        {formatearMilesimasEs(l.cantidad_milli)} {l.unidad}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {formatearCentavosEs(
                          calcularTotalLinea(l.precio_unit_centavos, l.cantidad_milli),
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
                onChange={(e) => {
                  const next = e.target.value ? Number(e.target.value) : null;
                  setClienteId(next);
                  void persistir(lineasRef.current, descuentoBps, next, nota);
                }}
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
              <div className="input-con-boton">
                <input
                  id="pos-desc"
                  type="text"
                  inputMode="decimal"
                  disabled={!puedeDescuento && !tokenAutorizacion}
                  value={descuentoTexto}
                  onChange={(e) => {
                    const txt = e.target.value;
                    setDescuentoTexto(txt);
                    const bps = parsearBpsEs(txt, false);
                    if (bps !== null && bps <= 10_000) {
                      void persistir(lineasRef.current, bps, clienteId, nota);
                    }
                  }}
                />
                {!puedeDescuento && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setModalSupAbierto(true)}
                    title="Solicitar autorización de supervisor para aplicar descuento"
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>{tokenAutorizacion ? "Autorizado" : "Autorizar"}</span>
                  </button>
                )}
              </div>
              {autorizadoPor && (
                <small className="texto-suave">Autorizado por {autorizadoPor}.</small>
              )}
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
                      {m.ajuste_bps !== 0
                        ? ` (${m.ajuste_bps > 0 ? "+" : ""}${formatearBpsEs(m.ajuste_bps, 1)})`
                        : ""}
                    </option>
                  ))}
                </select>
                {tramos.length > 1 && (
                  <>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Monto $"
                      aria-label={`Monto tramo ${idx + 1}`}
                      value={t.montoTexto}
                      onChange={(e) =>
                        setTramos((prev) =>
                          prev.map((x) => (x.id === t.id ? { ...x, montoTexto: e.target.value } : x)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Quitar medio de pago ${idx + 1}`}
                      onClick={() => setTramos((prev) => prev.filter((x) => x.id !== t.id))}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </>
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
                    cuotas: 1,
                    referencia: "",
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
              inputMode="decimal"
              placeholder="Ej.: 20000"
              value={abonadoTexto}
              onChange={(e) => setAbonadoTexto(e.target.value)}
            />
            {vueltoPrevio !== null && (
              <small className="texto-suave mono">
                Vuelto estimado: {formatearCentavosEs(vueltoPrevio)}
              </small>
            )}
          </div>

          <div className="metric-cell">
            <div className="metric-lbl">Total a cobrar</div>
            <div className="metric-val">{formatearCentavosEs(totalNeto)}</div>
            {(descuentoCentavos > 0 || ajustePagoCentavos !== 0) && (
              <div className="metric-sub mono">
                Subtotal: {formatearCentavosEs(subtotal)}
                {descuentoCentavos > 0 ? ` · Desc.: -${formatearCentavosEs(descuentoCentavos)}` : ""}
                {ajustePagoCentavos !== 0
                  ? ` · Medio: ${ajustePagoCentavos > 0 ? "+" : ""}${formatearCentavosEs(ajustePagoCentavos)}`
                  : ""}
              </div>
            )}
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

      <ModalSupervisor
        abierto={modalSupAbierto}
        permiso="pos.discount"
        titulo="Autorizar descuento en POS"
        descripcion="Ingresá credenciales de un supervisor para habilitar el descuento en este ticket."
        onAutorizado={(res) => {
          setTokenAutorizacion(res.token_autorizacion);
          setAutorizadoPor(res.supervisor_nombre);
          setModalSupAbierto(false);
          setAviso({
            tipo: "ok",
            texto: `Descuento autorizado por ${res.supervisor_nombre} (válido para este cobro).`,
          });
        }}
        onCerrar={() => setModalSupAbierto(false)}
      />
    </div>
  );
}
