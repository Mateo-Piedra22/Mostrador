/**
 * Cliente tipado de seguridad, autenticación, roles, permisos y auditoría.
 */

import {
  enEntornoTauri,
  guardarTokenSesion,
  invocarSeguro,
  limpiarTokenSesion,
  obtenerTokenSesion,
} from "./ipc";

export { guardarTokenSesion, limpiarTokenSesion, obtenerTokenSesion };

export interface ContextoSesion {
  usuario_id: number;
  usuario_nombre: string;
  rol_codigo: string;
  rol_nombre: string;
  permisos: string[];
  seguridad_activa: boolean;
}

export interface ResultadoLogin {
  token: string;
  expira_en: string;
  sesion: ContextoSesion;
}

export interface UsuarioLogin {
  id: number;
  nombre: string;
}

export interface SupervisorDisponible {
  id: number;
  nombre: string;
}

export interface UsuarioResumen {
  id: number;
  nombre: string;
  rol_id: number;
  rol_codigo: string;
  rol_nombre: string;
  tiene_pin: boolean;
  activo: boolean;
  creado_en: string;
}

export interface EntradaUsuario {
  id: number | null;
  nombre: string;
  rol_id: number;
  pin: string | null;
  activo: boolean;
}

export interface PermisoInfo {
  codigo: string;
  grupo: string;
  nombre: string;
  descripcion: string;
}

export interface RolDetalle {
  id: number;
  codigo: string;
  nombre: string;
  descripcion: string;
  sistema: boolean;
  permisos: string[];
  usuarios_asignados: number;
}

export interface EntradaRol {
  id: number | null;
  codigo: string;
  nombre: string;
  descripcion: string;
  permisos: string[];
}

export interface ConfigSeguridad {
  seguridad_activa: boolean;
  sesion_ttl_min: number;
  max_intentos_login: number;
  bloqueo_login_min: number;
}

export interface AutorizacionSupervisor {
  supervisor_id: number;
  supervisor_nombre: string;
  rol_codigo: string;
  permiso: string;
  autorizada_en: string;
  token_autorizacion: string;
  expira_en: string;
}

export interface EntradaAuditoria {
  id: number;
  fecha: string;
  usuario_nombre: string;
  rol_codigo: string;
  accion: string;
  entidad: string;
  entidad_id: number | null;
  detalle: string;
}

export interface FiltroAuditoria {
  accion?: string | undefined;
  usuario?: string | undefined;
  limite?: number | undefined;
  offset?: number | undefined;
}

export function tienePermiso(sesion: ContextoSesion | null, permiso: string): boolean {
  if (!sesion) return false;
  if (!sesion.seguridad_activa) return true;
  return sesion.permisos.includes(permiso);
}

const CATALOGO_PREVIEW: PermisoInfo[] = [
  {
    codigo: "pos.sell",
    grupo: "POS y Ventas",
    nombre: "Registrar ventas",
    descripcion: "Operar el punto de venta y cobrar tickets.",
  },
  {
    codigo: "sales.void",
    grupo: "POS y Ventas",
    nombre: "Anular ventas",
    descripcion: "Anular tickets confirmados y restaurar stock.",
  },
  {
    codigo: "cash.close",
    grupo: "Caja y Tesorería",
    nombre: "Cerrar turno de caja",
    descripcion: "Ejecutar arqueo y generar Reporte Z.",
  },
  {
    codigo: "config.manage",
    grupo: "Gerencia y Sistema",
    nombre: "Configurar el comercio",
    descripcion: "Cambiar parámetros generales, módulos de rubro y seguridad.",
  },
  {
    codigo: "users.manage",
    grupo: "Gerencia y Sistema",
    nombre: "Gestionar usuarios",
    descripcion: "Crear usuarios, asignar roles y restablecer PINs.",
  },
  {
    codigo: "roles.manage",
    grupo: "Gerencia y Sistema",
    nombre: "Gestionar roles y permisos",
    descripcion: "Administrar la matriz de permisos por rol.",
  },
  {
    codigo: "audit.view",
    grupo: "Gerencia y Sistema",
    nombre: "Ver auditoría",
    descripcion: "Consultar el registro histórico de acciones sensibles.",
  },
];

export async function listarCatalogoPermisos(): Promise<PermisoInfo[]> {
  if (!enEntornoTauri()) return CATALOGO_PREVIEW;
  return invocarSeguro<PermisoInfo[]>("listar_catalogo_permisos");
}

export async function listarUsuariosLogin(): Promise<UsuarioLogin[]> {
  if (!enEntornoTauri()) return [{ id: 1, nombre: "Mostrador" }];
  return invocarSeguro<UsuarioLogin[]>("listar_usuarios_login", undefined, {
    silenciarSesionInvalida: true,
  });
}

export async function listarSupervisoresAutorizacion(
  permiso: string,
): Promise<SupervisorDisponible[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<SupervisorDisponible[]>("listar_supervisores_autorizacion", {
    token: obtenerTokenSesion(),
    permiso,
  });
}

export async function obtenerSesionActual(): Promise<ContextoSesion> {
  if (!enEntornoTauri()) {
    return {
      usuario_id: 1,
      usuario_nombre: "Vista previa",
      rol_codigo: "admin",
      rol_nombre: "Administrador",
      permisos: CATALOGO_PREVIEW.map((p) => p.codigo),
      seguridad_activa: false,
    };
  }
  return invocarSeguro<ContextoSesion>(
    "obtener_sesion_actual",
    { token: obtenerTokenSesion() },
    { silenciarSesionInvalida: true },
  );
}

export async function iniciarSesion(
  usuarioNombre: string,
  pin: string,
): Promise<ResultadoLogin> {
  const res = await invocarSeguro<ResultadoLogin>(
    "iniciar_sesion",
    { usuarioNombre, pin },
    { silenciarSesionInvalida: true },
  );
  guardarTokenSesion(res.token);
  return res;
}

export async function cerrarSesion(): Promise<void> {
  const token = obtenerTokenSesion();
  limpiarTokenSesion();
  if (!enEntornoTauri() || !token) return;
  await invocarSeguro("cerrar_sesion", { token }, { silenciarSesionInvalida: true });
}

export async function autorizarSupervisor(
  usuarioSupervisor: string,
  pin: string,
  permiso: string,
  motivo: string,
): Promise<AutorizacionSupervisor> {
  return invocarSeguro<AutorizacionSupervisor>(
    "autorizar_supervisor",
    {
      token: obtenerTokenSesion(),
      usuarioSupervisor,
      pin,
      permiso,
      motivo,
    },
    { silenciarSesionInvalida: true },
  );
}

export async function obtenerConfigSeguridad(): Promise<ConfigSeguridad> {
  if (!enEntornoTauri()) {
    return {
      seguridad_activa: false,
      sesion_ttl_min: 480,
      max_intentos_login: 5,
      bloqueo_login_min: 5,
    };
  }
  return invocarSeguro<ConfigSeguridad>("obtener_config_seguridad", {
    token: obtenerTokenSesion(),
  });
}

export async function actualizarConfigSeguridad(
  config: ConfigSeguridad,
): Promise<ConfigSeguridad> {
  return invocarSeguro<ConfigSeguridad>("actualizar_config_seguridad", {
    token: obtenerTokenSesion(),
    config,
  });
}

export async function listarRoles(): Promise<RolDetalle[]> {
  if (!enEntornoTauri()) {
    return [
      {
        id: 1,
        codigo: "admin",
        nombre: "Administrador",
        descripcion: "Acceso total al sistema.",
        sistema: true,
        permisos: CATALOGO_PREVIEW.map((p) => p.codigo),
        usuarios_asignados: 1,
      },
      {
        id: 2,
        codigo: "cajero",
        nombre: "Cajero",
        descripcion: "Ventas y operación de caja.",
        sistema: true,
        permisos: ["pos.sell"],
        usuarios_asignados: 0,
      },
    ];
  }
  return invocarSeguro<RolDetalle[]>("listar_roles", { token: obtenerTokenSesion() });
}

export async function guardarRol(entrada: EntradaRol): Promise<RolDetalle> {
  return invocarSeguro<RolDetalle>("guardar_rol", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function eliminarRol(rolId: number): Promise<void> {
  await invocarSeguro("eliminar_rol", {
    token: obtenerTokenSesion(),
    rolId,
  });
}

export async function listarUsuarios(): Promise<UsuarioResumen[]> {
  if (!enEntornoTauri()) {
    return [
      {
        id: 1,
        nombre: "Vista previa",
        rol_id: 1,
        rol_codigo: "admin",
        rol_nombre: "Administrador",
        tiene_pin: false,
        activo: true,
        creado_en: "2026-12-27 22:00:00",
      },
    ];
  }
  return invocarSeguro<UsuarioResumen[]>("listar_usuarios", { token: obtenerTokenSesion() });
}

export async function guardarUsuario(entrada: EntradaUsuario): Promise<UsuarioResumen> {
  return invocarSeguro<UsuarioResumen>("guardar_usuario", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function listarAuditoria(filtro: FiltroAuditoria = {}): Promise<EntradaAuditoria[]> {
  if (!enEntornoTauri()) {
    return [
      {
        id: 1,
        fecha: "2026-12-27 22:00:00",
        usuario_nombre: "sistema",
        rol_codigo: "sistema",
        accion: "vista_previa",
        entidad: "sistema",
        entidad_id: null,
        detalle: "Vista previa web sin runtime Tauri.",
      },
    ];
  }
  return invocarSeguro<EntradaAuditoria[]>("listar_auditoria", {
    token: obtenerTokenSesion(),
    filtro,
  });
}
