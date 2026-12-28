import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Edit3, Plus, ShoppingBag, Truck } from "lucide-react";
import { DrawerProveedor } from "./compras/DrawerProveedor";
import { FormNuevaCompra } from "./compras/FormNuevaCompra";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { Select } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { TablaDatos } from "./ui/TablaDatos";
import { Tabs } from "./ui/Tabs";
import { usePerfil } from "../lib/ContextoPerfil";
import {
  listarCompras,
  listarMovimientosProveedor,
  listarProveedores,
  registrarPagoProveedor,
  type CompraResumen,
  type Proveedor,
  type ProveedorMovimiento,
} from "../lib/catalogo";
import { formatearCentavosEs, parsearCentavosEs } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados } from "../lib/navegacion";
import { normalizarTextoBusqueda } from "../lib/soporte";

type TabCompras = "compras" | "proveedores";

export function PanelCompras() {
  const { moduloActivo } = usePerfil();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");

  const [tab, setTab] = useState<TabCompras>("compras");
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [compras, setCompras] = useState<CompraResumen[]>([]);
  const [provDetalle, setProvDetalle] = useState<Proveedor | null>(null);
  const [movimientosProv, setMovimientosProv] = useState<ProveedorMovimiento[]>([]);
  const [provASaldar, setProvASaldar] = useState<Proveedor | null>(null);
  const [drawerProvAbierto, setDrawerProvAbierto] = useState(false);
  const [provAEditar, setProvAEditar] = useState<Proveedor | null>(null);
  const [procesandoSaldo, setProcesandoSaldo] = useState(false);

  // Pago parcial proveedor
  const [pagoParcialMonto, setPagoParcialMonto] = useState("");
  const [pagoParcialNota, setPagoParcialNota] = useState("");
  const [pagoParcialDeCaja, setPagoParcialDeCaja] = useState(false);

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );
  const [busqProv, setBusqProv] = useState("");
  const [soloProvSaldo, setSoloProvSaldo] = useState(false);
  const [busqCompra, setBusqCompra] = useState("");
  const [filtroOrigenCompra, setFiltroOrigenCompra] = useState<"" | "caja" | "cta_cte">("");

  const cargar = useCallback(async () => {
    try {
      const [provs, cmps] = await Promise.all([listarProveedores(), listarCompras(50)]);
      setProveedores(provs);
      setCompras(cmps);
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

  const proveedoresFiltrados = useMemo(() => {
    const q = normalizarTextoBusqueda(busqProv);
    return proveedores.filter((p) => {
      if (soloProvSaldo && p.saldo_centavos <= 0) return false;
      if (!q) return true;
      return (
        normalizarTextoBusqueda(p.nombre).includes(q) ||
        normalizarTextoBusqueda(p.cuit).includes(q) ||
        normalizarTextoBusqueda(p.telefono).includes(q)
      );
    });
  }, [proveedores, busqProv, soloProvSaldo]);

  const comprasFiltradas = useMemo(() => {
    const q = normalizarTextoBusqueda(busqCompra);
    return compras.filter((c) => {
      if (filtroOrigenCompra === "caja" && !c.pagado_de_caja) return false;
      if (filtroOrigenCompra === "cta_cte" && c.pagado_de_caja) return false;
      if (!q) return true;
      return (
        normalizarTextoBusqueda(c.proveedor_nombre).includes(q) ||
        normalizarTextoBusqueda(c.nro_comprobante).includes(q) ||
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

  async function manejarVerCtaCte(p: Proveedor) {
    try {
      const movs = await listarMovimientosProveedor(p.id);
      setProvDetalle(p);
      setMovimientosProv(movs);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo consultar la cuenta corriente."),
      });
    }
  }

  async function manejarPagoParcial(ev: FormEvent) {
    ev.preventDefault();
    if (!provDetalle || procesandoSaldo) return;
    const montoC = parsearCentavosEs(pagoParcialMonto);
    if (!montoC || montoC <= 0) {
      setMensaje({ tipo: "err", texto: "Ingresá un monto positivo para el pago." });
      return;
    }
    setProcesandoSaldo(true);
    try {
      await registrarPagoProveedor(
        provDetalle.id,
        montoC,
        pagoParcialNota || "Pago parcial desde panel",
        pagoParcialDeCaja,
      );
      setPagoParcialMonto("");
      setPagoParcialNota("");
      emitirDatosActualizados();
      setMensaje({ tipo: "ok", texto: "Pago parcial registrado." });
      const snap = provDetalle;
      await cargar();
      await manejarVerCtaCte(snap);
    } catch (err) {
      setMensaje({ tipo: "err", texto: extraerMensajeError(err, "No se pudo registrar el pago.") });
    } finally {
      setProcesandoSaldo(false);
    }
  }

  async function confirmarSaldar(motivo: string) {
    if (!provASaldar) return;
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
      emitirDatosActualizados();
      setMensaje({ tipo: "ok", texto: `Saldo de ${nombrePagado} cancelado.` });
      await cargar();
      if (provDetalle?.id === idPagado) {
        await manejarVerCtaCte(snapshot);
      }
    } catch (err) {
      setMensaje({ tipo: "err", texto: extraerMensajeError(err, "No se pudo registrar el pago.") });
    } finally {
      setProcesandoSaldo(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina acciones-fila" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>Compras y Proveedores</h1>
          <p>
            Ingreso multi-ítem con buscador de catálogo completo, lotes/vencimientos y cuenta
            corriente.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primario btn-sm"
          onClick={() => {
            setProvAEditar(null);
            setDrawerProvAbierto(true);
          }}
        >
          <Plus size={15} aria-hidden="true" />
          <span>Nuevo proveedor</span>
        </button>
      </div>

      {!provDetalle && mensaje && (
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <Tabs<TabCompras>
        ariaLabel="Secciones de compras y proveedores"
        activa={tab}
        onChange={setTab}
        tabs={[
          {
            id: "compras",
            etiqueta: `Compras (${compras.length})`,
            icono: <ShoppingBag size={14} aria-hidden="true" />,
          },
          {
            id: "proveedores",
            etiqueta: `Proveedores (${proveedores.length})`,
            icono: <Truck size={14} aria-hidden="true" />,
          },
        ]}
      >
        {tab === "compras" && (
          <div className="form-stack">
            <FormNuevaCompra
              proveedores={proveedores}
              lotesActivos={lotesActivos}
              onCompraRegistrada={cargar}
              onAviso={setMensaje}
            />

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
              <TablaDatos
                ariaLabel="Compras recientes"
                filas={comprasFiltradas}
                obtenerClave={(c) => c.id}
                vacio="Sin compras para este filtro."
                columnas={[
                  { clave: "id", titulo: "#", render: (c) => <span className="mono nowrap">{c.id}</span> },
                  { clave: "fecha", titulo: "Fecha", render: (c) => <span className="mono nowrap">{c.fecha}</span> },
                  { clave: "prov", titulo: "Proveedor", render: (c) => <span dir="auto">{c.proveedor_nombre}</span> },
                  { clave: "comp", titulo: "Comprobante", render: (c) => c.nro_comprobante || "—" },
                  {
                    clave: "total",
                    titulo: "Total",
                    alineacion: "right",
                    render: (c) => (
                      <strong className="mono nowrap">{formatearCentavosEs(c.total_centavos)}</strong>
                    ),
                  },
                  {
                    clave: "orig",
                    titulo: "Origen",
                    render: (c) => (c.pagado_de_caja ? "Caja física" : "Cta. cte."),
                  },
                ]}
              />
            </section>
          </div>
        )}

        {tab === "proveedores" && (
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
            <TablaDatos
              ariaLabel="Proveedores"
              filas={proveedoresFiltrados}
              obtenerClave={(p) => p.id}
              vacio="Sin proveedores para este filtro."
              columnas={[
                {
                  clave: "prov",
                  titulo: "Proveedor",
                  render: (p) => <strong dir="auto">{p.nombre}</strong>,
                },
                { clave: "cuit", titulo: "CUIT", render: (p) => <span className="mono nowrap">{p.cuit || "—"}</span> },
                { clave: "tel", titulo: "Teléfono", render: (p) => p.telefono || "—" },
                {
                  clave: "saldo",
                  titulo: "Saldo adeudado",
                  alineacion: "right",
                  render: (p) => (
                    <span
                      className="mono nowrap"
                      style={p.saldo_centavos > 0 ? { color: "var(--err-text)", fontWeight: 600 } : undefined}
                    >
                      {formatearCentavosEs(p.saldo_centavos)}
                    </span>
                  ),
                },
                {
                  clave: "acciones",
                  titulo: "Acciones",
                  render: (p) => (
                    <div className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Editar ${p.nombre}`}
                        onClick={() => {
                          setProvAEditar(p);
                          setDrawerProvAbierto(true);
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
                    </div>
                  ),
                },
              ]}
            />
          </section>
        )}
      </Tabs>

      <DrawerProveedor
        abierto={drawerProvAbierto}
        proveedorInicial={provAEditar}
        onGuardado={async (txt) => {
          setMensaje({ tipo: "ok", texto: txt });
          await cargar();
        }}
        onCerrar={() => setDrawerProvAbierto(false)}
      />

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
              <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
                {mensaje.texto}
              </AvisoEnLinea>
            )}
            <span className={`chip mono ${provDetalle.saldo_centavos > 0 ? "err" : "ok"}`}>
              Saldo adeudado: {formatearCentavosEs(provDetalle.saldo_centavos)}
            </span>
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
              <Switch
                activo={pagoParcialDeCaja}
                etiqueta="Pagado de caja"
                onChange={setPagoParcialDeCaja}
              />
              <button type="submit" className="btn btn-primario btn-sm" disabled={procesandoSaldo}>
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
