import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProveedorPerfil, MODULOS_DEFAULT } from "../../lib/ContextoPerfil";
import { PERFIL_PREVIEW_DEFAULT } from "../../lib/perfil";
import { notificar } from "../../lib/avisos";
import { buscarRapidoGlobal } from "../../lib/soporte";
import { AvisosToast } from "./AvisosToast";
import { Drawer } from "./Drawer";
import { PaletaComandos } from "./PaletaComandos";
import { PopoverAlertas } from "./PopoverAlertas";
import { hayCapaModalAbierta, useModalAccesible } from "./useModalAccesible";

vi.mock("../../lib/soporte", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/soporte")>();
  return {
    ...real,
    buscarRapidoGlobal: vi.fn(async () => ({
      productos: [
        {
          id: 17,
          nombre: "Café molido 500g",
          sku: "CAF-500",
          precio_centavos: 425000,
          stock_milli: 10000,
          categoria_id: 1,
          categoria_nombre: "Almacén",
          activo: true,
        },
      ],
      clientes: [],
      ventas: [],
      presupuestos: [],
    })),
  };
});

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.modalAbierto;
});

afterEach(() => {
  delete document.documentElement.dataset.modalAbierto;
});

function ArnésDrawer() {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAbierto(true)}>
        Abrir panel
      </button>
      <Drawer abierto={abierto} titulo="Detalle" onCerrar={() => setAbierto(false)}>
        <button type="button">Acción interna</button>
      </Drawer>
    </>
  );
}

describe("Accesibilidad de componentes de interfaz", () => {
  it("bloquea el scroll y restaura el foco al cerrar el Drawer", () => {
    render(<ArnésDrawer />);
    const disparador = screen.getByRole("button", { name: "Abrir panel" });
    disparador.focus();
    fireEvent.click(disparador);

    expect(document.documentElement.dataset.modalAbierto).toBe("1");
    const cerrar = screen.getByRole("button", { name: /Cerrar detalle/i });
    expect(cerrar).toHaveFocus();

    fireEvent.click(cerrar);
    expect(document.documentElement.dataset.modalAbierto).toBeUndefined();
    expect(disparador).toHaveFocus();
  });

  it("cierra el Drawer con Escape y devuelve el foco al disparador", () => {
    render(<ArnésDrawer />);
    const disparador = screen.getByRole("button", { name: "Abrir panel" });
    disparador.focus();
    fireEvent.click(disparador);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector("dialog.drawer[open]")).toBeNull();
    expect(disparador).toHaveFocus();
  });

  it("expone aria-activedescendant y entrega la entidad concreta al elegirla", async () => {
    const onIrAVista = vi.fn();
    const onCerrar = vi.fn();
    const onSeleccionarEntidad = vi.fn();
    render(
      <PaletaComandos
        abierta
        rutas={[{ vista: "productos", titulo: "Productos", grupo: "Negocio" }]}
        onIrAVista={onIrAVista}
        onCerrar={onCerrar}
        onSeleccionarEntidad={onSeleccionarEntidad}
      />,
    );
    const buscador = screen.getByRole("combobox", { name: /Buscar sección/i });
    expect(buscador).toHaveAttribute("aria-activedescendant");

    fireEvent.change(buscador, { target: { value: "cafe" } });
    await waitFor(() => {
      expect(buscarRapidoGlobal).toHaveBeenCalled();
    });
    await screen.findByText("Café molido 500g");
    fireEvent.click(screen.getByRole("option", { name: /Café molido 500g/i }));
    expect(onIrAVista).toHaveBeenCalledWith("productos");
    expect(onSeleccionarEntidad).toHaveBeenCalledWith({
      tipo: "producto",
      id: 17,
      texto: "Café molido 500g",
    });
    expect(onCerrar).toHaveBeenCalledTimes(1);
  });

  it("agrupa resultados con .paleta-grupo y no dispara onAplicarFiltro al navegar a una sección", () => {
    const onIrAVista = vi.fn();
    const onAplicarFiltro = vi.fn();
    render(
      <PaletaComandos
        abierta
        rutas={[{ vista: "ventas", titulo: "Ventas", grupo: "Operar" }]}
        onIrAVista={onIrAVista}
        onCerrar={vi.fn()}
        onAplicarFiltro={onAplicarFiltro}
      />,
    );
    expect(document.querySelector(".paleta-grupo")).toHaveTextContent("Ir a");
    const buscador = screen.getByRole("combobox", { name: /Buscar sección/i });
    fireEvent.change(buscador, { target: { value: "ven" } });
    fireEvent.click(screen.getByRole("option", { name: /Ventas/i }));
    expect(onIrAVista).toHaveBeenCalledWith("ventas");
    expect(onAplicarFiltro).not.toHaveBeenCalled();
  });

  it("distingue roles de alerta y permite descartar y restaurar avisos", () => {
    const onDescartar = vi.fn();
    const onRestaurar = vi.fn();
    render(
      <PopoverAlertas
        enVistaPrevia
        alertas={{
          turno_dia_anterior: false,
          turno_abierto_desde: null,
          productos_stock_bajo: 0,
          productos_sin_stock: 1,
          lotes_por_vencer_30d: 0,
          lotes_vencidos: 2,
          respaldo_atrasado_horas: null,
          comprobantes_arca_error: 0,
          cert_arca_vence_dias: null,
        }}
        actualizacion={null}
        instalandoUpd={false}
        descartadas={["preview"]}
        onIrAVista={vi.fn()}
        onInstalarActualizacion={vi.fn()}
        onDescartarActualizacion={vi.fn()}
        onDescartar={onDescartar}
        onRestaurar={onRestaurar}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Alertas del sistema/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/lotes vencidos/i);
    expect(screen.getByRole("status")).toHaveTextContent(/producto sin stock/i);
    expect(document.querySelector(".popover-alertas-body")).not.toHaveTextContent(
      /Vista previa sin base local/i,
    );
    fireEvent.click(screen.getByRole("button", { name: /Descartar aviso: Productos sin stock/i }));
    expect(onDescartar).toHaveBeenCalledWith("productos_sin_stock", "", 24);

    expect(screen.getByText(/Avisos descartados \(1\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Restaurar avisos/i }));
    expect(onRestaurar).toHaveBeenCalledWith();
  });

  it("aplica la posición de toasts guardada en preferencias", async () => {
    render(
      <ProveedorPerfil
        perfilInicial={{
          ...PERFIL_PREVIEW_DEFAULT,
          preferencias_json: JSON.stringify({ toast_posicion: "bottom-right" }),
        }}
        modulosIniciales={MODULOS_DEFAULT}
      >
        <AvisosToast />
      </ProveedorPerfil>,
    );
    act(() => {
      notificar({ id: "prueba-posicion", tono: "exito", texto: "Preferencia aplicada." });
    });
    await screen.findByText("Preferencia aplicada.");
    const toaster = document.querySelector("[data-sonner-toaster]");
    expect(toaster).toHaveAttribute("data-y-position", "bottom");
  });

  it("AvisosToast promueve el popover manual y lo re-promueve al abrir un <dialog>", async () => {
    let abiertoPopover = false;
    const showSpy = vi.fn(() => {
      abiertoPopover = true;
    });
    const hideSpy = vi.fn(() => {
      abiertoPopover = false;
    });
    const origShow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
    const origHide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidePopover");
    const origMatches = HTMLElement.prototype.matches;

    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value: showSpy,
    });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", {
      configurable: true,
      value: hideSpy,
    });
    HTMLElement.prototype.matches = function (selector: string) {
      if (selector === ":popover-open") return abiertoPopover;
      return origMatches.call(this, selector);
    };

    try {
      const { unmount } = render(
        <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
          <AvisosToast />
        </ProveedorPerfil>,
      );

      expect(showSpy).toHaveBeenCalledTimes(1);
      const dlg = document.createElement("dialog");
      document.body.appendChild(dlg);
      act(() => {
        dlg.setAttribute("open", "");
      });

      await waitFor(() => {
        expect(hideSpy).toHaveBeenCalledTimes(1);
        expect(showSpy).toHaveBeenCalledTimes(2);
      });

      dlg.remove();
      unmount();
    } finally {
      if (origShow) Object.defineProperty(HTMLElement.prototype, "showPopover", origShow);
      else delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
      if (origHide) Object.defineProperty(HTMLElement.prototype, "hidePopover", origHide);
      else delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
      HTMLElement.prototype.matches = origMatches;
    }
  });

  it("Drawer no se cierra al arrastrar selección desde adentro hacia el backdrop", () => {
    render(<ArnésDrawer />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir panel" }));
    const dlg = document.querySelector("dialog.drawer[open]");
    expect(dlg).not.toBeNull();
    const interna = screen.getByRole("button", { name: "Acción interna" });

    // Arrastre iniciado adentro y soltado sobre el backdrop: permanece abierto.
    fireEvent.mouseDown(interna);
    if (dlg) fireEvent.click(dlg);
    expect(document.querySelector("dialog.drawer[open]")).not.toBeNull();

    // Clic directo sobre el backdrop: cierra normalmente.
    if (dlg) {
      fireEvent.mouseDown(dlg);
      fireEvent.click(dlg);
    }
    expect(document.querySelector("dialog.drawer[open]")).toBeNull();
  });

  it("useModalAccesible expone hayCapaModalAbierta, filtra ocultos y no restaura foco en disabled o dialog cerrado", () => {
    function ArnésFoco() {
      const [abierto, setAbierto] = useState(false);
      const ref = useRef<HTMLDivElement>(null);
      useModalAccesible({ abierto, contenedor: ref, alEscape: () => setAbierto(false) });
      return (
        <div>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.disabled = true;
              setAbierto(true);
            }}
          >
            Disparador que se deshabilita
          </button>
          {abierto && (
            <div ref={ref} role="dialog" aria-label="Prueba foco">
              <button type="button" hidden>
                Oculto attr
              </button>
              <details>
                <summary>Resumen</summary>
                <button type="button">Dentro de details cerrado</button>
              </details>
              <button type="button" style={{ display: "none" }}>
                Oculto display
              </button>
              <button type="button" style={{ visibility: "hidden" }}>
                Oculto visibility
              </button>
              <button type="button">Visible único</button>
            </div>
          )}
        </div>
      );
    }

    render(<ArnésFoco />);
    expect(hayCapaModalAbierta()).toBe(false);
    const trig = screen.getByRole("button", { name: "Disparador que se deshabilita" });
    trig.focus();
    fireEvent.click(trig);

    expect(hayCapaModalAbierta()).toBe(true);
    expect(screen.getByRole("button", { name: "Visible único" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Visible único" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(hayCapaModalAbierta()).toBe(false);
    expect(trig).not.toHaveFocus();
  });
});
