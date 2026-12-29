import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  hayCapaModalAbierta,
  liberarBloqueoModales,
  useModalAccesible,
} from "./useModalAccesible";

function ModalPrueba({
  alCerrar,
  noModal = false,
}: {
  alCerrar: () => void;
  noModal?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useModalAccesible({
    abierto,
    contenedor: ref,
    focoInicial: "[data-autofocus]",
    alEscape: () => {
      alCerrar();
      setAbierto(false);
    },
    noModal,
  });
  return (
    <div>
      <button type="button" onClick={() => setAbierto(true)}>
        Abrir
      </button>
      {abierto && (
        <div ref={ref} role="dialog" aria-label="Modal de prueba">
          <input data-autofocus aria-label="Primero" />
          <button type="button">Medio</button>
          <button type="button">Último</button>
        </div>
      )}
    </div>
  );
}

describe("useModalAccesible", () => {
  it("enfoca el primer control, atrapa Tab, cierra con Escape y restaura foco", () => {
    const alCerrar = vi.fn();
    render(<ModalPrueba alCerrar={alCerrar} />);
    const disparador = screen.getByRole("button", { name: "Abrir" });
    disparador.focus();
    fireEvent.click(disparador);

    expect(screen.getByLabelText("Primero")).toHaveFocus();
    expect(document.documentElement.dataset.modalAbierto).toBe("1");
    expect(hayCapaModalAbierta()).toBe(true);

    const ultimo = screen.getByRole("button", { name: "Último" });
    ultimo.focus();
    fireEvent.keyDown(ultimo, { key: "Tab" });
    expect(screen.getByLabelText("Primero")).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(alCerrar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
    expect(disparador).toHaveFocus();
  });

  it("no bloquea scroll global ni trampa Tab en modo popover y libera la pila explícitamente", () => {
    render(<ModalPrueba alCerrar={vi.fn()} noModal />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
    expect(hayCapaModalAbierta()).toBe(true);

    liberarBloqueoModales();
    expect(hayCapaModalAbierta()).toBe(false);
  });
});
