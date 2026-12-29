import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodigoQr, type GeometriaQr } from "./CodigoQr";

const { toastSuccessMock, toastErrorMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

const GEOMETRIA_EJEMPLO: GeometriaQr = {
  size: 21,
  rects: [
    { x: 0, y: 0, w: 7, h: 1 },
    { x: 0, y: 1, w: 1, h: 5 },
    { x: 14, y: 0, w: 7, h: 1 },
    { x: 2, y: 2, w: 3, h: 3 },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();
});

describe("CodigoQr", () => {
  it("renderiza SVG declarativo con viewBox con margen silencioso y rects exactos", () => {
    render(
      <CodigoQr
        geometria={GEOMETRIA_EJEMPLO}
        tamanoPx={200}
        ariaLabel="QR fiscal de prueba"
      />,
    );

    const svg = screen.getByRole("img", { name: "QR fiscal de prueba" });
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg).toHaveAttribute("viewBox", "0 0 25 25");
    expect(svg).toHaveAttribute("width", "200");
    expect(svg).toHaveAttribute("height", "200");
    expect(svg).toHaveAttribute("shape-rendering", "crispEdges");

    const fondo = svg.querySelector(":scope > rect");
    expect(fondo).toHaveAttribute("width", "25");
    expect(fondo).toHaveAttribute("height", "25");
    expect(fondo).toHaveAttribute("fill", "var(--paper-pure-bg)");

    const grupo = svg.querySelector("g");
    expect(grupo).toHaveAttribute("fill", "var(--paper-pure-ink)");

    const rectangulos = Array.from(svg.querySelectorAll("g > rect"));
    expect(rectangulos).toHaveLength(GEOMETRIA_EJEMPLO.rects.length);
    GEOMETRIA_EJEMPLO.rects.forEach((esperado, idx) => {
      const nodo = rectangulos[idx];
      expect(nodo).toHaveAttribute("x", String(esperado.x + 2));
      expect(nodo).toHaveAttribute("y", String(esperado.y + 2));
      expect(nodo).toHaveAttribute("width", String(esperado.w));
      expect(nodo).toHaveAttribute("height", String(esperado.h));
    });

    // Verifica que no existen recursos externos ni nodos ejecutables.
    expect(svg.querySelector("image, script, foreignObject")).toBeNull();
    expect(screen.queryByRole("button", { name: /Copiar código/i })).not.toBeInTheDocument();
  });

  it("evita viewBox degenerado cuando size es 0 y oculta copiar sin payload", () => {
    render(<CodigoQr geometria={{ size: 0, rects: [] }} mostrarAcciones />);

    const svg = screen.getByRole("img", { name: "Código QR" });
    expect(svg).toHaveAttribute("viewBox", "0 0 5 5");
    expect(screen.queryByRole("button", { name: /Copiar código/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Descargar SVG/i })).toBeInTheDocument();
  });

  it("copia el payload al portapapeles y notifica con toast de éxito", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const payload = "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9";
    render(<CodigoQr geometria={GEOMETRIA_EJEMPLO} payload={payload} mostrarAcciones />);

    fireEvent.click(screen.getByRole("button", { name: /Copiar código/i }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(payload);
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "Código copiado al portapapeles.",
        expect.any(Object),
      );
    });
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("informa error mediante toast si falla el acceso al portapapeles", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Sin permiso"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<CodigoQr geometria={GEOMETRIA_EJEMPLO} payload="000201..." mostrarAcciones />);

    fireEvent.click(screen.getByRole("button", { name: /Copiar código/i }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "No se pudo copiar el código.",
        expect.any(Object),
      );
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("descarga un archivo SVG válido usando tokens CSS sin colores nombrados white/black", async () => {
    let blobCapturado: Blob | null = null;
    const createObjectURL = vi.fn((blob: Blob) => {
      blobCapturado = blob;
      return "blob:qr-mock";
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(
      <CodigoQr
        geometria={GEOMETRIA_EJEMPLO}
        tamanoPx={180}
        mostrarAcciones
        nombreArchivo="factura-b-0001.svg"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Descargar SVG/i }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(blobCapturado).toBeInstanceOf(Blob);
    expect((blobCapturado as Blob | null)?.type).toBe("image/svg+xml;charset=utf-8");
    const svgTexto = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error ?? new Error("Error leyendo blob SVG"));
      reader.readAsText(blobCapturado as Blob);
    });
    expect(svgTexto).not.toContain('fill="white"');
    expect(svgTexto).not.toContain('fill="black"');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:qr-mock"), {
      timeout: 2500,
    });
  });
});