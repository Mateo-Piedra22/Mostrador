import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PanelCatalogo } from "./PanelCatalogo";
import { PanelCompras } from "./PanelCompras";

describe("PanelCatalogo y PanelCompras", () => {
  it("muestra pestañas de catálogo y permite cambiar a balanzas", async () => {
    render(<PanelCatalogo />);
    expect(screen.getByRole("heading", { name: /Catálogo, Precios y Balanzas/i })).toBeInTheDocument();
    const tabBalanzas = screen.getByRole("tab", { name: /Balanzas y Promos/i });
    fireEvent.click(tabBalanzas);
    expect(await screen.findByText(/Configuración de Balanzas EAN-13/i)).toBeInTheDocument();
  });

  it("renderiza compras y proveedores sin errores", async () => {
    render(<PanelCompras />);
    expect(screen.getByRole("heading", { name: /Compras y Proveedores/i })).toBeInTheDocument();
    expect(await screen.findByText(/Proveedores y saldo en cuenta corriente/i)).toBeInTheDocument();
  });
});
