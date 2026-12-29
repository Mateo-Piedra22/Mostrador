import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelArcaCobros } from "./PanelArcaCobros";
import type { ConfigArca, ConfigCobroDigital, ItemColaArca } from "../lib/arca";
import { ProveedorSesion } from "../lib/ContextoSesion";
import {
  instalarMockTauri,
  instalarPolyfillDialog,
  invocarMock,
  limpiarMockTauri,
  SESION_ADMIN_MOCK,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

const { toastSuccessMock, toastErrorMock, toastWarningMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastWarningMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
    warning: toastWarningMock,
  },
}));

const CONFIG_ARCA_BASE: ConfigArca = {
  habilitado: true,
  ambiente: "homologacion",
  cuit_emisor: "30-71122334-3",
  razon_social: "Almacén Los Andes S.R.L.",
  punto_venta: 1,
  condicion_iva: "responsable_inscripto",
  inicio_actividades: "2020-03-01",
  certificado_cargado: true,
  clave_cargada: true,
  emitir_nc_automatica: true,
  emision_automatica: false,
  cert_vencimiento: "2027-01-10",
  cert_subject: "CN=Almacén Los Andes",
};

const ITEM_COLA_ERROR: ItemColaArca = {
  id: 7,
  venta_id: 101,
  devolucion_id: null,
  tipo_comprobante: 6,
  punto_venta: 1,
  numero_comprobante: null,
  estado: "error",
  cae: "",
  cae_vencimiento: "",
  qr_payload: "",
  error_ultimo: "Error 10246: falta CondicionIVAReceptorId.",
  intentos: 2,
  creado_en: "2026-12-28 09:40",
  proximo_reintento_en: "2026-12-28 10:15",
  condicion_iva_receptor_id: 5,
  doc_tipo: 99,
  doc_nro: "0",
  cbte_asoc_tipo: null,
  cbte_asoc_pto_vta: null,
  cbte_asoc_nro: null,
  observaciones_json: "[]",
  qr_geometria: null,
};

function crearConfigCobros(tokenConfigurado: boolean): ConfigCobroDigital {
  return {
    qr_habilitado: true,
    proveedor: "transferencia_3_0",
    alias_cbu: "almacen.andes.mp",
    nombre_comercio_qr: "Almacén Los Andes",
    ciudad_qr: "Mendoza",
    mp_habilitado: tokenConfigurado,
    mp_pos_external_id: "CAJA01",
    mp_user_id: "12345678",
    cuit_comercio: "30-71122334-3",
    cbu_cvu: "2850590940090418135201",
    mcc: "5411",
    mp_point_device_id: "",
    mp_sandbox: true,
    mp_token_configurado: tokenConfigurado,
  };
}

function instalarMocksArca(tokenConfigurado = true) {
  return instalarMockTauri(
    {
      obtener_config_arca: () => CONFIG_ARCA_BASE,
      listar_cola_arca: () => [ITEM_COLA_ERROR],
      reintentar_item_arca: () => ({
        ...ITEM_COLA_ERROR,
        estado: "pendiente",
        error_ultimo: "",
        intentos: 3,
      }),
      obtener_config_cobro_digital: () => crearConfigCobros(tokenConfigurado),
      guardar_config_cobro_digital: (args) =>
        (args?.["cfg"] as ConfigCobroDigital) ?? crearConfigCobros(tokenConfigurado),
      generar_qr_cobro: () => ({
        payload: "0002010102126304ABCD",
        qr_geometria: {
          size: 21,
          rects: [{ x: 0, y: 0, w: 7, h: 1 }],
        },
      }),
      eliminar_token_mercadopago: () => crearConfigCobros(false),
      listar_cobros_digitales: () => [],
    },
    { sesion: SESION_ADMIN_MOCK },
  );
}

beforeEach(() => {
  instalarPolyfillDialog();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();
  toastWarningMock.mockReset();
});

afterEach(() => {
  limpiarMockTauri();
});

describe("PanelArcaCobros", () => {
  it("renderiza las 6 pestañas, muestra último error en cola y reintenta por IPC", async () => {
    const mock = instalarMocksArca();

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelArcaCobros />
      </ProveedorSesion>,
    );

    expect(
      screen.getByRole("heading", { name: /Facturación y Cobros Digitales/i }),
    ).toBeInTheDocument();

    expect(screen.getByRole("tab", { name: /Comprobantes pendientes/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Facturación electrónica/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Certificados/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Transferencias 3\.0 \(QR\)/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Mercado Pago/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Historial de cobros/i })).toBeInTheDocument();

    expect(
      await screen.findByText(/Error 10246: falta CondicionIVAReceptorId\./i),
    ).toBeInTheDocument();
    expect(screen.getByText("2026-12-28 10:15")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Reintentar$/i }));
    const dlgReintentar = await screen.findByRole("dialog", { name: /Reintentar comprobante #7/i });
    fireEvent.click(within(dlgReintentar).getByRole("button", { name: /Cancelar/i }));
    expect(mock.llamadasDe("reintentar_item_arca")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Reintentar$/i }));
    const dlgReintentar2 = await screen.findByRole("dialog", { name: /Reintentar comprobante #7/i });
    fireEvent.click(within(dlgReintentar2).getByRole("button", { name: /Reintentar envío/i }));
    await waitFor(() => {
      expect(mock.llamadasDe("reintentar_item_arca")).toEqual([
        { comando: "reintentar_item_arca", args: { token: "token-mock-prueba", id: 7 } },
      ]);
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "Comprobante #7 reenviado.",
        expect.any(Object),
      );
    });
  });

  it("rechaza CBU/CVU inválido en Transferencias 3.0 sin invocar guardar ni generar QR", async () => {
    const mock = instalarMocksArca();

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelArcaCobros />
      </ProveedorSesion>,
    );

    await screen.findByText(/Error 10246/i);
    fireEvent.click(screen.getByRole("tab", { name: /Transferencias 3\.0 \(QR\)/i }));
    expect(await screen.findByText(/Probar código QR de cobro/i)).toBeInTheDocument();

    const inputCbu = screen.getByLabelText(/CBU o CVU \(22 dígitos\)/i);
    fireEvent.change(inputCbu, { target: { value: "2850590940090418135209" } });

    expect(inputCbu).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Dígito verificador inválido\./i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Guardar datos QR/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/22 dígitos/i);
    expect(mock.llamadasDe("guardar_config_cobro_digital")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Generar QR$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no es válido/i);
    expect(mock.llamadasDe("generar_qr_cobro")).toHaveLength(0);
  });

  it("no expone el token de Mercado Pago y pide confirmación antes de eliminarlo", async () => {
    const mock = instalarMocksArca(true);

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelArcaCobros />
      </ProveedorSesion>,
    );

    await screen.findByText(/Error 10246/i);
    fireEvent.click(screen.getByRole("tab", { name: /Mercado Pago/i }));

    const inputToken = await screen.findByLabelText(/Token de acceso/i);
    expect(inputToken).toHaveAttribute("type", "password");
    expect(inputToken).toHaveValue("");
    expect(screen.getByText(/^Token guardado$/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Guardado de forma segura en este equipo\. Nunca se vuelve a mostrar\./i),
    ).toBeInTheDocument();

    // Abrir diálogo de confirmación y cancelar: no debe invocar eliminar_token_mercadopago.
    fireEvent.click(screen.getByRole("button", { name: /Eliminar token/i }));
    const dialogo = screen.getByRole("dialog", { name: /Eliminar token de Mercado Pago/i });
    fireEvent.click(within(dialogo).getByRole("button", { name: /Cancelar/i }));
    expect(mock.llamadasDe("eliminar_token_mercadopago")).toHaveLength(0);

    // Reabrir y confirmar: debe invocar eliminar_token_mercadopago y ocultar el badge Token guardado.
    fireEvent.click(screen.getByRole("button", { name: /Eliminar token/i }));
    const dialogo2 = screen.getByRole("dialog", { name: /Eliminar token de Mercado Pago/i });
    fireEvent.click(within(dialogo2).getByRole("button", { name: /Eliminar token/i }));

    await waitFor(() => {
      expect(mock.llamadasDe("eliminar_token_mercadopago")).toHaveLength(1);
      expect(screen.getByText(/Sin token/i)).toBeInTheDocument();
    });
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Token de Mercado Pago eliminado de este equipo.",
      expect.any(Object),
    );
  });

  it("reporta fallos parciales de Promise.allSettled al cargar y confirma cancelación en historial", async () => {
    const mock = instalarMockTauri(
      {
        obtener_config_arca: () => CONFIG_ARCA_BASE,
        listar_cola_arca: () => {
          throw { codigo: "BASE_DATOS", mensaje: "Error leyendo cola ARCA." };
        },
        obtener_config_cobro_digital: () => crearConfigCobros(false),
        listar_cobros_digitales: () => [
          {
            id: 55,
            proveedor: "mercadopago_qr",
            external_reference: "VTA-55",
            order_id: "ord-55",
            venta_id: 55,
            monto_centavos: 125_000,
            estado: "pendiente",
            qr_payload: "",
            qr_geometria: null,
            intentos: 1,
            ultimo_error: "",
            expira_en: null,
            creado_en: "2026-12-28 11:00",
            actualizado_en: "2026-12-28 11:00",
          },
        ],
        cancelar_cobro_digital: () => ({ id: 55, estado: "cancelado" }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <PanelArcaCobros />
      </ProveedorSesion>,
    );

    await waitFor(() => {
      expect(toastWarningMock).toHaveBeenCalledWith(
        expect.stringMatching(/cola de comprobantes.*Error leyendo cola ARCA/i),
        expect.any(Object),
      );
    });

    fireEvent.click(screen.getByRole("tab", { name: /Historial de cobros/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Cancelar cobro VTA-55/i }));
    const dlg = await screen.findByRole("dialog", { name: /Cancelar cobro VTA-55/i });
    fireEvent.click(within(dlg).getByRole("button", { name: /^Volver$/i }));
    expect(mock.llamadasDe("cancelar_cobro_digital")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Cancelar cobro VTA-55/i }));
    const dlg2 = await screen.findByRole("dialog", { name: /Cancelar cobro VTA-55/i });
    fireEvent.click(within(dlg2).getByRole("button", { name: /Cancelar cobro/i }));
    await waitFor(() => {
      expect(mock.llamadasDe("cancelar_cobro_digital")).toHaveLength(1);
    });
  });
});