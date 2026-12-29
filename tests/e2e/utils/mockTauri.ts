/**
 * Mock completo de `window.__TAURI_INTERNALS__` inyectado en Chromium vía `page.addInitScript`.
 *
 * Soporta dos escenarios:
 * - `"demo"`: comercio minorista argentino realista (todos los paneles con datos consistentes).
 * - `"worst"`: estrés `break-ui` (1.005 productos, SKU irrompible, nombres de 140 caracteres,
 *   texto árabe RTL, payload XSS `<script>alert(1)</script>`, pérdida `-$65.882.100,50`,
 *   `1 ticket`, turno de día anterior, lotes vencidos y respaldo atrasado).
 */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

const CONTRATOS_E2E = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), "fixtures/contratos.json"), "utf8"),
) as {
  alerta_ids_validas: string[];
  modos_conteo_movil: string[];
};

export type EscenarioMock = "demo" | "worst";
export type RolMock = "admin" | "cajero";
export type TemaMock = "papel" | "obsidiana" | "sistema";
export type PaletaMock = "ninguna" | "lino" | "argenpos";

export interface OpcionesMockBrowser {
  escenario?: EscenarioMock;
  rol?: RolMock;
  tema?: TemaMock;
  paleta?: PaletaMock;
  onboardingCompletado?: boolean;
  actualizacionDisponible?: boolean;
  modulosOverride?: Partial<{
    mod_variantes: boolean;
    mod_balanzas_ean13: boolean;
    mod_lotes_vencimientos: boolean;
    mod_series_garantia: boolean;
    mod_listas_precios: boolean;
    mod_combos_promos: boolean;
    mod_cuentas_corrientes: boolean;
    mod_arca_fiscal: boolean;
  }>;
}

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

// Alineado 1:1 con `src-tauri/src/db/semilla.rs`.
const PERMISOS_CAJERO = [
  "pos.sell",
  "sales.view",
  "quotes.manage",
  "prints.manage",
  "cash.open",
  "catalog.view",
  "customers.manage",
];

/** Instala el runtime simulado de Tauri v2 antes de cargar la SPA en Chromium. */
export async function instalarMockTauriEnPagina(
  page: Page,
  opciones: OpcionesMockBrowser = {},
): Promise<void> {
  const escenario = opciones.escenario ?? "demo";
  const rol = opciones.rol ?? "admin";
  const tema = opciones.tema ?? "papel";
  const paleta = opciones.paleta ?? "ninguna";
  const onboardingCompletado = opciones.onboardingCompletado ?? true;
  const actualizacionDisponible = opciones.actualizacionDisponible ?? false;
  const permisos = rol === "admin" ? PERMISOS_ADMIN : PERMISOS_CAJERO;
  const modulos = {
    rubro_activo: "almacen_fiambreria",
    mod_variantes: true,
    mod_balanzas_ean13: true,
    mod_lotes_vencimientos: true,
    mod_series_garantia: true,
    mod_listas_precios: true,
    mod_combos_promos: true,
    mod_cuentas_corrientes: true,
    mod_arca_fiscal: true,
    ...(opciones.modulosOverride ?? {}),
  };

  await page.addInitScript(
    ({
      escenario,
      rol,
      tema,
      paleta,
      onboardingCompletado,
      actualizacionDisponible,
      permisos,
      modulos,
      alertaIdsValidas,
      modosConteoValidos,
    }) => {
      // Marca detectable si alguna carga XSS intentara ejecutarse.
      (window as unknown as Record<string, unknown>).__xss_disparado = false;
      window.localStorage.setItem("mostrador_tema", tema);
      window.localStorage.setItem("mostrador_paleta", paleta);
      window.sessionStorage.setItem("mostrador_token_sesion", "tok-e2e-mock");

      const esWorst = escenario === "worst";
      const esAdmin = rol === "admin";

      const categorias = [
        { id: 1, nombre: "Bebidas", color: "#1d4ed8", orden: 1, activa: true },
        { id: 2, nombre: "Almacén", color: "#0f6e49", orden: 2, activa: true },
        { id: 3, nombre: "Fiambrería", color: "#92400e", orden: 3, activa: true },
      ];

      const unidades = [
        { id: 1, codigo: "UN", nombre: "Unidad", permite_decimales: false, paso_milli: 1000, accesos_rapidos_json: "[]", activa: true },
        { id: 2, codigo: "KG", nombre: "Kilogramo", permite_decimales: true, paso_milli: 250, accesos_rapidos_json: "[250,500,1000]", activa: true },
      ];

      const alicuotas = [
        { id: 1, codigo_arca: 5, nombre: "IVA 21%", tasa_bps: 2100, predeterminada: true, activa: true },
        { id: 2, codigo_arca: 4, nombre: "IVA 10,5%", tasa_bps: 1050, predeterminada: false, activa: true },
        { id: 3, codigo_arca: 3, nombre: "IVA 0%", tasa_bps: 0, predeterminada: false, activa: true },
      ];

      const listas = [
        { id: 1, codigo: "min", nombre: "Minorista", ajuste_bps: 0, predeterminada: true, activa: true },
        { id: 2, codigo: "may", nombre: "Mayorista", ajuste_bps: -1000, predeterminada: false, activa: true },
      ];

      const mediosPago = [
        { id: 1, codigo: "efectivo", nombre: "Efectivo", tipo: "efectivo", ajuste_bps: -500, impacta_caja_fisica: true, requiere_cliente: false, permite_cuotas: false, cuotas_csv: "1", orden: 1, activo: true },
        { id: 2, codigo: "debito", nombre: "Débito", tipo: "tarjeta", ajuste_bps: 0, impacta_caja_fisica: false, requiere_cliente: false, permite_cuotas: false, cuotas_csv: "1", orden: 2, activo: true },
        { id: 3, codigo: "qr", nombre: "QR / Transferencia", tipo: "transferencia", ajuste_bps: 0, impacta_caja_fisica: false, requiere_cliente: false, permite_cuotas: false, cuotas_csv: "1", orden: 3, activo: true },
        { id: 4, codigo: "fiado", nombre: "Cuenta Corriente", tipo: "cta_cte", ajuste_bps: 0, impacta_caja_fisica: false, requiere_cliente: true, permite_cuotas: false, cuotas_csv: "1", orden: 4, activo: true },
      ];

      const denominaciones = [
        { id: 1, valor_centavos: 2000000, etiqueta: "$20.000", orden: 1, activa: true },
        { id: 2, valor_centavos: 1000000, etiqueta: "$10.000", orden: 2, activa: true },
        { id: 3, valor_centavos: 200000, etiqueta: "$2.000", orden: 3, activa: true },
        { id: 4, valor_centavos: 100000, etiqueta: "$1.000", orden: 4, activa: true },
      ];

      const productosDemo = [
        { id: 1, sku: "YER-1K", nombre: "Yerba Mate Playadito 1kg", variante: "", marca: "Playadito", categoria_id: 2, categoria_nombre: "Almacén", unidad_id: 1, unidad_codigo: "UN", unidad: "u.", alicuota_iva_id: 1, alicuota_iva_bps: 2100, costo_centavos: esAdmin ? 310000 : null, precio_centavos: 450000, stock_milli: 24000, stock_min_milli: 5000, controla_stock: true, es_pesable: false, es_combo: false, favorito: true, activo: true, permite_decimales: false, imagen_hash: "", imagen_alt: "" },
        { id: 2, sku: "BEB-225", nombre: "Gaseosa Cola 2,25L", variante: "", marca: "Coca-Cola", categoria_id: 1, categoria_nombre: "Bebidas", unidad_id: 1, unidad_codigo: "UN", unidad: "u.", alicuota_iva_id: 1, alicuota_iva_bps: 2100, costo_centavos: esAdmin ? 200000 : null, precio_centavos: 320000, stock_milli: 3000, stock_min_milli: 6000, controla_stock: true, es_pesable: false, es_combo: false, favorito: true, activo: true, permite_decimales: false, imagen_hash: "", imagen_alt: "" },
        { id: 3, sku: "FIA-TYB", nombre: "Queso Tybo por Kg", variante: "Feteado", marca: "La Paulina", categoria_id: 3, categoria_nombre: "Fiambrería", unidad_id: 2, unidad_codigo: "KG", unidad: "kg", alicuota_iva_id: 2, alicuota_iva_bps: 1050, costo_centavos: esAdmin ? 680000 : null, precio_centavos: 980000, stock_milli: 8500, stock_min_milli: 2000, controla_stock: true, es_pesable: true, es_combo: false, favorito: true, activo: true, permite_decimales: true, imagen_hash: "", imagen_alt: "" },
        { id: 4, sku: "PAN-500", nombre: "Pan Lactal Integral 500g", variante: "", marca: "Fargo", categoria_id: 2, categoria_nombre: "Almacén", unidad_id: 1, unidad_codigo: "UN", unidad: "u.", alicuota_iva_id: 1, alicuota_iva_bps: 2100, costo_centavos: esAdmin ? 190000 : null, precio_centavos: 295000, stock_milli: 12000, stock_min_milli: 3000, controla_stock: true, es_pesable: false, es_combo: false, favorito: false, activo: true, permite_decimales: false, imagen_hash: "", imagen_alt: "" },
        { id: 5, sku: "CAF-250", nombre: "Café Molido Clásico 250g", variante: "", marca: "Cabrales", categoria_id: 2, categoria_nombre: "Almacén", unidad_id: 1, unidad_codigo: "UN", unidad: "u.", alicuota_iva_id: 1, alicuota_iva_bps: 2100, costo_centavos: esAdmin ? 410000 : null, precio_centavos: 590000, stock_milli: 0, stock_min_milli: 4000, controla_stock: true, es_pesable: false, es_combo: false, favorito: false, activo: true, permite_decimales: false, imagen_hash: "", imagen_alt: "" },
      ];

      const productosWorst = [
        {
          id: 1,
          sku: "SKU-SUPER-LARGO-IRROMPIBLE-2026-ARGENPOS-EDICION-LIMITADA-999999999",
          nombre: "Producto con nombre extremadamente extenso de prueba visual para comprobar el truncado elegante sin romper la grilla ni tapar el botón de sumar en mostrador",
          variante: "XXL Azul Noche",
          marca: "Marca Extremadamente Larga",
          categoria_id: 2,
          categoria_nombre: "Almacén",
          unidad_id: 1,
          unidad_codigo: "UN",
          unidad: "u.",
          alicuota_iva_id: 1,
          alicuota_iva_bps: 2100,
          costo_centavos: esAdmin ? 500000000 : null,
          precio_centavos: 999999999,
          stock_milli: 1000,
          stock_min_milli: 5000,
          controla_stock: true,
          es_pesable: false,
          es_combo: false,
          favorito: true,
          activo: true,
          permite_decimales: false,
          imagen_hash: "",
          imagen_alt: "",
        },
        {
          id: 2,
          sku: "RTL-001",
          nombre: "قهوة عربية فاخرة محمصة بالهيل 500 جم",
          variante: "",
          marca: "Al-Sharq",
          categoria_id: 2,
          categoria_nombre: "Almacén",
          unidad_id: 1,
          unidad_codigo: "UN",
          unidad: "u.",
          alicuota_iva_id: 1,
          alicuota_iva_bps: 2100,
          costo_centavos: esAdmin ? 120000 : null,
          precio_centavos: 240000,
          stock_milli: 0,
          stock_min_milli: 2000,
          controla_stock: true,
          es_pesable: false,
          es_combo: false,
          favorito: true,
          activo: true,
          permite_decimales: false,
          imagen_hash: "",
          imagen_alt: "",
        },
        {
          id: 3,
          sku: "XSS\" onclick=\"window.__xss_disparado=true",
          nombre: "<script>window.__xss_disparado=true</script> Alfajor Triple",
          variante: "",
          marca: "Test",
          categoria_id: 2,
          categoria_nombre: "Almacén",
          unidad_id: 1,
          unidad_codigo: "UN",
          unidad: "u.",
          alicuota_iva_id: 1,
          alicuota_iva_bps: 2100,
          costo_centavos: esAdmin ? 50000 : null,
          precio_centavos: 110000,
          stock_milli: 15000,
          stock_min_milli: 3000,
          controla_stock: true,
          es_pesable: false,
          es_combo: false,
          favorito: false,
          activo: true,
          permite_decimales: false,
          imagen_hash: "",
          imagen_alt: "",
        },
        ...Array.from({ length: 1002 }, (_, idx) => ({
          id: idx + 4,
          sku: `ART-${String(idx + 4).padStart(4, "0")}`,
          nombre: `Artículo de estrés ${idx + 4}`,
          variante: "",
          marca: "Genérica",
          categoria_id: (idx % 3) + 1,
          categoria_nombre: categorias[idx % 3].nombre,
          unidad_id: 1,
          unidad_codigo: "UN",
          unidad: "u.",
          alicuota_iva_id: 1,
          alicuota_iva_bps: 2100,
          costo_centavos: esAdmin ? 100000 + idx : null,
          precio_centavos: 180000 + idx * 100,
          stock_milli: 10000,
          stock_min_milli: 2000,
          controla_stock: true,
          es_pesable: false,
          es_combo: false,
          favorito: false,
          activo: true,
          permite_decimales: false,
          imagen_hash: "",
          imagen_alt: "",
        })),
      ];

      const productos = esWorst ? productosWorst : productosDemo;

      const perfilComercio = {
        nombre_comercio: esWorst ? "Supermercado y Distribuidora Mayorista del Sur S.R.L." : "Almacén Los Andes",
        subtitulo: "Punto de venta",
        razon_social: "Los Andes S.R.L.",
        cuit: "30-71122334-3",
        condicion_iva: "IVA Responsable Inscripto",
        ingresos_brutos: "901-123456-7",
        inicio_actividades: "01/03/2020",
        direccion: "Av. San Martín 1234, Mendoza",
        telefono: "261-555-0199",
        email: "hola@losandes.com.ar",
        contacto: "Mostrador",
        encabezado_ticket: "Comprobante interno",
        pie_ticket: "¡Gracias por tu compra!",
        politica_cambio: "Cambios dentro de los 30 días con ticket.",
        ancho_ticket: "80mm",
        moneda_simbolo: "$",
        tema: tema as string,
        ...modulos,
        formato_sku_modo: "secuencial",
        formato_sku_prefijo: "ART",
        formato_sku_separador: "-",
        formato_sku_ancho: 4,
        formato_sku_plantilla: "{CAT}-{NOM:3}-{SEQ}",
        sku_inmutable_impreso: true,
        sku_secuencia: 1006,
        redondeo_comercial_centavos: 1000,
        impresion_automatica: false,
        abrir_cajon_efectivo: false,
        copias_ticket: 1,
        copias_a4: 1,
        alerta_suba_costo_bps: 1000,
        codepage_escpos: 19,
        preferencias_json: JSON.stringify(paleta === "ninguna" ? {} : { paleta }),
        onboarding_completado: onboardingCompletado,
        publico: false,
        actualizado_en: "2026-12-28T10:00:00-03:00",
      };

      const clientes = [
        {
          id: 1,
          nombre: esWorst ? "Cliente con razón social extremadamente extensa y correo larguísimo@ejemplo-comercio-argentina.com.ar" : "Panadería San Jorge",
          documento: "30-70123456-7",
          condicion_iva: "responsable_inscripto",
          telefono: "261-555-0111",
          email: esWorst ? "direccion.administracion.contable@distribuidora-muy-larga-argentina.com.ar" : "pagos@sanjorge.com.ar",
          direccion: "Calle Mitre 450",
          nota: "",
          saldo_centavos: esWorst ? 12500000 : 450000,
          limite_centavos: 50000000,
          activo: true,
          anonimizado: false,
        },
        {
          id: 2,
          nombre: "María Gómez",
          documento: "27-33445566-8",
          condicion_iva: "consumidor_final",
          telefono: "261-555-0144",
          email: "maria@correo.com",
          direccion: "Belgrano 820",
          nota: "",
          saldo_centavos: -150000,
          limite_centavos: 20000000,
          activo: true,
          anonimizado: false,
        },
      ];

      const ventas = [
        {
          id: 101,
          fecha: "2026-12-28 09:40",
          turno_id: 1,
          vendedor_nombre: esAdmin ? "Mateo Admin" : "Lucía Cajera",
          cliente_nombre: "Consumidor Final",
          medios_resumen: "Efectivo",
          total_centavos: esWorst ? 999999999 : 770000,
          ganancia_centavos: esAdmin ? (esWorst ? -6588210050 : 260000) : null,
          devuelto_centavos: 0,
          anulada: false,
        },
      ];

      const presupuestos = [
        {
          resumen: {
            id: 1,
            fecha: "2026-12-28 10:15:00",
            valido_dias: 7,
            dias_restantes: 7,
            vencido: false,
            vendedor_nombre: esAdmin ? "Mateo Admin" : "Lucía Cajera",
            cliente_nombre: "Panadería San Jorge",
            total_centavos: 2251500,
            estado: "abierto",
            venta_id_convertida: null,
            nota: "Sujeto a disponibilidad de stock.",
          },
          cliente_id: 1,
          cliente_condicion_iva: "responsable_inscripto",
          cliente_documento: "30-70123456-7",
          cliente_direccion: "Calle Mitre 450",
          subtotal_centavos: 2370000,
          descuento_bps: 500,
          descuento_centavos: 118500,
          items: [
            {
              producto_id: 1,
              sku: "YER-1K",
              nombre: "Yerba Mate Playadito 1kg",
              variante: "",
              unidad: "u.",
              cantidad_milli: 2000,
              precio_unit_centavos: 450000,
              costo_unit_centavos: esAdmin ? 310000 : null,
              alicuota_iva_bps: 2100,
              total_linea_centavos: 900000,
            },
            {
              producto_id: 3,
              sku: "FIA-TYB",
              nombre: "Queso Tybo por Kg",
              variante: "Feteado",
              unidad: "kg",
              cantidad_milli: 1500,
              precio_unit_centavos: 980000,
              costo_unit_centavos: esAdmin ? 680000 : null,
              alicuota_iva_bps: 1050,
              total_linea_centavos: 1470000,
            },
          ],
        },
        {
          resumen: {
            id: 2,
            fecha: "2026-12-18 11:00:00",
            valido_dias: 7,
            dias_restantes: -3,
            vencido: true,
            vendedor_nombre: "Lucía Cajera",
            cliente_nombre: "María Gómez",
            total_centavos: 320000,
            estado: "abierto",
            venta_id_convertida: null,
            nota: "",
          },
          cliente_id: 2,
          cliente_condicion_iva: "consumidor_final",
          cliente_documento: "27-33445566-8",
          cliente_direccion: "Belgrano 820",
          subtotal_centavos: 320000,
          descuento_bps: 0,
          descuento_centavos: 0,
          items: [
            {
              producto_id: 2,
              sku: "BEB-225",
              nombre: "Gaseosa Cola 2,25L",
              variante: "",
              unidad: "u.",
              cantidad_milli: 1000,
              precio_unit_centavos: 320000,
              costo_unit_centavos: esAdmin ? 200000 : null,
              alicuota_iva_bps: 2100,
              total_linea_centavos: 320000,
            },
          ],
        },
        {
          resumen: {
            id: 3,
            fecha: "2026-12-20 16:30:00",
            valido_dias: 7,
            dias_restantes: null,
            vencido: false,
            vendedor_nombre: "Mateo Admin",
            cliente_nombre: "Consumidor Final",
            total_centavos: 295000,
            estado: "cerrado",
            venta_id_convertida: null,
            nota: "Cliente desistió.",
          },
          cliente_id: null,
          cliente_condicion_iva: "consumidor_final",
          cliente_documento: "",
          cliente_direccion: "",
          subtotal_centavos: 295000,
          descuento_bps: 0,
          descuento_centavos: 0,
          items: [
            {
              producto_id: 4,
              sku: "PAN-500",
              nombre: "Pan Lactal Integral 500g",
              variante: "",
              unidad: "u.",
              cantidad_milli: 1000,
              precio_unit_centavos: 295000,
              costo_unit_centavos: esAdmin ? 190000 : null,
              alicuota_iva_bps: 2100,
              total_linea_centavos: 295000,
            },
          ],
        },
        {
          resumen: {
            id: 4,
            fecha: "2026-12-27 09:00:00",
            valido_dias: 7,
            dias_restantes: null,
            vencido: false,
            vendedor_nombre: "Mateo Admin",
            cliente_nombre: "Panadería San Jorge",
            total_centavos: 450000,
            estado: "convertido",
            venta_id_convertida: 101,
            nota: "",
          },
          cliente_id: 1,
          cliente_condicion_iva: "responsable_inscripto",
          cliente_documento: "30-70123456-7",
          cliente_direccion: "Calle Mitre 450",
          subtotal_centavos: 450000,
          descuento_bps: 0,
          descuento_centavos: 0,
          items: [
            {
              producto_id: 1,
              sku: "YER-1K",
              nombre: "Yerba Mate Playadito 1kg",
              variante: "",
              unidad: "u.",
              cantidad_milli: 1000,
              precio_unit_centavos: 450000,
              costo_unit_centavos: esAdmin ? 310000 : null,
              alicuota_iva_bps: 2100,
              total_linea_centavos: 450000,
            },
          ],
        },
      ];

      const turnoActivo = {
        id: 1,
        caja_id: 1,
        usuario_nombre: esAdmin ? "Mateo Admin" : "Lucía Cajera",
        abierto_en: esWorst ? "2026-12-27 08:30" : "2026-12-28 08:30",
        cerrado_en: null,
        fondo_inicial_centavos: 5000000,
        esperado_centavos: esAdmin ? 5770000 : null,
        contado_centavos: 0,
        diferencia_centavos: null,
        arqueo_denominaciones_json: "{}",
        nota_apertura: "Turno mañana",
        nota_cierre: "",
        abierto: true,
        es_turno_dia_anterior: esWorst,
        totales: {
          cantidad_ventas: 1,
          cantidad_anuladas: 0,
          por_medio: [
            { medio_codigo: "efectivo", medio_nombre: "Efectivo", impacta_caja_fisica: true, monto_centavos: esAdmin ? 770000 : null, cantidad_pagos: esAdmin ? 1 : null },
          ],
          ventas_efectivo_centavos: esAdmin ? 770000 : null,
          ingresos_centavos: esAdmin ? 0 : null,
          cobros_fiado_centavos: esAdmin ? 0 : null,
          egresos_centavos: esAdmin ? 0 : null,
          devoluciones_efectivo_centavos: esAdmin ? 0 : null,
          esperado_visible_centavos: esAdmin ? 5770000 : null,
        },
        movimientos: [],
      };

      const reportePnl = {
        desde: "2026-12-01",
        hasta: "2026-12-28",
        cantidad_ventas: 1,
        ventas_brutas_centavos: esWorst ? 150000000 : 12500000,
        devoluciones_centavos: esWorst ? 5000000 : 250000,
        ventas_netas_centavos: esWorst ? 145000000 : 12250000,
        ticket_promedio_centavos: esWorst ? 145000000 : 12250000,
        cmv_bruto_centavos: esWorst ? 6788210050 : 8100000,
        cmv_devuelto_centavos: esWorst ? 50000000 : 200000,
        cmv_neto_centavos: esWorst ? 6738210050 : 7900000,
        utilidad_bruta_centavos: esWorst ? -6593210050 : 4350000,
        gastos_operativos_centavos: esWorst ? 1200000 : 650000,
        resultado_neto_centavos: esWorst ? -6588210050 : 3700000,
        margen_bruto_bps: esWorst ? -4547 : 3551,
        margen_neto_bps: esWorst ? -4543 : 3020,
        inventario_costo_centavos: 18500000,
        inventario_venta_centavos: 29400000,
        medios_pago: [
          { medio_pago_codigo: "efectivo", cantidad_pagos: 1, total_centavos: 770000 },
          { medio_pago_codigo: "qr", cantidad_pagos: 0, total_centavos: 0 },
        ],
        ranking_abc: [
          { sku: "YER-1K", nombre: "Yerba Mate Playadito 1kg", cantidad_milli: 10000, facturacion_centavos: 4500000, participacion_bps: 7200, clase_abc: "A" },
          { sku: "BEB-225", nombre: "Gaseosa Cola 2,25L", cantidad_milli: 5000, facturacion_centavos: 1600000, participacion_bps: 2800, clase_abc: "B" },
        ],
        alertas_stock: [
          { producto_id: 2, sku: "BEB-225", nombre: "Gaseosa Cola 2,25L", stock_milli: 3000, stock_min_milli: 6000 },
          { producto_id: 5, sku: "CAF-250", nombre: "Café Molido Clásico 250g", stock_milli: 0, stock_min_milli: 4000 },
        ],
        alertas_vencimiento: [
          { sku: "FIA-TYB", nombre: "Queso Tybo por Kg", lote: "LT-2026-12", vence_el: "2027-01-05", cantidad_milli: 4000 },
        ],
      };

      let carritoActivo = {
        lineas: [
          {
            producto_id: 1,
            sku: "YER-1K",
            nombre: "Yerba Mate Playadito 1kg",
            variante: "",
            unidad: "u.",
            cantidad_milli: 1000,
            precio_unit_centavos: 450000,
            costo_unit_centavos: esAdmin ? 310000 : null,
            alicuota_iva_bps: 2100,
            nota: "",
          },
        ],
        cliente_id: null,
        descuento_bps: 0,
        nota: "",
        presupuesto_origen_id: null,
      };

      let configEscanerHid = {
        prefijo: "",
        sufijo: "",
        terminador: "enter",
        tolerancia_ms: 45,
        usar_mapa_us: false,
        sonido_habilitado: true,
        calibrado: false,
      };

      const comandoFirewallEscaner =
        'New-NetFirewallRule -DisplayName "Mostrador Escáner Móvil" -Direction Inbound -Protocol TCP -LocalPort 48731,48732 -Action Allow -Profile Private';

      let conteosMoviles = [
        {
          id: 1,
          idempotency_key: "scan-e2e-001",
          codigo: "7790895000997",
          producto_id: 1,
          sku: "YER-1K",
          nombre_producto: "Yerba Mate Playadito 1kg",
          cantidad_milli: 2000,
          dispositivo_nombre: "Celular depósito",
          estado: "pendiente",
          creado_en: "2026-12-28T11:20:00-03:00",
          stock_actual_milli: 24000,
          controla_stock: true,
          tiene_lotes_o_series: false,
        },
      ];

      let estadoEscanerMovil = {
        activo: false,
        ip_lan: "192.168.1.50",
        interfaces_disponibles: [{ nombre: "Wi-Fi", ip: "192.168.1.50" }],
        puerto_https: 48731,
        puerto_http_fallback: 48732,
        url_https: null as string | null,
        url_http_fallback: null as string | null,
        url_cert_crt: null as string | null,
        url_cert_ios: null as string | null,
        qr_https: null as { size: number; rects: Array<{ x: number; y: number; w: number; h: number }> } | null,
        qr_http_fallback: null as { size: number; rects: Array<{ x: number; y: number; w: number; h: number }> } | null,
        modo: "pos_venta",
        expira_en: null as string | null,
        dispositivos: [] as Array<{
          id: string;
          nombre: string;
          ip: string;
          estado: string;
          codigo_sas: string;
          conectado: boolean;
          lecturas: number;
          ultima_actividad: string;
        }>,
        conteos_pendientes: conteosMoviles.filter((c) => c.estado === "pendiente").length,
        comando_firewall: comandoFirewallEscaner,
      };

      const qrDemoEscaner = {
        size: 21,
        rects: [
          { x: 0, y: 0, w: 7, h: 1 },
          { x: 0, y: 6, w: 7, h: 1 },
          { x: 14, y: 0, w: 7, h: 1 },
          { x: 2, y: 2, w: 3, h: 3 },
        ],
      };

      let alertasDescartadas: Array<{
        id: string;
        clave_entidad: string;
        descartada_en: string;
        reaparecer_en: string | null;
        motivo: string | null;
      }> = [];

      const dispatch = (cmd: string, args: Record<string, unknown> = {}) => {
        switch (cmd) {
          case "obtener_sesion_actual":
            return {
              usuario_id: esAdmin ? 1 : 2,
              usuario_nombre: esAdmin ? "Mateo Admin" : "Lucía Cajera",
              rol_codigo: rol,
              rol_nombre: esAdmin ? "Administrador" : "Cajero",
              permisos,
              seguridad_activa: true,
            };
          case "obtener_estado_sistema":
            return {
              version_app: "0.7.0",
              version_esquema: 17,
              ruta_bd: esAdmin ? "C:\\Users\\Demo\\AppData\\Local\\Mostrador\\Mostrador\\data\\mostrador.db" : null,
              modo_journal: "wal",
              integridad_ok: true,
              en_vista_previa: false,
              total_productos: productos.length,
              total_categorias: categorias.length,
              total_clientes: clientes.length,
              total_ventas: ventas.length,
              total_medios_pago: mediosPago.length,
              total_alicuotas_iva: alicuotas.length,
              modulos,
            };
          case "obtener_perfil_comercio":
            return perfilComercio;
          case "guardar_perfil_comercio":
            Object.assign(perfilComercio, (args.perfil as Record<string, unknown>) ?? {});
            return perfilComercio;
          case "actualizar_modulos_rubro":
            Object.assign(modulos, (args.modulos as Record<string, unknown>) ?? {});
            return modulos;
          case "obtener_preset_rubro":
            return modulos;
          case "guardar_preferencias_ui": {
            const fusionarProfundo = (
              base: Record<string, unknown>,
              parche: Record<string, unknown>,
            ): Record<string, unknown> => {
              const salida: Record<string, unknown> = { ...base };
              for (const [k, v] of Object.entries(parche)) {
                const prev = salida[k];
                if (
                  v &&
                  typeof v === "object" &&
                  !Array.isArray(v) &&
                  prev &&
                  typeof prev === "object" &&
                  !Array.isArray(prev)
                ) {
                  salida[k] = fusionarProfundo(
                    prev as Record<string, unknown>,
                    v as Record<string, unknown>,
                  );
                } else {
                  salida[k] = v;
                }
              }
              return salida;
            };
            let actuales: Record<string, unknown> = {};
            try {
              actuales = JSON.parse(perfilComercio.preferencias_json || "{}") as Record<string, unknown>;
            } catch {
              actuales = {};
            }
            const prefs = args.preferencias as Record<string, unknown> | null | undefined;
            if (prefs && typeof prefs === "object" && !Array.isArray(prefs)) {
              actuales = fusionarProfundo(actuales, prefs);
            }
            if (typeof args.paleta === "string" && args.paleta) {
              actuales.paleta = args.paleta;
            }
            if (typeof args.tema === "string" && args.tema) {
              actuales.tema = args.tema;
              perfilComercio.tema = args.tema;
            }
            perfilComercio.preferencias_json = JSON.stringify(actuales);
            return perfilComercio;
          }
          case "obtener_alertas_operativas": {
            const descAgregadas = new Set(
              alertasDescartadas.filter((d) => !d.clave_entidad).map((d) => d.id),
            );
            return {
              turno_dia_anterior: esWorst && !descAgregadas.has("turno_dia_anterior"),
              turno_abierto_desde: turnoActivo.abierto_en,
              productos_stock_bajo: descAgregadas.has("productos_stock_bajo") ? 0 : 2,
              productos_sin_stock: descAgregadas.has("productos_sin_stock") ? 0 : 1,
              lotes_por_vencer_30d: descAgregadas.has("lotes_por_vencer_30d") ? 0 : 1,
              lotes_vencidos: esWorst && !descAgregadas.has("lotes_vencidos") ? 1 : 0,
              respaldo_atrasado_horas:
                esWorst && !descAgregadas.has("respaldo_atrasado_horas") ? 48 : null,
              comprobantes_arca_error:
                esWorst && !descAgregadas.has("comprobantes_arca_error") ? 2 : 0,
              cert_arca_vence_dias:
                esWorst && !descAgregadas.has("cert_arca_vence_dias") ? 12 : null,
              turnos_abiertos_duplicados: 0,
              descartadas: alertasDescartadas,
            };
          }
          case "descartar_alerta": {
            const id = String(args.id ?? "");
            const clave = String(args.claveEntidad ?? "");
            if (!alertaIdsValidas.includes(id)) {
              throw {
                codigo: "VALIDACION",
                mensaje: `Identificador de alerta inválido: '${id}'.`,
              };
            }
            const criticas = new Set([
              "cert_arca_vence_dias",
              "comprobantes_arca_error",
              "respaldo_atrasado_horas",
              "turno_dia_anterior",
            ]);
            const puedeCritica =
              permisos.includes("config.manage") || permisos.includes("reports.view");
            if (criticas.has(id) && !puedeCritica) {
              throw {
                codigo: "PERMISO_DENEGADO",
                mensaje: "Permiso denegado para descartar esta alerta crítica.",
              };
            }
            alertasDescartadas = [
              ...alertasDescartadas.filter((d) => !(d.id === id && d.clave_entidad === clave)),
              {
                id,
                clave_entidad: clave,
                descartada_en: new Date().toISOString(),
                reaparecer_en: null,
                motivo: typeof args.motivo === "string" ? args.motivo : null,
              },
            ];
            return undefined;
          }
          case "restaurar_alertas_descartadas": {
            const id = typeof args.id === "string" && args.id ? args.id : null;
            const clave = typeof args.claveEntidad === "string" ? args.claveEntidad : "";
            const criticas = new Set([
              "cert_arca_vence_dias",
              "comprobantes_arca_error",
              "respaldo_atrasado_horas",
              "turno_dia_anterior",
            ]);
            const puedeCritica =
              permisos.includes("config.manage") || permisos.includes("reports.view");
            if (id) {
              if (!alertaIdsValidas.includes(id)) {
                throw {
                  codigo: "VALIDACION",
                  mensaje: `Identificador de alerta inválido: '${id}'.`,
                };
              }
              if (criticas.has(id) && !puedeCritica) {
                throw {
                  codigo: "PERMISO_DENEGADO",
                  mensaje: "Permiso denegado para restaurar esta alerta crítica.",
                };
              }
              const antes = alertasDescartadas.length;
              alertasDescartadas = alertasDescartadas.filter(
                (d) => !(d.id === id && d.clave_entidad === clave),
              );
              return antes - alertasDescartadas.length;
            }
            const antes = alertasDescartadas.length;
            alertasDescartadas = alertasDescartadas.filter(
              (d) => criticas.has(d.id) && !puedeCritica,
            );
            return antes - alertasDescartadas.length;
          }
          case "registrar_error_front":
            return undefined;
          case "buscar_rapido_global": {
            const q = String(args.q ?? "").toLowerCase();
            return {
              productos: productos.filter((p) => !q || p.nombre.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)).slice(0, 6),
              clientes: clientes.filter((c) => !q || c.nombre.toLowerCase().includes(q)).slice(0, 4),
              ventas: ventas.slice(0, 3),
              presupuestos: [],
            };
          }
          case "listar_categorias": return categorias;
          case "listar_unidades": return unidades;
          case "listar_alicuotas_iva": return alicuotas;
          case "listar_listas_precios": return listas;
          case "listar_promociones": return [];
          case "listar_medios_pago": return mediosPago;
          case "listar_denominaciones_efectivo": return denominaciones;
          case "listar_productos_pos": {
            const q = String(args.busqueda ?? "").toLowerCase();
            const catId = args.categoriaId != null ? Number(args.categoriaId) : null;
            const ocultarSinStock = Boolean(args.ocultarSinStock);
            const limite = Number(args.limite ?? 200);
            const filtrados = productos.filter((p) => {
              if (q && !p.nombre.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) {
                return false;
              }
              if (catId != null && p.categoria_id !== catId) return false;
              if (ocultarSinStock && p.controla_stock && !p.es_combo && p.stock_milli <= 0) {
                return false;
              }
              return true;
            });
            return filtrados.slice(0, limite).map((p) => ({
              ...p,
              permitir_stock_negativo: false,
            }));
          }
          case "listar_productos_catalogo": {
            const q = String(args.busqueda ?? "").toLowerCase();
            const filtrados = productos.filter((p) => !q || p.nombre.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
            const limite = Number(args.limite ?? 2000);
            const offset = Number(args.offset ?? 0);
            return {
              items: filtrados.slice(offset, offset + limite),
              total: filtrados.length,
              offset,
              limite,
            };
          }
          case "obtener_producto_detalle": {
            const prod = productos.find((p) => p.id === Number(args.productoId ?? args.id)) ?? productos[0];
            return {
              producto: prod,
              codigos: [{ id: 1, codigo: "7790895000997", es_principal: true, cantidad_bulto_milli: 1000 }],
              variantes: [],
              lotes: [],
              combo_componentes: [],
            };
          }
          case "listar_kardex": return [];
          case "listar_historial_precios": return [];
          case "obtener_config_balanza":
            return { habilitada: true, prefijo_peso: "20", prefijo_precio: "21", largo_codigo: 5, largo_valor: 5, decimales_peso: 3, decimales_precio: 2 };
          case "listar_proveedores":
            return [{ id: 1, nombre: "Distribuidora Cuyo", cuit: "30-71234567-8", telefono: "261-555-0188", email: "ventas@cuyo.com.ar", direccion: "Ruta 40 km 12", nota: "", saldo_centavos: 1200000, activo: true }];
          case "listar_compras": return [];
          case "listar_movimientos_proveedor": return [];
          case "obtener_carrito_y_esperas":
            return { activo: carritoActivo, esperas: [] };
          case "guardar_carrito_activo":
            carritoActivo = (args.carrito as typeof carritoActivo) ?? carritoActivo;
            return undefined;
          case "listar_ventas": return ventas;
          case "obtener_venta_detalle":
            return {
              id: 101,
              fecha: "2026-12-28 09:40",
              turno_id: 1,
              vendedor_nombre: "Mateo Admin",
              cliente_id: null,
              cliente_nombre: "Consumidor Final",
              subtotal_centavos: 770000,
              descuento_bps: 0,
              descuento_centavos: 0,
              ajuste_pago_etiqueta: "",
              ajuste_pago_centavos: 0,
              redondeo_centavos: 0,
              iva_centavos: 133636,
              total_centavos: 770000,
              costo_total_centavos: esAdmin ? 510000 : null,
              abonado_centavos: 1000000,
              vuelto_centavos: 230000,
              ya_devuelto_centavos: 0,
              nota: "",
              anulada: false,
              anulada_en: null,
              advertencia_impresion: null,
              items: [
                { id: 1, producto_id: 1, sku: "YER-1K", nombre: "Yerba Mate Playadito 1kg", variante: "", unidad: "u.", cantidad_milli: 1000, devuelto_milli: 0, precio_unit_centavos: 450000, costo_unit_centavos: esAdmin ? 310000 : null, alicuota_iva_bps: 2100, total_linea_centavos: 450000, nota: "" },
              ],
              pagos: [{ id: 1, medio_pago_codigo: "efectivo", medio_pago_nombre: "Efectivo", monto_centavos: 770000, cuotas: 1, referencia: "" }],
            };
          case "listar_devoluciones": return [];
          case "obtener_turno_activo": return turnoActivo;
          case "listar_turnos": return [turnoActivo];
          case "listar_clientes": return clientes;
          case "obtener_libro_cliente": return { cliente: clientes[0], movimientos: [] };
          case "listar_presupuestos": {
            const est = String(args.estado ?? "").trim().toLowerCase();
            return presupuestos
              .map((p) => p.resumen)
              .filter((r) => {
                if (est === "abiertos") return r.estado === "abierto" && !r.vencido;
                if (est === "vencidos") return r.vencido;
                if (est === "cerrados") return r.estado === "cerrado";
                if (est === "convertidos") return r.estado === "convertido";
                return true;
              });
          }
          case "obtener_presupuesto": {
            const id = Number(args.id ?? args.presupuestoId ?? 0);
            return presupuestos.find((p) => p.resumen.id === id) ?? null;
          }
          case "generar_reporte_pnl": return reportePnl;
          case "obtener_config_respaldo":
            return { automatico_habilitado: true, frecuencia_horas: 24, retencion_maxima: 15, comprimir_gzip: true, incluir_imagenes: true, respaldar_al_cerrar_turno: true, ultimo_respaldo_en: esWorst ? "2026-12-26T10:00:00-03:00" : "2026-12-28T09:00:00-03:00" };
          case "listar_respaldos":
            return [{ nombre: "mostrador_20261228_090000_120.sqlite.gz", ruta: "C:\\Respaldos\\mostrador.sqlite.gz", tamano_bytes: 524288, creado_en: "2026-12-28T09:00:00-03:00" }];
          case "obtener_config_impresora":
            return { tipo_conexion: "navegador", ancho_mm: 80, host_tcp: "", puerto_tcp: 9100, nombre_spooler: "", abrir_cajon_efectivo: false, cortar_papel: true, copias: 1, codepage_escpos: 19 };
          case "listar_impresoras_sistema":
            return [{ nombre: "Térmica 80mm USB", puerto: "USB001", driver: "Generic / Text Only", predeterminada: true, compartida: false, estado: "lista" }];
          case "generar_etiqueta_geometria":
            return {
              formato: String(args.formato ?? "ean13"),
              codigo_mostrado: "7790895000997",
              width: 120,
              height: 60,
              bars: [
                { x: 10, y: 6, width: 2, height: 38 },
                { x: 14, y: 6, width: 4, height: 38 },
                { x: 22, y: 6, width: 2, height: 38 },
              ],
              text: "7790895000997",
              text_x: 60,
              text_y: 54,
              font_size: 10,
              aria_label: "Código de barras 7790895000997",
            };
          case "obtener_config_arca":
            return {
              habilitado: false,
              ambiente: "homologacion",
              cuit_emisor: "",
              razon_social: "Los Andes S.R.L.",
              punto_venta: 1,
              condicion_iva: "responsable_inscripto",
              inicio_actividades: "2020-03-01",
              certificado_cargado: false,
              clave_cargada: false,
              emitir_nc_automatica: true,
              emision_automatica: false,
              cert_vencimiento: esWorst ? "2027-01-09" : "",
              cert_subject: esWorst ? "CN=Los Andes S.R.L., SERIALNUMBER=CUIT 30711223349" : "",
            };
          case "listar_cola_arca":
            return [
              {
                id: 1,
                venta_id: 101,
                devolucion_id: null,
                tipo_comprobante: 6,
                punto_venta: 1,
                numero_comprobante: esWorst ? null : 42,
                estado: esWorst ? "error" : "emitido",
                cae: esWorst ? "" : "74123456789012",
                cae_vencimiento: esWorst ? "" : "20270107",
                qr_payload: esWorst ? "" : "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjF9",
                error_ultimo: esWorst ? "Error simulado de conexión en homologación." : "",
                intentos: esWorst ? 3 : 1,
                creado_en: "2026-12-28 09:40",
                proximo_reintento_en: esWorst ? "2026-12-28 10:40" : null,
                condicion_iva_receptor_id: 5,
                doc_tipo: 99,
                doc_nro: "0",
                cbte_asoc_tipo: null,
                cbte_asoc_pto_vta: null,
                cbte_asoc_nro: null,
                observaciones_json: "[]",
                qr_geometria: esWorst
                  ? null
                  : {
                      size: 21,
                      rects: [
                        { x: 0, y: 0, w: 7, h: 1 },
                        { x: 0, y: 6, w: 7, h: 1 },
                        { x: 14, y: 0, w: 7, h: 1 },
                        { x: 2, y: 2, w: 3, h: 3 },
                      ],
                    },
              },
            ];
          case "reintentar_item_arca":
            return {
              id: Number(args.id ?? 1),
              venta_id: 101,
              devolucion_id: null,
              tipo_comprobante: 6,
              punto_venta: 1,
              numero_comprobante: null,
              estado: "pendiente",
              cae: "",
              cae_vencimiento: "",
              qr_payload: "",
              error_ultimo: "",
              intentos: 1,
              creado_en: "2026-12-28 09:40",
              proximo_reintento_en: null,
              condicion_iva_receptor_id: 5,
              doc_tipo: 99,
              doc_nro: "0",
              cbte_asoc_tipo: null,
              cbte_asoc_pto_vta: null,
              cbte_asoc_nro: null,
              observaciones_json: "[]",
              qr_geometria: null,
            };
          case "obtener_config_cobro_digital":
            return {
              qr_habilitado: true,
              proveedor: "transferencia_3_0",
              alias_cbu: "almacen.andes.mp",
              nombre_comercio_qr: "Almacén Los Andes",
              ciudad_qr: "Mendoza",
              mp_habilitado: false,
              mp_pos_external_id: "",
              mp_user_id: "",
              cuit_comercio: "30-71122334-3",
              cbu_cvu: "0000003100012345678902",
              mcc: "5411",
              mp_point_device_id: "",
              mp_sandbox: true,
              mp_token_configurado: false,
            };
          case "guardar_token_mercadopago":
            return {
              qr_habilitado: true,
              proveedor: "mercadopago_qr",
              alias_cbu: "almacen.andes.mp",
              nombre_comercio_qr: "Almacén Los Andes",
              ciudad_qr: "Mendoza",
              mp_habilitado: true,
              mp_pos_external_id: "CAJA01",
              mp_user_id: "12345678",
              cuit_comercio: "30-71122334-3",
              cbu_cvu: "0000003100012345678902",
              mcc: "5411",
              mp_point_device_id: "",
              mp_sandbox: true,
              mp_token_configurado: true,
            };
          case "eliminar_token_mercadopago":
            return {
              qr_habilitado: true,
              proveedor: "transferencia_3_0",
              alias_cbu: "almacen.andes.mp",
              nombre_comercio_qr: "Almacén Los Andes",
              ciudad_qr: "Mendoza",
              mp_habilitado: false,
              mp_pos_external_id: "",
              mp_user_id: "",
              cuit_comercio: "30-71122334-3",
              cbu_cvu: "0000003100012345678902",
              mcc: "5411",
              mp_point_device_id: "",
              mp_sandbox: true,
              mp_token_configurado: false,
            };
          case "generar_qr_cobro":
            return {
              payload: "0002010102125204541153030325802AR5917ALMACEN LOS ANDES6007MENDOZA6304ABCD",
              qr_geometria: {
                size: 21,
                rects: [
                  { x: 0, y: 0, w: 7, h: 1 },
                  { x: 0, y: 6, w: 7, h: 1 },
                  { x: 14, y: 0, w: 7, h: 1 },
                  { x: 2, y: 2, w: 3, h: 3 },
                ],
              },
            };
          case "listar_cobros_digitales":
            return [];
          case "crear_orden_mercadopago_qr":
          case "crear_intencion_mercadopago_point":
          case "consultar_estado_cobro_digital":
          case "cancelar_cobro_digital":
            return {
              id: Number(args.cobroId ?? 1),
              proveedor: cmd === "crear_intencion_mercadopago_point" ? "mercadopago_point" : "mercadopago_qr",
              external_reference: String(args.referencia ?? "MOSTRADOR-E2E-1"),
              order_id: "ORD-E2E-1",
              venta_id: args.ventaId ? Number(args.ventaId) : null,
              monto_centavos: Number(args.montoCentavos ?? 450000),
              estado: cmd === "cancelar_cobro_digital" ? "cancelado" : "pendiente",
              qr_payload: "0002010102125204541153030325802AR6304ABCD",
              qr_geometria: {
                size: 21,
                rects: [
                  { x: 0, y: 0, w: 7, h: 1 },
                  { x: 14, y: 0, w: 7, h: 1 },
                  { x: 2, y: 2, w: 3, h: 3 },
                ],
              },
              intentos: 1,
              ultimo_error: "",
              expira_en: "2026-12-28T11:30:00-03:00",
              creado_en: "2026-12-28T11:00:00-03:00",
              actualizado_en: "2026-12-28T11:00:00-03:00",
            };
          case "obtener_config_seguridad":
            return { seguridad_activa: true, sesion_ttl_min: 480, max_intentos_login: 5, bloqueo_login_min: 5 };
          case "listar_catalogo_permisos":
            return PERMISOS_ADMIN.map((codigo) => ({ codigo, grupo: "General", nombre: codigo, descripcion: codigo }));
          case "listar_usuarios_login":
            return [{ id: 1, nombre: "Mateo Admin" }, { id: 2, nombre: "Lucía Cajera" }];
          case "listar_usuarios":
            return [{ id: 1, nombre: "Mateo Admin", rol_id: 1, rol_codigo: "admin", rol_nombre: "Administrador", tiene_pin: true, activo: true, creado_en: "2026-12-01" }];
          case "listar_roles":
            return [{ id: 1, codigo: "admin", nombre: "Administrador", descripcion: "Acceso total", sistema: true, permisos: PERMISOS_ADMIN, usuarios_asignados: 1 }];
          case "listar_auditoria":
            return [];
          case "listar_series_producto":
            return [];
          case "obtener_config_escaner_hid":
            return configEscanerHid;
          case "guardar_config_escaner_hid":
            configEscanerHid = {
              ...configEscanerHid,
              ...((args.cfg as Record<string, unknown>) ?? {}),
            };
            return configEscanerHid;
          case "obtener_estado_escaner_movil":
            return {
              ...estadoEscanerMovil,
              conteos_pendientes: conteosMoviles.filter((c) => c.estado === "pendiente").length,
            };
          case "iniciar_servidor_escaner_movil": {
            const ip = String(args.ipLan ?? estadoEscanerMovil.ip_lan ?? "192.168.1.50");
            const modo = String(args.modo ?? "pos_venta");
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              activo: true,
              ip_lan: ip,
              modo,
              url_https: `https://${ip}:48731/#tok-e2e-escaner`,
              url_http_fallback: `http://${ip}:48732/#tok-e2e-escaner`,
              url_cert_crt: `http://${ip}:48732/cert.crt`,
              url_cert_ios: `http://${ip}:48732/mostrador-ca.mobileconfig`,
              qr_https: qrDemoEscaner,
              qr_http_fallback: qrDemoEscaner,
              expira_en: "2026-12-28T19:00:00-03:00",
              dispositivos: [
                {
                  id: "disp-e2e-1",
                  nombre: "Celular mostrador",
                  ip: "192.168.1.88",
                  estado: "pendiente",
                  codigo_sas: "4821",
                  conectado: true,
                  lecturas: 0,
                  ultima_actividad: "2026-12-28T15:00:00-03:00",
                },
              ],
              conteos_pendientes: conteosMoviles.filter((c) => c.estado === "pendiente").length,
            };
            return estadoEscanerMovil;
          }
          case "detener_servidor_escaner_movil":
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              activo: false,
              url_https: null,
              url_http_fallback: null,
              url_cert_crt: null,
              url_cert_ios: null,
              qr_https: null,
              qr_http_fallback: null,
              expira_en: null,
              dispositivos: [],
            };
            return estadoEscanerMovil;
          case "cambiar_modo_escaner_movil":
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              modo: String(args.modo ?? estadoEscanerMovil.modo),
            };
            return estadoEscanerMovil;
          case "aprobar_dispositivo_escaner": {
            const dispId = String(args.dispositivoId ?? "");
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              dispositivos: estadoEscanerMovil.dispositivos.map((d) =>
                d.id === dispId ? { ...d, estado: "aprobado" } : d,
              ),
            };
            return estadoEscanerMovil;
          }
          case "revocar_dispositivo_escaner": {
            const dispId = String(args.dispositivoId ?? "");
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              dispositivos: estadoEscanerMovil.dispositivos.filter((d) => d.id !== dispId),
            };
            return estadoEscanerMovil;
          }
          case "listar_conteos_moviles": {
            const soloPend = Boolean(args.soloPendientes);
            return soloPend
              ? conteosMoviles.filter((c) => c.estado === "pendiente")
              : conteosMoviles;
          }
          case "aplicar_conteo_movil": {
            const modoConteo = String(args.modoConteo ?? "sumar");
            if (!modosConteoValidos.includes(modoConteo)) {
              throw {
                codigo: "VALIDACION",
                mensaje: `Modo de conteo inválido: '${modoConteo}'.`,
              };
            }
            const ids = Array.isArray(args.ids) ? args.ids.map(Number) : [];
            let aplicados = 0;
            let omitidos = 0;
            let omitidosSinControl = 0;
            conteosMoviles = conteosMoviles.map((c) => {
              if (!ids.includes(c.id) || c.estado !== "pendiente") return c;
              if (c.producto_id == null) {
                omitidos += 1;
                return c;
              }
              if (c.controla_stock === false) {
                omitidosSinControl += 1;
                return c;
              }
              aplicados += 1;
              return { ...c, estado: "aplicado" };
            });
            return {
              aplicados,
              omitidos_sin_producto: omitidos,
              omitidos_sin_control_stock: omitidosSinControl,
              modo_conteo: modoConteo,
              productos: [],
              advertencias: [],
            };
          }
          case "descartar_conteo_movil": {
            const ids = Array.isArray(args.ids) ? args.ids.map(Number) : [];
            let desc = 0;
            conteosMoviles = conteosMoviles.map((c) => {
              if (!ids.includes(c.id) || c.estado !== "pendiente") return c;
              desc += 1;
              return { ...c, estado: "descartado" };
            });
            return desc;
          }
          case "obtener_comando_firewall_escaner":
            return comandoFirewallEscaner;
          case "extender_sesion_escaner_movil": {
            const minutos = Number(args.minutos ?? 60);
            const deltaMs = Math.max(5, Math.min(720, Number.isFinite(minutos) ? minutos : 60)) * 60_000;
            estadoEscanerMovil = {
              ...estadoEscanerMovil,
              expira_en: new Date(Date.now() + deltaMs).toISOString(),
            };
            return estadoEscanerMovil;
          }
          case "plugin:event|listen": {
            const evento = String(args.event ?? "");
            const handlerId = Number(args.handler ?? 0);
            const id = siguienteListenerId++;
            listenersEventos.set(id, { evento, handlerId });
            return id;
          }
          case "plugin:event|unlisten": {
            const eventId = Number(args.eventId ?? 0);
            listenersEventos.delete(eventId);
            return null;
          }
          case "resolver_codigo_barras_pos": {
            const raw = String(args.codigo ?? "").trim();
            if (!raw) return null;
            const coincidencia =
              productos.find((p) => p.sku.toLowerCase() === raw.toLowerCase()) ??
              (raw === "7790895000997" ? productos[0] : undefined);
            if (!coincidencia) return null;
            return {
              producto_id: coincidencia.id,
              sku: coincidencia.sku,
              nombre: coincidencia.nombre,
              variante: coincidencia.variante,
              unidad: coincidencia.unidad,
              cantidad_milli: 1000,
              precio_unit_centavos: coincidencia.precio_centavos,
              costo_unit_centavos: coincidencia.costo_centavos,
              alicuota_iva_bps: coincidencia.alicuota_iva_bps,
              stock_milli: coincidencia.stock_milli,
              controla_stock: coincidencia.controla_stock,
              es_combo: coincidencia.es_combo,
              permitir_stock_negativo: false,
            };
          }
          case "verificar_actualizacion":
            if (actualizacionDisponible) {
              return {
                version_actual: "0.7.0",
                disponible: true,
                version_nueva: "0.8.0",
                fecha: "2026-12-29",
                notas:
                  "### Novedades\n- Actualizador directo con progreso en vivo\n- Historial de cambios en Configuración",
                mensaje: "Nueva versión v0.8.0 disponible.",
                error: null,
              };
            }
            return {
              version_actual: "0.7.0",
              disponible: false,
              version_nueva: null,
              fecha: null,
              notas: null,
              mensaje: "Tenés la última versión.",
              error: null,
            };
          case "obtener_historial_cambios":
            return [
              {
                version: "0.7.0",
                fecha: "2026-12-28",
                resumen: "Consolidación de accesibilidad, escáner móvil y cobros digitales.",
                secciones: [
                  {
                    titulo: "Agregado",
                    items: [
                      "Escáner móvil por QR con verificación de dispositivo",
                      "Cobro digital con QR y seguimiento de estado en vivo",
                    ],
                  },
                ],
              },
              {
                version: "0.6.0",
                fecha: "2026-12-15",
                resumen: "Mejoras de impresión editorial y caja.",
                secciones: [
                  {
                    titulo: "Corregido",
                    items: ["Ajuste de redondeo comercial en comprobantes"],
                  },
                ],
              },
            ];
          case "previsualizar_proximo_sku":
            return "ART-1006";
          case "exportar_diagnostico_soporte":
            return { nombre_archivo: "diagnostico-mostrador.json", contenido_json: JSON.stringify({ version: "0.7.0", integridad: "ok" }) };
          default:
            throw new Error(`Comando no registrado en el mock: ${cmd}`);
        }
      };

      let siguienteCallbackId = 1;
      let siguienteListenerId = 1;
      const callbacksRegistrados = new Map<number, (datos: unknown) => void>();
      const listenersEventos = new Map<number, { evento: string; handlerId: number }>();

      const winMock = window as unknown as Record<string, unknown>;
      winMock.__emitirEventoTauriMock = (evento: string, payload: unknown) => {
        let emitidos = 0;
        for (const [id, info] of listenersEventos.entries()) {
          if (info.evento !== evento) continue;
          const cb = callbacksRegistrados.get(info.handlerId);
          if (cb) {
            cb({ event: evento, id, payload });
            emitidos += 1;
          }
        }
        return emitidos;
      };
      winMock.__listenersEventosCount = (evento?: string) => {
        if (!evento) return listenersEventos.size;
        let total = 0;
        for (const info of listenersEventos.values()) {
          if (info.evento === evento) total += 1;
        }
        return total;
      };

      winMock.__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args?: Record<string, unknown>) => dispatch(cmd, args),
        transformCallback: (cb?: (datos: unknown) => void) => {
          const id = siguienteCallbackId++;
          if (typeof cb === "function") {
            callbacksRegistrados.set(id, cb);
          }
          return id;
        },
        unregisterCallback: (id: number) => {
          callbacksRegistrados.delete(id);
        },
        convertFileSrc: (src: string) => src,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      };
      winMock.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (_evento: string, eventId: number) => {
          listenersEventos.delete(eventId);
        },
      };
    },
    {
      escenario,
      rol,
      tema,
      paleta,
      onboardingCompletado,
      actualizacionDisponible,
      permisos,
      modulos,
      alertaIdsValidas: CONTRATOS_E2E.alerta_ids_validas,
      modosConteoValidos: CONTRATOS_E2E.modos_conteo_movil,
    },
  );
}
