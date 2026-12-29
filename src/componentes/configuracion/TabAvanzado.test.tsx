import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabAvanzado } from "./TabAvanzado";
import {
  CLAVE_TOKEN_SESION,
  guardarTokenSesion,
  obtenerTokenSesion,
} from "../../lib/ipc";
import {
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
});
