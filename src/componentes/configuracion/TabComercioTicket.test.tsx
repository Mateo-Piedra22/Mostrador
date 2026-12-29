import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AnchoComprobante } from "../comprobantes/ComprobanteImprimible";
import type {
  DensidadUi,
  PaletaPreferida,
  PerfilComercio,
  TemaPreferencia,
  ToastPosicionUi,
} from "../../lib/perfil";
import { TabComercioTicket } from "./TabComercioTicket";

const PERFIL_BASE: PerfilComercio = {
  nombre_comercio: "Almacén Los Andes",
  subtitulo: "Punto de venta",
  rubro_activo: "general",
  razon_social: "Los Andes S.R.L.",
  cuit: "30-71122334-3",
  condicion_iva: "monotributo",
  ingresos_brutos: "901-123456-7",
  inicio_actividades: "01/03/2020",
  direccion: "Av. San Martín 1234",
  telefono: "261-555-0100",
  email: "hola@losandes.com.ar",
  contacto: "Mostrador",
  encabezado_ticket: "Comprobante interno",
  pie_ticket: "¡Gracias por tu compra!",
  politica_cambio: "Cambios dentro de los 30 días.",
  ancho_ticket: "80mm",
  moneda_simbolo: "$",
  tema: "papel",
  mod_variantes: false,
  mod_balanzas_ean13: false,
  mod_lotes_vencimientos: false,
  mod_series_garantia: false,
  mod_listas_precios: false,
  mod_combos_promos: false,
  mod_cuentas_corrientes: true,
  mod_arca_fiscal: false,
  formato_sku_modo: "secuencial",
  formato_sku_prefijo: "ART",
  formato_sku_separador: "-",
  formato_sku_ancho: 4,
  formato_sku_plantilla: "{CAT}-{NOM:3}-{SEQ}",
  sku_inmutable_impreso: true,
  sku_secuencia: 1,
  redondeo_comercial_centavos: 1000,
  impresion_automatica: false,
  abrir_cajon_efectivo: false,
  copias_ticket: 1,
  copias_a4: 1,
  alerta_suba_costo_bps: 1000,
  codepage_escpos: 19,
  preferencias_json: "{}",
  onboarding_completado: true,
  actualizado_en: "2026-12-28T10:00:00-03:00",
};

describe("TabComercioTicket", () => {
  it("actualiza preferencias visuales, ancho de vista previa y envía el formulario", () => {
    const onCambiarTema = vi.fn<(t: TemaPreferencia) => void>();
    const onCambiarPaleta = vi.fn<(p: PaletaPreferida) => void>();
    const onCambiarDensidad = vi.fn<(d: DensidadUi) => void>();
    const onCambiarToastPosicion = vi.fn<(p: ToastPosicionUi) => void>();
    const onChangeAlertaSuba = vi.fn<(v: string) => void>();
    const onGuardar = vi.fn((ev: React.FormEvent) => ev.preventDefault());

    function Harness() {
      const [form, setForm] = useState<PerfilComercio>(PERFIL_BASE);
      const [previewAncho, setPreviewAncho] = useState<AnchoComprobante>("80mm");
      return (
        <TabComercioTicket
          form={form}
          setForm={setForm}
          alertaSubaTexto="10"
          onChangeAlertaSuba={onChangeAlertaSuba}
          previewAncho={previewAncho}
          onChangePreviewAncho={setPreviewAncho}
          skuPreview="ART-0042"
          puedeConfig
          procesando={false}
          paleta="ninguna"
          densidad="comoda"
          toastPosicion="bottom-right"
          onCambiarTema={onCambiarTema}
          onCambiarPaleta={onCambiarPaleta}
          onCambiarDensidad={onCambiarDensidad}
          onCambiarToastPosicion={onCambiarToastPosicion}
          onGuardar={onGuardar}
        />
      );
    }

    render(<Harness />);

    fireEvent.change(screen.getByLabelText("Densidad de interfaz"), {
      target: { value: "compacta" },
    });
    expect(onCambiarDensidad).toHaveBeenCalledWith("compacta");

    fireEvent.change(screen.getByLabelText("Posición de avisos"), {
      target: { value: "top-center" },
    });
    expect(onCambiarToastPosicion).toHaveBeenCalledWith("top-center");

    fireEvent.change(screen.getByLabelText("Alerta de suba de costo (%)"), {
      target: { value: "12,5" },
    });
    expect(onChangeAlertaSuba).toHaveBeenCalledWith("12,5");

    fireEvent.click(screen.getByRole("button", { name: "A4" }));
    expect(screen.getByText("ART-0042")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    expect(onGuardar).toHaveBeenCalledTimes(1);
  });

  it("usa valores exactos de condicion_iva compatibles con el backend y no muta form.tema", () => {
    const onCambiarTema = vi.fn<(t: TemaPreferencia) => void>();
    const setFormSpy = vi.fn();
    render(
      <TabComercioTicket
        form={PERFIL_BASE}
        setForm={setFormSpy}
        alertaSubaTexto="10"
        onChangeAlertaSuba={() => {}}
        previewAncho="80mm"
        onChangePreviewAncho={() => {}}
        skuPreview="ART-0042"
        puedeConfig
        procesando={false}
        tema="papel"
        paleta="ninguna"
        densidad="comoda"
        toastPosicion="bottom-right"
        onCambiarTema={onCambiarTema}
        onCambiarPaleta={() => {}}
        onCambiarDensidad={() => {}}
        onCambiarToastPosicion={() => {}}
        onGuardar={(ev) => ev.preventDefault()}
      />,
    );

    const selIva = screen.getByLabelText("Condición frente al IVA") as HTMLSelectElement;
    const valores = Array.from(selIva.options).map((o) => o.value);
    expect(valores).toEqual(["monotributo", "responsable_inscripto", "exento"]);
    expect(selIva.value).toBe("monotributo");

    fireEvent.change(screen.getByLabelText("Tema visual"), { target: { value: "obsidiana" } });
    expect(onCambiarTema).toHaveBeenCalledWith("obsidiana");
    expect(setFormSpy).not.toHaveBeenCalled();
  });
});
