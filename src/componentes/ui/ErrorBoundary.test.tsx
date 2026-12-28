import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatosErrorFront } from "../../lib/soporte";
import { ErrorBoundary } from "./ErrorBoundary";

const { registrarErrorFront } = vi.hoisted(() => ({
  registrarErrorFront: vi.fn<(datos: DatosErrorFront) => Promise<void>>(async () => {}),
}));

vi.mock("../../lib/soporte", () => ({ registrarErrorFront }));

function Explota(): never {
  throw new Error("Falla de prueba en la interfaz");
}

afterEach(() => {
  registrarErrorFront.mockClear();
});

describe("ErrorBoundary", () => {
  it("renderiza sus hijos cuando no hay errores", () => {
    render(
      <ErrorBoundary>
        <p>Contenido seguro</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Contenido seguro")).toBeInTheDocument();
  });

  it("registra el error en el log local y muestra la pantalla de recuperación", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <ErrorBoundary>
          <Explota />
        </ErrorBoundary>,
      );
      expect(screen.getByRole("alert")).toHaveTextContent(/Algo salió mal/i);
      expect(screen.getByText(/Falla de prueba en la interfaz/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Recargar Mostrador/i })).toBeInTheDocument();

      await waitFor(() => expect(registrarErrorFront).toHaveBeenCalledTimes(1));
      const datos = registrarErrorFront.mock.calls[0]?.[0];
      expect(datos).toBeDefined();
      expect(datos).toMatchObject({
        codigo: "REACT_ERROR",
        mensaje: "Falla de prueba en la interfaz",
        modulo: "frontend",
      });
      expect(datos?.stack).toContain("Explota");
      expect(datos?.stack?.length ?? 0).toBeLessThanOrEqual(4000);
    } finally {
      spy.mockRestore();
    }
  });
});
