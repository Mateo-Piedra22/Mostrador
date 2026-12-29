import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Banknote, Edit3, Eye, Plus, ShoppingBag, Truck, X } from "lucide-react";
import { DrawerProveedor } from "./compras/DrawerProveedor";
import { FormNuevaCompra } from "./compras/FormNuevaCompra";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado, type TonoEstado } from "./ui/BadgeEstado";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { Select } from "./ui/Select";
import { Skeleton } from "./ui/Skeleton";
import { Switch } from "./ui/Switch";
import { TablaDatos } from "./ui/TablaDatos";
import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "./ui/Tabs";
import { useModalAccesible } from "./ui/useModalAccesible";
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

function tonoMovimientoProveedor(tipo: string): TonoEstado {
  const norm = tipo.toLowerCase();
  if (norm.includes("pago")) return "ok";
  if (norm.includes("compra")) return "warn";
  if (norm.includes("anul")) return "err";
  return "info";
}

export function PanelCompras() {
  const { moduloActivo } = usePerfil();
  const lotesActivos = moduloActivo("mod_lotes_vencimientos");

  const [tab, setTab] = useState<TabCompras>("compras");
  const [cargando, setCargando] = useState(true);
  const [limiteCompras, setLimiteCompras] = useState(50);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [compras, setCompras] = useState<CompraResumen[]>([]);
  const [provDetalle, setProvDetalle] = useState<Proveedor | null>(null);
  const [movimientosProv, setMovimientosProv] = useState<ProveedorMovimiento[]>([]);
  const [provASaldar, setProvASaldar] = useState<Proveedor | null>(null);
  const [saldarMotivo, setSaldarMotivo] = useState("");
  const [saldarDeCaja, setSaldarDeCaja] = useState(false);
  const saldarDlgRef = useRef<HTMLDialogElement>(null);
  const [compraDetalle, setCompraDetalle] = useState<CompraResumen | null>(null);
  const [drawerProvAbierto, setDrawerProvAbierto] = useState(false);
  const [provAEditarId, setProvAEditarId] = useState<number | null>(null);
  const [formCompraSucio, setFormCompraSucio] = useState(false);
  const [confirmarCambioTab, setConfirmarCambioTab] = useState<TabCompras | null>(null);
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

  const provAEditar = useMemo(
    () => (provAEditarId !== null ? (proveedores.find((p) => p.id === provAEditarId) ?? null) : null),
    [proveedores, provAEditarId],
  );

  useEffect(() => {
    const dlg = saldarDlgRef.current;
    if (!dlg) return;
    if (provASaldar && !dlg.open) {
      setSaldarMotivo("");
      setSaldarDeCaja(false);
      dlg.showModal();
    } else if (!provASaldar && dlg.open) {
      dlg.close();
    }
  }, [provASaldar]);

  useModalAccesible({
    abierto: provASaldar !== null,
    contenedor: saldarDlgRef,
    alEscape: () => {
      if (!procesandoSaldo) setProvASaldar(null);
    },
  });

  const cargar = useCallback(async (): Promise<Proveedor[]> => {
    try {
      const [provs, cmps] = await Promise.all([
        listarProveedores(),
        listarCompras(limiteCompras),
      ]);
      setProveedores(provs);
      setCompras(cmps);
      setProvDetalle((prev) =>
        prev ? (provs.find((p) => p.id === prev.id) ?? prev) : null,
      );
      return provs;
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron cargar compras y proveedores."),
      });
      return [];
    } finally {
      setCargando(false);
    }
  }, [limiteCompras]);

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
      const provId = provDetalle.id;
      const provsFrescos = await cargar();
      const actualizado = provsFrescos.find((p) => p.id === provId) ?? provDetalle;
      await manejarVerCtaCte(actualizado);
    } catch (err) {
      setMensaje({ tipo: "err", texto: extraerMensajeError(err, "No se pudo registrar el pago.") });
    } finally {
      setProcesandoSaldo(false);
    }
  }

  async function confirmarSaldar(ev: FormEvent) {
    ev.preventDefault();
    if (!provASaldar || procesandoSaldo) return;
    setProcesandoSaldo(true);
    try {
      await registrarPagoProveedor(
        provASaldar.id,
        provASaldar.saldo_centavos,
        saldarMotivo.trim() || "Cancelación de saldo desde panel",
        saldarDeCaja,
      );
      const nombrePagado = provASaldar.nombre;
      const idPagado = provASaldar.id;
      setProvASaldar(null);
      setSaldarMotivo("");
      setSaldarDeCaja(false);
      emitirDatosActualizados();
      setMensaje({ tipo: "ok", texto: `Saldo de ${nombrePagado} cancelado.` });
      const provsFrescos = await cargar();
      if (provDetalle?.id === idPagado) {
        const actualizado = provsFrescos.find((p) => p.id === idPagado) ?? provDetalle;
        await manejarVerCtaCte(actualizado);
      }
    } catch (err) {
      setMensaje({ tipo: "err", texto: extraerMensajeError(err, "No se pudo registrar el pago.") });
    } finally {
      setProcesandoSaldo(false);
    }
  }

  function manejarCambioTab(siguiente: TabCompras) {
    if (siguiente === tab) return;
    if (tab === "compras" && siguiente !== "compras" && formCompraSucio) {
      setConfirmarCambioTab(siguiente);
      return;
    }
    setTab(siguiente);
  }

  function enfocarNuevaCompra() {
    const campo = document.getElementById("comp-prod-combo") ?? document.getElementById("comp-prov");
    if (campo) {
      if (typeof campo.scrollIntoView === "function") {
        campo.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      campo.focus();
    }
  }

  const baseIdTabs = "compras-seccion";

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Compras y Proveedores"
        subtitulo="Ingreso multi-ítem con buscador de catálogo completo, lotes/vencimientos y cuenta corriente."
        acciones={
          tab === "compras" ? (
            <button
              type="button"
              className="btn btn-primario btn-sm"
              onClick={enfocarNuevaCompra}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Nueva compra</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primario btn-sm"
              onClick={() => {
                setProvAEditarId(null);
                setDrawerProvAbierto(true);
              }}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Nuevo proveedor</span>
            </button>
          )
        }
      />

      {!provDetalle && mensaje && (
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <Tabs<TabCompras>
        baseId={baseIdTabs}
        conPanel
        ariaLabel="Secciones de compras y proveedores"
        activa={tab}
        onChange={manejarCambioTab}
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
      />

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "compras")}
        labelledBy={obtenerIdTab(baseIdTabs, "compras")}
        oculto={tab !== "compras"}
      >
        <div className="form-stack">
          <FormNuevaCompra
            proveedores={proveedores}
            lotesActivos={lotesActivos}
            activo={tab === "compras"}
            onDirtyChange={setFormCompraSucio}
            onCompraRegistrada={async () => {
              await cargar();
            }}
            onAviso={setMensaje}
          />

          <SeccionCard titulo="Compras recientes" subtitulo="Historial de ingresos registrados y origen de pago.">
            <FiltrosColapsables
              ariaLabel="Filtros de compras"
              claveStorage="mostrador_compras_filtros"
              filtrosActivos={filtrosActivosCompra}
              onLimpiarTodo={() => setFiltroOrigenCompra("")}
              buscador={
                <input
                  type="search"
                  className="campo-grow"
                  aria-label="Buscar compras"
                  placeholder="Buscar por proveedor, comprobante o #…"
                  value={busqCompra}
                  onChange={(e) => setBusqCompra(e.target.value)}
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
            {cargando ? (
              <Skeleton filas={5} />
            ) : (
              <>
                {compras.length >= limiteCompras && (
                  <AvisoEnLinea tono="info">
                    Mostrando las últimas {compras.length} compras. Usá «Cargar más» para ver
                    registros anteriores.
                  </AvisoEnLinea>
                )}
                <TablaDatos
                  ariaLabel="Compras recientes"
                  filas={comprasFiltradas}
              obtenerClave={(c) => c.id}
              vacio="Sin compras para este filtro."
              columnas={[
                { clave: "id", titulo: "#", tipo: "codigo", nowrap: true, render: (c) => `#${c.id}` },
                { clave: "fecha", titulo: "Fecha", tipo: "codigo", nowrap: true, render: (c) => c.fecha },
                { clave: "prov", titulo: "Proveedor", render: (c) => <span dir="auto">{c.proveedor_nombre}</span> },
                { clave: "comp", titulo: "Comprobante", ocultarEnMovil: true, render: (c) => c.nro_comprobante || "—" },
                {
                  clave: "total",
                  titulo: "Total",
                  tipo: "numero",
                  render: (c) => <strong>{formatearCentavosEs(c.total_centavos)}</strong>,
                },
                {
                  clave: "orig",
                  titulo: "Origen",
                  tipo: "estado",
                  render: (c) => (
                    <BadgeEstado tono={c.pagado_de_caja ? "ok" : "warn"}>
                      {c.pagado_de_caja ? "Caja física" : "Cta. cte."}
                    </BadgeEstado>
                  ),
                },
                {
                  clave: "accion",
                  titulo: "Acción",
                  tipo: "acciones",
                  render: (c) => (
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Ver compra #${c.id}`}
                      title={`Ver compra #${c.id}`}
                      onClick={() => setCompraDetalle(c)}
                    >
                      <Eye size={14} aria-hidden="true" />
                    </button>
                  ),
                },
              ]}
                />
                {compras.length >= limiteCompras && (
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setLimiteCompras((l) => l + 50)}
                    >
                      Cargar más compras
                    </button>
                  </div>
                )}
              </>
            )}
          </SeccionCard>
        </div>
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(baseIdTabs, "proveedores")}
        labelledBy={obtenerIdTab(baseIdTabs, "proveedores")}
        oculto={tab !== "proveedores"}
      >
        <SeccionCard
          titulo="Proveedores y saldo en cuenta corriente"
          subtitulo="Editá datos fiscales, revisá movimientos o cancelá saldos."
        >
          <FiltrosColapsables
            ariaLabel="Filtros de proveedores"
            claveStorage="mostrador_prov_filtros"
            filtrosActivos={filtrosActivosProv}
            onLimpiarTodo={() => setSoloProvSaldo(false)}
            buscador={
              <input
                type="search"
                className="campo-grow"
                aria-label="Buscar proveedores"
                placeholder="Buscar por nombre, CUIT o teléfono…"
                value={busqProv}
                onChange={(e) => setBusqProv(e.target.value)}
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
                minAncho: "150px",
                render: (p) => <strong dir="auto">{p.nombre}</strong>,
              },
              { clave: "cuit", titulo: "CUIT", tipo: "codigo", nowrap: true, render: (p) => p.cuit || "—" },
              { clave: "tel", titulo: "Teléfono", ocultarEnMovil: true, render: (p) => p.telefono || "—" },
              {
                clave: "saldo",
                titulo: "Saldo adeudado",
                tipo: "numero",
                render: (p) => (
                  <span className={p.saldo_centavos > 0 ? "texto-peligro" : undefined}>
                    {formatearCentavosEs(p.saldo_centavos)}
                  </span>
                ),
              },
              {
                clave: "acciones",
                titulo: "Acciones",
                tipo: "acciones",
                render: (p) => (
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void manejarVerCtaCte(p)}
                    >
                      Ver cta. cte.
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Editar ${p.nombre}`}
                      title={`Editar ${p.nombre}`}
                      onClick={() => {
                        setProvAEditarId(p.id);
                        setDrawerProvAbierto(true);
                      }}
                    >
                      <Edit3 size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Saldar ${p.nombre}`}
                      title={`Saldar deuda de ${p.nombre}`}
                      disabled={p.saldo_centavos <= 0}
                      onClick={() => setProvASaldar(p)}
                    >
                      <Banknote size={14} aria-hidden="true" />
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </SeccionCard>
      </TabPanel>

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
            <div className="drawer-acciones-split">
              <BadgeEstado tono={provDetalle.saldo_centavos > 0 ? "err" : "ok"}>
                <span className="mono">
                  Saldo adeudado: {formatearCentavosEs(provDetalle.saldo_centavos)}
                </span>
              </BadgeEstado>
            </div>
            <form className="toolbar-inline" onSubmit={(e) => void manejarPagoParcial(e)}>
              <input
                type="text"
                inputMode="decimal"
                className="mono"
                placeholder="Monto pago parcial $"
                aria-label="Monto del pago parcial"
                value={pagoParcialMonto}
                onChange={(e) => setPagoParcialMonto(e.target.value)}
                required
              />
              <input
                type="text"
                className="campo-grow"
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
                { clave: "fecha", titulo: "Fecha", tipo: "codigo", nowrap: true, render: (m) => m.fecha },
                {
                  clave: "tipo",
                  titulo: "Tipo",
                  tipo: "estado",
                  render: (m) => (
                    <BadgeEstado tono={tonoMovimientoProveedor(m.tipo)}>{m.tipo}</BadgeEstado>
                  ),
                },
                {
                  clave: "monto",
                  titulo: "Monto",
                  tipo: "numero",
                  render: (m) => formatearCentavosEs(m.monto_centavos),
                },
                { clave: "nota", titulo: "Nota", render: (m) => m.nota || "—" },
              ]}
            />
            <div className="drawer-footer">
              <button type="button" className="btn" onClick={() => setProvDetalle(null)}>
                Cerrar
              </button>
            </div>
          </div>
        )}
      </Drawer>

      <Drawer
        abierto={compraDetalle !== null}
        lado="derecha"
        titulo={compraDetalle ? `Compra #${compraDetalle.id}` : "Detalle de compra"}
        onCerrar={() => setCompraDetalle(null)}
      >
        {compraDetalle && (
          <div className="form-stack">
            <div className="drawer-seccion">
              <div className="resumen-totales-fila">
                <span className="texto-suave">Fecha</span>
                <span className="mono">{compraDetalle.fecha}</span>
              </div>
              <div className="resumen-totales-fila">
                <span className="texto-suave">Proveedor</span>
                <strong>{compraDetalle.proveedor_nombre || "Sin proveedor / contado"}</strong>
              </div>
              <div className="resumen-totales-fila">
                <span className="texto-suave">N° comprobante</span>
                <span className="mono">{compraDetalle.nro_comprobante || "—"}</span>
              </div>
              <div className="resumen-totales-fila">
                <span className="texto-suave">Origen de pago</span>
                <BadgeEstado tono={compraDetalle.pagado_de_caja ? "ok" : "warn"}>
                  {compraDetalle.pagado_de_caja ? "Caja física" : "Cuenta corriente"}
                </BadgeEstado>
              </div>
              <div className="resumen-totales-fila">
                <span className="texto-suave">Total</span>
                <strong className="mono">{formatearCentavosEs(compraDetalle.total_centavos)}</strong>
              </div>
              {compraDetalle.nota && (
                <p className="texto-suave">Nota: {compraDetalle.nota}</p>
              )}
            </div>
            <AvisoEnLinea tono="info">
              El desglose de renglones todavía no está disponible para compras ya registradas.
              Se habilitará al exponer la consulta de detalle en el servicio local.
            </AvisoEnLinea>
            <div className="drawer-footer">
              <button type="button" className="btn" onClick={() => setCompraDetalle(null)}>
                Cerrar
              </button>
            </div>
          </div>
        )}
      </Drawer>

      <dialog
        ref={saldarDlgRef}
        className="modal"
        aria-labelledby="titulo-saldar-prov"
        onCancel={(e) => {
          e.preventDefault();
          if (!procesandoSaldo) setProvASaldar(null);
        }}
      >
        {provASaldar && (
          <>
            <div className="modal-head">
              <h2 id="titulo-saldar-prov">Saldar deuda de {provASaldar.nombre}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Cerrar diálogo"
                disabled={procesandoSaldo}
                onClick={() => setProvASaldar(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={(e) => void confirmarSaldar(e)}>
              <div className="modal-body form-stack">
                <p className="texto-suave">
                  Se registrará un pago por{" "}
                  <strong className="mono">{formatearCentavosEs(provASaldar.saldo_centavos)}</strong>{" "}
                  para cancelar el saldo total adeudado.
                </p>
                <div className="campo">
                  <label htmlFor="saldar-motivo">Motivo / referencia (opcional)</label>
                  <input
                    id="saldar-motivo"
                    type="text"
                    maxLength={160}
                    placeholder="Ej.: transferencia bancaria 1234"
                    value={saldarMotivo}
                    onChange={(e) => setSaldarMotivo(e.target.value)}
                  />
                </div>
                <Switch
                  activo={saldarDeCaja}
                  etiqueta="Registrar egreso en caja física"
                  onChange={setSaldarDeCaja}
                />
              </div>
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn"
                  disabled={procesandoSaldo}
                  onClick={() => setProvASaldar(null)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primario" disabled={procesandoSaldo}>
                  {procesandoSaldo ? "Procesando…" : "Confirmar pago"}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>

      <DialogoConfirmacion
        abierto={confirmarCambioTab !== null}
        peligroso={false}
        titulo="Compra en curso sin registrar"
        descripcion="Tenés datos o renglones cargados en la nueva compra. ¿Querés cambiar de pestaña igual? (El borrador seguirá cargado en Compras.)"
        etiquetaConfirmar="Cambiar de pestaña"
        etiquetaCancelar="Seguir en Compras"
        onConfirmar={() => {
          const destino = confirmarCambioTab;
          setConfirmarCambioTab(null);
          if (destino) setTab(destino);
        }}
        onCancelar={() => setConfirmarCambioTab(null)}
      />
    </div>
  );
}
