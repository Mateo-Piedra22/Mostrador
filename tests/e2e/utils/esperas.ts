/**
 * Helpers deterministas de espera y medición para pruebas E2E en Playwright.
 * Reemplazan los `waitForTimeout` ciegos por comprobaciones sobre nodos y datos reales.
 */

import { expect, type Page } from "@playwright/test";

const TITULOS_POR_RUTA: Record<string, string> = {
  pos: "Vender",
  ventas: "Ventas",
  caja: "Caja",
  clientes: "Clientes",
  presupuestos: "Presupuestos",
  productos: "Productos",
  compras: "Compras",
  reportes: "Reportes",
  etiquetas: "Etiquetas",
  facturacion: "Facturación",
  configuracion: "Configuración",
};

function normalizarRuta(ruta?: string): string | null {
  if (!ruta) return null;
  const limpia = ruta.replace(/^#?\/?/, "").split("?")[0]?.trim() ?? "";
  return limpia || null;
}

/**
 * Espera a que la vista actual esté montada con datos reales (nunca sobre `<Skeleton>`).
 */
export async function esperarVistaLista(page: Page, ruta?: string): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  const main = page.locator("#main-area");
  await expect(main).toBeVisible();
  await expect(page.locator("#main-area .skeleton:visible")).toHaveCount(0);
  await expect(page.locator('#main-area [aria-busy="true"]:visible')).toHaveCount(0);

  const clave = normalizarRuta(ruta);
  if (!clave) return;

  const tituloEsperado = TITULOS_POR_RUTA[clave];
  if (tituloEsperado) {
    await expect(page.locator(".vista-header-titulo")).toHaveText(tituloEsperado);
  }

  switch (clave) {
    case "pos":
      await expect(
        page.locator(".pos-prod-card, .pos-productos-scroll .empty-state").first(),
      ).toBeVisible();
      break;
    case "productos":
      await expect(
        page.locator('[role="row"][data-index], .virtual-estado-vacio').first(),
      ).toBeVisible();
      break;
    case "ventas":
      await expect(
        page.locator("#main-area table.data tbody tr, #main-area .empty-state").first(),
      ).toBeVisible();
      break;
    case "caja":
      await expect(page.locator("#main-area .kpi-strip, #main-area .card").first()).toBeVisible();
      break;
    case "clientes":
      await expect(
        page.locator("#main-area table.data tbody tr, #main-area .empty-state").first(),
      ).toBeVisible();
      break;
    case "presupuestos":
      await expect(
        page.locator("#main-area table.data tbody tr, #main-area .empty-state").first(),
      ).toBeVisible();
      break;
    case "compras":
      await expect(page.locator("#main-area h1").first()).toBeVisible();
      break;
    case "reportes":
      await expect(page.locator("#main-area .kpi-strip").first()).toBeVisible();
      break;
    case "etiquetas":
      await expect(page.getByLabel("Código a codificar")).toBeVisible();
      break;
    case "facturacion":
      await expect(page.locator("#main-area h1").first()).toBeVisible();
      break;
    case "configuracion":
      await expect(
        page.getByRole("tablist", { name: "Secciones de configuración" }),
      ).toBeVisible();
      break;
    default:
      break;
  }

  // Revalida ausencia de skeletons tras montar el ancla específica de la vista.
  await expect(page.locator("#main-area .skeleton:visible")).toHaveCount(0);
}

/** Mide el desborde horizontal del documento en píxeles enteros redondeados. */
export async function medirOverflowX(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
  );
}
