import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Pause, Printer, ShieldCheck, ShoppingCart, Trash2 } from "lucide-react";
import { MiniaturaProducto } from "./catalogo/SelectorImagenProducto";
import { type DatosComprobante } from "./comprobantes/ComprobanteImprimible";
import { ModalComprobante } from "./comprobantes/ModalComprobante";
import { ModalSupervisor } from "./ModalSupervisor";
import {
  guardarProducto,
  listarListasPrecios,
  obtenerImagenDataUrl,
  reproducirBeepEscaner,
  resolverCodigoBarrasPos,
  useEscanerHidGlobal,
  type ListaPrecio,
} from "../lib/catalogo";
import { usePerfil } from "../lib/ContextoPerfil";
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
import { comprobanteDtoADatos, ventaAComprobante } from "../lib/impresion_helpers";
import { extraerMensajeError } from "../lib/ipc";
import { imprimirVentaTicket, obtenerComprobanteVenta } from "../lib/reportes_impresion";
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
  const { perfil, moduloActivo } = usePerfil();
  const listasActivas = moduloActivo("mod_listas_precios");
  const { puede } = useSesion();
  const puedeDescuento = puede("pos.discount");
  const puedeAltaRapida = puede("catalog.edit");

  const [busqueda, setBusqueda] = useState("");
  const [productos, setProductos] = useState<ProductoPos[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [listasPrecios, setListasPrecios] = useState<ListaPrecio[]>([]);
  const [listaPrecioId, setListaPrecioId] = useState<number | null>(null);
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
  const [ultimaVenta, setUltimaVenta] = useState<DatosComprobante | null>(null);
  const [modalCompAbierto, setModalCompAbierto] = useState(false);
  const [lineaFlashId, setLineaFlashId] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsPedidosRef = useRef<Set<string>>(new Set());

  // Alta rápida cuando un código escaneado no existe en catálogo
  const [altaCodigo, setAltaCodigo] = useState<string | null>(null);
  const [altaNombre, setAltaNombre] = useState("");
  const [altaPrecio, setAltaPrecio] = useState("");
  const altaDlgRef = useRef<HTMLDialogElement>(null);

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
      const [prods, mps, clis, ce, lsts] = await Promise.all([
        listarProductosPos(),
        listarMediosPago(true),
        listarClientes(),
        obtenerCarritoYEsperas("caja-1"),
        listarListasPrecios().catch(() => []),
      ]);
      setProductos(prods);
      setMedios(mps);
      setClientes(clis);
      setListasPrecios(lsts);
      for (const p of prods) {
        if (p.imagen_hash && !thumbsPedidosRef.current.has(p.imagen_hash)) {
          const h = p.imagen_hash;
          thumbsPedidosRef.current.add(h);
          void obtenerImagenDataUrl(h, "thumb")
            .then((url) => {
              if (url) setThumbs((prev) => ({ ...prev, [h]: url }));
            })
            .catch(() => {});
        }
      }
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
          reproducirBeepEscaner("error");
          if (puedeAltaRapida) {
            setAltaCodigo(codigo);
            setAltaNombre("");
            setAltaPrecio("");
            setAviso({
              tipo: "info",
              texto: `Código "${codigo}" no encontrado. Podés darlo de alta rápido sin perder el carrito.`,
            });
          } else {
            setAviso({
              tipo: "err",
              texto: `No se encontró un producto para el código "${codigo}".`,
            });
          }
          return;
        }
        const actuales = lineasRef.current;
        const existente = actuales.find((l) => l.producto_id === res.producto_id);
        const nuevaLineaId =
          existente?.linea_id ?? `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nuevas: LineaCarrito[] = existente
          ? actuales.map((l) =>
              l.linea_id === existente.linea_id
                ? { ...l, cantidad_milli: l.cantidad_milli + res.cantidad_milli }
                : l,
            )
          : [
              ...actuales,
              {
                linea_id: nuevaLineaId,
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
        setLineaFlashId(nuevaLineaId);
        reproducirBeepEscaner("ok");
        window.setTimeout(() => setLineaFlashId(null), 900);
        setAviso({
          tipo: "ok",
          texto: `Escaneado (${res.origen}): ${res.nombre} (+${formatearMilesimasEs(res.cantidad_milli)} ${res.unidad}).`,
        });
      } catch (err) {
        reproducirBeepEscaner("error");
        setAviso({
          tipo: "err",
          texto: extraerMensajeError(err, `Error al resolver el código "${codigo}".`),
        });
      }
    },
    [persistir, puedeAltaRapida],
  );

  // Atajo F10 para reimprimir último ticket
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "F10" && ultimaVenta) {
        ev.preventDefault();
        setModalCompAbierto(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ultimaVenta]);

  // Control del diálogo de alta rápida
  useEffect(() => {
    const dlg = altaDlgRef.current;
    if (!dlg) return;
    if (altaCodigo !== null && !dlg.open) dlg.showModal();
    if (altaCodigo === null && dlg.open) dlg.close();
  }, [altaCodigo]);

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
        lista_precio_id: listasActivas ? listaPrecioId : null,
        abonado_centavos: abonado,
        nota,
        presupuesto_origen_id: presupuestoId,
        clave_sesion_carrito: "caja-1",
        token_autorizacion: tokenAutorizacion,
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      if (enEntornoTauri()) {
        try {
          const dto = await obtenerComprobanteVenta(venta.id);
          setUltimaVenta(comprobanteDtoADatos(dto, "venta"));
        } catch {
          setUltimaVenta(ventaAComprobante(venta, perfil, "venta"));
        }
      } else {
        setUltimaVenta(ventaAComprobante(venta, perfil, "venta"));
      }
      await cargarInicial();
      setAbonadoTexto("");
      setTramos([
        { id: "p-1", codigo: medios[0]?.codigo ?? "efectivo", montoTexto: "", cuotas: 1, referencia: "" },
      ]);
      const adv = venta.advertencia_impresion ? ` · Aviso impresión: ${venta.advertencia_impresion}` : "";
      setAviso({
        tipo: venta.advertencia_impresion ? "info" : "ok",
        texto: `Venta #${venta.id} confirmada por ${formatearCentavosEs(venta.total_centavos)}. Vuelto: ${formatearCentavosEs(venta.vuelto_centavos)}.${adv}`,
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
              data-scanner-ok="true"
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
                  <MiniaturaProducto
                    src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                    alt={p.imagen_alt || p.nombre}
                    nombre={p.nombre}
                    tamano={40}
                  />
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
                    <tr
                      key={l.linea_id}
                      className={lineaFlashId === l.linea_id ? "item-recien-agregado" : undefined}
                    >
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
            {listasActivas && listasPrecios.length > 0 && (
              <div className="campo">
                <label htmlFor="pos-lista">Lista de precios</label>
                <select
                  id="pos-lista"
                  value={listaPrecioId ?? ""}
                  onChange={(e) =>
                    setListaPrecioId(e.target.value ? Number(e.target.value) : null)
                  }
                >
                  <option value="">Precio base</option>
                  {listasPrecios.map((lp) => (
                    <option key={lp.id} value={lp.id}>
                      {lp.nombre} ({formatearBpsEs(lp.ajuste_bps, 1)})
                    </option>
                  ))}
                </select>
              </div>
            )}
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
            {ultimaVenta && (
              <button type="button" className="btn btn-sm" onClick={() => setModalCompAbierto(true)}>
                <Printer size={14} aria-hidden="true" />
                <span>Último ticket (F10)</span>
              </button>
            )}
          </div>
        </section>
      </div>

      <ModalComprobante
        abierto={modalCompAbierto}
        datos={ultimaVenta}
        anchoInicial={perfil.ancho_ticket}
        titulo={ultimaVenta ? `Comprobante #${ultimaVenta.id}` : "Comprobante"}
        onCerrar={() => setModalCompAbierto(false)}
        onImprimirDirecto={
          enEntornoTauri() && ultimaVenta
            ? (ancho, esCambio) => imprimirVentaTicket(ultimaVenta.id, ancho, esCambio)
            : undefined
        }
      />

      <dialog
        ref={altaDlgRef}
        className="modal"
        aria-labelledby="titulo-alta-rapida"
        onCancel={(e) => {
          e.preventDefault();
          setAltaCodigo(null);
        }}
      >
        <div className="modal-head">
          <h2 id="titulo-alta-rapida">Alta rápida de producto</h2>
        </div>
        <form
          className="modal-body form-stack"
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!altaCodigo) return;
            const precioC = parsearCentavosEs(altaPrecio);
            if (!precioC || precioC <= 0) {
              setAviso({ tipo: "err", texto: "Ingresá un precio de venta válido." });
              return;
            }
            try {
              const guardado = await guardarProducto({
                id: null,
                sku: altaCodigo,
                nombre: altaNombre.trim(),
                variante: "",
                marca: "",
                ubicacion: "",
                categoria_id: null,
                proveedor_id: null,
                unidad_id: null,
                alicuota_iva_id: null,
                costo_centavos: null,
                precio_centavos: precioC,
                stock_milli: 0,
                stock_min_milli: 0,
                stock_obj_milli: 0,
                controla_stock: true,
                es_pesable: false,
                es_combo: false,
                favorito: false,
                activo: true,
                codigos: [
                  {
                    id: 0,
                    codigo: altaCodigo,
                    es_principal: true,
                    cantidad_bulto_milli: 1000,
                  },
                ],
                variantes: [],
                lotes: [],
                combo_componentes: [],
              });
              setAltaCodigo(null);
              const prod = guardado.producto;
              await persistir([
                ...lineasRef.current,
                {
                  linea_id: `ln-${Date.now()}`,
                  producto_id: prod.id,
                  sku: prod.sku,
                  nombre: prod.nombre,
                  variante: "",
                  unidad: prod.unidad_codigo || "un",
                  cantidad_milli: 1000,
                  precio_unit_centavos: prod.precio_centavos,
                  precio_orig_centavos: prod.precio_centavos,
                  costo_unit_centavos: prod.costo_centavos,
                  alicuota_iva_bps: prod.alicuota_iva_bps,
                  nota: "",
                },
              ]);
              setAviso({ tipo: "ok", texto: `Producto "${prod.nombre}" creado y agregado al ticket.` });
            } catch (err) {
              setAviso({
                tipo: "err",
                texto: extraerMensajeError(err, "No se pudo dar de alta el producto."),
              });
            }
          }}
        >
          <p className="texto-suave">
            Código escaneado: <strong className="mono">{altaCodigo}</strong>. Se conservarán los
            ítems actuales del ticket.
          </p>
          <div className="campo">
            <label htmlFor="alta-rapida-nom">Nombre</label>
            <input
              id="alta-rapida-nom"
              type="text"
              required
              value={altaNombre}
              onChange={(e) => setAltaNombre(e.target.value)}
            />
          </div>
          <div className="campo">
            <label htmlFor="alta-rapida-precio">Precio de venta ($)</label>
            <input
              id="alta-rapida-precio"
              type="text"
              inputMode="decimal"
              required
              value={altaPrecio}
              onChange={(e) => setAltaPrecio(e.target.value)}
            />
          </div>
          <div className="modal-foot" style={{ padding: 0, border: 0 }}>
            <button type="button" className="btn" onClick={() => setAltaCodigo(null)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primario">
              Crear y agregar
            </button>
          </div>
        </form>
      </dialog>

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
