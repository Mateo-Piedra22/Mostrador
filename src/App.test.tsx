import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { BannerActualizacion } from "./componentes/BannerActualizacion";

describe("App y BannerActualizacion", () => {
  it("renderiza el encabezado de Fundación Fase 0 y el perfil multirubro", async () => {
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: /Fundación de Mostrador · Fase 0/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Almacén \/ Fiambrería/i })).toBeInTheDocument();
    expect(screen.getByText(/Facturación ARCA \(Fase 10\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Modo vista previa \(sin base local\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Integridad: OK/i)).not.toBeInTheDocument();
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
