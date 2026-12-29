/**
 * Pruebas unitarias para las primitivas de layout unificado (`PageHeader`, `KpiStrip`, `SeccionCard`).
 */

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KpiStrip } from "./KpiStrip";
import { PageHeader } from "./PageHeader";
import { SeccionCard } from "./SeccionCard";

describe("Primitivas de layout unificado", () => {
  it("PageHeader renderiza título h1, subtítulo, badges y acciones", () => {
    render(
      <PageHeader
        titulo="Caja diaria"
        subtitulo="Resumen de movimientos y arqueo del turno"
        badges={<span className="chip ok">Abierta</span>}
        acciones={<button type="button">Cerrar turno</button>}
        className="mi-header"
      />,
    );

    const header = screen.getByRole("banner");
    expect(header).toHaveClass("page-header", "mi-header");
    expect(within(header).getByRole("heading", { level: 1, name: "Caja diaria" })).toBeVisible();
    expect(within(header).getByText("Resumen de movimientos y arqueo del turno")).toBeVisible();
    expect(within(header).getByText("Abierta")).toBeVisible();
    expect(within(header).getByRole("button", { name: "Cerrar turno" })).toBeVisible();
  });

  it("PageHeader omite contenedores opcionales cuando no se pasan", () => {
    render(<PageHeader titulo="Ventas" />);
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("heading", { level: 1, name: "Ventas" })).toBeVisible();
    expect(header.querySelector(".page-header-subtitulo")).toBeNull();
    expect(header.querySelector(".page-header-badges")).toBeNull();
    expect(header.querySelector(".page-header-acciones")).toBeNull();
  });

  it("KpiStrip renderiza items declarativos con tono, variante compacta y detalle", () => {
    render(
      <KpiStrip
        etiqueta="Resumen del turno"
        items={[
          { clave: "ventas", etiqueta: "Ventas netas", valor: "$ 125.000,00", tono: "ok" },
          {
            clave: "diferencia",
            etiqueta: "Diferencia",
            valor: "-$ 500,00",
            detalle: "Revisar arqueo",
            tono: "err",
            compacta: true,
          },
        ]}
      />,
    );

    const region = screen.getByRole("region", { name: "Resumen del turno" });
    expect(region).toHaveClass("kpi-strip");
    expect(within(region).getByText("$ 125.000,00")).toHaveClass("metric-val", "ok");
    expect(within(region).getByText("-$ 500,00")).toHaveClass(
      "metric-val",
      "metric-val-compacta",
      "err",
    );
    expect(within(region).getByText("Revisar arqueo")).toBeVisible();
  });

  it("KpiStrip admite children personalizados", () => {
    render(
      <KpiStrip className="extra">
        <div className="metric-cell">
          <div className="metric-lbl">Personalizado</div>
          <div className="metric-val">42</div>
        </div>
      </KpiStrip>,
    );

    const region = screen.getByRole("region", { name: "Indicadores clave" });
    expect(region).toHaveClass("kpi-strip", "extra");
    expect(within(region).getByText("Personalizado")).toBeVisible();
    expect(within(region).getByText("42")).toBeVisible();
  });

  it("SeccionCard vincula aria-labelledby al título y respeta nivelTitulo", () => {
    render(
      <SeccionCard
        id="bloque-arqueo"
        titulo="Arqueo de efectivo"
        subtitulo="Conteo por denominación"
        acciones={<button type="button">Recalcular</button>}
        nivelTitulo="h3"
        className="card-extra"
      >
        <p>Contenido de ejemplo</p>
      </SeccionCard>,
    );

    const region = screen.getByRole("region", { name: "Arqueo de efectivo" });
    expect(region).toHaveAttribute("id", "bloque-arqueo");
    expect(region).toHaveClass("seccion-card", "card-extra");
    expect(within(region).getByRole("heading", { level: 3, name: "Arqueo de efectivo" })).toBeVisible();
    expect(within(region).getByText("Conteo por denominación")).toBeVisible();
    expect(within(region).getByRole("button", { name: "Recalcular" })).toBeVisible();
    expect(within(region).getByText("Contenido de ejemplo")).toBeVisible();
  });

  it("SeccionCard omite cabecera cuando solo recibe children", () => {
    const { container } = render(
      <SeccionCard>
        <p>Solo cuerpo</p>
      </SeccionCard>,
    );

    expect(container.querySelector(".seccion-card-head")).toBeNull();
    expect(container.querySelector(".seccion-card-body")).toHaveTextContent("Solo cuerpo");
  });
});
