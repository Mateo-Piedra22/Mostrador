import { afterEach, describe, expect, it } from "vitest";
import {
  esVistaPermitida,
  leerVistaDesdeHash,
  PERMISOS_POR_VISTA,
  primeraVistaPermitida,
  RUTAS_VALIDAS,
  type ModuloNavegacion,
  type VistaApp,
} from "./navegacion";
import { tienePermiso, type ContextoSesion } from "./seguridad";

const PERMISOS_ADMIN = [
  "pos.sell",
  "pos.discount",
  "pos.price_override",
  "sales.view",
  "sales.void",
  "sales.return",
  "quotes.manage",
  "prints.manage",
  "cash.open",
  "cash.close",
  "cash.movement",
  "cash.view_expected",
  "catalog.view",
  "catalog.edit",
  "catalog.see_cost",
  "purchases.manage",
  "suppliers.manage",
  "customers.manage",
  "customers.credit_limit",
  "reports.view",
  "config.manage",
  "users.manage",
  "roles.manage",
  "audit.view",
  "backup.manage",
];

const PERMISOS_SUPERVISOR = PERMISOS_ADMIN.filter(
  (p) => !["config.manage", "users.manage", "roles.manage", "backup.manage"].includes(p),
);

const PERMISOS_CAJERO = [
  "pos.sell",
  "sales.view",
  "quotes.manage",
  "prints.manage",
  "cash.open",
  "catalog.view",
  "customers.manage",
];

function sesionCon(permisos: string[], seguridadActiva = true): ContextoSesion {
  return {
    usuario_id: 1,
    usuario_nombre: "Usuario",
    rol_codigo: "test",
    rol_nombre: "Test",
    permisos,
    seguridad_activa: seguridadActiva,
  };
}

const todosModulosActivos = (_clave: ModuloNavegacion) => true;

afterEach(() => {
  window.location.hash = "";
});

describe("navegacion RBAC", () => {
  it("cubre todas las rutas válidas en PERMISOS_POR_VISTA", () => {
    for (const vista of RUTAS_VALIDAS) {
      expect(PERMISOS_POR_VISTA[vista].length).toBeGreaterThan(0);
    }
  });

  it("permite todas las vistas a admin con todos los módulos activos", () => {
    const sesion = sesionCon(PERMISOS_ADMIN);
    const puede = (p: string) => tienePermiso(sesion, p);
    for (const vista of RUTAS_VALIDAS) {
      expect(esVistaPermitida(vista, todosModulosActivos, puede)).toBe(true);
    }
  });

  it("bloquea compras, reportes, facturación y configuración al cajero de semilla.rs", () => {
    const sesion = sesionCon(PERMISOS_CAJERO);
    const puede = (p: string) => tienePermiso(sesion, p);
    const permitidas: VistaApp[] = [
      "pos",
      "ventas",
      "caja",
      "clientes",
      "presupuestos",
      "productos",
      "etiquetas",
    ];
    const bloqueadas: VistaApp[] = ["compras", "reportes", "facturacion", "configuracion"];
    for (const v of permitidas) {
      expect(esVistaPermitida(v, todosModulosActivos, puede), `Cajero debería ver ${v}`).toBe(true);
    }
    for (const v of bloqueadas) {
      expect(esVistaPermitida(v, todosModulosActivos, puede), `Cajero NO debería ver ${v}`).toBe(
        false,
      );
    }
  });

  it("permite reportes y compras a supervisor pero oculta facturación y configuración", () => {
    const sesion = sesionCon(PERMISOS_SUPERVISOR);
    const puede = (p: string) => tienePermiso(sesion, p);
    expect(esVistaPermitida("compras", todosModulosActivos, puede)).toBe(true);
    expect(esVistaPermitida("reportes", todosModulosActivos, puede)).toBe(true);
    expect(esVistaPermitida("facturacion", todosModulosActivos, puede)).toBe(false);
    expect(esVistaPermitida("configuracion", todosModulosActivos, puede)).toBe(false);
  });

  it("permite todas las vistas cuando seguridad_activa es false", () => {
    const sesion = sesionCon([], false);
    const puede = (p: string) => tienePermiso(sesion, p);
    for (const vista of RUTAS_VALIDAS) {
      expect(esVistaPermitida(vista, todosModulosActivos, puede)).toBe(true);
    }
  });

  it("habilita configuración para roles con users.manage o backup.manage y compras con suppliers.manage", () => {
    const puedeUsuarios = (p: string) => tienePermiso(sesionCon(["users.manage"]), p);
    const puedeBackup = (p: string) => tienePermiso(sesionCon(["backup.manage"]), p);
    const puedeProv = (p: string) => tienePermiso(sesionCon(["suppliers.manage"]), p);
    expect(esVistaPermitida("configuracion", todosModulosActivos, puedeUsuarios)).toBe(true);
    expect(esVistaPermitida("configuracion", todosModulosActivos, puedeBackup)).toBe(true);
    expect(esVistaPermitida("compras", todosModulosActivos, puedeProv)).toBe(true);
  });

  it("respeta módulos inactivos aunque el usuario sea admin", () => {
    const sesion = sesionCon(PERMISOS_ADMIN);
    const puede = (p: string) => tienePermiso(sesion, p);
    const sinOpcionales = () => false;
    expect(esVistaPermitida("facturacion", sinOpcionales, puede)).toBe(false);
    expect(esVistaPermitida("clientes", sinOpcionales, puede)).toBe(false);
  });

  it("primeraVistaPermitida y leerVistaDesdeHash redirigen a la primera vista autorizada", () => {
    const soloReportes = (p: string) => tienePermiso(sesionCon(["reports.view"]), p);
    expect(primeraVistaPermitida(todosModulosActivos, soloReportes)).toBe("reportes");
    window.location.hash = "#/configuracion";
    expect(leerVistaDesdeHash(todosModulosActivos, soloReportes)).toBe("reportes");

    const sinPermisos = (p: string) => tienePermiso(sesionCon([]), p);
    expect(primeraVistaPermitida(todosModulosActivos, sinPermisos)).toBeNull();
  });
});
