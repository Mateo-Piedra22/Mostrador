import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notificar } from "./avisos";
import { ProveedorPerfil, usePerfil, type ClaveModuloRubro } from "./ContextoPerfil";
import {
  CLAVE_PALETA_LOCAL,
  CLAVE_PREFERENCIAS_UI_LOCAL,
  CLAVE_TEMA_LOCAL,
  guardarPreferenciasUiCache,
  PERFIL_PREVIEW_DEFAULT,
  PREFERENCIAS_UI_DEFAULT,
} from "./perfil";
import {
  errorMostrador,
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  SESION_CAJERO_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

vi.mock("./avisos", () => ({
  notificar: vi.fn(),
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
    paletaPreferida,
    preferenciasUi,
    enVistaPrevia,
    moduloActivo,
    cambiarTema,
    cambiarPaleta,
    guardarPreferenciasUi,
    recargarPerfil,
  } = usePerfil();

  return (
    <div>
      <span data-testid="nombre">{perfil.nombre_comercio}</span>
      <span data-testid="vista-previa">{String(enVistaPrevia)}</span>
      <span data-testid="tema-pref">{temaPreferido}</span>
      <span data-testid="tema-ef">{temaEfectivo}</span>
      <span data-testid="paleta-pref">{paletaPreferida}</span>
      <span data-testid="densidad">{preferenciasUi.densidad}</span>
      {CLAVES_MODULOS.map((clave) => (
        <span key={clave} data-testid={clave}>
          {String(moduloActivo(clave))}
        </span>
      ))}
      <button type="button" onClick={() => void cambiarTema("obsidiana")}>
        Usar obsidiana
      </button>
      <button type="button" onClick={() => void cambiarTema("papel")}>
        Usar papel
      </button>
      <button type="button" onClick={() => void cambiarPaleta("lino")}>
        Usar lino
      </button>
      <button type="button" onClick={() => void cambiarPaleta("ninguna")}>
        Usar paleta predeterminada
      </button>
      <button
        type="button"
        onClick={() => void guardarPreferenciasUi({ densidad: "compacta" })}
      >
        Usar densidad compacta
      </button>
      <button type="button" onClick={() => void recargarPerfil()}>
        Recargar perfil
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

function instalarHandlersTauri(tema = "papel", paleta = "ninguna") {
  let temaGuardado = tema;
  let paletaGuardada = paleta;
  return instalarMockTauri(
    {
      obtener_perfil_comercio: () => ({
        ...PERFIL_PREVIEW_DEFAULT,
        nombre_comercio: "Dietética Verde",
        tema: temaGuardado,
        preferencias_json: JSON.stringify({ paleta: paletaGuardada }),
        tema_guardado_en: "2026-12-28T12:00:00",
      }),
      obtener_estado_sistema: () => ({
        version_app: "0.7.0",
        version_esquema: 11,
        ruta_bd: "C:\\Local\\mostrador.db",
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
      guardar_preferencias_ui: (args) => {
        const doc = JSON.parse(String(args?.preferencias ?? "{}")) as Record<string, unknown>;
        if (args?.tema != null) temaGuardado = String(args.tema);
        if (args?.paleta != null) paletaGuardada = String(args.paleta);
        return {
          ...PERFIL_PREVIEW_DEFAULT,
          nombre_comercio: "Dietética Verde",
          tema: temaGuardado,
          preferencias_json: JSON.stringify({ ...doc, tema: temaGuardado, paleta: paletaGuardada }),
          tema_guardado_en: "2026-12-28T12:01:00",
        };
      },
    },
    { sesion: SESION_CAJERO_MOCK },
  );
}

beforeEach(() => {
  asegurarLocalStorage().clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
  vi.mocked(notificar).mockClear();
});

afterEach(() => {
  limpiarMockTauri();
  asegurarLocalStorage().clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.paleta;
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
    await waitFor(() => {
      expect(screen.getByTestId("tema-pref")).toHaveTextContent("obsidiana");
    });
    expect(screen.getByTestId("tema-ef")).toHaveTextContent("obsidiana");
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("obsidiana");
    expect(document.documentElement.dataset.theme).toBe("obsidiana");

    fireEvent.click(screen.getByRole("button", { name: /Usar papel/i }));
    await waitFor(() => {
      expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("papel");
    });
    expect(document.documentElement.dataset.theme).toBe("papel");
  });

  it("refleja los 8 flags mod_* cargados desde el backend Tauri", async () => {
    instalarHandlersTauri("obsidiana");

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

  it("cambiar tema en modo Tauri invoca guardar_preferencias_ui sin permiso de configuración", async () => {
    const control = instalarHandlersTauri("papel");

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent("Dietética Verde");
    });
    fireEvent.click(screen.getByRole("button", { name: /Usar obsidiana/i }));
    expect(document.documentElement.dataset.theme).toBe("obsidiana");

    await waitFor(() => {
      expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
    });
    expect(control.llamadasDe("guardar_preferencias_ui")[0]?.args).toMatchObject({
      tema: "obsidiana",
      paleta: null,
      preferencias: null,
    });
    expect(screen.getByTestId("tema-pref")).toHaveTextContent("obsidiana");
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("obsidiana");
  });

  it("al remontar con caché local obsoleta aplica el tema y la paleta de SQLite", async () => {
    instalarHandlersTauri("papel", "ninguna");
    guardarPreferenciasUiCache({
      ...PREFERENCIAS_UI_DEFAULT,
      tema: "obsidiana",
      paleta: "lino",
    });

    const { unmount } = render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("tema-pref")).toHaveTextContent("papel");
    });
    expect(document.documentElement.dataset.theme).toBe("papel");
    expect(document.documentElement.dataset.paleta).toBeUndefined();
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("papel");
    expect(window.localStorage.getItem(CLAVE_PALETA_LOCAL)).toBe("ninguna");
    expect(JSON.parse(window.localStorage.getItem(CLAVE_PREFERENCIAS_UI_LOCAL) ?? "{}")).toMatchObject({
      tema: "papel",
      paleta: "ninguna",
    });

    unmount();
    instalarHandlersTauri("papel", "ninguna");
    guardarPreferenciasUiCache({
      ...PREFERENCIAS_UI_DEFAULT,
      tema: "obsidiana",
      paleta: "argenpos",
    });
    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("paleta-pref")).toHaveTextContent("ninguna");
    });
    expect(document.documentElement.dataset.paleta).toBeUndefined();
    expect(window.localStorage.getItem(CLAVE_PALETA_LOCAL)).toBe("ninguna");
  });

  it("cambiarPaleta aplica data-paleta en papel y la persiste en SQLite", async () => {
    const control = instalarHandlersTauri("papel", "ninguna");

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent("Dietética Verde");
    });

    fireEvent.click(screen.getByRole("button", { name: /Usar lino/i }));
    expect(document.documentElement.dataset.paleta).toBe("lino");

    await waitFor(() => {
      expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
    });
    expect(control.llamadasDe("guardar_preferencias_ui")[0]?.args).toMatchObject({
      paleta: "lino",
    });
    expect(window.localStorage.getItem(CLAVE_PALETA_LOCAL)).toBe("lino");

    // Lino cuenta con variante oscura Lino Noche AA+, por lo que data-paleta se mantiene en Obsidiana.
    fireEvent.click(screen.getByRole("button", { name: /Usar obsidiana/i }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("obsidiana");
    });
    expect(document.documentElement.dataset.paleta).toBe("lino");
  });

  it("guardarPreferenciasUi fusiona parches y persiste el resultado", async () => {
    const control = instalarHandlersTauri("papel", "ninguna");
    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent("Dietética Verde");
    });

    fireEvent.click(screen.getByRole("button", { name: /Usar densidad compacta/i }));
    await waitFor(() => {
      expect(screen.getByTestId("densidad")).toHaveTextContent("compacta");
    });
    expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
    expect(control.llamadasDe("guardar_preferencias_ui")[0]?.args).toMatchObject({
      preferencias: { densidad: "compacta" },
    });
  });

  it("si falla el IPC revierte tema, paleta y DOM y muestra toast de error", async () => {
    instalarHandlersTauri("papel", "ninguna");
    const control = instalarMockTauri({
      obtener_perfil_comercio: () => ({
        ...PERFIL_PREVIEW_DEFAULT,
        tema: "papel",
        preferencias_json: JSON.stringify({ paleta: "ninguna" }),
      }),
      obtener_estado_sistema: () => ({
        version_app: "0.7.0",
        version_esquema: 11,
        ruta_bd: null,
        modo_journal: "wal",
        integridad_ok: true,
        en_vista_previa: false,
        modulos: {
          rubro_activo: "general",
          mod_variantes: false,
          mod_balanzas_ean13: false,
          mod_lotes_vencimientos: false,
          mod_series_garantia: false,
          mod_listas_precios: false,
          mod_combos_promos: false,
          mod_cuentas_corrientes: true,
          mod_arca_fiscal: false,
        },
      }),
      guardar_preferencias_ui: () => {
        throw errorMostrador("VALIDACION", "No se pudo guardar el tema.");
      },
    });

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent(/Vista previa|Mi Comercio/);
    });

    fireEvent.click(screen.getByRole("button", { name: /Usar obsidiana/i }));
    expect(document.documentElement.dataset.theme).toBe("obsidiana");

    await waitFor(() => {
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({ tono: "error", texto: "No se pudo guardar el tema." }),
      );
    });
    expect(document.documentElement.dataset.theme).toBe("papel");
    expect(screen.getByTestId("tema-pref")).toHaveTextContent("papel");
    expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(1);
  });

  it("no sobrescribe localStorage cuando obtener_perfil_publico devuelve publico: true", async () => {
    guardarPreferenciasUiCache({
      ...PREFERENCIAS_UI_DEFAULT,
      tema: "obsidiana",
      paleta: "lino",
    });
    instalarMockTauri({
      obtener_perfil_comercio: () => ({
        ...PERFIL_PREVIEW_DEFAULT,
        publico: true,
        tema: "papel",
        preferencias_json: "{}",
      }),
      obtener_estado_sistema: () => ({
        version_app: "0.7.0",
        version_esquema: 15,
        ruta_bd: null,
        modo_journal: "wal",
        integridad_ok: true,
        en_vista_previa: false,
        modulos: {
          rubro_activo: "general",
          mod_variantes: false,
          mod_balanzas_ean13: false,
          mod_lotes_vencimientos: false,
          mod_series_garantia: false,
          mod_listas_precios: false,
          mod_combos_promos: false,
          mod_cuentas_corrientes: true,
          mod_arca_fiscal: false,
        },
      }),
    });

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tema-pref")).toHaveTextContent("obsidiana");
    });
    expect(screen.getByTestId("paleta-pref")).toHaveTextContent("lino");
    expect(window.localStorage.getItem(CLAVE_TEMA_LOCAL)).toBe("obsidiana");
    expect(window.localStorage.getItem(CLAVE_PALETA_LOCAL)).toBe("lino");
  });

  it("serializa escrituras concurrentes y el rollback de tema no revierte una paleta exitosa", async () => {
    const pendientes: Array<{
      args: Record<string, unknown> | undefined;
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    const control = instalarMockTauri(
      {
        obtener_perfil_comercio: () => ({
          ...PERFIL_PREVIEW_DEFAULT,
          nombre_comercio: "Dietética Verde",
          tema: "papel",
          preferencias_json: JSON.stringify({ paleta: "ninguna" }),
        }),
        obtener_estado_sistema: () => ({
          version_app: "0.7.0",
          version_esquema: 15,
          ruta_bd: null,
          modo_journal: "wal",
          integridad_ok: true,
          en_vista_previa: false,
          modulos: {
            rubro_activo: "general",
            mod_variantes: false,
            mod_balanzas_ean13: false,
            mod_lotes_vencimientos: false,
            mod_series_garantia: false,
            mod_listas_precios: false,
            mod_combos_promos: false,
            mod_cuentas_corrientes: true,
            mod_arca_fiscal: false,
          },
        }),
        guardar_preferencias_ui: (args) =>
          new Promise((resolve, reject) => {
            pendientes.push({ args, resolve, reject });
          }),
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("nombre")).toHaveTextContent("Dietética Verde");
    });

    fireEvent.click(screen.getByRole("button", { name: /Usar obsidiana/i }));
    fireEvent.click(screen.getByRole("button", { name: /Usar lino/i }));

    // La segunda escritura espera en cola hasta que termine la primera.
    await waitFor(() => {
      expect(pendientes).toHaveLength(1);
    });
    pendientes[0]?.reject(errorMostrador("BASE_DATOS", "Error al guardar el tema."));

    await waitFor(() => {
      expect(pendientes).toHaveLength(2);
    });
    pendientes[1]?.resolve({
      ...PERFIL_PREVIEW_DEFAULT,
      nombre_comercio: "Dietética Verde",
      tema: "papel",
      preferencias_json: JSON.stringify({ tema: "papel", paleta: "lino" }),
    });

    await waitFor(() => {
      expect(notificar).toHaveBeenCalledWith(
        expect.objectContaining({ tono: "error", texto: "Error al guardar el tema." }),
      );
      expect(screen.getByTestId("tema-pref")).toHaveTextContent("papel");
      expect(screen.getByTestId("paleta-pref")).toHaveTextContent("lino");
    });
    expect(document.documentElement.dataset.theme).toBe("papel");
    expect(document.documentElement.dataset.paleta).toBe("lino");
    expect(control.llamadasDe("guardar_preferencias_ui")).toHaveLength(2);
  });

  it("ignora respuestas obsoletas de recargarPerfil gracias al guard de secuencia", async () => {
    const pendientes: Array<(v: unknown) => void> = [];
    instalarMockTauri(
      {
        obtener_perfil_comercio: () =>
          new Promise((resolve) => {
            pendientes.push(resolve);
          }),
        obtener_estado_sistema: () => ({
          version_app: "0.7.0",
          version_esquema: 16,
          ruta_bd: null,
          modo_journal: "wal",
          integridad_ok: true,
          en_vista_previa: false,
          modulos: {
            rubro_activo: "general",
            mod_variantes: false,
            mod_balanzas_ean13: false,
            mod_lotes_vencimientos: false,
            mod_series_garantia: false,
            mod_listas_precios: false,
            mod_combos_promos: false,
            mod_cuentas_corrientes: true,
            mod_arca_fiscal: false,
          },
        }),
      },
      { sesion: SESION_CAJERO_MOCK },
    );

    render(
      <ProveedorPerfil>
        <SondaPerfil />
      </ProveedorPerfil>,
    );

    await waitFor(() => expect(pendientes).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /Recargar perfil/i }));
    await waitFor(() => expect(pendientes).toHaveLength(2));

    // Responde primero la llamada nueva y después la vieja: la nueva debe prevalecer.
    pendientes[1]?.({ ...PERFIL_PREVIEW_DEFAULT, nombre_comercio: "Perfil Nuevo" });
    await waitFor(() => expect(screen.getByTestId("nombre")).toHaveTextContent("Perfil Nuevo"));

    pendientes[0]?.({ ...PERFIL_PREVIEW_DEFAULT, nombre_comercio: "Perfil Viejo" });
    await waitFor(() => expect(screen.getByTestId("nombre")).toHaveTextContent("Perfil Nuevo"));
  });
});
