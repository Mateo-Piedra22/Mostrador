import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalEscanerMovil } from "./ModalEscanerMovil";
import { ProveedorSesion } from "../../lib/ContextoSesion";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const QR_MOCK = { size: 21, rects: [{ x: 0, y: 0, w: 7, h: 1 }] };

function crearEstadoServidor(activo: boolean) {
  return {
    activo,
    ip_lan: "192.168.1.40",
    interfaces_disponibles: [{ nombre: "Wi-Fi", ip: "192.168.1.40" }],
    puerto_https: 48731,
    puerto_http_fallback: 48732,
    url_https: activo ? "https://192.168.1.40:48731/s#tok123" : null,
    url_http_fallback: activo ? "http://192.168.1.40:48732/f#tok123" : null,
    url_cert_crt: activo ? "http://192.168.1.40:48732/cert.crt" : null,
    url_cert_ios: activo ? "http://192.168.1.40:48732/mostrador-ca.mobileconfig" : null,
    qr_https: activo ? QR_MOCK : null,
    qr_http_fallback: activo ? QR_MOCK : null,
    modo: "pos_venta",
    expira_en: activo ? "2026-12-28 19:30" : null,
    dispositivos: activo
      ? [
          {
            id: "dev-1",
            nombre: "Moto G de Lucas",
            ip: "192.168.1.55",
            estado: "pendiente",
            codigo_sas: "4821",
            conectado: true,
            lecturas: 3,
            ultima_actividad: "2026-12-28 15:30",
          },
        ]
      : [],
    conteos_pendientes: 1,
    comando_firewall:
      'netsh advfirewall firewall add rule name="Mostrador Escaner" dir=in action=allow protocol=TCP localport=48731,48732 profile=private',
  };
}

describe("ModalEscanerMovil", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("inicia servidor LAN, muestra QR Vía A y Vía B, aprueba SAS y aplica conteos rápidos", async () => {
    let activo = false;
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(activo),
        iniciar_servidor_escaner_movil: () => {
          activo = true;
          return crearEstadoServidor(true);
        },
        detener_servidor_escaner_movil: () => {
          activo = false;
          return crearEstadoServidor(false);
        },
        aprobar_dispositivo_escaner: () => {
          const est = crearEstadoServidor(true);
          if (est.dispositivos[0]) est.dispositivos[0].estado = "aprobado";
          return est;
        },
        revocar_dispositivo_escaner: () => ({
          ...crearEstadoServidor(true),
          dispositivos: [],
        }),
        listar_conteos_moviles: () => [
          {
            id: 12,
            idempotency_key: "k-12",
            codigo: "7790895000997",
            producto_id: 5,
            sku: "COCA-1",
            nombre_producto: "Coca Cola 1.5L",
            cantidad_milli: 6000,
            dispositivo_nombre: "Moto G de Lucas",
            estado: "pendiente",
            creado_en: "2026-12-28 15:30",
          },
        ],
        aplicar_conteo_movil: () => ({ aplicados: 1, omitidos_sin_producto: 0 }),
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
        obtener_comando_firewall_escaner: () => crearEstadoServidor(true).comando_firewall,
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Iniciar servidor/i }));

    expect(await screen.findByLabelText(/Código QR Vía A HTTPS LAN/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Código QR Vía B HTTP sin certificado/i)).toBeInTheDocument();
    expect(screen.getAllByText("Moto G de Lucas").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("4821")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Aprobar$/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("aprobar_dispositivo_escaner")[0]?.args).toMatchObject({
        dispositivoId: "dev-1",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Aplicar conteos/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("aplicar_conteo_movil")[0]?.args).toMatchObject({
        ids: [12],
      }),
    );

    expect(screen.getByText(/netsh advfirewall/i)).toBeInTheDocument();
  });

  it("en la pestaña Pistola USB / Calibrar mide ráfaga en vivo y guarda configuración", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(false),
        listar_conteos_moviles: () => [],
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
        guardar_config_escaner_hid: (args) => args?.["cfg"],
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto tabInicial="hid" onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    const dlg = await screen.findByRole("dialog", { name: /Escáner móvil y lector USB/i });
    const q = within(dlg);

    const inputPrueba = q.getByLabelText(/Área de prueba/i);
    const spy = vi.spyOn(performance, "now");
    let t = 2000;
    for (const ch of "7790895000997") {
      t += 10;
      spy.mockReturnValue(t);
      fireEvent.keyDown(inputPrueba, { key: ch });
    }
    t += 10;
    spy.mockReturnValue(t);
    act(() => {
      inputPrueba.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    spy.mockRestore();

    expect(await q.findByText(/11\s*ms\/car\./i)).toBeInTheDocument();
    expect(q.getAllByText("7790895000997").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(q.getByRole("button", { name: /Guardar configuración/i }));
    await waitFor(() => expect(ctrl.llamadasDe("guardar_config_escaner_hid")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_config_escaner_hid")[0]?.args).toMatchObject({
      cfg: { calibrado: true, usar_mapa_us: true },
    });
  });
});
