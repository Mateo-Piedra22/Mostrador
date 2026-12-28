import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProveedorPerfil, usePerfil, type ClaveModuloRubro } from "./ContextoPerfil";
import { CLAVE_TEMA_LOCAL, PERFIL_PREVIEW_DEFAULT } from "./perfil";
import {
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const CLAVES_MODULOS: ClaveModuloRubro[] = [
  "mod_variantes",
  "mod_balanzas_ean13",
  "mod_lotes_vencimientos",
  "mod_series_garantia",
  "mod_listas_precios",
  "mod_combos_promos",
  "mod_cuentas_corrientes",
  "mod_arca_fiscal",
];

function SondaPerfil() {
  const {
    perfil,
    temaPreferido,
    temaEfectivo,
    enVistaPrevia,
    moduloActivo,
    cambiarTema,
  } = usePerfil();

  return (
    <div>
      <span data-testid="nombre">{perfil.nombre_comercio}</span>
      <span data-testid="vista-previa">{String(enVistaPrevia)}</span>
      <span data-testid="tema-pref">{temaPreferido}</span>
      <span data-testid="tema-ef">{temaEfectivo}</span>
      {CLAVES_MODULOS.map((clave) => (
        <span key={clave} data-testid={clave}>
          {String(moduloActivo(clave))}
        </span>
      ))}
      <button type="button" onClick={() => cambiarTema("obsidiana")}>
        Usar obsidiana
      </button>
      <button type="button" onClick={() => cambiarTema("papel")}>
        Usar papel
      </button>
    </div>
  );
}

function asegurarLocalStorage(): Storage {
  if (typeof window.localStorage !== "undefined") {
    return window.localStorage;
  }
  const mapa = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return mapa.size;
    },
    clear: () => mapa.clear(),
    getItem: (k: string) => mapa.get(k) ?? null,
    key: (idx: number) => Array.from(mapa.keys())[idx] ?? null,
    removeItem: (k: string) => {
      mapa.delete(k);
    },
    setItem: (k: string, v: string) => {
      mapa.set(k, v);
    },
  };
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
  return storage;
}

beforeEach(() => {
  asegurarLocalStorage().clear();
  delete document.documentElement.dataset.theme;
});

afterEach(() => {
  limpiarMockTauri();
  asegurarLocalStorage().clear();
  delete document.documentElement.dataset.theme;
});

describe("ContextoPerfil (8 flags multirubro, tema persistido y vista previa honesta)", () => {
  it("expone fallback honesto en modo vista previa y persiste el tema en localStorage", async () => {
    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("vista-previa")).toHaveTextContent("true");
    });
    expect(screen.getByTestId("nombre")).toHaveTextContent(/Vista previa/i);
    expect(screen.getByTestId("mod_cuentas_corrientes")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_variantes")).toHaveTextContent("false");
    expect(screen.getByTestId("mod_arca_fiscal")).toHaveTextContent("false");

    fireEvent.click(screen.getByRole("button", { name: /Usar obsidiana/i }));
    expect(screen.getByTestId("tema-pref")).toHaveTextContent("obsidiana");
    expect(screen.getByTestId("tema-ef")).toHaveTextContent("obsidiana");
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("obsidiana");
    expect(document.documentElement.dataset.theme).toBe("obsidiana");

    fireEvent.click(screen.getByRole("button", { name: /Usar papel/i }));
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("papel");
    expect(document.documentElement.dataset.theme).toBe("papel");
  });

  it("refleja los 8 flags mod_* cargados desde el backend Tauri", async () => {
    instalarMockTauri({
      obtener_perfil_comercio: () => ({
        ...PERFIL_PREVIEW_DEFAULT,
        nombre_comercio: "Dietética Verde",
        tema: "obsidiana",
      }),
      obtener_estado_sistema: () => ({
        version_app: "0.4.0",
        version_esquema: 7,
        ruta_bd: "C:\\Local\\mostrador.sqlite",
        modo_journal: "wal",
        integridad_ok: true,
        en_vista_previa: false,
        total_productos: 10,
        total_categorias: 3,
        total_clientes: 2,
        total_ventas: 5,
        total_medios_pago: 6,
        total_alicuotas_iva: 6,
        modulos: {
          rubro_activo: "dietetica_farmacia",
          mod_variantes: true,
          mod_balanzas_ean13: true,
          mod_lotes_vencimientos: true,
          mod_series_garantia: true,
          mod_listas_precios: false,
          mod_combos_promos: true,
          mod_cuentas_corrientes: false,
          mod_arca_fiscal: true,
        },
      }),
    });

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent("Dietética Verde");
    });
    expect(screen.getByTestId("vista-previa")).toHaveTextContent("false");
    expect(screen.getByTestId("tema-ef")).toHaveTextContent("obsidiana");
    expect(screen.getByTestId("mod_variantes")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_balanzas_ean13")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_lotes_vencimientos")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_series_garantia")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_listas_precios")).toHaveTextContent("false");
    expect(screen.getByTestId("mod_combos_promos")).toHaveTextContent("true");
    expect(screen.getByTestId("mod_cuentas_corrientes")).toHaveTextContent("false");
    expect(screen.getByTestId("mod_arca_fiscal")).toHaveTextContent("true");
  });
});
