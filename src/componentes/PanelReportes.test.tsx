import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PanelImpresionEtiquetas } from "./PanelImpresionEtiquetas";
import { PanelReportes } from "./PanelReportes";

describe("PanelReportes y PanelImpresionEtiquetas", () => {
  it("renderiza el reporte P&L y la sección de respaldos gzip", async () => {
    render(<PanelReportes />);
    expect(screen.getByRole("heading", { name: /Reportes y copias de seguridad/i })).toBeInTheDocument();
    expect(await screen.findByText(/Ranking ABC de productos/i)).toBeInTheDocument();
  });

  it("renderiza configuración ESC/POS y etiquetas", async () => {
    render(<PanelImpresionEtiquetas />);
    expect(screen.getByRole("heading", { name: /Impresión Térmica y Etiquetas/i })).toBeInTheDocument();
    expect(await screen.findByText(/Generador de etiquetas selectivas/i)).toBeInTheDocument();
  });
});
