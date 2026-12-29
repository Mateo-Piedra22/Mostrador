import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanelConfiguracionComercio } from "./PanelConfiguracionComercio";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";
import { ProveedorSesion } from "../lib/ContextoSesion";
import { PERFIL_PREVIEW_DEFAULT } from "../lib/perfil";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

describe("PanelConfiguracionComercio (preferencias aisladas y SKU en vivo)", () => {
  afterEach(() => {
    limpiarMockTauri();
  });

  it("no sobrescribe preferencias_json con preferencias personales al guardar el comercio y previsualiza SKU en vivo", async () => {
    const perfilConPrefs = {
      ...PERFIL_PREVIEW_DEFAULT,
      nombre_comercio: "Kiosco Centro",
      condicion_iva: "monotributo",
      tema: "papel" as const,
      preferencias_json: JSON.stringify({ tabs: { ventas: "validas" } }),
      formato_sku_modo: "secuencial" as const,
      formato_sku_prefijo: "ART",
      formato_sku_separador: "-",
      formato_sku_ancho: 4,
      sku_secuencia: 7,
    };
    const ctrl = instalarMockTauri(
      {
        obtener_estado_sistema: () => ({
          version_app: "0.7.0",
          version_esquema: 16,
          modo_journal: "wal",
          ruta_bd: "C:\\datos\\mostrador.db",
          integridad_ok: true,
          total_productos: 5,
          modulos: MODULOS_DEFAULT,
          en_vista_previa: false,
        }),
        previsualizar_proximo_sku: () => "ART-0007",
        guardar_perfil_comercio: (args) => args?.["perfil"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil perfilInicial={perfilConPrefs} modulosIniciales={MODULOS_DEFAULT}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelConfiguracionComercio />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    // Guardar comercio sin inyectar paleta/densidad/toast_posicion dentro de preferencias_json.
    fireEvent.click(screen.getByRole("button", { name: /Guardar configuración/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_perfil_comercio")).toHaveLength(1));
    const perfilEnviado = ctrl.llamadasDe("guardar_perfil_comercio")[0]?.args?.["perfil"] as {
      condicion_iva: string;
      preferencias_json: string;
    };
    expect(perfilEnviado.condicion_iva).toBe("monotributo");
    const parsedPrefs = JSON.parse(perfilEnviado.preferencias_json) as Record<string, unknown>;
    expect(parsedPrefs).toEqual({ tabs: { ventas: "validas" } });
    expect("paleta" in parsedPrefs).toBe(false);
    expect("densidad" in parsedPrefs).toBe(false);
    expect("toast_posicion" in parsedPrefs).toBe(false);

    // En Productos y SKU, al editar el prefijo se muestra la vista previa en vivo sin guardar.
    fireEvent.click(screen.getByRole("tab", { name: /Productos y SKU/i }));
    expect(await screen.findByText(/Próximo ejemplo: ART-0007/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Prefijo$/i), { target: { value: "IND" } });
    expect(screen.getByText(/Vista previa sin guardar: IND-0007/i)).toBeInTheDocument();
  });
});
