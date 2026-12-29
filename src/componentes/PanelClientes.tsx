import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Edit3, FileSpreadsheet, Plus, UserX } from "lucide-react";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { BadgeEstado, type TonoEstado } from "./ui/BadgeEstado";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { Drawer } from "./ui/Drawer";
import { FiltrosColapsables, type FiltroActivoResumen } from "./ui/FiltrosBar";
import { KpiStrip, type KpiItem } from "./ui/KpiStrip";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { Select } from "./ui/Select";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
import { CONDICIONES_IVA, etiquetaCondicionIvaCorta } from "../lib/constantes";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import {
  formatearCentavosEs,
  formatearCentavosParaInput,
  parsearCentavosEs,
} from "../lib/dinero";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import { etiquetaCondicionIva } from "../lib/etiquetas";
import {
  consumirFiltroPendiente,
  consumirSeleccionEntidad,
  emitirDatosActualizados,
  EVENTO_APLICAR_FILTRO,
  EVENTO_SELECCIONAR_ENTIDAD,
  type FiltroPendiente,
  type SeleccionEntidadPendiente,
} from "../lib/navegacion";
import { descargarArchivoTexto, exportarCsvReporte } from "../lib/reportes_impresion";
import { normalizarTextoBusqueda } from "../lib/soporte";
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
import { formatearCuitEnVivo } from "../lib/validacion";

function tonoTipoMovimientoCliente(tipo: string): TonoEstado {
  const norm = tipo.toLowerCase();
  if (norm === "cobro" || norm === "pago") return "ok";
  if (norm === "sena" || norm === "seña" || norm === "venta") return "info";
  if (norm === "devolucion" || norm === "devolución") return "warn";
  if (norm.includes("anul")) return "err";
  return "neutro";
}

/** Panel de clientes con alta/edición en Drawer, filtros, exportación CSV y derechos Ley 25.326. */
export function PanelClientes() {
  const { moduloActivo } = usePerfil();
  const ctaCteActiva = moduloActivo("mod_cuentas_corrientes");
  const { puede } = useSesion();
  const puedeGestionar = puede("customers.manage");

  const [cargando, setCargando] = useState(true);
  const [clientes, setClientes] = useState<ClienteResumen[]>([]);
  const [medios, setMedios] = useState<MedioPago[]>([]);
  const [libro, setLibro] = useState<LibroCliente | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [filtroIva, setFiltroIva] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<"todos" | "con_deuda" | "al_dia" | "con_limite" | "anonimizados">("todos");

  const [editId, setEditId] = useState<number | null>(null);
  const [drawerFormAbierto, setDrawerFormAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [documento, setDocumento] = useState("");
  const [condicionIva, setCondicionIva] = useState("consumidor_final");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  const [direccion, setDireccion] = useState("");
  const [nota, setNota] = useState("");
  const [limiteTexto, setLimiteTexto] = useState("0");

  const [pagoMonto, setPagoMonto] = useState("");
  const [pagoTipo, setPagoTipo] = useState<"cobro" | "sena">("cobro");
  const [pagoMedio, setPagoMedio] = useState("");
  const [pagoAAnularId, setPagoAAnularId] = useState<number | null>(null);
  const [clienteAAnonimizar, setClienteAAnonimizar] = useState<ClienteResumen | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [guardandoCli, setGuardandoCli] = useState(false);
  const [registrandoPago, setRegistrandoPago] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [cs, mps] = await Promise.all([listarClientes(), listarMediosPago(true)]);
      const mediosFiltrados = mps
        .filter((m) => m.activo && !m.requiere_cliente)
        .sort((a, b) => a.orden - b.orden);
      setClientes(cs);
      setMedios(mediosFiltrados);
      if (mediosFiltrados[0]) {
        const primero = mediosFiltrados[0].codigo;
        setPagoMedio((prev) =>
          prev && mediosFiltrados.some((m) => m.codigo === prev) ? prev : primero,
        );
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la lista de clientes."),
      });
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const abrirLibroCliente = useCallback(async (id: number) => {
    try {
      setLibro(await obtenerLibroCliente(id));
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo abrir el libro."),
      });
    }
  }, []);

  useEffect(() => {
    const pendiente = consumirSeleccionEntidad("cliente");
    if (pendiente) {
      void abrirLibroCliente(pendiente.id);
    }
    const filtroPend = consumirFiltroPendiente("clientes");
    if (filtroPend) {
      setBusqueda(filtroPend.termino);
    }
    const onSeleccion = (ev: Event) => {
      const det = (ev as CustomEvent<SeleccionEntidadPendiente>).detail;
      if (det?.tipo === "cliente") {
        void abrirLibroCliente(det.id);
      }
    };
    const onFiltro = (ev: Event) => {
      const det = (ev as CustomEvent<FiltroPendiente>).detail;
      if (det?.vista === "clientes") {
        setBusqueda(det.termino);
      }
    };
    window.addEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
    window.addEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    return () => {
      window.removeEventListener(EVENTO_SELECCIONAR_ENTIDAD, onSeleccion);
      window.removeEventListener(EVENTO_APLICAR_FILTRO, onFiltro);
    };
  }, [abrirLibroCliente]);

  const clientesFiltrados = useMemo(() => {
    const q = normalizarTextoBusqueda(busqueda);
    return clientes.filter((c) => {
      if (filtroEstado === "con_deuda" && c.saldo_centavos <= 0) return false;
      if (filtroEstado === "al_dia" && c.saldo_centavos > 0) return false;
      if (filtroEstado === "con_limite" && c.limite_centavos <= 0) return false;
      if (filtroEstado === "anonimizados" && !c.anonimizado) return false;
      if (filtroIva && (c.condicion_iva || "consumidor_final") !== filtroIva) return false;
      if (!q) return true;
      return (
        normalizarTextoBusqueda(c.nombre).includes(q) ||
        normalizarTextoBusqueda(c.documento).includes(q) ||
        normalizarTextoBusqueda(c.email).includes(q) ||
        normalizarTextoBusqueda(c.telefono).includes(q)
      );
    });
  }, [clientes, busqueda, filtroEstado, filtroIva]);

  const filtrosActivosClientes = useMemo<FiltroActivoResumen[]>(() => {
    const arr: FiltroActivoResumen[] = [];
    if (filtroEstado !== "todos") {
      const etq: Record<"con_deuda" | "al_dia" | "con_limite" | "anonimizados", string> = {
        con_deuda: "Con deuda",
        al_dia: "Al día",
        con_limite: "Con límite",
        anonimizados: "Anonimizados",
      };
      arr.push({ clave: "est", etiqueta: etq[filtroEstado], onQuitar: () => setFiltroEstado("todos") });
    }
    if (filtroIva) {
      arr.push({
        clave: "iva",
        etiqueta: etiquetaCondicionIvaCorta(filtroIva) || filtroIva,
        onQuitar: () => setFiltroIva(""),
      });
    }
    return arr;
  }, [filtroEstado, filtroIva]);

  function limpiarForm() {
    setEditId(null);
    setNombre("");
    setDocumento("");
    setCondicionIva("consumidor_final");
    setTelefono("");
    setEmail("");
    setDireccion("");
    setNota("");
    setLimiteTexto("0");
  }

  function abrirNuevoCliente() {
    limpiarForm();
    setDrawerFormAbierto(true);
  }

  function cargarParaEdicion(c: ClienteResumen) {
    setEditId(c.id);
    setNombre(c.nombre);
    setDocumento(c.documento);
    setCondicionIva(c.condicion_iva || "consumidor_final");
    setTelefono(c.telefono);
    setEmail(c.email);
    setDireccion(c.direccion);
    setNota(c.nota);
    setLimiteTexto(formatearCentavosParaInput(c.limite_centavos));
    setDrawerFormAbierto(true);
  }

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    if (guardandoCli) return;
    const limite = parsearCentavosEs(limiteTexto || "0");
    if (limite === null) {
      setAviso({ tipo: "err", texto: "Límite de crédito inválido." });
      return;
    }
    setGuardandoCli(true);
    try {
      await guardarCliente({
        id: editId,
        nombre,
        documento,
        condicion_iva: condicionIva,
        telefono,
        email,
        direccion,
        nota,
        limite_centavos: limite,
      });
      const eraEdicion = editId !== null;
      limpiarForm();
      setDrawerFormAbierto(false);
      emitirDatosActualizados();
      await cargar();
      setAviso({
        tipo: "ok",
        texto: eraEdicion ? "Cliente actualizado." : "Cliente registrado.",
      });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar el cliente."),
      });
    } finally {
      setGuardandoCli(false);
    }
  }

  async function manejarPago(ev: FormEvent) {
    ev.preventDefault();
    if (!libro || registrandoPago) return;
    const monto = parsearCentavosEs(pagoMonto);
    if (!monto || monto <= 0) {
      setAviso({ tipo: "err", texto: "Ingresá un monto válido mayor a cero." });
      return;
    }
    setRegistrandoPago(true);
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
      emitirDatosActualizados();
      await cargar();
      setAviso({ tipo: "ok", texto: "Movimiento registrado en la cuenta corriente." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo registrar el movimiento."),
      });
    } finally {
      setRegistrandoPago(false);
    }
  }

  async function confirmarAnularPago() {
    if (pagoAAnularId === null || procesando) return;
    setProcesando(true);
    try {
      const res = await anularPagoCliente(pagoAAnularId);
      setLibro(res);
      setPagoAAnularId(null);
      emitirDatosActualizados();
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

  async function manejarExportarCsv() {
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "La exportación CSV requiere la aplicación de escritorio." });
      return;
    }
    try {
      const csv = await exportarCsvReporte("clientes");
      descargarArchivoTexto(csv.nombre_archivo, csv.contenido_csv);
      setAviso({ tipo: "ok", texto: `Exportado: ${csv.nombre_archivo}.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo exportar la lista de clientes."),
      });
    }
  }

  async function manejarExportarDatos(cli: ClienteResumen) {
    try {
      const datos = await exportarDatosCliente(cli.id);
      descargarArchivoTexto(
        `cliente_${cli.id}_ley25326.json`,
        JSON.stringify(datos, null, 2),
        "application/json",
      );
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
      emitirDatosActualizados();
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

  const kpisClientes = useMemo<KpiItem[]>(() => {
    let conDeuda = 0;
    let deudaTotal = 0;
    let saldoAFavor = 0;
    for (const c of clientes) {
      if (c.saldo_centavos > 0) {
        conDeuda += 1;
        deudaTotal += c.saldo_centavos;
      } else if (c.saldo_centavos < 0) {
        saldoAFavor += Math.abs(c.saldo_centavos);
      }
    }
    return [
      {
        clave: "total",
        etiqueta: "Clientes",
        valor: String(clientes.length),
        detalle: `${clientesFiltrados.length} visibles`,
      },
      {
        clave: "con_deuda",
        etiqueta: "Con deuda",
        valor: String(conDeuda),
        detalle: "Cuentas por cobrar",
        tono: conDeuda > 0 ? "warn" : undefined,
      },
      {
        clave: "deuda_total",
        etiqueta: "Deuda total",
        valor: formatearCentavosEs(deudaTotal),
        detalle: "Saldo pendiente de cobro",
        tono: deudaTotal > 0 ? "err" : undefined,
      },
      {
        clave: "a_favor",
        etiqueta: "Saldo a favor",
        valor: formatearCentavosEs(saldoAFavor),
        detalle: "Señas y anticipos",
        tono: saldoAFavor > 0 ? "ok" : undefined,
      },
    ];
  }, [clientes, clientesFiltrados.length]);

  return (
    <div className="form-stack">
      <PageHeader
        titulo="Clientes y Cuenta Corriente"
        subtitulo="Datos fiscales, saldo bidireccional conciliado y derechos Ley 25.326."
        acciones={
          puedeGestionar ? (
            <button type="button" className="btn btn-primario btn-sm" onClick={abrirNuevoCliente}>
              <Plus size={15} aria-hidden="true" />
              <span>Nuevo cliente</span>
            </button>
          ) : undefined
        }
      />

      {!ctaCteActiva && (
        <AvisoEnLinea tono="info">
          El módulo de cuentas corrientes está desactivado en Configuración. Podés consultar el
          historial y editar clientes, pero no generar nuevos fiados.
        </AvisoEnLinea>
      )}

      {!libro && !drawerFormAbierto && aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      <KpiStrip items={kpisClientes} etiqueta="Resumen de clientes y deuda" />

      <Drawer
        abierto={drawerFormAbierto}
        lado="derecha"
        ancho="amplio"
        titulo={editId !== null ? `Editar cliente #${editId}` : "Nuevo cliente"}
        onCerrar={() => setDrawerFormAbierto(false)}
      >
        <form onSubmit={(e) => void manejarGuardar(e)} className="form-stack">
          {aviso && (
            <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
              {aviso.texto}
            </AvisoEnLinea>
          )}
          <div className="drawer-seccion">
            <h3 className="drawer-seccion-titulo">Identidad</h3>
            <div className="form-grid-2">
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
                  className="mono"
                  spellCheck={false}
                  value={documento}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDocumento(v.replace(/\D/g, "").length >= 10 ? formatearCuitEnVivo(v) : v);
                  }}
                  placeholder="20-11111111-2"
                />
              </div>
              <div className="campo">
                <label htmlFor="cli-iva">Condición IVA</label>
                <select
                  id="cli-iva"
                  value={condicionIva}
                  onChange={(e) => setCondicionIva(e.target.value)}
                >
                  {CONDICIONES_IVA.map((c) => (
                    <option key={c.codigo} value={c.codigo}>
                      {c.etiqueta}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="drawer-seccion">
            <h3 className="drawer-seccion-titulo">Contacto</h3>
            <div className="form-grid-2">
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
                <label htmlFor="cli-email">Email</label>
                <input
                  id="cli-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cli-dir">Dirección</label>
                <input
                  id="cli-dir"
                  type="text"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="drawer-seccion">
            <h3 className="drawer-seccion-titulo">Crédito y notas</h3>
            <div className="form-grid-2">
              <div className="campo">
                <label htmlFor="cli-lim">Límite crédito ($)</label>
                <input
                  id="cli-lim"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  value={limiteTexto}
                  onChange={(e) => setLimiteTexto(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cli-nota">Nota interna</label>
                <input
                  id="cli-nota"
                  type="text"
                  value={nota}
                  onChange={(e) => setNota(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="drawer-footer">
            <button
              type="button"
              className="btn"
              onClick={() => {
                limpiarForm();
                setDrawerFormAbierto(false);
              }}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primario" disabled={guardandoCli}>
              {guardandoCli
                ? "Guardando…"
                : editId !== null
                  ? "Guardar cambios"
                  : "Registrar cliente"}
            </button>
          </div>
        </form>
      </Drawer>

      <SeccionCard
        titulo="Padrón de clientes"
        subtitulo="Buscá por documento o contacto y abrí el libro de cuenta corriente."
      >
        {cargando ? (
          <Skeleton filas={6} />
        ) : (
          <>
            <FiltrosColapsables
              ariaLabel="Filtros de clientes"
              claveStorage="mostrador_clientes_filtros"
              filtrosActivos={filtrosActivosClientes}
              onLimpiarTodo={() => {
                setFiltroEstado("todos");
                setFiltroIva("");
              }}
              buscador={
                <input
                  type="search"
                  className="campo-grow"
                  aria-label="Buscar clientes"
                  placeholder="Buscar por nombre, documento, email o teléfono…"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                />
              }
              accionesDerecha={
                <button type="button" className="btn btn-sm" onClick={() => void manejarExportarCsv()}>
                  <FileSpreadsheet size={14} aria-hidden="true" />
                  <span>Exportar CSV</span>
                </button>
              }
            >
              <Select
                id="cli-filtro-estado"
                etiqueta="Estado de cuenta"
                value={filtroEstado}
                onChange={(e) =>
                  setFiltroEstado(
                    e.target.value as "todos" | "con_deuda" | "al_dia" | "con_limite" | "anonimizados",
                  )
                }
                opciones={[
                  { valor: "todos", etiqueta: "Todos" },
                  { valor: "con_deuda", etiqueta: "Con deuda" },
                  { valor: "al_dia", etiqueta: "Al día" },
                  { valor: "con_limite", etiqueta: "Con límite de crédito" },
                  { valor: "anonimizados", etiqueta: "Anonimizados" },
                ]}
              />
              <Select
                id="cli-filtro-iva"
                etiqueta="Condición frente al IVA"
                value={filtroIva}
                onChange={(e) => setFiltroIva(e.target.value)}
                opciones={[
                  { valor: "", etiqueta: "Todas" },
                  ...CONDICIONES_IVA.map((c) => ({
                    valor: c.codigo,
                    etiqueta: c.etiqueta_corta,
                  })),
                ]}
              />
            </FiltrosColapsables>

            <TablaDatos
              ariaLabel="Listado de clientes"
              filas={clientesFiltrados}
              obtenerClave={(c) => c.id}
              vacio="Sin clientes para este filtro."
              columnas={[
                {
                  clave: "cliente",
                  titulo: "Cliente",
                  minAncho: "160px",
                  render: (c) => (
                    <span dir="auto">
                      <strong>{c.nombre}</strong>
                      {c.anonimizado && (
                        <>
                          {" "}
                          <BadgeEstado tono="warn">Anonimizado</BadgeEstado>
                        </>
                      )}
                    </span>
                  ),
                },
                {
                  clave: "doc",
                  titulo: "Documento",
                  tipo: "codigo",
                  nowrap: true,
                  render: (c) => c.documento || "—",
                },
                {
                  clave: "iva",
                  titulo: "IVA",
                  nowrap: true,
                  ocultarEnMovil: true,
                  render: (c) => etiquetaCondicionIva(c.condicion_iva),
                },
                {
                  clave: "saldo",
                  titulo: "Saldo",
                  tipo: "numero",
                  render: (c) => (
                    <span
                      className={
                        c.saldo_centavos > 0
                          ? "texto-peligro"
                          : c.saldo_centavos < 0
                            ? "texto-ok"
                            : undefined
                      }
                    >
                      {formatearCentavosEs(c.saldo_centavos)}
                    </span>
                  ),
                },
                {
                  clave: "limite",
                  titulo: "Límite",
                  tipo: "numero",
                  ocultarEnMovil: true,
                  render: (c) =>
                    c.limite_centavos > 0 ? formatearCentavosEs(c.limite_centavos) : "Sin tope",
                },
                {
                  clave: "acciones",
                  titulo: "Acciones",
                  tipo: "acciones",
                  render: (c) => (
                    <div className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void abrirLibroCliente(c.id)}
                      >
                        Libro
                      </button>
                      {puedeGestionar && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-icon"
                            aria-label={`Editar ${c.nombre}`}
                            title={`Editar ${c.nombre}`}
                            onClick={() => cargarParaEdicion(c)}
                          >
                            <Edit3 size={14} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-icon"
                            aria-label={`JSON de ${c.nombre}`}
                            title={`Exportar datos personales de ${c.nombre} en JSON`}
                            onClick={() => void manejarExportarDatos(c)}
                          >
                            <Download size={14} aria-hidden="true" />
                          </button>
                          {!c.anonimizado && (
                            <button
                              type="button"
                              className="btn btn-sm btn-icon"
                              aria-label={`Anonimizar ${c.nombre}`}
                              title={`Anonimizar ${c.nombre}`}
                              onClick={() => setClienteAAnonimizar(c)}
                            >
                              <UserX size={14} aria-hidden="true" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </>
        )}
      </SeccionCard>

      <Drawer
        abierto={libro !== null}
        lado="derecha"
        ancho="amplio"
        titulo={libro ? `Libro de ${libro.cliente.nombre}` : "Libro de cuenta corriente"}
        onCerrar={() => setLibro(null)}
      >
        {libro && (
          <div className="form-stack" aria-label="Libro de cuenta corriente">
            {aviso && (
              <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
                {aviso.texto}
              </AvisoEnLinea>
            )}
            <div className="drawer-acciones-split">
              <BadgeEstado
                tono={
                  libro.cliente.saldo_centavos > 0
                    ? "err"
                    : libro.cliente.saldo_centavos < 0
                      ? "ok"
                      : "info"
                }
              >
                <span className="mono">
                  Saldo actual: {formatearCentavosEs(libro.cliente.saldo_centavos)}
                </span>
              </BadgeEstado>
            </div>

            {puedeGestionar && ctaCteActiva && (
              <form onSubmit={(e) => void manejarPago(e)} className="toolbar-inline">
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
                  className="mono"
                  placeholder="Monto $"
                  aria-label="Monto del movimiento"
                  value={pagoMonto}
                  onChange={(e) => setPagoMonto(e.target.value)}
                  required
                />
                <button type="submit" className="btn btn-primario btn-sm" disabled={registrandoPago}>
                  {registrandoPago ? "Registrando…" : "Registrar"}
                </button>
              </form>
            )}

            <TablaDatos
              ariaLabel="Movimientos del cliente"
              filas={libro.movimientos}
              obtenerClave={(m) => m.id}
              vacio="Sin movimientos registrados."
              columnas={[
                { clave: "fecha", titulo: "Fecha", tipo: "codigo", nowrap: true, render: (m) => m.fecha },
                {
                  clave: "tipo",
                  titulo: "Tipo",
                  tipo: "estado",
                  render: (m) => (
                    <BadgeEstado tono={tonoTipoMovimientoCliente(m.tipo)}>{m.tipo}</BadgeEstado>
                  ),
                },
                { clave: "nota", titulo: "Detalle", render: (m) => m.nota || "—" },
                {
                  clave: "importe",
                  titulo: "Importe",
                  tipo: "numero",
                  render: (m) => formatearCentavosEs(m.monto_centavos),
                },
                {
                  clave: "saldo",
                  titulo: "Saldo corrido",
                  tipo: "numero",
                  render: (m) => formatearCentavosEs(m.saldo_corrido_centavos),
                },
                {
                  clave: "accion",
                  titulo: "Acción",
                  tipo: "acciones",
                  render: (m) =>
                    puedeGestionar && (m.tipo === "cobro" || m.tipo === "sena") && !m.anulado ? (
                      <div className="acciones-fila">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setPagoAAnularId(m.id)}
                        >
                          Anular
                        </button>
                      </div>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />

            <div className="drawer-footer">
              <button type="button" className="btn" onClick={() => setLibro(null)}>
                Cerrar
              </button>
            </div>
          </div>
        )}
      </Drawer>

      <DialogoConfirmacion
        abierto={pagoAAnularId !== null}
        peligroso
        titulo="Anular movimiento de cuenta corriente"
        descripcion="Se revertirá este cobro o seña con un contra-asiento auditado y se recalculará el saldo del cliente."
        etiquetaConfirmar="Anular movimiento"
        procesando={procesando}
        onConfirmar={() => void confirmarAnularPago()}
        onCancelar={() => setPagoAAnularId(null)}
      />

      <DialogoConfirmacion
        abierto={clienteAAnonimizar !== null}
        peligroso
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
