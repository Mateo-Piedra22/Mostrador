import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { esperarVistaLista, medirOverflowX } from "./utils/esperas";
import { instalarMockTauriEnPagina, type PaletaMock, type TemaMock } from "./utils/mockTauri";

test.describe("Fase R5 — Blindaje visual, a11y, portales, impresión y eventos", () => {
  const TEMAS: Exclude<TemaMock, "sistema">[] = ["papel", "obsidiana"];
  const PALETAS: PaletaMock[] = ["ninguna", "lino", "argenpos"];

  for (const tema of TEMAS) {
    for (const paleta of PALETAS) {
      test(`matriz tema×paleta (${tema} × ${paleta}) pasa WCAG 2.2 AA+ de contraste`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1366, height: 768 });
        await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema, paleta });
        await page.goto("/#/pos");
        await esperarVistaLista(page, "pos");

        const attrs = await page.evaluate(() => ({
          theme: document.documentElement.dataset.theme ?? "",
          paleta: document.documentElement.dataset.paleta ?? "ninguna",
        }));
        expect(attrs.theme).toBe(tema);
        expect(attrs.paleta).toBe(paleta);

        const res = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        const graves = res.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious",
        );
        expect(
          graves.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`),
          `Fallos axe en ${tema}×${paleta}`,
        ).toEqual([]);
      });
    }
  }

  test("MenuUsuario popover permanece visible y sin recorte dentro del drawer móvil (390×844)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page);

    await page.locator(".btn-hamburguesa").click();

    const drawer = page.getByRole("dialog", { name: "Menú" });
    await expect(drawer).toBeVisible();
    const trigger = drawer.locator(".menu-usuario-trigger").first();
    await expect(trigger).toBeVisible();
    await trigger.click();

    const menu = page.getByRole("menu", { name: "Opciones de usuario" });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box, "BoundingBox ausente en MenuUsuario popover móvil").not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
    }
  });

  test("@media print en etiquetas libera overflow y max-height", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/etiquetas");
    await esperarVistaLista(page, "etiquetas");

    await page.getByLabel("Código a codificar").fill("7790895000997");
    await page.getByLabel("Título de la etiqueta").fill("Yerba Prueba");
    await page.getByRole("button", { name: "Agregar manual" }).click();

    await expect(page.locator(".etiquetas-preview-scroll").first()).toBeVisible();
    await expect(page.locator(".etiquetas-grid").first()).toBeVisible();

    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => {
      document.documentElement.dataset.printMode = "etiquetas-a4";
    });
    const estilos = await page.evaluate(() => {
      const scroll = document.querySelector(".etiquetas-preview-scroll");
      const grid = document.querySelector(".etiquetas-grid");
      const csScroll = scroll ? getComputedStyle(scroll) : null;
      const csGrid = grid ? getComputedStyle(grid) : null;
      const header = document.querySelector<HTMLElement>(".page-header");
      const tabs = document.querySelector<HTMLElement>(".tabs");
      const izquierda = document.querySelector<HTMLElement>(".col-span-7");
      const preview = document.querySelector<HTMLElement>(".etiquetas-print-area");
      const csPreview = preview ? getComputedStyle(preview) : null;
      return {
        scrollOverflow: csScroll?.overflow ?? "",
        scrollMaxHeight: csScroll?.maxHeight ?? "",
        gridOverflow: csGrid?.overflow ?? "",
        gridMaxHeight: csGrid?.maxHeight ?? "",
        headerDisplay: header ? getComputedStyle(header).display : "missing",
        tabsDisplay: tabs ? getComputedStyle(tabs).display : "missing",
        izquierdaDisplay: izquierda ? getComputedStyle(izquierda).display : "missing",
        previewBorder: csPreview?.borderTopWidth ?? "",
        previewPadding: csPreview?.paddingTop ?? "",
        gridColumnas: grid
          ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length
          : 0,
      };
    });
    expect(estilos.scrollOverflow).toBe("visible");
    expect(estilos.scrollMaxHeight).toBe("none");
    expect(estilos.gridOverflow).toBe("visible");
    expect(estilos.gridMaxHeight).toBe("none");
    expect(estilos.headerDisplay).toBe("none");
    expect(estilos.tabsDisplay).toBe("none");
    expect(estilos.izquierdaDisplay).toBe("none");
    expect(estilos.previewBorder).toBe("0px");
    expect(estilos.previewPadding).toBe("0px");
    expect(estilos.gridColumnas).toBe(2);

    const pdf = await page.pdf({ format: "A4", printBackground: true });
    const paginas = (Buffer.from(pdf).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
    expect(paginas, "La plancha de 2 etiquetas debe ocupar una sola página A4").toBe(1);

    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => {
      delete document.documentElement.dataset.printMode;
    });
  });

  test("PaletaComandos navega a la vista sin filtrar nav-* con el texto parcial", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page);

    await page.keyboard.press("Control+k");
    const dlg = page.locator("dialog.modal-paleta[open]");
    await expect(dlg).toBeVisible();

    const input = dlg.getByPlaceholder(/Buscar sección/i);
    await input.fill("prod");
    await dlg.getByRole("option", { name: /Productos/i }).first().click();

    await expect(page).toHaveURL(/#\/productos$/);
    await esperarVistaLista(page, "productos");
    const buscador = page.getByRole("searchbox").first();
    if (await buscador.isVisible()) {
      await expect(buscador).not.toHaveValue("prod");
    }
  });

  test("thead permanece visible tras scroll interno en tabla de datos", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/ventas");
    await esperarVistaLista(page, "ventas");
    await expect(page.locator(".table-wrap table.data tbody tr").first()).toBeVisible();

    const resultado = await page.evaluate(() => {
      const wrap = document.querySelector<HTMLElement>(".table-wrap");
      const th = wrap?.querySelector<HTMLElement>("table.data thead th");
      const tbody = wrap?.querySelector<HTMLElement>("table.data tbody");
      if (!wrap || !th || !tbody) return { ok: false, motivo: "sin .table-wrap/th/tbody" };
      const filaBase = tbody.querySelector("tr");
      if (filaBase && tbody.children.length < 30) {
        for (let i = 0; i < 30; i += 1) {
          tbody.appendChild(filaBase.cloneNode(true));
        }
      }
      const csWrap = getComputedStyle(wrap);
      const csTh = getComputedStyle(th);
      wrap.scrollTop = 400;
      const rWrap = wrap.getBoundingClientRect();
      const rTh = th.getBoundingClientRect();
      return {
        ok:
          csTh.position === "sticky" &&
          wrap.scrollHeight > wrap.clientHeight + 20 &&
          wrap.scrollTop > 0 &&
          rTh.top >= rWrap.top - 2 &&
          rTh.top <= rWrap.top + 4 &&
          rTh.height > 0,
        motivo: `pos=${csTh.position}, overflowY=${csWrap.overflowY}, sh=${wrap.scrollHeight}, ch=${wrap.clientHeight}, st=${wrap.scrollTop}, thTop=${Math.round(rTh.top)}, wrapTop=${Math.round(rWrap.top)}`,
      };
    });
    expect(resultado.ok, resultado.motivo).toBe(true);
  });

  test("aviso de 60 s del escáner móvil en topbar y motivo respaldo_restaurado al reabrir modal", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page);

    // Emite el evento hasta que el listener activo (tras StrictMode) lo reciba.
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const w = window as unknown as {
              __emitirEventoTauriMock?: (evento: string, payload: unknown) => number;
            };
            w.__emitirEventoTauriMock?.("escaner-movil://por-vencer", {
              segundos_restantes: 45,
            });
            return Boolean(document.querySelector(".escaner-topbar-indicador"));
          }),
        { timeout: 5000, intervals: [50, 100, 200] },
      )
      .toBe(true);

    const indicador = page.locator(".escaner-topbar-indicador");
    await expect(indicador).toBeVisible();
    await expect(indicador).toContainText(/4[0-5]\s*s/);

    await page.evaluate(() => {
      const w = window as unknown as {
        __emitirEventoTauriMock?: (evento: string, payload: unknown) => void;
      };
      w.__emitirEventoTauriMock?.("escaner-movil://expirado", {
        motivo: "respaldo_restaurado",
      });
    });
    await expect(indicador).toBeHidden();

    await page.locator(".btn-escaner-topbar").click();
    const dlg = page.locator("dialog[open]").filter({ hasText: /Celular por QR/i }).first();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(/respaldo/i);
  });

  test("vistas clave sin desborde horizontal en 1024×768, 960×640 y 390×844", async ({ page }) => {
    const rutas = ["#/pos", "#/productos", "#/reportes", "#/etiquetas", "#/facturacion", "#/configuracion"];
    for (const vp of [
      { width: 1024, height: 768 },
      { width: 960, height: 640 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "obsidiana", paleta: "lino" });
      for (const ruta of rutas) {
        await page.goto(`/${ruta}`);
        await esperarVistaLista(page, ruta);
        const overflow = await medirOverflowX(page);
        expect(overflow, `Overflow X en ${ruta} @ ${vp.width}×${vp.height}: ${overflow}px`).toBeLessThanOrEqual(1);
      }
    }
  });
});
