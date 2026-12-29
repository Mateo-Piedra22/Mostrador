import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  TabFormatoSku,
  TabModulosRubro,
  calcularVistaPreviaSkuLocal,
} from "./TabModulosSku";
import { MODULOS_DEFAULT } from "../../lib/ContextoPerfil";
import { PERFIL_PREVIEW_DEFAULT, type PerfilComercio } from "../../lib/perfil";

describe("TabModulosSku", () => {
  it("calcula vista previa de SKU en vivo para todos los modos y tokens", () => {
    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "secuencial",
        formato_sku_prefijo: "ñá!",
        formato_sku_separador: "-",
        formato_sku_ancho: 4,
        formato_sku_plantilla: "",
        sku_secuencia: 7,
      }),
    ).toBe("NA-0007");

    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "manual",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "_",
        formato_sku_ancho: 1,
        formato_sku_plantilla: "",
        sku_secuencia: 3,
      }),
    ).toBe("YERBAM_03");

    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "categoria",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "-",
        formato_sku_ancho: 10,
        formato_sku_plantilla: "",
        sku_secuencia: 12,
      }),
    ).toBe("ALM-00000012");

    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "plantilla",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "-",
        formato_sku_ancho: 4,
        formato_sku_plantilla: "{CAT:3}-{MARCA:2}-{NOM:3}-{TALLE}-{COLOR}-{LIT:2}-{SEQ}",
        sku_secuencia: 5,
      }),
    ).toBe("ALM-PL-YER-1KG-VERDE-LI-0005");

    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "plantilla",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "-",
        formato_sku_ancho: 3,
        formato_sku_plantilla: "{NUM",
        sku_secuencia: 9,
      }),
    ).toBe("009");

    expect(
      calcularVistaPreviaSkuLocal({
        formato_sku_modo: "codigo_barras",
        formato_sku_prefijo: "CB",
        formato_sku_separador: "-",
        formato_sku_ancho: 4,
        formato_sku_plantilla: "",
        sku_secuencia: 2,
      }),
    ).toBe("CB-0002");
  });

  it("permite elegir rubro y alternar módulos, y deshabilita controles sin config.manage", () => {
    const onPresetRubro = vi.fn();
    const onToggleModulo = vi.fn();

    const { rerender } = render(
      <TabModulosRubro
        modulosCtx={{ ...MODULOS_DEFAULT, rubro_activo: "kiosco", mod_variantes: true }}
        puedeConfig
        onPresetRubro={onPresetRubro}
        onToggleModulo={onToggleModulo}
      />,
    );

    expect(screen.getByText(/Activo: Kiosco/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ferretería/i }));
    expect(onPresetRubro).toHaveBeenCalledWith("ferreteria");

    const checkVariantes = screen.getByRole("checkbox", { name: /Variantes y atributos/i });
    expect(checkVariantes).toBeChecked();
    fireEvent.click(checkVariantes);
    expect(onToggleModulo).toHaveBeenCalledWith("mod_variantes");

    rerender(
      <TabModulosRubro
        modulosCtx={{ ...MODULOS_DEFAULT, rubro_activo: "desconocido" }}
        puedeConfig={false}
        onPresetRubro={onPresetRubro}
        onToggleModulo={onToggleModulo}
      />,
    );
    expect(screen.getByText(/Activo: General/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Indumentaria/i })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Series y garantías/i })).toBeDisabled();
  });

  it("edita todos los campos de formato SKU, guarda y respeta permisos separados de generación", () => {
    const onGuardar = vi.fn((ev: { preventDefault: () => void }) => ev.preventDefault());
    const onGenerarSkus = vi.fn();

    function Arnes({
      puedeConfig = true,
      puedeEditarCatalogo = true,
      cambios = false,
    }: {
      puedeConfig?: boolean;
      puedeEditarCatalogo?: boolean;
      cambios?: boolean;
    }) {
      const [form, setForm] = useState<PerfilComercio>({
        ...PERFIL_PREVIEW_DEFAULT,
        formato_sku_modo: "secuencial",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "-",
        formato_sku_ancho: 4,
        formato_sku_plantilla: "{CAT:3}-{SEQ}",
        sku_secuencia: 8,
      });
      return (
        <TabFormatoSku
          form={form}
          setForm={setForm}
          skuPreview="ART-0008"
          tieneCambiosSinGuardar={cambios}
          puedeConfig={puedeConfig}
          puedeEditarCatalogo={puedeEditarCatalogo}
          procesando={false}
          onGuardar={onGuardar}
          onGenerarSkus={onGenerarSkus}
        />
      );
    }

    const { rerender } = render(<Arnes cambios />);
    expect(screen.getByText(/Vista previa sin guardar: ART-0008/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Modo de generación/i), {
      target: { value: "plantilla" },
    });
    fireEvent.change(screen.getByLabelText(/^Prefijo$/i), { target: { value: "IND" } });
    fireEvent.change(screen.getByLabelText(/^Separador$/i), { target: { value: "_" } });
    fireEvent.change(screen.getByLabelText(/Dígitos secuenciales/i), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/^Plantilla$/i), {
      target: { value: "{CAT:3}_{SEQ}" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Bloquear SKU/i }));
    expect(screen.getByText(/Vista previa sin guardar: ALM_00008/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Guardar formato de SKU/i }));
    expect(onGuardar).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Generar SKUs faltantes/i }));
    expect(onGenerarSkus).toHaveBeenCalledTimes(1);

    rerender(<Arnes puedeConfig={false} puedeEditarCatalogo={false} />);
    expect(screen.getByText(/Próximo ejemplo: ART-0008/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Guardar formato de SKU/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Generar SKUs faltantes/i })).toBeDisabled();
  });
});
