import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProveedorPerfil } from "../../lib/ContextoPerfil";
import { VERSION_APP } from "../../lib/version";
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
  delete document.documentElement.dataset.texto;
});

afterEach(() => {
  limpiarMockTauri();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
  delete document.documentElement.dataset.texto;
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
    expect(screen.getByRole("menuitemradio", { name: "Paleta ArgenPOS Esmeralda" })).toBeInTheDocument();

    const opcion = screen.getByRole("menuitemradio", { name: "Paleta Lino" });
    expect(opcion).toHaveClass("menu-paleta-btn");
    expect(opcion.getAttribute("aria-checked")).toBe("false");
    opcion.focus();
    expect(opcion).toHaveFocus();

    // Verifica versión SSOT en el bloque de identidad y marca Check en la paleta activa.
    const menu = screen.getByRole("menu", { name: "Opciones de usuario" });
    expect(menu).toHaveTextContent(`v${VERSION_APP}`);
    const predeterminada = screen.getByRole("menuitemradio", { name: "Paleta Predeterminada" });
    expect(predeterminada.getAttribute("aria-checked")).toBe("true");
    expect(predeterminada.querySelector(".menu-swatch-check")).not.toBeNull();
  });

  it("usa temaEfectivo en etiquetas de paleta cuando el tema es sistema oscuro", async () => {
    const matchMediaOrig = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("dark"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    try {
      render(
        <ProveedorPerfil>
          <MenuUsuario
            nombre="Sofía Encargada"
            rol="Encargado"
            hayActualizacion={false}
            seguridadActiva={false}
            versionApp="0.8.0"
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
      fireEvent.click(screen.getByRole("button", { name: /Opciones de Sofía Encargada/i }));
      fireEvent.click(screen.getByRole("menuitemradio", { name: "Seguir sistema" }));
      fireEvent.click(screen.getByRole("button", { name: /Opciones de Sofía Encargada/i }));

      expect(screen.getByRole("menuitemradio", { name: "Paleta Lino Noche" })).toBeInTheDocument();
      expect(screen.getByRole("menuitemradio", { name: "Paleta ArgenPOS Esmeralda Noche" })).toBeInTheDocument();
      expect(screen.getByRole("menu", { name: "Opciones de usuario" })).toHaveTextContent("v0.8.0");
      expect(screen.queryByRole("menuitem", { name: "Cerrar sesión" })).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMediaOrig });
    }
  });

  it("renderiza el popover dentro del <dialog open> contenedor para no quedar detrás del backdrop", async () => {
    render(
      <ProveedorPerfil>
        <dialog open aria-label="Menú móvil">
          <MenuUsuario
            nombre="Mateo Cajero"
            rol="Cajero"
            hayActualizacion
            seguridadActiva
            onBuscarActualizaciones={vi.fn()}
            onAbrirAtajos={vi.fn()}
            onBloquear={vi.fn()}
            onSalir={vi.fn()}
          />
        </dialog>
      </ProveedorPerfil>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Mateo Cajero/i }));

    const dialogo = screen.getByRole("dialog", { name: "Menú móvil" });
    const menu = screen.getByRole("menu", { name: "Opciones de usuario" });
    expect(dialogo.contains(menu)).toBe(true);
    expect(menu.querySelector(".menu-item-punto")).not.toBeNull();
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

    // Escala tipográfica accesible: Normal / Grande / XL.
    expect(screen.getByRole("menuitemradio", { name: "Texto normal" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Texto extra grande" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.texto).toBe("extra");
    });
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
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Paleta ArgenPOS Esmeralda" }));

    await waitFor(() => {
      expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
    });
    expect(control.llamadasDe("guardar_preferencias_ui")[0]?.args).toMatchObject({
      paleta: "argenpos",
    });
  });

  it("navega directo a Actualizaciones y novedades mediante onIrAActualizaciones", async () => {
    const onIrAActualizaciones = vi.fn();
    const onBuscarActualizaciones = vi.fn();
    render(
      <ProveedorPerfil>
        <MenuUsuario
          nombre="Ana Admin"
          rol="Administrador"
          hayActualizacion
          seguridadActiva
          onBuscarActualizaciones={onBuscarActualizaciones}
          onIrAActualizaciones={onIrAActualizaciones}
          onAbrirAtajos={vi.fn()}
          onBloquear={vi.fn()}
          onSalir={vi.fn()}
        />
      </ProveedorPerfil>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: /Opciones de Ana Admin/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Actualizaciones y novedades/i }));
    expect(onIrAActualizaciones).toHaveBeenCalledTimes(1);
    expect(onBuscarActualizaciones).not.toHaveBeenCalled();
  });
});
