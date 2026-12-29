import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelSeguridad } from "./PanelSeguridad";
import { PantallaLogin } from "./PantallaLogin";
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

beforeEach(() => {
  instalarPolyfillDialog();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("Seguridad y RBAC (Fase 1)", () => {
  it("renderiza las 4 pestañas de seguridad y permite abrir Roles y Auditoría", async () => {
    render(<PanelSeguridad />);
    expect(
      await screen.findByRole("heading", { name: /Seguridad, Roles y Auditoría/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Roles y permisos/i }));
    expect(await screen.findByRole("button", { name: /Administrador/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Nuevo rol/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Auditoría/i }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("valida longitud del PIN en PantallaLogin", async () => {
    const onExito = vi.fn();
    render(<PantallaLogin onExito={onExito} />);
    const inputPin = await screen.findByLabelText(/PIN de acceso/i);
    fireEvent.change(inputPin, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: /Ingresar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/4 y 12 dígitos/i);
    expect(onExito).not.toHaveBeenCalled();
  });

  it("reporta fallos parciales de carga en PanelSeguridad", async () => {
    instalarMockTauri(
      {
        obtener_config_seguridad: () => ({
          seguridad_activa: true,
          sesion_ttl_min: 480,
          max_intentos_login: 5,
          bloqueo_login_min: 5,
        }),
        listar_catalogo_permisos: () => [],
        listar_roles: () => [],
        listar_usuarios: () => [],
        listar_auditoria: () => {
          throw errorMostrador("PERMISO_DENEGADO", "Sin acceso a auditoría.");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelSeguridad />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /auditoría.*Sin acceso a auditoría/i,
    );
  });

  it("muestra errores inline dentro del Drawer de TabUsuarios y protege cambios sin guardar en TabRoles", async () => {
    instalarMockTauri(
      {
        obtener_config_seguridad: () => ({
          seguridad_activa: true,
          sesion_ttl_min: 480,
          max_intentos_login: 5,
          bloqueo_login_min: 5,
        }),
        listar_catalogo_permisos: () => [
          {
            codigo: "pos.sell",
            nombre: "Vender",
            descripcion: "Registrar ventas",
            grupo: "Ventas",
          },
        ],
        listar_roles: () => [
          {
            id: 1,
            codigo: "admin",
            nombre: "Administrador",
            descripcion: "Acceso total",
            sistema: true,
            permisos: ["pos.sell"],
          },
          {
            id: 2,
            codigo: "cajero",
            nombre: "Cajero",
            descripcion: "Solo mostrador",
            sistema: true,
            permisos: ["pos.sell"],
          },
        ],
        listar_usuarios: () => [],
        listar_auditoria: () => [],
        guardar_usuario: () => {
          throw errorMostrador("VALIDACION", "El nombre de usuario ya existe.");
        },
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelSeguridad />);

    // Error inline dentro del Drawer de Usuarios
    fireEvent.click(screen.getByRole("tab", { name: /Usuarios/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Nuevo usuario/i }));
    const dlgUsuario = await screen.findByRole("dialog", { name: /Nuevo usuario/i });
    fireEvent.change(within(dlgUsuario).getByLabelText(/Nombre/i), {
      target: { value: "Lucía" },
    });
    fireEvent.change(within(dlgUsuario).getByLabelText(/PIN/i), {
      target: { value: "1234" },
    });
    fireEvent.click(within(dlgUsuario).getByRole("button", { name: /Agregar usuario/i }));
    expect(await within(dlgUsuario).findByRole("alert")).toHaveTextContent(
      /El nombre de usuario ya existe\./i,
    );
    fireEvent.click(within(dlgUsuario).getByRole("button", { name: /Cancelar/i }));

    // Confirmación al cambiar de rol con cambios sin guardar
    fireEvent.click(screen.getByRole("tab", { name: /Roles y permisos/i }));
    const inputNombreRol = await screen.findByLabelText(/Nombre visible/i);
    await waitFor(() => expect(inputNombreRol).toHaveValue("Administrador"));
    fireEvent.change(inputNombreRol, { target: { value: "Administrador Editado" } });
    fireEvent.click(screen.getByRole("button", { name: /Cajero/i }));
    const dlgDescarte = await screen.findByRole("dialog", { name: /Descartar cambios del rol/i });
    fireEvent.click(within(dlgDescarte).getByRole("button", { name: /Seguir editando/i }));
    expect(inputNombreRol).toHaveValue("Administrador Editado");

    fireEvent.click(screen.getByRole("button", { name: /Cajero/i }));
    const dlgDescarte2 = await screen.findByRole("dialog", { name: /Descartar cambios del rol/i });
    fireEvent.click(within(dlgDescarte2).getByRole("button", { name: /Descartar cambios/i }));
    await waitFor(() => expect(inputNombreRol).toHaveValue("Cajero"));
  });
});
