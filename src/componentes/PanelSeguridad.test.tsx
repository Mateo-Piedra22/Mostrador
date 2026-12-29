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

  it("TabUsuarios valida nombre/PIN, edita usuarios preservando PIN vacío y muestra badges reales", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_config_seguridad: () => ({
          seguridad_activa: true,
          sesion_ttl_min: 480,
          max_intentos_login: 5,
          bloqueo_login_min: 5,
        }),
        listar_catalogo_permisos: () => [],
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
            descripcion: "Mostrador",
            sistema: true,
            permisos: ["pos.sell"],
          },
        ],
        listar_usuarios: () => [
          {
            id: 10,
            nombre: "Ana",
            rol_id: 1,
            rol_nombre: "Administrador",
            tiene_pin: true,
            activo: true,
          },
          {
            id: 11,
            nombre: "Beto",
            rol_id: 2,
            rol_nombre: "Cajero",
            tiene_pin: false,
            activo: false,
          },
        ],
        listar_auditoria: () => [],
        guardar_usuario: (args) => args?.["entrada"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(<PanelSeguridad />);
    fireEvent.click(screen.getByRole("tab", { name: /Usuarios/i }));

    expect(await screen.findByText("PIN activo")).toBeInTheDocument();
    expect(screen.getByText("Sin PIN")).toBeInTheDocument();
    expect(screen.getByText("Inactivo")).toBeInTheDocument();

    // Validación de nombre vacío y PIN inválido al crear usuario.
    fireEvent.click(screen.getByRole("button", { name: /Nuevo usuario/i }));
    const dlg = await screen.findByRole("dialog", { name: /Nuevo usuario/i });
    const q = within(dlg);
    fireEvent.click(q.getByRole("button", { name: /Agregar usuario/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/Ingresá el nombre del usuario/i);

    fireEvent.change(q.getByLabelText(/^Nombre$/i), { target: { value: "Clara" } });
    fireEvent.change(q.getByLabelText(/PIN/i), { target: { value: "12a" } });
    fireEvent.click(q.getByRole("button", { name: /Agregar usuario/i }));
    expect(await q.findByRole("alert")).toHaveTextContent(/entre 4 y 12 dígitos/i);

    // Descartar alerta inline y cerrar.
    fireEvent.click(q.getByRole("button", { name: /Cerrar aviso/i }));
    expect(q.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(q.getByRole("button", { name: /Cancelar/i }));

    // Editar usuario existente sin cambiar PIN envía pin: null.
    fireEvent.click(screen.getAllByRole("button", { name: /^Editar$/i })[1] as HTMLElement);
    const dlgEdit = await screen.findByRole("dialog", { name: /Editar usuario/i });
    const qe = within(dlgEdit);
    expect(qe.getByLabelText(/^Nombre$/i)).toHaveValue("Beto");
    fireEvent.change(qe.getByLabelText(/^Rol$/i), { target: { value: "1" } });
    fireEvent.click(qe.getByRole("checkbox", { name: /Usuario activo/i }));
    fireEvent.click(qe.getByRole("button", { name: /Actualizar usuario/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_usuario")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_usuario")[0]?.args).toMatchObject({
      entrada: {
        id: 11,
        nombre: "Beto",
        rol_id: 1,
        pin: null,
        activo: true,
      },
    });
  });

  it("TabUsuarios informa que requiere entorno de escritorio fuera de Tauri", async () => {
    limpiarMockTauri();
    render(<PanelSeguridad />);
    fireEvent.click(screen.getByRole("tab", { name: /Usuarios/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Nuevo usuario/i }));
    const dlg = await screen.findByRole("dialog", { name: /Nuevo usuario/i });
    fireEvent.change(within(dlg).getByLabelText(/^Nombre$/i), { target: { value: "Test" } });
    fireEvent.click(within(dlg).getByRole("button", { name: /Agregar usuario/i }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent(
      /requiere aplicación de escritorio/i,
    );
  });
});
