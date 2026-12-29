import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import contratos from "../../../fixtures/contratos.json";
import {
  ALERTA_IDS_SOLO_UI,
  ALERTA_IDS_VALIDAS,
  type AlertasOperativas,
} from "../../lib/soporte";
import { PopoverAlertas } from "./PopoverAlertas";

const ALERTAS_BASE: AlertasOperativas = {
  turno_dia_anterior: false,
  turno_abierto_desde: null,
  productos_stock_bajo: 0,
  productos_sin_stock: 1,
  lotes_por_vencer_30d: 0,
  lotes_vencidos: 2,
  respaldo_atrasado_horas: null,
  comprobantes_arca_error: 0,
  cert_arca_vence_dias: null,
  descartadas: [],
};

function renderPopover(overrides: Partial<Parameters<typeof PopoverAlertas>[0]> = {}) {
  const onDescartar = vi.fn();
  const onRestaurar = vi.fn();
  render(
    <PopoverAlertas
      enVistaPrevia={false}
      alertas={ALERTAS_BASE}
      actualizacion={null}
      instalandoUpd={false}
      descartadas={[]}
      onIrAVista={vi.fn()}
      onInstalarActualizacion={vi.fn()}
      onDescartarActualizacion={vi.fn()}
      onDescartar={onDescartar}
      onRestaurar={onRestaurar}
      {...overrides}
    />,
  );
  return { onDescartar, onRestaurar };
}

describe("PopoverAlertas", () => {
  it("mantiene paridad 1:1 de ALERTA_IDS_VALIDAS y ALERTA_IDS_SOLO_UI con fixtures/contratos.json", () => {
    expect([...ALERTA_IDS_VALIDAS]).toEqual(contratos.alerta_ids_validas);
    expect([...ALERTA_IDS_SOLO_UI]).toEqual(contratos.alerta_ids_solo_ui);
  });

  it("muestra la severidad con role alert para errores y status para advertencias", () => {
    renderPopover();
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));

    const alertas = screen.getAllByRole("alert");
    expect(alertas.some((el) => /lotes vencidos/i.test(el.textContent ?? ""))).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(/producto sin stock/i);
    expect(screen.getByRole("dialog", { name: /Alertas operativas/i })).toBeInTheDocument();
  });

  it("descarta directamente un aviso no crítico llamando a onDescartar con claveEntidad agregada", () => {
    const { onDescartar } = renderPopover();
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Descartar aviso: Productos sin stock/i }),
    );
    expect(onDescartar).toHaveBeenCalledWith("productos_sin_stock", "", 24);
  });

  it("pide confirmación antes de descartar un aviso crítico", () => {
    const { onDescartar } = renderPopover();
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Lotes vencidos/i }));

    expect(onDescartar).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /Descartar aviso crítico/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Descartar aviso$/i }));
    expect(onDescartar).toHaveBeenCalledWith("lotes_vencidos", "", 24);
  });

  it("oculta solo la alerta coincidente con (id, clave_entidad) y permite restaurar individual o todas", () => {
    const { onRestaurar } = renderPopover({
      descartadas: [
        { id: "productos_sin_stock", clave_entidad: "SKU-1" },
        { id: "lotes_por_vencer_30d", clave_entidad: "" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));

    // Un descarte de entidad puntual (SKU-1) NO oculta la alerta agregada (clave_entidad = "").
    expect(document.querySelector(".popover-alertas-body")).toHaveTextContent(
      /producto sin stock/i,
    );
    expect(screen.getByText(/Avisos descartados \(2\)/i)).toBeInTheDocument();

    const restaurarItem = screen.getAllByRole("button", { name: /^Restaurar$/i });
    expect(restaurarItem).toHaveLength(2);
    const primero = restaurarItem[0];
    expect(primero).toBeDefined();
    if (primero) fireEvent.click(primero);
    expect(onRestaurar).toHaveBeenCalledWith("productos_sin_stock", "SKU-1");

    fireEvent.click(screen.getByRole("button", { name: /Restaurar todas/i }));
    expect(onRestaurar).toHaveBeenLastCalledWith();
  });

  it("ofrece botón Refrescar, selector de snooze y evita múltiples role=alert simultáneos", () => {
    const onRefrescar = vi.fn();
    const { onDescartar } = renderPopover({
      alertas: {
        ...ALERTAS_BASE,
        lotes_vencidos: 2,
        comprobantes_arca_error: 3,
      },
      onRefrescar,
    });
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Refrescar alertas/i }));
    expect(onRefrescar).toHaveBeenCalledTimes(1);

    const selSnooze = screen.getByLabelText(/Aplazar al descartar/i);
    fireEvent.change(selSnooze, { target: { value: "1h" } });
    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Productos sin stock/i }));
    expect(onDescartar).toHaveBeenCalledWith("productos_sin_stock", "", 1);
  });

  it("envía undefined al elegir snooze Indefinido y se renderiza fuera del contenedor en portal", () => {
    const { onDescartar } = renderPopover();
    const trigger = screen.getByRole("button", { name: /Alertas del sistema/i });
    const wrap = trigger.closest(".popover-alertas-wrap");
    fireEvent.click(trigger);

    const popover = screen.getByRole("dialog", { name: /Alertas operativas/i });
    expect(wrap?.contains(popover)).toBe(false);
    expect(document.body.lastElementChild === popover || document.body.contains(popover)).toBe(true);

    // Clic interno no cierra el popover; clic afuera sí lo cierra.
    fireEvent.mouseDown(popover);
    expect(screen.getByRole("dialog", { name: /Alertas operativas/i })).toBeInTheDocument();

    const selSnooze = screen.getByLabelText(/Aplazar al descartar/i);
    fireEvent.change(selSnooze, { target: { value: "indefinido" } });
    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Productos sin stock/i }));
    expect(onDescartar).toHaveBeenCalledWith("productos_sin_stock", "", undefined);

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: /Alertas operativas/i })).not.toBeInTheDocument();
  });

  it("clampea la posición dentro del viewport en pantallas angostas y convive con DialogoConfirmacion", () => {
    const widthOrig = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
    const getRectOrig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList.contains("btn-alertas-trigger")) {
        return {
          left: 4,
          top: 8,
          right: 42,
          bottom: 42,
          width: 38,
          height: 34,
          x: 4,
          y: 8,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return getRectOrig.call(this);
    };

    try {
      renderPopover();
      fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
      const popover = screen.getByRole("dialog", { name: /Alertas operativas/i });
      expect(Number.parseFloat(popover.style.left)).toBeGreaterThanOrEqual(8);

      fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Lotes vencidos/i }));
      expect(screen.getByRole("heading", { name: /Descartar aviso crítico/i })).toBeInTheDocument();

      // Clic afuera mientras la confirmación crítica está abierta no cierra el popover.
      fireEvent.mouseDown(document.body);
      expect(screen.getByRole("dialog", { name: /Alertas operativas/i })).toBeInTheDocument();

      // Escape cierra primero la confirmación crítica y deja abierto el popover.
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("heading", { name: /Descartar aviso crítico/i })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: /Alertas operativas/i })).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: widthOrig });
      HTMLElement.prototype.getBoundingClientRect = getRectOrig;
    }
  });

  it("respeta RBAC en actualizaciones: admin ve Ver novedades e instalar con fecha y resumen; cajero solo aviso informativo", () => {
    const onVerActualizacion = vi.fn();
    const onDescartarActualizacion = vi.fn();
    const upd = {
      version_actual: "0.7.0",
      disponible: true,
      version_nueva: "0.8.0",
      fecha: "2026-12-28",
      notas: "- Progreso en vivo al actualizar",
      mensaje: "Nueva versión 0.8.0 disponible.",
      error: null,
    };

    const { rerender } = render(
      <PopoverAlertas
        enVistaPrevia={false}
        alertas={null}
        actualizacion={upd}
        puedeInstalarActualizacion
        instalandoUpd={false}
        onIrAVista={vi.fn()}
        onVerActualizacion={onVerActualizacion}
        onInstalarActualizacion={vi.fn()}
        onDescartarActualizacion={onDescartarActualizacion}
        onDescartar={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    expect(screen.getByText(/Mostrador v0\.8\.0/)).toBeInTheDocument();
    expect(screen.getByText(/28\/12\/2026 · Progreso en vivo al actualizar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Más tarde/i }));
    expect(onDescartarActualizacion).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Nueva versión disponible/i }));
    expect(onDescartarActualizacion).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: /Ver novedades e instalar/i }));
    expect(onVerActualizacion).toHaveBeenCalledTimes(1);

    // Cajero: sin botón de descarga ni instalación.
    rerender(
      <PopoverAlertas
        enVistaPrevia={false}
        alertas={null}
        actualizacion={upd}
        puedeInstalarActualizacion={false}
        instalandoUpd={false}
        onIrAVista={vi.fn()}
        onVerActualizacion={onVerActualizacion}
        onInstalarActualizacion={vi.fn()}
        onDescartarActualizacion={onDescartarActualizacion}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    expect(
      screen.getByText("Hay una nueva versión disponible. Avisá a un administrador para instalarla."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Ver novedades e instalar|Actualizar/i }),
    ).not.toBeInTheDocument();
  });

  it("oculta solo la versión pospuesta exacta y vuelve a mostrar una versión más nueva", () => {
    const updV08 = {
      version_actual: "0.7.0",
      disponible: true,
      version_nueva: "0.8.0",
      fecha: "2026-12-28",
      notas: null,
      mensaje: "Nueva versión 0.8.0",
      error: null,
    };

    const { rerender } = render(
      <PopoverAlertas
        enVistaPrevia={false}
        alertas={null}
        actualizacion={updV08}
        actualizacionPospuestaVersion="0.8.0"
        puedeInstalarActualizacion
        instalandoUpd={false}
        onIrAVista={vi.fn()}
        onInstalarActualizacion={vi.fn()}
        onDescartarActualizacion={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    expect(screen.getByText(/No hay alertas operativas activas/i)).toBeInTheDocument();

    rerender(
      <PopoverAlertas
        enVistaPrevia={false}
        alertas={null}
        actualizacion={{ ...updV08, version_nueva: "0.9.0", mensaje: "Nueva versión 0.9.0" }}
        actualizacionPospuestaVersion="0.8.0"
        puedeInstalarActualizacion
        instalandoUpd={false}
        onIrAVista={vi.fn()}
        onInstalarActualizacion={vi.fn()}
        onDescartarActualizacion={vi.fn()}
      />,
    );

    expect(screen.getByText(/Mostrador v0\.9\.0/)).toBeInTheDocument();
  });

  it("muestra ultimo_respaldo_hace_horas y horas_atraso cuando el backend los informa", () => {
    renderPopover({
      alertas: {
        ...ALERTAS_BASE,
        productos_sin_stock: 0,
        lotes_vencidos: 0,
        respaldo_atrasado_horas: 12,
        ultimo_respaldo_hace_horas: 36,
        horas_atraso: 12,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    expect(screen.getByText("Último respaldo hace 36 h (atraso: 12 h).")).toBeInTheDocument();
  });
});
