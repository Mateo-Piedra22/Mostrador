import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabImportacionCsv } from "./TabImportacionCsv";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("TabImportacionCsv", () => {
  it("valida extensión y tamaño máximo de archivo y carga contenido CSV válido", async () => {
    const onMensaje = vi.fn();
    const { container } = render(
      <TabImportacionCsv
        puedeEditar
        onRecargarTodo={vi.fn().mockResolvedValue(undefined)}
        onMensaje={onMensaje}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    // Extensión inválida.
    const txt = new File(["hola"], "productos.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [txt] } });
    expect(onMensaje).toHaveBeenCalledWith({
      tipo: "err",
      texto: "Seleccioná un archivo CSV válido (.csv).",
    });

    // Archivo mayor a 15 MB.
    const grande = new File(["a"], "enorme.csv", { type: "text/csv" });
    Object.defineProperty(grande, "size", { value: 16 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [grande] } });
    expect(onMensaje).toHaveBeenCalledWith({
      tipo: "err",
      texto: "El archivo CSV supera el límite permitido de 15 MB.",
    });

    // Error al leer archivo.
    const ilegible = new File(["a"], "malo.csv", { type: "text/csv" });
    Object.defineProperty(ilegible, "text", {
      value: () => Promise.reject(new Error("Disco ilegible")),
    });
    fireEvent.change(input, { target: { files: [ilegible] } });
    await waitFor(() =>
      expect(onMensaje).toHaveBeenCalledWith({ tipo: "err", texto: "Disco ilegible" }),
    );

    // Archivo válido.
    const valido = new File(["sku;nombre;precio\nA1;Pan;1000"], "lista.csv", {
      type: "text/csv",
    });
    Object.defineProperty(valido, "text", {
      value: () => Promise.resolve("sku;nombre;precio\nA1;Pan;1000"),
    });
    fireEvent.change(input, { target: { files: [valido] } });
    await waitFor(() =>
      expect(screen.getByLabelText(/Contenido CSV de productos/i)).toHaveValue(
        "sku;nombre;precio\nA1;Pan;1000",
      ),
    );
  });

  it("muestra muestra y errores truncados en vista previa y exige confirmación al sobrescribir", async () => {
    const onRecargarTodo = vi.fn().mockResolvedValue(undefined);
    const onMensaje = vi.fn();
    const ctrl = instalarMockTauri(
      {
        previsualizar_importacion_csv: () => ({
          delimitador: ";",
          total_filas: 25,
          validas: 1,
          duplicadas: 2,
          errores: Array.from({ length: 22 }, (_, i) => ({
            linea: i + 2,
            mensaje: `Error fila ${i + 2}`,
          })),
          muestra: [
            {
              linea: 2,
              sku: "",
              nombre: "Azúcar",
              precio_centavos: null,
              estado: "nueva",
            },
          ],
        }),
        importar_productos_csv: () => ({
          creados: 1,
          actualizados: 2,
          omitidos: 0,
          errores: [],
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <TabImportacionCsv
        puedeEditar
        onRecargarTodo={onRecargarTodo}
        onMensaje={onMensaje}
      />,
    );

    const textarea = screen.getByLabelText(/Contenido CSV de productos/i);
    fireEvent.change(textarea, { target: { value: "sku;nombre\n;Azúcar" } });
    fireEvent.click(screen.getByRole("button", { name: /Previsualizar CSV/i }));

    expect(await screen.findByText(/Errores detectados en la vista previa \(22\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Y 2 error\(es\) más\./i)).toBeInTheDocument();
    expect(screen.getByText("(auto)")).toBeInTheDocument();

    // Activar sobrescritura dispara confirmación destructiva.
    fireEvent.click(screen.getByRole("checkbox", { name: /Actualizar productos existentes/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirmar importación/i }));
    const dlg = await screen.findByRole("dialog", { name: /Sobrescribir productos existentes/i });
    expect(ctrl.llamadasDe("importar_productos_csv")).toHaveLength(0);

    fireEvent.click(within(dlg).getByRole("button", { name: /Cancelar/i }));
    expect(ctrl.llamadasDe("importar_productos_csv")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Confirmar importación/i }));
    const dlg2 = await screen.findByRole("dialog", { name: /Sobrescribir productos existentes/i });
    fireEvent.click(within(dlg2).getByRole("button", { name: /Sobrescribir e importar/i }));

    await waitFor(() => expect(ctrl.llamadasDe("importar_productos_csv")).toHaveLength(1));
    expect(textarea).toHaveValue("");
    expect(onRecargarTodo).toHaveBeenCalledTimes(1);
    expect(onMensaje).toHaveBeenCalledWith({
      tipo: "ok",
      texto: "Importación completada: 1 creados, 2 actualizados, 0 omitidos.",
    });
  });

  it("conserva el texto ante >30 errores al importar, permite descartarlos y reporta errores IPC", async () => {
    const onMensaje = vi.fn();
    let fallarPreview = true;
    instalarMockTauri(
      {
        previsualizar_importacion_csv: () => {
          if (fallarPreview) {
            throw errorMostrador("VALIDACION", "CSV malformado.");
          }
          return {
            delimitador: ",",
            total_filas: 35,
            validas: 1,
            duplicadas: 0,
            errores: [],
            muestra: [],
          };
        },
        importar_productos_csv: () => ({
          creados: 0,
          actualizados: 0,
          omitidos: 32,
          errores: Array.from({ length: 32 }, (_, i) => ({
            linea: i + 1,
            mensaje: `Fila inválida ${i + 1}`,
          })),
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const { rerender } = render(
      <TabImportacionCsv
        puedeEditar
        onRecargarTodo={vi.fn().mockResolvedValue(undefined)}
        onMensaje={onMensaje}
      />,
    );

    const textarea = screen.getByLabelText(/Contenido CSV de productos/i);
    fireEvent.change(textarea, { target: { value: "linea-mala" } });
    fireEvent.click(screen.getByRole("button", { name: /Previsualizar CSV/i }));
    await waitFor(() =>
      expect(onMensaje).toHaveBeenCalledWith({ tipo: "err", texto: "CSV malformado." }),
    );

    fallarPreview = false;
    fireEvent.click(screen.getByRole("button", { name: /Previsualizar CSV/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Confirmar importación/i })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Confirmar importación/i }));
    expect(await screen.findByText(/Errores al importar \(32\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Y 2 error\(es\) más\./i)).toBeInTheDocument();
    expect(textarea).toHaveValue("linea-mala");

    // Descartar aviso de errores.
    fireEvent.click(screen.getByRole("button", { name: /Cerrar aviso/i }));
    expect(screen.queryByText(/Errores al importar/i)).not.toBeInTheDocument();

    // Sin permiso de edición el botón queda deshabilitado.
    rerender(
      <TabImportacionCsv
        puedeEditar={false}
        onRecargarTodo={vi.fn().mockResolvedValue(undefined)}
        onMensaje={onMensaje}
      />,
    );
    expect(screen.getByRole("button", { name: /Confirmar importación/i })).toBeDisabled();
  });
});
