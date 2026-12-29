import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelConfiguracionComercio } from "./PanelConfiguracionComercio";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../lib/ContextoPerfil";
import { ProveedorSesion } from "../lib/ContextoSesion";
import { solicitarTabConfiguracion } from "../lib/navegacion";
import { PERFIL_PREVIEW_DEFAULT } from "../lib/perfil";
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

describe("PanelConfiguracionComercio (preferencias aisladas y SKU en vivo)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
    window.location.hash = "";
  });

  afterEach(() => {
    limpiarMockTauri();
    window.location.hash = "";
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

  it("valida CUIT, email y alerta de suba antes de guardar el perfil del comercio", async () => {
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
        guardar_perfil_comercio: (args) => args?.["perfil"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelConfiguracionComercio />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    fireEvent.change(screen.getByLabelText(/CUIT \(Módulo 11\)/i), { target: { value: "20-11111111-9" } });
    fireEvent.click(screen.getByRole("button", { name: /Guardar configuración/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Módulo 11/i);
    expect(ctrl.llamadasDe("guardar_perfil_comercio")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText(/CUIT \(Módulo 11\)/i), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: "mal-email" } });
    fireEvent.click(screen.getByRole("button", { name: /Guardar configuración/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/correo electrónico no tiene/i);

    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: "hola@ejemplo.ar" } });
    fireEvent.change(screen.getByLabelText(/Alerta de suba de costo/i), {
      target: { value: "invalido" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Guardar configuración/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/porcentaje válido/i);
    expect(ctrl.llamadasDe("guardar_perfil_comercio")).toHaveLength(0);
  });

  it("navega el rail con teclado, aplica preset/toggle de módulos, genera SKUs y limpia huérfanas", async () => {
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
        obtener_preset_rubro: () => ({
          ...MODULOS_DEFAULT,
          rubro_activo: "kiosco",
          mod_listas_precios: true,
          mod_arca_fiscal: true,
        }),
        actualizar_modulos_rubro: (args) => args?.["modulos"],
        previsualizar_proximo_sku: () => "ART-0001",
        generar_skus_faltantes: () => 1,
        limpiar_imagenes_huerfanas: () => 3,
        obtener_config_impresora: () => ({
          habilitada: false,
          modo: "spooler",
          nombre_impresora: "",
          ip: "",
          puerto: 9100,
          ancho_mm: 80,
          codepage_escpos: 16,
          cortar_papel: true,
          abrir_cajon_en_efectivo: false,
          pulso_cajon_pin: 0,
        }),
        listar_impresoras_sistema: () => [],
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorPerfil
        perfilInicial={PERFIL_PREVIEW_DEFAULT}
        modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: true }}
      >
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelConfiguracionComercio />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    // Teclado en el rail vertical: ArrowDown -> Rubro y Módulos, Home -> Comercio, End -> Avanzado.
    const tabComercio = screen.getByRole("tab", { name: /Comercio y Ticket/i });
    fireEvent.keyDown(tabComercio, { key: "ArrowDown" });
    expect(screen.getByRole("tab", { name: /Rubro y Módulos/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: /^Kiosco$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("obtener_preset_rubro")).toHaveLength(1));
    expect(await screen.findByText(/Perfil multirubro aplicado: Kiosco/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: /Variantes y atributos/i }));
    await waitFor(() => expect(ctrl.llamadasDe("actualizar_modulos_rubro")).toHaveLength(2));
    expect(await screen.findByText(/Módulo actualizado\./i)).toBeInTheDocument();

    // Ir a Productos y SKU y generar SKUs faltantes.
    fireEvent.click(screen.getByRole("tab", { name: /Productos y SKU/i }));
    fireEvent.click(screen.getByRole("button", { name: /Generar SKUs faltantes/i }));
    expect(await screen.findByText(/Se generaron 1 SKU faltantes\./i)).toBeInTheDocument();

    // Ir a Cobros y Facturación (con ARCA activo) y navegar a vista de 1.º nivel.
    fireEvent.click(screen.getByRole("tab", { name: /Cobros y Facturación/i }));
    fireEvent.click(screen.getByRole("button", { name: /Ir a Facturación y Cobros/i }));
    expect(window.location.hash).toBe("#/facturacion");

    // Ir a Impresora y Cajón y abrir modal de escáner.
    fireEvent.click(screen.getByRole("tab", { name: /Impresora y Cajón/i }));
    fireEvent.click(screen.getByRole("button", { name: /Abrir escáner y calibrador/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Avanzado: limpiar imágenes huérfanas.
    const tabCobros = screen.getByRole("tab", { name: /Cobros y Facturación/i });
    fireEvent.keyDown(tabCobros, { key: "End" });
    expect(screen.getByRole("tab", { name: /^Avanzado$/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: /Limpiar imágenes huérfanas/i }));
    expect(
      await screen.findByText(/Limpieza completada: 3 archivos huérfanos eliminados\./i),
    ).toBeInTheDocument();

    // Home vuelve a Comercio y Ticket.
    fireEvent.keyDown(screen.getByRole("tab", { name: /^Avanzado$/i }), { key: "Home" });
    expect(tabComercio).toHaveAttribute("aria-selected", "true");
  });

  it("oculta Avanzado para cajero, ignora deep-link a avanzado y maneja ARCA desactivado/sin permiso", async () => {
    instalarMockTauri(
      {
        obtener_estado_sistema: () => {
          throw errorMostrador("PERMISO_DENEGADO", "Sin acceso.");
        },
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    const { rerender } = render(
      <ProveedorPerfil
        perfilInicial={PERFIL_PREVIEW_DEFAULT}
        modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: false }}
      >
        <ProveedorSesion sesion={SESION_CAJERO_MOCK}>
          <PanelConfiguracionComercio />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );

    expect(screen.queryByRole("tab", { name: /^Avanzado$/i })).not.toBeInTheDocument();
    solicitarTabConfiguracion("avanzado");
    expect(screen.getByRole("tab", { name: /Comercio y Ticket/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: /Cobros y Facturación/i }));
    expect(
      screen.getByText(/Necesitás permiso de administrador para configurar facturación/i),
    ).toBeInTheDocument();

    // Como admin con ARCA desactivado ofrece ir a Rubro y Módulos.
    rerender(
      <ProveedorPerfil
        perfilInicial={PERFIL_PREVIEW_DEFAULT}
        modulosIniciales={{ ...MODULOS_DEFAULT, mod_arca_fiscal: false }}
      >
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <PanelConfiguracionComercio />
        </ProveedorSesion>
      </ProveedorPerfil>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Ir a Rubro y Módulos/i }));
    expect(screen.getByRole("tab", { name: /Rubro y Módulos/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
