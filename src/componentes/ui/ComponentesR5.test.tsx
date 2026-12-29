import { useRef, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProveedorPerfil } from "../../lib/ContextoPerfil";
import { AvisoEnLinea } from "./AvisoEnLinea";
import { ListaEditable } from "./ListaEditable";
import { MenuUsuario } from "./MenuUsuario";
import { useModalAccesible } from "./useModalAccesible";
import { invocarMock, limpiarMockTauri } from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

function DemoModalesAnidados() {
  const [abiertoA, setAbiertoA] = useState(false);
  const [abiertoB, setAbiertoB] = useState(false);
  const [abiertoNoModal, setAbiertoNoModal] = useState(false);
  const refA = useRef<HTMLDivElement>(null);
  const refB = useRef<HTMLDivElement>(null);
  const refNoModal = useRef<HTMLDivElement>(null);

  useModalAccesible({
    abierto: abiertoA,
    contenedor: refA,
    alEscape: () => setAbiertoA(false),
  });
  useModalAccesible({
    abierto: abiertoB,
    contenedor: refB,
    alEscape: () => setAbiertoB(false),
  });
  useModalAccesible({
    abierto: abiertoNoModal,
    contenedor: refNoModal,
    alEscape: () => setAbiertoNoModal(false),
    noModal: true,
  });

  return (
    <div>
      <button type="button" onClick={() => setAbiertoA(true)}>
        Abrir A
      </button>
      <button type="button" onClick={() => setAbiertoNoModal(true)}>
        Abrir panel
      </button>
      {abiertoA && (
        <div ref={refA} role="dialog" aria-label="Capa A">
          <button type="button" onClick={() => setAbiertoB(true)}>
            Abrir B
          </button>
        </div>
      )}
      {abiertoB && (
        <div ref={refB} role="dialog" aria-label="Capa B">
          <button type="button" onClick={() => setAbiertoB(false)}>
            Cerrar B
          </button>
        </div>
      )}
      {abiertoNoModal && (
        <div ref={refNoModal} role="menu" aria-label="Panel flotante">
          <button type="button">Opción panel</button>
        </div>
      )}
    </div>
  );
}

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
  delete document.documentElement.dataset.densidad;
  delete document.documentElement.dataset.modalAbierto;
});

afterEach(() => {
  limpiarMockTauri();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
  delete document.documentElement.dataset.densidad;
  delete document.documentElement.dataset.modalAbierto;
});

describe("Componentes UI blindados (Fase R5)", () => {
  it("useModalAccesible apila Escape LIFO y no bloquea scroll global con noModal", () => {
    render(<DemoModalesAnidados />);

    fireEvent.click(screen.getByRole("button", { name: "Abrir panel" }));
    expect(screen.getByRole("menu", { name: "Panel flotante" })).toBeInTheDocument();
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Panel flotante" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Abrir A" }));
    expect(document.documentElement.dataset.modalAbierto).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Abrir B" }));
    expect(document.documentElement.dataset.modalAbierto).toBe("1");
    expect(screen.getByRole("dialog", { name: "Capa B" })).toBeInTheDocument();

    // Primer Escape cierra solo la capa superior (B) y mantiene A abierta.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Capa B" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Capa A" })).toBeInTheDocument();
    expect(document.documentElement.dataset.modalAbierto).toBe("1");

    // Segundo Escape cierra A y libera el dataset.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Capa A" })).not.toBeInTheDocument();
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
  });

  it("AvisoEnLinea alterna roles A11y, ejecuta acción y permite descartar", () => {
    const onAccion = vi.fn();
    const onDescartar = vi.fn();
    const { rerender } = render(
      <AvisoEnLinea
        tono="err"
        titulo="Sin conexión"
        descartable
        onDescartar={onDescartar}
        accion={{ etiqueta: "Reintentar", onClick: onAccion }}
      >
        Verificá la red local.
      </AvisoEnLinea>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión");
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(onAccion).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(onDescartar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(<AvisoEnLinea tono="ok">Guardado con éxito.</AvisoEnLinea>);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("AvisoEnLinea usa role='status' para tonos no críticos", () => {
    render(
      <AvisoEnLinea tono="warn" titulo="Atención">
        Revisá los lotes próximos a vencer.
      </AvisoEnLinea>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Atención");
  });

  it("ListaEditable muestra estado vacío, tooltip de recorte y acciones", () => {
    const onEditar = vi.fn();
    const { rerender } = render(
      <ListaEditable<{ id: number; nombre: string }>
        elementos={[]}
        obtenerClave={(x) => String(x.id)}
        obtenerTexto={(x) => x.nombre}
        renderEtiqueta={(x) => x.nombre}
        renderAcciones={() => null}
        vacio="Todavía no hay categorías."
      />,
    );
    expect(screen.getByText("Todavía no hay categorías.")).toBeInTheDocument();

    rerender(
      <ListaEditable
        ariaLabel="Categorías activas"
        elementos={[
          { id: 1, nombre: "Almacén general" },
          { id: 2, nombre: "Fiambrería" },
        ]}
        obtenerClave={(x) => String(x.id)}
        obtenerTexto={(x) => x.nombre}
        renderEtiqueta={(x) => <strong>{x.nombre}</strong>}
        renderAcciones={(x) => (
          <button type="button" onClick={() => onEditar(x.id)}>
            Editar {x.id}
          </button>
        )}
      />,
    );
    expect(screen.getByRole("list", { name: "Categorías activas" })).toBeInTheDocument();
    expect(screen.getByTitle("Almacén general")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Editar 2" }));
    expect(onEditar).toHaveBeenCalledWith(2);
  });

  it("MenuUsuario soporta teclado, densidad, posición de avisos y acciones de sesión", async () => {
    const onAtajos = vi.fn();
    const onActualizaciones = vi.fn();
    const onBloquear = vi.fn();
    const onSalir = vi.fn();

    render(
      <ProveedorPerfil>
        <MenuUsuario
          nombre="Ana Dueña"
          rol="Administrador"
          hayActualizacion
          seguridadActiva
          onBuscarActualizaciones={onActualizaciones}
          onAbrirAtajos={onAtajos}
          onBloquear={onBloquear}
          onSalir={onSalir}
        />
      </ProveedorPerfil>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const disparador = screen.getByRole("button", { name: /Opciones de Ana Dueña/i });
    fireEvent.click(disparador);
    const menu = screen.getByRole("menu", { name: "Opciones de usuario" });

    // Navegación por teclado End / Home / ArrowDown / ArrowUp dentro del menú.
    fireEvent.keyDown(menu, { key: "End" });
    expect(screen.getByRole("menuitem", { name: "Cerrar sesión" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Home" });
    expect(screen.getByRole("menuitemradio", { name: "Tema Papel (claro)" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitemradio", { name: "Tema Obsidiana (oscuro)" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(screen.getByRole("menuitemradio", { name: "Tema Papel (claro)" })).toHaveFocus();

    fireEvent.click(screen.getByRole("menuitemradio", { name: "Densidad compacta" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.densidad).toBe("compacta");
    });

    fireEvent.click(disparador);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Avisos arriba al centro" }));
    fireEvent.click(disparador);
    fireEvent.click(screen.getByRole("menuitem", { name: "Atajos de teclado (?)" }));
    expect(onAtajos).toHaveBeenCalledTimes(1);

    fireEvent.click(disparador);
    const itemActualizaciones = screen.getByRole("menuitem", {
      name: "Actualizaciones y novedades",
    });
    expect(itemActualizaciones.querySelector(".menu-item-punto")).not.toBeNull();
    fireEvent.click(itemActualizaciones);
    expect(onActualizaciones).toHaveBeenCalledTimes(1);

    fireEvent.click(disparador);
    fireEvent.click(screen.getByRole("menuitem", { name: "Bloquear pantalla (Ctrl+L)" }));
    expect(onBloquear).toHaveBeenCalledTimes(1);

    fireEvent.click(disparador);
    fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
    expect(onSalir).toHaveBeenCalledTimes(1);
  });
});
