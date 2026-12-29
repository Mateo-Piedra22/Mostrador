import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerHistorialCambios, type EstadoActualizacion } from "../../lib/tauri";
import { VERSION_APP } from "../../lib/version";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";
import { TabActualizaciones, type TabActualizacionesProps } from "./TabActualizaciones";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

vi.mock("../../lib/tauri", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/tauri")>();
  return {
    ...real,
    obtenerHistorialCambios: vi.fn(),
  };
});

const ACTUALIZACION_DISPONIBLE: EstadoActualizacion = {
  version_actual: VERSION_APP,
  disponible: true,
  version_nueva: "0.8.0",
  fecha: "2026-12-28T15:00:00Z",
  notas: "### Novedades\n- Actualizador directo con progreso\n- Historial de cambios en Configuración\n\nGracias por usar Mostrador.",
  mensaje: "Nueva versión 0.8.0 disponible para instalar.",
  error: null,
};

function renderTab(overrides: Partial<TabActualizacionesProps> = {}) {
  const onBuscarActualizaciones = vi.fn();
  const onInstalarActualizacion = vi.fn();
  const onToggleAutoCheck = vi.fn();
  render(
    <TabActualizaciones
      actualizacion={null}
      verificando={false}
      instalando={false}
      progreso={null}
      ultimoChequeo={null}
      autoCheck
      puedeInstalar
      onBuscarActualizaciones={onBuscarActualizaciones}
      onInstalarActualizacion={onInstalarActualizacion}
      onToggleAutoCheck={onToggleAutoCheck}
      {...overrides}
    />,
  );
  return { onBuscarActualizaciones, onInstalarActualizacion, onToggleAutoCheck };
}

beforeEach(() => {
  instalarPolyfillDialog();
  vi.mocked(obtenerHistorialCambios).mockResolvedValue([
    {
      version: VERSION_APP,
      fecha: "2026-12-20",
      resumen: "Mejoras de estabilidad y caja.",
      secciones: [
        {
          titulo: "Agregado",
          items: ["Cobro digital integrado", "Escáner móvil por QR"],
        },
      ],
    },
    {
      version: "0.6.0",
      fecha: "2026-11-15",
      resumen: null,
      secciones: [
        {
          titulo: "Corregido",
          items: ["Ajuste de redondeo comercial"],
        },
      ],
    },
  ]);
});

afterEach(() => {
  limpiarMockTauri();
  vi.clearAllMocks();
});

describe("TabActualizaciones", () => {
  it("muestra versión instalada, toggle auto-check y changelog con la versión instalada abierta", async () => {
    const { onBuscarActualizaciones, onToggleAutoCheck } = renderTab({
      ultimoChequeo: "2026-12-28T12:30:00Z",
    });

    expect(screen.getByText(`v${VERSION_APP}`, { selector: ".upd-version-valor" })).toBeInTheDocument();

    const entradaInstalada = (await screen.findByText("Cobro digital integrado")).closest("details");
    expect(entradaInstalada).toHaveAttribute("open");
    expect(screen.getByText("Instalada")).toBeInTheDocument();

    const entradaVieja = screen.getByText("Ajuste de redondeo comercial").closest("details");
    expect(entradaVieja).not.toHaveAttribute("open");

    fireEvent.click(screen.getByRole("switch", { name: /Buscar actualizaciones automáticamente/i }));
    expect(onToggleAutoCheck).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: /Buscar actualizaciones/i }));
    expect(onBuscarActualizaciones).toHaveBeenCalledTimes(1);
  });

  it("permite al administrador confirmar respaldo pre_update e instalar versión esperada", async () => {
    instalarMockTauri({}, { sesion: SESION_ADMIN_MOCK });
    const { onInstalarActualizacion } = renderTab({
      actualizacion: ACTUALIZACION_DISPONIBLE,
      puedeInstalar: true,
    });

    await screen.findByText("Cobro digital integrado");
    expect(screen.getByText("Nueva versión disponible: v0.8.0")).toBeInTheDocument();
    expect(screen.getByText("Actualizador directo con progreso")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Descargar e instalar v0\.8\.0/i }));
    const dialogo = await screen.findByRole("dialog", { name: /Instalar Mostrador v0\.8\.0/i });
    expect(dialogo).toHaveTextContent(/pre_update/i);
    expect(dialogo).toHaveTextContent(/reiniciará/i);
    expect(onInstalarActualizacion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Respaldar e instalar/i }));
    await waitFor(() => expect(onInstalarActualizacion).toHaveBeenCalledWith("0.8.0"));
  });

  it("oculta botón instalar y toggle en modo solo lectura para cajero", async () => {
    renderTab({
      actualizacion: ACTUALIZACION_DISPONIBLE,
      puedeInstalar: false,
      soloLectura: true,
    });

    await screen.findByText("Cobro digital integrado");
    expect(
      screen.getByText(/Avisá a un administrador para instalarla/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Descargar e instalar/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /Buscar actualizaciones automáticamente/i }),
    ).not.toBeInTheDocument();
  });

  it("muestra barra de progreso nativa y bytes formateados en es-AR durante la instalación", async () => {
    renderTab({
      actualizacion: ACTUALIZACION_DISPONIBLE,
      instalando: true,
      progreso: {
        fase: "descargando",
        bytes_descargados: 5 * 1024 * 1024,
        bytes_total: 20 * 1024 * 1024,
        porcentaje: 25,
      },
    });

    await screen.findByText("Cobro digital integrado");
    const barra = screen.getByRole("progressbar");
    expect(barra.tagName).toBe("PROGRESS");
    expect(barra).toHaveAttribute("aria-valuenow", "25");
    expect(barra).toHaveAttribute("value", "25");
    expect(screen.getByText(/5,0 MB \/ 20,0 MB · 25 %/)).toBeInTheDocument();
  });

  it("muestra aviso honesto ante error de consulta o release borrador", async () => {
    renderTab({
      actualizacion: {
        version_actual: VERSION_APP,
        disponible: false,
        version_nueva: null,
        fecha: null,
        notas: null,
        mensaje: "No se pudo consultar ahora.",
        error: "No se encontró el archivo de release publicado (404).",
      },
    });

    await screen.findByText("Cobro digital integrado");
    expect(screen.getByText("Error al consultar")).toBeInTheDocument();
    expect(
      screen.getByText("No se encontró el archivo de release publicado (404)."),
    ).toBeInTheDocument();
  });

  it("muestra estado vacío honesto cuando no hay entradas en el historial local", async () => {
    vi.mocked(obtenerHistorialCambios).mockResolvedValueOnce([]);
    renderTab();
    expect(await screen.findByText(/Sin historial local disponible/i)).toBeInTheDocument();
  });
});
