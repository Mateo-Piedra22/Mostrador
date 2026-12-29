import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FormularioImpresora } from "./FormularioImpresora";
import {
  MAX_FRECUENCIA_RESPALDO_HORAS,
  MAX_RETENCION_RESPALDOS,
  SeccionRespaldos,
} from "./SeccionRespaldos";
import { ProveedorSesion } from "../../lib/ContextoSesion";
import { obtenerTokenSesion } from "../../lib/ipc";
import { EVENTO_RESPALDO_RESTAURADO } from "../../lib/reportes_impresion";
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

describe("Componentes compartidos SSOT (SeccionRespaldos y FormularioImpresora)", () => {
  beforeEach(() => {
    instalarPolyfillDialog();
  });

  afterEach(() => {
    limpiarMockTauri();
  });

  it("SeccionRespaldos aplica límites unificados (720 / 200) y persiste opciones completas", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_config_respaldo: () => ({
          automatico_habilitado: true,
          frecuencia_horas: 24,
          retencion_maxima: 15,
          comprimir_gzip: true,
          respaldar_al_cerrar_turno: false,
          incluir_imagenes: false,
          ultimo_respaldo_en: "",
        }),
        listar_respaldos: () => [],
        guardar_config_respaldo: (args) => args?.["cfg"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    render(
      <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
        <SeccionRespaldos puedeBackup />
      </ProveedorSesion>,
    );

    const inputFreq = await screen.findByLabelText(/Frecuencia automática/i);
    const inputRet = screen.getByLabelText(/Copias máximas retenidas/i);
    expect(inputFreq).toHaveAttribute("max", String(MAX_FRECUENCIA_RESPALDO_HORAS));
    expect(inputRet).toHaveAttribute("max", String(MAX_RETENCION_RESPALDOS));

    fireEvent.change(inputFreq, { target: { value: "720" } });
    fireEvent.change(inputRet, { target: { value: "200" } });
    fireEvent.click(screen.getByLabelText(/Respaldar al cerrar turno de caja/i));
    fireEvent.click(screen.getByLabelText(/Incluir imágenes/i));
    fireEvent.click(screen.getByRole("button", { name: /Guardar política/i }));

    await waitFor(() => expect(ctrl.llamadasDe("guardar_config_respaldo")).toHaveLength(1));
    expect(ctrl.llamadasDe("guardar_config_respaldo")[0]?.args).toMatchObject({
      cfg: {
        frecuencia_horas: 720,
        retencion_maxima: 200,
        respaldar_al_cerrar_turno: true,
        incluir_imagenes: true,
        comprimir_gzip: true,
      },
    });
  });

  it("FormularioImpresora persiste impresion_automatica vía onGuardarExtra", async () => {
    const ctrl = instalarMockTauri(
      {
        obtener_config_impresora: () => ({
          tipo_conexion: "navegador",
          nombre_spooler: "",
          host_tcp: "",
          puerto_tcp: 9100,
          ancho_mm: 80,
          codepage_escpos: 19,
          abrir_cajon_efectivo: false,
          cortar_papel: true,
          copias: 1,
        }),
        listar_impresoras_sistema: () => [],
        guardar_config_impresora: (args) => args?.["cfg"],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const onGuardarExtra = vi.fn(async () => {});

    function Wrapper() {
      const [auto, setAuto] = useState(false);
      return (
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <FormularioImpresora
            puedeImprimir
            puedeConfig
            impresionAutomatica={auto}
            onChangeImpresionAutomatica={setAuto}
            onGuardarExtra={onGuardarExtra}
          />
        </ProveedorSesion>
      );
    }

    render(<Wrapper />);
    const chkAuto = await screen.findByLabelText(/Imprimir ticket automáticamente/i);
    fireEvent.click(chkAuto);
    fireEvent.click(screen.getByRole("button", { name: /Guardar impresora/i }));

    await waitFor(() => {
      expect(ctrl.llamadasDe("guardar_config_impresora")).toHaveLength(1);
      expect(onGuardarExtra).toHaveBeenCalledTimes(1);
    });
  });

  it("FormularioImpresora alinea RBAC: config.manage para guardar y cash.movement para abrir cajón", async () => {
    instalarMockTauri(
      {
        obtener_config_impresora: () => ({
          tipo_conexion: "tcp",
          nombre_spooler: "",
          host_tcp: "192.168.1.20",
          puerto_tcp: 9100,
          ancho_mm: 80,
          codepage_escpos: 19,
          abrir_cajon_efectivo: false,
          cortar_papel: true,
          copias: 1,
        }),
        listar_impresoras_sistema: () => [],
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    const sesionSoloPrint = {
      ...SESION_ADMIN_MOCK,
      permisos: ["prints.manage"],
    };
    render(
      <ProveedorSesion sesion={sesionSoloPrint}>
        <FormularioImpresora puedeImprimir puedeConfig={false} />
      </ProveedorSesion>,
    );

    expect(await screen.findByLabelText(/Modo de impresión/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Guardar impresora/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Ticket de prueba/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Abrir cajón/i })).toBeDisabled();
  });

  it("SeccionRespaldos limpia sesión, idempotencia y detiene escáner tras restaurar sin recargar con token revocado", async () => {
    const onRestaurado = vi.fn();
    window.addEventListener(EVENTO_RESPALDO_RESTAURADO, onRestaurado);
    window.sessionStorage.setItem(
      "mostrador_idempotencia_venta:caja-1",
      JSON.stringify({ clave: "k1", hash: "h1" }),
    );
    const ctrl = instalarMockTauri(
      {
        obtener_config_respaldo: () => ({
          automatico_habilitado: true,
          frecuencia_horas: 24,
          retencion_maxima: 15,
          comprimir_gzip: true,
          respaldar_al_cerrar_turno: false,
          incluir_imagenes: false,
          ultimo_respaldo_en: "",
        }),
        listar_respaldos: () => [
          {
            nombre: "mostrador_20261228.sqlite.gz",
            ruta: "C:\\Respaldos\\mostrador_20261228.sqlite.gz",
            tamano_bytes: 2048,
            creado_en: "2026-12-28 12:00",
          },
        ],
        restaurar_respaldo: () => ({
          ok: true,
          mensaje: "Respaldo restaurado correctamente.",
        }),
        detener_servidor_escaner_movil: () => ({ activo: false }),
      },
      { sesion: SESION_ADMIN_MOCK },
    );

    try {
      render(
        <ProveedorSesion sesion={SESION_ADMIN_MOCK}>
          <SeccionRespaldos puedeBackup />
        </ProveedorSesion>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^Restaurar$/i }));
      const dlg = await screen.findByRole("dialog", { name: /Restaurar respaldo/i });
      const llamadasPreviasListar = ctrl.llamadasDe("listar_respaldos").length;
      const llamadasPreviasCfg = ctrl.llamadasDe("obtener_config_respaldo").length;

      fireEvent.click(within(dlg).getByRole("button", { name: /Restaurar respaldo/i }));

      await waitFor(() => {
        expect(onRestaurado).toHaveBeenCalledTimes(1);
      });
      expect(obtenerTokenSesion()).toBeNull();
      expect(window.sessionStorage.getItem("mostrador_idempotencia_venta:caja-1")).toBeNull();
      expect(ctrl.llamadasDe("detener_servidor_escaner_movil")).toHaveLength(1);
      expect(ctrl.llamadasDe("listar_respaldos")).toHaveLength(llamadasPreviasListar);
      expect(ctrl.llamadasDe("obtener_config_respaldo")).toHaveLength(llamadasPreviasCfg);
    } finally {
      window.removeEventListener(EVENTO_RESPALDO_RESTAURADO, onRestaurado);
    }
  });
});
