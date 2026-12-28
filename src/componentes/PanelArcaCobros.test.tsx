import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PanelArcaCobros } from "./PanelArcaCobros";

describe("PanelArcaCobros", () => {
  it("renderiza configuración ARCA y permite abrir pestaña QR y Mercado Pago", async () => {
    render(<PanelArcaCobros />);
    expect(screen.getByRole("heading", { name: /Facturación y Cobros Digitales/i })).toBeInTheDocument();
    const tabQr = screen.getByRole("tab", { name: /QR y Mercado Pago/i });
    fireEvent.click(tabQr);
    expect(await screen.findByText(/Probar código QR de cobro/i)).toBeInTheDocument();
  });
});
