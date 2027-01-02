import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelImpresionEtiquetas } from "./PanelImpresionEtiquetas";
import * as ComprobanteImprimible from "./comprobantes/ComprobanteImprimible";
import { ProveedorSesion } from "../lib/ContextoSesion";
import { notificar } from "../lib/avisos";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));
vi.mock("../lib/avisos", () => ({ notificar: vi.fn() }));

beforeEach(() => {
  instalarPolyfillDialog();
  vi.mocked(notificar).mockClear();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("PanelImpresionEtiquetas", () => {
  it("pide páginas de 50 productos (sin tope hardcodeado 12) y renderiza SVG con preserveAspectRatio", async () => {
    const mock = instalarMockTauri(
      {
        listar_productos_catalogo: (args) => {
          const offset = Number(args?.["offset"] ?? 0);
          return {
            items: [
              {
                id: offset + 1,
                sku: `SKU-${offset + 1}`,
                codigo_principal: "7790001000011",
                nombre: offset === 0 ? "Yerba 1kg" : "Azúcar 1kg",
                precio_centavos: 450_000,
                stock_milli: 10_000,
                stock_min_milli: 2_000,
                unidad: "u.",
                categoria_id: null,
                categoria_nombre: "",
                activo: true,
              },
            ],
            total: 60,
            offset,
            limite: 50,
          };
        },
        generar_etiqueta_geometria: () => ({
          formato: "ean13",
          codigo_mostrado: "7790001000011",
          width: 210,
          height: 68,
          bars: [{ x: 10, y: 4, width: 2, height: 46 }],
          text: "7790001000011",
          text_x: 105,
          text_y: 63,
          font_size: 12,
          aria_label: "EAN-13 7790001000011",
        }),
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    expect(await screen.findByText("Yerba 1kg")).toBeInTheDocument();
    expect(mock.llamadasDe("listar_productos_catalogo")[0]?.args).toMatchObject({
      limite: 50,
      offset: 0,
    });
    expect(screen.getByText(/Mostrando 1 de 60 productos/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cargar más/i }));
    expect(await screen.findByText("Azúcar 1kg")).toBeInTheDocument();

    const btnAgregar = screen.getAllByRole("button", { name: /Agregar/i })[0];
    if (!btnAgregar) throw new Error("Falta botón Agregar.");
    fireEvent.click(btnAgregar);
    await waitFor(() => {
      const svgs = screen.getAllByRole("img", { name: /EAN-13 7790001000011/i });
      expect(svgs.length).toBeGreaterThanOrEqual(1);
      expect(svgs[0]).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
    });

    // Volver a agregar el mismo producto suma una copia en lugar de duplicar la fila.
    fireEvent.click(btnAgregar);
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "exito",
          texto: expect.stringMatching(/Se sumó 1 copia/i),
        }),
      ),
    );
  });

  it("respeta el tope total de lote y el de copias por fila", async () => {
    instalarMockTauri(
      {
        listar_productos_catalogo: () => ({
          items: [
            {
              id: 3,
              sku: "TOPE-1",
              codigo_principal: "7790001000035",
              nombre: "Producto tope",
              precio_centavos: 100_000,
              stock_milli: 1_000,
              stock_min_milli: 0,
              unidad: "u.",
              categoria_id: null,
              categoria_nombre: "",
              activo: true,
            },
          ],
          total: 1,
          offset: 0,
          limite: 50,
        }),
        generar_etiqueta_geometria: (args) => ({
          formato: String(args?.["formato"] ?? "ean13"),
          codigo_mostrado: String(args?.["codigo"] ?? ""),
          width: 200,
          height: 60,
          bars: [],
          text: String(args?.["codigo"] ?? ""),
          text_x: 100,
          text_y: 55,
          font_size: 11,
          aria_label: `Etiqueta ${String(args?.["codigo"] ?? "")}`,
        }),
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    await screen.findByText("Producto tope");
    for (let i = 0; i < 9; i += 1) {
      fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "ART-TOPE" } });
      fireEvent.change(screen.getByLabelText(/Título de la etiqueta/i), { target: { value: "Tope" } });
      fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "40" } });
      fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
      await waitFor(() =>
        expect(screen.getAllByRole("img", { name: /Etiqueta ART-TOPE/i }).length).toBe((i + 1) * 40),
      );
    }
    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "ART-TOPE" } });
    fireEvent.change(screen.getByLabelText(/Título de la etiqueta/i), { target: { value: "Tope" } });
    fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    await waitFor(() =>
      expect(screen.getAllByRole("img", { name: /Etiqueta ART-TOPE/i }).length).toBe(380),
    );
    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "ART-TOPE" } });
    fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    await waitFor(() =>
      expect(screen.getAllByRole("img", { name: /Etiqueta ART-TOPE/i }).length).toBe(390),
    );
    const fila = screen
      .getAllByLabelText(/Copias para Tope/i)
      .find((el) => (el as HTMLInputElement).value === "20");
    if (!fila) throw new Error("Falta fila de 20 copias.");
    fireEvent.change(fila, { target: { value: "40" } });
    fireEvent.keyDown(fila, { key: "Enter" });
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/Se limitó a 30 copias para no superar el tope/i),
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Agregar$/i }));
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/tope de 400 etiquetas/i),
        }),
      ),
    );
  });

  it("permite carga manual, edición de copias, impresión A4, quitar/vaciar y cambio a tab impresora", async () => {
    const spyPrint = vi
      .spyOn(ComprobanteImprimible, "imprimirConModo")
      .mockImplementation(() => {});

    instalarMockTauri(
      {
        listar_productos_catalogo: () => ({
          items: [
            {
              id: 2,
              sku: "",
              codigo_principal: "",
              nombre: "Sin código",
              precio_centavos: 100_000,
              stock_milli: 1_000,
              stock_min_milli: 0,
              unidad: "u.",
              categoria_id: null,
              categoria_nombre: "",
              activo: true,
            },
          ],
          total: 1,
          offset: 0,
          limite: 50,
        }),
        generar_etiqueta_geometria: (args) => {
          const fmt = String(args?.["formato"] ?? "code128");
          const cod = String(args?.["codigo"] ?? "ABC-1");
          return {
            formato: fmt,
            codigo_mostrado: cod,
            width: 180,
            height: 60,
            bars: [{ x: 8, y: 4, width: 2, height: 40 }],
            text: cod,
            text_x: 90,
            text_y: 55,
            font_size: 11,
            aria_label: `Etiqueta ${cod}`,
          };
        },
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
        obtener_config_impresora: () => ({
          tipo_conexion: "navegador",
          nombre_spooler: "",
          host_tcp: "",
          puerto_tcp: 9100,
          ancho_mm: 80,
          codepage_escpos: 16,
          cortar_papel: true,
          abrir_cajon_en_efectivo: false,
          pulso_cajon_pin: 0,
        }),
        listar_impresoras_sistema: () => [],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    // Producto sin SKU ni código informa error.
    await screen.findByText("Sin código");
    fireEvent.click(screen.getByRole("button", { name: /^Agregar$/i }));
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/no tiene código ni SKU/i),
        }),
      ),
    );

    // Validación de copias inválidas en alta manual.
    fireEvent.change(screen.getByLabelText(/Formato/i), { target: { value: "code128" } });
    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "ART-99" } });
    fireEvent.change(screen.getByLabelText(/Título de la etiqueta/i), { target: { value: "Fideos" } });
    fireEvent.change(screen.getByLabelText(/Precio visible/i), { target: { value: "$1.200" } });
    fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/copias entre 1 y 40/i),
        }),
      ),
    );

    // Alta manual válida.
    fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    expect(await screen.findAllByRole("img", { name: /Etiqueta ART-99/i })).toHaveLength(3);

    // Editar copias de la fila y confirmar con Enter.
    const inputCopiasFila = screen.getByLabelText(/Copias para Fideos/i);
    fireEvent.change(inputCopiasFila, { target: { value: "2" } });
    fireEvent.keyDown(inputCopiasFila, { key: "Enter" });
    expect(screen.getByText("2 copias")).toBeInTheDocument();

    // Imprimir plancha A4.
    fireEvent.click(screen.getByRole("button", { name: /Imprimir plancha A4/i }));
    expect(spyPrint).toHaveBeenCalledWith("etiquetas-a4");

    // Quitar etiqueta individual y comprobar estado vacío de vista previa.
    fireEvent.click(screen.getByRole("button", { name: /Quitar Fideos/i }));
    expect(screen.getByText(/Agregá productos del catálogo o etiquetas manuales/i)).toBeInTheDocument();

    // Agregar y vaciar lote.
    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "ART-100" } });
    fireEvent.change(screen.getByLabelText(/Copias \(1–40\)/i), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    await screen.findByRole("img", { name: /Etiqueta ART-100/i });
    fireEvent.click(screen.getByRole("button", { name: /Vaciar lote/i }));
    expect(screen.getByRole("button", { name: /Imprimir plancha A4/i })).toBeDisabled();

    // Tab Impresora y cajón.
    fireEvent.click(screen.getByRole("tab", { name: /Impresora y cajón/i }));
    expect(
      await screen.findByRole("form", { name: /Impresoras y cajón de dinero/i }),
    ).toBeInTheDocument();

    spyPrint.mockRestore();
  });

  it("reporta error si falla la búsqueda de productos o generación de código", async () => {
    instalarMockTauri(
      {
        listar_productos_catalogo: () => {
          throw errorMostrador("BASE_DATOS", "Falló la consulta de etiquetas.");
        },
        generar_etiqueta_geometria: () => {
          throw errorMostrador("VALIDACION", "EAN-13 con dígito inválido.");
        },
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/Falló la consulta de etiquetas/i),
        }),
      ),
    );

    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));
    await waitFor(() =>
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({
          tono: "error",
          texto: expect.stringMatching(/EAN-13 con dígito inválido/i),
        }),
      ),
    );
  });

  it("limita copias mayores a 40 con aviso explícito en vez de reiniciar silenciosamente a 1", async () => {
    instalarMockTauri(
      {
        listar_productos_catalogo: () => ({
          items: [],
          total: 0,
          offset: 0,
          limite: 50,
        }),
        generar_etiqueta_geometria: (args) => ({
          formato: "code128",
          codigo_mostrado: String(args?.["codigo"] ?? "LIM-1"),
          width: 180,
          height: 60,
          bars: [],
          text: String(args?.["codigo"] ?? "LIM-1"),
          text_x: 90,
          text_y: 55,
          font_size: 11,
          aria_label: `Etiqueta ${String(args?.["codigo"] ?? "LIM-1")}`,
        }),
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelImpresionEtiquetas />
      </ProveedorSesion>,
    );

    const inputCopias = await screen.findByLabelText(/Copias \(1–40\)/i);
    fireEvent.change(inputCopias, { target: { value: "50" } });
    fireEvent.blur(inputCopias);
    expect(inputCopias).toHaveValue("40");
    expect(notificar).toHaveBeenCalledWith(
      expect.objectContaining({
        tono: "error",
        texto: expect.stringMatching(/máximo por etiqueta es 40/i),
      }),
    );

    fireEvent.change(inputCopias, { target: { value: "0" } });
    fireEvent.blur(inputCopias);
    expect(inputCopias).toHaveValue("1");

    fireEvent.change(screen.getByLabelText(/Código a codificar/i), { target: { value: "LIM-1" } });
    fireEvent.change(screen.getByLabelText(/Título de la etiqueta/i), { target: { value: "Limite" } });
    fireEvent.change(inputCopias, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /Agregar manual/i }));

    const fila = await screen.findByLabelText(/Copias para Limite/i);
    fireEvent.change(fila, { target: { value: "55" } });
    fireEvent.keyDown(fila, { key: "Enter" });
    expect(fila).toHaveValue("40");

    fireEvent.change(fila, { target: { value: "0" } });
    fireEvent.keyDown(fila, { key: "Enter" });
    expect(fila).toHaveValue("1");
  });
});
