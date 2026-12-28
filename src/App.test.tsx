import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { BannerActualizacion } from "./componentes/BannerActualizacion";

describe("App y BannerActualizacion", () => {
  it("arranca directo en Vender con botón compacto de alertas sin franja horizontal invasiva", async () => {
    render(<App />);
    expect(
      await screen.findByRole("button", { name: /Confirmar venta \(F12\)/i }),
    ).toBeInTheDocument();
    expect(document.querySelector(".franja-alerta")).toBeNull();
    const btnAlertas = screen.getByRole("button", { name: /Alertas del sistema\s*1/i });
    fireEvent.click(btnAlertas);
    expect(await screen.findByText(/Vista previa sin base local/i)).toBeInTheDocument();
    expect(screen.queryByText(/Integridad: OK/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Fundación/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Buscar…/i })).toBeInTheDocument();
  });

  it("muestra el aviso cuando existe una nueva versión disponible", () => {
    const onInstalar = vi.fn();
    const onDescartar = vi.fn();
    render(
      <BannerActualizacion
        estado={{
          version_actual: "0.4.0",
          disponible: true,
          version_nueva: "0.5.0",
          fecha: "2027-01-10",
          notas: "Incluye seguridad y roles granulares.",
          mensaje: "Nueva versión 0.5.0 disponible.",
        }}
        instalando={false}
        onInstalar={onInstalar}
        onDescartar={onDescartar}
      />,
    );
    expect(screen.getByText(/Nueva versión disponible: Mostrador v0.5.0/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Actualizar y reiniciar/i })).toBeInTheDocument();
  });
});
