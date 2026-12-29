import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MODULOS_DEFAULT, ProveedorPerfil } from "../../lib/ContextoPerfil";
import { PERFIL_PREVIEW_DEFAULT, guardarPerfilComercio } from "../../lib/perfil";
import { buscarRapidoGlobal } from "../../lib/soporte";
import { actualizarModulosRubro, obtenerPresetRubro } from "../../lib/tauri";
import { AsistenteInicial } from "./AsistenteInicial";
import { Combobox } from "./Combobox";
import { DateRangePicker } from "./DateRangePicker";
import { DialogoConfirmacion } from "./DialogoConfirmacion";
import { EmptyState } from "./EmptyState";
import { FiltrosColapsables, FiltrosGrupoAncho } from "./FiltrosBar";
import { MoneyInput, sanitizarEntradaMonetaria } from "./MoneyInput";
import { PaletaComandos } from "./PaletaComandos";
import { TablaDatos } from "./TablaDatos";
import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "./Tabs";

vi.mock("../../lib/soporte", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/soporte")>();
  return {
    ...real,
    buscarRapidoGlobal: vi.fn(),
  };
});

vi.mock("../../lib/tauri", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/tauri")>();
  return {
    ...real,
    obtenerPresetRubro: vi.fn(),
    actualizarModulosRubro: vi.fn(),
  };
});

vi.mock("../../lib/perfil", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/perfil")>();
  return {
    ...real,
    guardarPerfilComercio: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  delete document.documentElement.dataset.modalAbierto;
});

describe("TablaDatos (F2)", () => {
  it("aplica clases semánticas por tipo, alineación, ancho y ocultarEnMovil", () => {
    render(
      <TablaDatos
        ariaLabel="Resumen"
        filas={[{ id: 1, sku: "ART-1", estado: "Ok", total: 150000 }]}
        obtenerClave={(f) => f.id}
        columnas={[
          { clave: "sku", titulo: "SKU", tipo: "codigo", nowrap: true, ancho: "110px", render: (f) => f.sku },
          { clave: "estado", titulo: "Estado", tipo: "estado", ocultarEnMovil: true, render: (f) => f.estado },
          { clave: "total", titulo: "Total", tipo: "numero", minAncho: "96px", render: (f) => f.total },
          { clave: "acc", titulo: "Acciones", tipo: "acciones", alineacion: "center", render: () => "Ver" },
        ]}
      />,
    );

    const thSku = screen.getByRole("columnheader", { name: "SKU" });
    expect(thSku).toHaveAttribute("scope", "col");
    expect(thSku).toHaveClass("col-codigo", "col-nowrap");
    expect(thSku).toHaveStyle({ width: "110px" });

    const thEstado = screen.getByRole("columnheader", { name: "Estado" });
    expect(thEstado).toHaveClass("col-estado", "col-ocultar-movil");

    const thTotal = screen.getByRole("columnheader", { name: "Total" });
    expect(thTotal).toHaveClass("col-num");
    expect(thTotal).toHaveStyle({ textAlign: "right", minWidth: "96px" });

    const thAcc = screen.getByRole("columnheader", { name: "Acciones" });
    expect(thAcc).toHaveClass("col-acciones");
    expect(thAcc).toHaveStyle({ textAlign: "center" });
  });

  it("muestra EmptyState compacto cuando no hay filas y respeta ReactNode personalizado", () => {
    const { rerender } = render(
      <TablaDatos
        ariaLabel="Vacía"
        filas={[]}
        obtenerClave={(_, i) => i}
        vacio="No hay registros todavía."
        columnas={[{ clave: "a", titulo: "A", render: () => null }]}
      />,
    );
    expect(document.querySelector(".tabla-empty-compact .empty-state")).toHaveTextContent(
      "No hay registros todavía.",
    );

    rerender(
      <TablaDatos
        ariaLabel="Vacía custom"
        filas={[]}
        obtenerClave={(_, i) => i}
        vacio={<EmptyState titulo="Sin clientes" descripcion="Creá el primero." />}
        columnas={[{ clave: "a", titulo: "A", render: () => null }]}
      />,
    );
    expect(document.querySelectorAll(".tabla-empty-compact .empty-state")).toHaveLength(1);
    expect(screen.getByText("Creá el primero.")).toBeInTheDocument();
  });
});

describe("MoneyInput (F2)", () => {
  it("sanitiza prefijos de moneda, espacios, comas múltiples y signos según permitirNegativo", () => {
    expect(sanitizarEntradaMonetaria("$ 1.234,56")).toBe("1.234,56");
    expect(sanitizarEntradaMonetaria("ARS 1\u00a0234,567")).toBe("1234,56");
    expect(sanitizarEntradaMonetaria("-1.234,56", false)).toBe("1.234,56");
    expect(sanitizarEntradaMonetaria("$ -1.234,56", true)).toBe("-1.234,56");
    expect(sanitizarEntradaMonetaria("12,3,4")).toBe("12,34");
  });

  it("soporta ref, onPaste, formato en onBlur y onKeyDown", () => {
    const inputRef = createRef<HTMLInputElement>();
    const onKeyDown = vi.fn();

    function Arnes() {
      const [valor, setValor] = useState("");
      return (
        <MoneyInput
          ref={inputRef}
          etiqueta="Importe"
          valor={valor}
          onChange={setValor}
          onKeyDown={onKeyDown}
        />
      );
    }

    render(<Arnes />);
    const input = screen.getByLabelText("Importe") as HTMLInputElement;
    expect(inputRef.current).toBe(input);

    fireEvent.paste(input, {
      clipboardData: { getData: () => "ARS $ 1.234,5" },
    });
    expect(input.value).toBe("1.234,5");

    fireEvent.blur(input);
    expect(input.value).toBe("1234,50");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input.value).toBe("");
  });
});

describe("Combobox (F2)", () => {
  const opciones = [
    { valor: "1", etiqueta: "Juan Pérez", subtexto: "DNI 123" },
    { valor: "2", etiqueta: "María Gómez", subtexto: "DNI 456" },
  ];

  it("conserva la selección en onFocus, abre con ArrowUp y limpia con onClick", () => {
    const onChange = vi.fn();
    render(
      <Combobox
        etiqueta="Cliente"
        opciones={opciones}
        valor="1"
        onChange={onChange}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Cliente" }) as HTMLInputElement;
    fireEvent.focus(input);
    expect(input.value).toBe("Juan Pérez");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    // Escape cierra manteniendo la selección; ArrowUp abre posicionando en la última opción.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    const ultima = screen.getByRole("option", { name: /María Gómez/i });
    expect(ultima).toHaveClass("activa");

    fireEvent.click(screen.getByRole("button", { name: "Limpiar selección" }));
    expect(onChange).toHaveBeenCalledWith("");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("cierra sin setTimeout al perder foco afuera o hacer mousedown afuera", () => {
    render(
      <div>
        <Combobox etiqueta="Cliente" opciones={opciones} valor="" onChange={vi.fn()} />
        <button type="button">Afuera</button>
      </div>,
    );

    const input = screen.getByRole("combobox", { name: "Cliente" });
    const afuera = screen.getByRole("button", { name: "Afuera" });

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.blur(input, { relatedTarget: afuera });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.mouseDown(afuera);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("hace flip hacia arriba si falta espacio abajo y permite crear con coincidencia parcial", () => {
    const onCrear = vi.fn();
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        top: 680,
        bottom: 716,
        left: 0,
        right: 260,
        width: 260,
        height: 36,
        x: 0,
        y: 680,
        toJSON: () => ({}),
      });
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 740 });

    try {
      render(
        <Combobox
          etiqueta="Cliente"
          opciones={opciones}
          valor=""
          onCrear={onCrear}
          onChange={vi.fn()}
        />,
      );

      const input = screen.getByRole("combobox", { name: "Cliente" });
      fireEvent.focus(input);
      expect(screen.getByRole("listbox")).toHaveAttribute("data-lado", "arriba");
      expect(screen.getByRole("listbox")).toHaveClass("combobox-listbox-arriba");

      fireEvent.change(input, { target: { value: "Juan" } });
      expect(screen.getByRole("option", { name: /Juan Pérez/i })).toBeInTheDocument();
      const crearOp = screen.getByRole("option", { name: /Crear “Juan”/i });
      fireEvent.click(crearOp);
      expect(onCrear).toHaveBeenCalledWith("Juan");

      // Coincidencia exacta (sin tildes ni mayúsculas): oculta la opción de crear.
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "juan perez" } });
      expect(screen.queryByRole("option", { name: /Crear/i })).not.toBeInTheDocument();
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
    }
  });
});

describe("DialogoConfirmacion (F2)", () => {
  it("usa peligroso=false por defecto y enfoca el campo de motivo cuando mostrarMotivo=true", () => {
    const { rerender } = render(
      <DialogoConfirmacion
        abierto
        titulo="Confirmar cierre"
        descripcion="Se emitirá el cierre de turno."
        onConfirmar={vi.fn()}
        onCancelar={vi.fn()}
      />,
    );

    const btnConfirmar = screen.getByRole("button", { name: "Confirmar" });
    expect(btnConfirmar).toHaveClass("btn-primario");
    expect(btnConfirmar).not.toHaveClass("btn-peligro");

    rerender(
      <DialogoConfirmacion
        abierto={false}
        titulo="Anular venta"
        descripcion="Ingresá un motivo."
        peligroso
        mostrarMotivo
        motivoObligatorio
        onConfirmar={vi.fn()}
        onCancelar={vi.fn()}
      />,
    );
    rerender(
      <DialogoConfirmacion
        abierto
        titulo="Anular venta"
        descripcion="Ingresá un motivo."
        peligroso
        mostrarMotivo
        motivoObligatorio
        onConfirmar={vi.fn()}
        onCancelar={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Confirmar" })).toHaveClass("btn-peligro");
    const inputMotivo = screen.getByLabelText("Motivo (obligatorio)");
    expect(inputMotivo).toHaveFocus();
  });
});

describe("DateRangePicker (F2)", () => {
  it("no emite rangos inválidos, muestra aviso, expone aria-pressed y botón Limpiar", () => {
    const onChange = vi.fn();

    function Arnes() {
      const [rango, setRango] = useState({ desde: "2026-12-10", hasta: "2026-12-20" });
      return (
        <DateRangePicker
          desde={rango.desde}
          hasta={rango.hasta}
          onChange={(d, h) => {
            onChange(d, h);
            setRango({ desde: d, hasta: h });
          }}
        />
      );
    }

    render(<Arnes />);
    const inputDesde = screen.getByLabelText("Desde");
    const inputHasta = screen.getByLabelText("Hasta");

    fireEvent.change(inputDesde, { target: { value: "2026-12-25" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(inputDesde).toHaveAttribute("aria-invalid", "true");
    expect(inputDesde).toHaveAttribute("aria-describedby");
    expect(screen.getByRole("status")).toHaveTextContent(
      /fecha inicial no puede ser posterior/i,
    );

    // Corregir `hasta` destraba y emite el rango válido completo.
    fireEvent.change(inputHasta, { target: { value: "2026-12-28" } });
    expect(onChange).toHaveBeenCalledWith("2026-12-25", "2026-12-28");

    const btnHoy = screen.getByRole("button", { name: "Hoy" });
    expect(btnHoy).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btnHoy);
    expect(btnHoy).toHaveAttribute("aria-pressed", "true");

    const btnLimpiar = screen.getByRole("button", { name: "Limpiar rango de fechas" });
    expect(btnLimpiar).toBeEnabled();
    fireEvent.click(btnLimpiar);
    expect(btnLimpiar).toBeDisabled();
  });
});

describe("PaletaComandos (F2)", () => {
  it("muestra estados reales de carga y error con jerarquía ARIA group/option", async () => {
    let rechazarBusqueda: ((err: Error) => void) | null = null;
    vi.mocked(buscarRapidoGlobal).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rechazarBusqueda = reject;
        }),
    );

    render(
      <PaletaComandos
        abierta
        rutas={[{ vista: "ventas", titulo: "Ventas", grupo: "Operar" }]}
        onIrAVista={vi.fn()}
        onCerrar={vi.fn()}
      />,
    );

    const listbox = screen.getByRole("listbox", { name: "Resultados" });
    const grupo = screen.getByRole("group", { name: "Ir a" });
    expect(listbox).toContainElement(grupo);
    const opcion = screen.getByRole("option", { name: /Ventas/i });
    expect(opcion.tagName).not.toBe("BUTTON");

    const input = screen.getByRole("combobox", { name: /Buscar sección/i });
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(screen.getByRole("status")).toHaveTextContent("Buscando…");

    await waitFor(() => {
      expect(buscarRapidoGlobal).toHaveBeenCalledWith("zzzz", 5);
    });
    act(() => {
      rechazarBusqueda?.(new Error("Fallo de red local"));
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Fallo de red local");
    });
    expect(screen.queryByText(/Sin resultados para/i)).not.toBeInTheDocument();
  });

  it("no devuelve el foco al disparador si al navegar a una entidad se abre un dialog destino", async () => {
    vi.mocked(buscarRapidoGlobal).mockResolvedValueOnce({
      productos: [
        {
          id: 99,
          sku: "YRB-1",
          codigo_barras: "",
          nombre: "Yerba Mate 1kg",
          variante: "",
          unidad: "un",
          permite_decimales: false,
          paso_milli: 1000,
          precio_centavos: 350000,
          costo_centavos: null,
          stock_milli: 5000,
          controla_stock: true,
          alicuota_iva_bps: 2100,
          favorito: false,
          categoria_id: 1,
          categoria_nombre: "Almacén",
        },
      ],
      clientes: [],
      ventas: [],
      presupuestos: [],
    });

    function ArnesNavegacion() {
      const [abierta, setAbierta] = useState(false);
      const [drawerAbierto, setDrawerAbierto] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setAbierta(true)}>
            Abrir paleta
          </button>
          <PaletaComandos
            abierta={abierta}
            rutas={[{ vista: "productos", titulo: "Productos", grupo: "Negocio" }]}
            onIrAVista={vi.fn()}
            onCerrar={() => setAbierta(false)}
            onSeleccionarEntidad={() => setDrawerAbierto(true)}
          />
          <dialog open={drawerAbierto} aria-label="Detalle producto">
            <button type="button">Guardar producto</button>
          </dialog>
        </div>
      );
    }

    render(<ArnesNavegacion />);
    const trigger = screen.getByRole("button", { name: "Abrir paleta" });
    trigger.focus();
    fireEvent.click(trigger);

    const input = screen.getByRole("combobox", { name: /Buscar sección/i });
    fireEvent.change(input, { target: { value: "yerba" } });
    const opcion = await screen.findByRole("option", { name: /Yerba Mate 1kg/i });
    fireEvent.click(opcion);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Guardar producto" })).toHaveFocus();
    });
  });
});

describe("AsistenteInicial (F2)", () => {
  it("permite avanzar con Enter, mueve el foco y revierte módulos ante error parcial", async () => {
    vi.mocked(obtenerPresetRubro).mockResolvedValueOnce({
      ...MODULOS_DEFAULT,
      rubro_activo: "kiosco",
      mod_listas_precios: true,
    });
    vi.mocked(actualizarModulosRubro)
      .mockResolvedValueOnce({
        ...MODULOS_DEFAULT,
        rubro_activo: "kiosco",
        mod_listas_precios: true,
      })
      .mockResolvedValueOnce(MODULOS_DEFAULT);
    vi.mocked(guardarPerfilComercio).mockRejectedValueOnce(new Error("Error al guardar perfil"));

    const onTerminar = vi.fn();
    render(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <AsistenteInicial onTerminar={onTerminar} />
      </ProveedorPerfil>,
    );

    const form = document.querySelector("form");
    expect(form).not.toBeNull();
    if (form) fireEvent.submit(form);

    const inputNombre = await screen.findByLabelText("Nombre del comercio");
    expect(inputNombre).toHaveFocus();
    fireEvent.change(inputNombre, { target: { value: "Kiosco Centro" } });
    if (form) fireEvent.submit(form);

    const headingPaso3 = await screen.findByRole("heading", { name: "Formato de comprobante" });
    expect(headingPaso3).toHaveFocus();
    if (form) fireEvent.submit(form);

    await waitFor(() => {
      expect(actualizarModulosRubro).toHaveBeenCalledTimes(2);
    });
    expect(actualizarModulosRubro).toHaveBeenLastCalledWith(MODULOS_DEFAULT);
    expect(onTerminar).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Se restauraron los módulos anteriores/i);
  });

  it("informa honestamente si falla guardar el perfil y también falla la reversión", async () => {
    vi.mocked(obtenerPresetRubro).mockResolvedValueOnce({
      ...MODULOS_DEFAULT,
      rubro_activo: "ferreteria",
      mod_variantes: true,
    });
    vi.mocked(actualizarModulosRubro)
      .mockResolvedValueOnce({
        ...MODULOS_DEFAULT,
        rubro_activo: "ferreteria",
        mod_variantes: true,
      })
      .mockRejectedValueOnce(new Error("No se pudo revertir"));
    vi.mocked(guardarPerfilComercio).mockRejectedValueOnce(new Error("Disco lleno"));

    render(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <AsistenteInicial onTerminar={vi.fn()} />
      </ProveedorPerfil>,
    );

    const form = document.querySelector("form");
    if (form) fireEvent.submit(form);
    if (form) fireEvent.submit(form);
    if (form) fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /no se pudo guardar el perfil ni revertir los módulos/i,
      );
    });
  });

  it("completa los 3 pasos con navegación Atrás/Siguiente y permite saltar con Completar después", async () => {
    const onTerminar = vi.fn();
    vi.mocked(obtenerPresetRubro).mockResolvedValueOnce({
      ...MODULOS_DEFAULT,
      rubro_activo: "indumentaria",
      mod_variantes: true,
    });
    vi.mocked(actualizarModulosRubro).mockResolvedValueOnce({
      ...MODULOS_DEFAULT,
      rubro_activo: "indumentaria",
      mod_variantes: true,
    });
    vi.mocked(guardarPerfilComercio).mockResolvedValueOnce({
      ...PERFIL_PREVIEW_DEFAULT,
      nombre_comercio: "Tienda Sur",
      direccion: "San Martín 100",
      ancho_ticket: "58mm",
      onboarding_completado: true,
    });

    const { rerender } = render(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <AsistenteInicial onTerminar={onTerminar} />
      </ProveedorPerfil>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Indumentaria/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Siguiente$/i }));

    fireEvent.change(await screen.findByLabelText(/Nombre del comercio/i), {
      target: { value: "Tienda Sur" },
    });
    fireEvent.change(screen.getByLabelText(/Dirección \(opcional\)/i), {
      target: { value: "San Martín 100" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Siguiente$/i }));

    fireEvent.click(await screen.findByRole("button", { name: /Ticket 58 mm/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Atrás$/i }));
    expect(await screen.findByLabelText(/Nombre del comercio/i)).toHaveValue("Tienda Sur");
    fireEvent.click(screen.getByRole("button", { name: /^Atrás$/i }));
    expect(await screen.findByRole("button", { name: /Indumentaria/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: /^Siguiente$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Siguiente$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Empezar a vender/i }));

    await waitFor(() => expect(onTerminar).toHaveBeenCalledTimes(1));
    expect(guardarPerfilComercio).toHaveBeenCalledWith(
      expect.objectContaining({
        nombre_comercio: "Tienda Sur",
        direccion: "San Martín 100",
        ancho_ticket: "58mm",
        onboarding_completado: true,
      }),
    );

    // Flujo "Completar después" sin tocar módulos.
    const onSaltar = vi.fn();
    vi.mocked(guardarPerfilComercio).mockResolvedValueOnce({
      ...PERFIL_PREVIEW_DEFAULT,
      onboarding_completado: true,
    });
    rerender(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <AsistenteInicial onTerminar={onSaltar} />
      </ProveedorPerfil>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Completar después/i }));
    await waitFor(() => expect(onSaltar).toHaveBeenCalledTimes(1));
    expect(actualizarModulosRubro).toHaveBeenCalledTimes(1);
  });
});

describe("Tabs y TabPanel (F2)", () => {
  it("expone helpers de ids, role='tabpanel' y aria-labelledby tanto inline como externo", () => {
    const idTab = obtenerIdTab("cfg", "general");
    const idPanel = obtenerIdPanelTab("cfg", "general");
    expect(idTab).toBe("cfg-tab-general");
    expect(idPanel).toBe("cfg-panel-general");

    const onChange = vi.fn();
    render(
      <div>
        <Tabs
          baseId="cfg"
          ariaLabel="Secciones"
          activa="general"
          conPanel
          onChange={onChange}
          tabs={[
            { id: "general", etiqueta: "General" },
            { id: "extra", etiqueta: "Extra" },
          ]}
        />
        <TabPanel id={idPanel} labelledBy={idTab}>
          Contenido externo
        </TabPanel>
      </div>,
    );

    const tabGeneral = screen.getByRole("tab", { name: "General" });
    expect(tabGeneral).toHaveAttribute("aria-controls", idPanel);
    const panel = screen.getByRole("tabpanel", { name: "General" });
    expect(panel).toHaveAttribute("id", idPanel);
    expect(panel).toHaveTextContent("Contenido externo");

    fireEvent.keyDown(tabGeneral, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("extra");
  });
});

describe("FiltrosColapsables (F2)", () => {
  it("separa controlesAnchos y usa btn-limpiar-filtros sin estilos inline", () => {
    render(
      <ProveedorPerfil perfilInicial={PERFIL_PREVIEW_DEFAULT} modulosIniciales={MODULOS_DEFAULT}>
        <FiltrosColapsables
          abiertoPorDefecto
          buscador={<input type="search" aria-label="Buscar" />}
          controlesAnchos={<DateRangePicker desde="" hasta="" onChange={vi.fn()} />}
          filtrosActivos={[{ clave: "estado", etiqueta: "Abiertos", onQuitar: vi.fn() }]}
          onLimpiarTodo={vi.fn()}
        >
          <FiltrosGrupoAncho>
            <span>Filtro ancho interno</span>
          </FiltrosGrupoAncho>
        </FiltrosColapsables>
      </ProveedorPerfil>,
    );

    expect(document.querySelector(".filtros-panel-fila-ancha .date-range-picker")).not.toBeNull();
    expect(document.querySelector(".filtros-campo-ancho")).toHaveTextContent("Filtro ancho interno");
    const btnLimpiar = screen.getByRole("button", { name: "Limpiar" });
    expect(btnLimpiar).toHaveClass("btn-limpiar-filtros");
    expect(btnLimpiar.getAttribute("style")).toBeNull();
  });
});
