import { expect, test, type Locator, type Page } from "@playwright/test";
import { esperarVistaLista } from "./utils/esperas";
import { instalarMockTauriEnPagina } from "./utils/mockTauri";

/**
 * Comprueba que el toast esté visible, completamente opaco, dentro del viewport
 * y alojado en `.capa-toasts:popover-open` (Top Layer promovido sobre `<dialog showModal()>`).
 * Nota: en Chromium, `<dialog>.showModal()` marca inertes para hit-testing (`elementFromPoint`)
 * los nodos fuera del diálogo aunque el popover manual se pinte visualmente por encima.
 */
async function verificarToastSobreDialogo(page: Page, toast: Locator) {
  await expect(toast).toBeVisible();
  await expect
    .poll(() => toast.evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeGreaterThanOrEqual(0.99);

  const infoCapa = await page.locator(".capa-toasts").evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      popoverAbierto: el.matches(":popover-open"),
      position: cs.position,
      overflow: cs.overflow,
      visibility: cs.visibility,
      display: cs.display,
    };
  });
  expect(infoCapa.popoverAbierto, ".capa-toasts debe permanecer abierta en Top Layer").toBe(true);
  expect(infoCapa.position).toBe("fixed");
  expect(infoCapa.overflow).toBe("visible");
  expect(infoCapa.display).not.toBe("none");
  expect(infoCapa.visibility).toBe("visible");

  const box = await toast.boundingBox();
  expect(box, "BoundingBox del toast ausente").not.toBeNull();
  if (!box) return;
  const vp = page.viewportSize();
  expect(box.width).toBeGreaterThan(100);
  expect(box.height).toBeGreaterThan(30);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  if (vp) {
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  }
}

test.describe("Fase F8 — Flujos reales en Chromium (Top Layer, MenuUsuario, Print, RBAC y Actualizaciones)", () => {
  test("toasts visibles por encima de <dialog showModal()> en Alta rápida y ModalCobroDigital", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");

    // 1. Alta rápida abierta al recibir un código inexistente por escáner móvil.
    await page.evaluate(() => {
      const w = window as unknown as {
        __emitirEventoTauriMock?: (evento: string, payload: unknown) => void;
      };
      w.__emitirEventoTauriMock?.("escaner-movil://lectura", {
        idempotency_key: "scan-f8-alta-1",
        codigo: "7799999999999",
        modo: "pos_venta",
        cantidad_milli: 1000,
        dispositivo_id: "disp-f8",
        dispositivo_nombre: "Celular prueba",
        imagen_base64: null,
        recibido_en: new Date().toISOString(),
      });
    });

    const dlgAlta = page.locator("dialog[open]").filter({ hasText: /Alta rápida de producto/i });
    await expect(dlgAlta).toBeVisible();
    expect(await dlgAlta.evaluate((el) => el.matches(":modal"))).toBe(true);

    const toastAlta = page.locator(".capa-toasts [data-sonner-toast]").filter({
      hasText: "7799999999999",
    });
    await verificarToastSobreDialogo(page, toastAlta);

    await page.keyboard.press("Escape");
    await expect(dlgAlta).toBeHidden();

    // 2. ModalCobroDigital abierto al generar cobro QR.
    const selectMedio = page.getByLabel("Medio de pago 1");
    await selectMedio.selectOption("qr");
    await page.getByRole("button", { name: /^Generar cobro$/i }).click();

    const dlgCobro = page
      .locator("dialog[open]")
      .filter({ hasText: /Cobro con QR Transferencias 3\.0/i });
    await expect(dlgCobro).toBeVisible();
    expect(await dlgCobro.evaluate((el) => el.matches(":modal"))).toBe(true);

    await page.evaluate(() => {
      const w = window as unknown as {
        __emitirEventoTauriMock?: (evento: string, payload: unknown) => void;
      };
      w.__emitirEventoTauriMock?.("escaner-movil://por-vencer", {
        expira_en_utc: new Date(Date.now() + 40_000).toISOString(),
        segundos_restantes: 40,
        modo: "pos_venta",
        nombre_comercio: "Almacén Los Andes",
      });
    });

    const toastCobro = page.locator(".capa-toasts [data-sonner-toast]").filter({
      hasText: /40\s*s/,
    });
    await verificarToastSobreDialogo(page, toastCobro);

    await page.keyboard.press("Escape");
    await expect(dlgCobro).toBeHidden();
  });

  for (const caso of [
    { width: 960, height: 640, ruta: "#/productos" },
    { width: 390, height: 844, ruta: "#/pos" },
  ] as const) {
    test(`MenuUsuario agrupado, compacto y sin scroll dentro del Drawer móvil (${caso.width}×${caso.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: caso.width, height: caso.height });
      await page.emulateMedia({ colorScheme: "dark" });
      await instalarMockTauriEnPagina(page, {
        escenario: "demo",
        rol: "admin",
        tema: "sistema",
        paleta: "ninguna",
      });
      await page.goto(`/${caso.ruta}`);
      await esperarVistaLista(page, caso.ruta);

      await page.locator(".btn-hamburguesa").click();
      const drawer = page.getByRole("dialog", { name: "Menú" });
      await expect(drawer).toBeVisible();

      const trigger = drawer.locator(".menu-usuario-trigger").first();
      await trigger.click();

      // Vive dentro del propio `<dialog>` móvil para no quedar detrás del backdrop.
      const menu = drawer.getByRole("menu", { name: "Opciones de usuario" });
      await expect(menu).toBeVisible();
      await expect(menu.locator(".menu-identidad")).toBeVisible();
      await expect(menu.locator(".menu-apariencia")).toBeVisible();
      await expect(menu.locator(".menu-acciones")).toBeVisible();

      const metricas = await menu.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        rect: el.getBoundingClientRect().toJSON() as DOMRect,
      }));
      expect(
        metricas.scrollHeight,
        `MenuUsuario requiere scroll (${metricas.scrollHeight} > ${metricas.clientHeight}) en ${caso.width}×${caso.height}`,
      ).toBeLessThanOrEqual(metricas.clientHeight + 1);
      expect(metricas.rect.x).toBeGreaterThanOrEqual(0);
      expect(metricas.rect.y).toBeGreaterThanOrEqual(0);
      expect(metricas.rect.x + metricas.rect.width).toBeLessThanOrEqual(caso.width);
      expect(metricas.rect.y + metricas.rect.height).toBeLessThanOrEqual(caso.height);

      // Con tema="sistema" y sistema en oscuro, temaEfectivo es "obsidiana".
      await expect(menu.getByRole("menuitemradio", { name: "Paleta Lino Noche" })).toBeVisible();
      await expect(
        menu.getByRole("menuitemradio", { name: "Paleta ArgenPOS Esmeralda Noche" }),
      ).toBeVisible();

      // Al pasar el sistema a claro, las etiquetas se actualizan según temaEfectivo="papel".
      await page.emulateMedia({ colorScheme: "light" });
      await expect(menu.getByRole("menuitemradio", { name: "Paleta Lino" })).toBeVisible();
      await expect(
        menu.getByRole("menuitemradio", { name: "Paleta ArgenPOS Esmeralda" }),
      ).toBeVisible();
    });
  }

  test("@media print con ModalComprobante abierto oculta #root y .capa-toasts y libera overflow/max-height", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/presupuestos");
    await esperarVistaLista(page, "presupuestos");

    await page.getByRole("button", { name: /Imprimir presupuesto #1/i }).click();
    const dlg = page.locator("dialog.modal-comprobante[open]");
    await expect(dlg).toBeVisible();

    await page.emulateMedia({ media: "print" });
    const estilos = await page.evaluate(() => {
      const root = document.querySelector("#root");
      const toasts = document.querySelector(".capa-toasts");
      const modal = document.querySelector("dialog.modal-comprobante[open]");
      const modalBody = modal?.querySelector(".modal-body");
      const cs = (el: Element | null | undefined) => (el ? getComputedStyle(el) : null);
      return {
        comprobanteAbiertoAttr: document.documentElement.dataset.comprobanteAbierto ?? "",
        rootDisplay: cs(root)?.display ?? "",
        toastsDisplay: cs(toasts)?.display ?? "",
        modalDisplay: cs(modal)?.display ?? "",
        modalOverflow: cs(modal)?.overflow ?? "",
        modalMaxHeight: cs(modal)?.maxHeight ?? "",
        bodyOverflow: cs(modalBody)?.overflow ?? "",
        bodyMaxHeight: cs(modalBody)?.maxHeight ?? "",
        htmlOverflow: cs(document.documentElement)?.overflow ?? "",
        htmlMaxHeight: cs(document.documentElement)?.maxHeight ?? "",
        docBodyOverflow: cs(document.body)?.overflow ?? "",
        docBodyMaxHeight: cs(document.body)?.maxHeight ?? "",
      };
    });

    expect(estilos.comprobanteAbiertoAttr).toBe("1");
    expect(estilos.rootDisplay).toBe("none");
    expect(estilos.toastsDisplay).toBe("none");
    expect(estilos.modalDisplay).not.toBe("none");
    expect(estilos.modalOverflow).toBe("visible");
    expect(estilos.modalMaxHeight).toBe("none");
    expect(estilos.bodyOverflow).toBe("visible");
    expect(estilos.bodyMaxHeight).toBe("none");
    expect(estilos.htmlOverflow).toBe("visible");
    expect(estilos.htmlMaxHeight).toBe("none");
    expect(estilos.docBodyOverflow).toBe("visible");
    expect(estilos.docBodyMaxHeight).toBe("none");

    await page.emulateMedia({ media: "screen" });
  });

  test("RBAC real de cajero alineado con semilla.rs (sidebar, redirecciones y sin Costo sobre filas reales)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "worst", rol: "cajero", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");

    const nav = page.locator('nav[aria-label="Secciones de Mostrador"]');
    await expect(nav).toBeVisible();
    // Secciones permitidas para cajero según `src-tauri/src/db/semilla.rs`.
    for (const permitida of [
      "Vender",
      "Ventas",
      "Caja",
      "Clientes",
      "Presupuestos",
      "Productos",
      "Etiquetas",
    ]) {
      await expect(nav.getByRole("button", { name: permitida, exact: true })).toBeVisible();
    }
    // Secciones prohibidas para cajero.
    for (const prohibida of ["Compras", "Reportes", "Facturación", "Configuración"]) {
      await expect(nav.getByRole("button", { name: prohibida, exact: true })).toHaveCount(0);
    }

    // Acceso directo a rutas restringidas redirige a Vender.
    for (const ruta of ["#/reportes", "#/compras", "#/facturacion", "#/configuracion"]) {
      await page.goto(`/${ruta}`);
      await esperarVistaLista(page, "pos");
      await expect(page).toHaveURL(/#\/pos$/);
      await expect(page.getByText("-$65.882.100,50")).toHaveCount(0);
    }

    // En Productos worst-case esperar filas reales (nunca <Skeleton>) y confirmar ausencia de Costo.
    await page.goto("/#/productos");
    await esperarVistaLista(page, "productos");
    const filasReales = page.locator('[role="row"][data-index]');
    await expect(filasReales.first()).toBeVisible();
    await expect(page.locator("#main-area")).toContainText(
      "Producto con nombre extremadamente extenso",
    );
    await expect(page.locator("#main-area .skeleton")).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: /^Costo$/i })).toHaveCount(0);
    await expect(page.getByText("$5.000.000,00")).toHaveCount(0);
  });

  test("Actualizaciones y Novedades: admin ve instalación en rail; cajero abre drawer solo lectura", async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });

    // Admin en Configuración → Actualizaciones y novedades.
    await instalarMockTauriEnPagina(page, {
      escenario: "demo",
      rol: "admin",
      tema: "papel",
      actualizacionDisponible: true,
    });
    await page.goto("/#/configuracion");
    await esperarVistaLista(page, "configuracion");

    const tabAct = page.getByRole("tab", { name: /Actualizaciones y novedades/i });
    await tabAct.click();
    await expect(tabAct).toHaveAttribute("aria-selected", "true");

    const panelAct = page.getByRole("tabpanel", { name: /Actualizaciones y novedades/i });
    await expect(
      panelAct.getByText("Escáner móvil por QR con verificación de dispositivo"),
    ).toBeVisible();
    await expect(panelAct.getByText("Instalada", { exact: true })).toBeVisible();

    await panelAct.getByRole("button", { name: /Buscar actualizaciones/i }).click();
    const btnInstalarAdmin = panelAct.getByRole("button", {
      name: /Descargar e instalar v0\.8\.0/i,
    });
    await expect(btnInstalarAdmin).toBeVisible();
    await expect(btnInstalarAdmin).toBeEnabled();

    // Cajero abre drawer solo lectura desde MenuUsuario en un contexto limpio.
    const ctxCajero = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      locale: "es-AR",
      timezoneId: "America/Argentina/Buenos_Aires",
    });
    try {
      const pageCajero = await ctxCajero.newPage();
      await instalarMockTauriEnPagina(pageCajero, {
        escenario: "demo",
        rol: "cajero",
        tema: "papel",
        actualizacionDisponible: true,
      });
      await pageCajero.goto("/#/pos");
      await esperarVistaLista(pageCajero, "pos");

      await pageCajero.locator(".sidebar-desktop .menu-usuario-trigger").click();
      const menu = pageCajero.getByRole("menu", { name: "Opciones de usuario" });
      await expect(menu).toBeVisible();
      await menu.getByRole("menuitem", { name: /Actualizaciones y novedades/i }).click();

      const drawer = pageCajero.getByRole("dialog", { name: "Actualizaciones y novedades" });
      await expect(drawer).toBeVisible();
      await expect(
        drawer.getByText("Escáner móvil por QR con verificación de dispositivo"),
      ).toBeVisible();
      await expect(drawer.getByText("Instalada", { exact: true })).toBeVisible();

      await drawer.getByRole("button", { name: /Buscar actualizaciones/i }).click();
      await expect(
        drawer.getByText(/Hay una nueva versión disponible\. Avisá a un administrador/i),
      ).toBeVisible();
      await expect(drawer.getByRole("button", { name: /Descargar e instalar/i })).toHaveCount(0);
    } finally {
      await ctxCajero.close();
    }
  });
});
