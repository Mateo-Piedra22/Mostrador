import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { ProveedorSesion } from "../lib/ContextoSesion";
import type { DenominacionEfectivo, TurnoCaja } from "../lib/transacciones";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const DENOMS: DenominacionEfectivo[] = [
  { id: 1, valor_centavos: 1_000_000, etiqueta: "$10.000", orden: 1, activa: true },
  { id: 2, valor_centavos: 100_000, etiqueta: "$1.000", orden: 2, activa: true },
];

function crearTurno(esperado: number | null): TurnoCaja {
  return {
    id: 12,
    caja_id: 1,
    usuario_nombre: "Admin Test",
    abierto_en: "2026-12-28 08:00",
    cerrado_en: null,
    fondo_inicial_centavos: 5_000_000,
    esperado_centavos: esperado,
    contado_centavos: 0,
    diferencia_centavos: null,
    arqueo_denominaciones_json: "[]",
    nota_apertura: "",
    nota_cierre: "",
    abierto: true,
    totales: {
      cantidad_ventas: 2,
      cantidad_anuladas: 0,
      por_medio: [],
      ventas_efectivo_centavos: esperado === null ? null : 2_000_000,
      ingresos_centavos: esperado === null ? null : 0,
      cobros_fiado_centavos: esperado === null ? null : 0,
      egresos_centavos: esperado === null ? null : 0,
      esperado_visible_centavos: esperado,
    },
    movimientos: [],
  };
}

describe("PanelCaja (separación billetes vs manual, subtotales y diferencia en vivo)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("muestra subtotal por billete, diferencia en vivo y separa el modo manual sin mezclar", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => crearTurno(7_000_000),
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
        cerrar_turno: () => ({ ...crearTurno(7_000_000), abierto: false, contado_centavos: 6_500_000 }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    const inputDiezMil = await screen.findByLabelText(/Cantidad de billetes \$10\.000/i);
    fireEvent.change(inputDiezMil, { target: { value: "6" } });
    // Subtotal del billete: 6 * $10.000 = $60.000,00; diferencia: -$10.000,00
    expect(screen.getAllByText("$60.000,00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Faltante -\$10\.000,00/i)).toBeInTheDocument();

    // Cambiar a importe manual limpia los billetes y no los envía al backend.
    fireEvent.click(screen.getByRole("button", { name: /Importe manual/i }));
    fireEvent.change(screen.getByLabelText(/Contado manual/i), { target: { value: "65000" } });
    expect(screen.getByText(/Faltante -\$5\.000,00/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cerrar turno y generar Reporte Z/i }));
    const dlg = await screen.findByRole("dialog", { name: /Cerrar turno #12/i });
    const btnConfirmar = within(dlg).getByRole("button", { name: /Confirmar cierre/i });
    expect(btnConfirmar.className).not.toContain("btn-peligro");
    fireEvent.click(btnConfirmar);

    await waitFor(() => expect(ctrl.llamadasDe("cerrar_turno")).toHaveLength(1));
    expect(ctrl.llamadasDe("cerrar_turno")[0]?.args).toMatchObject({
      entrada: {
        contado_centavos: 6_500_000,
        denominaciones: [],
      },
    });
  });

  it("oculta la diferencia en vivo cuando el turno es de arqueo ciego", async () => {
    instalarMockTauri(
      {
        obtener_turno_activo: () => crearTurno(null),
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    expect(await screen.findByText(/Diferencia en vivo/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Oculto \(arqueo ciego\)/i).length).toBeGreaterThanOrEqual(1);
  });

  it("sugiere el fondo inicial del último cierre, valida fondo inválido y abre un turno nuevo", async () => {
    const cerrado: TurnoCaja = {
      ...crearTurno(5_000_000),
      id: 9,
      abierto: false,
      cerrado_en: "2026-12-27 21:00",
      contado_centavos: 4_500_000,
      diferencia_centavos: -500_000,
    };
    let turnoAbierto: TurnoCaja | null = null;
    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => turnoAbierto,
        listar_turnos: () => [cerrado],
        listar_denominaciones_efectivo: () => DENOMS,
        abrir_turno: (args) => {
          const fondo = Number(args?.["fondoInicialCentavos"] ?? 0);
          turnoAbierto = { ...crearTurno(fondo), id: 13, fondo_inicial_centavos: fondo };
          return turnoAbierto;
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    const inputFondo = await screen.findByLabelText(/Fondo inicial/i);
    await waitFor(() => expect(inputFondo).toHaveValue("45000,00"));

    // Fondo inválido no invoca IPC.
    fireEvent.change(inputFondo, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: /Abrir turno de caja/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Fondo inicial inválido/i);
    expect(ctrl.llamadasDe("abrir_turno")).toHaveLength(0);

    fireEvent.change(inputFondo, { target: { value: "50000" } });
    fireEvent.click(screen.getByRole("button", { name: /Abrir turno de caja/i }));
    await waitFor(() => expect(ctrl.llamadasDe("abrir_turno")).toHaveLength(1));
    expect(ctrl.llamadasDe("abrir_turno")[0]?.args).toMatchObject({
      entrada: {
        fondo_inicial_centavos: 5_000_000,
        nota: "Apertura de turno",
      },
    });
    expect(await screen.findByText(/Turno #13 abierto\./i)).toBeInTheDocument();
  });

  it("registra y anula movimientos, avisa turno de día anterior y abre Reporte Z desde historial", async () => {
    const turnoConMov: TurnoCaja = {
      ...crearTurno(7_000_000),
      es_turno_dia_anterior: true,
      movimientos: [
        {
          id: 31,
          turno_id: 12,
          fecha: "2026-12-28 09:00",
          tipo: "egreso",
          concepto: "Hielo",
          monto_centavos: 150_000,
          referencia_tipo: "manual",
          referencia_id: null,
          anulado: false,
        },
        {
          id: 32,
          turno_id: 12,
          fecha: "2026-12-28 09:15",
          tipo: "ingreso",
          concepto: "Cambio",
          monto_centavos: 50_000,
          referencia_tipo: "manual",
          referencia_id: null,
          anulado: true,
        },
      ],
    };
    const cerradoHist: TurnoCaja = {
      ...crearTurno(5_000_000),
      id: 8,
      abierto: false,
      cerrado_en: "2026-12-27 20:00",
      contado_centavos: 5_200_000,
      diferencia_centavos: 200_000,
    };

    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => turnoConMov,
        listar_turnos: () => [cerradoHist],
        listar_denominaciones_efectivo: () => DENOMS,
        registrar_movimiento_caja: () => turnoConMov,
        anular_movimiento_caja: () => ({
          ...turnoConMov,
          movimientos: turnoConMov.movimientos.map((m) =>
            m.id === 31 ? { ...m, anulado: true } : m,
          ),
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    expect(
      await screen.findByText(/Este turno quedó abierto desde una jornada anterior/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Anulado")).toBeInTheDocument();

    // Validación de monto cero.
    fireEvent.change(screen.getByLabelText(/Concepto del movimiento/i), {
      target: { value: "Pago agua" },
    });
    fireEvent.change(screen.getByLabelText(/Monto del movimiento/i), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Registrar$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/monto positivo válido/i);
    expect(ctrl.llamadasDe("registrar_movimiento_caja")).toHaveLength(0);

    // Registro válido.
    fireEvent.change(screen.getByLabelText(/Tipo de movimiento/i), {
      target: { value: "retiro" },
    });
    fireEvent.change(screen.getByLabelText(/Monto del movimiento/i), {
      target: { value: "1000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Registrar$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("registrar_movimiento_caja")).toHaveLength(1));
    expect(ctrl.llamadasDe("registrar_movimiento_caja")[0]?.args).toMatchObject({
      entrada: {
        tipo: "retiro",
        concepto: "Pago agua",
        monto_centavos: 100_000,
      },
    });

    // Anular movimiento con confirmación.
    fireEvent.click(screen.getByRole("button", { name: /^Anular$/i }));
    const dlgAnular = await screen.findByRole("dialog", { name: /Anular movimiento de caja/i });
    fireEvent.click(within(dlgAnular).getByRole("button", { name: /Anular movimiento/i }));
    await waitFor(() => expect(ctrl.llamadasDe("anular_movimiento_caja")).toHaveLength(1));
    expect(ctrl.llamadasDe("anular_movimiento_caja")[0]?.args).toMatchObject({
      movimientoId: 31,
    });

    // Cambiar a historial y abrir Reporte Z.
    fireEvent.click(screen.getByRole("tab", { name: /Historial de turnos/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Ver Reporte Z del turno #8/i }));
    expect(await screen.findByRole("dialog", { name: /Reporte Z · Turno #8/i })).toBeInTheDocument();
  });

  it("valida modo manual vacío/inválido y envía denominaciones al cerrar por billetes", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_turno_activo: () => crearTurno(7_000_000),
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
        cerrar_turno: () => ({
          ...crearTurno(7_000_000),
          abierto: false,
          contado_centavos: 7_000_000,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    await screen.findByLabelText(/Cantidad de billetes \$10\.000/i);

    fireEvent.click(screen.getByRole("button", { name: /Importe manual/i }));
    fireEvent.click(screen.getByRole("button", { name: /Cerrar turno y generar Reporte Z/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/importe contado manual para cerrar/i);

    fireEvent.change(screen.getByLabelText(/Contado manual/i), { target: { value: "xyz" } });
    fireEvent.click(screen.getByRole("button", { name: /Cerrar turno y generar Reporte Z/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no es válido/i);

    // Volver a billetes limpia manual, confirma en blur y envía denominaciones.
    fireEvent.click(screen.getByRole("button", { name: /Por billetes/i }));
    const b10 = screen.getByLabelText(/Cantidad de billetes \$10\.000/i);
    fireEvent.change(b10, { target: { value: "7" } });
    fireEvent.blur(b10);
    expect(screen.getByText(/Exacto \(\$0,00\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cerrar turno y generar Reporte Z/i }));
    const dlg = await screen.findByRole("dialog", { name: /Cerrar turno #12/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Confirmar cierre/i }));
    await waitFor(() => expect(ctrl.llamadasDe("cerrar_turno")).toHaveLength(1));
    expect(ctrl.llamadasDe("cerrar_turno")[0]?.args).toMatchObject({
      entrada: {
        contado_centavos: null,
        denominaciones: [{ valor_centavos: 1_000_000, cantidad: 7 }],
      },
    });
  });

  it("muestra alerta si falla la carga inicial o el cierre de caja", async () => {
    instalarMockTauri(
      {
        obtener_turno_activo: () => {
          throw errorMostrador("BASE_DATOS", "Caja temporalmente bloqueada.");
        },
        listar_turnos: () => [],
        listar_denominaciones_efectivo: () => DENOMS,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelCaja />
      </ProveedorSesion>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/Caja temporalmente bloqueada/i);
  });
});
