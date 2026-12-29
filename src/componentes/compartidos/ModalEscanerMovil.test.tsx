import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import contratos from "../../../fixtures/contratos.json";
import { ModalEscanerMovil } from "./ModalEscanerMovil";
import { ProveedorSesion } from "../../lib/ContextoSesion";
import {
  EVENTO_ESCANER_EXPIRADO,
  EVENTO_ESCANER_MOVIL,
  EVENTO_ESCANER_POR_VENCER,
  MODOS_CONTEO_MOVIL,
} from "../../lib/escaner_movil";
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

function crearEstadoServidor(activo: boolean, expiraEn?: string) {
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
    expira_en: activo ? (expiraEn ?? "2026-12-28 19:30") : null,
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

  it("mantiene paridad de eventos y modos de conteo con fixtures/contratos.json", () => {
    expect([
      EVENTO_ESCANER_MOVIL,
      EVENTO_ESCANER_POR_VENCER,
      EVENTO_ESCANER_EXPIRADO,
    ]).toEqual(contratos.eventos_escaner_movil);
    expect([...MODOS_CONTEO_MOVIL]).toEqual(contratos.modos_conteo_movil);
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
        modoConteo: "sumar",
      }),
    );

    expect(screen.getByText(/netsh advfirewall/i)).toBeInTheDocument();
  });

  it("muestra vista previa consolidada actual → nuevo (delta) y confirma al fijar en 0 o cambios grandes", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(false),
        listar_conteos_moviles: () => [
          {
            id: 1,
            idempotency_key: "k-1",
            codigo: "7790001000011",
            producto_id: 5,
            sku: "YER-1",
            nombre_producto: "Yerba 1kg",
            cantidad_milli: 1000,
            dispositivo_nombre: "Moto G",
            estado: "pendiente",
            creado_en: "2026-12-28 15:30",
            stock_actual_milli: 50000,
            controla_stock: true,
            tiene_lotes_o_series: false,
          },
          {
            id: 2,
            idempotency_key: "k-2",
            codigo: "7790001000011",
            producto_id: 5,
            sku: "YER-1",
            nombre_producto: "Yerba 1kg",
            cantidad_milli: 1000,
            dispositivo_nombre: "Moto G",
            estado: "pendiente",
            creado_en: "2026-12-28 15:31",
            stock_actual_milli: 50000,
            controla_stock: true,
            tiene_lotes_o_series: false,
          },
          {
            id: 3,
            idempotency_key: "k-3",
            codigo: "7790001000011",
            producto_id: 5,
            sku: "YER-1",
            nombre_producto: "Yerba 1kg",
            cantidad_milli: 1000,
            dispositivo_nombre: "Moto G",
            estado: "pendiente",
            creado_en: "2026-12-28 15:32",
            stock_actual_milli: 50000,
            controla_stock: true,
            tiene_lotes_o_series: false,
          },
        ],
        aplicar_conteo_movil: () => ({
          aplicados: 3,
          omitidos_sin_producto: 0,
          omitidos_sin_control_stock: 0,
          modo_conteo: "fijar",
          productos: [],
          advertencias: [],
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
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    // Por defecto está en "sumar": 50 → 53 (+3) consolidando las 3 lecturas.
    expect(await screen.findByText(/50 → 53/)).toBeInTheDocument();
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText(/3 lecturas/i)).toBeInTheDocument();

    // Al cambiar a "fijar": 50 → 3 (-47) y exige confirmación por cambio grande.
    const selModo = screen.getByLabelText(/Modo de aplicación del conteo/i);
    fireEvent.change(selModo, { target: { value: "fijar" } });
    expect(await screen.findByText(/50 → 3/)).toBeInTheDocument();
    expect(screen.getByText("-47")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Aplicar conteos$/i }));
    expect(ctrl.llamadasDe("aplicar_conteo_movil")).toHaveLength(0);

    const dlgConfirm = await screen.findByRole("dialog", { name: /Confirmar ajuste de stock/i });
    expect(dlgConfirm).toHaveTextContent(/cambios grandes/i);
    fireEvent.click(within(dlgConfirm).getByRole("button", { name: /^Aplicar conteos$/i }));

    await waitFor(() =>
      expect(ctrl.llamadasDe("aplicar_conteo_movil")[0]?.args).toMatchObject({
        ids: [1, 2, 3],
        modoConteo: "fijar",
      }),
    );

    // Fijar stock en 0 en modo "fijar" también pide confirmación explícita.
    ctrl.limpiarLlamadas();
    ctrl.cuando("listar_conteos_moviles", () => [
      {
        id: 9,
        idempotency_key: "k-9",
        codigo: "7790001000099",
        producto_id: 8,
        sku: "CAF-1",
        nombre_producto: "Café 250g",
        cantidad_milli: 0,
        dispositivo_nombre: "Moto G",
        estado: "pendiente",
        creado_en: "2026-12-28 15:40",
        stock_actual_milli: 4000,
        controla_stock: true,
        tiene_lotes_o_series: false,
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Actualizar/i }));
    expect(await screen.findByText(/4 → 0/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Aplicar conteos$/i }));
    const dlgCero = await screen.findByRole("dialog", { name: /Confirmar ajuste de stock/i });
    expect(dlgCero).toHaveTextContent(/fijará stock en 0/i);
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

  it("muestra el banner de aviso con ≤60 s y Extender sesión invoca el comando", async () => {
    const expiraPronto = new Date(Date.now() + 30_000).toISOString();
    const expiraLejano = new Date(Date.now() + 10 * 60_000).toISOString();
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(true, expiraPronto),
        extender_sesion_escaner_movil: () => crearEstadoServidor(true, expiraLejano),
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
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    expect(await screen.findByText(/El escáner se corta en \d+ s/i)).toBeInTheDocument();
    expect(screen.getByText(/Vigente hasta/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Extender sesión/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("extender_sesion_escaner_movil")).toHaveLength(1),
    );
    expect(ctrl.llamadasDe("extender_sesion_escaner_movil")[0]?.args).toMatchObject({
      token: "token-mock-prueba",
      minutos: null,
    });
    await waitFor(() =>
      expect(screen.queryByText(/El escáner se corta en/i)).not.toBeInTheDocument(),
    );
  });

  it("al expirar la sesión limpia el QR y ofrece generar un QR nuevo", async () => {
    const expiraLejano = new Date(Date.now() + 10 * 60_000).toISOString();
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(true, expiraLejano),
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
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    expect(await screen.findByLabelText(/Código QR Vía A HTTPS LAN/i)).toBeInTheDocument();

    ctrl.cuando("obtener_estado_escaner_movil", () => crearEstadoServidor(false));
    fireEvent.click(screen.getByRole("button", { name: /Actualizar/i }));

    expect(
      await screen.findByText(/La sesión del escáner venció\. Generá un QR nuevo/i),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Código QR Vía A HTTPS LAN/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Código QR Vía B HTTP sin certificado/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generar QR nuevo/i })).toBeInTheDocument();
  });

  it("limita la duración de sesión entre 5 y 720 minutos", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(false),
        iniciar_servidor_escaner_movil: () =>
          crearEstadoServidor(true, new Date(Date.now() + 720 * 60_000).toISOString()),
        detener_servidor_escaner_movil: () => crearEstadoServidor(false),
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
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    const inputTtl = await screen.findByLabelText(/Duración de sesión \(min\)/i);
    expect(inputTtl).toHaveAttribute("min", "5");
    expect(inputTtl).toHaveAttribute("max", "720");
    expect(screen.getByText(/Entre 5 y 720 minutos/i)).toBeInTheDocument();

    fireEvent.change(inputTtl, { target: { value: "9999" } });
    fireEvent.click(screen.getByRole("button", { name: /Iniciar servidor/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("iniciar_servidor_escaner_movil")[0]?.args).toMatchObject({
        ttlMin: 720,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Detener servidor/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("detener_servidor_escaner_movil")).toHaveLength(1),
    );

    fireEvent.change(inputTtl, { target: { value: "1" } });
    fireEvent.click(await screen.findByRole("button", { name: /Iniciar servidor/i }));
    await waitFor(() =>
      expect(ctrl.llamadasDe("iniciar_servidor_escaner_movil")[1]?.args).toMatchObject({
        ttlMin: 5,
      }),
    );
  });

  it("muestra el motivo de detención al reabrir y permite ocultarlo", async () => {
    const onDescartar = vi.fn();
    instalarMockTauri(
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
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil
          abierto
          motivoDetencion={{
            motivo: "sesion_cerrada",
            mensaje: "El escáner móvil se detuvo al cerrar la sesión.",
            en: "2026-12-28T19:00:00Z",
          }}
          onDescartarMotivoDetencion={onDescartar}
          onCerrar={() => {}}
        />
      </ProveedorSesion>,
    );

    expect(
      await screen.findByText(/El escáner móvil se detuvo al cerrar la sesión\./i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ocultar aviso de escáner detenido/i }));
    expect(onDescartar).toHaveBeenCalledTimes(1);
  });

  it("pide confirmación antes de descartar borradores de conteo rápido", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_estado_escaner_movil: () => crearEstadoServidor(false),
        listar_conteos_moviles: () => [
          {
            id: 21,
            idempotency_key: "k-21",
            codigo: "7790895000997",
            producto_id: 5,
            sku: "COCA-1",
            nombre_producto: "Coca Cola 1.5L",
            cantidad_milli: 2000,
            dispositivo_nombre: "Moto G",
            estado: "pendiente",
            creado_en: "2026-12-28 15:30",
          },
        ],
        descartar_conteo_movil: () => 1,
        obtener_config_escaner_hid: () => ({
          prefijo: "",
          sufijo: "",
          terminador: "ambos",
          tolerancia_ms: 65,
          usar_mapa_us: true,
          sonido_habilitado: true,
          calibrado: false,
        }),
        obtener_comando_firewall_escaner: () => "",
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <ModalEscanerMovil abierto onCerrar={() => {}} />
      </ProveedorSesion>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Descartar$/i }));
    const dlg = await screen.findByRole("dialog", { name: /Descartar borradores de conteo/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /^Cancelar$/i }));
    expect(ctrl.llamadasDe("descartar_conteo_movil")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Descartar$/i }));
    const dlg2 = await screen.findByRole("dialog", { name: /Descartar borradores de conteo/i });
    fireEvent.click(within(dlg2).getByRole("button", { name: /Descartar borradores/i }));
    await waitFor(() => {
      expect(ctrl.llamadasDe("descartar_conteo_movil")).toHaveLength(1);
    });
  });
});
