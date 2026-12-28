import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalSupervisor } from "./ModalSupervisor";
import {
  errorMostrador,
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_CAJERO_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("ModalSupervisor", () => {
  it("abre el diálogo nativo, carga supervisores y devuelve token_autorizacion", async () => {
    const onAutorizado = vi.fn();
    const onCerrar = vi.fn();
    const mock = instalarMockTauri(
      {
        listar_supervisores_autorizacion: () => [
          { id: 1, nombre: "Ana Admin" },
          { id: 3, nombre: "Carlos Supervisor" },
        ],
        autorizar_supervisor: (args) => ({
          supervisor_id: 3,
          supervisor_nombre: String(args?.["usuarioSupervisor"] ?? ""),
          rol_codigo: "supervisor",
          permiso: String(args?.["permiso"] ?? ""),
          autorizada_en: "2026-12-28T10:15:00-03:00",
          token_autorizacion: "tok-sup-unico-123",
          expira_en: "2026-12-28T10:17:00-03:00",
        }),
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ModalSupervisor
        abierto
        permiso="pos.discount"
        onAutorizado={onAutorizado}
        onCerrar={onCerrar}
      />,
    );

    const dialogo = screen.getByRole("dialog", { name: /Autorización de supervisor/i });
    expect(dialogo).toHaveAttribute("open");

    await screen.findByRole("option", { name: "Ana Admin" });
    const selector = screen.getByRole("combobox", { name: /^Supervisor$/i });
    expect(selector).toHaveValue("Ana Admin");

    fireEvent.change(selector, { target: { value: "Carlos Supervisor" } });
    fireEvent.change(screen.getByLabelText(/PIN de supervisor/i), {
      target: { value: "5678" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo/i), {
      target: { value: "Descuento aprobado" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Autorizar$/i }));

    await waitFor(() => {
      expect(onAutorizado).toHaveBeenCalledWith(
        expect.objectContaining({
          supervisor_nombre: "Carlos Supervisor",
          permiso: "pos.discount",
          token_autorizacion: "tok-sup-unico-123",
        }),
      );
    });

    expect(mock.llamadasDe("listar_supervisores_autorizacion")).toHaveLength(1);
    expect(mock.llamadasDe("autorizar_supervisor")).toEqual([
      {
        comando: "autorizar_supervisor",
        args: {
          token: "token-mock-prueba",
          usuarioSupervisor: "Carlos Supervisor",
          pin: "5678",
          permiso: "pos.discount",
          motivo: "Descuento aprobado",
        },
      },
    ]);
  });

  it("valida el formato del PIN y no invoca autorizar_supervisor si es inválido", async () => {
    const onAutorizado = vi.fn();
    const mock = instalarMockTauri(
      {
        listar_supervisores_autorizacion: () => [{ id: 1, nombre: "Ana Admin" }],
        autorizar_supervisor: () => {
          throw new Error("No debería invocarse con PIN corto");
        },
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ModalSupervisor
        abierto
        permiso="sales.void"
        onAutorizado={onAutorizado}
        onCerrar={vi.fn()}
      />,
    );

    await screen.findByDisplayValue("Ana Admin");
    fireEvent.change(screen.getByLabelText(/PIN de supervisor/i), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Autorizar$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/4 y 12 dígitos/i);
    expect(mock.llamadasDe("autorizar_supervisor")).toHaveLength(0);
    expect(onAutorizado).not.toHaveBeenCalled();
  });

  it("muestra el mensaje exacto { codigo, mensaje } si Rust rechaza el PIN o permiso", async () => {
    const onAutorizado = vi.fn();
    instalarMockTauri(
      {
        listar_supervisores_autorizacion: () => [{ id: 1, nombre: "Ana Admin" }],
        autorizar_supervisor: () => {
          throw errorMostrador(
            "PERMISO_DENEGADO",
            "PIN incorrecto o supervisor sin el permiso solicitado.",
          );
        },
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ModalSupervisor
        abierto
        permiso="pos.price_override"
        onAutorizado={onAutorizado}
        onCerrar={vi.fn()}
      />,
    );

    await screen.findByDisplayValue("Ana Admin");
    fireEvent.change(screen.getByLabelText(/PIN de supervisor/i), {
      target: { value: "9999" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Autorizar$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /PIN incorrecto o supervisor sin el permiso solicitado/i,
    );
    expect(onAutorizado).not.toHaveBeenCalled();
  });

  it("avisa cuando no hay supervisores habilitados y permite cancelar sin invocar IPC", async () => {
    const onCerrar = vi.fn();
    const mock = instalarMockTauri(
      {
        listar_supervisores_autorizacion: () => [],
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ModalSupervisor
        abierto
        permiso="sales.void"
        onAutorizado={vi.fn()}
        onCerrar={onCerrar}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No hay supervisores con PIN configurado/i,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cancelar/i }));
    expect(onCerrar).toHaveBeenCalledTimes(1);
    expect(mock.llamadasDe("autorizar_supervisor")).toHaveLength(0);
  });
});
