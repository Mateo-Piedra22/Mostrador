import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COLORES_CATEGORIA,
  TabAuxiliares,
  claveColorCategoria,
  tokenCategoria,
} from "./TabAuxiliares";
import type { AlicuotaIva, Categoria, ListaPrecio } from "../../lib/catalogo";
import {
  errorMostrador,
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const CATEGORIAS: Categoria[] = [
  { id: 1, nombre: "Bebidas", color: "var(--cat-2)", orden: 0, activa: true },
];

const LISTAS: ListaPrecio[] = [
  {
    id: 10,
    codigo: "may",
    nombre: "Mayorista",
    ajuste_bps: -1250,
    predeterminada: true,
    activa: true,
  },
];

const ALICUOTAS: AlicuotaIva[] = [
  {
    id: 1,
    codigo_arca: 5,
    nombre: "IVA 21%",
    tasa_bps: 2100,
    predeterminada: true,
    activa: true,
  },
  {
    id: 2,
    codigo_arca: 4,
    nombre: "IVA 10,5%",
    tasa_bps: 1050,
    predeterminada: false,
    activa: true,
  },
];

afterEach(() => {
  limpiarMockTauri();
});

describe("TabAuxiliares", () => {
  it("normaliza tokens y claves de color legados o desconocidos", () => {
    expect(tokenCategoria(undefined)).toBe(COLORES_CATEGORIA[0].token);
    expect(tokenCategoria("var(--cat-5)")).toBe("var(--cat-5)");
    expect(tokenCategoria("var(--ok)")).toBe("var(--cat-2)");
    expect(tokenCategoria("var(--err-text)")).toBe("var(--cat-4)");
    expect(tokenCategoria("color-inexistente")).toBe("var(--cat-1)");
    expect(claveColorCategoria("var(--cat-7)")).toBe("cat-7");
    expect(claveColorCategoria("otro")).toBe("cat-1");
  });

  it("permite crear, editar y cancelar categorías conservando color y reportando errores IPC", async () => {
    const onRecargar = vi.fn().mockResolvedValue(undefined);
    const onMensaje = vi.fn();
    const ctrl = instalarMockTauri(
      {
        guardar_categoria: (args) => {
          if (args?.["nombre"] === "Duplicada") {
            throw errorMostrador("VALIDACION", "La categoría ya existe.");
          }
          return { id: 2, ...args };
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <TabAuxiliares
        categorias={CATEGORIAS}
        listas={LISTAS}
        alicuotas={ALICUOTAS}
        listasActivas
        puedeEditar
        onRecargar={onRecargar}
        onMensaje={onMensaje}
      />,
    );

    // Alta válida.
    fireEvent.change(screen.getByLabelText(/Nombre de nueva categoría/i), {
      target: { value: "Lácteos" },
    });
    fireEvent.change(screen.getByLabelText(/Color de categoría/i), {
      target: { value: "var(--cat-3)" },
    });
    const btnsAgregar = screen.getAllByRole("button", { name: /^Agregar$/i });
    fireEvent.click(btnsAgregar[0] as HTMLElement);

    await waitFor(() => expect(ctrl.llamadasDe("guardar_categoria")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_categoria")[0]?.args).toMatchObject({
      id: null,
      nombre: "Lácteos",
      color: "var(--cat-3)",
      orden: 1,
      activa: true,
    });
    expect(onMensaje).toHaveBeenCalledWith({ tipo: "ok", texto: "Categoría creada." });
    expect(onRecargar).toHaveBeenCalledTimes(1);

    // Editar y cancelar restaura formulario.
    const btnsEditar = screen.getAllByRole("button", { name: /Editar/i });
    fireEvent.click(btnsEditar[0] as HTMLElement);
    expect(screen.getByLabelText(/Nombre de nueva categoría/i)).toHaveValue("Bebidas");
    fireEvent.click(screen.getByRole("button", { name: /^Cancelar$/i }));
    expect(screen.getByLabelText(/Nombre de nueva categoría/i)).toHaveValue("");

    // Editar y guardar conservando color existente.
    fireEvent.click(btnsEditar[0] as HTMLElement);
    fireEvent.change(screen.getByLabelText(/Nombre de nueva categoría/i), {
      target: { value: "Bebidas frías" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Actualizar$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_categoria")).toHaveLength(2));
    expect(ctrl.llamadasDe("guardar_categoria")[1]?.args).toMatchObject({
      id: 1,
      nombre: "Bebidas frías",
      color: "var(--cat-2)",
    });
    expect(onMensaje).toHaveBeenCalledWith({ tipo: "ok", texto: "Categoría actualizada." });

    // Error IPC al crear.
    fireEvent.change(screen.getByLabelText(/Nombre de nueva categoría/i), {
      target: { value: "Duplicada" },
    });
    fireEvent.click((screen.getAllByRole("button", { name: /^Agregar$/i })[0]) as HTMLElement);
    await waitFor(() =>
      expect(onMensaje).toHaveBeenCalledWith({
        tipo: "err",
        texto: "La categoría ya existe.",
      }),
    );
  });

  it("valida ajuste porcentual, conserva predeterminada al editar listas y oculta edición sin permisos", async () => {
    const onRecargar = vi.fn().mockResolvedValue(undefined);
    const onMensaje = vi.fn();
    const ctrl = instalarMockTauri(
      {
        guardar_lista_precio: (args) => {
          const entrada = args?.["entrada"] as { codigo?: string };
          if (entrada?.codigo === "err") {
            throw errorMostrador("VALIDACION", "Código reservado.");
          }
          return { id: 11, ...entrada };
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const { rerender } = render(
      <TabAuxiliares
        categorias={CATEGORIAS}
        listas={LISTAS}
        alicuotas={ALICUOTAS}
        listasActivas={false}
        puedeEditar
        onRecargar={onRecargar}
        onMensaje={onMensaje}
      />,
    );

    expect(screen.getByText(/Módulo desactivado/i)).toBeInTheDocument();
    expect(screen.getByText(/Predet\./i)).toBeInTheDocument();

    // Porcentaje inválido no invoca IPC.
    fireEvent.change(screen.getByLabelText(/Código de lista/i), { target: { value: "esp" } });
    fireEvent.change(screen.getByLabelText(/Nombre de lista/i), { target: { value: "Especial" } });
    fireEvent.change(screen.getByLabelText(/Porcentaje de ajuste de la lista/i), {
      target: { value: "invalido" },
    });
    fireEvent.click((screen.getAllByRole("button", { name: /^Agregar$/i })[1]) as HTMLElement);
    expect(onMensaje).toHaveBeenCalledWith({
      tipo: "err",
      texto: "El porcentaje de ajuste de la lista no es válido.",
    });
    expect(ctrl.llamadasDe("guardar_lista_precio")).toHaveLength(0);

    // Editar lista existente conserva predeterminada=true y formatea ajuste negativo.
    fireEvent.click((screen.getAllByRole("button", { name: /Editar/i })[1]) as HTMLElement);
    expect(screen.getByLabelText(/Porcentaje de ajuste de la lista/i)).toHaveValue("-12,5");
    fireEvent.click(screen.getByRole("button", { name: /^Actualizar$/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_lista_precio")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_lista_precio")[0]?.args).toMatchObject({
      entrada: {
        id: 10,
        codigo: "may",
        ajuste_bps: -1250,
        predeterminada: true,
        activa: true,
      },
    });

    // Error IPC al agregar lista.
    fireEvent.change(screen.getByLabelText(/Código de lista/i), { target: { value: "err" } });
    fireEvent.change(screen.getByLabelText(/Nombre de lista/i), { target: { value: "Falla" } });
    fireEvent.change(screen.getByLabelText(/Porcentaje de ajuste de la lista/i), {
      target: { value: "5" },
    });
    fireEvent.click((screen.getAllByRole("button", { name: /^Agregar$/i })[1]) as HTMLElement);
    await waitFor(() =>
      expect(onMensaje).toHaveBeenCalledWith({ tipo: "err", texto: "Código reservado." }),
    );

    // Solo lectura cuando puedeEditar=false.
    rerender(
      <TabAuxiliares
        categorias={CATEGORIAS}
        listas={LISTAS}
        alicuotas={ALICUOTAS}
        listasActivas
        puedeEditar={false}
        onRecargar={onRecargar}
        onMensaje={onMensaje}
      />,
    );
    expect(screen.queryByLabelText(/Nombre de nueva categoría/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar/i })).not.toBeInTheDocument();
  });
});
