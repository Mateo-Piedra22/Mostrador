import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProveedorPerfil } from "../../lib/ContextoPerfil";
import { MenuUsuario } from "./MenuUsuario";
import { instalarMockTauri, invocarMock, limpiarMockTauri } from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

async function renderMenu() {
  const vista = render(
    <ProveedorPerfil>
      <MenuUsuario
        nombre="Lucía Cajera"
        rol="Cajero"
        hayActualizacion={false}
        seguridadActiva
        onBuscarActualizaciones={vi.fn()}
        onAbrirAtajos={vi.fn()}
        onBloquear={vi.fn()}
        onSalir={vi.fn()}
      />
    </ProveedorPerfil>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return vista;
}

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
});

afterEach(() => {
  limpiarMockTauri();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
});

describe("MenuUsuario (selector de tema y paleta accesible)", () => {
  it("ofrece temas y paletas con aria-label y foco visible", async () => {
    await renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Lucía Cajera/i }));

    expect(screen.getByRole("menuitemradio", { name: "Tema Papel (claro)" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Tema Obsidiana (oscuro)" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Seguir sistema" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Paleta Predeterminada" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Paleta Lino" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Paleta ArgenPOS Cobalto" })).toBeInTheDocument();

    const opcion = screen.getByRole("menuitemradio", { name: "Paleta Lino" });
    expect(opcion).toHaveClass("menu-popover-item");
    expect(opcion.getAttribute("aria-checked")).toBe("false");
    opcion.focus();
    expect(opcion).toHaveFocus();
  });

  it("cambia el tema y la paleta usando el contexto", async () => {
    await renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Lucía Cajera/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Paleta Lino" }));

    await waitFor(() => {
      expect(document.documentElement.dataset.paleta).toBe("lino");
    });

    fireEvent.click(screen.getByRole("button", { name: /Opciones de Lucía Cajera/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Tema Obsidiana (oscuro)" }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("obsidiana");
    });
    // Con Lino Noche AA+ disponible, data-paleta se preserva también en Obsidiana.
    expect(document.documentElement.dataset.paleta).toBe("lino");

    // Verifica selector de densidad y las 6 posiciones de avisos.
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Lucía Cajera/i }));
    expect(screen.getByRole("menuitemradio", { name: "Densidad cómoda" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Densidad compacta" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Avisos arriba al centro" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Avisos abajo a la izquierda" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Avisos abajo al centro" })).toBeInTheDocument();
  });

  it("persiste tema y paleta en modo Tauri mediante guardar_preferencias_ui", async () => {
    const control = instalarMockTauri({
      obtener_perfil_comercio: () => ({
        nombre_comercio: "Mostrador",
        tema: "papel",
        preferencias_json: "{}",
      }),
      obtener_estado_sistema: () => ({
        version_app: "0.7.0",
        version_esquema: 11,
        ruta_bd: null,
        modo_journal: "wal",
        integridad_ok: true,
        en_vista_previa: false,
        modulos: {
          rubro_activo: "general",
          mod_variantes: false,
          mod_balanzas_ean13: false,
          mod_lotes_vencimientos: false,
          mod_series_garantia: false,
          mod_listas_precios: false,
          mod_combos_promos: false,
          mod_cuentas_corrientes: true,
          mod_arca_fiscal: false,
        },
      }),
      guardar_preferencias_ui: (args) => ({
        nombre_comercio: "Mostrador",
        tema: args?.tema ?? "papel",
        preferencias_json: JSON.stringify({ paleta: args?.paleta ?? "ninguna" }),
      }),
    });

    await renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Lucía Cajera/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Paleta ArgenPOS Cobalto" }));

    await waitFor(() => {
      expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
    });
    expect(control.llamadasDe("guardar_preferencias_ui")[0]?.args).toMatchObject({
      paleta: "argenpos",
    });
  });
});
