import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelClientes } from "./PanelClientes";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";
import { ProveedorSesion } from "../lib/ContextoSesion";
import {
  EVENTO_APLICAR_FILTRO,
  EVENTO_SELECCIONAR_ENTIDAD,
} from "../lib/navegacion";
import * as reportesImpresion from "../lib/reportes_impresion";
import type { ClienteResumen, LibroCliente, MedioPago } from "../lib/transacciones";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
  SESION_CAJERO_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const CLIENTES_BASE: ClienteResumen[] = [
  {
    id: 1,
    nombre: "María López",
    documento: "27-11111111-3",
    condicion_iva: "consumidor_final",
    telefono: "11-4444-5555",
    email: "maria@ejemplo.ar",
    direccion: "Av. Rivadavia 123",
    nota: "Cliente frecuente",
    saldo_centavos: 150_000,
    limite_centavos: 500_000,
    activo: true,
    anonimizado: false,
  },
  {
    id: 2,
    nombre: "Ferretería Norte S.R.L.",
    documento: "30-71122334-3",
    condicion_iva: "responsable_inscripto",
    telefono: "11-2222-3333",
    email: "compras@norte.ar",
    direccion: "Belgrano 450",
    nota: "",
    saldo_centavos: -40_000,
    limite_centavos: 0,
    activo: true,
    anonimizado: false,
  },
  {
    id: 3,
    nombre: "Titular Anonimizado",
    documento: "",
    condicion_iva: "consumidor_final",
    telefono: "",
    email: "",
    direccion: "",
    nota: "",
    saldo_centavos: 0,
    limite_centavos: 0,
    activo: false,
    anonimizado: true,
  },
];

const MEDIOS_BASE: MedioPago[] = [
  {
    id: 1,
    codigo: "efectivo",
    nombre: "Efectivo",
    tipo: "efectivo",
    ajuste_bps: 0,
    impacta_caja_fisica: true,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "",
    orden: 1,
    activo: true,
  },
  {
    id: 2,
    codigo: "transferencia",
    nombre: "Transferencia",
    tipo: "digital",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "",
    orden: 2,
    activo: true,
  },
  {
    id: 3,
    codigo: "cta_cte",
    nombre: "Cuenta corriente",
    tipo: "cta_cte",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: true,
    permite_cuotas: false,
    cuotas_csv: "",
    orden: 3,
    activo: true,
  },
];

function crearLibroBase(cliente: ClienteResumen): LibroCliente {
  return {
    cliente,
    movimientos: [
      {
        id: 10,
        fecha: "2026-12-20 10:00",
        tipo: "venta",
        referencia_id: 50,
        monto_centavos: 200_000,
        medio_pago_codigo: "cta_cte",
        nota: "Venta #50",
        saldo_corrido_centavos: 200_000,
        anulado: false,
      },
      {
        id: 11,
        fecha: "2026-12-21 15:30",
        tipo: "cobro",
        referencia_id: null,
        monto_centavos: -50_000,
        medio_pago_codigo: "efectivo",
        nota: "Pago parcial",
        saldo_corrido_centavos: 150_000,
        anulado: false,
      },
      {
        id: 12,
        fecha: "2026-12-22 09:00",
        tipo: "devolucion",
        referencia_id: null,
        monto_centavos: -10_000,
        medio_pago_codigo: "efectivo",
        nota: "",
        saldo_corrido_centavos: 140_000,
        anulado: true,
      },
    ],
  };
}

function renderPanel(opciones?: {
  sesion?: typeof SESION_ADMIN_MOCK;
  ctaCte?: boolean;
}) {
  const sesion = opciones?.sesion ?? SESION_ADMIN_MOCK;
  const ctaCte = opciones?.ctaCte ?? true;
  return render(
    <ProveedorPerfil
      modulosIniciales={{ ...MODULOS_DEFAULT, mod_cuentas_corrientes: ctaCte }}
    >
      <ProveedorSesion sesion={sesion}>
        <PanelClientes />
      </ProveedorSesion>
    </ProveedorPerfil>,
  );
}

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarMockTauri();
  vi.restoreAllMocks();
});

describe("PanelClientes", () => {
  it("muestra KPIs consolidados, filtra por búsqueda/estado/IVA y permite quitar chips activos", async () => {
    instalarMockTauri(
      {
        listar_clientes: () => CLIENTES_BASE,
        listar_medios_pago: () => MEDIOS_BASE,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    renderPanel({ ctaCte: false });

    expect(await screen.findByText("María López")).toBeInTheDocument();
    expect(screen.getByText(/El módulo de cuentas corrientes está desactivado/i)).toBeInTheDocument();
    expect(screen.getAllByText("$1.500,00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("$400,00").length).toBeGreaterThanOrEqual(1);

    // Búsqueda por texto (email / documento).
    const buscador = screen.getByRole("searchbox", { name: /Buscar clientes/i });
    fireEvent.change(buscador, { target: { value: "compras@norte" } });
    expect(screen.getByText("Ferretería Norte S.R.L.")).toBeInTheDocument();
    expect(screen.queryByText("María López")).not.toBeInTheDocument();
    fireEvent.change(buscador, { target: { value: "" } });

    // Abrir filtros colapsables y aplicar estado + IVA.
    fireEvent.click(screen.getByRole("button", { name: /Filtros/i }));
    fireEvent.change(screen.getByLabelText(/Estado de cuenta/i), {
      target: { value: "con_deuda" },
    });
    expect(screen.getByText("María López")).toBeInTheDocument();
    expect(screen.queryByText("Ferretería Norte S.R.L.")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Estado de cuenta/i), {
      target: { value: "al_dia" },
    });
    expect(screen.queryByText("María López")).not.toBeInTheDocument();
    expect(screen.getByText("Ferretería Norte S.R.L.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Estado de cuenta/i), {
      target: { value: "con_limite" },
    });
    expect(screen.getByText("María López")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Estado de cuenta/i), {
      target: { value: "anonimizados" },
    });
    expect(screen.getByText("Titular Anonimizado")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Condición frente al IVA/i), {
      target: { value: "responsable_inscripto" },
    });
    expect(screen.getByText(/Sin clientes para este filtro/i)).toBeInTheDocument();

    // Limpiar todos los filtros desde el chip/botón.
    fireEvent.click(screen.getByRole("button", { name: /^Limpiar$/i }));
    expect(screen.getByText("María López")).toBeInTheDocument();
    expect(screen.getByText("Ferretería Norte S.R.L.")).toBeInTheDocument();
  });

  it("crea y edita clientes en el Drawer, valida límite inválido y muestra error IPC", async () => {
    const ctrl = instalarMockTauri(
      {
        listar_clientes: () => CLIENTES_BASE,
        listar_medios_pago: () => MEDIOS_BASE,
        guardar_cliente: (args) => {
          const entrada = args?.["entrada"] as { nombre?: string };
          if (entrada?.nombre === "Error IPC") {
            throw errorMostrador("VALIDACION", "CUIT duplicado en padrón.");
          }
          return { ...CLIENTES_BASE[0], id: 99, nombre: entrada?.nombre ?? "Nuevo" };
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    renderPanel();
    await screen.findByText("María López");

    // Nuevo cliente: límite inválido.
    fireEvent.click(screen.getByRole("button", { name: /Nuevo cliente/i }));
    const dlg = await screen.findByRole("dialog", { name: /Nuevo cliente/i });
    const q = within(dlg);

    fireEvent.change(q.getByLabelText(/Nombre \/ Razón social/i), {
      target: { value: "Error IPC" },
    });
    fireEvent.change(q.getByLabelText(/CUIT o DNI/i), {
      target: { value: "20111111112" },
    });
    expect(q.getByLabelText(/CUIT o DNI/i)).toHaveValue("20-11111111-2");
    fireEvent.change(q.getByLabelText(/Límite crédito/i), {
      target: { value: "abc" },
    });
    fireEvent.click(q.getByRole("button", { name: /Registrar cliente/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/Límite de crédito inválido/i);
    expect(ctrl.llamadasDe("guardar_cliente")).toHaveLength(0);

    // Corregir límite y disparar error IPC visible dentro del Drawer.
    fireEvent.change(q.getByLabelText(/Límite crédito/i), {
      target: { value: "10000" },
    });
    fireEvent.click(q.getByRole("button", { name: /Registrar cliente/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/CUIT duplicado en padrón/i);

    // Editar cliente existente con éxito.
    fireEvent.click(q.getByRole("button", { name: /Cancelar/i }));
    fireEvent.click(screen.getByRole("button", { name: /Editar María López/i }));
    const dlgEdit = await screen.findByRole("dialog", { name: /Editar cliente #1/i });
    const qe = within(dlgEdit);
    fireEvent.change(qe.getByLabelText(/Teléfono/i), { target: { value: "11-9999-0000" } });
    fireEvent.change(qe.getByLabelText(/^Email$/i), { target: { value: "nuevo@ejemplo.ar" } });
    fireEvent.change(qe.getByLabelText(/Dirección/i), { target: { value: "Sarmiento 900" } });
    fireEvent.change(qe.getByLabelText(/Nota interna/i), { target: { value: "VIP" } });
    fireEvent.click(qe.getByRole("button", { name: /Guardar cambios/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_cliente")).toHaveLength(2));
    expect(ctrl.llamadasDe("guardar_cliente")[1]?.args).toMatchObject({
      entrada: {
        id: 1,
        nombre: "María López",
        telefono: "11-9999-0000",
        email: "nuevo@ejemplo.ar",
        direccion: "Sarmiento 900",
        nota: "VIP",
        limite_centavos: 500_000,
      },
    });
    await waitFor(() =>
      expect(screen.getAllByText(/Cliente actualizado\./i).length).toBeGreaterThanOrEqual(1),
    );
  });

  it("restringe acciones de gestión cuando el usuario es Cajero sin customers.manage", async () => {
    instalarMockTauri(
      {
        listar_clientes: () => CLIENTES_BASE,
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_libro_cliente: () => crearLibroBase(CLIENTES_BASE[0] as ClienteResumen),
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    renderPanel({ sesion: SESION_CAJERO_MOCK });
    await screen.findByText("María López");

    expect(screen.queryByRole("button", { name: /Nuevo cliente/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar María López/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Anonimizar María López/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /^Libro$/i })[0] as HTMLElement);
    const dlgLibro = await screen.findByRole("dialog", { name: /Libro de María López/i });
    expect(within(dlgLibro).queryByRole("button", { name: /Registrar/i })).not.toBeInTheDocument();
    expect(within(dlgLibro).queryByRole("button", { name: /Anular/i })).not.toBeInTheDocument();
  });

  it("permite registrar cobro/seña y anular movimiento en el Libro con confirmación", async () => {
    const cliente = CLIENTES_BASE[0] as ClienteResumen;
    const ctrl = instalarMockTauri(
      {
        listar_clientes: () => CLIENTES_BASE,
        listar_medios_pago: () => MEDIOS_BASE,
        obtener_libro_cliente: () => crearLibroBase(cliente),
        registrar_pago_cliente: (args) => {
          const entrada = args?.["entrada"] as { monto_centavos: number };
          return {
            ...crearLibroBase({ ...cliente, saldo_centavos: cliente.saldo_centavos - entrada.monto_centavos }),
          };
        },
        anular_pago_cliente: () => crearLibroBase({ ...cliente, saldo_centavos: 200_000 }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    renderPanel();
    await screen.findByText("María López");

    // Abrir libro vía evento global de navegación.
    window.dispatchEvent(
      new CustomEvent(EVENTO_SELECCIONAR_ENTIDAD, {
        detail: { tipo: "cliente", id: 1 },
      }),
    );
    const dlgLibro = await screen.findByRole("dialog", { name: /Libro de María López/i });
    const ql = within(dlgLibro);

    // Validación monto inválido.
    fireEvent.change(ql.getByLabelText(/Monto del movimiento/i), { target: { value: "0" } });
    fireEvent.click(ql.getByRole("button", { name: /^Registrar$/i }));
    expect(await ql.findByRole("alert")).toHaveTextContent(/mayor a cero/i);
    expect(ctrl.llamadasDe("registrar_pago_cliente")).toHaveLength(0);

    // Registro válido de seña.
    fireEvent.change(ql.getByLabelText(/Tipo de registro/i), { target: { value: "sena" } });
    fireEvent.change(ql.getByLabelText(/Medio de cobro/i), { target: { value: "transferencia" } });
    fireEvent.change(ql.getByLabelText(/Monto del movimiento/i), { target: { value: "250" } });
    fireEvent.click(ql.getByRole("button", { name: /^Registrar$/i }));

    await waitFor(() => expect(ctrl.llamadasDe("registrar_pago_cliente")).toHaveLength(1));
    expect(ctrl.llamadasDe("registrar_pago_cliente")[0]?.args).toMatchObject({
      entrada: {
        cliente_id: 1,
        monto_centavos: 25_000,
        medio_pago_codigo: "transferencia",
        tipo: "sena",
      },
    });

    // Anular movimiento existente con diálogo destructivo.
    fireEvent.click(ql.getByRole("button", { name: /^Anular$/i }));
    const dlgAnular = await screen.findByRole("dialog", {
      name: /Anular movimiento de cuenta corriente/i,
    });
    fireEvent.click(within(dlgAnular).getByRole("button", { name: /Anular movimiento/i }));
    await waitFor(() => expect(ctrl.llamadasDe("anular_pago_cliente")).toHaveLength(1));
    expect(ctrl.llamadasDe("anular_pago_cliente")[0]?.args).toMatchObject({
      movimientoId: 11,
    });

    fireEvent.click(ql.getByRole("button", { name: /^Cerrar$/i }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Libro de María López/i })).not.toBeInTheDocument(),
    );
  });

  it("exporta CSV, exporta JSON Ley 25.326, anonimiza cliente y atiende evento de filtro", async () => {
    const spyDescargar = vi
      .spyOn(reportesImpresion, "descargarArchivoTexto")
      .mockImplementation(() => {});
    const cliente = CLIENTES_BASE[0] as ClienteResumen;
    const ctrl = instalarMockTauri(
      {
        listar_clientes: () => CLIENTES_BASE,
        listar_medios_pago: () => MEDIOS_BASE,
        exportar_csv_reporte: () => ({
          nombre_archivo: "clientes.csv",
          contenido_csv: "nombre;documento\nMaría López;27-11111111-3",
        }),
        exportar_datos_cliente: () => ({
          cliente,
          movimientos: [],
          ventas_resumen: [],
          exportado_en: "2026-12-28 12:00",
        }),
        obtener_libro_cliente: () => crearLibroBase(cliente),
        anonimizar_cliente: () => ({
          ...cliente,
          nombre: "Cliente Anonimizado #1",
          documento: "",
          telefono: "",
          email: "",
          direccion: "",
          anonimizado: true,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    renderPanel();
    await screen.findByText("María López");

    // Exportar CSV.
    fireEvent.click(screen.getByRole("button", { name: /Exportar CSV/i }));
    await waitFor(() => expect(ctrl.llamadasDe("exportar_csv_reporte")).toHaveLength(1));
    expect(spyDescargar).toHaveBeenCalledWith(
      "clientes.csv",
      "nombre;documento\nMaría López;27-11111111-3",
    );

    // Exportar JSON Ley 25.326.
    fireEvent.click(screen.getByRole("button", { name: /JSON de María López/i }));
    await waitFor(() => expect(ctrl.llamadasDe("exportar_datos_cliente")).toHaveLength(1));
    expect(spyDescargar).toHaveBeenCalledWith(
      "cliente_1_ley25326.json",
      expect.stringContaining("2026-12-28 12:00"),
      "application/json",
    );

    // Anonimizar exige motivo obligatorio.
    fireEvent.click(screen.getByRole("button", { name: /Anonimizar María López/i }));
    const dlgAnon = await screen.findByRole("dialog", {
      name: /Anonimizar datos de María López/i,
    });
    const inputMotivo = within(dlgAnon).getByLabelText(/Motivo \(obligatorio\)/i);
    fireEvent.change(inputMotivo, { target: { value: "Pedido formal del titular" } });
    fireEvent.click(within(dlgAnon).getByRole("button", { name: /Anonimizar definitivamente/i }));
    await waitFor(() => expect(ctrl.llamadasDe("anonimizar_cliente")).toHaveLength(1));
    expect(ctrl.llamadasDe("anonimizar_cliente")[0]?.args).toMatchObject({
      clienteId: 1,
      motivo: "Pedido formal del titular",
    });

    // Evento global de filtro.
    window.dispatchEvent(
      new CustomEvent(EVENTO_APLICAR_FILTRO, {
        detail: { vista: "clientes", termino: "Ferretería" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Ferretería Norte S.R.L.")).toBeInTheDocument();
      expect(screen.queryByText("María López")).not.toBeInTheDocument();
    });
  });

  it("muestra alerta si falla la carga inicial de clientes", async () => {
    instalarMockTauri(
      {
        listar_clientes: () => {
          throw errorMostrador("BASE_DATOS", "No se pudo abrir la tabla clientes.");
        },
        listar_medios_pago: () => MEDIOS_BASE,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No se pudo abrir la tabla clientes/i,
    );
  });
});
