import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelarCobroDigital,
  consultarEstadoCobroDigital,
  crearIntencionMercadopagoPoint,
  crearOrdenMercadopagoQr,
  generarQrCobro,
  guardarTokenMercadopago,
} from "./arca";
import {
  eliminarImagenProducto,
  eliminarImagenVariante,
  guardarImagenProducto,
  guardarImagenVariante,
  importarProductosCsv,
  listarSeriesProducto,
  obtenerUltimoCostoProducto,
  previsualizarImportacionCsv,
  previsualizarProximoSku,
} from "./catalogo";
import {
  obtenerComprobanteVenta,
  imprimirReporteZ,
  imprimirVentaTicket,
  restaurarRespaldo,
} from "./reportes_impresion";
import { confirmarVenta, limpiarIdempotenciaVenta } from "./transacciones";
import {
  SESION_ADMIN_MOCK,
  instalarMockTauri,
  invocarMock,
  limpiarMockTauri,
  type ControlMockTauri,
  type ManejadorIpc,
} from "../test-utils/mockTauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invocarMock(cmd, args),
}));

interface CasoContrato {
  comando: string;
  clavesEsperadas: string[];
  invocar: () => Promise<unknown>;
}

const COMANDOS_REPARADOS: string[] = [
  "generar_qr_cobro",
  "guardar_token_mercadopago",
  "crear_orden_mercadopago_qr",
  "crear_intencion_mercadopago_point",
  "consultar_estado_cobro_digital",
  "cancelar_cobro_digital",
  "guardar_imagen_producto",
  "guardar_imagen_variante",
  "eliminar_imagen_producto",
  "eliminar_imagen_variante",
  "previsualizar_proximo_sku",
  "previsualizar_importacion_csv",
  "importar_productos_csv",
  "listar_series_producto",
  "obtener_ultimo_costo_producto",
  "restaurar_respaldo",
  "obtener_comprobante_venta",
  "imprimir_venta_ticket",
  "imprimir_reporte_z",
];

const CASOS: CasoContrato[] = [
  {
    comando: "generar_qr_cobro",
    clavesEsperadas: ["token", "montoCentavos", "referencia"],
    invocar: () => generarQrCobro(1000, "REF-1"),
  },
  {
    comando: "guardar_token_mercadopago",
    clavesEsperadas: ["token", "accessToken"],
    invocar: () => guardarTokenMercadopago("APP-USR-123"),
  },
  {
    comando: "crear_orden_mercadopago_qr",
    clavesEsperadas: ["token", "montoCentavos", "referencia", "descripcion", "ventaId"],
    invocar: () =>
      crearOrdenMercadopagoQr({
        monto_centavos: 1000,
        referencia: "REF-1",
        descripcion: "Venta 7",
        venta_id: 7,
      }),
  },
  {
    comando: "crear_intencion_mercadopago_point",
    clavesEsperadas: ["token", "montoCentavos", "referencia", "descripcion", "ventaId"],
    invocar: () =>
      crearIntencionMercadopagoPoint({
        monto_centavos: 1000,
        referencia: "REF-1",
        descripcion: "Venta 7",
        venta_id: 7,
      }),
  },
  {
    comando: "consultar_estado_cobro_digital",
    clavesEsperadas: ["token", "cobroId"],
    invocar: () => consultarEstadoCobroDigital(3),
  },
  {
    comando: "cancelar_cobro_digital",
    clavesEsperadas: ["token", "cobroId"],
    invocar: () => cancelarCobroDigital(3),
  },
  {
    comando: "guardar_imagen_producto",
    clavesEsperadas: ["token", "productoId", "bytesBase64", "alt"],
    invocar: () => guardarImagenProducto(1, "aGVsbG8=", "Etiqueta"),
  },
  {
    comando: "guardar_imagen_variante",
    clavesEsperadas: ["token", "varianteId", "bytesBase64", "alt"],
    invocar: () => guardarImagenVariante(2, "aGVsbG8=", "Variante"),
  },
  {
    comando: "eliminar_imagen_producto",
    clavesEsperadas: ["token", "productoId"],
    invocar: () => eliminarImagenProducto(1),
  },
  {
    comando: "eliminar_imagen_variante",
    clavesEsperadas: ["token", "varianteId"],
    invocar: () => eliminarImagenVariante(2),
  },
  {
    comando: "previsualizar_proximo_sku",
    clavesEsperadas: ["token", "categoriaId", "nombre", "marca", "talle", "color", "codigoBarras"],
    invocar: () =>
      previsualizarProximoSku({ categoria_id: 1, nombre: "Yerba", codigo_barras: "779" }),
  },
  {
    comando: "previsualizar_importacion_csv",
    clavesEsperadas: ["token", "contenidoCsv"],
    invocar: () => previsualizarImportacionCsv("sku,nombre\nART-1,Producto"),
  },
  {
    comando: "importar_productos_csv",
    clavesEsperadas: ["token", "contenidoCsv", "actualizarExistentes"],
    invocar: () => importarProductosCsv("sku,nombre\nART-1,Producto", true),
  },
  {
    comando: "listar_series_producto",
    clavesEsperadas: ["token", "productoId"],
    invocar: () => listarSeriesProducto(1),
  },
  {
    comando: "obtener_ultimo_costo_producto",
    clavesEsperadas: ["token", "productoId"],
    invocar: () => obtenerUltimoCostoProducto(1),
  },
  {
    comando: "restaurar_respaldo",
    clavesEsperadas: ["token", "nombreArchivo"],
    invocar: () => restaurarRespaldo("mostrador_20261228.sqlite.gz"),
  },
  {
    comando: "obtener_comprobante_venta",
    clavesEsperadas: ["token", "ventaId"],
    invocar: () => obtenerComprobanteVenta(7),
  },
  {
    comando: "imprimir_venta_ticket",
    clavesEsperadas: ["token", "ventaId", "formato", "esCambio"],
    invocar: () => imprimirVentaTicket(7, "80mm", true),
  },
  {
    comando: "imprimir_reporte_z",
    clavesEsperadas: ["token", "turnoId"],
    invocar: () => imprimirReporteZ(9),
  },
];

let ctrl: ControlMockTauri;

beforeEach(() => {
  const handlers: Record<string, ManejadorIpc> = {};
  for (const caso of CASOS) handlers[caso.comando] = () => ({});
  handlers["confirmar_venta"] = () => ({ id: 101 });
  ctrl = instalarMockTauri(handlers, { sesion: SESION_ADMIN_MOCK });
});

afterEach(() => {
  limpiarMockTauri();
});

describe("lib/ipc.contrato (claves top-level camelCase para tauri-macros 2.8.1)", () => {
  it("registra los 19 comandos corregidos en la tabla de contrato", () => {
    expect(COMANDOS_REPARADOS).toHaveLength(19);
    expect(new Set(CASOS.map((c) => c.comando))).toEqual(new Set(COMANDOS_REPARADOS));
  });

  it.each(CASOS)("$comando envía exactamente las claves camelCase esperadas por Rust", async (caso) => {
    await caso.invocar();
    const llamadas = ctrl.llamadasDe(caso.comando);
    expect(llamadas).toHaveLength(1);
    const claves = Object.keys(llamadas[0]?.args ?? {});
    expect(claves.sort()).toEqual([...caso.clavesEsperadas].sort());
    expect(claves.filter((clave) => clave.includes("_"))).toEqual([]);
  });

  it("reutiliza la clave de idempotencia solo si coincide el hash, respeta entrada.idempotency_key y limpia en logout", async () => {
    const entradaBase = {
      items: [
        {
          producto_id: 1,
          sku: "YER-1K",
          nombre: "Yerba 1kg",
          variante: "",
          unidad: "u.",
          cantidad_milli: 1000,
          precio_unit_centavos: 1000,
          costo_unit_centavos: 500,
          alicuota_iva_bps: 2100,
          nota: "",
        },
      ],
      pagos: [
        { medio_pago_codigo: "efectivo", monto_centavos: 1000, cuotas: 1, referencia: "" },
      ],
      descuento_bps: 0,
      cliente_id: null,
      abonado_centavos: 1000,
      nota: "",
      presupuesto_origen_id: null,
      clave_sesion_carrito: "caja-1",
    };

    ctrl.cuando("confirmar_venta", () => {
      throw { codigo: "VALIDACION", mensaje: "Fallo transitorio." };
    });
    await expect(confirmarVenta(entradaBase)).rejects.toMatchObject({ codigo: "VALIDACION" });
    const primera = ctrl.llamadasDe("confirmar_venta")[0]?.args;
    const clavePrimera = (primera?.entrada as { idempotency_key?: string })?.idempotency_key;
    expect(clavePrimera).toMatch(/^[0-9a-f-]{36}$/i);

    // Mismo payload tras timeout/error -> reusa exactamente la misma clave.
    await expect(confirmarVenta(entradaBase)).rejects.toMatchObject({ codigo: "VALIDACION" });
    const segunda = ctrl.llamadasDe("confirmar_venta")[1]?.args;
    const claveSegunda = (segunda?.entrada as { idempotency_key?: string })?.idempotency_key;
    expect(claveSegunda).toBe(clavePrimera);

    // Editar carrito -> genera clave nueva (nunca reusa la anterior).
    const primerItem = entradaBase.items[0];
    if (!primerItem) throw new Error("Falta item base de prueba.");
    const entradaEditada = {
      ...entradaBase,
      items: [{ ...primerItem, cantidad_milli: 2000 }],
    };
    await expect(confirmarVenta(entradaEditada)).rejects.toMatchObject({ codigo: "VALIDACION" });
    const tercera = ctrl.llamadasDe("confirmar_venta")[2]?.args;
    const claveTercera = (tercera?.entrada as { idempotency_key?: string })?.idempotency_key;
    expect(claveTercera).toMatch(/^[0-9a-f-]{36}$/i);
    expect(claveTercera).not.toBe(clavePrimera);

    // Cambiar cliente o descuento -> genera otra clave nueva.
    await expect(confirmarVenta({ ...entradaEditada, cliente_id: 7 })).rejects.toMatchObject({
      codigo: "VALIDACION",
    });
    const cuarta = ctrl.llamadasDe("confirmar_venta")[3]?.args;
    const claveCuarta = (cuarta?.entrada as { idempotency_key?: string })?.idempotency_key;
    expect(claveCuarta).not.toBe(claveTercera);

    await expect(
      confirmarVenta({ ...entradaEditada, cliente_id: 7, descuento_bps: 500 }),
    ).rejects.toMatchObject({ codigo: "VALIDACION" });
    const quinta = ctrl.llamadasDe("confirmar_venta")[4]?.args;
    const claveQuinta = (quinta?.entrada as { idempotency_key?: string })?.idempotency_key;
    expect(claveQuinta).not.toBe(claveCuarta);

    // Confirmar limpia la clave de sessionStorage.
    ctrl.cuando("confirmar_venta", () => ({ id: 101 }));
    await expect(
      confirmarVenta({ ...entradaEditada, cliente_id: 7, descuento_bps: 500 }),
    ).resolves.toEqual({ id: 101 });
    const sexta = ctrl.llamadasDe("confirmar_venta")[5]?.args;
    expect((sexta?.entrada as { idempotency_key?: string })?.idempotency_key).toBe(claveQuinta);
    expect(window.sessionStorage.getItem("mostrador_idempotencia_venta:caja-1")).toBeNull();

    // Respeta entrada.idempotency_key explícita y el argumento opcional.
    await confirmarVenta({ ...entradaBase, idempotency_key: "clave-en-entrada-999" });
    const septima = ctrl.llamadasDe("confirmar_venta")[6]?.args;
    expect((septima?.entrada as { idempotency_key?: string })?.idempotency_key).toBe(
      "clave-en-entrada-999",
    );

    await confirmarVenta(entradaBase, "clave-explicita-123");
    const octava = ctrl.llamadasDe("confirmar_venta")[7]?.args;
    expect((octava?.entrada as { idempotency_key?: string })?.idempotency_key).toBe(
      "clave-explicita-123",
    );

    // Logout: limpiarIdempotenciaVenta() borra todas las sesiones.
    window.sessionStorage.setItem(
      "mostrador_idempotencia_venta:caja-1",
      JSON.stringify({ clave: "k1", hash: "h1" }),
    );
    window.sessionStorage.setItem(
      "mostrador_idempotencia_venta:caja-2",
      JSON.stringify({ clave: "k2", hash: "h2" }),
    );
    limpiarIdempotenciaVenta();
    expect(window.sessionStorage.getItem("mostrador_idempotencia_venta:caja-1")).toBeNull();
    expect(window.sessionStorage.getItem("mostrador_idempotencia_venta:caja-2")).toBeNull();
  });
});
