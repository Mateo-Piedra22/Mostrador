import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PanelCaja } from "./PanelCaja";
import { PanelClientes } from "./PanelClientes";
import { PanelPos } from "./PanelPos";
import { PanelPresupuestos } from "./PanelPresupuestos";

describe("Core transaccional (Fase 2)", () => {
  it("renderiza el POS 100dvh con botón de pago mixto y confirmar venta (F12)", async () => {
    render(<PanelPos />);
    expect(await screen.findByLabelText(/Buscar producto/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\+ Agregar medio de pago/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirmar venta \(F12\)/i })).toBeInTheDocument();
  });

  it("renderiza Caja con botón para abrir turno", async () => {
    render(<PanelCaja />);
    expect(await screen.findByRole("heading", { name: /Caja y Arqueo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Abrir turno de caja/i })).toBeInTheDocument();
  });

  it("renderiza Clientes y Presupuestos", async () => {
    const onCargado = vi.fn();
    render(
      <>
        <PanelClientes />
        <PanelPresupuestos onCargadoEnPos={onCargado} />
      </>,
    );
    expect(
      await screen.findByRole("heading", { name: /Clientes y Cuenta Corriente/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Presupuestos/i })).toBeInTheDocument();
  });
});
