import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabAvanzado } from "./TabAvanzado";
import {
  CLAVE_TOKEN_SESION,
  guardarTokenSesion,
  obtenerTokenSesion,
} from "../../lib/ipc";
import * as reportesImpresion from "../../lib/reportes_impresion";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

describe("TabAvanzado (confirmación de migración legacy y limpieza de token)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
    window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
  });

  afterEach(() => {
    limpiarMockTauri();
    window.sessionStorage.removeItem(CLAVE_TOKEN_SESION);
  });

  it("exige confirmación antes de importar mostrador.json y limpia el token local al completar", async () => {
    const onRecargarEstado = vi.fn().mockResolvedValue(undefined);
    const ctrl = instalarMockTauri(
      {
        migrar_desde_legacy_json: () => ({
          schema_origen: 7,
          productos: 12,
          clientes: 3,
          ventas: 40,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    guardarTokenSesion("token-activo-antes-de-migrar");

    const { container } = render(
      <TabAvanzado
        estadoSistema={null}
        onLimpiarHuerfanas={() => {}}
        onRecargarEstado={onRecargarEstado}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const archivo = new File([JSON.stringify({ version: 7 })], "mostrador.json", {
      type: "application/json",
    });
    Object.defineProperty(archivo, "text", {
      value: () => Promise.resolve(JSON.stringify({ version: 7 })),
    });
    fireEvent.change(input, { target: { files: [archivo] } });

    const dlg = await screen.findByRole("dialog", { name: /Confirmar importación de mostrador\.json/i });
    expect(ctrl.llamadasDe("migrar_desde_legacy_json")).toHaveLength(0);
    expect(obtenerTokenSesion()).toBe("token-activo-antes-de-migrar");

    fireEvent.click(within(dlg).getByRole("button", { name: /Importar y cerrar sesiones/i }));

    await waitFor(() => expect(ctrl.llamadasDe("migrar_desde_legacy_json")).toHaveLength(1));
    await waitFor(() => expect(obtenerTokenSesion()).toBeNull());
    expect(onRecargarEstado).toHaveBeenCalledTimes(1);
  });

  it("muestra indicadores de diagnóstico, exporta JSON, limpia huérfanas y tolera errores de migración", async () => {
    const spyDescargar = vi
      .spyOn(reportesImpresion, "descargarArchivoTexto")
      .mockImplementation(() => {});
    const onLimpiar = vi.fn();
    const ctrl = instalarMockTauri(
      {
        exportar_diagnostico_soporte: () => ({
          nombre_archivo: "diagnostico.json",
          contenido_json: '{"ok":true}',
        }),
        migrar_desde_legacy_json: () => {
          throw errorMostrador("MIGRACION", "Respaldo heredado corrupto.");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );
    guardarTokenSesion("token-debe-persistir");

    const { container, rerender } = render(
      <TabAvanzado
        estadoSistema={{
          version_app: "0.7.0",
          version_esquema: 16,
          modo_journal: "wal",
          ruta_bd: "C:\\datos\\mostrador.db",
          integridad_ok: true,
          total_productos: 42,
          total_categorias: 4,
          total_clientes: 10,
          total_ventas: 20,
          total_medios_pago: 4,
          total_alicuotas_iva: 3,
          modulos: {
            rubro_activo: "general",
            mod_variantes: false,
            mod_balanzas_ean13: false,
            mod_lotes_vencimientos: false,
            mod_series_garantia: false,
            mod_listas_precios: false,
            mod_combos_promos: false,
            mod_cuentas_corrientes: false,
            mod_arca_fiscal: false,
          },
          en_vista_previa: false,
        }}
        onLimpiarHuerfanas={onLimpiar}
        onRecargarEstado={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("C:\\datos\\mostrador.db")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Exportar diagnóstico JSON/i }));
    await waitFor(() => expect(ctrl.llamadasDe("exportar_diagnostico_soporte")).toHaveLength(1));
    expect(spyDescargar).toHaveBeenCalledWith(
      "diagnostico.json",
      '{"ok":true}',
      "application/json",
    );

    fireEvent.click(screen.getByRole("button", { name: /Limpiar imágenes huérfanas/i }));
    expect(onLimpiar).toHaveBeenCalledTimes(1);

    // Cancelar migración no invoca IPC.
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const archivo = new File(["{}"], "viejo.json", { type: "application/json" });
    Object.defineProperty(archivo, "text", { value: () => Promise.resolve("{}") });
    fireEvent.change(input, { target: { files: [archivo] } });
    const dlg = await screen.findByRole("dialog", { name: /Confirmar importación/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /Cancelar/i }));
    expect(ctrl.llamadasDe("migrar_desde_legacy_json")).toHaveLength(0);

    // Si falla migrar_desde_legacy_json, se preserva el token local.
    fireEvent.change(input, { target: { files: [archivo] } });
    const dlg2 = await screen.findByRole("dialog", { name: /Confirmar importación/i });
    fireEvent.click(within(dlg2).getByRole("button", { name: /Importar y cerrar sesiones/i }));
    await waitFor(() => expect(ctrl.llamadasDe("migrar_desde_legacy_json")).toHaveLength(1));
    expect(obtenerTokenSesion()).toBe("token-debe-persistir");

    // Estado de integridad con error y vista previa web.
    rerender(
      <TabAvanzado
        estadoSistema={{
          version_app: "0.7.0",
          version_esquema: 16,
          modo_journal: "wal",
          ruta_bd: "",
          integridad_ok: false,
          total_productos: null,
          total_categorias: null,
          total_clientes: null,
          total_ventas: null,
          total_medios_pago: null,
          total_alicuotas_iva: null,
          modulos: {
            rubro_activo: "general",
            mod_variantes: false,
            mod_balanzas_ean13: false,
            mod_lotes_vencimientos: false,
            mod_series_garantia: false,
            mod_listas_precios: false,
            mod_combos_promos: false,
            mod_cuentas_corrientes: false,
            mod_arca_fiscal: false,
          },
          en_vista_previa: true,
        }}
        onLimpiarHuerfanas={onLimpiar}
        onRecargarEstado={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByText("Revisar")).toBeInTheDocument();
    expect(screen.getByText(/Vista previa web/i)).toBeInTheDocument();

    spyDescargar.mockRestore();
  });
});
