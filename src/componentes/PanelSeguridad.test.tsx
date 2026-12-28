import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PanelSeguridad } from "./PanelSeguridad";
import { PantallaLogin } from "./PantallaLogin";

describe("Seguridad y RBAC (Fase 1)", () => {
  it("renderiza las 4 pestañas de seguridad y permite abrir Roles y Auditoría", async () => {
    render(<PanelSeguridad />);
    expect(
      await screen.findByRole("heading", { name: /Seguridad, Roles y Auditoría/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Roles y permisos/i }));
    expect(await screen.findByRole("button", { name: /Administrador/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Nuevo rol/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Auditoría/i }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("valida longitud del PIN en PantallaLogin", async () => {
    const onExito = vi.fn();
    render(<PantallaLogin onExito={onExito} />);
    const inputPin = await screen.findByLabelText(/PIN de acceso/i);
    fireEvent.change(inputPin, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /Ingresar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/4 y 12 dígitos/i);
    expect(onExito).not.toHaveBeenCalled();
  });
});
